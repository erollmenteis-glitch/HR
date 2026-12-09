// School Settings: name, logo, contact details, report header / footer, signature titles, colour.
// Stored in settings/school (readable before sign-in so the login page can show the logo).
import { db, doc, getDoc, setDoc, serverTimestamp } from '../firebase.js';
import { state, school, docBranch, DEFAULT_SIGNATURES } from '../state.js';
import { $, esc, toast } from '../ui.js';

export async function loadSchoolSettings() {
  try {
    const s = await getDoc(doc(db, 'settings', 'school'));
    state.school = s.exists() ? s.data() : {};
  } catch (e) { console.warn(e); state.school = {}; }
  applyTheme();
  return state.school;
}

export function applyTheme() {
  const c = school().color;
  const r = document.documentElement.style;
  if (/^#[0-9a-f]{6}$/i.test(c)) { r.setProperty('--primary', c); r.setProperty('--primary-d', shade(c, -0.18)); r.setProperty('--primary-l', shade(c, 0.88)); }
  else ['--primary', '--primary-d', '--primary-l'].forEach(v => r.removeProperty(v));
}
function shade(hex, f) { // f < 0 darker, f > 0 mix with white
  const n = parseInt(hex.slice(1), 16), ch = [n >> 16, (n >> 8) & 255, n & 255]
    .map(v => Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f));
  return '#' + ch.map(v => v.toString(16).padStart(2, '0')).join('');
}

export const logoImg = (cls = 'logo') => school().logo ? `<img class="${cls}" src="${esc(school().logo)}" alt="">` : '';

// Header and footer used on printed forms and reports.
// branch: the staff member's branch (its address / footer are used); default = the viewer's branch.
export function printHeader(title, sub = '', branch = docBranch()) {
  const s = school(branch);
  const contact = [s.address, s.phone, s.email, s.website].filter(Boolean).map(esc).join(' · ');
  return `<header class="doc-header">
    ${s.logo ? `<img class="doc-logo" src="${esc(s.logo)}" alt="">` : ''}
    <div class="doc-head-text">
      <div class="school">${esc(s.name)}</div>
      ${contact ? `<div class="muted small" data-no-i18n>${contact}</div>` : ''}
      ${s.reportHeader ? `<div class="small doc-note" data-no-i18n>${esc(s.reportHeader)}</div>` : ''}
      <h1>${esc(title)}</h1>${sub ? `<div class="muted">${sub}</div>` : ''}
    </div>
  </header>`;
}
export const printFooter = (branch = docBranch()) => school(branch).reportFooter
  ? `<footer class="doc-footer small muted" data-no-i18n>${esc(school(branch).reportFooter)}</footer>` : '';
// "Poipet, 7 December 2026" / "ក្រុងប៉ោយប៉ែត ថ្ងៃទី ..." – the place written before the date of a letter.
export const placeOf = (s, km) => (km ? s.locationKm || s.location : s.location) || '';
export const signatureBlock = () => `<div class="signatures print-only">${school().signatures.map(t =>
  `<div><div class="sig-line"></div>${esc(t)}<br>Date:</div>`).join('')}</div>`;

// Shrink an uploaded image to max 320 px and return a PNG/JPEG data URL (keeps the settings document small).
function resizeImage(file, max = 320) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      let url = c.toDataURL('image/png');
      if (url.length > 300000) url = c.toDataURL('image/jpeg', 0.85);
      URL.revokeObjectURL(img.src); resolve(url);
    };
    img.onerror = () => reject(new Error('This file is not a picture the browser can read.'));
    img.src = URL.createObjectURL(file);
  });
}

