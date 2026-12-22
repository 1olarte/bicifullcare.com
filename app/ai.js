/* Bicifull Care private app: AI helpers, through the Supabase function "ai-assist"
   (Gemini identifies the bike, Claude writes the captions).
   - detectBike(media): proposes brand / model / type from the Upload photos.
   - caption(id): writes an English Instagram caption for a service (no client name, phone or address). */
(function(){
const PREF = ['ready', 'other', 'teardown', 'cassetteBefore', 'cassetteAfter'];

function loadImage(src){ return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Imagen no válida')); i.src = src; }); }
async function toB64(m, max){
  const blob = await Cloud.blobFor(m), u = URL.createObjectURL(blob);
  try {
    const img = await loadImage(u), s = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return { media_type: 'image/jpeg', data: c.toDataURL('image/jpeg', .85).split(',')[1] };
  } finally { URL.revokeObjectURL(u); }
}
function photosOf(media, n){
  const out = [];
  PREF.forEach(k => (media?.[k] || []).forEach(m => { if(m && typeof m === 'object' && !isVideo(m) && out.length < n) out.push(m); }));
  return out;
}
function ready(msg){
  if(!window.Cloud || !Cloud.session){ cloudSheet(msg); return false; }
  if(!navigator.onLine){ toast('Sin conexión: la IA necesita internet'); return false; }
  return true;
}

/* quiet: automatic run after adding a photo. Never opens the cloud sheet; the reason is thrown as a message. */
async function detectBike(media, quiet){
  if(quiet){
    if(!window.Cloud || !Cloud.session) throw new Error('Conecta la nube para que la IA identifique la bici.');
    if(!navigator.onLine) throw new Error('Sin conexión. Cuando vuelva, toca "Detectar con IA".');
  } else if(!ready('Conecta la nube para usar la IA.')) return null;
  const ph = photosOf(media, 3);
  if(!ph.length) throw new Error('Primero añade una foto de la bici.');
  const images = []; for(const m of ph) images.push(await toB64(m, 1600));   // full saved size: the model name is often small print
  return await Cloud.invoke('ai-assist', { mode: 'bike', images });
}

async function writeCaption(j){
  const svc = j.level === 'other' ? (j.serviceName || 'Service') : ({ wash: "Wash 'n Lube", level2: 'Level 2 service', level3: 'Level 3 premium service' })[j.level];
  const ph = photosOf(j.media || { cassetteAfter: j.photosAfter || [] }, 1);
  const images = ph.length ? [await toB64(ph[0], 1024)] : [];
  let examples = []; try { examples = JSON.parse(localStorage.getItem('bfc_ig_examples') || '[]'); } catch(e){}
  const r = await Cloud.invoke('ai-assist', { mode: 'caption', images, examples,
    service: { brand: j.brand, model: j.model, type: j.bikeType, service: svc, location: j.location, notes: j.notes } });
  return r.caption;
}

function caption(id){
  const j = JOBS.find(x => x.id === id); if(!j) return;
  if(!ready('Conecta la nube para usar la IA.')) return;
  openSheet(`<h2 style="font-size:19px;margin-bottom:4px">Texto para Instagram</h2>
    <p class="meta" style="margin:0 0 12px">Lo escribe la IA con los datos del servicio. Revísalo y edítalo antes de usarlo.</p>
    <textarea id="c-text" style="min-height:220px" placeholder="Escribiendo…">${esc(j.igCaption || '')}</textarea>
    <div class="err" id="c-err"></div>
    <div class="row2" style="margin-top:10px"><button class="btn ghost" id="c-gen">${j.igCaption ? 'Escribir otro' : 'Escribiendo…'}</button><button class="btn" id="c-copy">Copiar</button></div>`);
  const gen = async () => {
    const b = $('c-gen'); b.disabled = true; b.textContent = 'Escribiendo…'; $('c-err').textContent = '';
    try { $('c-text').value = await writeCaption(j); await save(); }
    catch(e){ $('c-err').textContent = e.message || 'Error de la IA'; }
    finally { if($('c-gen')){ b.disabled = false; b.textContent = 'Escribir otro'; } }
  };
  const save = async () => { j.igCaption = $('c-text').value.trim(); j.sync = 'pending'; await dbPut(j); };
  $('c-gen').addEventListener('click', gen);
  $('c-copy').addEventListener('click', async () => { await save(); try { await navigator.clipboard.writeText($('c-text').value); toast('Texto copiado'); } catch(e){ $('c-text').select(); toast('Selecciona y copia el texto'); } });
  if(!j.igCaption) gen();
}

window.AI = { detectBike, caption, write: writeCaption };
})();
