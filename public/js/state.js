import { SCHOOL } from './firebase-config.js';

export const state = {
  user: null,      // Firebase auth user
  profile: null,   // users/{uid} document
  year: null,      // selected academic year (string, e.g. "2026")
  roles: {},       // roles/{id} documents, loaded at sign-in
  school: {},      // settings/school document (name, logo, report layout)
  branches: []     // branches/{id} documents (own address, location, footer for printed documents)
};

// School profile: settings saved in the app override firebase-config.js defaults.
export const DEFAULT_SIGNATURES = ['Employee', 'Evaluator', 'Principal / School Director'];
// school(branch): the branch's own address, phone, email, location, footer and letter signer replace the
// school-wide ones when they are filled in.
export function school(branch = '') {
  const base = schoolBase(), b = branchInfo(branch);
  if (!b) return base;
  const pick = k => (b[k] || '').trim() || base[k];
  return { ...base, branch: b.name, address: pick('address'), phone: pick('phone'), email: pick('email'), location: pick('location'), locationKm: pick('locationKm'),
    reportFooter: pick('reportFooter'), signerName: pick('signerName'), signerTitle: pick('signerTitle') };
}
export const branchInfo = name => name ? (state.branches || []).find(x => (x.name || '').toLowerCase() === String(name).toLowerCase()) || null : null;
// Branch used for printed lists and reports: the viewer's own branch, unless they see the whole school.
export const docBranch = () => (can('allBranches') ? '' : state.profile?.branch || '');
function schoolBase() {
  const s = state.school || {};
  return {
    name: s.name || SCHOOL.name, subtitle: s.subtitle || SCHOOL.subtitle, logo: s.logo || '',
    address: s.address || '', location: s.location || '', locationKm: s.locationKm || '', phone: s.phone || '', email: s.email || '', website: s.website || '',
    reportHeader: s.reportHeader || '', reportFooter: s.reportFooter || '', color: s.color || '', probationMonths: Number(s.probationMonths) || 3,
    signerName: s.signerName || '', signerTitle: s.signerTitle || '', letterPrefix: s.letterPrefix || 'EIS/HR',
    signatures: (s.signatures?.length ? s.signatures : DEFAULT_SIGNATURES).filter(Boolean)
  };
}

export const STAFF_TYPES = { teacher: 'Teacher', support: 'Support staff', management: 'Management' };
export const STATUS = {
  draft: { label: 'Self-assessment pending', cls: 'b-gray' },
  self_submitted: { label: 'Awaiting evaluator', cls: 'b-amber' },
  evaluated: { label: 'Evaluated – awaiting acknowledgement', cls: 'b-blue' },
  acknowledged: { label: 'Completed', cls: 'b-green' }
};

