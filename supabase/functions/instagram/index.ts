// Instagram for the private app. No Facebook page needed. Works with both token kinds:
//   - Instagram Login tokens (IGAA…, graph.instagram.com, 60 days, refreshed weekly)
//   - Unified Login / business system-user tokens (graph.facebook.com, never expire)
// Actions from the app (admin JWT): connect, status, recent, schedule, unschedule, publish.
// Action "run" comes from pg_cron every 10 minutes (x-cron-secret header): refreshes the token,
// finishes posts still processing and publishes the scheduled ones that are due (max 1 per Dubai day).
import { createClient } from "npm:@supabase/supabase-js@2";

const HOSTS = { instagram: "https://graph.instagram.com/v26.0", facebook: "https://graph.facebook.com/v26.0" } as const;
type Host = keyof typeof HOSTS;
const DEFAULT_IG_ID = "17841428133953736"; // @bicifullcare
const TZ_OFFSET_H = 4; // Abu Dhabi (UTC+4, no DST)
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dubaiDay = (d: Date) => new Date(d.getTime() + TZ_OFFSET_H * 3600e3).toISOString().slice(0, 10);

type Acct = { token: string; ig_user_id: string; username: string | null; token_refreshed_at: string; cron_secret: string; host: Host };
type Item = { path: string; kind: "photo" | "video" };

let HOST: Host = "instagram";
async function ig(path: string, token: string, params: Record<string, string> = {}, method = "GET", host: Host = HOST) {
  const q = new URLSearchParams({ ...params, access_token: token });
  const base = HOSTS[host];
  const r = method === "GET" ? await fetch(`${base}${path}?${q}`) : await fetch(`${base}${path}`, { method, body: q });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body.error) throw new Error(`Instagram: ${body.error?.error_user_msg || body.error?.message || r.status}`);
  return body;
}
async function account(): Promise<Acct | null> {
  const { data } = await admin.from("ig_account").select("*").eq("id", 1).maybeSingle();
  if (data) HOST = (data as Acct).host || "instagram";
  return data as Acct | null;
}
async function signed(path: string) {
  const { data, error } = await admin.storage.from("media").createSignedUrl(path, 3600);
  if (error || !data) throw new Error(`No se pudo leer ${path}`);
  return data.signedUrl;
}
async function waitReady(id: string, token: string, maxMs: number) {
  const end = Date.now() + maxMs;
  while (true) {
    const s = await ig(`/${id}`, token, { fields: "status_code" });
    if (s.status_code === "FINISHED") return true;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error("Instagram no pudo procesar el archivo (formato o duración del video)");
    if (Date.now() > end) return false;
    await sleep(5000);
  }
}
async function finish(serviceId: string, creationId: string, a: Acct) {
  const pub = await ig(`/${a.ig_user_id}/media_publish`, a.token, { creation_id: creationId }, "POST");
  let permalink = null;
  try { permalink = (await ig(`/${pub.id}`, a.token, { fields: "permalink" })).permalink; } catch (_) { /* optional */ }
  await admin.from("services").update({ ig_status: "done", ig_media_id: pub.id, ig_permalink: permalink, ig_published_at: new Date().toISOString(), ig_container_id: null, ig_error: null }).eq("id", serviceId);
  return { status: "done", permalink };
}
// Creates the container(s) and publishes; a slow video is left as "processing" for the next cron run.
async function publishService(serviceId: string, a: Acct) {
  const { data: s } = await admin.from("services").select("id, ig_items, ig_caption").eq("id", serviceId).single();
  const items = (s?.ig_items || []) as Item[];
  if (!items.length) throw new Error("El post no tiene fotos");
  const caption = s?.ig_caption || "";
  try {
    let creation: string;
    if (items.length === 1) {
      const it = items[0], url = await signed(it.path);
      creation = (await ig(`/${a.ig_user_id}/media`, a.token, it.kind === "video" ? { media_type: "REELS", video_url: url, caption } : { image_url: url, caption }, "POST")).id;
    } else {
      const children: string[] = [];
      for (const it of items.slice(0, 10)) {
        const url = await signed(it.path);
        const c = await ig(`/${a.ig_user_id}/media`, a.token, it.kind === "video" ? { media_type: "VIDEO", video_url: url, is_carousel_item: "true" } : { image_url: url, is_carousel_item: "true" }, "POST");
        if (!(await waitReady(c.id, a.token, 60000))) throw new Error("Un video tardó demasiado en procesarse; intenta de nuevo o quítalo");
        children.push(c.id);
      }
      creation = (await ig(`/${a.ig_user_id}/media`, a.token, { media_type: "CAROUSEL", children: children.join(","), caption }, "POST")).id;
    }
    if (!(await waitReady(creation, a.token, 40000))) {
      await admin.from("services").update({ ig_status: "processing", ig_container_id: creation, ig_error: null }).eq("id", serviceId);
      return { status: "processing" };
    }
    return await finish(serviceId, creation, a);
  } catch (e) {
    await admin.from("services").update({ ig_status: "error", ig_error: (e as Error).message, ig_container_id: null }).eq("id", serviceId);
    throw e;
  }
}
async function publishedToday() {
  const today = dubaiDay(new Date());
  const { data } = await admin.from("services").select("ig_published_at").in("ig_status", ["done", "processing"]).gte("ig_published_at", new Date(Date.now() - 2 * 86400e3).toISOString());
  return (data || []).some((r) => r.ig_published_at && dubaiDay(new Date(r.ig_published_at)) === today);
}

