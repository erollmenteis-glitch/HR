// Staff → ID cards: card templates (designer with drag & drop, background images, photo background removal)
// and printing on a card printer (HiTi CS-200e / CS-220e / CS-290e …). Cards are CR80 size (85.6 × 54 mm).
import { db, doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, collection, serverTimestamp } from '../firebase.js';
import { state, can, school } from '../state.js';
import { $, $$, esc, toast, confirmBox, errMsg } from '../ui.js';
import { loadUsers } from './staff.js';
import { loadJDs, jdFor } from './orgchart.js';
import { loadPhotos, photoOf } from '../photos.js';
import { allBranches, myBranch } from '../scope.js';
import { SIZE, FIELDS, TYPES, label, newId, presetTemplate, CARD_CSS, renderCard, cardBackground, removePhotoBackground } from './idcard-render.js';

const COL = 'idcardTemplates';
async function loadTemplates() {
  let list = [], old = {};
  try { list = (await getDocs(collection(db, COL))).docs.map(d => ({ id: d.id, ...d.data() })); } catch { /* none */ }
  try { const s = await getDoc(doc(db, 'settings', 'idcard')); if (s.exists()) old = s.data(); } catch { /* none */ }
  // first time: start from the earlier single design (colours, texts, valid until)
  if (!list.length) list = [{ ...presetTemplate(old.orientation || 'portrait', old), name: 'Default card' }];
  list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  return { list, active: old.active && list.some(t => t.id === old.active) ? old.active : list[0].id || '' };
}

