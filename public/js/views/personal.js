// Personal information that each staff member fills in ONCE (then it is locked; HR can unlock it).
// staffPersonal/{uid} – private: readable by the person and by HR (manageStaff), see firestore.rules.
import { db, doc, getDoc, getDocs, setDoc, updateDoc, collection, serverTimestamp } from '../firebase.js';
import { state, can } from '../state.js';
import { $, esc, toast, openModal, confirmBox, fmtDate, errMsg } from '../ui.js';

export const FIELDS = [
  ['khmerName', 'Name in Khmer', 'text'], ['gender', 'Gender', ['Male', 'Female']], ['dateOfBirth', 'Date of birth', 'date'],
  ['placeOfBirth', 'Place of birth', 'text'], ['maritalStatus', 'Marital status', ['Single', 'Married', 'Divorced', 'Widowed']],
  ['idType', 'ID document', ['National ID card', 'Passport']], ['idNumber', 'ID / passport number', 'text'], ['idExpiry', 'ID / passport expiry date', 'date'],
  ['address', 'Current address', 'textarea'], ['personalPhone', 'Personal phone', 'tel'], ['personalEmail', 'Personal email', 'email'],
  ['education', 'Highest education', ['High school', 'Associate degree', "Bachelor's degree", "Master's degree", 'Doctorate', 'Other']], ['major', 'Field of study', 'text'],
  ['emergencyName', 'Emergency contact – name', 'text'], ['emergencyRelation', 'Emergency contact – relationship', 'text'], ['emergencyPhone', 'Emergency contact – phone', 'tel']
];
const REQUIRED = ['gender', 'dateOfBirth', 'idNumber', 'address', 'personalPhone', 'emergencyName', 'emergencyPhone'];

export async function loadPersonal(uid) {
  try { const s = await getDoc(doc(db, 'staffPersonal', uid)); return s.exists() ? s.data() : null; } catch { return null; }
}
export const canEditOwn = p => !p || p.unlocked === true;

// 🔔 / To do for the staff member
export async function personalAlerts() {
  const p = await loadPersonal(state.profile.id);
  if (p && !p.unlocked) return [];
  return [{ level: 'soon', text: p ? 'HR has opened your personal information for changes – please update and submit it.' : 'Please complete your personal information (one time).', link: '#/profile' }];
}

const valueHtml = (f, v) => f[2] === 'date' ? fmtDate(v) : esc(v || '-');
export function viewHtml(p) {
  return `<dl class="info-grid">${FIELDS.map(f => `<div><dt>${esc(f[1])}</dt><dd ${Array.isArray(f[2]) ? '' : 'data-no-i18n'}>${p?.[f[0]] ? valueHtml(f, p[f[0]]) : '<span class="muted">-</span>'}</dd></div>`).join('')}</dl>`;
}
function formHtml(p) {
  return `<div class="grid-2 personal-form">${FIELDS.map(([k, l, t]) => {
    const req = REQUIRED.includes(k) ? ' required' : '', v = esc(p?.[k] || '');
    const lab = `${esc(l)}${req ? ' <span class="err-text">*</span>' : ''}`;
    if (Array.isArray(t)) return `<label>${lab}<select name="${k}"${req}><option value="">—</option>${t.map(o => `<option value="${esc(o)}" ${p?.[k] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
    if (t === 'textarea') return `<label>${lab}<textarea name="${k}" rows="2"${req} data-no-i18n>${v}</textarea></label>`;
    return `<label>${lab}<input type="${t}" name="${k}" value="${v}"${req} ${t === 'text' ? 'data-no-i18n' : ''}></label>`;
  }).join('')}</div>`;
}
const readForm = form => Object.fromEntries(FIELDS.map(([k]) => [k, (form.querySelector(`[name=${k}]`)?.value || '').trim()]));

// ---- My Profile card
export async function profileCard(el) {
  const p = await loadPersonal(state.profile.id), edit = canEditOwn(p);
  el.innerHTML = `<div class="card" id="personal-card"><div class="card-head"><h2>🪪 Personal information</h2>
      ${p && !p.unlocked ? `<span class="badge b-green">✓ <span>Submitted</span> ${fmtDate(p.submittedAt?.toDate?.())}</span>` : '<span class="badge b-amber">To do</span>'}</div>
    ${edit ? `<p class="note">${p ? '<span>HR has opened your personal information for changes. Check it and submit again.</span>' : '<span>Please fill in your personal information. You can submit it <b>one time</b> – after that, only HR can open it again for changes.</span>'}</p>
      <form id="personal-form" class="stack">${formHtml(p)}<p class="muted small"><span>Fields with * are required. Only you and HR can see this information.</span></p>
      <div class="btn-row"><button class="btn btn-primary">Submit personal information</button></div></form>`
      : `${viewHtml(p)}<p class="muted small"><span>Locked after submitting. To change something, please contact HR.</span> <span>Only you and HR can see this information.</span></p>`}</div>`;
  const f = $('#personal-form', el);
  if (!f) return;
  f.onsubmit = async e => {
    e.preventDefault();
    if (!f.reportValidity()) return;
    if (!await confirmBox('Submit your personal information? After this you cannot change it yourself – only HR can open it again.')) return;
    try {
      await setDoc(doc(db, 'staffPersonal', state.profile.id), { ...readForm(f), uid: state.profile.id, staffName: state.profile.name,
        submitted: true, unlocked: false, submittedAt: serverTimestamp(), ...(p ? { previous: { ...p, previous: null } } : {}) });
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
        await setDoc(doc(db, 'staffPersonal', u.id), { ...(p || {}), ...readForm(form), uid: u.id, staffName: u.name, submitted: true, unlocked: p?.unlocked ?? false,
          submittedAt: p?.submittedAt || serverTimestamp(), editedByHR: state.profile.name, editedAt: serverTimestamp() });
      } catch (e) { toast(errMsg(e), 'err'); return false; }
      toast('Personal information saved.'); done();
    } });
  $('#pi-unlock', m.form)?.addEventListener('click', async () => {
    try { await updateDoc(doc(db, 'staffPersonal', u.id), { unlocked: true, unlockedBy: state.profile.name, unlockedAt: serverTimestamp() }); }
    catch (e) { return toast(errMsg(e), 'err'); }
    await addDoc_notify(u.id); toast(`${u.name} can now update their personal information.`); m.close?.(); m.form.closest('.modal-backdrop')?.remove(); done();
  });
  $('#pi-edit', m.form).onclick = () => { $('#pi-body', m.form).innerHTML = formHtml(p); $('#pi-edit', m.form).remove(); $('#pi-unlock', m.form)?.remove(); };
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
  const all = Object.fromEntries((await getDocs(collection(db, 'staffPersonal'))).docs.map(d => [d.id, d.data()]));
  const rows = [['Name', 'Employee ID', 'Department', 'Position', 'Submitted', ...FIELDS.map(f => f[1])],
    ...users.map(u => { const p = all[u.id]; return [u.name, u.employeeId || '', u.department || '', u.position || '', p ? (p.unlocked ? 'Opened for changes' : 'Yes') : 'No', ...FIELDS.map(f => p?.[f[0]] || '')]; })];
  const ws = XLSX.utils.aoa_to_sheet(rows); ws['!cols'] = rows[0].map((h, i) => ({ wch: Math.min(40, Math.max(12, ...rows.map(r => String(r[i] ?? '').length + 2))) }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Personal information');
  XLSX.writeFile(wb, `Staff personal information ${new Date().toISOString().slice(0, 10)}.xlsx`);
}
