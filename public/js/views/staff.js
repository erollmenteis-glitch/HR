// Staff directory. Admin can add/edit staff and create their logins; evaluators can view.
import { db, auth, createLoginForStaff, loginEmailFor, normalizeEmployeeId, sendPasswordResetEmail, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, collection, query, where, serverTimestamp } from '../firebase.js';
import { state, STAFF_TYPES, can, isAdmin, roleName, roleCan, rolesMap, school } from '../state.js';
import { $, $$, esc, toast, openModal, options, fmtDate, errMsg } from '../ui.js';
import { downloadTemplate, importDialog, exportStaff } from './staff-import.js';
import { POSITIONS, NATIONALITIES } from '../defaults.js';
import { loadDepartments } from './departments.js';
import { loadBranches } from './branches.js';
import { startProbation, addMonths, closeProbationsFor } from './probation.js';
import { notifyTelegram } from '../telegram.js';
import { brWhere, allBranches, myBranch } from '../scope.js';
import { positionSelect, positionHint, deptSelect, linkPositionToDept } from './lookups.js';
import { avatar, photoDialog } from '../photos.js';

export const RESIGN_REASONS = ['Personal reasons', 'Better job opportunity', 'Relocation / moving away', 'Further study', 'Health reasons', 'Family reasons', 'End of contract', 'Retirement', 'Other'];
const FORMER = ['resigned', 'probation_failed'];
export const SUSPEND_REASONS = ['Disciplinary investigation', 'Breach of school policy', 'Misconduct', 'Pending legal / police matter', 'Absence without leave', 'Other'];
const todayIso = () => new Date().toISOString().slice(0, 10);

// HR alerts: suspensions whose end date has passed (they are not lifted automatically).
export async function suspensionAlerts() {
  if (!can('manageStaff')) return [];
  try {
    const s = await getDocs(query(collection(db, 'users'), where('employmentStatus', '==', 'suspended'), ...brWhere()));
    return s.docs.map(d => ({ id: d.id, ...d.data() })).filter(u => u.suspension?.until && u.suspension.until < todayIso())
      .map(u => ({ level: 'urgent', text: `Suspension of ${u.name} ended on ${fmtDate(u.suspension.until)} – lift it in Staff.`, link: '#/staff' }));
  } catch { return []; }
}

