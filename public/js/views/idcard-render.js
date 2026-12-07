// ID card templates: model, ready-made layouts, rendering (screen + print) and photo background removal.
// A template has a front and a back; each side is a list of elements placed in millimetres on a CR80 card.
import { esc, fmtDate } from '../ui.js';
import { barcodeSvg } from '../barcode.js';
import { initials } from '../photos.js';

export const SIZE = { portrait: [54, 85.6], landscape: [85.6, 54] };

// Text fields filled from the staff member / school / branch
export const FIELDS = {
  name: 'Name', khmerName: 'Name in Khmer', position: 'Position', positionKm: 'Position (Khmer)', department: 'Department',
  employeeId: 'Employee ID', phone: 'Phone', branch: 'Branch', schoolName: 'School name', validUntil: 'Valid until',
  contact: 'School address & phone', signerName: 'Signer name', signerTitle: 'Signer title', custom: 'Your own text'
};
export const TYPES = { text: 'Text', photo: 'Photo', logo: 'Logo', barcode: 'Barcode', rect: 'Colour shape' };
export const label = e => e.type === 'text' ? (e.field === 'custom' ? `“${(e.text || '').slice(0, 24)}”` : FIELDS[e.field] || e.field) : TYPES[e.type] || e.type;

let seq = 0;
export const newId = () => 'e' + Date.now().toString(36) + (seq++).toString(36);
const T = (field, x, y, w, size, o = {}) => ({ type: 'text', field, x, y, w, size, color: '#111827', align: 'center', bold: false, ...o });
const R = (x, y, w, h, bg, o = {}) => ({ type: 'rect', x, y, w, h, bg, radius: 0, ...o });

