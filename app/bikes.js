/* Bicifull Care private app: Garage bikes.
   - Every bike from the services (all of them, not only the ones made in the app) plus the
     portfolio bikes that are not linked to a client yet.
   - Tap a bike: its client and service history, edit brand/model/type, assign or change its client.
   - Tap a portfolio bike without client: "Asignar cliente" creates its service record so it shows
     up in Clientes, Servicios and the Calendario. Reads JOBS / SITE from index.html. */
(function(){
const NO_CLIENT = (j) => !j.clientName || j.clientName === 'Sin nombre';
const ckey = (j) => waNumber(j.phone) || (j.clientName || '').trim().toLowerCase() || j.id;
const bkey = (j) => (NO_CLIENT(j) && !waNumber(j.phone) ? 'nc:' + (j.webId || j.id) : ckey(j)) + '|' + bikeStr(j).toLowerCase();

function bikeGroups(){
  const m = new Map();
  JOBS.forEach(j => {
    const k = bkey(j);
    if(!m.has(k)) m.set(k, { key: k, jobs: [] });
    m.get(k).jobs.push(j);
  });
  return [...m.values()].map(g => {
    g.jobs.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const j = g.jobs[0];
    g.title = bikeStr(j); g.client = NO_CLIENT(j) ? '' : j.clientName; g.cat = LEVELS[j.level] ? j.level : 'other';
    g.cover = cover(g.jobs);
    g.search = [g.title, j.brand, j.model, j.bikeType, j.clientName, j.phone, j.location].join(' ');
    return g;
  });
}
function cover(jobs){
  for(const j of jobs){
    const site = j.webId && SITE.find(x => x.id === j.webId);
    if(site) return fixPath(site.cover);
    if(j.siteCover) return j.siteCover;
    const m = j.media || {}, all = [...(m.ready || []), ...(m.cassetteAfter || []), ...(m.teardown || []), ...(m.cassetteBefore || []), ...(m.other || []), ...(j.photosAfter || []), ...(j.photosBefore || [])];
    const p = all.find(x => x && !isVideo(x) && (x.d || x.path));
    if(p) return mediaSrc(p);
  }
  return '';
}
const findGroup = (k) => bikeGroups().find(g => g.key === k);

/* ---------- garage list ---------- */
AFTER.garage = () => {
  const groups = bikeGroups();
  const linked = new Set(JOBS.map(j => j.webId).filter(Boolean));
  const site = SITE.filter(s => !linked.has(s.id));
  const items = [
    ...groups.map(g => ({ id: g.key, kind: 'bike', title: g.title, sub: g.client || 'Sin cliente', cat: g.cat, cover: g.cover, text: g.search, date: g.jobs[0].date || '' })).sort((a, b) => b.date.localeCompare(a.date)),
    ...site.map(s => ({ id: s.id, kind: 'site', title: s.title, sub: 'Web · sin cliente', cat: s.category, cover: fixPath(s.cover), text: s.title })),
  ];
  const draw = () => {
    const q = garageQ.toLowerCase().trim(), mode = views.garage || 'grid';
    const f = items.filter(i => (garageCat === 'all' || (garageCat === 'noclient' ? i.sub.includes('in cliente') : i.cat === garageCat)) && (!q || (i.title + ' ' + i.sub + ' ' + i.text).toLowerCase().includes(q)));
    $('gcount').textContent = `${f.length} bicis · ${groups.length} con servicios · ${site.length} solo en la web`;
    $('glist').className = mode === 'grid' ? 'grid' : 'list';
    $('glist').innerHTML = f.length ? f.map(i => `<button class="tile" data-act="${i.kind === 'bike' ? 'bike' : 'site'}" data-id="${esc(i.id)}"><div class="img${i.cover ? '' : ' noimg'}"${i.cover ? ` style="background-image:url('${esc(i.cover)}')"` : ''}></div><div class="t"><b>${esc(i.title)}<span class="sub">${esc(i.sub)}</span></b><span class="pill ${esc(i.cat)}">${esc(lv(i.cat).short)}</span></div></button>`).join('')
      : `<div class="empty">Nada coincide con tu búsqueda.</div>`;
  };
  const chips = $('gcats');
  if(chips && !chips.querySelector('[data-cat="noclient"]')) chips.insertAdjacentHTML('beforeend', `<button class="chip ${garageCat === 'noclient' ? 'on' : ''}" data-cat="noclient">Sin cliente</button>`);
  $('gq').addEventListener('input', (e) => { garageQ = e.target.value; draw(); });
  chips.addEventListener('click', (e) => { const b = e.target.closest('.chip'); if(!b) return; garageCat = b.dataset.cat; chips.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  document.querySelector('.seg').addEventListener('click', (e) => { const b = e.target.closest('button'); if(!b) return; views.garage = b.dataset.mode; saveViews(); document.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  draw();
};
ACT.bike = (a) => openBike(a.dataset.id);

/* ---------- bike sheet ---------- */
function openBike(k){
  const g = findGroup(k); if(!g) return;
  const j = g.jobs[0], n = waNumber(j.phone);
  const total = g.jobs.reduce((s, x) => s + (Number(x.value) || 0), 0);
  openSheet(`
    ${g.cover ? `<div class="img" style="height:170px;border-radius:12px;background:#222 center/cover;background-image:url('${esc(g.cover)}');margin-bottom:12px"></div>` : ''}
    <div class="row-c"><div class="grow"><h2 style="font-size:20px">${esc(g.title)}</h2>
      <div class="meta">${[j.bikeType, g.client ? esc(g.client) : '<span style="color:var(--amber)">Sin cliente</span>', j.phone && esc(j.phone), j.location && esc(j.location)].filter(Boolean).join(' · ')}</div></div>
      <button class="btn sm ghost" data-act="editbike" data-id="${esc(k)}">✏️ Editar</button></div>
    <div class="kv" style="margin-top:12px"><span>Servicios</span><b>${g.jobs.length}</b><span>Total</span><b>${total.toLocaleString('en')} AED</b><span>Último</span><b>${esc(fmtDate(j.date))}</b>${j.nextDate ? `<span>Próximo</span><b>${esc(fmtDate(j.nextDate))}</b>` : ''}</div>
    <div class="actions">${g.client ? `<button class="btn ghost" data-act="client" data-key="${esc(ckey(j))}">Ver cliente</button>` : `<button class="btn" data-act="editbike" data-id="${esc(k)}">Asignar cliente</button>`}${n ? `<button class="btn ghost" data-act="wa" data-n="${n}" data-t="Hi ${esc(firstName(j.clientName))}, ">WhatsApp</button>` : ''}</div>
    <div class="sec">Historial</div>${g.jobs.map(jobCard).join('')}`);
}
ACT.editbike = (a) => editBike(a.dataset.id);

/* ---------- client picker (existing client, or new with phone) ---------- */
function pickerHtml(cur){
  return `<div class="f"><label>Cliente</label>
    <div id="pk-chosen"></div>
    <div id="pk-find"><div class="search" style="margin:0 0 6px">${ICON_SEARCH}<input id="pk-q" placeholder="Buscar cliente por nombre o teléfono" autocomplete="off"></div><div class="picklist" id="pk-res"></div>
      <button type="button" class="btn sm ghost" id="pk-new">+ Cliente nuevo</button></div>
    <div id="pk-newf" hidden>
      <div class="row2"><div class="f"><label>Nombre *</label><input id="pk-name" autocomplete="off"></div><div class="f"><label>Teléfono / WhatsApp *</label><input id="pk-phone" inputmode="tel" placeholder="+971 5X XXX XXXX"></div></div>
      <div class="f"><label>Ubicación</label><input id="pk-loc" placeholder="Ej: Al Reem Island"></div>
      <button type="button" class="btn sm ghost" id="pk-back">Buscar uno existente</button></div></div>`;
}
function pickerInit(cur){
  const clients = clientsFromJobs().filter(c => c.name && c.name !== 'Sin nombre');
  const st = { mode: cur ? 'existing' : 'none', client: cur || null };
  const chosen = () => {
    $('pk-chosen').innerHTML = st.client ? `<div class="hintbox" style="margin:0 0 6px"><span><b>${esc(st.client.name)}</b>${st.client.phone ? ' · ' + esc(st.client.phone) : ''}</span><button type="button" class="btn sm ghost" id="pk-change">Cambiar</button></div>` : '';
    $('pk-find').hidden = !!st.client || st.mode === 'new'; $('pk-newf').hidden = st.mode !== 'new';
    $('pk-change')?.addEventListener('click', () => { st.client = null; st.mode = 'none'; chosen(); $('pk-q').focus(); });
  };
  $('pk-q').addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase().trim(), d = q.replace(/\D/g, '');
    const f = q ? clients.filter(c => c.name.toLowerCase().includes(q) || (d.length >= 3 && waNumber(c.phone).includes(d))).slice(0, 6) : [];
    $('pk-res').innerHTML = f.map(c => `<button type="button" data-k="${esc(c.key)}">${esc(c.name)}<small>${esc(c.phone || '')} · ${c.bikes.size} bici${c.bikes.size === 1 ? '' : 's'}</small></button>`).join('') || (q ? '<div class="meta" style="margin-bottom:6px">No existe. Créalo como cliente nuevo.</div>' : '');
  });
  $('pk-res').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if(!b) return; st.client = clients.find(c => c.key === b.dataset.k); st.mode = 'existing'; chosen(); });
  $('pk-new').addEventListener('click', () => { st.mode = 'new'; st.client = null; chosen(); $('pk-name').value = $('pk-q').value.replace(/[\d+ ]{6,}/, '').trim(); setTimeout(() => $('pk-name').focus(), 30); });
  $('pk-back').addEventListener('click', () => { st.mode = 'none'; chosen(); });
  chosen();
  // returns { name, phone, location, cloudClientId } or null (no change / nothing chosen), or throws a message
  st.read = () => {
    if(st.mode === 'new'){
      const name = $('pk-name').value.trim(), phone = $('pk-phone').value.trim();
      if(!name || waNumber(phone).length < 7) throw new Error('Escribe nombre y teléfono del cliente nuevo');
      const same = clients.find(c => waNumber(c.phone) === waNumber(phone));
      if(same) return { name: same.name, phone: same.phone, location: $('pk-loc').value.trim() || same.jobs.find(x => x.location)?.location || '', cloudClientId: same.jobs.find(x => x.cloud?.clientId)?.cloud.clientId || null };
      return { name, phone, location: $('pk-loc').value.trim(), cloudClientId: null };
    }
    if(st.client) return { name: st.client.name, phone: st.client.phone, location: st.client.jobs.find(x => x.location)?.location || '', cloudClientId: st.client.jobs.find(x => x.cloud?.clientId)?.cloud.clientId || null, key: st.client.key };
    return null;
  };
  return st;
}
function applyClient(j, c){
  j.clientName = c.name; j.phone = c.phone; j.location = c.location || j.location || ''; j.geo = null;
  // the services move to that client in the cloud: forget the old client/bike ids
  j.cloud = c.cloudClientId ? { clientId: c.cloudClientId, bikeId: null } : null;
}

/* ---------- edit bike ---------- */
function editBike(k){
  const g = findGroup(k); if(!g) return;
  const j = g.jobs[0];
  const cur = g.client ? clientsFromJobs().find(c => c.key === ckey(j)) : null;
  openSheet(`<h2 style="margin:0 0 4px">Editar bici</h2>
    <p class="meta" style="margin:0 0 14px">Se aplica a sus ${g.jobs.length} servicio${g.jobs.length === 1 ? '' : 's'}.</p>
    <form id="eb-form">
      <div class="row2"><div class="f"><label>Marca</label><input id="eb-brand" value="${esc(j.brand || '')}" autocomplete="off"></div>
        <div class="f"><label>Tipo</label><select id="eb-type">${['Road','MTB','Gravel','E-bike','Urban','Other'].map(t => `<option ${j.bikeType === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
      <div class="f"><label>Modelo</label><input id="eb-model" value="${esc(j.model || '')}" autocomplete="off"></div>
      ${pickerHtml()}
      <div style="display:flex;gap:8px;margin-top:6px"><button class="btn ghost" type="button" id="eb-cancel" style="flex:1">Cancelar</button><button class="btn" id="eb-save" style="flex:2">Guardar</button></div>
    </form>`);
  const pk = pickerInit(cur);
  $('eb-cancel').addEventListener('click', () => openBike(k));
  $('eb-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    let c; try { c = pk.read(); } catch(err){ toast(err.message); return; }
    const brand = $('eb-brand').value.trim(), model = $('eb-model').value.trim(), type = $('eb-type').value;
    const bikeChanged = brand !== (j.brand || '') || model !== (j.model || '') || type !== (j.bikeType || '');
    const clientChanged = c && (!cur || c.key !== cur.key);
    if(!bikeChanged && !clientChanged){ openBike(k); return; }
    $('eb-save').disabled = true;
    try {
      for(const x of g.jobs){
        x.brand = brand; x.model = model; x.bikeType = type;
        if(clientChanged) applyClient(x, c);
        else if(bikeChanged && x.cloud?.bikeId) x.bikeRenamed = true;   // same client: rename the bike row in the cloud
        x.sync = 'pending';
        await dbPut(x);
      }
      await reloadJobs(); syncSoon();
      toast(clientChanged ? `Bici asignada a ${c.name}` : 'Bici actualizada');
      if(current === 'garage') go('garage');
      openBike(bikeGroups().find(x => x.jobs.some(y => y.id === j.id))?.key);
    } catch(err){ console.error(err); toast(err.message || 'No se pudo guardar'); $('eb-save').disabled = false; }
  });
}

/* ---------- portfolio bike: view + assign client ---------- */
function splitTitle(t){
  const bike = (t || '').split(/\s+[—–-]\s+/)[0].trim(), parts = bike.split(/\s+/);
  return { brand: parts[0] || '', model: parts.slice(1).join(' ') };
}
window.openSite = function(id){
  const s = SITE.find(x => x.id === id); if(!s) return;
  const media = (s.media || []).filter(m => m.type === 'photo').slice(0, 12);
  openSheet(`
    <h2 style="font-size:19px">${esc(s.title)}</h2>
    <div style="margin-top:8px"><span class="pill ${esc(s.category)}">${esc(lv(s.category).name)}</span><span class="pill">${(s.media || []).length} archivos</span><span class="pill soonp">Sin cliente</span></div>
    <div class="gallery">${media.map(m => `<img loading="lazy" src="${esc(fixPath(m.thumb || m.src))}" alt="">`).join('')}</div>
    <div class="actions"><button class="btn" data-act="assignsite" data-id="${esc(s.id)}">Asignar cliente</button><a class="btn ghost" href="../portfolio/" target="_blank" rel="noopener">Ver en la web</a></div>
    <p class="meta">Al asignarle un cliente se crea su servicio: aparece en Clientes, Servicios y el Calendario. Las fotos siguen en la web.</p>`);
};
ACT.site = (a) => window.openSite(a.dataset.id);
ACT.assignsite = (a) => assignSite(a.dataset.id);
function assignSite(id){
  const s = SITE.find(x => x.id === id); if(!s) return;
  const t = splitTitle(s.title), level = LEVELS[s.category] ? s.category : 'other';
  openSheet(`<h2 style="margin:0 0 4px">Asignar cliente</h2><p class="meta" style="margin:0 0 14px">${esc(s.title)}</p>
    <form id="as-form">
      ${pickerHtml()}
      <div class="row2"><div class="f"><label>Marca</label><input id="as-brand" value="${esc(t.brand)}"></div><div class="f"><label>Tipo</label><select id="as-type">${['Road','MTB','Gravel','E-bike','Urban','Other'].map(x => `<option>${x}</option>`).join('')}</select></div></div>
      <div class="f"><label>Modelo</label><input id="as-model" value="${esc(t.model)}"></div>
      <div class="row2"><div class="f"><label>Fecha del servicio *</label><input id="as-date" type="date" required max="${todayISO()}"></div><div class="f"><label>Valor (AED)</label><input id="as-val" inputmode="decimal" value="${LEVELS[level].price || ''}"></div></div>
      ${level === 'other' ? `<div class="f"><label>Servicio</label><input id="as-svc" value="${esc((s.title.split(/\s+[—–-]\s+/)[1] || '').trim())}"></div>` : ''}
      <div style="display:flex;gap:8px;margin-top:6px"><button class="btn ghost" type="button" id="as-cancel" style="flex:1">Cancelar</button><button class="btn" id="as-save" style="flex:2">Guardar</button></div>
    </form>`);
  const pk = pickerInit(null);
  $('as-cancel').addEventListener('click', () => window.openSite(id));
  $('as-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    let c; try { c = pk.read(); } catch(err){ toast(err.message); return; }
    if(!c){ toast('Elige o crea el cliente'); return; }
    if(!$('as-date').value){ toast('Pon la fecha del servicio'); return; }
    $('as-save').disabled = true;
    const job = {
      id: uid(), createdAt: Date.now(), source: 'web', date: $('as-date').value, level, serviceName: $('as-svc')?.value.trim() || '',
      brand: $('as-brand').value.trim(), model: $('as-model').value.trim(), bikeType: $('as-type').value,
      value: $('as-val').value === '' ? null : Number($('as-val').value), showPrice: true, notes: '', checklist: {}, extras: [], conditions: {}, use: 'normal',
      media: {}, web: 'done', webId: s.id, siteCover: fixPath(s.cover), ig: 'no', sync: 'pending',
    };
    applyClient(job, c);
    try { await dbPut(job); await reloadJobs(); syncSoon(); toast(`Asignada a ${c.name}`); if(current === 'garage') go('garage'); openBike(bkey(job)); }
    catch(err){ console.error(err); toast(err.message || 'No se pudo guardar'); $('as-save').disabled = false; }
  });
}
})();
