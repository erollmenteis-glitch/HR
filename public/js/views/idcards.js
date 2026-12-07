// Staff → ID cards: design and print staff ID cards on a card printer (HiTi CS-200e / CS-220e / CS-290e …).
// Cards are CR80 size (85.6 × 54 mm). Printing opens a separate window whose page size is exactly one card,
// so the card printer driver prints one card per page (front, then back for dual-side printers).
import { db, doc, getDoc, setDoc, serverTimestamp } from '../firebase.js';
import { state, can, school } from '../state.js';
import { $, $$, esc, toast, fmtDate, errMsg } from '../ui.js';
import { loadUsers } from './staff.js';
import { loadJDs, jdFor } from './orgchart.js';
import { loadPhotos, photoOf, initials } from '../photos.js';
import { barcodeSvg } from '../barcode.js';
import { allBranches, myBranch } from '../scope.js';

const DEFAULTS = {
  orientation: 'portrait', color: '#1e3a8a', accent: '#f59e0b', title: 'STAFF ID CARD', titleKm: 'ប័ណ្ណសម្គាល់បុគ្គលិក',
  validUntil: '', showKhmerName: true, showDepartment: true, showBarcode: true, showPhone: false, showBack: true,
  backText: 'This card is the property of the school and must be worn at all times on school premises. If found, please return it to the school office.',
  backTextKm: 'ប័ណ្ណនេះជាកម្មសិទ្ធិរបស់សាលា ហើយត្រូវពាក់ជានិច្ចនៅក្នុងបរិវេណសាលា។ បើរើសបាន សូមប្រគល់ជូនការិយាល័យសាលាវិញ។',
  offsetX: 0, offsetY: 0
};
async function loadDesign() {
  try { const s = await getDoc(doc(db, 'settings', 'idcard')); return { ...DEFAULTS, ...(s.exists() ? s.data() : {}) }; } catch { return { ...DEFAULTS }; }
}

// ---------------------------------------------------------------- card HTML (same for screen preview and print)
export const CARD_CSS = `
.idc { position: relative; overflow: hidden; background: #fff; color: #111827; box-sizing: border-box;
  font-family: "Inter", "Noto Sans Khmer", "Khmer OS", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.idc * { box-sizing: border-box; }
.idc.p { width: 54mm; height: 85.6mm; } .idc.l { width: 85.6mm; height: 54mm; }
.idc-top { background: var(--c); color: #fff; display: flex; align-items: center; gap: 1.6mm; padding: 2mm 2.4mm; }
.idc-top img { width: 8.5mm; height: 8.5mm; object-fit: contain; background: #fff; border-radius: 50%; padding: .5mm; flex: none; }
.idc-school { font-weight: 800; font-size: 2.55mm; line-height: 1.15; letter-spacing: .01em; }
.idc-sub { font-size: 1.75mm; opacity: .9; line-height: 1.2; }
.idc-title { background: var(--a); color: #111; text-align: center; font-weight: 800; font-size: 2.1mm; letter-spacing: .12em; padding: .7mm 1mm; }
.idc-title small { display: block; font-size: 1.8mm; letter-spacing: 0; font-weight: 600; }
.idc-photo { width: 22mm; height: 27.5mm; border-radius: 1.6mm; border: .6mm solid var(--c); overflow: hidden; background: #e5e7eb; display: grid; place-items: center; flex: none; }
.idc-photo img { width: 100%; height: 100%; object-fit: cover; }
.idc-photo span { font-size: 8mm; font-weight: 800; color: #9ca3af; }
.idc-name { font-weight: 800; font-size: 3.1mm; line-height: 1.15; color: var(--c); }
.idc-km { font-size: 2.6mm; font-weight: 600; line-height: 1.3; }
.idc-pos { font-size: 2.3mm; font-weight: 700; line-height: 1.25; margin-top: .6mm; }
.idc-dept, .idc-line { font-size: 2mm; color: #374151; line-height: 1.3; }
.idc-id { font-size: 2.2mm; font-weight: 800; letter-spacing: .05em; margin-top: .6mm; }
.idc-bar { height: 7mm; width: 100%; display: block; }
.idc-bar-wrap { text-align: center; }
.idc-bar-wrap div { font-size: 1.8mm; font-weight: 600; letter-spacing: .12em; }
.idc-foot { position: absolute; left: 0; right: 0; bottom: 0; background: var(--c); color: #fff; font-size: 1.8mm; text-align: center; padding: .9mm 1mm; line-height: 1.2; }
/* portrait front */
.idc.p .idc-body { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 2.2mm 2.5mm 0; gap: .4mm; }
.idc.p .idc-photo { margin-bottom: 1.2mm; }
.idc.p .idc-bar-wrap { position: absolute; left: 4mm; right: 4mm; bottom: 5.6mm; }
/* landscape front */
.idc.l .idc-body { display: flex; gap: 2.6mm; padding: 2.2mm 2.8mm 0; }
.idc.l .idc-info { min-width: 0; display: flex; flex-direction: column; gap: .3mm; }
.idc.l .idc-photo { width: 19mm; height: 24mm; }
.idc.l .idc-bar-wrap { position: absolute; right: 2.8mm; bottom: 5mm; width: 36mm; }
.idc.l .idc-bar { height: 5.5mm; }
/* back */
.idc-back { display: flex; flex-direction: column; height: 100%; }
.idc-back .idc-text { padding: 2.4mm 3mm 0; font-size: 2mm; line-height: 1.4; text-align: center; }
.idc-back .idc-text p { margin: 0 0 1.2mm; }
.idc-back .idc-contact { padding: 0 3mm; font-size: 1.9mm; text-align: center; color: #374151; line-height: 1.35; }
.idc-back .idc-sign { margin: auto 4mm 0; text-align: center; font-size: 1.9mm; padding-bottom: 7mm; }
.idc-back .idc-sign .line { border-top: .25mm solid #111; margin: 7mm 4mm .6mm; }
.idc.l .idc-back .idc-sign { padding-bottom: 6mm; }
.idc.l .idc-back .idc-sign .line { margin-top: 5mm; }
.idc-valid { font-weight: 700; }
`;