// Ready-made layouts. c = main colour, a = title colour; texts come from the old single design when there was one.
export function presetTemplate(orientation = 'portrait', o = {}) {
  const c = o.color || '#1e3a8a', a = o.accent || '#f59e0b', W = '#ffffff';
  const title = o.title ?? 'STAFF ID CARD', titleKm = o.titleKm ?? 'ប័ណ្ណសម្គាល់បុគ្គលិក';
  const back = o.backText ?? 'This card is the property of the school and must be worn at all times on school premises. If found, please return it to the school office.';
  const backKm = o.backTextKm ?? 'ប័ណ្ណនេះជាកម្មសិទ្ធិរបស់សាលា ហើយត្រូវពាក់ជានិច្ចនៅក្នុងបរិវេណសាលា។ បើរើសបាន សូមប្រគល់ជូនការិយាល័យសាលាវិញ។';
  let front, backSide;
  if (orientation === 'landscape') {
    front = [R(0, 0, 85.6, 12, c), { type: 'logo', x: 2.4, y: 1.8, w: 8.5, h: 8.5, round: true },
      T('schoolName', 12.5, 2.4, 70, 2.7, { color: W, bold: true, align: 'left' }), T('branch', 12.5, 6.6, 70, 1.8, { color: W, align: 'left' }),
      R(0, 12, 85.6, 6, a), T('custom', 0, 12.5, 85.6, 2.1, { text: title, bold: true, spacing: .12 }), T('custom', 0, 15.2, 85.6, 1.6, { text: titleKm }),
      { type: 'photo', x: 2.8, y: 20, w: 19, h: 24, radius: 1.6, border: c, borderW: .6 },
      T('name', 24.5, 20, 58, 3.1, { color: c, bold: true, align: 'left' }), T('khmerName', 24.5, 24.3, 58, 2.6, { align: 'left' }),
      T('position', 24.5, 28.2, 58, 2.3, { bold: true, align: 'left' }), T('positionKm', 24.5, 31.3, 58, 2.1, { align: 'left' }),
      T('department', 24.5, 34.4, 30, 2, { color: '#374151', align: 'left' }), { type: 'barcode', x: 46, y: 38, w: 36, h: 9, text: true },
      R(0, 50, 85.6, 4, c), T('validUntil', 0, 50.8, 85.6, 1.8, { color: W })];
    backSide = [R(0, 0, 85.6, 10, c), { type: 'logo', x: 2.4, y: 1.5, w: 7, h: 7, round: true }, T('schoolName', 11, 3, 70, 2.7, { color: W, bold: true, align: 'left' }),
      T('custom', 4, 12, 77.6, 2, { text: back }), T('custom', 4, 20, 77.6, 2, { text: backKm }), T('contact', 4, 30, 77.6, 1.9, { color: '#374151' }),
      R(26, 42.5, 33.6, .25, '#111111'), T('signerName', 4, 43.2, 77.6, 1.9), T('signerTitle', 4, 45.8, 77.6, 1.9),
      R(0, 50, 85.6, 4, c), T('validUntil', 0, 50.8, 85.6, 1.8, { color: W })];
  } else {
    front = [R(0, 0, 54, 13, c), { type: 'logo', x: 2.4, y: 2.2, w: 8.5, h: 8.5, round: true },
      T('schoolName', 12.5, 2.6, 40, 2.55, { color: W, bold: true, align: 'left' }), T('branch', 12.5, 8, 40, 1.75, { color: W, align: 'left' }),
      R(0, 13, 54, 6.2, a), T('custom', 0, 13.6, 54, 2.1, { text: title, bold: true, spacing: .12 }), T('custom', 0, 16.4, 54, 1.8, { text: titleKm }),
      { type: 'photo', x: 16, y: 21.5, w: 22, h: 27.5, radius: 1.6, border: c, borderW: .6 },
      T('name', 2, 50.5, 50, 3.1, { color: c, bold: true }), T('khmerName', 2, 54.6, 50, 2.6), T('position', 2, 58.4, 50, 2.3, { bold: true }),
      T('positionKm', 2, 61.4, 50, 2.1), T('department', 2, 64.5, 50, 2, { color: '#374151' }), { type: 'barcode', x: 6, y: 68.5, w: 42, h: 10, text: true },
      R(0, 81.6, 54, 4, c), T('validUntil', 0, 82.4, 54, 1.8, { color: W })];
    backSide = [R(0, 0, 54, 13, c), { type: 'logo', x: 2.4, y: 2.2, w: 8.5, h: 8.5, round: true }, T('schoolName', 12.5, 4.6, 40, 2.55, { color: W, bold: true, align: 'left' }),
      T('custom', 3, 15.5, 48, 2, { text: back }), T('custom', 3, 30, 48, 2, { text: backKm }), T('contact', 3, 45, 48, 1.9, { color: '#374151' }),
      R(8, 70, 38, .25, '#111111'), T('signerName', 3, 70.8, 48, 1.9), T('signerTitle', 3, 73.6, 48, 1.9),
      R(0, 81.6, 54, 4, c), T('validUntil', 0, 82.4, 54, 1.8, { color: W })];
  }
  const id = e => ({ id: newId(), ...e });
  return { name: orientation === 'landscape' ? 'Landscape card' : 'Portrait card', orientation, front: front.map(id), back: backSide.map(id),
    bgFront: '', bgBack: '', validUntil: o.validUntil || '', showBack: o.showBack ?? true,
    removePhotoBg: false, photoTol: 25, photoFill: 'transparent', offsetX: Number(o.offsetX) || 0, offsetY: Number(o.offsetY) || 0 };
}

// ---------------------------------------------------------------- rendering
export const CARD_CSS = `
.idc { position: relative; overflow: hidden; background: #fff; color: #111827; box-sizing: border-box;
  font-family: "Inter", "Noto Sans Khmer", "Khmer OS", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.idc * { box-sizing: border-box; }
.idc-bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.idc-el { position: absolute; }
.idc-el.t { line-height: 1.25; white-space: pre-line; overflow-wrap: anywhere; }
.idc-el.ph { overflow: hidden; display: grid; place-items: center; background: #e5e7eb; }
.idc-el.ph.clear { background: transparent; }
.idc-el.ph img { width: 100%; height: 100%; object-fit: cover; display: block; }
.idc-el.ph span { font-size: 7mm; font-weight: 800; color: #9ca3af; }
.idc-el.lg img { width: 100%; height: 100%; object-fit: contain; display: block; }
.idc-el.lg.round { border-radius: 50%; background: #fff; padding: .5mm; }
.idc-el.bc { display: flex; flex-direction: column; }
.idc-el.bc svg { flex: 1; width: 100%; min-height: 0; display: block; }
.idc-el.bc div { font-size: 1.8mm; font-weight: 600; letter-spacing: .12em; text-align: center; line-height: 1.2; }
`;

