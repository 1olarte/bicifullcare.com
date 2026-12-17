// Publishes one service to the public portfolio on bicifullcare.com.
// The app uploads the web-ready files (photos, thumbs, video, poster) to the private
// "media" bucket under web/<serviceId>/, then calls this function. We commit them to
// batch4/<id>/ in the GitHub repo and add the entry at the top of portfolio-manifest.json,
// all in one commit on main (GitHub Pages then deploys it).
import { createClient } from "npm:@supabase/supabase-js@2";

const REPO = "1olarte/bicifullcare.com";
const BRANCH = "main";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Item = { kind: "photo" | "video"; path: string; thumbPath?: string; posterPath?: string };

function slugify(s: string) {
  return s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "service";
}
// Same layout as the existing file (Python json.dumps style: ", " and ": " separators, one line).
function pyJson(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(pyJson).join(", ") + "]";
  if (v && typeof v === "object") return "{" + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ": " + pyJson(x)).join(", ") + "}";
  return JSON.stringify(v);
}
function b64(buf: ArrayBuffer) {
  const u = new Uint8Array(buf); let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const token = Deno.env.get("GITHUB_TOKEN");
    if (!token) return json({ error: "Falta el secreto GITHUB_TOKEN en Supabase" }, 500);
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: isAdmin } = await sb.rpc("is_admin");
    if (isAdmin !== true) return json({ error: "No autorizado" }, 403);

    const { serviceId, title, category, items } = await req.json() as { serviceId: string; title: string; category: string; items: Item[] };
    if (!serviceId || !title || !Array.isArray(items) || !items.length) return json({ error: "Faltan datos" }, 400);
    if (!["wash", "level2", "level3", "other"].includes(category)) return json({ error: "Categoría no válida" }, 400);

    const gh = async (path: string, init: RequestInit = {}) => {
      const r = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "bicifull-app", ...(init.headers || {}) },
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`GitHub ${r.status}: ${body.message || path}`);
      return body;
    };
    const blob = async (storagePath: string) => {
      const { data, error } = await sb.storage.from("media").download(storagePath);
      if (error || !data) throw new Error(`No se pudo leer ${storagePath}`);
      const res = await gh("/git/blobs", { method: "POST", body: JSON.stringify({ content: b64(await data.arrayBuffer()), encoding: "base64" }) });
      return res.sha as string;
    };

    // current manifest + unique id
    const ref = await gh(`/git/ref/heads/${BRANCH}`);
    const headSha = ref.object.sha as string;
    const head = await gh(`/git/commits/${headSha}`);
    const mf = await gh(`/contents/portfolio-manifest.json?ref=${headSha}`);
    const manifest = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(mf.content.replace(/\n/g, "")), (c) => c.charCodeAt(0))));
    const ids = new Set(manifest.map((e: { id: string }) => e.id));
    const base = slugify(title.replace(/—.*$/, "") + (category === "wash" ? " wash" : ""));
    let id = base, n = 2;
    while (ids.has(id)) id = `${base}-${n++}`;
    const dir = `batch4/${id}`;

    // files
    const tree: { path: string; mode: string; type: string; sha: string }[] = [];
    const media: Record<string, string>[] = [];
    let i = 0;
    for (const it of items) {
      const nn = String(i++).padStart(2, "0");
      if (it.kind === "video") {
        tree.push({ path: `${dir}/${nn}.mp4`, mode: "100644", type: "blob", sha: await blob(it.path) });
        if (it.posterPath) tree.push({ path: `${dir}/${nn}-poster.jpg`, mode: "100644", type: "blob", sha: await blob(it.posterPath) });
        media.push({ type: "video", src: `../${dir}/${nn}.mp4`, poster: `../${dir}/${nn}-poster.jpg` });
      } else {
        tree.push({ path: `${dir}/${nn}.jpg`, mode: "100644", type: "blob", sha: await blob(it.path) });
        tree.push({ path: `${dir}/${nn}-thumb.jpg`, mode: "100644", type: "blob", sha: await blob(it.thumbPath || it.path) });
        media.push({ type: "photo", src: `../${dir}/${nn}.jpg`, thumb: `../${dir}/${nn}-thumb.jpg` });
      }
    }
    const firstPhoto = media.find((m) => m.type === "photo");
    const entry = { id, title, category, cover: firstPhoto ? firstPhoto.thumb : media[0].poster, media };
    const newManifest = [entry, ...manifest];
    const mfBlob = await gh("/git/blobs", { method: "POST", body: JSON.stringify({ content: pyJson(newManifest), encoding: "utf-8" }) });
    tree.push({ path: "portfolio-manifest.json", mode: "100644", type: "blob", sha: mfBlob.sha });

    const newTree = await gh("/git/trees", { method: "POST", body: JSON.stringify({ base_tree: head.tree.sha, tree }) });
    const commit = await gh("/git/commits", { method: "POST", body: JSON.stringify({ message: `Add ${title} (from the app)`, tree: newTree.sha, parents: [headSha] }) });
    await gh(`/git/refs/heads/${BRANCH}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });

    await sb.from("services").update({ web_status: "done" }).eq("id", serviceId);
    return json({ ok: true, id, commit: commit.html_url, url: `https://bicifullcare.com/portfolio/` });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