// ---------------------------------------------------------------- printing
// sides: 'both' (front, back, front, back … for a dual-side printer), 'front', 'back'.
// Printed from this page so the loaded Khmer font is used; while printing only the cards are shown, one card per page.
export function printCards(list, tpl, ctx, sides = 'both') {
  if (!list.length) return;
  const [w, h] = (SIZE[tpl.orientation] || SIZE.portrait).map(v => v + 'mm');
  const pages = list.flatMap(u => sides === 'both' && tpl.showBack ? [renderCard(u, tpl, 'front', ctx), renderCard(u, tpl, 'back', ctx)]
    : [renderCard(u, tpl, sides === 'back' ? 'back' : 'front', ctx)]);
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
      #idc-print-area .pg > .idc { transform: translate(${Number(tpl.offsetX) || 0}mm, ${Number(tpl.offsetY) || 0}mm); }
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
  const [users, jds, tl] = await Promise.all([loadUsers(), loadJDs(), loadTemplates(), loadPhotos()]);
  const staff = users.filter(u => u.active !== false && u.employmentStatus !== 'resigned').sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const personal = new Map(); // Khmer names are in each person's personal information
  await Promise.all(staff.map(u => getDoc(doc(db, 'staffPersonal', u.id)).then(s => s.exists() && personal.set(u.id, s.data())).catch(() => {})));
  staff.forEach(u => { u.khmerName = u.khmerName || personal.get(u.id)?.khmerName || ''; });

  let templates = tl.list, active = tl.active, tpl = structuredClone(templates.find(t => t.id === active) || templates[0]);
  let src = templates.find(t => t.id === active) || templates[0]; // the list entry being edited
  let side = 'front', sel = null, dirty = !tpl.id;
  const clean = new Map(); // processed photos: uid|tol|fill → data URL
  const pkey = uid => `${uid}|${tpl.photoTol}|${tpl.photoFill}`;
  const ctx = {
    school: b => school(b),
    position: u => { const j = jdFor(jds, u.position); return { en: j?.title || u.position || '', km: j?.titleKm || '' }; },
    photo: uid => (tpl.removePhotoBg && clean.get(pkey(uid))) || photoOf(uid)
  };
  const cleanPhotos = async list => {
    if (!tpl.removePhotoBg) return;
    await Promise.all(list.filter(u => photoOf(u.id) && !clean.has(pkey(u.id)))
      .map(u => removePhotoBackground(photoOf(u.id), Number(tpl.photoTol) || 25, tpl.photoFill || 'transparent').then(d => clean.set(pkey(u.id), d)).catch(() => {})));
  };
  let pvUser = staff.find(u => photoOf(u.id) && u.employeeId) || staff[0] || { id: 'x', name: 'Sok Dara', khmerName: 'សុខ ដារា', employeeId: 'EIS-0001', position: 'Teacher', department: 'Science', branch: myBranch() };
  const depts = [...new Set(staff.map(u => u.department).filter(Boolean))].sort();
  const branches = [...new Set(staff.map(u => u.branch).filter(Boolean))].sort();

  if (!document.getElementById('idc-css')) document.head.insertAdjacentHTML('beforeend', `<style id="idc-css">${CARD_CSS}</style>`);
  el.innerHTML = `
    <div class="page-head"><h1>Staff ID cards</h1>
      <div class="btn-row"><button class="btn" id="idc-test">🖨 Print a test card</button><button class="btn btn-primary" id="idc-print" disabled>🖨 Print selected cards</button></div></div>
    <p class="muted">Cards are CR80 size (85.6 × 54 mm) for HiTi card printers (CS-200e, CS-220e, CS-290e …).</p>

    <div class="card idc-tplbar">
      <label>Card template<select id="tpl-pick"></select></label>
      <label>Template name<input id="tpl-name" data-no-i18n></label>
      <div class="btn-row">
        <button class="btn btn-primary" id="tpl-save">💾 Save template</button>
        <button class="btn" id="tpl-new">+ New template</button>
        <button class="btn" id="tpl-copy">Duplicate</button>
        <button class="btn btn-danger-ghost" id="tpl-del">Delete</button>
      </div>
      <span class="muted small" id="tpl-state"></span>
    </div>

    <div class="idc-designer">
      <div class="card idc-stage-card">
        <div class="idc-toolbar">
          <div class="seg" id="side-seg"><button type="button" data-side="front" class="on">Front</button><button type="button" data-side="back">Back</button></div>
          <select id="add-el"><option value="">+ Add to card…</option>
            <option value="text:custom">Your own text</option>${Object.entries(FIELDS).filter(([k]) => k !== 'custom').map(([k, v]) => `<option value="text:${k}">${esc(v)}</option>`).join('')}
            <option value="photo">Photo</option><option value="logo">School logo</option><option value="barcode">Barcode</option><option value="rect">Colour shape</option></select>
          <label class="btn btn-sm file-btn">🖼 Background image<input type="file" id="bg-file" accept="image/png,image/jpeg"></label>
          <button type="button" class="btn btn-sm" id="bg-rm">Remove background image</button>
          <button type="button" class="btn btn-sm" id="shapes">Remove colour shapes</button>
        </div>
        <div class="idc-stage" id="stage" data-no-i18n></div>
        <p class="muted small">Drag items to move them, drag the corner ▫ to resize. Arrow keys move the selected item (Shift = 1 mm). The card shows: <select id="pv-user" class="pv-user" data-no-i18n>${staff.map(u => `<option value="${u.id}" ${u.id === pvUser.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></p>
      </div>
      <div class="idc-side-panel">
        <div class="card">
          <h3>Selected item</h3>
          <div id="props"><p class="muted small">Click an item on the card to change it.</p></div>
        </div>
        <div class="card">
          <h3>Items on the <span id="side-name">front</span></h3>
          <ul class="idc-layers" id="layers" data-no-i18n></ul>
        </div>
        <div class="card stack">
          <h3>Card settings</h3>
          <div class="row">
            <label>Orientation<select id="t-orient"><option value="portrait">Portrait (vertical)</option><option value="landscape">Landscape (horizontal)</option></select></label>
            <label>Valid until<input type="date" id="t-valid"></label>
          </div>
          <label class="check"><input type="checkbox" id="t-back"> Print the back of the card</label>
          <label class="check"><input type="checkbox" id="t-rmbg"> <b>Remove photo background</b> <span class="muted small">(photos taken in front of a plain wall)</span></label>
          <div class="row" id="rmbg-opts">
            <label>Strength<input type="range" id="t-tol" min="5" max="90" step="5"></label>
            <label>New background<select id="t-fill"><option value="transparent">None (see-through)</option><option value="#ffffff">White</option><option value="custom">Colour…</option></select></label>
            <label id="fill-c-l">Colour<input type="color" id="t-fillc"></label>
          </div>
          <details><summary>Printer adjustment</summary>
            <p class="muted small">If the printed card is not centred, move the design (in millimetres, minus = left / up).</p>
            <div class="row"><label>Move right<input type="number" step="0.5" min="-5" max="5" id="t-ox" class="w-num"></label>
              <label>Move down<input type="number" step="0.5" min="-5" max="5" id="t-oy" class="w-num"></label></div>
          </details>
        </div>
      </div>
    </div>

    <details class="card idc-tips"><summary>How to print on the HiTi card printer</summary>
      <ol class="small">
        <li>Tick the staff below and press <b>Print selected cards</b>. The print window opens with one card per page (the template shown above is used).</li>
        <li>Choose the <b>HiTi</b> printer (Destination / Printer).</li>
        <li>Paper size: <b>CR80</b> (or "Card 54 × 86 mm"); orientation as on the card; margins: <b>None</b>; scale: <b>100%</b> / Actual size.</li>
        <li>Tick <b>Background graphics</b> (More settings) so the colours and background image print.</li>
        <li>Dual-side printer (CS-220e / CS-290e): turn on <b>2-sided printing</b> in the HiTi printer preferences – every second page is the back.<br>
          Single-side printer: print <b>Fronts only</b>, put the cards back in the hopper, then print <b>Backs only</b>.</li>
        <li>Your own design: make the background in Canva / Photoshop at <b>1011 × 638 px</b> (landscape) or <b>638 × 1011 px</b> (portrait), upload it with <b>Background image</b>, then press <b>Remove colour shapes</b> and place the name, photo and barcode on it.</li>
      </ol>
    </details>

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
          <td><button class="btn btn-sm" data-pv="${u.id}">Show on card</button></td></tr>`).join('')}</tbody></table></div>
    </div>`;

  // ---------------------------------------------------------------- template bar
  const setDirty = v => { dirty = v; $('#tpl-state').textContent = dirty ? 'Not saved yet' : ''; $('#tpl-state').classList.toggle('err-text', dirty); };
  const fillPick = () => { $('#tpl-pick').innerHTML = templates.map((t, i) => `<option value="${i}" ${t === src ? 'selected' : ''}>${esc(t === src ? tpl.name : t.name)}${t.id && t.id === active ? ' ★' : ''}${t.id ? '' : ' *'}</option>`).join(''); };
  const load = t => { src = t; tpl = structuredClone(t); sel = null; side = 'front'; setDirty(!tpl.id); fillPick(); fillSettings(); draw(); };
  $('#tpl-pick').onchange = async e => {
    if (dirty && !await confirmBox('The changes to this template are not saved. Continue without saving?')) { fillPick(); return; }
    load(templates[Number(e.target.value)]);
  };
  $('#tpl-name').oninput = e => { tpl.name = e.target.value; setDirty(true); fillPick(); };
  $('#tpl-save').onclick = async () => {
    if (!tpl.name?.trim()) return toast('Please enter a template name.', 'err');
    const { id, ...data } = tpl;
    const size = JSON.stringify(data).length;
    if (size > 950000) return toast('The template is too large – use smaller background images.', 'err');
    try {
      const payload = { ...data, name: tpl.name.trim(), updatedAt: serverTimestamp(), updatedBy: state.profile.id };
      if (id) await setDoc(doc(db, COL, id), payload); else tpl.id = (await addDoc(collection(db, COL), payload)).id;
      active = tpl.id;
      await setDoc(doc(db, 'settings', 'idcard'), { active, updatedAt: serverTimestamp() }, { merge: true });
      src = structuredClone(tpl);
      templates = [...templates.filter(t => t.id && t.id !== tpl.id), src].sort((a, b) => a.name.localeCompare(b.name));
      setDirty(false); fillPick(); toast('Template saved – it is used for printing.');
    } catch (err) { toast(errMsg(err), 'err'); }
  };
  $('#tpl-new').onclick = async () => {
    if (dirty && !await confirmBox('The changes to this template are not saved. Continue without saving?')) return;
    const t = { ...presetTemplate(tpl.orientation), name: `New card ${templates.length + 1}` };
    templates.push(t); load(t);
  };
  $('#tpl-copy').onclick = () => { const t = { ...structuredClone(tpl), id: undefined, name: `${tpl.name} (copy)` }; delete t.id; templates.push(t); load(t); };
  $('#tpl-del').onclick = async () => {
    if (!await confirmBox(`Delete the template "${tpl.name}"?`)) return;
    try { if (tpl.id) await deleteDoc(doc(db, COL, tpl.id)); } catch (err) { return toast(errMsg(err), 'err'); }
    templates = templates.filter(t => t !== src && (!tpl.id || t.id !== tpl.id));
    if (!templates.length) templates = [{ ...presetTemplate('portrait'), name: 'Default card' }];
    if (active === tpl.id) active = templates[0].id || '';
    toast('Template deleted.'); load(templates[0]);
  };

  // ---------------------------------------------------------------- card settings
  const fillSettings = () => {
    $('#tpl-name').value = tpl.name || '';
    $('#t-orient').value = tpl.orientation; $('#t-valid').value = tpl.validUntil || ''; $('#t-back').checked = tpl.showBack !== false;
    $('#t-rmbg').checked = !!tpl.removePhotoBg; $('#t-tol').value = tpl.photoTol ?? 25;
    const f = tpl.photoFill || 'transparent'; $('#t-fill').value = ['transparent', '#ffffff'].includes(f) ? f : 'custom'; $('#t-fillc').value = f.startsWith('#') ? f : '#ffffff';
    $('#rmbg-opts').hidden = !tpl.removePhotoBg; $('#fill-c-l').hidden = $('#t-fill').value !== 'custom';
    $('#t-ox').value = tpl.offsetX || 0; $('#t-oy').value = tpl.offsetY || 0;
  };
  const setting = (id, fn) => $(id).addEventListener('change', async e => { fn(e.target); setDirty(true); fillSettings(); await cleanPhotos([pvUser]); draw(); });
  setting('#t-orient', i => {
    if (i.value === tpl.orientation) return;
    // keep the texts, change the layout to the ready-made one of the other orientation
    const p = presetTemplate(i.value, { validUntil: tpl.validUntil });
    Object.assign(tpl, { orientation: i.value, front: p.front, back: p.back, bgFront: '', bgBack: '' }); sel = null;
    toast('The layout was changed to the ready-made one for this orientation (background images removed).');
  });
  setting('#t-valid', i => { tpl.validUntil = i.value; });
  setting('#t-back', i => { tpl.showBack = i.checked; });
  setting('#t-rmbg', i => { tpl.removePhotoBg = i.checked; });
  setting('#t-tol', i => { tpl.photoTol = Number(i.value); });
  setting('#t-fill', i => { tpl.photoFill = i.value === 'custom' ? $('#t-fillc').value : i.value; });
  setting('#t-fillc', i => { tpl.photoFill = i.value; });
  setting('#t-ox', i => { tpl.offsetX = Number(i.value) || 0; });
  setting('#t-oy', i => { tpl.offsetY = Number(i.value) || 0; });

  // ---------------------------------------------------------------- designer
  const els = () => tpl[side];
  const cur = () => els().find(e => e.id === sel);
  const stage = $('#stage');
  function draw() {
    stage.innerHTML = `<div class="idc-zoom2" style="zoom:${fitZoom()}">${renderCard(pvUser, tpl, side, ctx, true)}</div>`;
    const c = cur();
    if (c) { const n = stage.querySelector(`[data-eid="${c.id}"]`); n?.classList.add('sel'); n?.insertAdjacentHTML('beforeend', '<i class="rs"></i>'); }
    $$('#side-seg button').forEach(b => b.classList.toggle('on', b.dataset.side === side));
    $('#side-name').textContent = side === 'front' ? 'front' : 'back';
    $('#shapes').textContent = els().some(e => e.type === 'rect' && !e.hidden) ? 'Remove colour shapes' : 'Show colour shapes';
    $('#bg-rm').hidden = !(side === 'back' ? tpl.bgBack : tpl.bgFront);
    $('#layers').innerHTML = [...els()].reverse().map(e => `<li class="${e.id === sel ? 'on' : ''}" data-l="${e.id}">
      <button type="button" class="icon-btn" data-vis="${e.id}" title="Show / hide">${e.hidden ? '🚫' : '👁'}</button><span>${esc(label(e))}</span></li>`).join('');
    props();
  }
  const card = () => stage.querySelector('.idc');
  // largest zoom that fits the design area (and the screen height)
  function fitZoom() {
    const [w, h] = SIZE[tpl.orientation] || SIZE.portrait, px = 96 / 25.4;
    const avail = Math.max(200, stage.clientWidth - 40), availH = Math.max(300, window.innerHeight * .72);
    return Math.max(.8, Math.min(2.4, avail / (w * px), availH / (h * px))).toFixed(2);
  }
  window.addEventListener('resize', function rz() { if (!document.body.contains(stage)) return window.removeEventListener('resize', rz); draw(); });
  const toMm = () => { const r = card().getBoundingClientRect(), [w] = SIZE[tpl.orientation]; return w / r.width; };
  const r1 = v => Math.round(v * 10) / 10;
  stage.addEventListener('pointerdown', e => {
    const n = e.target.closest('[data-eid]');
    if (!n) { sel = null; draw(); return; }
    e.preventDefault();
    const resize = e.target.classList.contains('rs');
    if (sel !== n.dataset.eid) { sel = n.dataset.eid; draw(); }
    const it = cur(), k = toMm(), sx = e.clientX, sy = e.clientY, o = { ...it };
    const node = stage.querySelector(`[data-eid="${it.id}"]`);
    let moved = false;
    const mv = ev => {
      const dx = (ev.clientX - sx) * k, dy = (ev.clientY - sy) * k;
      if (Math.abs(dx) + Math.abs(dy) > .2) moved = true;
      if (resize) { it.w = Math.max(1, r1(o.w + dx)); if (o.h != null) it.h = Math.max(.2, r1(o.h + dy)); }
      else { it.x = r1(o.x + dx); it.y = r1(o.y + dy); }
      node.style.left = it.x + 'mm'; node.style.top = it.y + 'mm'; node.style.width = it.w + 'mm'; if (it.h != null) node.style.height = it.h + 'mm';
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (moved) { setDirty(true); draw(); } };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
  document.addEventListener('keydown', function key(e) {
    if (!document.body.contains(stage)) return document.removeEventListener('keydown', key);
    const it = cur(); if (!it || /input|select|textarea/i.test(document.activeElement?.tagName)) return;
    const st = e.shiftKey ? 1 : .2, m = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
    if (e.key === 'Delete') { tpl[side] = els().filter(x => x !== it); sel = null; setDirty(true); draw(); return; }
    if (!m) return; e.preventDefault(); it.x = r1(it.x + m[0]); it.y = r1(it.y + m[1]); setDirty(true); draw();
  });
  $('#side-seg').onclick = e => { const b = e.target.closest('[data-side]'); if (!b) return; side = b.dataset.side; sel = null; draw(); };
  $('#layers').onclick = e => {
    const v = e.target.closest('[data-vis]');
    if (v) { const it = els().find(x => x.id === v.dataset.vis); it.hidden = !it.hidden; setDirty(true); draw(); return; }
    const l = e.target.closest('[data-l]'); if (l) { sel = l.dataset.l; draw(); }
  };
  $('#add-el').onchange = e => {
    const [type, field] = e.target.value.split(':'); e.target.value = ''; if (!type) return;
    const [W, H] = SIZE[tpl.orientation], x = W / 2 - 10, y = H / 2 - 4;
    const it = type === 'text' ? { type, field, text: field === 'custom' ? 'Text' : '', x: 4, y, w: W - 8, size: 2.4, color: '#111827', align: 'center' }
      : type === 'photo' ? { type, x, y: y - 8, w: 20, h: 25, radius: 1.5, border: '#1e3a8a', borderW: .5 }
      : type === 'logo' ? { type, x, y, w: 10, h: 10, round: true }
      : type === 'barcode' ? { type, x: W / 2 - 18, y, w: 36, h: 9, text: true }
      : { type: 'rect', x: 0, y, w: W, h: 5, bg: '#1e3a8a', radius: 0 };
    it.id = newId(); tpl[side].push(it); sel = it.id; setDirty(true); draw();
  };
  $('#shapes').onclick = () => {
    const shapes = els().filter(e => e.type === 'rect'), hide = shapes.some(e => !e.hidden);
    if (!shapes.length) return toast('There are no colour shapes on this side.');
    shapes.forEach(e => { e.hidden = hide; }); setDirty(true); draw();
    toast(hide ? 'Colour shapes removed – only the background image and the texts are printed.' : 'Colour shapes shown again.');
  };
  $('#bg-file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const d = await cardBackground(f, tpl.orientation); tpl[side === 'back' ? 'bgBack' : 'bgFront'] = d; setDirty(true); draw(); toast('Background image added. Press "Remove colour shapes" to see it fully.'); }
    catch { toast('This file could not be read as a picture.', 'err'); }
  };
  $('#bg-rm').onclick = () => { tpl[side === 'back' ? 'bgBack' : 'bgFront'] = ''; setDirty(true); draw(); };
  $('#pv-user').onchange = async e => { pvUser = staff.find(u => u.id === e.target.value) || pvUser; await cleanPhotos([pvUser]); draw(); };

  // properties of the selected item
  function props() {
    const it = cur(), box = $('#props');
    if (!it) { box.innerHTML = '<p class="muted small">Click an item on the card to change it.</p>'; return; }
    const num = (k, l, step = .1) => `<label>${l}<input type="number" step="${step}" data-k="${k}" value="${it[k] ?? ''}" class="w-num"></label>`;
    const col = (k, l) => `<label>${l}<input type="color" data-k="${k}" value="${esc(it[k] || '#000000')}"></label>`;
    box.innerHTML = `<p class="small"><b data-no-i18n>${esc(label(it))}</b> <span class="muted">· ${esc(TYPES[it.type])}</span></p>
      ${it.type === 'text' ? `<label>Shows<select data-k="field">${Object.entries(FIELDS).map(([k, v]) => `<option value="${k}" ${it.field === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        ${it.field === 'custom' ? `<label>Text<textarea data-k="text" rows="2" data-no-i18n>${esc(it.text || '')}</textarea></label>` : ''}` : ''}
      <div class="row idc-num">${num('x', 'Left (mm)')}${num('y', 'Top (mm)')}${num('w', 'Width (mm)')}${it.h != null ? num('h', 'Height (mm)') : ''}</div>
      ${it.type === 'text' ? `<div class="row idc-num">${num('size', 'Text size (mm)')}${col('color', 'Colour')}
          <label>Align<select data-k="align">${['left', 'center', 'right'].map(a => `<option value="${a}" ${it.align === a ? 'selected' : ''}>${{ left: 'Left', center: 'Centre', right: 'Right' }[a]}</option>`).join('')}</select></label></div>
        <div class="row"><label class="check"><input type="checkbox" data-k="bold" ${it.bold ? 'checked' : ''}> Bold</label><label class="check"><input type="checkbox" data-k="italic" ${it.italic ? 'checked' : ''}> Italic</label></div>` : ''}
      ${it.type === 'rect' ? `<div class="row idc-num">${col('bg', 'Colour')}${num('radius', 'Round corners (mm)')}${num('opacity', 'See-through (0–1)')}</div>` : ''}
      ${it.type === 'photo' ? `<div class="row idc-num">${num('radius', 'Round corners (mm)')}${num('borderW', 'Frame (mm)')}${col('border', 'Frame colour')}</div>` : ''}
      ${it.type === 'logo' ? '<label class="check"><input type="checkbox" data-k="round" ' + (it.round ? 'checked' : '') + '> White circle behind the logo</label>' : ''}
      ${it.type === 'barcode' ? '<label class="check"><input type="checkbox" data-k="text" ' + (it.text !== false ? 'checked' : '') + '> Show the ID under the barcode</label>' : ''}
      <div class="btn-row"><button type="button" class="btn btn-sm" data-act="up">Bring forward</button><button type="button" class="btn btn-sm" data-act="down">Send back</button>
        <button type="button" class="btn btn-sm" data-act="dup">Duplicate</button><button type="button" class="btn btn-sm btn-danger-ghost" data-act="del">Delete</button></div>`;
    box.oninput = box.onchange = e => {
      const k = e.target.dataset.k; if (!k) return;
      const t = e.target;
      it[k] = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value === '' ? '' : Number(t.value)) : t.value;
      if (k === 'field' && e.type === 'change') { if (it.field === 'custom' && !it.text) it.text = 'Text'; setDirty(true); draw(); return; }
      setDirty(true);
      const keepFocus = e.type === 'input' && t.tagName !== 'SELECT';
      stage.innerHTML = `<div class="idc-zoom2" style="zoom:${fitZoom()}">${renderCard(pvUser, tpl, side, ctx, true)}</div>`;
      const n = stage.querySelector(`[data-eid="${it.id}"]`); n?.classList.add('sel'); n?.insertAdjacentHTML('beforeend', '<i class="rs"></i>');
      if (!keepFocus) draw();
    };
    box.onclick = e => {
      const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
      const L = tpl[side], i = L.indexOf(it);
      if (a === 'del') { L.splice(i, 1); sel = null; }
      if (a === 'up' && i < L.length - 1) [L[i], L[i + 1]] = [L[i + 1], L[i]];
      if (a === 'down' && i > 0) [L[i], L[i - 1]] = [L[i - 1], L[i]];
      if (a === 'dup') { const c = { ...structuredClone(it), id: newId(), x: r1(it.x + 2), y: r1(it.y + 2) }; L.splice(i + 1, 0, c); sel = c.id; }
      setDirty(true); draw();
    };
  }

  // ---------------------------------------------------------------- staff list + printing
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
  $$('[data-pv]', tbl).forEach(b => b.onclick = async () => { pvUser = staff.find(u => u.id === b.dataset.pv); $('#pv-user').value = pvUser.id; await cleanPhotos([pvUser]); draw(); stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  const doPrint = async list => {
    if (tpl.removePhotoBg) { toast('Removing photo backgrounds…'); await cleanPhotos(list); }
    printCards(list, tpl, ctx, $('#idc-sides').value);
  };
  btn.onclick = () => doPrint(picked());
  $('#idc-test').onclick = () => doPrint([pvUser]);
  fillPick(); fillSettings(); await cleanPhotos([pvUser]); draw(); setDirty(dirty); sync();
}