const fit = (s, n) => (s || '').length > n ? 'style="font-size:.88em"' : '';
export function cardFront(u, d, ctx) {
  const s = ctx.school(u.branch), photo = photoOf(u.id), o = d.orientation === 'landscape' ? 'l' : 'p';
  const pos = ctx.position(u), km = d.showKhmerName && u.khmerName ? `<div class="idc-km">${esc(u.khmerName)}</div>` : '';
  const id = u.employeeId || '';
  const info = `
      <div class="idc-name" ${fit(u.name, 22)}>${esc(u.name)}</div>${km}
      ${pos.en ? `<div class="idc-pos">${esc(pos.en)}${pos.km ? `<div class="idc-km" style="font-weight:500">${esc(pos.km)}</div>` : ''}</div>` : ''}
      ${d.showDepartment && u.department ? `<div class="idc-dept">${esc(u.department)}</div>` : ''}
      ${d.showPhone && u.phone ? `<div class="idc-line">☎ ${esc(u.phone)}</div>` : ''}
      ${id && !d.showBarcode ? `<div class="idc-id">ID: ${esc(id)}</div>` : ''}`;
  return `<div class="idc ${o}" style="--c:${esc(d.color)};--a:${esc(d.accent)}">
    <div class="idc-top">${s.logo ? `<img src="${esc(s.logo)}" alt="">` : ''}<div><div class="idc-school">${esc(s.name)}</div>${s.subtitle || u.branch ? `<div class="idc-sub">${esc(u.branch || s.subtitle)}</div>` : ''}</div></div>
    <div class="idc-title">${esc(d.title)}${d.titleKm ? `<small>${esc(d.titleKm)}</small>` : ''}</div>
    <div class="idc-body">
      <div class="idc-photo">${photo ? `<img src="${esc(photo)}" alt="">` : `<span>${esc(initials(u.name))}</span>`}</div>
      ${o === 'l' ? `<div class="idc-info">${info}</div>` : info}
    </div>
    ${d.showBarcode && id ? `<div class="idc-bar-wrap">${barcodeSvg(id, { cls: 'idc-bar' })}<div>${esc(id)}</div></div>` : ''}
    <div class="idc-foot">${d.validUntil ? `Valid until · មានសុពលភាពដល់ <span class="idc-valid">${esc(fmtDate(d.validUntil))}</span>` : esc(s.phone || s.website || s.email || '')}</div>
  </div>`;
}
export function cardBack(u, d, ctx) {
  const s = ctx.school(u.branch), o = d.orientation === 'landscape' ? 'l' : 'p';
  const contact = [s.address, [s.phone, s.email].filter(Boolean).join(' · '), s.website].filter(Boolean);
  return `<div class="idc ${o}" style="--c:${esc(d.color)};--a:${esc(d.accent)}"><div class="idc-back">
    <div class="idc-top">${s.logo ? `<img src="${esc(s.logo)}" alt="">` : ''}<div><div class="idc-school">${esc(s.name)}</div></div></div>
    <div class="idc-text">${d.backText ? `<p>${esc(d.backText)}</p>` : ''}${d.backTextKm ? `<p>${esc(d.backTextKm)}</p>` : ''}</div>
    ${contact.length ? `<div class="idc-contact">${contact.map(esc).join('<br>')}</div>` : ''}
    <div class="idc-sign"><div class="line"></div>${esc(s.signerName || '')}${s.signerTitle ? `<br>${esc(s.signerTitle)}` : ''}</div>
    <div class="idc-foot">${d.validUntil ? `Valid until · មានសុពលភាពដល់ <span class="idc-valid">${esc(fmtDate(d.validUntil))}</span>` : `${esc(u.employeeId || '')}`}</div>
  </div></div>`;
}

