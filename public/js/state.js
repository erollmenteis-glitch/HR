export const state = {
  user: null,      // Firebase auth user
  profile: null,   // users/{uid} document
  year: null       // selected academic year (string, e.g. "2026")
};

export const ROLES = { admin: 'HR Admin', evaluator: 'Evaluator', staff: 'Staff' };
export const STAFF_TYPES = { teacher: 'Teacher', support: 'Support staff', management: 'Management' };
export const STATUS = {
  draft: { label: 'Self-assessment pending', cls: 'b-gray' },
  self_submitted: { label: 'Awaiting evaluator', cls: 'b-amber' },
  evaluated: { label: 'Evaluated – awaiting acknowledgement', cls: 'b-blue' },
  acknowledged: { label: 'Completed', cls: 'b-green' }
};

export const isAdmin = () => state.profile?.role === 'admin';
export const isEvaluator = () => ['admin', 'evaluator'].includes(state.profile?.role);

export function yearOptions() {
  const now = new Date().getFullYear();
  return [now - 2, now - 1, now, now + 1].map(String);
}
