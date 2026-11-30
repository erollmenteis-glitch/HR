// Excel template download, bulk import and export of staff (HR admin only).
import { db, createLoginForStaff, doc, setDoc, updateDoc, serverTimestamp } from '../firebase.js';
import { STAFF_TYPES, state, can, isAdmin, roleName, roleCan, rolesMap } from '../state.js';
import { $, esc, toast, openModal, errMsg } from '../ui.js';
import { POSITIONS, NATIONALITIES } from '../defaults.js';
import { ensureDepartments } from './departments.js';

let xlsxPromise;
function loadXLSX() {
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
  { key: 'email', head: 'Email *', width: 30 },
  { key: 'password', head: 'Temporary password', width: 20 },
  { key: 'employeeId', head: 'Employee ID', width: 14 },
  { key: 'nationality', head: 'Nationality', width: 16 },
  { key: 'position', head: 'Position', width: 28 },
  { key: 'department', head: 'Department', width: 20 },
  { key: 'staffType', head: 'Staff type', width: 16 },
  { key: 'role', head: 'System role', width: 14 },
  { key: 'evaluatorEmail', head: 'Evaluator email', width: 30 },
  { key: 'startDate', head: 'Start date (YYYY-MM-DD)', width: 22 },
  { key: 'phone', head: 'Phone', width: 16 },
  { key: 'active', head: 'Active (Yes/No)', width: 14 }
];

const norm = s => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const HEAD_MAP = Object.fromEntries(COLS.flatMap(c => [[norm(c.head), c.key], [norm(c.key), c.key]]));
HEAD_MAP[norm('Full name')] = 'name'; HEAD_MAP[norm('Name')] = 'name'; HEAD_MAP[norm('Password')] = 'password';
HEAD_MAP[norm('Start date')] = 'startDate'; HEAD_MAP[norm('Active')] = 'active'; HEAD_MAP[norm('Role')] = 'role';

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

function autoWidth(ws, widths) { ws['!cols'] = widths.map(w => ({ wch: w })); }

export async function downloadTemplate(depts = []) {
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
    ['Email', 'Yes', 'Used to sign in. Must be unique. If the email already exists in the system, that staff member is UPDATED.'],
    ['Temporary password', 'No', 'At least 6 characters. Leave blank to auto-generate (a login list is offered after import). Ignored for existing staff.'],
    ['Employee ID', 'No', ''],
    ['Nationality', 'No', 'e.g. Thai, British, American, Filipino – see the "Lists" sheet (other values allowed)'],
    ['Position', 'No', 'e.g. English Teacher, Principal, Accountant – see the "Lists" sheet (other values allowed)'],
    ['Department', 'No', 'See the "Lists" sheet. A department that is not in the list yet is added to the list automatically.'],
    ['Staff type', 'No', 'Teacher | Support staff | Management   (default: Teacher) – decides which KPI template is used'],
    ['System role', 'No', 'Staff | Evaluator | HR Admin   (default: Staff)'],
    ['Evaluator email', 'No', 'Email of the principal / head who evaluates this person. Can be someone in this same file. Blank = keep current evaluator.'],
    ['Start date', 'No', 'YYYY-MM-DD (e.g. 2024-05-16), DD/MM/YYYY, or an Excel date. Thai years (e.g. 2567) are converted.'],
    ['Phone', 'No', ''],
    ['Active', 'No', 'Yes | No   (default: Yes)'],
    [''],
    ['Delete the two example rows before importing.']
  ];
  const hs = XLSX.utils.aoa_to_sheet(help);
  autoWidth(hs, [22, 10, 100]);
  XLSX.utils.book_append_sheet(wb, hs, 'Instructions');

  const types = Object.values(STAFF_TYPES), roles = Object.values(rolesMap());
  const deps = depts.map(d => d.name);
  const n = Math.max(POSITIONS.length, NATIONALITIES.length, deps.length);
  const lists = [['Department', 'Position', 'Nationality', 'Staff type', 'System role']];
  for (let i = 0; i < n; i++) lists.push([deps[i] || '', POSITIONS[i] || '', NATIONALITIES[i] || '', types[i] || '', roles[i] || '']);
  const ls = XLSX.utils.aoa_to_sheet(lists);
  autoWidth(ls, [24, 36, 18, 16, 14]);
  XLSX.utils.book_append_sheet(wb, ls, 'Lists');
  XLSX.writeFile(wb, 'staff-import-template.xlsx');
}

