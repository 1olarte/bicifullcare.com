/* Bicifull Care private app: publish a service to the public portfolio (bicifullcare.com/portfolio).
   Prepares web-ready files on the phone (photo 1500 px + thumb 700 px, video poster), uploads them to
   the private bucket under web/<jobId>/, then the Supabase function "publish-portfolio" commits them
   to the website repo. The client's name, phone and location are never published. */
(function(){
const ORDER = ['ready', 'cassetteBefore', 'cassetteAfter', 'teardown', 'teardownVideo', 'other'];
const LABEL = { ready: 'Bici lista', cassetteBefore: 'Cassette antes', cassetteAfter: 'Cassette después', teardown: 'Despiece', teardownVideo: 'Video del despiece', other: 'Otro' };
const WEB_LEVEL = { wash: "Wash 'n Lube", level2: 'Level 2', level3: 'Level 3' };

function itemsOf(j){
  const out = [];
  const media = j.media || { cassetteBefore: j.photosBefore || [], cassetteAfter: j.photosAfter || [] };
  ORDER.forEach(slot => (media[slot] || []).forEach((m, i) => { if(m && typeof m === 'object') out.push({ slot, i, m, video: isVideo(m) }); }));
  return out;
}
function defaultTitle(j){
  const bike = [j.brand, j.model].filter(Boolean).join(' ') || 'Bike';
  const svc = j.level === 'other' ? (j.serviceName || 'Service') : WEB_LEVEL[j.level];
  return `${bike} — ${svc}`;
}
function loadImage(blob){ return new Promise((res, rej) => { const u = URL.createObjectURL(blob), i = new Image(); i.onload = () => { res(i); setTimeout(() => URL.revokeObjectURL(u), 1000); }; i.onerror = () => rej(new Error('Imagen no válida')); i.src = u; }); }
function toJpeg(img, max, q){ const s = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return new Promise(r => c.toBlob(r, 'image/jpeg', q)); }
function videoPoster(blob){
  return new Promise((res, rej) => {
    const v = document.createElement('video'), u = URL.createObjectURL(blob);
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = u;
    v.onloadeddata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 3); };
    v.onseeked = async () => { const s = Math.min(1, 1500 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); c.toBlob(b => { URL.revokeObjectURL(u); res(b); }, 'image/jpeg', .85); };
    v.onerror = () => { URL.revokeObjectURL(u); rej(new Error('No se pudo leer el video')); };
  });
}

function open(id){
  const j = JOBS.find(x => x.id === id); if(!j) return;
  if(!window.Cloud || !Cloud.session) return cloudSheet('Conecta la nube para publicar en la web.');
  const items = itemsOf(j);
  if(!items.length) return toast('Este servicio no tiene fotos ni videos para publicar');
  openSheet(`<h2 style="font-size:19px;margin-bottom:4px">Publicar en la web</h2>
    <p class="meta" style="margin:0 0 14px">Se agrega arriba en el portafolio de bicifullcare.com. No se publica el nombre, teléfono ni ubicación del cliente.</p>
    <div class="f"><label>Título</label><input id="p-title" value="${esc(defaultTitle(j))}"></div>
    <div class="f"><label>Categoría</label><select id="p-cat">${[['wash', "Wash 'n Lube"], ['level2', 'Level 2'], ['level3', 'Level 3'], ['other', 'Otro']].map(([k, t]) => `<option value="${k}" ${k === (LEVELS[j.level] ? j.level : 'other') ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    <label>Fotos y videos (la primera foto es la portada)</label>
    <div class="thumbs" id="p-items" style="margin-bottom:14px">${items.map((it, k) => `<label class="th" style="cursor:pointer" title="${esc(LABEL[it.slot])}">${it.video ? `<video src="${esc(mediaSrc(it.m))}" muted playsinline preload="metadata"></video><span class="vbadge">VIDEO</span>` : `<img src="${esc(mediaSrc(it.m))}" alt="">`}<input type="checkbox" data-k="${k}" ${it.slot === 'other' ? '' : 'checked'} style="position:absolute;top:4px;left:4px;width:18px;height:18px;accent-color:var(--red)"></label>`).join('')}</div>
    <div class="err" id="p-err"></div>
    <button class="btn wide" id="p-go">Publicar ahora</button>`);
  $('p-go').addEventListener('click', async () => {
    const sel = [...document.querySelectorAll('#p-items input:checked')].map(x => items[+x.dataset.k]);
    if(!sel.length) return $('p-err').textContent = 'Elige al menos una foto o video.';
    const title = $('p-title').value.trim(); if(!title) return $('p-err').textContent = 'Falta el título.';
    const btn = $('p-go'); btn.disabled = true; $('p-err').textContent = '';
    const step = (t) => { btn.textContent = t; };
    try {
      if(j.sync !== 'synced'){ step('Subiendo a la nube…'); await runSync(false); }
      const base = `web/${j.id}/`, payload = [];
      let n = 0, lost = 0, loud = 0;
      for(const it of sel){
        n++; step(`Preparando ${n} de ${sel.length}…`);
        const blob = await Cloud.blobFor(it.m);
        if(!blob){ lost++; continue; }
        if(it.video){
          step(`Quitando el sonido del video…`);
          const silent = window.MUTE ? await MUTE(blob) : null; if(!silent) loud++;
          const vb = silent || blob;
          if(vb.size > Cloud.MAX_UPLOAD) throw new Error('Hay un video de más de 50 MB. Quítalo o usa uno más corto.');
          const vp = await Cloud.uploadWeb(`${base}${n}.mp4`, vb);
          const poster = await videoPoster(blob);
          payload.push({ kind: 'video', path: vp, posterPath: await Cloud.uploadWeb(`${base}${n}-poster.jpg`, poster) });
        } else {
          const img = await loadImage(blob);
          const full = await toJpeg(img, 1500, .85), thumb = await toJpeg(img, 700, .8);
          payload.push({ kind: 'photo', path: await Cloud.uploadWeb(`${base}${n}.jpg`, full), thumbPath: await Cloud.uploadWeb(`${base}${n}-thumb.jpg`, thumb) });
        }
      }
      if(!payload.length) throw new Error('Los archivos elegidos ya no se pueden leer en este teléfono. Vuelve a agregarlos en Editar.');
      step('Publicando en la web…');
      const r = await Cloud.invoke('publish-portfolio', { serviceId: j.id, title, category: $('p-cat').value, items: payload });
      j.web = 'done'; j.webId = r.id; j.sync = 'pending'; await dbPut(j); syncSoon(); await reloadJobs();
      openSheet(`<div style="text-align:center;padding:20px 0 10px"><div style="font-size:40px">✅</div><h2 style="margin:10px 0 6px">Publicado</h2>
        <p class="meta">Aparece en el portafolio en 1 o 2 minutos, cuando la web termine de actualizarse.${lost ? ` ${lost} video(s) no se pudieron leer en el teléfono y no se publicaron; vuelve a agregarlos en Editar si los quieres.` : ''}${loud ? ` No se pudo quitar el sonido de ${loud} video(s).` : ''}</p>
        <div class="actions" style="justify-content:center"><a class="btn" href="../portfolio/" target="_blank" rel="noopener">Ver portafolio</a></div></div>`);
    } catch(e){ console.error(e); $('p-err').textContent = e.message || 'No se pudo publicar'; btn.disabled = false; btn.textContent = 'Publicar ahora'; }
  });
}
window.PUB = { open, defaultTitle };
})();
