/* Bicifull Care private app: cloud sync with Supabase.
   The phone keeps working offline (IndexedDB, shared with /admin). Every saved service is
   marked sync:'pending' and is pushed here when there is a connection; services saved on
   another device are pulled down. Photos and videos go to the private "media" bucket. */
(function(){
const SUPABASE_URL = 'https://aaivqmklglksisgyqdmb.supabase.co';
const SUPABASE_KEY = 'sb_publishable_PkiYD8eSxzhuqZmviRGfNg_hjQ7L5v5';   // publishable key: safe in the browser, data is protected by RLS
const BUCKET = 'media';
const MAX_UPLOAD = 50 * 1024 * 1024;           // Supabase free plan limit per file
const URL_CACHE_KEY = 'bfc_cloud_urls_v1';
const SLOTS = ['cassetteBefore','cassetteAfter','ready','teardown','teardownVideo','other'];

let sb = null, session = null, admin = null, syncing = null;
// Opened from a "reset password" email? (read before the app touches the URL hash)
let recovery = /type=recovery/.test(location.hash) || /type=recovery/.test(location.search);
let urlCache = (() => { try { return JSON.parse(localStorage.getItem(URL_CACHE_KEY)) || {}; } catch(e){ return {}; } })();
const saveUrlCache = () => { try { localStorage.setItem(URL_CACHE_KEY, JSON.stringify(urlCache)); } catch(e){} };

function client(){
  if(!sb && window.supabase) sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'bfc_cloud_auth' } });
  return sb;
}
async function init(){
  if(!client()) return null;
  try { const { data } = await sb.auth.getSession(); session = data.session; } catch(e){ session = null; }
  sb.auth.onAuthStateChange((e, s) => { session = s; admin = null; if(e === 'PASSWORD_RECOVERY') recovery = true; });
  return session;
}
async function isAdmin(){
  if(!session) return false;
  if(admin !== null) return admin;
  const { data, error } = await sb.rpc('is_admin');
  admin = !error && data === true; return admin;
}
async function signIn(email, password){ const { data, error } = await client().auth.signInWithPassword({ email, password }); if(error) throw error; session = data.session; admin = null; return data; }
async function signUp(email, password){
  const { data, error } = await client().auth.signUp({ email, password, options: { emailRedirectTo: location.origin + '/app/' } });
  if(error) throw error; session = data.session; admin = null; return data;
}
async function resetPassword(email){ const { error } = await client().auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/app/' }); if(error) throw error; }
async function updatePassword(password){ const { error } = await client().auth.updateUser({ password }); if(error) throw error; recovery = false; }
async function signOut(){ await client()?.auth.signOut(); session = null; admin = null; }

/* ---------- media ---------- */
function dataUrlToBlob(d){ const [h, b] = d.split(','); const mime = (h.match(/:(.*?);/) || [])[1] || 'image/jpeg'; const bin = atob(b); const u = new Uint8Array(bin.length); for(let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: mime }); }
function extOf(type){ return /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : /quicktime/.test(type) ? 'mov' : /video/.test(type) ? 'mp4' : 'jpg'; }
// Read the bytes now. A video picked on iPhone and kept in IndexedDB can come back empty
// (upload fails with "No content provided"): return null for those.
async function solid(b){
  if(!b) return null;
  try { const buf = await b.arrayBuffer(); return buf.byteLength ? new Blob([buf], { type: b.type || 'application/octet-stream' }) : null; }
  catch(e){ console.warn('unreadable blob', e); return null; }
}
async function uploadItem(jobId, slot, i, m){
  if(m.path || m.tooBig || m.lost) return;
  const blob = m.blob ? await solid(m.blob) : (m.d ? dataUrlToBlob(m.d) : null);
  if(!blob){ if(m.blob) m.lost = true; return; }
  if(blob.size > MAX_UPLOAD){ m.tooBig = true; return; }
  const path = `services/${jobId}/${slot}-${i}-${Math.random().toString(36).slice(2, 8)}.${extOf(blob.type)}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'application/octet-stream', upsert: true });
  if(error) throw error;
  m.path = path;
}
const slim = (m) => ({ path: m.path, w: m.w || null, h: m.h || null, kind: m.blob || /video/.test(m.type || '') ? 'video' : 'photo', type: m.type || null });
function jobMedia(j){
  if(j.media) return j.media;
  return { cassetteBefore: j.photosBefore || [], cassetteAfter: j.photosAfter || [] };   // jobs created in /admin
}
async function signedUrls(paths){
  const now = Date.now(), need = [...new Set(paths)].filter(p => p && !(urlCache[p] && urlCache[p].exp > now + 3600e3));
  for(let i = 0; i < need.length; i += 100){
    const chunk = need.slice(i, i + 100);
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(chunk, 7 * 86400);
    if(error) throw error;
    (data || []).forEach(r => { if(r.signedUrl) urlCache[r.path] = { u: r.signedUrl, exp: now + 7 * 86400e3 }; });
  }
  saveUrlCache();
}
function urlFor(path){ const c = urlCache[path]; return c ? c.u : ''; }

/* ---------- push one service ---------- */
async function pushJob(j, waNumber, bikeLabel){
  const phoneNorm = waNumber(j.phone) || null;
  // client (one per phone number)
  const cRow = { name: j.clientName || 'Sin nombre', phone: j.phone || null, phone_norm: phoneNorm };
  if(j.location) cRow.location = j.location;
  if(j.geo){ cRow.lat = j.geo.lat; cRow.lng = j.geo.lng; }
  let clientId;
  // client edited in Clientes: change the same row (name/phone/location) so its bikes and other services follow
  if(j.clientRenamed && j.cloud?.clientId){
    if(!j.geo){ cRow.lat = null; cRow.lng = null; }
    const { error } = await sb.from('clients').update(cRow).eq('id', j.cloud.clientId);
    if(error && error.code !== '23505') throw error;   // 23505: phone already belongs to another client, services move there below
  }
  if(phoneNorm){
    const { data, error } = await sb.from('clients').upsert(cRow, { onConflict: 'phone_norm' }).select('id').single();
    if(error) throw error; clientId = data.id;
  } else if(j.cloud?.clientId){ clientId = j.cloud.clientId; }
  else { const { data, error } = await sb.from('clients').insert(cRow).select('id').single(); if(error) throw error; clientId = data.id; }
  // bike (matched by brand + model within the client)
  let bikeId = j.cloud?.clientId === clientId ? j.cloud?.bikeId : null;
  if(!bikeId){
    const key = bikeLabel(j).toLowerCase();
    const { data: bikes, error } = await sb.from('bikes').select('id,brand,model,bike_type').eq('client_id', clientId);
    if(error) throw error;
    const hit = (bikes || []).find(b => bikeLabel({ brand: b.brand, model: b.model, bikeType: b.bike_type }).toLowerCase() === key);
    if(hit) bikeId = hit.id;
    else { const { data, error: e2 } = await sb.from('bikes').insert({ client_id: clientId, brand: j.brand || null, model: j.model || null, bike_type: j.bikeType || null }).select('id').single(); if(e2) throw e2; bikeId = data.id; }
  }
  // bike edited in Garage: rename the same bike row so its other services follow
  if(j.bikeRenamed && bikeId){
    const { error } = await sb.from('bikes').update({ brand: j.brand || null, model: j.model || null, bike_type: j.bikeType || null }).eq('id', bikeId);
    if(error) throw error;
  }
  // media
  const media = jobMedia(j), out = {};
  let skipped = 0;
  for(const slot of Object.keys(media)){
    const arr = media[slot] || [];
    for(let i = 0; i < arr.length; i++){ if(typeof arr[i] === 'object' && arr[i]){ await uploadItem(j.id, slot, i, arr[i]); if(arr[i].tooBig || arr[i].lost) skipped++; } }
    out[slot] = arr.filter(m => m && m.path).map(slim);
  }
  // service
  const row = {
    id: j.id, client_id: clientId, bike_id: bikeId,
    level: ['wash','level2','level3','other'].includes(j.level) ? j.level : 'other', service_name: j.serviceName || null,
    date: j.date, value: j.value == null || j.value === '' ? null : Number(j.value), show_price: j.showPrice !== false,
    notes: j.notes || null, checklist: j.checklist || {}, extras: j.extras || [], conditions: j.conditions || {}, parts: j.parts || null,
    bike_use: j.use || null, next_date: j.nextDate || null, next_dismissed: !!j.nextDismissed, reco: j.reco || null,
    media: out, web_status: j.web || 'pending', ig_status: j.ig || 'pending', ig_caption: j.igCaption || null, source: j.source || 'admin', web_id: j.webId || null,
    created_at: new Date(j.createdAt || Date.now()).toISOString(),
  };
  const { data: sv, error } = await sb.from('services').upsert(row).select('updated_at').single();
  if(error) throw error;
  delete j.clientRenamed; delete j.bikeRenamed;
  j.cloud = { clientId, bikeId }; j.sync = 'synced'; j.cloudUpdated = sv.updated_at;
  return skipped;
}

/* ---------- pull everything ---------- */
async function pullAll(){
  const rows = [];
  for(let from = 0; ; from += 1000){
    const { data, error } = await sb.from('services').select('*, clients(name,phone,location,lat,lng), bikes(brand,model,bike_type)').order('date', { ascending: false }).range(from, from + 999);
    if(error) throw error; rows.push(...data); if(data.length < 1000) break;
  }
  return rows;
}
function rowToJob(r, local){
  const keep = new Map();   // reuse photo data the phone already has
  if(local){ const lm = jobMedia(local); Object.values(lm).flat().forEach(m => { if(m && m.path) keep.set(m.path, m); }); }
  const media = {};
  SLOTS.concat(Object.keys(r.media || {})).forEach(s => { if(media[s]) return; media[s] = ((r.media || {})[s] || []).map(m => keep.get(m.path) || { path: m.path, w: m.w, h: m.h, type: m.type, kind: m.kind }); });
  return {
    id: r.id, createdAt: Date.parse(r.created_at) || Date.now(), source: r.source || 'cloud',
    clientName: r.clients?.name || '', phone: r.clients?.phone || '', location: r.clients?.location || '',
    geo: r.clients?.lat != null ? { lat: r.clients.lat, lng: r.clients.lng } : null,
    bikeType: r.bikes?.bike_type || '', brand: r.bikes?.brand || '', model: r.bikes?.model || '',
    level: r.level, serviceName: r.service_name || '', date: r.date, checklist: r.checklist || {}, extras: r.extras || [],
    conditions: r.conditions || {}, parts: r.parts || '', notes: r.notes || '', use: r.bike_use || 'normal',
    nextDate: r.next_date || '', reco: r.reco || '', value: r.value == null ? null : Number(r.value), showPrice: r.show_price !== false,
    media, photosBefore: media.cassetteBefore || [], photosAfter: [...(media.cassetteAfter || []), ...(media.ready || [])],
    nextDismissed: !!r.next_dismissed, web: r.web_status, ig: r.ig_status, igCaption: r.ig_caption || '', igScheduledAt: r.ig_scheduled_at || '', igPublishedAt: r.ig_published_at || '', igPermalink: r.ig_permalink || '', igError: r.ig_error || '', webId: r.web_id || '',
    sync: 'synced', cloud: { clientId: r.client_id, bikeId: r.bike_id }, cloudUpdated: r.updated_at,
  };
}

/* ---------- full sync: push pending, then pull ---------- */
async function sync({ jobs, put, waNumber, bikeLabel, onProgress }){
  if(syncing) return syncing;
  syncing = (async () => {
    if(!session) throw new Error('No has iniciado sesión en la nube');
    if(!navigator.onLine) throw new Error('Sin conexión');
    if(!(await isAdmin())) throw new Error('Tu cuenta de la nube aún no está activada');
    const pending = jobs.filter(j => j.sync !== 'synced');
    let pushed = 0, skipped = 0, failed = 0;
    for(const j of pending){
      onProgress?.(`Subiendo ${pushed + failed + 1} de ${pending.length}…`);
      try { skipped += await pushJob(j, waNumber, bikeLabel); await put(j); pushed++; }
      catch(e){ console.error('sync push', j.id, e); failed++; }
    }
    onProgress?.('Descargando…');
    const rows = await pullAll(), byId = new Map(jobs.map(j => [j.id, j]));
    let pulled = 0;
    for(const r of rows){
      const local = byId.get(r.id);
      if(local && (local.sync !== 'synced' || local.cloudUpdated === r.updated_at)) continue;
      await put(rowToJob(r, local)); pulled++;
    }
    const paths = rows.flatMap(r => Object.values(r.media || {}).flat().map(m => m.path));
    await signedUrls(paths);
    localStorage.setItem('bfc_cloud_last_sync', String(Date.now()));
    return { pushed, pulled, skipped, failed };
  })();
  try { return await syncing; } finally { syncing = null; }
}

/* ---------- appointments (calendar) ---------- */
async function ensureClient(a, waNumber){
  const phoneNorm = waNumber(a.phone) || null;
  const row = { name: a.clientName || 'Sin nombre', phone: a.phone || null, phone_norm: phoneNorm };
  if(a.location) row.location = a.location;
  if(phoneNorm){ const { data, error } = await sb.from('clients').upsert(row, { onConflict: 'phone_norm' }).select('id').single(); if(error) throw error; return data.id; }
  const { data, error } = await sb.from('clients').insert(row).select('id').single(); if(error) throw error; return data.id;
}
const localDT = (iso) => { if(!iso) return ''; const d = new Date(iso), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
async function syncAppts({ appts, put, waNumber }){
  if(!session || !(await isAdmin())) return { pushed: 0, pulled: 0 };
  let pushed = 0, pulled = 0;
  for(const a of appts.filter(x => x.sync !== 'synced')){
    try {
      const clientId = a.clientId || await ensureClient(a, waNumber);
      const row = { id: a.id, client_id: clientId, level: a.level, service_name: a.serviceName || null, starts_at: a.startsAt ? new Date(a.startsAt).toISOString() : null,
        duration_min: a.durationMin || null, location: a.location || null, status: a.status, notes: a.notes || null, confirmed_at: a.confirmedAt || null, from_service_id: a.fromJobId || null };
      let res = await sb.from('appointments').upsert(row).select('updated_at').single();
      if(res.error && /foreign key/i.test(res.error.message)){ row.from_service_id = null; res = await sb.from('appointments').upsert(row).select('updated_at').single(); }
      if(res.error) throw res.error;
      a.clientId = clientId; a.sync = 'synced'; a.cloudUpdated = res.data.updated_at; await put(a); pushed++;
    } catch(e){ console.error('appt push', a.id, e); }
  }
  const { data, error } = await sb.from('appointments').select('*, clients(name,phone,location)').order('starts_at', { ascending: true });
  if(error) throw error;
  const byId = new Map(appts.map(a => [a.id, a]));
  for(const r of data){
    const l = byId.get(r.id);
    if(l && (l.sync !== 'synced' || l.cloudUpdated === r.updated_at)) continue;
    await put({ id: r.id, clientId: r.client_id, clientName: r.clients?.name || '', phone: r.clients?.phone || '', location: r.location || r.clients?.location || '',
      level: r.level || 'wash', serviceName: r.service_name || '', startsAt: localDT(r.starts_at), durationMin: r.duration_min || 60, status: r.status,
      notes: r.notes || '', confirmedAt: r.confirmed_at, fromJobId: r.from_service_id || (l && l.fromJobId) || null, bikeLabel: (l && l.bikeLabel) || '',
      sync: 'synced', cloudUpdated: r.updated_at });
    pulled++;
  }
  return { pushed, pulled };
}

/* ---------- photo data for the PDF ---------- */
async function ensureData(m){
  if(!m || m.d || !m.path) return m;
  if(!urlFor(m.path)) await signedUrls([m.path]);
  const blob = await (await fetch(urlFor(m.path))).blob();
  m.d = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
  if(!m.w || !m.h){ const dim = await new Promise((res) => { const i = new Image(); i.onload = () => res({ w: i.width, h: i.height }); i.onerror = () => res({ w: 1600, h: 1200 }); i.src = m.d; }); m.w = dim.w; m.h = dim.h; }
  return m;
}

/* ---------- backup (all cloud tables as JSON) ---------- */
async function backup(){
  const out = { app: 'bicifull-cloud', version: 1, exportedAt: new Date().toISOString() };
  for(const t of ['clients','bikes','services','appointments']){
    const { data, error } = await sb.from(t).select('*'); if(error) throw error; out[t] = data;
  }
  localStorage.setItem('bfc_cloud_last_backup', String(Date.now()));
  return out;
}

/* ---------- web portfolio publishing ---------- */
async function uploadWeb(path, blob){ const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: true }); if(error) throw error; return path; }
async function invoke(name, body){
  const { data, error } = await sb.functions.invoke(name, { body });
  if(error){ let msg = error.message; try { const j = await error.context.json(); msg = j.error || msg; } catch(e){} throw new Error(msg); }
  return data;
}
async function blobFor(m){   // null when the file is no longer readable on this phone
  if(m.blob){ const b = await solid(m.blob); if(b) return b; if(!m.path) return null; m.blob = null; return blobFor(m); }
  if(m.d) return dataUrlToBlob(m.d);
  if(m.path){ if(!urlFor(m.path)) await signedUrls([m.path]); return await (await fetch(urlFor(m.path))).blob(); }
  throw new Error('Archivo no disponible');
}

window.Cloud = {
  uploadWeb, invoke, blobFor,
  init, signIn, signUp, signOut, syncAppts, resetPassword, updatePassword, get recovery(){ return recovery; }, isAdmin, sync, urlFor, signedUrls, ensureData, backup,
  get session(){ return session; }, get email(){ return session?.user?.email || ''; }, get busy(){ return !!syncing; },
  MAX_UPLOAD,
};
})();
