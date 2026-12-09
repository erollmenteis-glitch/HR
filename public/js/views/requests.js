// Staff requests for official letters: recommendation letter, employment certificate, salary certificate.
// Staff send a request → HR (manageRequests) reviews, edits the pre-filled letter (English and/or Khmer)
// and issues it with a reference number, or rejects it. The staff member can then open and print the letter.
import { db, doc, getDoc, getDocs, addDoc, updateDoc, collection, query, where, runTransaction, serverTimestamp } from '../firebase.js';
import { state, can, school } from '../state.js';
import { $, $$, esc, toast, openModal, confirmBox, fmtDate, errMsg } from '../ui.js';
import { notifyTelegram } from '../telegram.js';
import { brWhere } from '../scope.js';
import { placeOf } from './settings.js';
import { loadRequestSettings, isOverdue, canEditRequestSettings, renderRequestSettings } from './config-settings.js';

export const REQ_TYPES = {
  recommendation: { label: 'Recommendation letter', icon: '✉️', km: 'លិខិតណែនាំ' },
  employment: { label: 'Employment certificate', icon: '📄', km: 'លិខិតបញ្ជាក់ការងារ' },
  salary: { label: 'Salary certificate', icon: '💵', km: 'លិខិតបញ្ជាក់ប្រាក់បៀវត្ស' }
};
export const REQ_STATUS = {
  pending: { label: 'Waiting for HR', cls: 'b-amber' },
  issued: { label: 'Issued', cls: 'b-green' },
  rejected: { label: 'Rejected', cls: 'b-red' },
  cancelled: { label: 'Cancelled', cls: 'b-gray' }
};
const badge = s => `<span class="badge ${REQ_STATUS[s]?.cls || 'b-gray'}">${esc(REQ_STATUS[s]?.label || s)}</span>`;
const rows = s => s.docs.map(d => ({ id: d.id, ...d.data() }));
const ms = t => t?.toMillis?.() ?? 0;