// ---------------------------------------------------------------- printing
// sides: 'both' (front, back, front, back … for a dual-side printer), 'front', 'back'
// Printed from this page (not a new window) so the Khmer font that is already loaded is used.
// While printing, only the cards are shown and each page is exactly one card.
export function printCards(list, d, ctx, sides = 'both') {
  if (!list.length) return;
  const land = d.orientation === 'landscape', w = land ? '85.6mm' : '54mm', h = land ? '54mm' : '85.6mm';
  const pages = list.flatMap(u => sides === 'both' && d.showBack ? [cardFront(u, d, ctx), cardBack(u, d, ctx)] : sides === 'back' ? [cardBack(u, d, ctx)] : [cardFront(u, d, ctx)]);
  const cleanup = () => { document.getElementById('idc-print-area')?.remove(); document.getElementById('idc-print-style')?.remove(); document.documentElement.classList.remove('idc-printing'); };
  cleanup();
  document.head.insertAdjacentHTML('beforeend', `<style id="idc-print-style">
    @media screen { #idc-print-area { display: none; } }
    @media print {
      @page { size: ${w} ${h}; margin: 0; }
      html.idc-printing, html.idc-printing body { margin: 0 !important; padding: 0 !important; background: #fff !important; min-height: 0 !important; }
      html.idc-printing body > *:not(#idc-print-area) { display: none !important; }
      #idc-print-area .pg { width: ${w}; height: ${h}; overflow: hidden; break-after: page; page-break-after: always; }
      #idc-print-area .pg:last-child { break-after: auto; page-break-after: auto; }
      #idc-print-area .pg > .idc { transform: translate(${Number(d.offsetX) || 0}mm, ${Number(d.offsetY) || 0}mm); }
    }</style>`);
  document.body.insertAdjacentHTML('beforeend', `<div id="idc-print-area" data-no-i18n>${pages.map(p => `<div class="pg">${p}</div>`).join('')}</div>`);
  document.documentElement.classList.add('idc-printing');
  window.addEventListener('afterprint', cleanup, { once: true });
  const imgs = [...document.querySelectorAll('#idc-print-area img')];
  Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))).then(() => setTimeout(() => window.print(), 100));
}