async function run(a: Acct) {
  const out: Record<string, unknown> = {};
  // Long-lived tokens last 60 days; refresh weekly.
  if (a.host === "instagram" && Date.now() - new Date(a.token_refreshed_at).getTime() > 7 * 86400e3) {
    try {
      const r = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${a.token}`).then((x) => x.json());
      if (r.access_token) { await admin.from("ig_account").update({ token: r.access_token, token_refreshed_at: new Date().toISOString() }).eq("id", 1); a.token = r.access_token; out.refreshed = true; }
    } catch (_) { /* try again next run */ }
  }
  const { data: proc } = await admin.from("services").select("id, ig_container_id").eq("ig_status", "processing");
  for (const p of proc || []) {
    try { if (p.ig_container_id && await waitReady(p.ig_container_id, a.token, 1000)) await finish(p.id, p.ig_container_id, a); }
    catch (e) { await admin.from("services").update({ ig_status: "error", ig_error: (e as Error).message }).eq("id", p.id); }
  }
  const { data: due } = await admin.from("services").select("id, ig_scheduled_at").eq("ig_status", "scheduled").lte("ig_scheduled_at", new Date().toISOString()).order("ig_scheduled_at").limit(1);
  if (due?.length) {
    if (await publishedToday()) {
      const next = new Date(new Date(due[0].ig_scheduled_at).getTime() + 86400e3);
      await admin.from("services").update({ ig_scheduled_at: next.toISOString() }).eq("id", due[0].id);
      out.moved = due[0].id;
    } else {
      try { out.published = await publishService(due[0].id, a); } catch (e) { out.error = (e as Error).message; }
    }
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const a = await account();

    if (body.action === "run") {
      if (!a || req.headers.get("x-cron-secret") !== a.cron_secret) return json({ error: "No autorizado" }, 403);
      return json(await run(a));
    }

    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
    const { data: isAdmin } = await user.rpc("is_admin");
    if (isAdmin !== true) return json({ error: "No autorizado" }, 403);

    switch (body.action) {
      case "connect": {
        const token = String(body.token || "").trim();
        if (!token) return json({ error: "Falta el token" }, 400);
        // Try every way Meta's token kinds identify the account; keep the reasons for the error message.
        const errs: string[] = [];
        let host: Host = "instagram", igId = "", username = "";
        const tryStep = async (label: string, fn: () => Promise<void>) => { if (igId && username) return; try { await fn(); } catch (e) { errs.push(`${label}: ${(e as Error).message}`); console.error("connect", label, (e as Error).message); } };
        await tryStep("ig /me", async () => { const me = await ig("/me", token, { fields: "user_id,username" }, "GET", "instagram"); host = "instagram"; igId = String(me.user_id || me.id); username = me.username; });
        await tryStep("fb debug_token", async () => {
          const dbg = await ig("/debug_token", token, { input_token: token }, "GET", "facebook");
          const scopes = (dbg.data?.granular_scopes || []) as { scope: string; target_ids?: string[] }[];
          const id = (scopes.find((x) => x.scope === "instagram_content_publish")?.target_ids || scopes.find((x) => x.scope === "instagram_basic")?.target_ids || [])[0];
          if (!id) throw new Error("sin cuenta de Instagram en el token");
          username = (await ig(`/${id}`, token, { fields: "username" }, "GET", "facebook")).username; host = "facebook"; igId = id;
        });
        const known = String(body.igUserId || DEFAULT_IG_ID);
        await tryStep("fb id", async () => { username = (await ig(`/${known}`, token, { fields: "username" }, "GET", "facebook")).username; host = "facebook"; igId = known; });
        await tryStep("ig id", async () => { username = (await ig(`/${known}`, token, { fields: "username" }, "GET", "instagram")).username; host = "instagram"; igId = known; });
        if (!igId || !username) return json({ error: "No se pudo usar el token. " + errs.join(" | ") }, 400);
        const row = { id: 1, token, host, ig_user_id: igId, username, token_refreshed_at: new Date().toISOString(), updated_at: new Date().toISOString() };
        const { error } = await admin.from("ig_account").upsert(row);
        if (error) throw error;
        return json({ connected: true, username, host });
      }
      case "disconnect":
        await admin.from("ig_account").delete().eq("id", 1);
        return json({ connected: false });
      case "status":
        return json(a ? { connected: true, username: a.username, refreshedAt: a.token_refreshed_at } : { connected: false });
      case "recent": {
        if (!a) return json({ error: "Instagram no está conectado" }, 400);
        const r = await ig(`/${a.ig_user_id}/media`, a.token, { fields: "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp", limit: "50" });
        return json({ username: a.username, posts: r.data || [] });
      }
      case "schedule": {
        const { serviceId, items, caption, at } = body as { serviceId: string; items: Item[]; caption: string; at: string };
        if (!serviceId || !Array.isArray(items) || !items.length || !at) return json({ error: "Faltan datos" }, 400);
        if (items.length > 10) return json({ error: "Máximo 10 fotos o videos" }, 400);
        const { error } = await admin.from("services").update({ ig_items: items, ig_caption: caption || "", ig_scheduled_at: at, ig_status: "scheduled", ig_error: null }).eq("id", serviceId);
        if (error) throw error;
        return json({ status: "scheduled", at });
      }
      case "unschedule": {
        await admin.from("services").update({ ig_status: "pending", ig_scheduled_at: null, ig_error: null }).eq("id", body.serviceId).in("ig_status", ["scheduled", "error"]);
        return json({ status: "pending" });
      }
      case "publish": {
        if (!a) return json({ error: "Instagram no está conectado" }, 400);
        const { serviceId, items, caption } = body as { serviceId: string; items: Item[]; caption: string };
        const { error } = await admin.from("services").update({ ig_items: items, ig_caption: caption || "", ig_scheduled_at: new Date().toISOString(), ig_status: "scheduled", ig_error: null }).eq("id", serviceId);
        if (error) throw error;
        return json(await publishService(serviceId, a));
      }
    }
    return json({ error: "Acción no válida" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || "Error" }, 500);
  }
});
