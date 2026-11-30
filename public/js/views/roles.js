// System roles (HR admin): what each role can do, who has it, and changing a person's role.
import { db, doc, updateDoc, serverTimestamp } from '../firebase.js';
import { state, ROLES } from '../state.js';
import { esc, toast, confirmBox, $, $$ } from '../ui.js';
import { loadUsers } from './staff.js';

const ROLE_INFO = {
  admin: { icon: '🛡️', text: 'HR team / school management. Full control of the system.' },
  evaluator: { icon: '🧑‍🏫', text: 'Principal, vice principal or head of department. Reviews the staff assigned to them.' },
  staff: { icon: '👤', text: 'Teachers and other employees. Their own profile, documents and evaluation.' }
};

// [feature, admin, evaluator, staff]  (true = yes, false = no, or a short note)
const MATRIX = [
  ['Dashboard', 'Whole school', 'Own + assigned staff', 'Own'],
  ['Own profile, change password & phone', true, true, true],
  ['Own self-assessment & acknowledge result', true, true, true],
  ['View staff list', true, true, false],
  ['Review evaluations of assigned staff', true, true, false],
  ['Add / edit staff, Excel import & export', true, false, false],
  ['Departments & System Roles', true, false, false],
  ['Evaluation Setup (KPI templates, weights)', true, false, false],
  ['Generate / reopen / delete evaluation forms', true, false, false],
  ['HR documents', 'All staff + school-wide', 'Own + school-wide', 'Own + school-wide'],
  ['Upload documents', 'For anyone', 'Own only', 'Own only'],
  ['Reports & CSV export', true, false, false]
];
const cell = v => v === true ? '<span class="yes">✓</span>' : v === false ? '<span class="no">—</span>' : `<span class="small">${esc(v)}</span>`;

export async function render(el) {
  const users = await loadUsers();
  const byRole = r => users.filter(u => u.role === r);

  el.innerHTML = `
    <h1>System Roles</h1>
    <p class="muted">Each person has one system role. It controls what they can see and do. The rules are enforced by the server, not only hidden in the screen.</p>
    <div class="stats">
      ${Object.entries(ROLES).map(([k, label]) => `<div class="stat"><div class="stat-label">${ROLE_INFO[k].icon} ${esc(label)}</div>
        <div class="stat-value">${byRole(k).filter(u => u.active).length}</div><div class="stat-sub">${esc(ROLE_INFO[k].text)}</div></div>`).join('')}
    </div>

    <div class="card table-wrap">
      <h2>What each role can do</h2>
      <table class="table matrix">
        <thead><tr><th>Feature</th>${Object.values(ROLES).map(l => `<th class="center">${esc(l)}</th>`).join('')}</tr></thead>
        <tbody>${MATRIX.map(([f, ...v]) => `<tr><td>${esc(f)}</td>${v.map(x => `<td class="center">${cell(x)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>

    <div class="card">
      <div class="card-head"><h2>People and their roles</h2>
        <div class="btn-row"><input type="search" id="q" placeholder="Search…">
          <select id="rf"><option value="">All roles</option>${Object.entries(ROLES).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></div></div>
      <div class="table-wrap"><table class="table" id="tbl">
        <thead><tr><th>Name</th><th>Position</th><th>Department</th><th>Status</th><th>System role</th></tr></thead>
        <tbody>${users.map(u => `<tr data-role="${esc(u.role)}" data-search="${esc([u.name, u.email, u.position, u.department].join(' ').toLowerCase())}">
          <td><b>${esc(u.name)}</b><div class="muted small">${esc(u.email)}</div></td>
          <td>${esc(u.position || '-')}</td><td>${esc(u.department || '-')}</td>
          <td>${u.active ? '<span class="badge b-green">Active</span>' : '<span class="badge b-gray">Inactive</span>'}</td>
          <td><select class="role-sel" data-uid="${u.id}" ${u.id === state.profile.id ? 'disabled title="You cannot change your own role"' : ''}>
            ${Object.entries(ROLES).map(([k, l]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td>
        </tr>`).join('')}</tbody>
      </table></div>
      <p class="muted small">Tip: to let someone evaluate others, give them the Evaluator role here, then choose them as the evaluator on the staff member's profile (Staff → Edit, or the Excel "Evaluator email" column).</p>
    </div>`;

  const filter = () => {
    const q = $('#q').value.toLowerCase(), r = $('#rf').value;
    $$('#tbl tbody tr').forEach(tr => tr.hidden = !tr.dataset.search.includes(q) || (r && tr.dataset.role !== r));
  };
  $('#q').oninput = filter; $('#rf').oninput = filter;

  $$('.role-sel', el).forEach(sel => sel.onchange = async () => {
    const u = users.find(x => x.id === sel.dataset.uid);
    const to = sel.value;
    const warn = to === 'admin' ? ' HR Admins have full control, including all staff data.' :
      (u.role === 'evaluator' && users.some(x => x.evaluatorUid === u.id)) ? ' They are still set as evaluator for some staff – change that on the Staff page.' : '';
    if (!await confirmBox(`Change ${u.name} from ${ROLES[u.role]} to ${ROLES[to]}?${warn}`)) { sel.value = u.role; return; }
    try {
      await updateDoc(doc(db, 'users', u.id), { role: to, updatedAt: serverTimestamp() });
      toast(`${u.name} is now ${ROLES[to]}.`); render(el);
    } catch (e) { sel.value = u.role; toast(e.message, 'err'); }
  });
}