// ctx: { school(branch), position(u) → {en, km}, photo(uid) → data URL (already processed) }
export function fieldValue(e, u, tpl, ctx) {
  const s = ctx.school(u.branch);
  switch (e.field) {
    case 'name': return u.name || '';
    case 'khmerName': return u.khmerName || '';
    case 'position': return ctx.position(u).en;
    case 'positionKm': return ctx.position(u).km;
    case 'department': return u.department || '';
    case 'employeeId': return u.employeeId ? `ID: ${u.employeeId}` : '';
    case 'phone': return u.phone || '';
    case 'branch': return u.branch || s.subtitle || '';
    case 'schoolName': return s.name || '';
    case 'validUntil': return tpl.validUntil ? `Valid until · មានសុពលភាពដល់ ${fmtDate(tpl.validUntil)}` : '';
    case 'contact': return [s.address, [s.phone, s.email].filter(Boolean).join(' · '), s.website].filter(Boolean).join('\n');
    case 'signerName': return s.signerName || '';
    case 'signerTitle': return s.signerTitle || '';
    default: return e.text || '';
  }
}

const n = v => Math.round((Number(v) || 0) * 100) / 100;
function elHtml(e, u, tpl, ctx, editing) {
  if (e.hidden) return '';
  const box = `left:${n(e.x)}mm;top:${n(e.y)}mm;width:${n(e.w)}mm;`;
  const tag = editing ? ` data-eid="${e.id}"` : '';
  if (e.type === 'rect') return `<div class="idc-el r"${tag} style="${box}height:${n(e.h)}mm;background:${esc(e.bg || '#000')};border-radius:${n(e.radius)}mm;${e.opacity != null && e.opacity !== '' ? `opacity:${n(e.opacity)};` : ''}"></div>`;
  if (e.type === 'text') {
    const v = fieldValue(e, u, tpl, ctx);
    if (!v && !editing) return '';
    return `<div class="idc-el t"${tag} style="${box}font-size:${n(e.size)}mm;color:${esc(e.color || '#111')};text-align:${e.align || 'left'};font-weight:${e.bold ? 800 : 500};${e.spacing ? `letter-spacing:${n(e.spacing)}em;` : ''}${e.italic ? 'font-style:italic;' : ''}">${esc(v) || `<span style="opacity:.35">${esc(FIELDS[e.field] || '')}</span>`}</div>`;
  }
  if (e.type === 'photo') {
    const src = ctx.photo(u.id);
    return `<div class="idc-el ph${src && tpl.removePhotoBg ? ' clear' : ''}"${tag} style="${box}height:${n(e.h)}mm;border-radius:${n(e.radius)}mm;${e.borderW ? `border:${n(e.borderW)}mm solid ${esc(e.border || '#000')};` : ''}">${src ? `<img src="${esc(src)}" alt="">` : `<span>${esc(initials(u.name))}</span>`}</div>`;
  }
  if (e.type === 'logo') {
    const s = ctx.school(u.branch);
    return s.logo || editing ? `<div class="idc-el lg${e.round ? ' round' : ''}"${tag} style="${box}height:${n(e.h)}mm;">${s.logo ? `<img src="${esc(s.logo)}" alt="">` : ''}</div>` : '';
  }
  if (e.type === 'barcode') {
    const id = u.employeeId || (editing ? 'EIS-0000' : '');
    if (!id) return '';
    return `<div class="idc-el bc"${tag} style="${box}height:${n(e.h)}mm;">${barcodeSvg(id)}${e.text !== false ? `<div>${esc(id)}</div>` : ''}</div>`;
  }
  return '';
}

