// Excel template download, bulk import and export of staff (HR admin only).
import { db, createLoginForStaff, loginEmailFor, normalizeEmployeeId, doc, setDoc, updateDoc, serverTimestamp } from '../firebase.js';
// A person is identified by email, or by Employee ID when they have no email.
const refKey = v => { v = String(v ?? '').trim(); return !v ? '' : v.includes('@') ? v.toLowerCase() : 'id:' + normalizeEmployeeId(v); };
import { STAFF_TYPES, state, can, isAdmin, roleName, roleCan, rolesMap, school } from '../state.js';
import { $, esc, toast, openModal, errMsg } from '../ui.js';
import { POSITIONS, NATIONALITIES } from '../defaults.js';
import { ensureDepartments } from './departments.js';
import { ensureBranches } from './branches.js';
import { startProbation, addMonths } from './probation.js';
import { notifyTelegram } from '../telegram.js';
import { allBranches, myBranch } from '../scope.js';

let xlsxPromise;
export function loadXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return xlsxPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vendor/xlsx-0.18.5.full.min.js';
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => { xlsxPromise = null; reject(new Error('Could not load the Excel library.')); };
    document.head.appendChild(s);
  });
}

// Column headers of the template (order matters for the template, not for import).
const COLS = [
  { key: 'name', head: 'Full name *', width: 26 },
  { key: 'email', head: 'Email', width: 30 },
  { key: 'password', head: 'Temporary password', width: 20 },
  { key: 'employeeId', head: 'Employee ID', width: 14 },
  { key: 'nationality', head: 'Nationality', width: 16 },
  { key: 'position', head: 'Position', width: 28 },
  { key: 'department', head: 'Department', width: 20 },
  { key: 'branch', head: 'Branch', width: 18 },
  { key: 'staffType', head: 'Staff type', width: 16 },
  { key: 'role', head: 'System role', width: 14 },
  { key: 'evaluatorEmail', head: 'Evaluator email or Employee ID', width: 30 },
  { key: 'startDate', head: 'Start date (YYYY-MM-DD)', width: 22 },
  { key: 'phone', head: 'Phone', width: 16 },
  { key: 'active', head: 'Active (Yes/No)', width: 14 },
  { key: 'employmentStatus', head: 'Employment status', width: 16 },
  { key: 'probationEnd', head: 'Probation end (YYYY-MM-DD)', width: 22 },
  { key: 'khmerName', head: 'Name in Khmer', width: 24 }
];

const norm = s => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const HEAD_MAP = Object.fromEntries(COLS.flatMap(c => [[norm(c.head), c.key], [norm(c.key), c.key]]));
HEAD_MAP[norm('Evaluator email')] = 'evaluatorEmail'; HEAD_MAP[norm('Full name')] = 'name'; HEAD_MAP[norm('Name')] = 'name'; HEAD_MAP[norm('Password')] = 'password';
HEAD_MAP[norm('Khmer name')] = 'khmerName'; HEAD_MAP[norm('Start date')] = 'startDate'; HEAD_MAP[norm('Active')] = 'active'; HEAD_MAP[norm('Role')] = 'role';

const matchOption = (val, map, fallback) => {
  const v = norm(val);
  if (!v) return fallback;
  for (const [k, label] of Object.entries(map)) if (norm(k) === v || norm(label) === v) return k;
  if (map === STAFF_TYPES && v.startsWith('support')) return 'support';
  if (v === 'admin' || v === 'hr' || v === 'hradmin') return map.admin ? 'admin' : undefined;
  return undefined;
};

