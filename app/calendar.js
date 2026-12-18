/* Bicifull Care private app: Calendario (phase 4).
   Loaded after the main script and uses its helpers (JOBS, LEVELS, esc, openSheet, …).
   Appointments live in their own IndexedDB ("bicifull-app") so /admin's database is never upgraded. */
(function(){
const DUR = { wash: 60, level2: 120, level3: 270, other: 90 };
const STATUS = {
  proposed:  ['Propuesta', 'soonp'],
  confirmed: ['Confirmada', 'ok'],
  changed:   ['Cambio pedido', 'over'],
  cancelled: ['Cancelada', ''],
  done:      ['Hecha', 'ok'],
};
const ACTIVE = ['proposed', 'confirmed', 'changed'];
let APPTS = [], adb = null, calView = 'agenda';

/* ---------- storage ---------- */
function openApptDB(){
  return new Promise((res) => {
    if(adb) return res(adb);
    let r; try { r = indexedDB.open('bicifull-app', 1); } catch(e){ return res(null); }
    r.onupgradeneeded = () => r.result.createObjectStore('appts', { keyPath: 'id' });
    r.onsuccess = () => { adb = r.result; res(adb); }; r.onerror = () => res(null);
  });
}
async function loadAppts(){ const db = await openApptDB(); if(!db) return []; return new Promise((res) => { const q = db.transaction('appts', 'readonly').objectStore('appts').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); }); }
async function putAppt(a){ const db = await openApptDB(); return new Promise((res, rej) => { const t = db.transaction('appts', 'readwrite'); t.objectStore('appts').put(a); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function reloadAppts(){ APPTS = await loadAppts(); updateBadge(); }
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16)));

/* ---------- helpers ---------- */
const zoneOf = (loc) => { const z = (loc || '').split(/[,\n]/)[0].trim(); return /^-?\d+\.\d+$/.test(z) ? 'Ubicación GPS' : (z || 'Sin zona'); };
const clientKeyOf = (x) => waNumber(x.phone) || (x.clientName || '').trim().toLowerCase();
const dateOf = (a) => (a.startsAt || '').slice(0, 10);
const timeOf = (a) => (a.startsAt || '').slice(11, 16);
function fmtDay(iso){ return new Date(iso + 'T12:00:00').toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }); }
function fmtDayEn(iso){ return new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }); }
function lastLocation(j){ const k = clientKeyOf(j); const hit = JOBS.filter(x => clientKeyOf(x) === k && x.location).sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0]; return hit ? hit.location : ''; }
const svcName = (a) => a.level === 'other' ? (a.serviceName || 'Service') : lv(a.level).name;
function proposeMsg(a){ return `Hi ${firstName(a.clientName)}, this is Andrés from Bicifull Care. I'd like to book your ${a.bikeLabel ? a.bikeLabel + ' ' : ''}${svcName(a)} for ${fmtDayEn(dateOf(a))} at ${timeOf(a)}${a.location ? ' at ' + a.location : ''}. Does that work for you?`; }
function confirmMsg(a){ return `Hi ${firstName(a.clientName)}, confirmed! See you on ${fmtDayEn(dateOf(a))} at ${timeOf(a)}${a.location ? ' at ' + a.location : ''} for your ${svcName(a)}. Thank you! Andrés, Bicifull Care`; }
function gcalLink(a){
  const s = new Date(a.startsAt), e = new Date(s.getTime() + (a.durationMin || 60) * 60000), f = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(`Bicifull: ${svcName(a)} · ${a.clientName}`) + '&dates=' + f(s) + '/' + f(e) + '&location=' + encodeURIComponent(a.location || '') + '&details=' + encodeURIComponent(`${a.bikeLabel || ''}\n${a.phone || ''}\n${a.notes || ''}`);
}
/* Due services that do not have an active or future appointment yet. */
function toSchedule(){
  const booked = new Set(APPTS.filter(a => ACTIVE.includes(a.status) || (a.status === 'done' && dateOf(a) >= addDays(todayISO(), -30))).map(a => a.fromJobId || clientKeyOf(a) + '|' + (a.bikeLabel || '').toLowerCase()));
  return dueJobs().filter(j => !booked.has(j.id) && !booked.has(clientKeyOf(j) + '|' + bikeStr(j).toLowerCase()));
}

/* ---------- badge ---------- */
window.updateBadge = updateBadge = function(){
  const n = toSchedule().filter(j => daysUntil(j.nextDate) <= 7).length + APPTS.filter(a => a.status === 'changed').length;
  $('cal-badge').hidden = !n; $('cal-badge').textContent = n;
};

