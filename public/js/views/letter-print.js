// Official letters (letter requests, promotion / salary letters): layout settings, a print preview in which
// HR can edit the text, and printing from the page (so the Khmer fonts of the app are used).
// settings/letter: { paper, marginTop, marginSide, fontEn, fontKm, fontSize, lineHeight, color, showLogo, showContact,
//   headerAlign, showRef, titleUnderline, signAlign, signatureImg, stampImg, footer }
import { db, doc, getDoc, setDoc, serverTimestamp } from '../firebase.js';
import { can, school } from '../state.js';
import { $, $$, esc, toast, errMsg } from '../ui.js';
import { placeOf } from './settings.js';

export const PAPER = { A4: [210, 297], Letter: [216, 279] };
export const FONTS_EN = { 'Times New Roman': '"Times New Roman", Times, serif', Georgia: 'Georgia, serif', Arial: 'Arial, Helvetica, sans-serif', Inter: 'Inter, Arial, sans-serif' };
export const FONTS_KM = { 'Noto Sans Khmer': '"Noto Sans Khmer"', 'Noto Serif Khmer': '"Noto Serif Khmer"', Battambang: 'Battambang', Siemreap: 'Siemreap', 'Khmer OS Siemreap (installed)': '"Khmer OS Siemreap", "Noto Sans Khmer"' };
export const DEFAULT_LETTER = { paper: 'A4', marginTop: 18, marginSide: 20, fontEn: 'Times New Roman', fontKm: 'Noto Sans Khmer', fontSize: 12, lineHeight: 1.8,
  color: '', showLogo: true, showContact: true, headerAlign: 'left', showRef: true, titleUnderline: true, signAlign: 'right', signatureImg: '', stampImg: '', footer: '' };

export async function loadLetterSettings() {
  try { const s = await getDoc(doc(db, 'settings', 'letter')); if (s.exists()) return { ...DEFAULT_LETTER, ...s.data() }; } catch { /* defaults */ }
  return { ...DEFAULT_LETTER };
}
export const canEditLetterSettings = () => can('manageSettings') || can('manageRequests');

// ---- dates written in letters
const KM_MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
const kmNum = v => String(v).replace(/\d/g, x => '០១២៣៤៥៦៧៨៩'[x]);
const asDate = v => v?.toDate ? v.toDate() : v ? new Date(v) : null;
const dEn = v => { const d = asDate(v); return d && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '…'; };
const dKm = v => { const d = asDate(v); return d && !isNaN(d) ? `${kmNum(d.getDate())} ${KM_MONTHS[d.getMonth()]} ${kmNum(d.getFullYear())}` : '…'; };