// ---- dates written inside letters (independent of the screen language)
const KM_MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
const kmNum = v => String(v).replace(/\d/g, x => '០១២៣៤៥៦៧៨៩'[x]);
const asDate = v => v?.toDate ? v.toDate() : v ? new Date(v) : null;
const dEn = v => { const d = asDate(v); return d && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '…'; };
const dKm = v => { const d = asDate(v); return d && !isNaN(d) ? `${kmNum(d.getDate())} ${KM_MONTHS[d.getMonth()]} ${kmNum(d.getFullYear())}` : '…'; };
const money = (n, cur) => cur === 'KHR' ? `${Number(n).toLocaleString('en-US')} KHR` : `USD ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Pre-filled letter text. HR can change everything before issuing.
export function draftLetter(type, lang, u, r, extra = {}) {
  const s = school().name, name = u.name || r.staffName, pos = u.position || 'staff member', dept = u.department;
  const since = u.startDate, purpose = r.purpose || '';
  if (lang === 'km') {
    const base = `សូមបញ្ជាក់ថា ${name}${u.employeeId ? ` អត្តលេខបុគ្គលិក ${u.employeeId}` : ''}${u.nationality ? ` សញ្ជាតិ ${u.nationality}` : ''} ពិតជាបុគ្គលិកនៃ ${s} ក្នុងតួនាទីជា ${pos}${dept ? ` នៅផ្នែក ${dept}` : ''} ចាប់តាំងពីថ្ងៃទី ${dKm(since)} រហូតមកដល់បច្ចុប្បន្ន។`;
    if (type === 'employment') return `${base}\n\nលិខិតបញ្ជាក់នេះ ត្រូវបានចេញជូនតាមការស្នើសុំរបស់សាមីខ្លួន${purpose ? ` សម្រាប់គោលបំណង ${purpose}` : ''} ដើម្បីប្រើប្រាស់តាមការដែលអាចប្រើបាន។`;
    if (type === 'salary') return `${base}\n\nបច្ចុប្បន្ន សាមីខ្លួនទទួលបានប្រាក់បៀវត្សសរុបប្រចាំខែចំនួន ${extra.salary ? money(extra.salary, extra.currency) : '…'}។\n\nលិខិតបញ្ជាក់នេះ ត្រូវបានចេញជូនតាមការស្នើសុំរបស់សាមីខ្លួន${purpose ? ` សម្រាប់គោលបំណង ${purpose}` : ''} ដើម្បីប្រើប្រាស់តាមការដែលអាចប្រើបាន។`;
    return `${r.addressedTo ? `ជូនចំពោះ៖ ${r.addressedTo}\n\n` : ''}ខ្ញុំមានកិត្តិយសសូមណែនាំ ${name} ដែលបានបម្រើការងារនៅ ${s} ក្នុងតួនាទីជា ${pos} ចាប់តាំងពីថ្ងៃទី ${dKm(since)}។\n\nក្នុងរយៈពេលនេះ ${name} បានបំពេញការងារប្រកបដោយការទទួលខុសត្រូវ ភាពស្មោះត្រង់ និងវិជ្ជាជីវៈខ្ពស់ ព្រមទាំងមានទំនាក់ទំនងល្អជាមួយសហការី សិស្ស និងមាតាបិតាសិស្ស។\n\nខ្ញុំសូមណែនាំ ${name} ដោយគ្មានការស្ទាក់ស្ទើរ${purpose ? ` សម្រាប់ ${purpose}` : ''}។ ប្រសិនបើត្រូវការព័ត៌មានបន្ថែម សូមទាក់ទងមកកាន់ការិយាល័យធនធានមនុស្ស។`;
  }
  const base = `This is to certify that ${name}${u.employeeId ? ` (Employee ID ${u.employeeId})` : ''}${u.nationality ? `, ${u.nationality} national,` : ''} has been employed by ${s} as ${pos}${dept ? ` in the ${dept} department` : ''} since ${dEn(since)} and is currently still employed with us.`;
  if (type === 'employment') return `TO WHOM IT MAY CONCERN\n\n${base}\n\nThis certificate is issued at the request of the employee${purpose ? ` for the purpose of: ${purpose}` : ''}.`;
  if (type === 'salary') return `TO WHOM IT MAY CONCERN\n\n${base}\n\n${name} currently receives a gross monthly salary of ${extra.salary ? money(extra.salary, extra.currency) : '…'}.\n\nThis certificate is issued at the request of the employee${purpose ? ` for the purpose of: ${purpose}` : ''}.`;
  return `${r.addressedTo ? `To: ${r.addressedTo}\n\n` : 'TO WHOM IT MAY CONCERN\n\n'}I am pleased to recommend ${name}, who has worked at ${s} as ${pos} since ${dEn(since)}.\n\nDuring this time, ${name} has carried out their duties with responsibility, honesty and professionalism, and has built good working relationships with colleagues, students and parents.\n\nI recommend ${name} without reservation${purpose ? ` for ${purpose}` : ''}. Please contact the HR office if you need further information.`;
}

export async function loadRequests() {
  const col = collection(db, 'requests');
  const snap = can('manageRequests') || can('viewRequests') ? await getDocs(query(col, ...brWhere())) : await getDocs(query(col, where('uid', '==', state.profile.id)));
  return rows(snap).sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
}
export async function requestAlerts() {
  if (!can('manageRequests')) return [];
  try {
    const [s, cfg] = await Promise.all([getDocs(query(collection(db, 'requests'), where('status', '==', 'pending'), ...brWhere())), loadRequestSettings()]);
    const n = s.size, late = s.docs.filter(d => isOverdue(d.data(), cfg)).length;
    return n ? [{ level: late ? 'late' : 'soon', text: late ? `${n} letter request(s) are waiting for HR – ${late} overdue.` : `${n} letter request(s) are waiting for HR.`, link: '#/requests' }] : [];
  } catch { return []; }
}
async function notify(uid, title, body, link) {
  try { await addDoc(collection(db, 'notifications'), { uid, title, body, link, read: false, fromUid: state.profile.id, fromName: state.profile.name, createdAt: serverTimestamp() }); }
  catch (e) { console.warn(e); }
}

// ---------------------------------------------------------------- list page
export async function render(el, id) {
  if (id) return renderOne(el, id);
  const hr = can('manageRequests'), seeAll = hr || can('viewRequests'), me = state.profile.id;
  const [list, cfg] = await Promise.all([loadRequests(), loadRequestSettings()]);
  const enabled = Object.entries(REQ_TYPES).filter(([k]) => cfg.types[k] !== false);
  const mine = list.filter(r => r.uid === me), pending = seeAll ? list.filter(r => r.status === 'pending') : [];
  const table = (rs, all) => rs.length ? `<div class="table-wrap"><table class="table">
    <thead><tr><th>Letter</th>${all ? '<th>Staff</th>' : ''}<th>Purpose</th><th>Requested</th><th>Needed by</th><th>Status</th><th></th></tr></thead>
    <tbody>${rs.map(r => `<tr data-status="${r.status}" data-type="${r.type}" data-search="${esc([r.staffName, r.department, r.purpose].join(' ').toLowerCase())}">
      <td>${REQ_TYPES[r.type]?.icon || ''} ${esc(REQ_TYPES[r.type]?.label || r.type)}${r.letter?.refNo ? `<div class="muted small" data-no-i18n>${esc(r.letter.refNo)}</div>` : ''}</td>
      ${all ? `<td data-no-i18n><b>${esc(r.staffName)}</b><div class="muted small">${esc(r.department || '')}</div></td>` : ''}
      <td data-no-i18n>${esc(r.purpose || '-')}</td><td class="nowrap">${fmtDate(r.createdAt?.toDate?.())}</td>
      <td class="nowrap">${r.neededBy ? fmtDate(r.neededBy) : '-'}</td><td>${badge(r.status)}${all && isOverdue(r, cfg) ? ' <span class="badge b-red">Overdue</span>' : ''}</td>
      <td><a class="btn btn-sm ${hr && r.status === 'pending' ? 'btn-primary' : ''}" href="#/requests/${r.id}">${hr && r.status === 'pending' ? 'Review' : r.status === 'issued' ? 'View letter' : 'Open'}</a></td></tr>`).join('')}</tbody></table></div>`
    : '<p class="empty">Nothing here.</p>';
  el.innerHTML = `
    <div class="page-head"><h1>Requests</h1><div class="btn-row">${canEditRequestSettings() ? '<button class="btn" id="req-set">⚙ Request settings</button>' : ''}
      ${enabled.length ? '<button class="btn btn-primary" id="new-req">+ New request</button>' : ''}</div></div>
    <p class="muted">${enabled.length ? 'Ask HR for an official letter. You will be notified when it is ready, and you can print it here.' : 'Letter requests are turned off at the moment.'}</p>
    <div id="rq-inline" hidden></div>
    ${cfg.note ? `<div class="note" data-no-i18n>${esc(cfg.note)}</div>` : ''}
    <div class="req-types">${enabled.map(([k, t]) => `<button class="req-type card" data-new="${k}"><span class="req-icon">${t.icon}</span><b>${esc(t.label)}</b></button>`).join('')}</div>
    ${seeAll ? `<div class="card"><div class="card-head"><h2>Waiting for HR</h2>${pending.length ? `<span class="badge b-amber">${pending.length}</span>` : ''}</div>${table(pending, true)}</div>` : ''}
    <div class="card"><h2>My requests</h2>${table(mine, false)}</div>
    ${seeAll ? `<div class="card"><div class="card-head"><h2>All requests</h2><div class="btn-row"><input type="search" id="q" placeholder="Search…">
      <select id="ft"><option value="">All letters</option>${Object.entries(REQ_TYPES).map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`).join('')}</select>
      <select id="fs"><option value="">All statuses</option>${Object.entries(REQ_STATUS).map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`).join('')}</select></div></div>
      <div id="all-req">${table(list, true)}</div></div>` : ''}`;
  const f = () => { const q = ($('#q')?.value || '').toLowerCase(), t = $('#ft')?.value, s = $('#fs')?.value;
    $$('#all-req tbody tr').forEach(tr => tr.hidden = !tr.dataset.search.includes(q) || (t && tr.dataset.type !== t) || (s && tr.dataset.status !== s)); };
  ['#q', '#ft', '#fs'].forEach(s => $(s)?.addEventListener('input', f));
  const again = () => render(el);
  if ($('#new-req')) $('#new-req').onclick = () => newRequest('', again, cfg);
  $$('[data-new]', el).forEach(b => b.onclick = () => newRequest(b.dataset.new, again, cfg));
  // HR: the request settings open above the lists (same as School Settings › Letter requests)
  if ($('#req-set')) $('#req-set').onclick = () => { const box = $('#rq-inline', el); box.hidden = !box.hidden; if (!box.hidden && !box.childElementCount) renderRequestSettings(box, again); };
}

function newRequest(type, done, cfg) {
  const enabled = Object.entries(REQ_TYPES).filter(([k]) => cfg.types[k] !== false);
  const m = openModal('New request', `
    <label>Letter<select name="type" required>${enabled.map(([k, t]) => `<option value="${k}" ${k === type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></label>
    <label>Purpose${cfg.purposeRequired ? '' : ' <small class="muted">(optional)</small>'}<input name="purpose" list="dl-purpose" ${cfg.purposeRequired ? 'required' : ''} placeholder="e.g. ${esc(cfg.purposes[0] || 'Bank loan')}" data-no-i18n>
      <datalist id="dl-purpose">${cfg.purposes.map(p => `<option value="${esc(p)}">`).join('')}</datalist></label>
    <label id="to-wrap">Addressed to <small class="muted">(optional – organisation or person)</small><input name="addressedTo" data-no-i18n></label>
    <div class="row">
      <label>Letter language<select name="lang"><option value="en">English</option><option value="km">ខ្មែរ (Khmer)</option><option value="both">English + ខ្មែរ</option></select></label>
      <label>Needed by <small class="muted">(optional)</small><input type="date" name="neededBy"></label>
    </div>
    <label>Note to HR <small class="muted">(optional)</small><textarea name="note" rows="2" data-no-i18n></textarea></label>`, {
    submitLabel: 'Send request',
    onSubmit: async f => {
      const p = state.profile;
      const data = { uid: p.id, staffName: p.name, employeeId: p.employeeId || '', department: p.department || '', branch: p.branch || '', position: p.position || '',
        type: f.get('type'), purpose: f.get('purpose').trim(), addressedTo: f.get('addressedTo').trim(), lang: f.get('lang'),
        neededBy: f.get('neededBy') || '', note: f.get('note').trim(), status: 'pending', createdAt: serverTimestamp() };
      if (!data.purpose && cfg.purposeRequired) { toast('Please write the purpose.', 'err'); return false; }
      try {
        const ref = await addDoc(collection(db, 'requests'), data);
        notifyTelegram('request', 'requestNew', { name: p.name, letter: REQ_TYPES[data.type].label, purpose: data.purpose }, `#/requests/${ref.id}`);
      } catch (e) { toast(errMsg(e), 'err'); return false; }
      toast('Request sent to HR.'); done();
    }
  });
  const sync = () => { $('#to-wrap', m.form).hidden = m.form.type.value !== 'recommendation' || !cfg.allowAddressedTo; };
  m.form.type.onchange = sync; sync();
}