/* ---------- view ---------- */
RENDER.calendar = () => {
  const pend = toSchedule(), urgent = pend.filter(j => daysUntil(j.nextDate) <= 14).length;
  const today = todayISO();
  const upcoming = APPTS.filter(a => ACTIVE.includes(a.status) && dateOf(a) >= today).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const changed = APPTS.filter(a => a.status === 'changed');
  return `
    <button class="card" data-cal="pending" style="border-color:${urgent ? 'var(--amber)' : 'var(--line)'}"><div class="row-c"><div class="grow"><h3>Por agendar</h3><div class="meta">${pend.length ? `${pend.length} cliente${pend.length === 1 ? '' : 's'} necesita${pend.length === 1 ? '' : 'n'} servicio${urgent ? ` · ${urgent} en los próximos 14 días o atrasados` : ''}` : 'Nadie pendiente por ahora'}</div></div><span class="btn sm">Ver</span></div></button>
    ${changed.length ? `<div class="hintbox" style="margin:4px 0 10px"><span>${changed.length} cita${changed.length === 1 ? '' : 's'} con cambio pedido por el cliente</span></div>` : ''}
    <div class="seg2" id="cal-tabs" style="margin-top:12px"><button data-v="agenda" class="${calView === 'agenda' ? 'on' : ''}">Agenda</button><button data-v="month" class="${calView === 'month' ? 'on' : ''}">Mes</button></div>
    <div id="cal-body">${calView === 'month' ? monthView() : agendaView(upcoming)}</div>`;
};
function apptCard(a){
  const [st, cls] = STATUS[a.status] || ['', ''];
  return `<button class="card" data-appt="${esc(a.id)}"><div class="row-c"><div style="min-width:52px;text-align:center"><b style="font-family:Jost,sans-serif;font-size:18px">${esc(timeOf(a))}</b><div class="meta" style="margin:0">${Math.round((a.durationMin || 60) / 6) / 10} h</div></div><div class="grow">
    <h3>${esc(a.clientName)}</h3><div class="meta">${esc(a.bikeLabel || '')}${a.bikeLabel ? ' · ' : ''}${esc(zoneOf(a.location))}</div>
    <div style="margin-top:7px"><span class="pill ${cls}">${st}</span><span class="pill ${lv(a.level).cls}">${esc(a.level === 'other' ? (a.serviceName || 'Otro') : lv(a.level).short)}</span></div></div></div></button>`;
}
function agendaView(list){
  if(!list.length) return `<div class="empty">No tienes citas próximas.<br>Toca <b>Por agendar</b> para programar.</div>`;
  const byDay = new Map(); list.forEach(a => { const d = dateOf(a); if(!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(a); });
  return [...byDay.entries()].map(([d, arr]) => {
    const zones = [...new Set(arr.map(a => zoneOf(a.location)))];
    return `<div class="sec" style="text-transform:none;letter-spacing:0;font-size:14px">${esc(fmtDay(d))}<span style="color:var(--dim);font-weight:400;font-size:12px">${esc(zones.join(' · '))}</span></div>${arr.map(apptCard).join('')}`;
  }).join('');
}
let monthCursor = todayISO().slice(0, 7), monthSel = null;
function monthView(){
  const [y, m] = monthCursor.split('-').map(Number), first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7, today = todayISO();
  const active = APPTS.filter(a => ACTIVE.includes(a.status) || a.status === 'done');
  const due = toSchedule();
  let cells = '';
  for(let i = 0; i < lead; i++) cells += '<div></div>';
  for(let d = 1; d <= days; d++){
    const iso = `${y}-${pad(m)}-${pad(d)}`, n = active.filter(a => dateOf(a) === iso).length, dn = due.filter(j => j.nextDate === iso).length;
    cells += `<button class="mday ${iso === today ? 'today' : ''} ${iso === monthSel ? 'sel' : ''}" data-day="${iso}"><span>${d}</span>${n ? `<i class="dot r">${n}</i>` : ''}${dn ? `<i class="dot a"></i>` : ''}</button>`;
  }
  const label = first.toLocaleDateString('es', { month: 'long', year: 'numeric' }).replace(/^./, c => c.toUpperCase());
  const sel = monthSel ? active.filter(a => dateOf(a) === monthSel).sort((a, b) => a.startsAt.localeCompare(b.startsAt)) : [];
  const selDue = monthSel ? due.filter(j => j.nextDate === monthSel) : [];
  return `<div class="mhead"><button class="icon-btn" data-mon="-1">‹</button><b>${esc(label)}</b><button class="icon-btn" data-mon="1">›</button></div>
    <div class="mgrid">${['L','M','M','J','V','S','D'].map(x => `<div class="mdow">${x}</div>`).join('')}${cells}</div>
    <div class="meta" style="margin:8px 0 0"><i class="dot r" style="position:static;display:inline-block">n</i> citas · <i class="dot a" style="position:static;display:inline-block"></i> servicio estimado</div>
    ${monthSel ? `<div class="sec" style="text-transform:none;letter-spacing:0;font-size:14px">${esc(fmtDay(monthSel))}</div>${sel.map(apptCard).join('') || ''}${selDue.map(dueCard).join('')}${!sel.length && !selDue.length ? '<div class="empty">Nada este día.</div>' : ''}` : ''}`;
}
function dueCard(j){
  const d = daysUntil(j.nextDate), l = lv(j.level);
  const st = d < 0 ? `<span class="pill over">Hace ${-d} días</span>` : d <= 14 ? `<span class="pill soonp">En ${d} días</span>` : `<span class="pill ok">${esc(fmtDate(j.nextDate))}</span>`;
  return `<div class="card" style="cursor:default"><div class="row-c"><div class="grow"><h3>${esc(j.clientName || 'Sin nombre')}</h3><div class="meta">${esc(bikeStr(j))} · estimado ${esc(fmtDate(j.nextDate))}</div><div style="margin-top:7px">${st}<span class="pill ${l.cls}">${esc(l.short)}</span></div></div>
    <button class="btn sm" data-sched="${esc(j.id)}">Programar</button></div></div>`;
}
AFTER.calendar = () => {
  const root = document.querySelector('#main .view');
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-cal],[data-appt],[data-sched],[data-v],[data-mon],[data-day]'); if(!t) return;
    if(t.dataset.cal) return pendingSheet();
    if(t.dataset.appt) return apptSheet(t.dataset.appt);
    if(t.dataset.sched) return scheduleSheet({ jobId: t.dataset.sched });
    if(t.dataset.v){ calView = t.dataset.v; return go('calendar'); }
    if(t.dataset.mon){ const [y, m] = monthCursor.split('-').map(Number); const d = new Date(y, m - 1 + Number(t.dataset.mon), 1); monthCursor = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; monthSel = null; return go('calendar'); }
    if(t.dataset.day){ monthSel = t.dataset.day; return go('calendar'); }
  });
};