function toISODate(v) {
  if (v == null || v === '') return '';
  if (v instanceof Date && !isNaN(v)) {
    const d = new Date(v.getTime() - v.getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); // DD/MM/YYYY
  if (m) {
    let y = +m[3]; if (y > 2400) y -= 543; // Thai Buddhist year
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

const randomPassword = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const a = crypto.getRandomValues(new Uint32Array(10));
  return [...a].map(x => chars[x % chars.length]).join('');
};

export function autoWidth(ws, widths) { ws['!cols'] = widths.map(w => ({ wch: w })); }

export async function downloadTemplate(depts = [], branches = []) {
  const XLSX = await loadXLSX();
  const wb = XLSX.utils.book_new();
  const rows = [
    COLS.map(c => c.head),
    ['Somsri Jaidee', 'somsri@school.ac.th', 'Welcome123', 'T001', 'Thai', 'Mathematics Teacher', 'Mathematics', 'Teacher', 'Staff', 'principal@school.ac.th', '2024-05-16', '081-234-5678', 'Yes'],
    ['John Smith', 'principal@school.ac.th', 'Welcome123', 'M001', 'British', 'Principal', 'Administration', 'Management', 'Evaluator', '', '2018-04-01', '', 'Yes']
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  autoWidth(ws, COLS.map(c => c.width));
  XLSX.utils.book_append_sheet(wb, ws, 'Staff');

  const help = [
    ['How to fill in the Staff sheet'],
    [''],
    ['Column', 'Required', 'Allowed values / notes'],
    ['Full name', 'Yes', ''],
    ['Email', 'No', 'Used to sign in. Leave empty for staff without email: they sign in with their Employee ID (then Employee ID is required). If the email or Employee ID already exists in the system, that staff member is UPDATED.'],
    ['Temporary password', 'No', 'At least 6 characters. Leave blank to auto-generate (a login list is offered after import). Ignored for existing staff.'],
    ['Employee ID', 'If no email', 'Required when the person has no email – they then sign in with this Employee ID. Must be unique.'],
    ['Nationality', 'No', 'e.g. Thai, British, American, Filipino – see the "Lists" sheet (other values allowed)'],
    ['Position', 'No', 'From the job descriptions – see the "Lists" sheet. Other positions are imported with a warning; add their job description later.'],
    ['Branch', 'No', 'Campus / branch (see the "Lists" sheet). A branch not in the list yet is added automatically.'],
    ['Department', 'No', 'From the Departments list – see the "Lists" sheet. Empty = the department of the position\'s job description. A department that is not in the list yet is added automatically.'],
    ['Staff type', 'No', 'Teacher | Support staff | Management   (default: Teacher) – decides which KPI template is used'],
    ['System role', 'No', 'Staff | Evaluator | HR Admin   (default: Staff)'],
    ['Evaluator email or Employee ID', 'No', 'Email (or Employee ID) of the principal / head who evaluates this person. Can be someone in this same file. Blank = keep current evaluator.'],
    ['Start date', 'No', 'YYYY-MM-DD (e.g. 2024-05-16), DD/MM/YYYY, or an Excel date. Thai years (e.g. 2567) are converted.'],
    ['Phone', 'No', ''],
    ['Active', 'No', 'Yes | No   (default: Yes)'],
    ['Employment status', 'No', 'Full-time | Probation   (default: Full-time). For Probation a probation record is started.'],
    ['Probation end', 'No', 'End of probation (YYYY-MM-DD). Default: start date + the probation length in School Settings.'],
    [''],
    ['Delete the two example rows before importing.']
  ];
  const hs = XLSX.utils.aoa_to_sheet(help);
  autoWidth(hs, [22, 10, 100]);
  XLSX.utils.book_append_sheet(wb, hs, 'Instructions');

  const types = Object.values(STAFF_TYPES), roles = Object.values(rolesMap());
  const deps = depts.map(d => d.name), brs = branches.map(b => b.name);
  // positions come from the job descriptions (the default list only when there are none yet)
  const jdTitles = (await import('./orgchart.js').then(o => o.loadJDs()).catch(() => [])).map(j => j.title).filter(Boolean).sort();
  const poss = jdTitles.length ? jdTitles : POSITIONS;
  const n = Math.max(poss.length, NATIONALITIES.length, deps.length, brs.length);
  const lists = [['Department', 'Branch', 'Position', 'Nationality', 'Staff type', 'System role']];
  for (let i = 0; i < n; i++) lists.push([deps[i] || '', brs[i] || '', poss[i] || '', NATIONALITIES[i] || '', types[i] || '', roles[i] || '']);
  const ls = XLSX.utils.aoa_to_sheet(lists);
  autoWidth(ls, [24, 22, 36, 18, 16, 14]);
  XLSX.utils.book_append_sheet(wb, ls, 'Lists');
  XLSX.writeFile(wb, 'staff-import-template.xlsx');
}

export async function exportStaff(users) {
  const XLSX = await loadXLSX();
  const byId = Object.fromEntries(users.map(u => [u.id, u]));
  const rows = [COLS.map(c => c.head), ...users.map(u => [
    u.name, u.email, '', u.employeeId, u.nationality || '', u.position, u.department, u.branch || '', STAFF_TYPES[u.staffType] || '', roleName(u.role) || '',
    byId[u.evaluatorUid]?.email || byId[u.evaluatorUid]?.employeeId || '', u.startDate || '', u.phone || '', u.active ? 'Yes' : 'No', u.employmentStatus === 'probation' ? 'Probation' : u.employmentStatus === 'resigned' ? 'Resigned' : u.employmentStatus === 'probation_failed' ? 'Not passed' : 'Full-time', u.probationEnd || '', u.khmerName || u.khmerNameP || ''
  ])];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  autoWidth(ws, COLS.map(c => c.width));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Staff');
  XLSX.writeFile(wb, `staff-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// Reads the workbook and validates each row against existing users.
async function parseFile(file, users, depts, branches = []) {
  const XLSX = await loadXLSX();
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  const sheet = wb.Sheets['Staff'] || wb.Sheets[wb.SheetNames[0]];
  const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true, blankrows: false });
  const headerIdx = raw.findIndex(r => r.some(c => HEAD_MAP[norm(c)] === 'email'));
  if (headerIdx < 0) throw new Error('Could not find the header row (it needs an "Email" column). Please use the template.');
  const keys = raw[headerIdx].map(h => HEAD_MAP[norm(h)]);
  if (!keys.includes('name')) throw new Error('The file needs a "Full name" column.');
  const jds = await import('./orgchart.js').then(o => o.loadJDs()).catch(() => []);

  const existing = {};
  users.forEach(u => { if (u.email) existing[u.email.toLowerCase()] = u; if (u.employeeId) existing['id:' + normalizeEmployeeId(u.employeeId)] = u; });
  const seen = new Set();
  const newDepts = {};
  const rows = [];
  raw.slice(headerIdx + 1).forEach((r, i) => {
    const o = {};
    keys.forEach((k, j) => { if (k) o[k] = r[j]; });
    if (Object.values(o).every(v => String(v ?? '').trim() === '')) return;
    const row = {
      line: headerIdx + i + 2,
      name: String(o.name ?? '').trim(),
      email: String(o.email ?? '').trim().toLowerCase(),
      password: String(o.password ?? '').trim(),
      employeeId: String(o.employeeId ?? '').trim(),
      position: String(o.position ?? '').trim(),
      nationality: String(o.nationality ?? '').trim(),
      khmerName: String(o.khmerName ?? '').trim(),
      department: String(o.department ?? '').trim(),
      branch: String(o.branch ?? '').trim(),
      phone: String(o.phone ?? '').trim(),
      evaluatorEmail: refKey(o.evaluatorEmail), evaluatorRef: String(o.evaluatorEmail ?? '').trim(),
      errors: [], warnings: []
    };
    row.staffType = matchOption(o.staffType, STAFF_TYPES, 'teacher');
    row.role = matchOption(o.role, rolesMap(), 'staff');
    const act = norm(o.active);
    row.active = !['no', 'n', 'false', '0', 'inactive'].includes(act);
    row.startDate = toISODate(o.startDate);
    row.probation = /^prob/i.test(String(o.employmentStatus ?? '').trim());
    row.probationEnd = toISODate(o.probationEnd);

    if (!row.name) row.errors.push('Full name is missing');
    const idKey = row.employeeId ? 'id:' + normalizeEmployeeId(row.employeeId) : '';
    row.key = row.email || idKey;
    row.existing = (row.email && existing[row.email]) || (idKey && existing[idKey]) || null;
    if (!row.email && !row.employeeId) row.errors.push('Email or Employee ID is required');
    else if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) row.errors.push('Invalid email');
    else if (seen.has(row.key) || (idKey && seen.has(idKey))) row.errors.push('Appears twice in the file (same email or Employee ID)');
    if (row.key) seen.add(row.key);
    if (idKey) seen.add(idKey);
    if (!row.existing && !row.email && idKey) row.loginId = normalizeEmployeeId(row.employeeId);
    if (row.staffType === undefined) row.errors.push(`Unknown staff type "${o.staffType}"`);
    if (row.role === undefined) row.errors.push(`Unknown system role "${o.role}"`);
    const wanted = row.role, current = row.existing?.role;
    if (row.role !== undefined && !can('manageRoles')) {
      // Without "manage roles" permission the role column is ignored (existing keep theirs, new ones become Staff).
      row.role = current || 'staff';
      if (String(o.role ?? '').trim() && wanted !== row.role) row.warnings.push('Role not changed (you cannot assign roles)');
    } else if (row.role === 'admin' && current !== 'admin' && !isAdmin()) row.errors.push('Only an HR Admin can give the HR Admin role');
    if (current === 'admin' && !isAdmin()) row.errors.push('Only an HR Admin can change an HR Admin');
    if (row.startDate === null) row.errors.push(`Start date "${o.startDate}" not understood`);
    if (row.probationEnd === null) row.errors.push(`Probation end "${o.probationEnd}" not understood`);
    if (!allBranches()) { // only their own branch
      if (row.branch && row.branch.toLowerCase() !== myBranch().toLowerCase()) row.warnings.push(`Branch set to ${myBranch() || '(none)'} – you can only add staff to your own branch`);
      row.branch = myBranch();
    }
    if (row.branch) { const kb = branches.find(b => b.name.toLowerCase() === row.branch.toLowerCase()); if (kb) row.branch = kb.name; }
    if (row.position && jds.length) { // position from the job descriptions
      const jd = jds.find(j => (j.title || '').toLowerCase() === row.position.toLowerCase());
      if (jd) { row.position = jd.title; if (!row.department && jd.department) row.department = jd.department; }
      else row.warnings.push(`Position "${row.position}" has no job description`);
    }
    if (row.department) {
      const key = row.department.toLowerCase();
      const known = depts.find(d => d.name.toLowerCase() === key);
      if (known) row.department = known.name; // use the list's spelling
      else if (newDepts[key]) row.department = newDepts[key]; // same new department as an earlier row
      else { newDepts[key] = row.department; row.warnings.push(`New department "${row.department}" will be added to the list`); }
    }
    if (row.existing) {
      row.action = 'update';
      if (row.existing.id === state.profile.id && (row.role !== row.existing.role || !row.active))
        row.errors.push('You cannot change your own role or deactivate yourself');
    } else {
      row.action = 'create';
      if (row.password && row.password.length < 6) row.errors.push('Password must be at least 6 characters');
      if (!row.password) { row.password = randomPassword(); row.generated = true; row.warnings.push('Password will be generated'); }
      if (row.loginId) row.warnings.push('No email – signs in with Employee ID');
    }
    rows.push(row);
  });

  const inFile = {};
  rows.forEach(r => { if (r.email) inFile[r.email] = r; if (r.employeeId) inFile['id:' + normalizeEmployeeId(r.employeeId)] = r; });
  for (const r of rows) {
    if (r.evaluatorEmail && !inFile[r.evaluatorEmail] && !existing[r.evaluatorEmail]) r.errors.push(`Evaluator ${r.evaluatorRef} not found`);
    const evRow = inFile[r.evaluatorEmail], evUser = existing[r.evaluatorEmail];
    if (r.evaluatorEmail && (evRow === r || (evUser && evUser === r.existing))) r.errors.push('A person cannot evaluate themselves');
    if (r.evaluatorEmail) {
      const ev = evRow || evUser;
      if (ev && !roleCan(ev.role, 'reviewAssigned')) r.warnings.push('Evaluator\'s role does not allow being an evaluator');
    }
  }
  return rows;
}

export function importDialog(users, depts, done, branches = []) {
  const m = openModal('Import staff from Excel', `
    <p class="muted small">Use the template so the columns match. Existing staff (same email or Employee ID) are updated; new staff get a login. Email is optional – without it, the person signs in with their Employee ID.</p>
    <div class="btn-row"><button type="button" class="btn btn-sm" id="tpl-dl">⬇ Download template</button></div>
    <label>Excel file (.xlsx, .xls or .csv)<input type="file" name="file" accept=".xlsx,.xls,.csv" required></label>
    <div id="preview"></div>
    <div class="progress" hidden><div></div></div>`, {
    wide: true, submitLabel: 'Import',
    onSubmit: async (f, form) => {
      if (!rows) { toast('Choose a file first.', 'err'); return false; }
      const ok = rows.filter(r => !r.errors.length);
      if (!ok.length) { toast('No valid rows to import.', 'err'); return false; }
      await runImport(ok, users, depts, form, branches);
      done();
      return false;
    }
  });
  let rows = null;
  const submit = $('[type=submit]', m.form);
  submit.disabled = true;
  $('#tpl-dl', m.form).onclick = () => downloadTemplate().catch(e => toast(e.message, 'err'));
  $('[name=file]', m.form).onchange = async e => {
    const file = e.target.files[0];
    rows = null; submit.disabled = true;
    $('#preview', m.form).innerHTML = file ? '<p class="muted">Reading file…</p>' : '';
    if (!file) return;
    try {
      rows = await parseFile(file, users, depts, branches);
      renderPreview(rows, $('#preview', m.form));
      const n = rows.filter(r => !r.errors.length).length;
      submit.disabled = !n;
      submit.textContent = n ? `Import ${n} staff` : 'Import';
    } catch (err) {
      $('#preview', m.form).innerHTML = `<p class="note err-note">${esc(err.message)}</p>`;
    }
  };
}

function renderPreview(rows, el) {
  const bad = rows.filter(r => r.errors.length).length;
  const creates = rows.filter(r => !r.errors.length && r.action === 'create').length;
  const updates = rows.filter(r => !r.errors.length && r.action === 'update').length;
  el.innerHTML = `
    <div class="btn-row">
      <span class="badge b-green">${creates} new</span>
      <span class="badge b-blue">${updates} update</span>
      ${bad ? `<span class="badge b-red">${bad} with errors – will be skipped</span>` : ''}
    </div>
    <div class="table-wrap preview-table"><table class="table table-compact">
      <thead><tr><th>Row</th><th>Name</th><th>Email</th><th>Nationality</th><th>Position / Dept</th><th>Type</th><th>Role</th><th>Evaluator</th><th>Result</th></tr></thead>
      <tbody>${rows.map(r => `<tr class="${r.errors.length ? 'row-err' : ''}">
        <td>${r.line}</td><td>${esc(r.name)}</td><td>${esc(r.email || (r.employeeId ? 'ID: ' + r.employeeId : ''))}</td><td>${esc(r.nationality || '-')}</td>
        <td>${esc(r.position)}<div class="muted small">${esc(r.department)}</div></td>
        <td>${esc(STAFF_TYPES[r.staffType] || '?')}</td><td>${esc(r.role ? roleName(r.role) : '?')}</td>
        <td class="small">${esc(r.evaluatorRef || '-')}</td>
        <td class="small">${r.errors.length ? `<span class="err-text">${r.errors.map(esc).join('<br>')}</span>`
          : `<span class="badge ${r.action === 'create' ? 'b-green' : 'b-blue'}">${r.action === 'create' ? 'New' : 'Update'}</span>
             ${r.warnings.length ? `<div class="muted">${r.warnings.map(esc).join('<br>')}</div>` : ''}`}</td>
      </tr>`).join('')}</tbody>
    </table></div>`;
}

async function runImport(rows, users, depts, form, branches = []) {
  const bar = $('.progress', form); bar.hidden = false;
  const submit = $('[type=submit]', form); submit.disabled = true;
  $$disable(form);
  const uidByEmail = {}; // by email and by 'id:<employee id>'
  users.forEach(u => { if (u.email) uidByEmail[u.email.toLowerCase()] = u.id; if (u.employeeId) uidByEmail['id:' + normalizeEmployeeId(u.employeeId)] = u.id; });
  const results = [];
  const total = rows.length * 2;
  let step = 0;
  const tick = () => bar.firstElementChild.style.width = `${(++step / total) * 100}%`;
  try { await ensureBranches(rows.map(r => r.branch), branches); } catch (e) { console.warn(e); }
  try { await ensureDepartments(rows.map(r => r.department), depts); }
  catch (e) { toast('Could not add new departments to the list: ' + errMsg(e), 'err'); }

  // Pass 1: create logins / profiles and update existing staff.
  for (const r of rows) {
    const data = {
      name: r.name, employeeId: r.employeeId, position: r.position, nationality: r.nationality, department: r.department, branch: r.branch || r.existing?.branch || '',
      staffType: r.staffType, role: r.role, startDate: r.startDate, phone: r.phone, active: r.active,
      ...(r.khmerName ? { khmerName: r.khmerName } : {}),
      updatedAt: serverTimestamp()
    };
    try {
      if (r.existing) {
        await updateDoc(doc(db, 'users', r.existing.id), data);
        results.push({ r, ok: true, msg: 'Updated' });
      } else {
        const loginEmail = loginEmailFor(r.email || r.loginId);
        const uid = await createLoginForStaff(loginEmail, r.password);
        await setDoc(doc(db, 'users', uid), { ...data, email: r.email, loginEmail, loginId: r.loginId || '', evaluatorUid: '', createdAt: serverTimestamp() });
        if (r.email) uidByEmail[r.email] = uid;
        if (r.employeeId) uidByEmail['id:' + normalizeEmployeeId(r.employeeId)] = uid;
        if (r.probation) {
          const end = r.probationEnd || addMonths(r.startDate || new Date().toISOString().slice(0, 10), school().probationMonths);
          await updateDoc(doc(db, 'users', uid), { employmentStatus: 'probation', probationEnd: end });
          await startProbation(uid, { ...data, email: r.email }, { startDate: r.startDate || new Date().toISOString().slice(0, 10), endDate: end });
        }
        results.push({ r, ok: true, msg: 'Created', password: r.password });
      }
    } catch (e) {
      results.push({ r, ok: false, msg: errMsg(e) });
    }
    tick();
  }
  { const added = results.filter(x => x.ok && x.msg === 'Created').map(x => x.r.name);
    if (added.length) notifyTelegram('newStaff', 'newStaffBatch', { count: added.length, names: added.slice(0, 30) }, '#/staff'); }
  // Pass 2: link evaluators (they may have been created in pass 1).
  for (const res of results) {
    const r = res.r;
    if (res.ok && r.evaluatorEmail) { // blank evaluator email keeps the current evaluator
      const evaluatorUid = uidByEmail[r.evaluatorEmail] || '';
      const selfUid = r.existing?.id || uidByEmail[r.key];
      try { await updateDoc(doc(db, 'users', selfUid), { evaluatorUid }); }
      catch (e) { res.msg += ' (evaluator not linked: ' + errMsg(e) + ')'; }
    }
    tick();
  }

  const okN = results.filter(x => x.ok).length, failN = results.length - okN;
  const creds = results.filter(x => x.password);
  $('#preview', form).innerHTML = `
    <p class="note">Import finished: <b>${okN}</b> saved${failN ? `, <b class="err-text">${failN} failed</b>` : ''}.</p>
    ${creds.length ? `<div class="btn-row"><button type="button" class="btn btn-primary btn-sm" id="creds">⬇ Download login list (${creds.length})</button>
      <span class="muted small">Give each new staff member their sign-in (email or Employee ID) and temporary password. They can change it in My Profile.</span></div>` : ''}
    <div class="table-wrap preview-table"><table class="table table-compact"><thead><tr><th>Row</th><th>Name</th><th>Email</th><th>Result</th></tr></thead>
      <tbody>${results.map(x => `<tr class="${x.ok ? '' : 'row-err'}"><td>${x.r.line}</td><td>${esc(x.r.name)}</td><td>${esc(x.r.email || 'ID: ' + x.r.employeeId)}</td>
        <td class="${x.ok ? '' : 'err-text'}">${esc(x.msg)}</td></tr>`).join('')}</tbody></table></div>`;
  $('#creds', form)?.addEventListener('click', async () => {
    const XLSX = await loadXLSX();
    const ws = XLSX.utils.aoa_to_sheet([['Name', 'Sign in with (email or Employee ID)', 'Temporary password', 'Website'],
      ...creds.map(x => [x.r.name, x.r.email || x.r.employeeId, x.password, location.origin])]);
    autoWidth(ws, [26, 32, 20, 36]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Logins');
    XLSX.writeFile(wb, 'new-staff-logins.xlsx');
  });
  submit.hidden = true;
  $('.modal-foot [data-close]', form).textContent = 'Close';
  bar.hidden = true;
  toast(`Import finished: ${okN} saved${failN ? `, ${failN} failed` : ''}.`, failN ? 'err' : 'ok');
}

function $$disable(form) { const f = $('[name=file]', form); if (f) f.disabled = true; }
