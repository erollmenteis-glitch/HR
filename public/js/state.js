export const state = {
  user: null,      // Firebase auth user
  profile: null,   // users/{uid} document
  year: null,      // selected academic year (string, e.g. "2026")
  roles: {}        // roles/{id} documents, loaded at sign-in
};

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
  { key: 'manageEvaluations', group: 'Evaluation', label: 'Generate / reopen / delete forms, see and review all forms', needs: ['viewStaff'] },
  { key: 'viewReports', group: 'Evaluation', label: 'Reports, CSV export & whole-school dashboard' },
  { key: 'viewAllDocuments', group: 'Documents', label: 'View all staff documents' },
  { key: 'manageDocuments', group: 'Documents', label: 'Upload / delete documents for anyone', needs: ['viewAllDocuments', 'viewStaff'] }
];

// 'admin' always has every permission and cannot be edited. 'evaluator' and 'staff' are built in
// (editable, not deletable). Schools can add their own roles.
export const BUILTIN_ROLES = {
  admin: { name: 'HR Admin', description: 'HR team / school management. Full control of the system.', builtin: true, locked: true },
  evaluator: { name: 'Evaluator', description: 'Principal or head of department. Reviews the staff assigned to them.', builtin: true,
    permissions: { viewStaff: true, reviewAssigned: true } },
  staff: { name: 'Staff', description: 'Teachers and other employees. Own profile, documents and evaluation.', builtin: true, permissions: {} }
};

export const roleDef = id => (id === 'admin' ? BUILTIN_ROLES.admin : state.roles[id] || BUILTIN_ROLES[id] || null);
export const roleName = id => roleDef(id)?.name || id || '-';
export const roleCan = (id, perm) => id === 'admin' || roleDef(id)?.permissions?.[perm] === true;
export const can = perm => !!state.profile?.active && roleCan(state.profile.role, perm);
export const isAdmin = () => state.profile?.role === 'admin';

// { id: name } of all roles, HR Admin first, then built-ins, then custom roles A–Z.
export function rolesMap() {
  const ids = Object.keys(state.roles).filter(id => !BUILTIN_ROLES[id])
    .sort((a, b) => roleName(a).localeCompare(roleName(b)));
  return Object.fromEntries(['admin', 'evaluator', 'staff', ...ids].map(id => [id, roleName(id)]));
}

export function yearOptions() {
  const now = new Date().getFullYear();
  return [now - 2, now - 1, now, now + 1].map(String);
}
