// AI helpers for the private app.
//   mode "bike":    1-4 photos (base64 JPEG) -> { brand, model, options, type, confidence, notes }
//                   (+ backup: true when the simpler Gemini model answered)
//                   Uses Gemini when the GEMINI_API_KEY secret exists, otherwise Claude.
//   mode "caption": service details (+ optional photo and example captions) -> { caption } (Claude)
// The keys live only in the GEMINI_API_KEY / ANTHROPIC_API_KEY secrets of this Supabase project.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MODEL = "claude-opus-5-5";
// Tried in order, best at telling versions apart first. A saturated model answers 503 or hangs, so move on early.
const GEMINI_TRIES: [model: string, timeoutMs: number][] = [["gemini-3.8-flash", 20000], ["gemini-3.6-flash", 20000], ["gemini-3.5-flash-lite", 15000]];
const TYPES = ["Road", "MTB", "Gravel", "E-bike", "Urban", "Other"];

const BIKE_SCHEMA = {
  type: "object",
  properties: {
    brand: { type: "string", description: "Bike brand as written on the frame, or empty if unknown" },
    model: { type: "string", description: "Complete model name without the brand: family + version + frame level or number, as the maker sells it. Empty if unknown" },
    options: { type: "array", items: { type: "string" }, description: "Up to 3 other complete model names (without the brand) this bike could be, most likely first. Empty when the version is certain" },
    type: { type: "string", enum: TYPES },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    notes: { type: "string", description: "One short line in Spanish: what you saw (groupset, colour, decals) and any doubt" },
  },
  required: ["brand", "model", "options", "type", "confidence", "notes"],
  additionalProperties: false,
};

const BIKE_PROMPT = `These photos are from a mobile bicycle service in Abu Dhabi. Identify the bicycle being serviced. Some images may be close-up crops of the same photo.
Read brand and model from frame decals, logos and tube shapes. The brand is the frame maker. Never use a component brand (Shimano, SRAM, Campagnolo, Fox, RockShox, Zipp, Vittoria, Continental...) as the bike brand.
If the photos only show parts (cassette, chain, wheel) and no readable frame, leave brand and model empty and set confidence low.
First settle the brand: from the frame lettering, even if it is partly hidden or tone on tone. If it is not readable, use the frame design and the house-brand parts (OQUO: Orbea, Bontrager: Trek, Roval: Specialized, Cadex: Giant, Syncros: Scott). Then the model must be one that this brand sells.
The mechanic needs the complete model, not only the family name: include the version, frame level or number that tells it apart from its siblings.
1. Read the small lettering on the top tube, seat tube, chainstays, seatstays, fork and near the bottom bracket: that is where the version is printed.
2. If it is not readable, compare what you see with the versions that maker sold: frame and seat post shape, cockpit, cable routing, rim or disc brakes, colour scheme, groupset and wheels.
3. When one version is clearly the most likely, put its complete name in model (confidence "high" only if you read it on the frame, otherwise "medium") and the other possible versions in options.
4. When you cannot tell the versions apart, put only the part you are sure of in model and the possible complete names in options.
Only use model names that the maker really sold. If you do not recognise even the family, leave model empty and set confidence low.
In notes say whether the version is printed on the frame or deduced. Never say that you read something you cannot actually see.
Type must be one of: ${TYPES.join(", ")}.`;

const CAPTION_SYSTEM = `You write Instagram captions for Bicifull Care, a mobile bicycle service in Abu Dhabi (UAE). Write in English.
Keep it short: a hook line, one or two lines about the work done on this bike, a call to book via WhatsApp/DM, then 8-15 relevant hashtags (include #abudhabi and #bicifullcare).
Never include the client's name, phone number or exact address. Return only the caption text.`;

type Img = { data: string; media_type?: string };
const imgBlocks = (imgs: Img[]) => imgs.slice(0, 4).map((i) => ({
  type: "image" as const,
  source: { type: "base64" as const, media_type: (i.media_type || "image/jpeg") as "image/jpeg", data: i.data },
}));

class AiError extends Error {
  constructor(message: string, public httpStatus = 500) { super(message); }
}

