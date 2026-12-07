// Personal information that each staff member fills in ONCE (then it is locked; HR can unlock it).
// staffPersonal/{uid} – private: readable by the person and by HR (manageStaff), see firestore.rules.
import { db, doc, getDoc, getDocs, setDoc, updateDoc, collection, writeBatch, serverTimestamp } from '../firebase.js';
import { state, can } from '../state.js';
import { $, esc, toast, openModal, confirmBox, fmtDate, errMsg } from '../ui.js';
import { allBranches } from '../scope.js';

export const FIELDS = [
  ['name', 'Full name', 'text'], ['khmerName', 'Name in Khmer', 'text'], ['nationality', 'Nationality', 'text'], ['gender', 'Gender', ['Male', 'Female']], ['dateOfBirth', 'Date of birth', 'date'],
  ['placeOfBirth', 'Place of birth', 'text'], ['maritalStatus', 'Marital status', ['Single', 'Married', 'Divorced', 'Widowed']],
  ['idType', 'ID document', ['National ID card', 'Passport']], ['idNumber', 'ID / passport number', 'text'], ['idExpiry', 'ID / passport expiry date', 'date'],
  ['address', 'Current address', 'textarea'], ['personalPhone', 'Personal phone', 'tel'], ['personalEmail', 'Personal email', 'email'],
  ['education', 'Highest education', ['High school', 'Associate degree', "Bachelor's degree", "Master's degree", 'Doctorate', 'Other']], ['major', 'Field of study', 'text'],
  ['emergencyName', 'Emergency contact – name', 'text'], ['emergencyRelation', 'Emergency contact – relationship', 'text'], ['emergencyPhone', 'Emergency contact – phone', 'tel']
];
const REQUIRED = ['name', 'gender', 'dateOfBirth', 'idNumber', 'address', 'personalPhone', 'emergencyName', 'emergencyPhone'];

export async function loadPersonal(uid) {
  try { const s = await getDoc(doc(db, 'staffPersonal', uid)); return s.exists() ? s.data() : null; } catch { return null; }
}
export const canEditOwn = p => !p || p.unlocked === true;

// 🔔 / To do for the staff member
export async function personalAlerts() {
  const p = await loadPersonal(state.profile.id);
  if (p && !p.unlocked) return [];
  return [{ level: 'soon', text: p ? 'HR has opened your personal information for changes – please update and submit it.' : 'Please check and save your information (one time).', link: '#/profile' }];
}