// ---------------------------------------------------------------- page
export async function render(el) {
  if (!can('manageStaff')) { el.innerHTML = '<div class="card empty">Only HR can print staff ID cards.</div>'; return; }
  const [users, jds, design] = await Promise.all([loadUsers(), loadJDs(), loadDesign(), loadPhotos()]);
  let d = design;
  const staff = users.filter(u => u.active !== false && u.employmentStatus !== 'resigned').sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  // Khmer names live in each person's personal information (read one by one: HR can read their own branch)
  const personal = new Map();
  await Promise.all(staff.map(u => getDoc(doc(db, 'staffPersonal', u.id)).then(s => s.exists() && personal.set(u.id, s.data())).catch(() => {})));
  staff.forEach(u => { u.khmerName = personal.get(u.id)?.khmerName || ''; });
  const ctx = {
    school: b => school(b),
    position: u => { const j = jdFor(jds, u.position); return { en: j?.title || u.position || '', km: j?.titleKm || '' }; }
  };
  const depts = [...new Set(staff.map(u => u.department).filter(Boolean))].sort();
  const branches = [...new Set(staff.map(u => u.branch).filter(Boolean))].sort();
  const sample = staff.find(u => photoOf(u.id) && u.employeeId) || staff[0] || { id: 'x', name: 'Sok Dara', employeeId: 'EIS-0001', position: 'Teacher', department: 'Science', branch: myBranch() };

  if (!document.getElementById('idc-css')) document.head.insertAdjacentHTML('beforeend', `<style id="idc-css">${CARD_CSS}</style>`);
  el.innerHTML = `
    <div class="page-head"><h1>Staff ID cards</h1>
      <div class="btn-row"><button class="btn" id="idc-test">🖨 Print a test card</button><button class="btn btn-primary" id="idc-print" disabled>🖨 Print selected cards</button></div></div>
    <p class="muted">Cards are CR80 size (85.6 × 54 mm) for HiTi card printers (CS-200e, CS-220e, CS-290e …).</p>
    <div class="idc-layout">
      <div class="card idc-design">
        <h2>Card design</h2>
        <form id="idc-form" class="stack">
          <div class="row">
            <label>Orientation<select name="orientation"><option value="portrait">Portrait (vertical)</option><option value="landscape">Landscape (horizontal)</option></select></label>
            <label>Valid until<input type="date" name="validUntil"></label>
          </div>
          <div class="row">
            <label>Main colour<input type="color" name="color"></label>
            <label>Title colour<input type="color" name="accent"></label>
          </div>
          <div class="row">
            <label>Card title<input name="title" data-no-i18n></label>
            <label>Card title (Khmer)<input name="titleKm" class="km-input" data-no-i18n></label>
          </div>
          <div class="idc-checks">
            <label class="check"><input type="checkbox" name="showKhmerName"> Name in Khmer</label>
            <label class="check"><input type="checkbox" name="showDepartment"> Department</label>
            <label class="check"><input type="checkbox" name="showPhone"> Phone</label>
            <label class="check"><input type="checkbox" name="showBarcode"> Barcode of the employee ID</label>
            <label class="check"><input type="checkbox" name="showBack"> Print the back of the card</label>
          </div>
          <label>Back of the card<textarea name="backText" rows="3" data-no-i18n></textarea></label>
          <label>Back of the card (Khmer)<textarea name="backTextKm" rows="3" class="km-input" data-no-i18n></textarea></label>
          <details><summary>Printer adjustment</summary>
            <p class="muted small">If the printed card is not centred, move the design (in millimetres, minus = left / up).</p>
            <div class="row"><label>Move right<input type="number" step="0.5" min="-5" max="5" name="offsetX" class="w-num"></label>
              <label>Move down<input type="number" step="0.5" min="-5" max="5" name="offsetY" class="w-num"></label></div>
          </details>
          <p class="muted small">The school name, logo, address, phone and signer come from the staff member's <a href="#/branches">branch</a> or <a href="#/settings">School Settings</a>. Photos come from the staff profiles.</p>
          <div class="btn-row"><button class="btn btn-primary">Save design</button></div>
        </form>
      </div>
      <div class="card idc-preview-card">
        <h2>Preview</h2>
        <div class="idc-preview" id="idc-preview" data-no-i18n></div>
        <details class="idc-tips" open><summary>How to print on the HiTi card printer</summary>
          <ol class="small">
            <li>Tick the staff below and press <b>Print selected cards</b>. The print window opens with one card per page.</li>
            <li>Choose the <b>HiTi</b> printer (Destination / Printer).</li>
            <li>Paper size: <b>CR80</b> (or "Card 54 × 86 mm"); orientation as on the card; margins: <b>None</b>; scale: <b>100%</b> / Actual size.</li>
            <li>Tick <b>Background graphics</b> (More settings) so the colours print.</li>
            <li>Dual-side printer (CS-220e / CS-290e): turn on <b>2-sided printing</b> in the HiTi printer preferences – every second page is the back.<br>
              Single-side printer: print <b>Fronts only</b>, put the cards back in the hopper, then print <b>Backs only</b>.</li>
          </ol>
        </details>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>Staff (${staff.length})</h2>
        <div class="btn-row">
          <input type="search" id="idc-q" placeholder="Search…">
          ${depts.length ? `<select id="idc-dep"><option value="">All departments</option>${depts.map(x => `<option>${esc(x)}</option>`).join('')}</select>` : ''}
          ${allBranches() && branches.length > 1 ? `<select id="idc-br"><option value="">All branches</option>${branches.map(x => `<option>${esc(x)}</option>`).join('')}</select>` : ''}
          <select id="idc-sides"><option value="both">Front and back</option><option value="front">Fronts only</option><option value="back">Backs only</option></select>
        </div></div>
      <p class="muted small" id="idc-warn"></p>
      <div class="table-wrap"><table class="table" id="idc-tbl">
        <thead><tr><th class="sel-col"><input type="checkbox" class="sel-all" title="Select all"></th><th>Staff</th><th>Employee ID</th><th>Position</th><th>Department</th><th>Photo</th><th></th></tr></thead>
        <tbody>${staff.map(u => `<tr data-id="${u.id}" data-dep="${esc(u.department || '')}" data-br="${esc(u.branch || '')}" data-search="${esc([u.name, u.khmerName, u.employeeId, u.position, u.department].join(' ').toLowerCase())}">
          <td class="sel-col"><input type="checkbox" class="sel" value="${u.id}"></td>
          <td><b>${esc(u.name)}</b>${u.khmerName ? `<div class="muted small" data-no-i18n>${esc(u.khmerName)}</div>` : ''}</td>
          <td>${u.employeeId ? esc(u.employeeId) : '<span class="err-text small">missing</span>'}</td>
          <td>${esc(u.position || '-')}</td><td>${esc(u.department || '-')}</td>
          <td>${photoOf(u.id) ? '✓' : '<span class="err-text small">no photo</span>'}</td>
          <td><button class="btn btn-sm" data-pv="${u.id}">Preview</button></td></tr>`).join('')}</tbody></table></div>
    </div>`;

  const f = $('#idc-form');
  const fill = () => { for (const [k, v] of Object.entries(d)) { const i = f.elements[k]; if (!i || i instanceof RadioNodeList) continue; if (i.type === 'checkbox') i.checked = !!v; else i.value = v ?? ''; } };
  const read = () => { const x = { ...d }; for (const k of Object.keys(DEFAULTS)) { const i = f.elements[k]; if (!i) continue; x[k] = i.type === 'checkbox' ? i.checked : i.type === 'number' ? Number(i.value) || 0 : i.value.trim(); } return x; };
  let pvUser = sample;
  const preview = () => { d = read(); $('#idc-preview').innerHTML = `<div class="idc-zoom">${cardFront(pvUser, d, ctx)}</div>${d.showBack ? `<div class="idc-zoom">${cardBack(pvUser, d, ctx)}</div>` : ''}`; };
  fill(); preview();
  f.addEventListener('input', preview); f.addEventListener('change', preview);
  f.onsubmit = async e => {
    e.preventDefault(); d = read();
    try { await setDoc(doc(db, 'settings', 'idcard'), { ...d, updatedAt: serverTimestamp(), updatedBy: state.profile.id }); toast('ID card design saved.'); }
    catch (err) { toast(errMsg(err), 'err'); }
  };

  const tbl = $('#idc-tbl'), all = $('.sel-all', tbl), btn = $('#idc-print');
  const visible = () => $$('tbody tr:not([hidden]) .sel', tbl);
  const picked = () => $$('.sel:checked', tbl).map(c => staff.find(u => u.id === c.value)).filter(Boolean);
  const sync = () => {
    const L = picked(), v = visible();
    btn.disabled = !L.length; btn.textContent = L.length ? `🖨 Print selected cards (${L.length})` : '🖨 Print selected cards';
    all.checked = v.length > 0 && v.every(c => c.checked); all.indeterminate = L.length > 0 && !all.checked;
    const noPhoto = L.filter(u => !photoOf(u.id)).length, noId = L.filter(u => !u.employeeId).length;
    $('#idc-warn').textContent = [noPhoto ? `${noPhoto} selected without a photo.` : '', noId ? `${noId} selected without an employee ID.` : ''].filter(Boolean).join(' ');
  };
  tbl.addEventListener('change', e => { if (e.target === all) visible().forEach(c => { c.checked = all.checked; }); sync(); });
  const filter = () => {
    const q = $('#idc-q').value.toLowerCase(), dep = $('#idc-dep')?.value || '', br = $('#idc-br')?.value || '';
    $$('tbody tr', tbl).forEach(tr => { tr.hidden = !tr.dataset.search.includes(q) || (dep && tr.dataset.dep !== dep) || (br && tr.dataset.br !== br); if (tr.hidden) $('.sel', tr).checked = false; });
    sync();
  };
  $('#idc-q').oninput = filter; $('#idc-dep') && ($('#idc-dep').onchange = filter); $('#idc-br') && ($('#idc-br').onchange = filter);
  $$('[data-pv]', tbl).forEach(b => b.onclick = () => { pvUser = staff.find(u => u.id === b.dataset.pv); preview(); $('#idc-preview').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  btn.onclick = () => printCards(picked(), read(), ctx, $('#idc-sides').value);
  $('#idc-test').onclick = () => printCards([pvUser], read(), ctx, $('#idc-sides').value);
  sync();
}