// ---------------------------------------------------------------- one request
async function renderOne(el, id) {
  const snap = await getDoc(doc(db, 'requests', id)).catch(() => null);
  if (!snap?.exists()) { el.innerHTML = '<div class="card empty">Request not found.</div>'; return; }
  const r = { id, ...snap.data() }, hr = can('manageRequests'), mine = r.uid === state.profile.id;
  const canIssue = hr && r.status === 'pending' && !mine;
  const T = REQ_TYPES[r.type] || { label: r.type };
  let u = {};
  let pay = null;
  if (canIssue) { try { u = (await getDoc(doc(db, 'users', r.uid))).data() || {}; } catch { /* ignore */ } }
  if (canIssue && r.type === 'salary' && can('manageSalary')) { try { pay = (await getDoc(doc(db, 'compensation', r.uid))).data() || null; } catch { /* ignore */ } }
  const langs = r.lang === 'both' ? ['en', 'km'] : [r.lang || 'en'];
  el.innerHTML = `
    <div class="page-head no-print"><a href="#/requests" class="link">← Back to requests</a>
      ${r.status === 'issued' ? '<div class="btn-row"><button class="btn btn-primary" id="print-letter">🖨 Open / print letter</button></div>' : ''}</div>
    <div class="card">
      <div class="card-head"><h2>${T.icon || ''} ${esc(T.label)}</h2>${badge(r.status)}</div>
      <dl class="info-grid">
        <div><dt>Staff</dt><dd data-no-i18n>${esc(r.staffName)}</dd></div><div><dt>Department</dt><dd>${esc(r.department || '-')}</dd></div>
        <div><dt>Purpose</dt><dd data-no-i18n>${esc(r.purpose || '-')}</dd></div><div><dt>Letter language</dt><dd>${{ en: 'English', km: 'ខ្មែរ', both: 'English + ខ្មែរ' }[r.lang] || 'English'}</dd></div>
        ${r.addressedTo ? `<div><dt>Addressed to</dt><dd data-no-i18n>${esc(r.addressedTo)}</dd></div>` : ''}
        <div><dt>Requested</dt><dd>${fmtDate(r.createdAt?.toDate?.())}</dd></div><div><dt>Needed by</dt><dd>${r.neededBy ? fmtDate(r.neededBy) : '-'}</dd></div>
        ${r.letter?.refNo ? `<div><dt>Reference no.</dt><dd data-no-i18n>${esc(r.letter.refNo)}</dd></div><div><dt>Issued</dt><dd>${fmtDate(r.letter.issueDate)} · <span data-no-i18n>${esc(r.issuedByName || '')}</span></dd></div>` : ''}
      </dl>
      ${r.note ? `<p><b>Note</b>: <span data-no-i18n>${esc(r.note)}</span></p>` : ''}
      ${r.status === 'rejected' ? `<p class="note err-note"><b>Rejected</b>: <span data-no-i18n>${esc(r.rejectReason || '')}</span></p>` : ''}
      ${r.status === 'pending' && mine ? '<p class="note">HR will prepare your letter. You will get a notification when it is ready.</p><button class="btn btn-danger-ghost" id="cancel-req">Cancel request</button>' : ''}
    </div>
    ${canIssue ? `<form class="card stack" id="issue-form">
      <h2>Prepare the letter</h2>
      ${r.type === 'salary' ? `<div class="row"><label>Gross monthly salary<input name="salary" type="number" min="0" step="0.01" required value="${esc(pay?.salary ?? '')}"></label>
        <label>Currency<select name="currency"><option>USD</option><option ${pay?.currency === 'KHR' ? 'selected' : ''}>KHR</option></select></label></div>
        ${pay ? `<p class="muted small"><span>Filled in from the salary recorded on</span> ${fmtDate(pay.effectiveDate)}.</p>` : ''}
        <p class="muted small">The salary is only written in this letter. It is not shown anywhere else or sent to Telegram.</p>` : ''}
      <div class="row"><label>Letter date<input type="date" name="issueDate" value="${new Date().toISOString().slice(0, 10)}" required></label>
        <label>Signed by (name)<input name="signerName" value="${esc(school(r.branch).signerName || '')}" data-no-i18n></label>
        <label>Title<input name="signerTitle" value="${esc(school(r.branch).signerTitle || 'School Director')}" data-no-i18n></label></div>
      ${langs.map(l => `<label>${l === 'km' ? 'Letter text (Khmer)' : 'Letter text (English)'}
        <textarea name="body_${l}" rows="12" data-no-i18n class="${l === 'km' ? 'km-input' : ''}">${esc(draftLetter(r.type, l, u, r, pay ? { salary: pay.salary, currency: pay.currency } : {}))}</textarea></label>`).join('')}
      <p class="muted small">The text is pre-filled from the staff profile – check and change anything before issuing.</p>
      <div class="btn-row"><button type="button" class="btn" id="preview">Preview</button><button type="button" class="btn btn-danger-ghost" id="reject">Reject</button>
        <button class="btn btn-primary">Issue letter</button></div>
    </form>` : ''}`;

  $('#print-letter')?.addEventListener('click', () => printLetter(r));
  $('#cancel-req')?.addEventListener('click', async () => {
    if (!await confirmBox('Cancel this request?')) return;
    await updateDoc(doc(db, 'requests', id), { status: 'cancelled', updatedAt: serverTimestamp() }); toast('Request cancelled.'); renderOne(el, id);
  });
  const form = $('#issue-form');
  if (!form) return;
  // refresh the salary sentence when the amount is typed (only if HR has not edited the text yet)
  const drafted = Object.fromEntries(langs.map(l => [l, form['body_' + l].value]));
  form.salary?.addEventListener('input', () => langs.forEach(l => {
    const ta = form['body_' + l];
    if (ta.value === drafted[l]) { ta.value = drafted[l] = draftLetter(r.type, l, u, r, { salary: form.salary.value, currency: form.currency.value }); }
  }));
  form.currency?.addEventListener('change', () => form.salary.dispatchEvent(new Event('input')));
  const collect = () => ({ issueDate: form.issueDate.value, signerName: form.signerName.value.trim(), signerTitle: form.signerTitle.value.trim(),
    bodies: Object.fromEntries(langs.map(l => [l, form['body_' + l].value.trim()])) });
  $('#preview').onclick = () => printLetter({ ...r, letter: { ...collect(), refNo: '(preview)' } });
  $('#reject').onclick = () => openModal('Reject request', '<label>Reason (the staff member will see it)<textarea name="reason" rows="3" required data-no-i18n></textarea></label>', {
    submitLabel: 'Reject',
    onSubmit: async f => {
      const reason = f.get('reason').trim(); if (!reason) { toast('Please write the reason.', 'err'); return false; }
      await updateDoc(doc(db, 'requests', id), { status: 'rejected', rejectReason: reason, decidedBy: state.profile.id, decidedAt: serverTimestamp(), updatedAt: serverTimestamp() });
      await notify(r.uid, 'Request rejected', `Your request for ${/^[aeiou]/i.test(T.label) ? 'an' : 'a'} ${T.label.toLowerCase()} was rejected: ${reason}`, `#/requests/${id}`);
      toast('Request rejected.'); renderOne(el, id);
    }
  });
  form.onsubmit = async e => {
    e.preventDefault();
    const L = collect();
    if (r.type === 'salary' && !(Number(form.salary.value) > 0)) return toast('Please enter the monthly salary.', 'err');
    if (Object.values(L.bodies).some(b => !b || b.includes('…'))) return toast('Please complete the letter text (replace every "…").', 'err');
    if (!await confirmBox(`Issue this ${T.label.toLowerCase()} to ${r.staffName}?`)) return;
    try {
      const year = L.issueDate.slice(0, 4);
      const seq = await runTransaction(db, async t => {
        const cref = doc(db, 'counters', 'letters-' + year), c = await t.get(cref);
        const n = (c.exists() ? c.data().n : 0) + 1; t.set(cref, { n }); return n;
      });
      const refNo = `${(school().letterPrefix || 'HR').toUpperCase()}/${year}/${String(seq).padStart(4, '0')}`;
      await updateDoc(doc(db, 'requests', id), { status: 'issued', letter: { ...L, refNo }, issuedBy: state.profile.id, issuedByName: state.profile.name,
        decidedAt: serverTimestamp(), updatedAt: serverTimestamp() });
      await notify(r.uid, 'Your letter is ready', `Your ${T.label.toLowerCase()} (${refNo}) is ready. Open Requests to print it.`, `#/requests/${id}`);
      notifyTelegram('request', 'requestIssued', { name: r.staffName, letter: T.label, refNo }, `#/requests/${id}`);
      toast(`Letter issued: ${refNo}`); renderOne(el, id);
    } catch (err) { toast(errMsg(err), 'err'); }
  };
}

