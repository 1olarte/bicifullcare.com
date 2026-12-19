/* Bicifull Care private app: Post now · Instagram (phase 6).
   Uses the Supabase function "instagram" (Instagram API with Instagram Login, no Facebook page).
   The app prepares Instagram-ready files on the phone (JPEG, 4:5 to 1.91:1), uploads them to the private
   bucket under ig/<jobId>/, and the function publishes them. Scheduled posts are published by a
   server job every 10 minutes: 1 post per day, 11:00 to 17:00 Abu Dhabi time. */
(function(){
const ORDER = ['ready', 'cassetteBefore', 'cassetteAfter', 'teardown', 'teardownVideo', 'other'];
const SLOTS = []; for(let h = 11; h <= 17; h++) for(const m of ['00', '30']) if(h < 17 || m === '00') SLOTS.push(`${String(h).padStart(2, '0')}:${m}`);
const SERVER = ['scheduled', 'processing', 'done', 'error'];
let tab = 'pending', STATUS = null, RECENT = null;
try { RECENT = JSON.parse(localStorage.getItem('bfc_ig_recent') || 'null'); } catch(e){}

const dubaiNow = () => new Date(Date.now() + 4 * 3600e3);
const dubaiDate = (iso) => new Date(new Date(iso).getTime() + 4 * 3600e3).toISOString().slice(0, 10);
const fmtDubai = (iso) => new Date(iso).toLocaleString('es', { timeZone: 'Asia/Dubai', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const toUtc = (date, time) => new Date(`${date}T${time}:00+04:00`).toISOString();
const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

function itemsOf(j){
  const out = [], media = j.media || { cassetteBefore: j.photosBefore || [], cassetteAfter: j.photosAfter || [] };
  ORDER.forEach(slot => (media[slot] || []).forEach(m => { if(m && typeof m === 'object') out.push({ slot, m, video: isVideo(m) }); }));
  return out;
}
const pendingJobs = () => JOBS.filter(j => (j.ig || 'pending') === 'pending' && itemsOf(j).length).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
const plannedJobs = () => JOBS.filter(j => ['scheduled', 'processing', 'error'].includes(j.ig)).sort((a, b) => (a.igScheduledAt || '').localeCompare(b.igScheduledAt || ''));
const doneJobs = () => JOBS.filter(j => j.ig === 'done');
/* Days already taken by a scheduled or published post (Abu Dhabi dates). */
function takenDays(exceptId){
  const s = new Set();
  JOBS.forEach(j => { if(j.id === exceptId) return; if(j.ig === 'scheduled' && j.igScheduledAt) s.add(dubaiDate(j.igScheduledAt)); if(j.ig === 'done' && j.igPublishedAt) s.add(dubaiDate(j.igPublishedAt)); });
  (RECENT?.posts || []).forEach(p => p.timestamp && s.add(dubaiDate(p.timestamp)));
  return s;
}
function nextFreeDay(exceptId){
  const taken = takenDays(exceptId), now = dubaiNow();
  let d = now.toISOString().slice(0, 10);
  if(now.getUTCHours() * 60 + now.getUTCMinutes() > 16 * 60 + 30) d = addD(d, 1);
  for(let i = 0; i < 60 && taken.has(d); i++) d = addD(d, 1);
  return d;
}
function cover(j){ const it = itemsOf(j).find(x => !x.video) || itemsOf(j)[0]; return it ? mediaSrc(it.m) : ''; }

/* ---------- view ---------- */
RENDER.post = () => {
  const p = pendingJobs(), s = plannedJobs();
  return `<div id="ig-status">${statusCard()}</div>
    <div class="seg2" id="ig-tabs" style="grid-template-columns:1fr 1fr 1fr;margin-top:12px">
      <button data-t="pending" class="${tab === 'pending' ? 'on' : ''}">Pendientes${p.length ? ` (${p.length})` : ''}</button>
      <button data-t="planned" class="${tab === 'planned' ? 'on' : ''}">Programados${s.length ? ` (${s.length})` : ''}</button>
      <button data-t="done" class="${tab === 'done' ? 'on' : ''}">Publicados</button></div>
    <div id="ig-body">${body()}</div>`;
};
function statusCard(){
  if(!window.Cloud || !Cloud.session) return `<div class="hintbox"><span>Conecta la nube para publicar en Instagram.</span><button class="btn sm" data-act="cloud">Conectar</button></div>`;
  if(!STATUS) return `<div class="meta">Revisando Instagram…</div>`;
  if(!STATUS.connected) return `<div class="hintbox"><span>Instagram aún no está conectado.</span><button class="btn sm" data-ig="connect">Conectar</button></div>`;
  return `<div class="hintbox"><span>Conectado como <b>@${esc(STATUS.username || '')}</b> · 1 post al día, 11 am a 5 pm (hora de Abu Dabi)</span><button class="btn sm ghost" data-ig="account">Cuenta</button></div>`;
}
function row(j, right, extra){
  const c = cover(j);
  return `<button class="card" data-igjob="${esc(j.id)}"><div class="row-c"><div style="width:54px;height:54px;border-radius:9px;flex:0 0 auto;background:#222 center/cover no-repeat;${c ? `background-image:url('${esc(c)}')` : ''}"></div><div class="grow">
    <h3>${esc(bikeStr(j))}</h3><div class="meta">${esc(levelName(j))} · ${esc(fmtDate(j.date))}</div>${extra || ''}</div>${right || ''}</div></button>`;
}
function body(){
  if(tab === 'pending'){
    const p = pendingJobs();
    return p.length ? p.map(j => row(j, '<span class="btn sm">Preparar</span>')).join('') : `<div class="empty">No hay servicios con fotos pendientes.<br>Los servicios nuevos con fotos aparecen aquí.</div>`;
  }
  if(tab === 'planned'){
    const s = plannedJobs();
    const st = (j) => j.ig === 'error' ? `<span class="pill over">Error</span>` : j.ig === 'processing' ? `<span class="pill soonp">Procesando</span>` : `<span class="pill ok">${esc(fmtDubai(j.igScheduledAt))}</span>`;
    return s.length ? s.map(j => row(j, '', `<div style="margin-top:6px">${st(j)}</div>${j.ig === 'error' && j.igError ? `<div class="meta" style="color:#ff8a8a">${esc(j.igError)}</div>` : ''}`)).join('') : `<div class="empty">Nada programado.<br>Prepara un post desde <b>Pendientes</b>.</div>`;
  }
  const posts = RECENT?.posts || [];
  const mine = doneJobs().filter(j => j.igPermalink && !posts.some(p => p.permalink === j.igPermalink));
  if(!posts.length && !mine.length) return `<div class="empty">${STATUS?.connected ? 'Cargando tus publicaciones…' : 'Conecta Instagram para ver tus publicaciones.'}</div>`;
  return `<div class="grid">${mine.map(j => `<a class="tile" href="${esc(j.igPermalink)}" target="_blank" rel="noopener"><div class="img" style="background-image:url('${esc(cover(j))}')"></div><div class="t"><b>${esc(bikeStr(j))}</b></div></a>`).join('')}
    ${posts.map(p => `<a class="tile" href="${esc(p.permalink)}" target="_blank" rel="noopener"><div class="img" style="background-image:url('${esc(p.thumbnail_url || p.media_url || '')}')"></div><div class="t"><b style="font-weight:500;font-size:12.5px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc((p.caption || '').split('\n')[0])}</b><span class="meta">${esc(new Date(p.timestamp).toLocaleDateString('es', { day: 'numeric', month: 'short' }))}${p.media_product_type === 'REELS' ? ' · Reel' : ''}</span></div></a>`).join('')}</div>`;
}
AFTER.post = () => {
  $('ig-tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if(!b) return; tab = b.dataset.t; document.querySelectorAll('#ig-tabs button').forEach(x => x.classList.toggle('on', x === b)); $('ig-body').innerHTML = body(); });
  $('main').querySelector('.view').addEventListener('click', (e) => {
    const g = e.target.closest('[data-ig]'); if(g){ g.dataset.ig === 'connect' ? connectSheet() : accountSheet(); return; }
    const c = e.target.closest('[data-igjob]'); if(c) open(c.dataset.igjob);
  });
  refresh();
};
async function refresh(){
  if(!window.Cloud || !Cloud.session || !navigator.onLine) return;
  try {
    STATUS = await Cloud.invoke('instagram', { action: 'status' });
    if(current === 'post') $('ig-status').innerHTML = statusCard();
    if(STATUS.connected){
      RECENT = await Cloud.invoke('instagram', { action: 'recent' });
      localStorage.setItem('bfc_ig_recent', JSON.stringify(RECENT));
      // The last 50 captions teach the AI the account's style.
      localStorage.setItem('bfc_ig_examples', JSON.stringify(RECENT.posts.map(p => p.caption).filter(Boolean).slice(0, 50)));
      if(current === 'post' && tab === 'done') $('ig-body').innerHTML = body();
    }
  } catch(e){ if(current === 'post') $('ig-status').innerHTML = `<div class="hintbox"><span>${esc(e.message || 'Error con Instagram')}</span><button class="btn sm ghost" data-ig="connect">Reconectar</button></div>`; }
}

/* ---------- connect ---------- */
function connectSheet(){
  openSheet(`<h2 style="font-size:19px;margin-bottom:6px">Conectar Instagram</h2>
    <ol class="meta" style="margin:0 0 14px;padding-left:18px;line-height:1.6">
      <li>Abre <b>developers.facebook.com</b> → <b>Bicifull App</b> → Use cases → Customize → <b>API setup with Unified login</b>.</li>
      <li>En <b>2. Generate access tokens</b>, junto a <b>bicifullcare</b>, toca <b>Generate token</b> y cópialo.</li>
      <li>Pégalo aquí abajo. Se guarda solo en tu nube, nunca en el chat.</li></ol>
    <div class="f"><label>Token de acceso</label><input id="ig-token" type="password" autocomplete="off" placeholder="IGAA…"></div>
    <div class="err" id="ig-err"></div>
    <button class="btn wide" id="ig-go">Conectar</button>`);
  $('ig-go').addEventListener('click', async () => {
    const b = $('ig-go'); b.disabled = true; b.textContent = 'Conectando…'; $('ig-err').textContent = '';
    try { STATUS = await Cloud.invoke('instagram', { action: 'connect', token: $('ig-token').value }); closeSheet(); toast(`Conectado como @${STATUS.username}`); go('post'); }
    catch(e){ $('ig-err').textContent = e.message || 'No se pudo conectar'; b.disabled = false; b.textContent = 'Conectar'; }
  });
}
function accountSheet(){
  openSheet(`<h2 style="font-size:19px;margin-bottom:6px">@${esc(STATUS?.username || '')}</h2>
    <p class="meta" style="margin:0 0 14px">El token se renueva solo cada semana. Si cambias la contraseña de Instagram, vuelve a conectarla.</p>
    <button class="menu-item" data-x="reconnect"><span>Conectar de nuevo<small>Con un token nuevo</small></span></button>
    <button class="menu-item" data-x="disconnect"><span>Desconectar<small>Los posts programados no se publicarán</small></span></button>`);
  $('sheet-body').onclick = async (e) => {
    const b = e.target.closest('[data-x]'); if(!b) return;
    if(b.dataset.x === 'reconnect') return connectSheet();
    await Cloud.invoke('instagram', { action: 'disconnect' }); STATUS = { connected: false }; closeSheet(); toast('Instagram desconectado'); go('post');
  };
}

/* ---------- prepare files ---------- */
function loadImg(blob){ return new Promise((res, rej) => { const u = URL.createObjectURL(blob), i = new Image(); i.onload = () => { res(i); setTimeout(() => URL.revokeObjectURL(u), 1000); }; i.onerror = () => rej(new Error('Imagen no válida')); i.src = u; }); }
/* Instagram accepts 4:5 (portrait) to 1.91:1 (landscape); crop the center to fit. */
function crop(img, ratio){
  let sw = img.width, sh = img.height;
  if(sw / sh > ratio) sw = Math.round(sh * ratio); else sh = Math.round(sw / ratio);
  const w = Math.min(1440, sw), h = Math.round(w / ratio), c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, w, h);
  return new Promise(r => c.toBlob(r, 'image/jpeg', .9));
}
async function upload(j, sel, step){
  const out = []; let ratio = null, n = 0; upload.lost = 0; upload.loud = 0;
  for(const it of sel){
    n++; step(`Preparando ${n} de ${sel.length}…`);
    const blob = await Cloud.blobFor(it.m);
    if(!blob){ upload.lost = (upload.lost || 0) + 1; continue; }
    if(it.video){
      step('Quitando el sonido del video…');
      const silent = window.MUTE ? await MUTE(blob) : null; if(!silent) upload.loud = (upload.loud || 0) + 1;
      const vb = silent || blob;
      if(vb.size > Cloud.MAX_UPLOAD) throw new Error('Hay un video de más de 50 MB. Quítalo o usa uno más corto.');
      const ext = silent ? 'mp4' : (/quicktime|mov/i.test(blob.type || it.m.name || '') ? 'mov' : 'mp4');
      out.push({ path: await Cloud.uploadWeb(`ig/${j.id}/${String(n).padStart(2, '0')}.${ext}`, vb), kind: 'video' });
    } else {
      const img = await loadImg(blob);
      if(ratio == null) ratio = Math.min(1.91, Math.max(0.8, img.width / img.height));
      out.push({ path: await Cloud.uploadWeb(`ig/${j.id}/${String(n).padStart(2, '0')}.jpg`, await crop(img, ratio)), kind: 'photo' });
    }
  }
  if(!out.length) throw new Error('Los archivos elegidos ya no se pueden leer en este teléfono. Vuelve a agregarlos en Editar.');
  if(upload.loud) setTimeout(() => toast(`No se pudo quitar el sonido de ${upload.loud} video(s)`), 2600);
  if(upload.lost) toast(`${upload.lost} video(s) no se pudieron leer en el teléfono y se omitieron`);
  return out;
}

/* ---------- post sheet ---------- */
function open(id){
  const j = JOBS.find(x => x.id === id); if(!j) return;
  if(!window.Cloud || !Cloud.session) return cloudSheet('Conecta la nube para publicar en Instagram.');
  if(['scheduled', 'processing', 'error'].includes(j.ig)) return plannedSheet(j);
  if(j.ig === 'done') return j.igPermalink ? window.open(j.igPermalink, '_blank') : toast('Ya está publicado');
  const items = itemsOf(j);
  if(!items.length) return toast('Este servicio no tiene fotos ni videos');
  const day = nextFreeDay(j.id), taken = takenDays(j.id);
  openSheet(`<h2 style="font-size:19px;margin-bottom:4px">Post de Instagram</h2>
    <p class="meta" style="margin:0 0 12px">${esc(bikeStr(j))} · ${esc(levelName(j))}. La primera foto es la portada. Un solo video se publica como Reel.</p>
    <div class="thumbs" id="g-items" style="margin-bottom:12px">${items.map((it, k) => `<label class="th" style="cursor:pointer">${it.video ? `<video src="${esc(mediaSrc(it.m))}" muted playsinline preload="metadata"></video><span class="vbadge">VIDEO</span>` : `<img src="${esc(mediaSrc(it.m))}" alt="">`}<input type="checkbox" data-k="${k}" ${!it.video && it.slot !== 'other' && k < 10 ? 'checked' : ''} style="position:absolute;top:4px;left:4px;width:18px;height:18px;accent-color:var(--red)"></label>`).join('')}</div>
    <div class="f"><label style="display:flex;justify-content:space-between;align-items:center">Texto <button class="btn sm ghost" type="button" id="g-ai" style="margin:0">✨ IA</button></label><textarea id="g-cap" style="min-height:150px" placeholder="Escribe el texto del post…">${esc(j.igCaption || '')}</textarea></div>
    <div class="row2">
      <div class="f"><label>Día</label><input id="g-day" type="date" value="${day}" min="${dubaiNow().toISOString().slice(0, 10)}"></div>
      <div class="f"><label>Hora (Abu Dabi)</label><select id="g-time">${SLOTS.map(t => `<option ${t === '12:30' ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
    <div class="meta" id="g-hint" style="margin:-4px 0 10px"></div>
    <div class="err" id="g-err"></div>
    <div class="row2"><button class="btn ghost" id="g-now">Publicar ahora</button><button class="btn" id="g-sched">Programar</button></div>`);
  const hint = () => { const d = $('g-day').value; $('g-hint').textContent = taken.has(d) ? 'Ese día ya hay un post. Se recomienda 1 al día.' : ''; };
  $('g-day').addEventListener('change', hint); hint();
  $('g-ai').addEventListener('click', async () => {
    const b = $('g-ai'); b.disabled = true; b.textContent = 'Escribiendo…';
    try { const c = await AI.write(j); if(c) $('g-cap').value = c; } catch(e){ $('g-err').textContent = e.message || 'Error de la IA'; }
    finally { b.disabled = false; b.textContent = '✨ IA'; }
  });
  const run = async (now) => {
    let sel = [...document.querySelectorAll('#g-items input:checked')].map(x => items[+x.dataset.k]);
    if(!sel.length) return $('g-err').textContent = 'Elige al menos una foto o video.';
    if(sel.length > 10) return $('g-err').textContent = 'Instagram permite máximo 10.';
    const caption = $('g-cap').value.trim();
    if(!caption && !confirm('¿Publicar sin texto?')) return;
    const at = toUtc($('g-day').value, $('g-time').value);
    if(!now && new Date(at) < new Date()) return $('g-err').textContent = 'Esa hora ya pasó. Elige otra o publica ahora.';
    if(now && takenDays(j.id).has(dubaiNow().toISOString().slice(0, 10)) && !confirm('Hoy ya hay un post publicado. ¿Publicar otro igual?')) return;
    const btn = now ? $('g-now') : $('g-sched'); [$('g-now'), $('g-sched')].forEach(b => b.disabled = true); $('g-err').textContent = '';
    const step = (t) => { btn.textContent = t; };
    try {
      if(j.sync !== 'synced'){ step('Subiendo a la nube…'); await runSync(false); }
      const files = await upload(j, sel, step);
      step(now ? 'Publicando…' : 'Programando…');
      const r = await Cloud.invoke('instagram', { action: now ? 'publish' : 'schedule', serviceId: j.id, items: files, caption, at });
      Object.assign(j, { ig: r.status, igCaption: caption, igScheduledAt: now ? new Date().toISOString() : at, igPermalink: r.permalink || '', igError: '' });
      if(r.status === 'done') j.igPublishedAt = new Date().toISOString();
      await dbPut(j); closeSheet();
      toast(r.status === 'done' ? 'Publicado en Instagram' : r.status === 'processing' ? 'Instagram está procesando el video; se publica en unos minutos' : `Programado: ${fmtDubai(at)}`);
      tab = r.status === 'done' ? 'done' : 'planned'; if(current === 'post') go('post');
      if(r.status === 'done') refresh();
    } catch(e){
      $('g-err').textContent = e.message || 'No se pudo publicar';
      [$('g-now'), $('g-sched')].forEach(b => b.disabled = false); $('g-now').textContent = 'Publicar ahora'; $('g-sched').textContent = 'Programar';
      if(now){ j.ig = 'error'; j.igError = e.message; await dbPut(j); }
    }
  };
  $('g-now').addEventListener('click', () => run(true));
  $('g-sched').addEventListener('click', () => run(false));
}
function plannedSheet(j){
  openSheet(`<h2 style="font-size:19px;margin-bottom:4px">${esc(bikeStr(j))}</h2>
    <p class="meta" style="margin:0 0 12px">${j.ig === 'error' ? `No se pudo publicar: ${esc(j.igError || 'error')}` : j.ig === 'processing' ? 'Instagram está procesando el video. Se publica solo en los próximos minutos.' : `Programado para ${esc(fmtDubai(j.igScheduledAt))} (hora de Abu Dabi).`}</p>
    ${j.igCaption ? `<div class="card" style="cursor:default;white-space:pre-wrap;font-size:13.5px">${esc(j.igCaption)}</div>` : ''}
    <div class="err" id="g-err"></div>
    ${j.ig !== 'processing' ? `<div class="row2"><button class="btn ghost" id="g-cancel">${j.ig === 'error' ? 'Volver a pendientes' : 'Cancelar programación'}</button><button class="btn" id="g-edit">Editar y reprogramar</button></div>` : ''}`);
  const unsched = async () => { await Cloud.invoke('instagram', { action: 'unschedule', serviceId: j.id }); Object.assign(j, { ig: 'pending', igScheduledAt: '', igError: '' }); await dbPut(j); };
  $('g-cancel')?.addEventListener('click', async () => { try { await unsched(); closeSheet(); toast('Vuelve a pendientes'); go('post'); } catch(e){ $('g-err').textContent = e.message; } });
  $('g-edit')?.addEventListener('click', async () => { try { await unsched(); open(j.id); } catch(e){ $('g-err').textContent = e.message; } });
}

window.IG = { open, refresh, SERVER };
})();
