/* Bicifull Care: service report / invoice PDF for the private app.
   Same layout as /admin (copied from admin/index.html buildPDF), English for clients.
   Needs ../admin/jspdf.umd.min.js (loaded on demand by the app). */
(function(){
const LEVELS = {
  wash:   { name: "Wash 'n Lube", items: ['Full wash and cleaning','Brake & gear setup','Chain & cable lubrication','Air calibration'] },
  level2: { name: 'Level 2',      items: ['Bearings check','Re-grease seatpost','Pistons lubrication','Torque check','Tire fitting','Rust-free screws','General diagnostic','Pulley greasing'] },
  level3: { name: 'Level 3',      items: ['Complete bike disassembly','Headset greasing','Bottom bracket greasing','Hubs greasing','Hub core greasing','Fine-tune adjustments','Suspension diagnostic'] },
  other:  { name: 'Other service', items: [] },
};
const COMPONENTS = ['Brakes','Drivetrain','Tires','Bearings','Suspension'];
function fmtDate(iso){ if(!iso) return ''; return new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }); }
const bikeStr = (j) => [j.brand, j.model].filter(Boolean).join(' ') || j.bikeType || 'bike';
const pdfSafe = (s) => String(s ?? '').replace(/[—–]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/·/g, '|').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
let _logo;
async function getLogo(){
  if(_logo !== undefined) return _logo;
  try{
    const bl = await (await fetch('/images/logo.png')).blob();
    const d = await new Promise((r, j) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = j; fr.readAsDataURL(bl); });
    const dim = await new Promise((r, j) => { const i = new Image(); i.onload = () => r({ w: i.width, h: i.height }); i.onerror = j; i.src = d; });
    _logo = { d, ...dim };
  } catch(e){ _logo = null; }
  return _logo;
}
async function buildPDF(j){
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 14, S = pdfSafe; let y = 0;
  const logo = await getLogo();
  const L = LEVELS[j.level];

  // header
  doc.setFillColor(18, 18, 18); doc.rect(0, 0, W, 32, 'F');
  if(logo) doc.addImage(logo.d, 'PNG', M, 8, logo.w * (16 / logo.h), 16);
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.text('SERVICE REPORT', W - M, 16, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(170, 170, 170); doc.text('Professional bike care at your doorstep | Abu Dhabi', W - M, 22, { align: 'right' });
  doc.setFillColor(226, 19, 19); doc.rect(0, 32, W, 1.2, 'F');
  y = 46;

  const ensure = (h) => { if(y + h > H - 20){ doc.addPage(); y = 22; } };
  const section = (t, need = 0) => { ensure(16 + need); doc.setFillColor(226, 19, 19); doc.rect(M, y - 3.4, 1.6, 4.8, 'F'); doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(20, 20, 20); doc.text(t.toUpperCase(), M + 4, y); doc.setDrawColor(225, 225, 225); doc.setLineWidth(0.2); doc.line(M, y + 2.6, W - M, y + 2.6); y += 10; };
  const paragraph = (text, size = 10) => { doc.setFont('helvetica', 'normal'); doc.setFontSize(size); doc.setTextColor(50, 50, 50); const lines = doc.splitTextToSize(S(text), W - 2 * M); lines.forEach(l => { ensure(5.2); doc.text(l, M, y); y += 5; }); y += 2; };

  // info grid
  const info = [
    ['CLIENT', j.clientName], ['BIKE', bikeStr(j) + (j.bikeType ? ' (' + j.bikeType + ')' : '')],
    ['SERVICE', L.name + (j.showPrice && j.value != null ? ' - ' + j.value + ' AED' : '')], ['DATE', fmtDate(j.date)],
    ['REPORT NO.', 'BC-' + j.id.slice(-6).toUpperCase()], ['NEXT SERVICE', j.nextDate ? fmtDate(j.nextDate) : 'As needed'],
  ];
  info.forEach((it, i) => {
    const x = M + (i % 2) * 94, yy = y + Math.floor(i / 2) * 13;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(130, 130, 130); doc.text(it[0], x, yy);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(20, 20, 20); doc.text(S(it[1]).slice(0, 44), x, yy + 5.5);
  });
  y += 3 * 13 + 4;

  // photos
  const B = j.photosBefore || [], A = j.photosAfter || [], n = Math.max(B.length, A.length);
  if(n){
    section('Before & after');
    const fit = (p, x, yy, bw, bh) => {
      doc.setFillColor(244, 244, 244); doc.rect(x, yy, bw, bh, 'F');
      const s = Math.min(bw / p.w, bh / p.h), w = p.w * s, h = p.h * s;
      doc.addImage(p.d, 'JPEG', x + (bw - w) / 2, yy + (bh - h) / 2, w, h);
    };
    for(let i = 0; i < n; i++){
      ensure(72);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(226, 19, 19);
      if(B[i]) doc.text('BEFORE', M, y); if(A[i]) doc.text('AFTER', M + 94, y);
      y += 2.5;
      if(B[i]) fit(B[i], M, y, 88, 64); if(A[i]) fit(A[i], M + 94, y, 88, 64);
      y += 70;
    }
  }

  // checklist
  const items = [...L.items.map(nm => ({ nm, done: !!(j.checklist || {})[nm] })), ...(j.extras || []).map(nm => ({ nm: nm + ' (extra)', done: true }))];
  const rows = Math.ceil(items.length / 2);
  section('Service checklist - ' + L.name, rows * 7 + 2);
  items.forEach((it, i) => {
    const x = M + (i % 2) * 94, yy = y + Math.floor(i / 2) * 7;
    doc.setDrawColor(170, 170, 170); doc.setLineWidth(0.3); doc.rect(x, yy - 3.2, 3.8, 3.8);
    if(it.done){ doc.setDrawColor(226, 19, 19); doc.setLineWidth(0.6); doc.line(x + 0.7, yy - 1.2, x + 1.6, yy - 0.2); doc.line(x + 1.6, yy - 0.2, x + 3.3, yy - 2.7); }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(it.done ? 30 : 150, it.done ? 30 : 150, it.done ? 30 : 150); doc.text(S(it.nm).slice(0, 46), x + 6, yy);
  });
  y += rows * 7 + 4;

  // conditions
  const cond = COMPONENTS.filter(c => (j.conditions || {})[c]);
  if(cond.length){
    section('Component condition', cond.length * 7.5 + 8);
    const col = { 'Good': [30, 150, 90], 'Needs attention': [200, 130, 10], 'Requires inspection': [200, 130, 10], 'Inspected': [60, 110, 190], 'Replaced': [60, 110, 190], 'N/A': [130, 130, 130] };
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(130, 130, 130); doc.text('COMPONENT', M, y); doc.text('CONDITION', M + 70, y); y += 3;
    cond.forEach((c, i) => {
      ensure(8); if(i % 2 === 0){ doc.setFillColor(248, 248, 248); doc.rect(M, y - 2, W - 2 * M, 7.5, 'F'); }
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(30, 30, 30); doc.text(c, M + 2, y + 3);
      const v = j.conditions[c], rgb = col[v] || [30, 30, 30]; doc.setFont('helvetica', 'bold'); doc.setTextColor(rgb[0], rgb[1], rgb[2]); doc.text(S(v), M + 70, y + 3); y += 7.5;
    });
    y += 5;
  }

  if(j.parts){ section('Parts used', 12); paragraph(j.parts); }
  if(j.notes){ section("Mechanic's notes", 14); paragraph(j.notes); }

  // next maintenance
  const reco = doc.splitTextToSize(S(j.reco || 'As needed, depending on use.'), W - 2 * M - 8);
  const bh = reco.length * 5 + (j.nextDate ? 9 : 2) + 3;
  section('Next recommended maintenance', bh + 2);
  doc.setFillColor(250, 242, 242); doc.setDrawColor(226, 19, 19); doc.setLineWidth(0.3); doc.rect(M, y - 2, W - 2 * M, bh, 'FD');
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(40, 40, 40); let yy = y + 3; reco.forEach(l => { doc.text(l, M + 4, yy); yy += 5; });
  if(j.nextDate){ doc.setFont('helvetica', 'bold'); doc.setTextColor(226, 19, 19); doc.text('Suggested date: ' + fmtDate(j.nextDate), M + 4, yy + 2); }
  y += bh + 6;

  // footer on every page
  const pages = doc.getNumberOfPages();
  for(let p = 1; p <= pages; p++){
    doc.setPage(p);
    if(p > 1){ doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(150, 150, 150); doc.text(S('Bicifull Care | Service report | ' + j.clientName), M, 12); doc.setDrawColor(226, 19, 19); doc.setLineWidth(0.6); doc.line(M, 15, W - M, 15); }
    doc.setDrawColor(225, 225, 225); doc.setLineWidth(0.2); doc.line(M, H - 15, W - M, H - 15);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.8); doc.setTextColor(120, 120, 120);
    doc.text('Thank you for choosing Bicifull Care  |  bicifullcare.com  |  Instagram @bicifullcare  |  +971 52 795 1828', W / 2, H - 10, { align: 'center' });
    doc.text(p + ' / ' + pages, W - M, H - 10, { align: 'right' });
  }
  const filename = S(`Bicifull-Report_${j.clientName.replace(/\s+/g, '-')}_${j.date}.pdf`).replace(/[^\w.\-]/g, '');
  return { doc, filename };
}
window.BFCReport = { LEVELS, build: async (j) => {
  // "Other" services carry their own name; give buildPDF a level entry for it.
  const jj = { ...j, level: LEVELS[j.level] ? j.level : 'other' };
  if(jj.level === 'other' && j.serviceName) LEVELS.other = { name: j.serviceName, items: [] };
  try { return await buildPDF(jj); } finally { LEVELS.other = { name: 'Other service', items: [] }; }
}};
})();