export async function exportStaff(users) {
  const XLSX = await loadXLSX();
  const byId = Object.fromEntries(users.map(u => [u.id, u]));
  const rows = [COLS.map(c => c.head), ...users.map(u => [
    u.name, u.email, '', u.employeeId, u.nationality || '', u.position, u.department, STAFF_TYPES[u.staffType] || '', roleName(u.role) || '',
    byId[u.evaluatorUid]?.email || '', u.startDate || '', u.phone || '', u.active ? 'Yes' : 'No'
  ])];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  autoWidth(ws, COLS.map(c => c.width));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Staff');
  XLSX.writeFile(wb, `staff-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// Reads the workbook and validates each row against existing users.
async function parseFile(file, users, depts) {
  const XLSX = await loadXLSX();
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  const sheet = wb.Sheets['Staff'] || wb.Sheets[wb.SheetNames[0]];
  const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true, blankrows: false });
  const headerIdx = raw.findIndex(r => r.some(c => HEAD_MAP[norm(c)] === 'email'));
  if (headerIdx < 0) throw new Error('Could not find the header row (it needs an "Email" column). Please use the template.');
  const keys = raw[headerIdx].map(h => HEAD_MAP[norm(h)]);
  if (!keys.includes('name')) throw new Error('The file needs a "Full name" column.');

  const existing = Object.fromEntries(users.map(u => [u.email?.toLowerCase(), u]));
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
      department: String(o.department ?? '').trim(),
      phone: String(o.phone ?? '').trim(),
      evaluatorEmail: String(o.evaluatorEmail ?? '').trim().toLowerCase(),
      errors: [], warnings: []
    };
    row.staffType = matchOption(o.staffType, STAFF_TYPES, 'teacher');
    row.role = matchOption(o.role, rolesMap(), 'staff');
    const act = norm(o.active);
    row.active = !['no', 'n', 'false', '0', 'inactive'].includes(act);
    row.startDate = toISODate(o.startDate);

    if (!row.name) row.errors.push('Full name is missing');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) row.errors.push('Invalid email');
    else if (seen.has(row.email)) row.errors.push('Email appears twice in the file');
    seen.add(row.email);
    if (row.staffType === undefined) row.errors.push(`Unknown staff type "${o.staffType}"`);
    if (row.role === undefined) row.errors.push(`Unknown system role "${o.role}"`);
    const wanted = row.role, current = existing[row.email]?.role;
    if (row.role !== undefined && !can('manageRoles')) {
      // Without "manage roles" permission the role column is ignored (existing keep theirs, new ones become Staff).
      row.role = current || 'staff';
      if (String(o.role ?? '').trim() && wanted !== row.role) row.warnings.push('Role not changed (you cannot assign roles)');
    } else if (row.role === 'admin' && current !== 'admin' && !isAdmin()) row.errors.push('Only an HR Admin can give the HR Admin role');
    if (current === 'admin' && !isAdmin()) row.errors.push('Only an HR Admin can change an HR Admin');
    if (row.startDate === null) row.errors.push(`Start date "${o.startDate}" not understood`);
    if (row.department) {
      const key = row.department.toLowerCase();
      const known = depts.find(d => d.name.toLowerCase() === key);
      if (known) row.department = known.name; // use the list's spelling
      else if (newDepts[key]) row.department = newDepts[key]; // same new department as an earlier row
      else { newDepts[key] = row.department; row.warnings.push(`New department "${row.department}" will be added to the list`); }
    }
    row.existing = existing[row.email] || null;
    if (row.existing) {
      row.action = 'update';
      if (row.existing.id === state.profile.id && (row.role !== row.existing.role || !row.active))
        row.errors.push('You cannot change your own role or deactivate yourself');
    } else {
      row.action = 'create';
      if (row.password && row.password.length < 6) row.errors.push('Password must be at least 6 characters');
      if (!row.password) { row.password = randomPassword(); row.generated = true; row.warnings.push('Password will be generated'); }
    }
    rows.push(row);
  });

  const emails = new Set([...users.map(u => u.email?.toLowerCase()), ...rows.map(r => r.email)]);
  for (const r of rows) {
    if (r.evaluatorEmail && !emails.has(r.evaluatorEmail)) r.errors.push(`Evaluator ${r.evaluatorEmail} not found`);
    if (r.evaluatorEmail && r.evaluatorEmail === r.email) r.errors.push('A person cannot evaluate themselves');
    if (r.evaluatorEmail) {
      const ev = rows.find(x => x.email === r.evaluatorEmail) || existing[r.evaluatorEmail];
      if (ev && !roleCan(ev.role, 'reviewAssigned')) r.warnings.push('Evaluator\'s role does not allow being an evaluator');
    }
  }
  return rows;
}

export function importDialog(users, depts, done) {
  const m = openModal('Import staff from Excel', `
    <p class="muted small">Use the template so the columns match. Existing staff (same email) are updated; new staff get a login.</p>
    <div class="btn-row"><button type="button" class="btn btn-sm" id="tpl-dl">⬇ Download template</button></div>
    <label>Excel file (.xlsx, .xls or .csv)<input type="file" name="file" accept=".xlsx,.xls,.csv" required></label>
    <div id="preview"></div>
    <div class="progress" hidden><div></div></div>`, {
    wide: true, submitLabel: 'Import',
    onSubmit: async (f, form) => {
      if (!rows) { toast('Choose a file first.', 'err'); return false; }
      const ok = rows.filter(r => !r.errors.length);
      if (!ok.length) { toast('No valid rows to import.', 'err'); return false; }
      await runImport(ok, users, depts, form);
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
      rows = await parseFile(file, users, depts);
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
        <td>${r.line}</td><td>${esc(r.name)}</td><td>${esc(r.email)}</td><td>${esc(r.nationality || '-')}</td>
        <td>${esc(r.position)}<div class="muted small">${esc(r.department)}</div></td>
        <td>${esc(STAFF_TYPES[r.staffType] || '?')}</td><td>${esc(r.role ? roleName(r.role) : '?')}</td>
        <td class="small">${esc(r.evaluatorEmail || '-')}</td>
        <td class="small">${r.errors.length ? `<span class="err-text">${r.errors.map(esc).join('<br>')}</span>`
          : `<span class="badge ${r.action === 'create' ? 'b-green' : 'b-blue'}">${r.action === 'create' ? 'New' : 'Update'}</span>
             ${r.warnings.length ? `<div class="muted">${r.warnings.map(esc).join('<br>')}</div>` : ''}`}</td>
      </tr>`).join('')}</tbody>
    </table></div>`;
}

async function runImport(rows, users, depts, form) {
  const bar = $('.progress', form); bar.hidden = false;
  const submit = $('[type=submit]', form); submit.disabled = true;
  $$disable(form);
  const uidByEmail = Object.fromEntries(users.map(u => [u.email?.toLowerCase(), u.id]));
  const results = [];
  const total = rows.length * 2;
  let step = 0;
  const tick = () => bar.firstElementChild.style.width = `${(++step / total) * 100}%`;
  try { await ensureDepartments(rows.map(r => r.department), depts); }
  catch (e) { toast('Could not add new departments to the list: ' + errMsg(e), 'err'); }

  // Pass 1: create logins / profiles and update existing staff.
  for (const r of rows) {
    const data = {
      name: r.name, employeeId: r.employeeId, position: r.position, nationality: r.nationality, department: r.department,
      staffType: r.staffType, role: r.role, startDate: r.startDate, phone: r.phone, active: r.active,
      updatedAt: serverTimestamp()
    };
    try {
      if (r.existing) {
        await updateDoc(doc(db, 'users', r.existing.id), data);
        results.push({ r, ok: true, msg: 'Updated' });
      } else {
        const uid = await createLoginForStaff(r.email, r.password);
        await setDoc(doc(db, 'users', uid), { ...data, email: r.email, evaluatorUid: '', createdAt: serverTimestamp() });
        uidByEmail[r.email] = uid;
        results.push({ r, ok: true, msg: 'Created', password: r.password });
      }
    } catch (e) {
      results.push({ r, ok: false, msg: errMsg(e) });
    }
    tick();
  }
  // Pass 2: link evaluators (they may have been created in pass 1).
  for (const res of results) {
    const r = res.r;
    if (res.ok && r.evaluatorEmail) { // blank evaluator email keeps the current evaluator
      const evaluatorUid = uidByEmail[r.evaluatorEmail] || '';
      try { await updateDoc(doc(db, 'users', uidByEmail[r.email]), { evaluatorUid }); }
      catch (e) { res.msg += ' (evaluator not linked: ' + errMsg(e) + ')'; }
    }
    tick();
  }

  const okN = results.filter(x => x.ok).length, failN = results.length - okN;
  const creds = results.filter(x => x.password);
  $('#preview', form).innerHTML = `
    <p class="note">Import finished: <b>${okN}</b> saved${failN ? `, <b class="err-text">${failN} failed</b>` : ''}.</p>
    ${creds.length ? `<div class="btn-row"><button type="button" class="btn btn-primary btn-sm" id="creds">⬇ Download login list (${creds.length})</button>
      <span class="muted small">Give each new staff member their email and temporary password. They can change it in My Profile.</span></div>` : ''}
    <div class="table-wrap preview-table"><table class="table table-compact"><thead><tr><th>Row</th><th>Name</th><th>Email</th><th>Result</th></tr></thead>
      <tbody>${results.map(x => `<tr class="${x.ok ? '' : 'row-err'}"><td>${x.r.line}</td><td>${esc(x.r.name)}</td><td>${esc(x.r.email)}</td>
        <td class="${x.ok ? '' : 'err-text'}">${esc(x.msg)}</td></tr>`).join('')}</tbody></table></div>`;
  $('#creds', form)?.addEventListener('click', async () => {
    const XLSX = await loadXLSX();
    const ws = XLSX.utils.aoa_to_sheet([['Name', 'Email (login)', 'Temporary password', 'Website'],
      ...creds.map(x => [x.r.name, x.r.email, x.password, location.origin])]);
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