// ---- Roles & permissions -------------------------------------------------------------
// Every role is a set of these permissions. Everyone can always use their own profile,
// own documents, own self-assessment, and review the staff assigned to them.
// The same keys are checked by firestore.rules on the server.
export const PERMISSIONS = [
  { key: 'viewStaff', group: 'Staff', label: 'View staff list & profiles' },
  { key: 'manageStaff', group: 'Staff', label: 'Add / edit staff, Excel import & export', needs: ['viewStaff'] },
  { key: 'manageDepartments', group: 'Staff', label: 'Manage departments', needs: ['viewStaff'] },
  { key: 'manageRoles', group: 'Staff', label: 'Manage roles & change people\'s roles', needs: ['viewStaff'] },
  { key: 'reviewAssigned', group: 'Evaluation', label: 'Can be chosen as an evaluator for other staff' },
  { key: 'evaluationSetup', group: 'Evaluation', label: 'Evaluation setup (KPI templates, weights, competencies)' },
  { key: 'manageEvaluations', group: 'Evaluation', label: 'Generate / reopen / delete forms, see and review all forms', needs: ['viewStaff', 'viewReports'] },
  { key: 'manageDeptEvaluations', group: 'Evaluation', label: 'Head of department: generate forms & follow progress for own department', needs: ['viewStaff'] },
  { key: 'viewReports', group: 'Evaluation', label: 'Reports, CSV export & whole-school dashboard' },
  { key: 'viewAllDocuments', group: 'Documents', label: 'View all staff documents' },
  { key: 'manageDocuments', group: 'Documents', label: 'Upload / delete documents for anyone', needs: ['viewAllDocuments', 'viewStaff'] },
  { key: 'viewRequests', group: 'Staff', label: 'Requests: see all letter requests and issued letters', needs: ['viewStaff'] },
  { key: 'manageRequests', group: 'Staff', label: 'Requests: issue recommendation letters, employment and salary certificates', needs: ['viewStaff', 'viewRequests'] },
  { key: 'viewProbation', group: 'Staff', label: 'Probation: see all probation records', needs: ['viewStaff'] },
  { key: 'manageSalary', group: 'Staff', label: 'Promotions and salary: change positions, see and update salaries', needs: ['viewStaff', 'viewSalary'] },
  { key: 'viewSalary', group: 'Staff', label: 'Finance: see salaries, promotions and salary certificate requests (read only)', needs: ['viewStaff'] },
  { key: 'manageProbation', group: 'Staff', label: 'Probation: start probation and approve pass / extend / not pass', needs: ['viewStaff', 'viewProbation'] },
  { key: 'viewAttendance', group: 'Staff', label: 'Attendance: see check-in / check-out of all staff', needs: ['viewStaff'] },
  { key: 'manageAttendance', group: 'Staff', label: 'Attendance: ZKBio connection, work time, add forgotten scans, import', needs: ['viewStaff', 'viewAttendance'] },
  { key: 'manageAnnouncements', group: 'School', label: 'Post, edit and delete announcements' },
  { key: 'manageSettings', group: 'School', label: 'School settings: name, logo, report layout, branches' },
  { key: 'allBranches', group: 'School', label: 'All branches: see staff and records of every branch (otherwise only their own branch)' }
];

// The System Roles page shows the permissions as areas with a View and an Edit level.
// view / edit = permission key, null = not used, '*' = everyone can always do it. Edit includes View.
export const MODULES = [
  { group: 'Staff', label: 'Staff list & profiles', view: 'viewStaff', edit: 'manageStaff', hint: 'Edit: add / edit staff, Excel import & export, resign, suspend, personal information, job descriptions' },
  { group: 'Staff', label: 'Probation', view: 'viewProbation', edit: 'manageProbation', hint: 'Edit: start probation, review rules, approve pass / extend / not pass' },
  { group: 'Staff', label: 'Letter requests', view: 'viewRequests', edit: 'manageRequests', hint: 'Edit: issue or reject recommendation letters, employment and salary certificates' },
  { group: 'Staff', label: 'Salaries & promotions', view: 'viewSalary', edit: 'manageSalary', hint: 'View: the Finance page (read only). Edit: record promotions and salary changes' },
  { group: 'Staff', label: 'Attendance (check-in / check-out)', view: 'viewAttendance', edit: 'manageAttendance', hint: 'Everyone always sees their own scans in My Profile. Edit: ZKBio connection, work time, add forgotten scans, import' },
  { group: 'Staff', label: 'HR documents of all staff', view: 'viewAllDocuments', edit: 'manageDocuments', hint: 'Everyone always sees their own documents and school-wide documents' },
  { group: 'Staff', label: 'Departments', view: null, edit: 'manageDepartments' },
  { group: 'Evaluation', label: 'Evaluations, monthly KPI & reports (whole school)', view: 'viewReports', edit: 'manageEvaluations', hint: 'Edit: generate, reopen and delete forms, review all forms' },
  { group: 'Evaluation', label: 'Own department (head of department)', view: null, edit: 'manageDeptEvaluations', hint: 'Generate forms, approve monthly KPI and send reminders for the department they lead' },
  { group: 'Evaluation', label: 'Can be chosen as an evaluator', view: null, edit: 'reviewAssigned' },
  { group: 'Evaluation', label: 'Evaluation setup (KPI templates, criteria, weights)', view: null, edit: 'evaluationSetup' },
  { group: 'School', label: 'Announcements', view: '*', edit: 'manageAnnouncements' },
  { group: 'School', label: 'School settings, branches, Telegram, terms', view: null, edit: 'manageSettings' },
  { group: 'School', label: 'System roles & permissions', view: null, edit: 'manageRoles' },
  { group: 'School', label: 'All branches (whole school)', view: 'allBranches', edit: null, hint: 'Without it, the person only sees staff and records of the branch they are in. HR Admin always sees all branches.' }
];