export function renderCard(u, tpl, side, ctx, editing = false) {
  const [w, h] = SIZE[tpl.orientation] || SIZE.portrait, bg = side === 'back' ? tpl.bgBack : tpl.bgFront;
  return `<div class="idc" style="width:${w}mm;height:${h}mm">${bg ? `<img class="idc-bg" src="${esc(bg)}" alt="">` : ''}${(tpl[side] || []).map(e => elHtml(e, u, tpl, ctx, editing)).join('')}</div>`;
}

// ---------------------------------------------------------------- pictures
const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

// Background image for a template side: cover-fit to the card at 300 dpi (1011 × 638 px), JPEG.
export async function cardBackground(file, orientation) {
  const img = await loadImg(URL.createObjectURL(file));
  const [W, H] = orientation === 'landscape' ? [1011, 638] : [638, 1011];
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const s = Math.max(W / img.width, H / img.height), dw = img.width * s, dh = img.height * s;
  c.getContext('2d').drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
  for (const q of [.85, .75, .65, .55]) { const d = c.toDataURL('image/jpeg', q); if (d.length < 380000) return d; }
  return c.toDataURL('image/jpeg', .45);
}

// Removes a plain background (wall / backdrop) from a photo: flood fill from the edges with the colours found there.
// tol: 5–120 (colour difference allowed). fill: 'transparent' or a colour such as #ffffff.
export async function removePhotoBackground(src, tol = 40, fill = 'transparent') {
  const img = await loadImg(src);
  const W = img.naturalWidth, H = img.naturalHeight, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const im = g.getImageData(0, 0, W, H), d = im.data, mask = new Uint8Array(W * H);
  // reference colours: average of each edge
  const refs = [];
  const avg = pts => { let r = 0, gg = 0, b = 0; pts.forEach(p => { r += d[p * 4]; gg += d[p * 4 + 1]; b += d[p * 4 + 2]; }); return [r / pts.length, gg / pts.length, b / pts.length]; };
  const top = [], left = [], right = [];
  for (let x = 0; x < W; x++) top.push(x);
  for (let y = 0; y < H * .7; y++) { left.push(y * W); right.push(y * W + W - 1); }
  refs.push(avg(top), avg(left), avg(right));
  const t2 = tol * tol * 3;
  const near = p => { const r = d[p * 4], gg = d[p * 4 + 1], b = d[p * 4 + 2];
    return refs.some(([R, G, B]) => (r - R) ** 2 + (gg - G) ** 2 + (b - B) ** 2 < t2); };
  // flood fill (4-neighbour) from every edge pixel that looks like background
  const stack = [];
  const push = p => { if (!mask[p] && near(p)) { mask[p] = 1; stack.push(p); } };
  for (let x = 0; x < W; x++) { push(x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (stack.length) {
    const p = stack.pop(), x = p % W;
    if (x > 0) push(p - 1); if (x < W - 1) push(p + 1);
    if (p >= W) push(p - W); if (p < W * (H - 1)) push(p + W);
  }
  // soft edge: pixels next to the background become half transparent
  const fc = fill === 'transparent' ? null : [parseInt(fill.slice(1, 3), 16), parseInt(fill.slice(3, 5), 16), parseInt(fill.slice(5, 7), 16)];
  for (let p = 0; p < W * H; p++) {
    let a = 255;
    if (mask[p]) a = 0;
    else { const x = p % W; if ((x > 0 && mask[p - 1]) || (x < W - 1 && mask[p + 1]) || (p >= W && mask[p - W]) || (p < W * (H - 1) && mask[p + W])) a = 128; }
    if (a === 255) continue;
    if (fc) { const k = a / 255; d[p * 4] = d[p * 4] * k + fc[0] * (1 - k); d[p * 4 + 1] = d[p * 4 + 1] * k + fc[1] * (1 - k); d[p * 4 + 2] = d[p * 4 + 2] * k + fc[2] * (1 - k); }
    else d[p * 4 + 3] = a;
  }
  g.putImageData(im, 0, 0);
  return c.toDataURL('image/png');
}