// One page per language. r = { branch, letter: { refNo, issueDate, signerName, signerTitle, bodies, titles }, letterTitle: { label, km } }
export function letterPages(r, cfg, T) {
  const s = school(r.branch), L = r.letter || {}, [w, h] = PAPER[cfg.paper] || PAPER.A4;
  const color = /^#[0-9a-f]{6}$/i.test(cfg.color) ? cfg.color : (/^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#1f5fbf');
  const font = l => l === 'km' ? `${FONTS_KM[cfg.fontKm] || FONTS_KM['Noto Sans Khmer']}, ${FONTS_EN[cfg.fontEn] || FONTS_EN['Times New Roman']}` : `${FONTS_EN[cfg.fontEn] || FONTS_EN['Times New Roman']}, "Noto Sans Khmer"`;
  const footer = cfg.footer || s.reportFooter || '';
  const contact = [s.address, s.phone, s.email, s.website].filter(Boolean).join(' · ');
  const title = l => L.titles?.[l] ?? (l === 'km' ? T.km || T.label : (T.label || '').toUpperCase());
  return Object.entries(L.bodies || {}).map(([l, body]) => `
    <section class="lt-page" data-lang="${l}" style="width:${w}mm;min-height:${h}mm;padding:${cfg.marginTop}mm ${cfg.marginSide}mm ${Number(cfg.marginTop) + 10}mm;font-family:${esc(font(l))};font-size:${cfg.fontSize}pt;line-height:${cfg.lineHeight};--lt:${color}">
      ${cfg.showLogo || cfg.showContact || s.name ? `<header class="lt-head ${cfg.headerAlign === 'center' ? 'c' : ''}">
        ${cfg.showLogo && s.logo ? `<img src="${esc(s.logo)}" alt="">` : ''}
        <div><div class="lt-school">${esc(s.name || '')}</div>${cfg.showContact && contact ? `<div class="lt-contact">${esc(contact)}</div>` : ''}</div></header>` : ''}
      ${cfg.showRef ? `<div class="lt-meta"><span>${l === 'km' ? 'លេខ' : 'Ref. No.'}: ${esc(L.refNo || '')}</span>
        <span>${l === 'km' ? `${placeOf(s, true) ? esc(placeOf(s, true)) + ' ' : ''}ថ្ងៃទី ${dKm(L.issueDate)}` : `${placeOf(s) ? esc(placeOf(s)) + ', ' : ''}${dEn(L.issueDate)}`}</span></div>` : ''}
      <h2 class="lt-title ${cfg.titleUnderline ? 'u' : ''}" data-edit="title" data-l="${l}">${esc(title(l))}</h2>
      <div class="lt-body" data-edit="body" data-l="${l}">${esc(body)}</div>
      <div class="lt-sig ${cfg.signAlign}">
        <div class="lt-sig-space">${cfg.signatureImg ? `<img class="lt-sign" src="${esc(cfg.signatureImg)}" alt="">` : ''}${cfg.stampImg ? `<img class="lt-stamp" src="${esc(cfg.stampImg)}" alt="">` : ''}</div>
        <div class="lt-sig-name" data-edit="signerName">${esc(L.signerName || '')}</div><div data-edit="signerTitle">${esc(L.signerTitle || '')}</div></div>
      ${footer ? `<footer class="lt-foot">${esc(footer)}</footer>` : ''}
    </section>`).join('');
}

// Print the letter pages from this page (not a pop-up), one sheet per page.
export function printPages(html, cfg) {
  const [w, h] = PAPER[cfg.paper] || PAPER.A4;
  const cleanup = () => { document.getElementById('lt-print-area')?.remove(); document.getElementById('lt-print-style')?.remove(); document.documentElement.classList.remove('lt-printing'); };
  cleanup();
  document.head.insertAdjacentHTML('beforeend', `<style id="lt-print-style">
    @media screen { #lt-print-area { display: none; } }
    @media print {
      @page { size: ${w}mm ${h}mm; margin: 0; }
      html.lt-printing, html.lt-printing body { margin: 0 !important; padding: 0 !important; background: #fff !important; min-height: 0 !important; }
      html.lt-printing body > *:not(#lt-print-area) { display: none !important; }
      #lt-print-area .lt-page { box-shadow: none !important; margin: 0 !important; height: ${h}mm; overflow: hidden; break-after: page; page-break-after: always; }
      #lt-print-area .lt-page:last-child { break-after: auto; page-break-after: auto; }
    }</style>`);
  document.body.insertAdjacentHTML('beforeend', `<div id="lt-print-area" data-no-i18n>${html}</div>`);
  $$('#lt-print-area [contenteditable]').forEach(x => x.removeAttribute('contenteditable'));
  document.documentElement.classList.add('lt-printing');
  window.addEventListener('afterprint', cleanup, { once: true });
  const imgs = [...document.querySelectorAll('#lt-print-area img')];
  Promise.all([document.fonts?.ready, ...imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))]).then(() => setTimeout(() => window.print(), 100));
}