/* ---------- pop-up: pending, grouped by zone ---------- */
function pendingSheet(){
  const pend = toSchedule();
  const groups = new Map();
  pend.forEach(j => { const z = zoneOf(j.location || lastLocation(j)); if(!groups.has(z)) groups.set(z, []); groups.get(z).push(j); });
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  openSheet(`<h2 style="font-size:19px;margin-bottom:4px">Por agendar</h2>
    <p class="meta" style="margin:0 0 6px">Agrupados por zona para que puedas juntar citas cercanas el mismo día. La fecha es la estimada según el último servicio.</p>
    ${pend.length ? ordered.map(([z, arr]) => `<div class="sec">${esc(z)}<span>${arr.length}</span></div>${arr.sort((a, b) => a.nextDate.localeCompare(b.nextDate)).map(dueCard).join('')}`).join('') : '<div class="empty">Nadie pendiente por agendar.</div>'}`);
  $('sheet-body').onclick = (e) => { const b = e.target.closest('[data-sched]'); if(b) scheduleSheet({ jobId: b.dataset.sched }); };
}

/* ---------- schedule / reschedule ---------- */
function scheduleSheet({ jobId, apptId }){
  const a0 = apptId ? APPTS.find(x => x.id === apptId) : null;
  const j = jobId ? JOBS.find(x => x.id === jobId) : (a0 && a0.fromJobId ? JOBS.find(x => x.id === a0.fromJobId) : null);
  const base = a0 || {
    clientName: j.clientName, phone: j.phone, location: j.location || lastLocation(j), bikeLabel: bikeStr(j), fromJobId: j.id,
    level: j.level === 'wash' ? 'level2' : j.level, serviceName: j.serviceName || '',
    startsAt: (j.nextDate && j.nextDate >= todayISO() ? j.nextDate : addDays(todayISO(), 1)) + 'T10:00',
  };
  base.level = LEVELS[base.level] ? base.level : 'other';
  const day = dateOf(base);
  openSheet(`<h2 style="font-size:19px">${a0 ? 'Cambiar cita' : 'Programar servicio'}</h2>
    <div class="meta" style="margin-bottom:14px">${esc(base.clientName)} · ${esc(base.bikeLabel || '')}${j && j.nextDate ? ` · estimado ${esc(fmtDate(j.nextDate))}` : ''}</div>
    <div class="row2"><div class="f"><label>Fecha</label><input id="s-date" type="date" value="${esc(day)}"></div><div class="f"><label>Hora</label><input id="s-time" type="time" step="900" value="${esc(timeOf(base) || '10:00')}"></div></div>
    <div id="s-dayinfo"></div>
    <div class="row2"><div class="f"><label>Servicio</label><select id="s-level">${Object.entries(LEVELS).map(([k, L]) => `<option value="${k}" ${k === base.level ? 'selected' : ''}>${esc(L.name)}</option>`).join('')}</select></div>
      <div class="f"><label>Duración</label><select id="s-dur">${[60, 90, 120, 180, 270, 300].map(m => `<option value="${m}" ${m === (base.durationMin || DUR[base.level]) ? 'selected' : ''}>${m / 60} h</option>`).join('')}</select></div></div>
    <div class="f" id="s-other-wrap" ${base.level === 'other' ? '' : 'hidden'}><label>¿Qué servicio?</label><input id="s-other" value="${esc(base.serviceName || '')}"></div>
    <div class="f"><label>Lugar</label><input id="s-loc" value="${esc(base.location || '')}" placeholder="Zona o dirección del cliente"></div>
    <div class="f"><label>Notas</label><input id="s-notes" value="${esc(base.notes || '')}"></div>
    <div class="actions"><button class="btn" id="s-send" type="button">Guardar y enviar por WhatsApp</button><button class="btn ghost" id="s-save" type="button">Solo guardar</button></div>`);
  const dayInfo = () => {
    const d = $('s-date').value, same = APPTS.filter(a => a.id !== (a0 && a0.id) && ACTIVE.includes(a.status) && dateOf(a) === d).sort((x, y) => x.startsAt.localeCompare(y.startsAt));
    $('s-dayinfo').innerHTML = same.length ? `<div class="hintbox" style="margin:-4px 0 14px;display:block">Ese día ya tienes: ${same.map(a => `<b>${esc(timeOf(a))}</b> ${esc(a.clientName)} (${esc(zoneOf(a.location))})`).join(' · ')}</div>` : '';
  };
  $('s-date').addEventListener('change', dayInfo); dayInfo();
  $('s-level').addEventListener('change', () => { const k = $('s-level').value; $('s-dur').value = String(DUR[k]); $('s-other-wrap').hidden = k !== 'other'; });
  const save = async (send) => {
    const d = $('s-date').value, t = $('s-time').value;
    if(!d || !t) return toast('Falta fecha u hora');
    const a = { ...(a0 || {}), id: (a0 && a0.id) || newId(), clientName: base.clientName, phone: base.phone, bikeLabel: base.bikeLabel, fromJobId: base.fromJobId || null,
      clientId: base.clientId || (j && j.cloud && j.cloud.clientId) || null,
      startsAt: `${d}T${t}`, level: $('s-level').value, serviceName: $('s-level').value === 'other' ? $('s-other').value.trim() : '', durationMin: Number($('s-dur').value),
      location: $('s-loc').value.trim(), notes: $('s-notes').value.trim(), status: 'proposed', confirmedAt: null, sync: 'pending', updatedAt: Date.now() };
    await putAppt(a); await reloadAppts();
    closeSheet(); toast(a0 ? 'Cita actualizada' : 'Cita propuesta'); go('calendar');
    if(send){ const n = waNumber(a.phone); if(n) window.open('https://wa.me/' + n + '?text=' + encodeURIComponent(proposeMsg(a)), '_blank'); else toast('Este cliente no tiene teléfono'); }
    syncSoon();
  };
  $('s-send').addEventListener('click', () => save(true));
  $('s-save').addEventListener('click', () => save(false));
}