// 'admin' always has every permission and cannot be edited. 'evaluator' and 'staff' are built in
// (editable, not deletable). Schools can add their own roles.
export const BUILTIN_ROLES = {
  admin: { name: 'HR Admin', description: 'HR team / school management. Full control of the system.', builtin: true, locked: true },
  head: { name: 'Head of Department', description: 'Generates and follows the yearly and monthly KPI forms of the department they lead.', builtin: true,
    permissions: { viewStaff: true, reviewAssigned: true, manageDeptEvaluations: true } },
  evaluator: { name: 'Evaluator', description: 'Principal or head of department. Reviews the staff assigned to them.', builtin: true,
    permissions: { viewStaff: true, reviewAssigned: true } },
  finance: { name: 'Finance', description: 'Finance office. Sees salaries, promotions and salary certificate requests (read only).', builtin: true,
    permissions: { viewStaff: true, viewSalary: true } },
  staff: { name: 'Staff', description: 'Teachers and other employees. Own profile, documents and evaluation.', builtin: true, permissions: {} }
};

export const roleDef = id => (id === 'admin' ? BUILTIN_ROLES.admin : state.roles[id] || BUILTIN_ROLES[id] || null);
export const roleName = id => roleDef(id)?.name || id || '-';
export const roleCan = (id, perm) => id === 'admin' || roleDef(id)?.permissions?.[perm] === true;
export const can = perm => !!state.profile?.active && roleCan(state.profile.role, perm);
export const isAdmin = () => state.profile?.role === 'admin';

// { id: name } of all roles, HR Admin first, then built-ins, then custom roles A–Z.
export function rolesMap() {
  const ids = Object.keys(state.roles).filter(id => !BUILTIN_ROLES[id] && !state.roles[id]?.system)
    .sort((a, b) => roleName(a).localeCompare(roleName(b)));
  return Object.fromEntries(['admin', 'head', 'evaluator', 'finance', 'staff', ...ids].map(id => [id, roleName(id)]));
}

// ---- Academic-year months ------------------------------------------------------------
// The academic year "2026" starts in cycle.startMonth (1 = January). Periods are numbered 1–12.
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function academicMonths(year, startMonth = 1) {
  return Array.from({ length: 12 }, (_, i) => {
    const m0 = (Number(startMonth) - 1 + i) % 12;
    const calYear = Number(year) + Math.floor((Number(startMonth) - 1 + i) / 12);
    return { period: i + 1, key: String(i + 1).padStart(2, '0'), month: m0 + 1, calYear, label: `${MONTH_NAMES[m0]} ${calYear}` };
  });
}
// Monthly report for a month is due on dueDay of the following month.
export function monthDueDate(m, dueDay = 5) {
  return new Date(m.month === 12 ? m.calYear + 1 : m.calYear, m.month === 12 ? 0 : m.month, Number(dueDay) || 5);
}

// A month is required only if its due date is after the yearly form was created (earlier months are optional).
export function monthRequired(m, form, dueDay = 5) {
  const created = form?.createdAt?.toDate ? form.createdAt.toDate() : null;
  return !created || monthDueDate(m, dueDay) >= created;
}

export function yearOptions() {
  const now = new Date().getFullYear();
  return [now - 2, now - 1, now, now + 1].map(String);
}
