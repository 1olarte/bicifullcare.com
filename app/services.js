/* Bicifull Care private app: "Servicios" — every service by month / year / all time,
   with business metrics (income, tickets, clients, service mix, zones, brands, top clients)
   and a CSV export of the period. Reads JOBS from index.html. */
(function(){
const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const MES3 = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
let per = 'month';                         // month | year | all
let anchor = todayISO().slice(0, 7);       // YYYY-MM
let q = '', cat = 'all';

const money = (n) => Math.round(n).toLocaleString('en');
const val = (j) => Number(j.value) || 0;
const ckey = (j) => waNumber(j.phone) || (j.clientName || '').trim().toLowerCase() || j.id;
function key(){ return per === 'month' ? anchor : per === 'year' ? anchor.slice(0, 4) : ''; }
function prevKey(){
  if(per === 'month'){ const [y, m] = anchor.split('-').map(Number); const d = new Date(y, m - 2, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
  if(per === 'year') return String(+anchor.slice(0, 4) - 1);
  return null;
}
function label(){
  if(per === 'month'){ const [y, m] = anchor.split('-').map(Number); return `${MESES[m - 1]} ${y}`; }
  return per === 'year' ? anchor.slice(0, 4) : 'Todo el historial';
}
function move(step){
  const [y, m] = anchor.split('-').map(Number);
  const d = per === 'year' ? new Date(y + step, m - 1, 1) : new Date(y, m - 1 + step, 1);
  anchor = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
const inP = (j, k) => (j.date || '').startsWith(k);
function delta(now, before){
  if(before == null) return '';
  if(!before) return now ? '<small class="up">nuevo</small>' : '';
  const p = Math.round((now - before) / before * 100);
  return `<small class="${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p)}%</small>`;
}

/* ---------- chart: income per day (month), per month (year) or per year (all) ---------- */
function buckets(jobs){
  if(per === 'month'){
    const [y, m] = anchor.split('-').map(Number), days = new Date(y, m, 0).getDate();
    const b = Array.from({ length: days }, (_, i) => ({ k: `${anchor}-${pad(i + 1)}`, t: String(i + 1), tip: `${i + 1} ${MES3[m - 1]}`, v: 0, n: 0 }));
    jobs.forEach(j => { const d = +(j.date || '').slice(8, 10); if(b[d - 1]){ b[d - 1].v += val(j); b[d - 1].n++; } });
    return b;
  }
  if(per === 'year'){
    const y = anchor.slice(0, 4);
    const b = MES3.map((t, i) => ({ k: `${y}-${pad(i + 1)}`, t, tip: `${MESES[i]} ${y}`, v: 0, n: 0 }));
    jobs.forEach(j => { const mm = +(j.date || '').slice(5, 7); if(b[mm - 1]){ b[mm - 1].v += val(j); b[mm - 1].n++; } });
    return b;
  }
  const years = [...new Set(JOBS.map(j => (j.date || '').slice(0, 4)).filter(Boolean))].sort();
  return years.map(y => { const js = jobs.filter(j => inP(j, y)); return { k: y, t: y, tip: y, v: js.reduce((s, j) => s + val(j), 0), n: js.length }; });
}
function chart(b){
  if(!b.length) return '';
  const W = 340, H = 120, top = 8, bot = 18, max = Math.max(...b.map(x => x.v), 1);
  const slot = W / b.length, bw = Math.max(2, Math.min(28, slot - 2));
  const bars = b.map((x, i) => {
    const h = x.v ? Math.max(3, (H - top - bot) * x.v / max) : 0, xx = i * slot + (slot - bw) / 2, yy = H - bot - h;
    const lab = b.length <= 20 || x.t === '1' || +x.t % 5 === 0 ? `<text x="${xx + bw / 2}" y="${H - 4}" text-anchor="middle">${x.t}</text>` : '';
    return `<g class="cb" data-i="${i}"><rect class="hit" x="${i * slot}" y="0" width="${slot}" height="${H - bot}" fill="transparent"/>${h ? `<path d="M${xx},${H - bot} V${yy + Math.min(4, h)} q0,-4 4,-4 h${bw - 8 > 0 ? bw - 8 : 0} q4,0 4,4 V${H - bot} Z" class="bar"/>` : ''}${lab}</g>`;
  }).join('');
  return `<div class="chartbox"><div class="ctip" id="s-tip">Toca una barra para ver el detalle</div>
    <svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Ingresos por ${per === 'month' ? 'día' : per === 'year' ? 'mes' : 'año'}">
    <line x1="0" x2="${W}" y1="${H - bot}" y2="${H - bot}" class="axis"/>${bars}</svg></div>`;
}

/* ---------- ranking rows (one measure, one hue) ---------- */
function rows(list, fmt){
  if(!list.length) return '<div class="meta">Sin datos en este periodo.</div>';
  const max = Math.max(...list.map(x => x.v), 1);
  return list.map(x => `<div class="rk"><div class="rk-t"><span>${x.html || esc(x.k)}</span><b>${fmt(x)}</b></div><div class="rk-b"><i style="width:${Math.max(2, x.v / max * 100)}%"></i></div></div>`).join('');
}
function top(jobs, by, n, measure){
  const m = new Map();
  jobs.forEach(j => { const k = by(j); if(!k) return; const o = m.get(k) || { k, v: 0, n: 0, a: 0 }; o.n++; o.a += val(j); o.v = measure === 'aed' ? o.a : o.n; m.set(k, o); });
  return [...m.values()].sort((a, b) => b.v - a.v).slice(0, n);
}

function metrics(){
  const k = key(), jobs = k ? JOBS.filter(j => inP(j, k)) : JOBS.slice();
  const pk = prevKey(), prev = pk ? JOBS.filter(j => inP(j, pk)) : null;
  const inc = jobs.reduce((s, j) => s + val(j), 0), pInc = prev ? prev.reduce((s, j) => s + val(j), 0) : null;
  const clients = new Set(jobs.map(ckey));
  const first = new Map(); [...JOBS].sort((a, b) => (a.date || '').localeCompare(b.date || '')).forEach(j => { const c = ckey(j); if(!first.has(c)) first.set(c, j.date || ''); });
  const fresh = [...clients].filter(c => k ? (first.get(c) || '').startsWith(k) : false).length;
  const paid = jobs.filter(j => val(j) > 0), avg = paid.length ? inc / paid.length : 0;
  const bikes = new Set(jobs.map(j => ckey(j) + '|' + bikeStr(j).toLowerCase())).size;
  const mix = ['wash', 'level2', 'level3', 'other'].map(l => { const js = jobs.filter(j => (LEVELS[j.level] ? j.level : 'other') === l); return { k: l, html: `<span class="pill ${lv(l).cls}">${esc(lv(l).name)}</span>${js.length}`, v: js.reduce((s, j) => s + val(j), 0), n: js.length }; }).filter(x => x.n);
  const zones = top(jobs, j => (j.location || '').split(',')[0].trim(), 5, 'n');
  const brands = top(jobs, j => (j.brand || '').trim(), 5, 'n');
  const best = top(jobs, j => j.clientName && j.clientName !== 'Sin nombre' ? j.clientName : '', 5, 'aed');
  const nextDue = JOBS.filter(j => j.nextDate && !j.nextDismissed && daysUntil(j.nextDate) >= 0 && daysUntil(j.nextDate) <= 30).length;
  return `
    <div class="stats">
      <div class="stat"><b>${money(inc)}</b><span>AED ingresos ${delta(inc, pInc)}</span></div>
      <div class="stat"><b>${jobs.length}</b><span>Servicios ${delta(jobs.length, prev ? prev.length : null)}</span></div>
      <div class="stat"><b>${money(avg)}</b><span>AED ticket promedio</span></div>
      <div class="stat"><b>${clients.size}</b><span>Clientes${k ? ` · ${fresh} nuevo${fresh === 1 ? '' : 's'}` : ''}</span></div>
      <div class="stat"><b>${bikes}</b><span>Bicis atendidas</span></div>
      <div class="stat"><b>${nextDue}</b><span>Por volver (30 días)</span></div>
    </div>
    ${pk ? `<div class="meta" style="margin:8px 2px 0">Comparado con ${per === 'month' ? 'el mes anterior' : 'el año anterior'}: ${money(pInc)} AED en ${prev.length} servicios.</div>` : ''}
    <div class="sec">Ingresos por ${per === 'month' ? 'día' : per === 'year' ? 'mes' : 'año'}</div>
    ${chart(buckets(jobs))}
    <div class="sec">Tipo de servicio</div>
    <div class="panel">${rows(mix, x => `${money(x.v)} AED`)}</div>
    <div class="two">
      <div><div class="sec">Zonas</div><div class="panel">${rows(zones, x => x.n)}</div></div>
      <div><div class="sec">Marcas</div><div class="panel">${rows(brands, x => x.n)}</div></div>
    </div>
    <div class="sec">Mejores clientes</div>
    <div class="panel">${rows(best, x => `${money(x.a)} AED · ${x.n}`)}</div>`;
}

function list(){
  const k = key(), s = q.toLowerCase().trim();
  const jobs = JOBS.filter(j => (!k || inP(j, k)) && (cat === 'all' || (LEVELS[j.level] ? j.level : 'other') === cat)
    && (!s || [j.clientName, j.phone, j.location, j.brand, j.model, j.notes, j.serviceName].join(' ').toLowerCase().includes(s)))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
  $('s-count').textContent = `${jobs.length} · ${money(jobs.reduce((t, j) => t + val(j), 0))} AED`;
  if(!jobs.length){ $('s-list').innerHTML = `<div class="empty">No hay servicios ${s || cat !== 'all' ? 'con ese filtro' : 'en este periodo'}.</div>`; return; }
  let html = '', last = '';
  jobs.forEach(j => {
    const g = per === 'month' ? (j.date || '') : (j.date || '').slice(0, 7);
    if(g !== last){
      last = g;
      const t = per === 'month' ? fmtDate(g) : g ? `${MESES[+g.slice(5, 7) - 1]} ${g.slice(0, 4)}` : 'Sin fecha';
      const tot = jobs.filter(x => (per === 'month' ? (x.date || '') : (x.date || '').slice(0, 7)) === g);
      html += `<div class="dayhd"><span>${esc(t)}</span><span>${tot.length} · ${money(tot.reduce((a, x) => a + val(x), 0))} AED</span></div>`;
    }
    html += jobCard(j);
  });
  $('s-list').innerHTML = html;
}

function csv(){
  const k = key(), jobs = JOBS.filter(j => !k || inP(j, k)).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const cell = (v) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['Fecha', 'Cliente', 'Teléfono', 'Zona', 'Marca', 'Modelo', 'Tipo', 'Servicio', 'Valor AED', 'Próximo', 'Notas'];
  const lines = jobs.map(j => [j.date, j.clientName, j.phone, j.location, j.brand, j.model, j.bikeType, levelName(j), val(j) || '', j.nextDate, j.notes].map(cell).join(','));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + [head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = `bicifull-servicios-${k || 'todo'}.csv`; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 1500);
  toast(`${jobs.length} servicios exportados`);
}

TITLES.services = 'Servicios';
RENDER.services = () => `
  <div class="seg wide" id="s-per">${[['month', 'Mes'], ['year', 'Año'], ['all', 'Todo']].map(([k, t]) => `<button data-p="${k}" class="${per === k ? 'on' : ''}">${t}</button>`).join('')}</div>
  <div class="mnav" ${per === 'all' ? 'hidden' : ''}><button class="btn sm ghost" id="s-prev" aria-label="Anterior">‹</button><b id="s-label">${esc(label())}</b><button class="btn sm ghost" id="s-next" aria-label="Siguiente">›</button></div>
  ${per === 'all' ? `<div class="mnav"><b>${esc(label())}</b></div>` : ''}
  <div id="s-metrics">${metrics()}</div>
  <div class="sec">Servicios <span id="s-count" style="color:var(--dim);letter-spacing:0;text-transform:none;font-weight:500"></span></div>
  <div class="search">${ICON_SEARCH}<input id="s-q" placeholder="Buscar cliente, bici, zona, notas…" value="${esc(q)}" autocomplete="off"></div>
  <div class="chips" id="s-cats">${[['all', 'Todos'], ['wash', 'W&L'], ['level2', 'L2'], ['level3', 'L3'], ['other', 'Otro']].map(([k, t]) => `<button class="chip ${cat === k ? 'on' : ''}" data-cat="${k}">${t}</button>`).join('')}</div>
  <div id="s-list"></div>
  <div class="actions" style="justify-content:center;margin-top:16px"><button class="btn ghost" id="s-csv">Descargar ${per === 'all' ? 'todo' : 'este periodo'} (Excel/CSV)</button></div>`;
AFTER.services = () => {
  const redraw = () => go('services');
  $('s-per').addEventListener('click', (e) => { const b = e.target.closest('button'); if(!b) return; per = b.dataset.p; redraw(); });
  $('s-prev')?.addEventListener('click', () => { move(-1); redraw(); });
  $('s-next')?.addEventListener('click', () => { move(1); redraw(); });
  $('s-q').addEventListener('input', (e) => { q = e.target.value; list(); });
  $('s-cats').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if(!b) return; cat = b.dataset.cat; document.querySelectorAll('#s-cats .chip').forEach(x => x.classList.toggle('on', x === b)); list(); });
  $('s-csv').addEventListener('click', csv);
  // chart tooltip (tap or hover)
  const b = buckets(key() ? JOBS.filter(j => inP(j, key())) : JOBS.slice());
  const tip = $('s-tip'), svg = document.querySelector('#s-metrics svg.chart');
  const show = (e) => { const g = e.target.closest('.cb'); if(!g) return; const x = b[+g.dataset.i]; svg.querySelectorAll('.cb').forEach(n => n.classList.toggle('sel', n === g)); tip.innerHTML = `<b>${esc(x.tip)}</b> · ${money(x.v)} AED · ${x.n} servicio${x.n === 1 ? '' : 's'}`; };
  svg?.addEventListener('pointerover', show); svg?.addEventListener('click', show);
  list();
};
})();