/* ---------- appointment detail: client answer ---------- */
function apptSheet(id){
  const a = APPTS.find(x => x.id === id); if(!a) return;
  const [st, cls] = STATUS[a.status] || ['', ''], n = waNumber(a.phone);
  openSheet(`<h2 style="font-size:19px">${esc(a.clientName)}</h2>
    <div class="meta">${esc(a.bikeLabel || '')}${a.phone ? ' · ' + esc(a.phone) : ''}</div>
    <div class="kv"><span>Estado</span><b><span class="pill ${cls}">${st}</span></b>
      <span>Cuándo</span><b>${esc(fmtDay(dateOf(a)))}, ${esc(timeOf(a))}</b>
      <span>Servicio</span><b>${esc(svcName(a))} · ${Math.round((a.durationMin || 60) / 6) / 10} h</b>
      <span>Lugar</span><b style="font-weight:400">${esc(a.location || '—')}</b>
      ${a.notes ? `<span>Notas</span><b style="font-weight:400">${esc(a.notes)}</b>` : ''}</div>
    <div class="sec">Respuesta del cliente</div>
    <div class="actions" style="margin-top:0">
      ${a.status !== 'confirmed' ? '<button class="btn" data-ap="confirm">Aceptó: confirmar</button>' : ''}
      <button class="btn ghost" data-ap="change">Cambiar día, hora o servicio</button>
      ${a.status !== 'changed' ? '<button class="btn ghost" data-ap="asked">Pidió otro horario</button>' : ''}
    </div>
    <div class="sec">Más</div>
    <div class="actions" style="margin-top:0">
      ${n ? `<button class="btn ghost" data-ap="wa">${a.status === 'confirmed' ? 'Enviar confirmación' : 'Reenviar propuesta'}</button>` : ''}
      <a class="btn ghost" href="${esc(gcalLink(a))}" target="_blank" rel="noopener">Google Calendar</a>
      ${a.location ? `<a class="btn ghost" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.location)}" target="_blank" rel="noopener">Mapa</a>` : ''}
      <button class="btn ghost" data-ap="done">Marcar hecha</button>
      <button class="btn ghost" data-ap="cancel">Cancelar cita</button>
    </div>`);
  $('sheet-body').onclick = async (e) => {
    const b = e.target.closest('[data-ap]'); if(!b) return;
    const act = b.dataset.ap, upd = async (patch, msg) => { Object.assign(a, patch, { sync: 'pending', updatedAt: Date.now() }); await putAppt(a); await reloadAppts(); toast(msg); syncSoon(); };
    if(act === 'confirm'){ await upd({ status: 'confirmed', confirmedAt: new Date().toISOString() }, 'Cita confirmada y bloqueada'); if(n) window.open('https://wa.me/' + n + '?text=' + encodeURIComponent(confirmMsg(a)), '_blank'); go('calendar'); return; }
    if(act === 'change') return scheduleSheet({ apptId: a.id });
    if(act === 'asked'){ await upd({ status: 'changed' }, 'Marcada: el cliente pidió cambio'); closeSheet(); go('calendar'); return; }
    if(act === 'wa'){ window.open('https://wa.me/' + n + '?text=' + encodeURIComponent(a.status === 'confirmed' ? confirmMsg(a) : proposeMsg(a)), '_blank'); return; }
    if(act === 'done'){ await upd({ status: 'done' }, 'Cita hecha. Registra el servicio en + Upload'); closeSheet(); go('calendar'); return; }
    if(act === 'cancel'){ await upd({ status: 'cancelled' }, 'Cita cancelada'); closeSheet(); go('calendar'); return; }
  };
}

/* ---------- styles ---------- */
const css = document.createElement('style');
css.textContent = `
  .mhead{display:flex;align-items:center;justify-content:space-between;margin:4px 0 10px;font-family:Jost,sans-serif;font-size:17px;}
  .mgrid{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;}
  .mdow{text-align:center;font-size:11px;color:var(--dim);padding:4px 0;}
  .mday{position:relative;aspect-ratio:1/1;background:var(--panel);border:1px solid var(--line);border-radius:10px;cursor:pointer;font-size:14px;display:flex;align-items:flex-start;justify-content:flex-start;padding:6px;}
  .mday.today{border-color:var(--red);}
  .mday.sel{background:#2a0c0c;border-color:var(--red);}
  .dot{position:absolute;font-style:normal;font-size:10px;font-weight:700;border-radius:8px;min-width:8px;height:8px;line-height:16px;}
  .dot.r{background:var(--red);color:#fff;right:4px;bottom:4px;height:16px;min-width:16px;text-align:center;padding:0 3px;}
  .dot.a{background:var(--amber);left:6px;bottom:6px;width:8px;}
`;
document.head.appendChild(css);

/* ---------- cloud sync hook + boot ---------- */
window.CAL = {
  async sync(){ if(!window.Cloud || !Cloud.session) return { pushed: 0, pulled: 0 }; const r = await Cloud.syncAppts({ appts: APPTS, put: putAppt, waNumber }); await reloadAppts(); return r; },
  reload: reloadAppts,
  async renameClient(key, { clientName, phone }){
    for(const a of APPTS.filter(x => clientKeyOf(x) === key)){ a.clientName = clientName; a.phone = phone; a.sync = 'pending'; await putAppt(a); }
    await reloadAppts();
  },
  get appts(){ return APPTS; },
};
reloadAppts().then(() => { if(typeof current !== 'undefined' && current === 'calendar') go('calendar'); });
})();