export async function render(el) {
  await loadSchoolSettings();
  const s = school();
  let logo = s.logo;
  el.innerHTML = `
    <h1>School Settings</h1>
    <p class="muted">These details appear on the sign-in page, in the top bar and on every printed form and report.</p>
    <form class="grid-2" id="set-form">
      <div class="card stack">
        <h2>School profile</h2>
        <label>School name<input name="name" value="${esc(s.name)}" required></label>
        <label>Subtitle<input name="subtitle" value="${esc(s.subtitle)}" placeholder="e.g. Human Resources System"></label>
        <label>Address<input name="address" value="${esc(s.address)}"></label>
        <div class="row">
          <label>Phone<input name="phone" value="${esc(s.phone)}"></label>
          <label>Email<input name="email" type="email" value="${esc(s.email)}"></label>
        </div>
        <label>Website<input name="website" value="${esc(s.website)}"></label>
        <div class="row"><label>Location <small class="muted">(city written before the date of letters)</small><input name="location" value="${esc(s.location)}" placeholder="e.g. Phnom Penh"></label>
          <label>Location in Khmer<input name="locationKm" value="${esc(s.locationKm)}" placeholder="e.g. រាជធានីភ្នំពេញ" data-no-i18n></label></div>
        <p class="muted small">Each branch can have its own address, location and footer – see <a href="#/branches">Branches</a>.</p>
        <label>Main colour<input name="color" type="color" value="${esc(s.color || '#1f5fbf')}" class="w-color"></label>
        <label>Default probation length (months)<input name="probationMonths" type="number" min="1" max="24" value="${esc(s.probationMonths)}" class="w-num"></label>
      </div>
      <div class="stack">
        <div class="card stack">
          <h2>Logo</h2>
          <div class="logo-box" id="logo-box"></div>
          <label>Upload logo <small class="muted">(PNG or JPG – shown at small size)</small><input type="file" id="logo-file" accept="image/*"></label>
          <button type="button" class="btn btn-sm btn-danger-ghost" id="logo-rm">Remove logo</button>
        </div>
        <div class="card stack">
          <h2>Printed forms & reports</h2>
          <label>Header note <small class="muted">(under the school name, e.g. licence no. or slogan)</small><input name="reportHeader" value="${esc(s.reportHeader)}"></label>
          <label>Footer <small class="muted">(e.g. "Confidential – HR use only")</small><input name="reportFooter" value="${esc(s.reportFooter)}"></label>
          <div class="row"><label>Letters signed by (name)<input name="signerName" value="${esc(s.signerName)}"></label>
            <label>Signer's title<input name="signerTitle" value="${esc(s.signerTitle)}" placeholder="School Director"></label></div>
          <label>Letter reference prefix <small class="muted">(e.g. EIS/HR → EIS/HR/2026/0001)</small><input name="letterPrefix" value="${esc(s.letterPrefix)}"></label>
          <label>Signature lines on evaluation forms <small class="muted">(one per line, max 4)</small>
            <textarea name="signatures" rows="4">${esc(s.signatures.join('\n'))}</textarea></label>
        </div>
      </div>
      <div class="action-bar"><button class="btn" type="button" id="preview">Preview printed header</button><button class="btn btn-primary" type="submit">Save settings</button></div>
    </form>
    <div class="card" id="pv" hidden></div>
    <div id="terms-card" class="tg-card"></div>
    <div id="tg-card" class="tg-card"></div>
    <div id="letter-set-card" class="tg-card"></div>
    <div id="req-set-card" class="tg-card"></div>
    <div id="rep-set-card" class="tg-card"></div>`;
  import('../terms.js').then(m => m.renderTermsSettings($('#terms-card')));
  import('../telegram.js').then(m => m.renderTelegramSettings($('#tg-card')));
  import('./letter-print.js').then(m => m.renderLetterSettings($('#letter-set-card')));
  import('./config-settings.js').then(m => { m.renderRequestSettings($('#req-set-card')); m.renderReportSettings($('#rep-set-card')); });

  const showLogo = () => { $('#logo-box').innerHTML = logo ? `<img src="${esc(logo)}" alt="Logo">` : '<span class="muted">No logo – 🏫 is shown</span>'; $('#logo-rm').hidden = !logo; };
  showLogo();
  $('#logo-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { logo = await resizeImage(f); showLogo(); } catch (err) { toast(err.message, 'err'); }
  };
  $('#logo-rm').onclick = () => { logo = ''; $('#logo-file').value = ''; showLogo(); };
  const collect = () => {
    const f = new FormData($('#set-form'));
    return {
      name: f.get('name').trim(), subtitle: f.get('subtitle').trim(), address: f.get('address').trim(), location: f.get('location').trim(), locationKm: f.get('locationKm').trim(), phone: f.get('phone').trim(),
      email: f.get('email').trim(), website: f.get('website').trim(), color: f.get('color'), logo,
      reportHeader: f.get('reportHeader').trim(), reportFooter: f.get('reportFooter').trim(), probationMonths: Number(f.get('probationMonths')) || 3,
      signerName: f.get('signerName').trim(), signerTitle: f.get('signerTitle').trim(), letterPrefix: f.get('letterPrefix').trim() || 'EIS/HR',
      signatures: f.get('signatures').split('\n').map(x => x.trim()).filter(Boolean).slice(0, 4)
    };
  };
  $('#preview').onclick = () => {
    const keep = state.school; state.school = collect();
    $('#pv').hidden = false;
    $('#pv').innerHTML = printHeader('Yearly Performance Evaluation – ' + state.year) + signatureBlock().replace('print-only', '') + printFooter();
    state.school = keep;
  };
  $('#set-form').onsubmit = async e => {
    e.preventDefault();
    const data = collect();
    if (!data.signatures.length) data.signatures = DEFAULT_SIGNATURES;
    await setDoc(doc(db, 'settings', 'school'), { ...data, updatedAt: serverTimestamp() });
    state.school = data; applyTheme();
    toast('Settings saved.');
    setTimeout(() => location.reload(), 700); // refresh the top bar with the new name / logo
  };
}
