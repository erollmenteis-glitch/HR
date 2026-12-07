// Branch scope: HR Admin (and roles with "All branches") see every branch; everyone else only
// sees staff and records of their own branch. Firestore rules enforce the same.
import { where } from './firebase.js';
import { state, can } from './state.js';

export const allBranches = () => can('allBranches');
export const myBranch = () => state.profile?.branch || '';
// Extra query constraint for a list of other people's records (empty for whole-school viewers).
export const brWhere = () => (allBranches() ? [] : [where('branch', '==', myBranch())]);
// Same, for records of one person: nothing extra when it is the signed-in person.
export const brWhereFor = uid => (uid === state.profile?.id ? [] : brWhere());
export const inMyBranch = r => allBranches() || (r?.branch || '') === myBranch();