export async function loadUsers() {
  // staff of the signed-in person's branch only, unless they see all branches (HR Admin)
  const s = await getDocs(query(collection(db, 'users'), ...brWhere()));
  // system logins (e.g. the ZKBio sync program) are not staff
  return s.docs.map(d => ({ id: d.id, ...d.data() })).filter(u => !u.system).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

export async function render(el) {
  const [users, depts, branches, jds] = await Promise.all([loadUsers(), loadDepartments(), loadBranches(), import('./orgchart.js').then(m => m.loadJDs())]);
  // people who see only their own branch can only add / move staff within it
  const branchNames = allBranches() ? [...new Set([...branches.map(b => b.name), ...users.map(u => u.branch).filter(Boolean)])].sort()
    : [myBranch()].filter(Boolean);
  const admin = can('manageStaff');
  const deptNames = [...new Set([...depts.map(d => d.name), ...users.map(u => u.department).filter(Boolean)])].sort();
  // Khmer name: on the staff profile; for older staff it may only be in their personal information (HR can read it)
  if (admin) await Promise.all(users.filter(u => !u.khmerName).map(u => getDoc(doc(db, 'staffPersonal', u.id))
    .then(s => { if (s.exists() && s.data().khmerName) u.khmerNameP = s.data().khmerName; }).catch(() => {})));
  const kmName = u => u.khmerName || u.khmerNameP || '';
  el.innerHTML = `
    <div class="page-head">
      <h1>Staff</h1>
      <div class="btn-row">
        <input type="search" id="q" placeholder="Search name, Khmer name, position…">
        <select id="nat"><option value="">All nationalities</option>
          ${[...new Set(users.map(u => u.nationality).filter(Boolean))].sort().map(n => `<option>${esc(n)}</option>`).join('')}</select>
        <select id="dep"><option value="">All departments</option>${deptNames.map(n => `<option>${esc(n)}</option>`).join('')}</select>
        <select id="es"><option value="current">Current staff</option><option value="probation">On probation</option>
          <option value="suspended">Suspended</option><option value="resigned">Resigned</option><option value="former">Former staff (resigned / not passed)</option><option value="">All staff</option></select>
        ${branchNames.length > 1 ? `<select id="br"><option value="">All branches</option>${branchNames.map(n => `<option>${esc(n)}</option>`).join('')}</select>` : ''}
        ${admin ? `<button class="btn" id="xl-tpl" title="Download the Excel template">⬇ Excel template</button>
          <button class="btn" id="xl-import">⬆ Import Excel</button>
          <button class="btn" id="xl-export">Export Excel</button>
          <button class="btn" id="xl-personal" title="Personal information of all staff">⬇ Personal info</button>
          <button class="btn btn-primary" id="add">+ Add staff</button>` : ''}
      </div>
    </div>
    <div class="card table-wrap">
      <table class="table" id="tbl">
        <thead><tr><th>Name</th><th>Name in Khmer</th><th>Employee ID</th><th>Position</th><th>Department</th><th>Evaluator</th><th>Start date</th><th>Status</th>${admin ? '<th></th>' : ''}</tr></thead>
        <tbody>${users.map(u => `
          <tr data-es="${esc(u.employmentStatus || 'fulltime')}" data-nat="${esc(u.nationality || '')}" data-dep="${esc(u.department || '')}" data-br="${esc(u.branch || '')}" data-search="${esc([u.name, kmName(u), u.email, u.department, u.branch, u.position, u.employeeId, u.nationality].join(' ').toLowerCase())}">
            <td><div class="name-cell">${admin ? `<button type="button" class="av-btn" data-photo="${u.id}" title="Photo">${avatar(u.id, u.name, 'avatar-sm')}</button>` : avatar(u.id, u.name, 'avatar-sm')}<div><b>${esc(u.name)}</b><div class="muted small">${u.email ? esc(u.email) : `<span>Signs in with Employee ID</span> ${esc(u.loginId || u.employeeId || '')}`}</div></div></div></td>
            <td class="km-cell" data-no-i18n>${esc(kmName(u) || '-')}</td>
            <td>${esc(u.employeeId || '-')}</td>
            <td>${esc(u.position || '-')}</td>
            <td>${esc(u.department || '-')}${u.branch ? `<div class="muted small">🏫 ${esc(u.branch)}</div>` : ''}</td>
            <td>${esc(users.find(x => x.id === u.evaluatorUid)?.name || '-')}</td>
            <td>${fmtDate(u.startDate)}</td>
            <td>${u.active ? '<span class="badge b-green">Active</span>' : '<span class="badge b-gray">Inactive</span>'}
              ${u.employmentStatus === 'probation' ? `<div><span class="badge b-amber">Probation</span> <span class="muted small">→ ${fmtDate(u.probationEnd)}</span></div>`
                : u.employmentStatus === 'probation_failed' ? '<div><span class="badge b-red">Not passed</span></div>'
                : u.employmentStatus === 'suspended' ? `<div><span class="badge b-red">Suspended</span> <span class="muted small">${u.suspension?.until ? `<span>until</span> ${fmtDate(u.suspension.until)}` : '<span>until further notice</span>'}</span></div>`
                : u.employmentStatus === 'resigned' ? `<div><span class="badge b-red">Resigned</span> <span class="muted small"><span>last day</span> ${fmtDate(u.lastWorkingDay)}</span></div>` : ''}</td>
            ${admin ? `<td class="nowrap"><a class="btn btn-sm btn-ghost" href="#/history/${u.id}" title="Staff history">🕘</a><button class="btn btn-sm btn-ghost" data-personal="${u.id}" title="Personal information">🪪</button>${u.role === 'admin' && !isAdmin() ? '' : `<button class="btn btn-sm" data-edit="${u.id}">Edit</button>${can('manageSalary') && u.id !== state.profile.id ? `<button class="btn btn-sm" data-career="${u.id}" title="Promotion / salary">💼 Career</button>` : ''}${u.employmentStatus === 'resigned' || u.id === state.profile.id ? '' : `<button class="btn btn-sm btn-ghost" data-resign="${u.id}">Resign</button>`}
              ${u.id === state.profile.id || u.employmentStatus === 'resigned' ? '' : u.employmentStatus === 'suspended'
                ? `<button class="btn btn-sm btn-ghost" data-lift="${u.id}">Lift suspension</button>` : `<button class="btn btn-sm btn-danger-ghost" data-suspend="${u.id}">Suspend</button>`}`}
              ${u.email ? `<button class="btn btn-sm btn-ghost" data-reset="${esc(u.email)}" title="Send password reset email">Reset pw</button>` : ''}</td>` : ''}
          </tr>`).join('')}</tbody>
      </table>
    </div>`;

  const filter = () => {
    const q = $('#q').value.toLowerCase(), n = $('#nat').value, d = $('#dep').value, br = $('#br')?.value || '', es = $('#es').value;
    const esOk = x => !es || (es === 'current' ? !FORMER.includes(x) : es === 'former' ? FORMER.includes(x) : x === es);
    $$('#tbl tbody tr').forEach(tr => tr.hidden = !tr.dataset.search.includes(q) || (n && tr.dataset.nat !== n) || (d && tr.dataset.dep !== d) || (br && tr.dataset.br !== br) || !esOk(tr.dataset.es));
  };
  filter();
  $('#es').oninput = filter;
  $('#q').oninput = filter;
  $('#nat').oninput = filter;
  $('#dep').oninput = filter;
  if ($('#br')) $('#br').oninput = filter;
  if (!admin) return;
  $$('[data-photo]', el).forEach(b => b.onclick = () => photoDialog(users.find(u => u.id === b.dataset.photo)));
  $('#add').onclick = () => editStaff(null, users, depts, () => render(el), branchNames, jds);
  $('#xl-tpl').onclick = () => downloadTemplate(depts, branches).catch(e => toast(e.message, 'err'));
  $('#xl-import').onclick = () => importDialog(users, depts, () => render(el), branches);
  $('#xl-personal').onclick = () => import('./personal.js').then(m => m.exportAll(users)).catch(e => toast(errMsg(e), 'err'));
  $$('[data-personal]', el).forEach(b => b.onclick = () => import('./personal.js').then(m => m.hrDialog(users.find(u => u.id === b.dataset.personal), () => render(el))));
  $('#xl-export').onclick = () => exportStaff(users).catch(e => toast(e.message, 'err'));
  $$('[data-career]', el).forEach(b => b.onclick = async () => {
    const { careerDialog } = await import('./career.js');
    careerDialog(users.find(u => u.id === b.dataset.career), depts, () => render(el));
  });
  $$('[data-suspend]', el).forEach(b => b.onclick = () => suspendDialog(users.find(u => u.id === b.dataset.suspend), () => render(el)));
  $$('[data-lift]', el).forEach(b => b.onclick = () => liftDialog(users.find(u => u.id === b.dataset.lift), () => render(el)));
  $$('[data-resign]', el).forEach(b => b.onclick = () => resignDialog(users.find(u => u.id === b.dataset.resign), () => render(el)));
  $$('[data-edit]', el).forEach(b => b.onclick = () => editStaff(users.find(u => u.id === b.dataset.edit), users, depts, () => render(el), branchNames, jds));
  $$('[data-reset]', el).forEach(b => b.onclick = async () => {
    try { await sendPasswordResetEmail(auth, b.dataset.reset); toast('Password reset email sent to ' + b.dataset.reset); }
    catch (e) { toast(errMsg(e), 'err'); }
  });
}

function editStaff(u, users, depts, done, branchNames = [], jds = []) {
  const names = depts.map(d => d.name);
  if (u?.department && !names.includes(u.department)) names.push(u.department);
  const evaluators = users.filter(x => roleCan(x.role, 'reviewAssigned') && x.active && x.employmentStatus !== 'resigned' && x.id !== u?.id);
  // Roles this person may give: role managers (HR Admin role only by an HR Admin). Nobody changes their own role.
  const curRole = u?.role || 'staff';
  const assignable = can('manageRoles') && u?.id !== state.profile.id
    ? Object.fromEntries(Object.entries(rolesMap()).filter(([k]) => k !== 'admin' || isAdmin()))
    : { [curRole]: roleName(curRole) };
  const m = openModal(u ? 'Edit staff' : 'Add staff', `
    <div class="row">
      <label>Full name<input name="name" value="${esc(u?.name)}" required></label>
      <label>Name in Khmer<input name="khmerName" value="${esc(u?.khmerName || u?.khmerNameP || '')}" class="km-input" data-no-i18n></label>
    </div>
    <div class="row">
      <label>Employee ID<input name="employeeId" value="${esc(u?.employeeId)}"></label>
    </div>
    <div class="row">
      <label>Email <small class="muted">(optional)</small><input name="email" type="email" value="${esc(u?.email)}" ${u ? 'disabled' : ''}
        placeholder="${u ? '' : 'Leave empty to sign in with Employee ID'}"></label>
      ${u ? '<label>Phone<input name="phone" value="' + esc(u?.phone) + '"></label>'
        : '<label>Temporary password<input name="password" type="text" minlength="6" required placeholder="min. 6 characters"></label>'}
    </div>
    ${u ? '' : '<label>Phone<input name="phone"></label>'}
    <div class="row">
      <label>Position${jds.length ? positionSelect('position', jds, u?.position || '') : `<input name="position" list="dl-positions" value="${esc(u?.position)}" placeholder="e.g. Mathematics Teacher">`}
        ${positionHint(can('manageStaff'), jds.length)}</label>
      <label>Nationality<input name="nationality" list="dl-nationalities" value="${esc(u?.nationality)}" placeholder="Choose or type, e.g. Thai"></label>
    </div>
    ${names.length ? `<label>Department${deptSelect('department', names, u?.department || '')}
        <small class="muted">Manage the list in <a href="#/departments">Departments</a>.</small></label>`
      : `<label>Department<input name="department" value="${esc(u?.department)}" placeholder="e.g. Mathematics">
        <small class="muted">Tip: set up a department list in <a href="#/departments">Departments</a>.</small></label>`}
    ${!allBranches() ? `<p class="muted small">🏫 <span>Branch</span>: <b>${esc(myBranch() || '—')}</b></p>`
      : branchNames.length ? `<label>Branch<select name="branch"><option value="">— None —</option>
        ${[...new Set([...branchNames, u?.branch].filter(Boolean))].sort().map(n => `<option ${n === u?.branch ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}
    <datalist id="dl-positions">${POSITIONS.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    <datalist id="dl-nationalities">${NATIONALITIES.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    <div class="row">
      <label>Staff type<select name="staffType">${options(STAFF_TYPES, u?.staffType || 'teacher')}</select></label>
      <label>System role<select name="role" ${Object.keys(assignable).length < 2 ? 'disabled' : ''}>${options(assignable, curRole)}</select></label>
    </div>
    <div class="row">
      <label>Evaluator (principal / head)<select name="evaluatorUid"><option value="">— HR admin reviews —</option>
        ${evaluators.map(x => `<option value="${x.id}" ${x.id === u?.evaluatorUid ? 'selected' : ''}>${esc(x.name)} (${esc(x.position || roleName(x.role))})</option>`).join('')}</select></label>
      <label>Start date<input name="startDate" type="date" value="${esc(u?.startDate)}"></label>
    </div>
    ${u?.employmentStatus === 'resigned' ? `<p class="note"><b>Resigned</b> – <span>last working day</span> <b>${fmtDate(u.lastWorkingDay)}</b>${u.resignReason ? ` (${esc(u.resignReason)})` : ''}</p>
      <label class="check"><input type="checkbox" name="reinstate"> Cancel the resignation (the person stays as full-time staff)</label>`
    : u?.employmentStatus === 'suspended' ? `<p class="note err-note"><b>Suspended</b> <span>from</span> ${fmtDate(u.suspension?.from)}${u.suspension?.until ? ` <span>until</span> ${fmtDate(u.suspension.until)}` : ''}. <span>Use "Lift suspension" in the staff list to end it.</span></p>`
    : u?.employmentStatus === 'probation' ? `<p class="note"><span>On probation until</span> <b>${fmtDate(u.probationEnd)}</b> – <a href="#/probation">Probation</a></p>`
      : `<div class="row">
      <label>Employment status<select name="employmentStatus">
        <option value="fulltime" ${u?.employmentStatus !== 'probation' ? 'selected' : ''}>Full-time staff</option>
        <option value="probation">On probation (new staff)</option></select></label>
      <label id="pe-wrap" hidden>End of probation<input name="probationEnd" type="date"></label>
    </div>`}
    <label class="check"><input type="checkbox" name="active" ${u?.active === false ? '' : 'checked'}> Active (can sign in)</label>`, {
    onSubmit: async f => {
      const wantProbation = f.get('employmentStatus') === 'probation' && u?.employmentStatus !== 'probation';
      const probationEnd = f.get('probationEnd');
      if (wantProbation && !probationEnd) { toast('Please choose the end of probation.', 'err'); return false; }
      const data = {
        name: f.get('name').trim(), khmerName: (f.get('khmerName') || '').trim(), employeeId: f.get('employeeId').trim(), phone: (f.get('phone') || '').trim(),
        position: f.get('position').trim(), nationality: f.get('nationality').trim(), department: f.get('department').trim(), branch: allBranches() ? (f.get('branch') ?? u?.branch ?? '').trim() : myBranch(), staffType: f.get('staffType'),
        role: f.get('role') || curRole, evaluatorUid: f.get('evaluatorUid'), startDate: f.get('startDate'),
        active: f.get('active') === 'on', updatedAt: serverTimestamp(),
        ...(f.get('employmentStatus') ? { employmentStatus: wantProbation ? 'probation' : 'fulltime' } : {}),
        ...(wantProbation ? { probationEnd } : {}),
        ...(f.get('reinstate') === 'on' ? { employmentStatus: 'fulltime', resignDate: '', lastWorkingDay: '', resignReason: '', resignNote: '' } : {})
      };
      if (u) {
        if (u.id === state.profile.id && (data.role !== u.role || !data.active)) {
          toast('You cannot change your own role or deactivate yourself.', 'err'); return false;
        }
        await updateDoc(doc(db, 'users', u.id), data);
        if (wantProbation) await startProbation(u.id, { ...u, ...data }, { startDate: data.startDate || new Date().toISOString().slice(0, 10), endDate: probationEnd });
      } else {
        const email = f.get('email').trim().toLowerCase();
        const loginId = email ? '' : normalizeEmployeeId(data.employeeId);
        if (!email && !loginId) { toast('Enter an email, or an Employee ID so the person can sign in with it.', 'err'); return false; }
        if (loginId && users.some(x => normalizeEmployeeId(x.employeeId) === loginId)) {
          toast('This Employee ID is already used by another staff member.', 'err'); return false;
        }
        const loginEmail = loginEmailFor(email || loginId);
        const uid = await createLoginForStaff(loginEmail, f.get('password'));
        await setDoc(doc(db, 'users', uid), { ...data, email, loginEmail, loginId, createdAt: serverTimestamp() });
        if (wantProbation) await startProbation(uid, data, { startDate: data.startDate || new Date().toISOString().slice(0, 10), endDate: probationEnd });
        notifyTelegram('newStaff', 'newStaff', { name: data.name, position: data.position, department: data.department, branch: data.branch, startDate: data.startDate, probationEnd: wantProbation ? probationEnd : '' }, '#/staff');
        if (loginId) { toast(`Saved. ${data.name} signs in with Employee ID "${data.employeeId}" and the temporary password.`); return done(); }
      }
      toast('Staff saved.'); done();
    }
  });
  linkPositionToDept(m.form, 'position', 'department');
  const es = m.form.querySelector('[name=employmentStatus]');
  if (es) {
    const sync = () => {
      const on = es.value === 'probation', pe = m.form.querySelector('[name=probationEnd]');
      m.form.querySelector('#pe-wrap').hidden = !on;
      if (on && !pe.value) pe.value = addMonths(m.form.querySelector('[name=startDate]').value || new Date().toISOString().slice(0, 10), school().probationMonths);
    };
    es.onchange = sync;
    m.form.querySelector('[name=startDate]').addEventListener('change', () => { const pe = m.form.querySelector('[name=probationEnd]'); if (es.value === 'probation') { pe.value = ''; sync(); } });
  }
}

// Record a resignation: dates, reason, optional login switch-off. Open probation records are closed.
function resignDialog(u, done) {
  const today = new Date().toISOString().slice(0, 10);
  const m = openModal('Staff resignation', `
    <p><b>${esc(u.name)}</b> <span class="muted">${esc([u.position, u.department].filter(Boolean).join(' · '))}</span></p>
    <div class="row">
      <label>Resignation date <small class="muted">(letter received)</small><input type="date" name="resignDate" value="${today}" required></label>
      <label>Last working day<input type="date" name="lastWorkingDay" required></label>
    </div>
    <label>Reason<select name="resignReason" required><option value="">—</option>${RESIGN_REASONS.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}</select></label>
    <label>Note <small class="muted">(optional – notice period, handover, exit interview…)</small><textarea name="resignNote" rows="3"></textarea></label>
    <label class="check"><input type="checkbox" name="deactivate"> Switch off this person's login now</label>
    <p class="muted small">Resigned staff are hidden from the current staff list and are not given new evaluation forms. Their records and documents are kept.</p>`, {
    submitLabel: 'Save resignation',
    onSubmit: async f => {
      const data = { resignDate: f.get('resignDate'), lastWorkingDay: f.get('lastWorkingDay'), resignReason: f.get('resignReason'), resignNote: f.get('resignNote').trim() };
      if (data.lastWorkingDay < data.resignDate) { toast('The last working day cannot be before the resignation date.', 'err'); return false; }
      try {
        await updateDoc(doc(db, 'users', u.id), { ...data, employmentStatus: 'resigned', statusBeforeResign: u.employmentStatus || 'fulltime',
          ...(f.get('deactivate') === 'on' ? { active: false } : {}), updatedAt: serverTimestamp() });
        await closeProbationsFor(u.id).catch(e => console.warn(e));
        notifyTelegram('resigned', 'resigned', { name: u.name, position: u.position || '', department: u.department || '', lastWorkingDay: data.lastWorkingDay, reason: data.resignReason }, '#/staff');
      } catch (e) { toast(errMsg(e), 'err'); return false; }
      toast(`${u.name} is recorded as resigned.`); done();
    }
  });
  const lw = m.form.querySelector('[name=lastWorkingDay]'), dz = m.form.querySelector('[name=deactivate]');
  const sync = () => { dz.checked = !!lw.value && lw.value <= today; };
  lw.onchange = sync;
}

// Suspend a staff member: dates, reason, note; optionally block their login for the suspension.
function suspendDialog(u, done) {
  openModal('Suspend staff member', `
    <p><b>${esc(u.name)}</b> <span class="muted">${esc([u.position, u.department].filter(Boolean).join(' · '))}</span></p>
    <div class="row"><label>From<input type="date" name="from" value="${todayIso()}" required></label>
      <label>Until <small class="muted">(empty = until further notice)</small><input type="date" name="until"></label></div>
    <label>Reason<select name="reason" required><option value="">—</option>${SUSPEND_REASONS.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}</select></label>
    <label>Details <small class="muted">(only HR can see this)</small><textarea name="note" rows="3"></textarea></label>
    <label class="check"><input type="checkbox" name="block" checked> Block this person's login during the suspension</label>
    <p class="muted small">The suspension is not lifted automatically – HR gets a reminder when the end date has passed.</p>`, {
    submitLabel: 'Suspend',
    onSubmit: async f => {
      const sp = { from: f.get('from'), until: f.get('until') || '', blockLogin: f.get('block') === 'on' };
      if (sp.until && sp.until < sp.from) { toast('The end date cannot be before the start date.', 'err'); return false; }
      try {
        // reason and details go to the HR-only suspensions record; the staff profile (seen by heads) only gets the dates
        const rec = await addDoc(collection(db, 'suspensions'), { uid: u.id, staffName: u.name, department: u.department || '', branch: u.branch || '', ...sp,
          reason: f.get('reason'), note: f.get('note').trim(), status: 'active', by: state.profile.id, byName: state.profile.name, createdAt: serverTimestamp() });
        await updateDoc(doc(db, 'users', u.id), { employmentStatus: 'suspended', statusBeforeSuspend: u.employmentStatus || 'fulltime',
          activeBeforeSuspend: u.active !== false, suspension: { ...sp, recordId: rec.id }, ...(sp.blockLogin ? { active: false } : {}), updatedAt: serverTimestamp() });
      } catch (e) { toast(errMsg(e), 'err'); return false; }
      toast(`${u.name} is suspended.`); done();
    }
  });
}
async function liftDialog(u, done) {
  const sp = { ...(u.suspension || {}) };
  if (sp.recordId) { try { Object.assign(sp, (await getDoc(doc(db, 'suspensions', sp.recordId))).data() || {}); } catch { /* ignore */ } }
  openModal('Lift suspension', `
    <p><b>${esc(u.name)}</b> – <span>suspended from</span> ${fmtDate(sp.from)}${sp.until ? ` <span>until</span> ${fmtDate(sp.until)}` : ''} (${esc(sp.reason || '')})</p>
    <label>Outcome / note <small class="muted">(optional, kept in the history)</small><textarea name="outcome" rows="3"></textarea></label>
    <label class="check"><input type="checkbox" name="restore" ${u.activeBeforeSuspend === false ? '' : 'checked'}> Allow this person to sign in again</label>`, {
    submitLabel: 'Lift suspension',
    onSubmit: async f => {
      const lift = { status: 'lifted', liftedAt: new Date().toISOString(), liftedBy: state.profile.name, outcome: f.get('outcome').trim() };
      try {
        if (sp.recordId) await updateDoc(doc(db, 'suspensions', sp.recordId), lift);
        else await addDoc(collection(db, 'suspensions'), { uid: u.id, staffName: u.name, department: u.department || '', branch: u.branch || '', from: sp.from || '', until: sp.until || '',
          reason: sp.reason || '', note: sp.note || '', by: state.profile.id, byName: state.profile.name, createdAt: serverTimestamp(), ...lift });
        await updateDoc(doc(db, 'users', u.id), { employmentStatus: u.statusBeforeSuspend || 'fulltime', suspension: null,
          ...(f.get('restore') === 'on' ? { active: true } : {}), updatedAt: serverTimestamp() });
      } catch (e) { toast(errMsg(e), 'err'); return false; }
      toast(`Suspension of ${u.name} lifted.`); done();
    }
  });
}