// Printable letter on the school letterhead (one page per language).
export function printLetter(r) {
  const s = school(r.branch), L = r.letter || {}, T = r.letterTitle || REQ_TYPES[r.type] || { label: r.type, km: '' };
  const w = window.open('', '_blank');
  if (!w) return toast('Please allow pop-ups to print the letter.', 'err');
  const page = (l, body) => `<section class="page">
    <div class="h">${s.logo ? `<img src="${esc(s.logo)}">` : ''}<div><div class="n">${esc(s.name)}</div>
      <div class="c">${esc([s.address, s.phone, s.email, s.website].filter(Boolean).join(' · '))}</div></div></div>
    <div class="meta"><span>${l === 'km' ? 'លេខ' : 'Ref. No.'}: ${esc(L.refNo || '')}</span><span>${l === 'km' ? `${placeOf(s, true) ? esc(placeOf(s, true)) + ' ' : ''}ថ្ងៃទី ${dKm(L.issueDate)}` : `${placeOf(s) ? esc(placeOf(s)) + ', ' : 'Date: '}${dEn(L.issueDate)}`}</span></div>
    <h2>${esc(l === 'km' ? T.km : T.label.toUpperCase())}</h2>
    <div class="body">${esc(body)}</div>
    <div class="sig"><div class="sp"></div><div class="sl">${esc(L.signerName || '')}</div><div>${esc(L.signerTitle || '')}</div></div>
    ${s.reportFooter ? `<div class="f">${esc(s.reportFooter)}</div>` : ''}</section>`;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(T.label)} – ${esc(r.staffName)}</title>
    <style>@import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Khmer:wght@400;700&display=swap');
    body{font-family:"Times New Roman","Noto Sans Khmer",serif;color:#111;margin:0;background:#eee}
    .page{background:#fff;max-width:740px;margin:20px auto;padding:48px 56px;min-height:960px;box-sizing:border-box;position:relative;page-break-after:always}
    .h{display:flex;gap:14px;align-items:center;border-bottom:2px solid #1f5fbf;padding-bottom:12px}.h img{height:64px}
    .n{font-weight:700;color:#1f5fbf;font-size:1.3rem;font-family:system-ui,"Noto Sans Khmer",sans-serif}.c{font-size:.8rem;color:#555}
    .meta{display:flex;justify-content:space-between;margin:22px 0 10px;font-size:.95rem}
    h2{text-align:center;font-size:1.25rem;letter-spacing:.04em;margin:26px 0 22px;text-decoration:underline}
    .body{white-space:pre-wrap;line-height:1.85;font-size:1.05rem;text-align:justify}
    .sig{margin:56px 0 0 auto;width:260px;text-align:center}.sp{height:70px}.sl{border-top:1px solid #000;padding-top:6px;font-weight:700}
    .f{position:absolute;bottom:28px;left:56px;right:56px;text-align:center;font-size:.78rem;color:#777}
    @media print{body{background:#fff}.page{margin:0;box-shadow:none}}</style></head><body>
    ${Object.entries(L.bodies || {}).map(([l, b]) => page(l, b)).join('')}
    <script>onload=()=>setTimeout(()=>print(),400)<\/script></body></html>`);
  w.document.close();
}