const valueHtml = (f, v) => f[2] === 'date' ? fmtDate(v) : esc(v || '-');
export function viewHtml(p) {
  return `<dl class="info-grid">${FIELDS.map(f => `<div><dt>${esc(f[1])}</dt><dd ${Array.isArray(f[2]) ? '' : 'data-no-i18n'}>${p?.[f[0]] ? valueHtml(f, p[f[0]]) : '<span class="muted">-</span>'}</dd></div>`).join('')}</dl>`;
}
// Fields that also live on the staff profile (users/{uid}): pre-filled from it and saved back to it.
const FROM_PROFILE = { name: 'name', nationality: 'nationality', personalPhone: 'phone', personalEmail: 'email' };
const prefill = (p, u) => Object.fromEntries(FIELDS.map(([k]) => [k, p?.[k] || (FROM_PROFILE[k] && u?.[FROM_PROFILE[k]]) || '']));
const profileUpdate = d => ({ name: d.name, nationality: d.nationality, phone: d.personalPhone });
function workHtml(u) {
  return `<div class="work-box"><b>Work details</b> <span class="muted small">(set by HR)</span>
    <dl class="info-grid"><div><dt>Employee ID</dt><dd>${esc(u.employeeId || '-')}</dd></div><div><dt>Position</dt><dd data-no-i18n>${esc(u.position || '-')}</dd></div>
    <div><dt>Department</dt><dd data-no-i18n>${esc(u.department || '-')}</dd></div><div><dt>Start date</dt><dd>${fmtDate(u.startDate)}</dd></div></dl></div>`;
}
function formHtml(p, u) {
  const vals = prefill(p, u);
  return `<div class="grid-2 personal-form">${FIELDS.map(([k, l, t]) => {
    const req = REQUIRED.includes(k) ? ' required' : '', v = esc(vals[k] || '');
    const lab = `${esc(l)}${req ? ' <span class="err-text">*</span>' : ''}`;
    if (Array.isArray(t)) return `<label>${lab}<select name="${k}"${req}><option value="">—</option>${t.map(o => `<option value="${esc(o)}" ${vals[k] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
    if (t === 'textarea') return `<label>${lab}<textarea name="${k}" rows="2"${req} data-no-i18n>${v}</textarea></label>`;
    return `<label>${lab}<input type="${t}" name="${k}" value="${v}"${req} ${t === 'text' ? 'data-no-i18n' : ''}></label>`;
  }).join('')}</div>`;
}
const readForm = form => Object.fromEntries(FIELDS.map(([k]) => [k, (form.querySelector(`[name=${k}]`)?.value || '').trim()]));

// ---- My Profile card
export async function profileCard(el) {
  const p = await loadPersonal(state.profile.id), edit = canEditOwn(p), u = state.profile;
  el.innerHTML = `<div class="card" id="personal-card"><div class="card-head"><h2>🪪 My information</h2>
      ${p && !p.unlocked ? `<span class="badge b-green">✓ <span>Submitted</span> ${fmtDate(p.submittedAt?.toDate?.())}</span>` : '<span class="badge b-amber">To do</span>'}</div>
    ${edit ? `<p class="note">${p ? '<span>HR has opened your information for changes. Check it, correct what is wrong and save again.</span>'
        : '<span>Your information from HR is already filled in. Check it, correct anything that is wrong, add what is missing and click <b>Save</b>. You can do this <b>one time</b> – after that, only HR can open it again.</span>'}</p>
      ${workHtml(u)}
      <form id="personal-form" class="stack">${formHtml(p, u)}<p class="muted small"><span>Fields with * are required. Only you and HR can see this information.</span></p>
      <div class="btn-row"><button class="btn btn-primary">Save my information</button></div></form>`
      : `${viewHtml(p)}<p class="muted small"><span>Locked after submitting. To change something, please contact HR.</span> <span>Only you and HR can see this information.</span></p>`}</div>`;
  const f = $('#personal-form', el);
  if (!f) return;
  f.onsubmit = async e => {
    e.preventDefault();
    if (!f.reportValidity()) return;
    if (!await confirmBox('Save your information? After this you cannot change it yourself – only HR can open it again.')) return;
    try {
      const d = readForm(f), b = writeBatch(db);
      // the staff profile first (allowed only while the information is not locked), then the locked record
      b.update(doc(db, 'users', u.id), { ...profileUpdate(d), updatedAt: serverTimestamp() });
      b.set(doc(db, 'staffPersonal', u.id), { ...d, uid: u.id, staffName: d.name || u.name,
        submitted: true, unlocked: false, submittedAt: serverTimestamp(), ...(p ? { previous: { ...p, previous: null } } : {}) });
      await b.commit();
      Object.assign(state.profile, profileUpdate(d));
      const who = document.querySelector('.who-text'); if (who?.firstChild) who.firstChild.nodeValue = d.name + ' ';
      toast('Thank you – your personal information has been saved.'); profileCard(el);
      import('../notifications.js').then(m => m.refreshBell?.()).catch(() => {});
    } catch (err) { toast(errMsg(err), 'err'); }
  };
}

// ---- HR: view / unlock / edit one person's information
export async function hrDialog(u, done = () => {}) {
  const p = await loadPersonal(u.id);
  const m = openModal(`Personal information – ${u.name}`, `
    <p>${p ? (p.unlocked ? '<span class="badge b-amber">Opened for changes – waiting for the staff member</span>' : `<span class="badge b-green">✓ <span>Submitted</span> ${fmtDate(p.submittedAt?.toDate?.())}</span>`)
      : '<span class="badge b-gray">Not filled in yet</span>'}</p>
    <div id="pi-body">${p ? viewHtml(p) : '<p class="muted">The staff member has not filled in their personal information yet.</p>'}</div>
    <div class="btn-row no-print">${p && !p.unlocked ? '<button type="button" class="btn" id="pi-unlock">🔓 Let the staff member edit again</button>' : ''}
      <button type="button" class="btn" id="pi-edit">✏️ Edit as HR</button></div>`, { wide: true, submitLabel: 'Save', onSubmit: async f => {
      const form = $('#pi-body', m.form);
      if (!form.querySelector('[name]')) return; // view mode: just close
      try {
        const d = readForm(form);
        await setDoc(doc(db, 'staffPersonal', u.id), { ...(p || {}), ...d, uid: u.id, staffName: d.name || u.name, submitted: true, unlocked: p?.unlocked ?? false,
          submittedAt: p?.submittedAt || serverTimestamp(), editedByHR: state.profile.name, editedAt: serverTimestamp() });
        await updateDoc(doc(db, 'users', u.id), { ...profileUpdate(d), updatedAt: serverTimestamp() });
      } catch (e) { toast(errMsg(e), 'err'); return false; }
      toast('Personal information saved.'); done();
    } });
  $('#pi-unlock', m.form)?.addEventListener('click', async () => {
    try { await updateDoc(doc(db, 'staffPersonal', u.id), { unlocked: true, unlockedBy: state.profile.name, unlockedAt: serverTimestamp() }); }
    catch (e) { return toast(errMsg(e), 'err'); }
    await addDoc_notify(u.id); toast(`${u.name} can now update their personal information.`); m.close?.(); m.form.closest('.modal-backdrop')?.remove(); done();
  });
  $('#pi-edit', m.form).onclick = () => { $('#pi-body', m.form).innerHTML = formHtml(p, u); $('#pi-edit', m.form).remove(); $('#pi-unlock', m.form)?.remove(); };
}
async function addDoc_notify(uid) {
  try {
    const { addDoc } = await import('../firebase.js');
    await addDoc(collection(db, 'notifications'), { uid, title: 'Please update your personal information', body: 'HR has opened your personal information for changes. Open My Profile to update it.',
      link: '#/profile', read: false, fromUid: state.profile.id, fromName: state.profile.name, createdAt: serverTimestamp() });
  } catch (e) { console.warn(e); }
}

// ---- HR: Excel export of everyone's personal information
export async function exportAll(users) {
  const { loadXLSX } = await import('./staff-import.js');
  const XLSX = await loadXLSX();
  const all = allBranches() ? Object.fromEntries((await getDocs(collection(db, 'staffPersonal'))).docs.map(d => [d.id, d.data()]))
    : Object.fromEntries((await Promise.all(users.map(u => loadPersonal(u.id).then(p => [u.id, p])))).filter(([, p]) => p)); // own branch: one by one
  const rows = [['Employee ID', 'Department', 'Position', 'Submitted', ...FIELDS.map(f => f[1])],
    ...users.map(u => { const p = all[u.id], v = prefill(p, u); return [u.employeeId || '', u.department || '', u.position || '', p ? (p.unlocked ? 'Opened for changes' : 'Yes') : 'No', ...FIELDS.map(f => v[f[0]] || '')]; })];
  const ws = XLSX.utils.aoa_to_sheet(rows); ws['!cols'] = rows[0].map((h, i) => ({ wch: Math.min(40, Math.max(12, ...rows.map(r => String(r[i] ?? '').length + 2))) }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Personal information');
  XLSX.writeFile(wb, `Staff personal information ${new Date().toISOString().slice(0, 10)}.xlsx`);
}