// Print preview. opts.onSave(letterPatch) → when given, HR can edit the text / title / signer and save it.
export async function openLetterPreview(r, T, opts = {}) {
  const cfg = await loadLetterSettings();
  const editable = typeof opts.onSave === 'function';
  document.getElementById('lt-preview')?.remove();
  const wrap = document.createElement('div');
  wrap.id = 'lt-preview'; wrap.className = 'lt-preview';
  wrap.innerHTML = `
    <div class="lt-bar">
      <b>${esc(T.label || 'Letter')}</b> <span class="muted small" data-no-i18n>${esc(r.staffName || '')}${r.letter?.refNo ? ' · ' + esc(r.letter.refNo) : ''}</span>
      <span class="lt-spacer"></span>
      ${editable ? '<button type="button" class="btn btn-sm" id="lt-edit">✏️ Edit text</button><button type="button" class="btn btn-sm btn-primary" id="lt-save" hidden>Save changes</button>' : ''}
      ${canEditLetterSettings() ? '<a class="btn btn-sm btn-ghost" id="lt-set" href="#/settings">⚙ Letter layout</a>' : ''}
      <button type="button" class="btn btn-sm" id="lt-zoom" title="Fit to the window / actual size">🔍</button>
      <button type="button" class="btn btn-sm btn-primary" id="lt-print">🖨 Print</button>
      <button type="button" class="btn btn-sm btn-ghost" id="lt-close" aria-label="Close">✕</button>
    </div>
    ${editable ? '<div class="lt-hint" hidden id="lt-hint">Click the title, the text or the signature to change them. Changes are printed straight away; "Save changes" keeps them in the letter.</div>' : ''}
    <div class="lt-stage" data-no-i18n><div class="lt-zoom">${letterPages(r, cfg, T)}</div></div>`;
  document.body.appendChild(wrap);
  document.documentElement.classList.add('lt-open');
  const stage = $('.lt-stage', wrap), zoomBox = $('.lt-zoom', wrap);
  let fit = true;
  const doZoom = () => { const pw = (PAPER[cfg.paper] || PAPER.A4)[0] * 3.78 + 40; zoomBox.style.zoom = fit ? Math.min(1, (stage.clientWidth - 16) / pw) : 1; };
  doZoom(); addEventListener('resize', doZoom);
  let dirty = false;
  const close = () => { if (dirty && !confirm('Close without saving the changes?')) return; wrap.remove(); document.documentElement.classList.remove('lt-open'); removeEventListener('resize', doZoom); removeEventListener('keydown', esc_); };
  const esc_ = e => { if (e.key === 'Escape' && !e.target.closest?.('[contenteditable]')) close(); };
  addEventListener('keydown', esc_);
  $('#lt-close', wrap).onclick = close;
  $('#lt-set', wrap)?.addEventListener('click', () => { dirty = false; close(); });
  $('#lt-zoom', wrap).onclick = () => { fit = !fit; doZoom(); };
  $('#lt-print', wrap).onclick = () => printPages(zoomBox.innerHTML, cfg);
  if (!editable) return;
  const edits = () => $$('[data-edit]', zoomBox);
  $('#lt-edit', wrap).onclick = () => {
    const on = !zoomBox.classList.contains('editing');
    zoomBox.classList.toggle('editing', on);
    edits().forEach(x => on ? x.setAttribute('contenteditable', 'plaintext-only') : x.removeAttribute('contenteditable'));
    if (on && edits()[0]?.contentEditable !== 'plaintext-only') edits().forEach(x => x.setAttribute('contenteditable', 'true'));
    $('#lt-edit', wrap).textContent = on ? '✓ Done editing' : '✏️ Edit text';
    $('#lt-hint', wrap).hidden = !on;
  };
  zoomBox.addEventListener('input', e => {
    dirty = true; $('#lt-save', wrap).hidden = false;
    // the signature is the same on every page
    const k = e.target.closest('[data-edit]')?.dataset.edit;
    if (k === 'signerName' || k === 'signerTitle') $$(`[data-edit="${k}"]`, zoomBox).forEach(x => { if (x !== e.target) x.textContent = e.target.textContent; });
  });
  $('#lt-save', wrap).onclick = async () => {
    const L = r.letter || {}, txt = x => x.innerText.replace(/ /g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    const bodies = { ...(L.bodies || {}) }, titles = { ...(L.titles || {}) };
    $$('[data-edit=body]', zoomBox).forEach(x => { bodies[x.dataset.l] = txt(x); });
    $$('[data-edit=title]', zoomBox).forEach(x => { titles[x.dataset.l] = txt(x); });
    const patch = { bodies, titles, signerName: txt($('[data-edit=signerName]', zoomBox)), signerTitle: txt($('[data-edit=signerTitle]', zoomBox)) };
    try { await opts.onSave(patch); r.letter = { ...L, ...patch }; dirty = false; $('#lt-save', wrap).hidden = true; toast('Letter saved.'); }
    catch (e) { toast(errMsg(e), 'err'); }
  };
}

// ---- School Settings › Letters
const SAMPLE = { branch: '', staffName: 'Sample', letter: { refNo: 'EIS/HR/2026/0001', issueDate: new Date().toISOString().slice(0, 10), signerName: '', signerTitle: '',
  bodies: { en: 'TO WHOM IT MAY CONCERN\n\nThis is to certify that Sok Dara (Employee ID EIS001) has been employed at our school as a Teacher since 1 September 2022.\n\nThis certificate is issued at the request of the employee for the purpose of: Bank loan.',
    km: 'សូមបញ្ជាក់ថា សុខ តារា អត្តលេខបុគ្គលិក EIS001 បានបម្រើការងារនៅសាលារបស់យើងខ្ញុំ ក្នុងតួនាទីជាគ្រូបង្រៀន ចាប់តាំងពីថ្ងៃទី ១ កញ្ញា ២០២២។\n\nលិខិតបញ្ជាក់នេះ ត្រូវបានចេញជូនតាមការស្នើសុំរបស់សាមីខ្លួន។' } } };
function shrink(file, max = 360) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src); resolve(c.toDataURL('image/png')); };
    img.onerror = () => reject(new Error('This file is not a picture the browser can read.'));
    img.src = URL.createObjectURL(file);
  });
}
export async function renderLetterSettings(el) {
  const c = await loadLetterSettings(), s = school();
  SAMPLE.letter.signerName = s.signerName || 'Name of the director'; SAMPLE.letter.signerTitle = s.signerTitle || 'School Director';
  const opt = (map, v) => Object.keys(map).map(k => `<option ${k === v ? 'selected' : ''}>${esc(k)}</option>`).join('');
  const imgs = { signatureImg: c.signatureImg, stampImg: c.stampImg };
  el.innerHTML = `
    <form class="card stack" id="lt-set-form">
      <div class="card-head"><h2>✉️ Letters</h2><span class="muted small">Layout of recommendation letters, certificates, promotion and salary letters</span></div>
      <div class="lt-set-grid">
        <div class="stack">
          <div class="row"><label>Paper<select name="paper">${opt(PAPER, c.paper)}</select></label>
            <label>Accent colour<input type="color" name="color" value="${esc(/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : (s.color || '#1f5fbf'))}"></label></div>
          <div class="row"><label>Top / bottom margin (mm)<input type="number" name="marginTop" min="5" max="50" value="${esc(c.marginTop)}"></label>
            <label>Side margins (mm)<input type="number" name="marginSide" min="5" max="50" value="${esc(c.marginSide)}"></label></div>
          <div class="row"><label>English font<select name="fontEn">${opt(FONTS_EN, c.fontEn)}</select></label>
            <label>Khmer font<select name="fontKm">${opt(FONTS_KM, c.fontKm)}</select></label></div>
          <div class="row"><label>Text size (pt)<input type="number" name="fontSize" min="9" max="16" step="0.5" value="${esc(c.fontSize)}"></label>
            <label>Line spacing<input type="number" name="lineHeight" min="1" max="2.6" step="0.1" value="${esc(c.lineHeight)}"></label></div>
          <div class="row"><label>Letterhead<select name="headerAlign"><option value="left" ${c.headerAlign !== 'center' ? 'selected' : ''}>Logo on the left</option><option value="center" ${c.headerAlign === 'center' ? 'selected' : ''}>Centred</option></select></label>
            <label>Signature position<select name="signAlign">${['right', 'center', 'left'].map(a => `<option value="${a}" ${c.signAlign === a ? 'selected' : ''}>${{ right: 'Right', center: 'Centre', left: 'Left' }[a]}</option>`).join('')}</select></label></div>
          <label class="check"><input type="checkbox" name="showLogo" ${c.showLogo ? 'checked' : ''}> Show the logo</label>
          <label class="check"><input type="checkbox" name="showContact" ${c.showContact ? 'checked' : ''}> Show the address and contact details</label>
          <label class="check"><input type="checkbox" name="showRef" ${c.showRef ? 'checked' : ''}> Show the reference number and date</label>
          <label class="check"><input type="checkbox" name="titleUnderline" ${c.titleUnderline ? 'checked' : ''}> Underline the title</label>
          <div class="row"><div><b class="small">Signature picture</b> <small class="muted">(PNG with a transparent background)</small>
              <div class="lt-imgs" data-img="signatureImg"></div><input type="file" accept="image/*" data-up="signatureImg"></div>
            <div><b class="small">Stamp / seal</b><div class="lt-imgs" data-img="stampImg"></div><input type="file" accept="image/*" data-up="stampImg"></div></div>
          <label>Footer <small class="muted">(empty = the report footer above)</small><input name="footer" value="${esc(c.footer)}" data-no-i18n></label>
          <div class="btn-row"><button type="button" class="btn btn-sm" id="lt-def">Reset to default</button><button class="btn btn-primary">Save letter layout</button></div>
        </div>
        <div><div class="muted small">Preview (English and Khmer)</div><div class="lt-mini" id="lt-mini" data-no-i18n></div></div>
      </div>
    </form>`;
  const form = $('#lt-set-form', el);
  const read = () => { const f = new FormData(form), n = k => Number(f.get(k));
    return { paper: f.get('paper'), color: f.get('color'), marginTop: n('marginTop') || 18, marginSide: n('marginSide') || 20, fontEn: f.get('fontEn'), fontKm: f.get('fontKm'),
      fontSize: n('fontSize') || 12, lineHeight: n('lineHeight') || 1.8, headerAlign: f.get('headerAlign'), signAlign: f.get('signAlign'),
      showLogo: f.get('showLogo') === 'on', showContact: f.get('showContact') === 'on', showRef: f.get('showRef') === 'on', titleUnderline: f.get('titleUnderline') === 'on',
      footer: f.get('footer').trim(), ...imgs }; };
  const draw = () => {
    $$('[data-img]', form).forEach(b => { const k = b.dataset.img;
      b.innerHTML = imgs[k] ? `<img src="${esc(imgs[k])}" alt=""><button type="button" class="btn btn-sm btn-danger-ghost" data-rm="${k}">Remove</button>` : '<span class="muted small">None</span>'; });
    $$('[data-rm]', form).forEach(b => b.onclick = () => { imgs[b.dataset.rm] = ''; draw(); });
    const box = $('#lt-mini', form);
    box.innerHTML = `<div class="lt-zoom">${letterPages(SAMPLE, read(), { label: 'Employment certificate', km: 'លិខិតបញ្ជាក់ការងារ' })}</div>`;
    const z = $('.lt-zoom', box); z.style.zoom = Math.min(1, (box.clientWidth || 360) / ((PAPER[read().paper] || PAPER.A4)[0] * 3.78 + 20));
  };
  form.addEventListener('input', e => { if (!e.target.matches('[type=file]')) draw(); });
  $$('[data-up]', form).forEach(i => i.onchange = async () => { const f = i.files[0]; if (!f) return;
    try { imgs[i.dataset.up] = await shrink(f); draw(); } catch (e) { toast(e.message, 'err'); } i.value = ''; });
  const save = async d => { try { await setDoc(doc(db, 'settings', 'letter'), { ...d, updatedAt: serverTimestamp() }); toast('Letter layout saved.'); return true; } catch (e) { toast(errMsg(e), 'err'); return false; } };
  $('#lt-def', el).onclick = async () => { if (await save(DEFAULT_LETTER)) renderLetterSettings(el); };
  form.onsubmit = async e => { e.preventDefault(); await save(read()); };
  draw();
}