// Gemini REST call with JSON output. Returns the parsed object.
async function geminiBike(key: string, imgs: Img[]) {
  const body = JSON.stringify({
    contents: [{ role: "user", parts: [
      ...imgs.slice(0, 4).map((i) => ({ inlineData: { mimeType: i.media_type || "image/jpeg", data: i.data } })),
      { text: BIKE_PROMPT },
    ] }],
    generationConfig: {
      maxOutputTokens: 8000,
      thinkingConfig: { thinkingLevel: "MEDIUM" },
      responseFormat: { text: { mimeType: "APPLICATION_JSON", schema: BIKE_SCHEMA } },
    },
  });
  let last = new AiError("Gemini no respondió, intenta de nuevo", 503);
  for (const [model, timeoutMs] of GEMINI_TRIES) {
    let res: Response;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) { console.error("gemini", model, (e as Error).name); continue; }   // timeout or network: next try
    const r = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("gemini", model, res.status, r?.error?.status, r?.error?.message);
      const reasons = (r?.error?.details || []).map((d: { reason?: string }) => d.reason);
      if (res.status === 401 || res.status === 403 || reasons.includes("API_KEY_INVALID")) throw new AiError("La clave de Gemini (GEMINI_API_KEY) no es válida");
      if (res.status === 429) { last = new AiError("Se alcanzó el límite de Gemini, intenta en un rato", 429); continue; }
      if (res.status === 404 || res.status >= 500) { last = new AiError("Gemini está ocupado, intenta en un minuto", 503); continue; }
      throw new AiError(r?.error?.message || "Error de Gemini");
    }
    const c = r.candidates?.[0];
    const text = (c?.content?.parts || []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text || "").join("");
    try { return { ...JSON.parse(text), backup: model.endsWith("-lite") }; }
    catch (_) {
      console.error("gemini", model, "no JSON", c?.finishReason, r.promptFeedback?.blockReason);
      last = new AiError("La IA no pudo analizar estas fotos", 422);
    }
  }
  throw last;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: isAdmin } = await sb.rpc("is_admin");
    if (isAdmin !== true) return json({ error: "No autorizado" }, 403);

    const body = await req.json();
    const geminiKey = Deno.env.get("GEMINI_API_KEY")?.trim();
    if (body.mode === "bike" && geminiKey) {
      const imgs: Img[] = Array.isArray(body.images) ? body.images : [];
      if (!imgs.length) return json({ error: "Faltan fotos" }, 400);
      return json(await geminiBike(geminiKey, imgs));
    }
    if (!Deno.env.get("ANTHROPIC_API_KEY")) {
      return json({ error: body.mode === "bike" ? "Falta el secreto GEMINI_API_KEY en Supabase" : "Falta el secreto ANTHROPIC_API_KEY en Supabase" }, 500);
    }
    const client = new Anthropic(); // reads ANTHROPIC_API_KEY
    // Server-side fallbacks: if the model declines, the API retries on its default fallback model.
    const base = { model: MODEL, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } as const;

    if (body.mode === "bike") {
      const imgs: Img[] = Array.isArray(body.images) ? body.images : [];
      if (!imgs.length) return json({ error: "Faltan fotos" }, 400);
      // deno-lint-ignore no-explicit-any
      const r: any = await client.beta.messages.create({
        ...base,
        max_tokens: 4000,
        output_config: { effort: "low", format: { type: "json_schema", schema: BIKE_SCHEMA } },
        messages: [{ role: "user", content: [...imgBlocks(imgs), { type: "text", text: BIKE_PROMPT }] }],
      } as never);
      if (r.stop_reason === "refusal") return json({ error: "La IA no pudo analizar estas fotos" }, 422);
      const text = r.content.filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
      return json(JSON.parse(text));
    }

    if (body.mode === "caption") {
      const s = body.service || {};
      const examples: string[] = Array.isArray(body.examples) ? body.examples.slice(0, 50) : [];
      const facts = [
        `Bike: ${[s.brand, s.model].filter(Boolean).join(" ") || "unknown"} (${s.type || "bike"})`,
        `Service: ${s.service || "service"}`,
        s.location ? `Area (city/zone only): ${String(s.location).split(",")[0]}` : "",
        s.notes ? `Mechanic notes (may be Spanish, translate the useful parts): ${s.notes}` : "",
      ].filter(Boolean).join("\n");
      const style = examples.length
        ? `\n\nMatch the voice, length, emoji use and hashtag style of these recent captions from the account:\n${examples.map((e, i) => `--- ${i + 1}\n${e}`).join("\n")}`
        : "";
      // deno-lint-ignore no-explicit-any
      const r: any = await client.beta.messages.create({
        ...base,
        max_tokens: 4000,
        output_config: { effort: "low" },
        system: CAPTION_SYSTEM + style,
        messages: [{ role: "user", content: [...imgBlocks(Array.isArray(body.images) ? body.images.slice(0, 1) : []), { type: "text", text: `Write the caption for this post.\n${facts}` }] }],
      } as never);
      if (r.stop_reason === "refusal") return json({ error: "La IA no pudo escribir este texto" }, 422);
      const caption = r.content.filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("").trim();
      return json({ caption });
    }

    return json({ error: "Modo no válido" }, 400);
  } catch (e) {
    if (e instanceof AiError) return json({ error: e.message }, e.httpStatus);
    const status = (e as { status?: number }).status;
    if (status === 401) return json({ error: "La clave de Claude (ANTHROPIC_API_KEY) no es válida" }, 500);
    if (status === 429) return json({ error: "Demasiadas solicitudes a la IA, intenta en un minuto" }, 429);
    return json({ error: (e as Error).message || "Error de la IA" }, 500);
  }
});
