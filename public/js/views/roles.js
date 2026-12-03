// System roles: edit what each role can do, create custom roles, and change people's roles.
import { db, doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from '../firebase.js';
import { state, PERMISSIONS, MODULES, BUILTIN_ROLES, roleName, roleDef, rolesMap, isAdmin } from '../state.js';
import { esc, toast, confirmBox, openModal, $, $$ } from '../ui.js';
import { loadUsers } from './staff.js';

const ICONS = { admin: '🛡️', head: '🧭', evaluator: '🧑‍🏫', finance: '💵', staff: '👤' };
const slug = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'role';

export async function render(el) {
  const users = await loadUsers();
  const roles = rolesMap();
  const ids = Object.keys(roles);
  const members = id => users.filter(u => u.role === id);
  const myRole = state.profile.role;
  const groups = [...new Set(MODULES.map(m => m.group))];
  const label = k => PERMISSIONS.find(p => p.key === k)?.label || k;

  // one tick box: View or Edit of one area for one role
  const box = (id, key, kind, area) => {
    if (key === null) return '<span class="muted">—</span>';
    if (key === '*') return '<span class="yes" title="Everyone">✓</span>';
    if (id === 'admin') return '<span class="yes" title="HR Admin always has every permission">✓</span>';
    const on = roleDef(id)?.permissions?.[key] === true;
    const lockSelf = id === myRole && key === 'manageRoles'; // do not lock yourself out
    return `<input type="checkbox" class="perm perm-${kind}" data-role="${esc(id)}" data-perm="${key}" ${on ? 'checked' : ''}
      title="${esc(label(key))}" ${lockSelf ? 'disabled title="You cannot remove this from your own role"' : ''} aria-label="${esc(roleName(id))}: ${esc(area)} – ${kind}">`;
  };

  el.innerHTML = `
    <div class="page-head">
      <h1>System Roles</h1>
      <div class="btn-row"><button class="btn btn-primary" id="new-role">+ New role</button></div>
    </div>
    <p class="muted">Each person has one role. For every area, tick whether the role can <b>View</b> it or also <b>Edit</b> it (Edit includes View).
      Changes are saved immediately and enforced by the server. Everyone can always use their own profile, own documents, own self-assessment and requests,
      and review the staff assigned to them.</p>

    <div class="card table-wrap">
      <table class="table matrix ve-matrix" id="matrix">
        <thead><tr><th rowspan="2">Area</th>${ids.map(id => `<th class="center role-col" colspan="2">
          <div class="role-head">${ICONS[id] || '🏷️'} ${esc(roles[id])}</div>
          <div class="muted small">${members(id).filter(u => u.active).length} <span>people</span></div>
          ${id === 'admin' ? '<div class="muted small">fixed</div>' : `<div class="role-actions">
            <button class="link small" data-edit-role="${esc(id)}">Edit</button>
            ${BUILTIN_ROLES[id] ? '' : `· <button class="link small danger" data-del-role="${esc(id)}">Delete</button>`}</div>`}
        </th>`).join('')}</tr>
        <tr class="ve-head">${ids.map(() => '<th class="center">View</th><th class="center">Edit</th>').join('')}</tr></thead>
        <tbody>${groups.map(g => `
          <tr class="section-row"><td colspan="${ids.length * 2 + 1}">${esc(g)}</td></tr>
          ${MODULES.filter(m => m.group === g).map(m => `<tr><td><b>${esc(m.label)}</b>${m.hint ? `<div class="muted small">${esc(m.hint)}</div>` : ''}</td>
            ${ids.map(id => `<td class="center ve-v">${box(id, m.view, 'view', m.label)}</td><td class="center ve-e">${box(id, m.edit, 'edit', m.label)}</td>`).join('')}</tr>`).join('')}`).join('')}
        </tbody>
      </table>
      <p class="muted small">— = this area has only one level. ⚠️ "System roles &amp; permissions" lets a person change what every role can do – give it only to people you trust.
        Only an HR Admin can make someone HR Admin.</p>
    </div>

    <div class="card">
      <div class="card-head"><h2>People and their roles</h2>
        <div class="btn-row"><input type="search" id="q" placeholder="Search…">
          <select id="rf"><option value="">All roles</option>${ids.map(k => `<option value="${esc(k)}">${esc(roles[k])}</option>`).join('')}</select></div></div>
      <div class="table-wrap"><table class="table" id="tbl">
        <thead><tr><th>Name</th><th>Position</th><th>Department</th><th>Status</th><th>System role</th></tr></thead>
        <tbody>${users.map(u => {
          const locked = u.id === state.profile.id || (u.role === 'admin' && !isAdmin());
          const opts = ids.filter(k => k !== 'admin' || isAdmin() || u.role === 'admin');
          return `<tr data-role="${esc(u.role)}" data-search="${esc([u.name, u.email, u.position, u.department].join(' ').toLowerCase())}">
          <td><b>${esc(u.name)}</b><div class="muted small">${esc(u.email)}</div></td>
          <td>${esc(u.position || '-')}</td><td>${esc(u.department || '-')}</td>
          <td>${u.active ? '<span class="badge b-green">Active</span>' : '<span class="badge b-gray">Inactive</span>'}</td>
          <td><select class="role-sel" data-uid="${u.id}" ${locked ? 'disabled' : ''}
            ${u.id === state.profile.id ? 'title="You cannot change your own role"' : ''}>
            ${opts.map(k => `<option value="${esc(k)}" ${k === u.role ? 'selected' : ''}>${esc(roles[k])}</option>`).join('')}
            ${roles[u.role] ? '' : `<option selected value="${esc(u.role)}">${esc(u.role)} (deleted role)</option>`}</select></td>
        </tr>`;
        }).join('')}</tbody>
      </table></div>
      <p class="muted small">Tip: to let someone evaluate others, give them a role with "Can be chosen as an evaluator", then choose them as the
        evaluator on the staff member's profile (Staff → Edit, or the Excel "Evaluator email" column).</p>
    </div>`;

  // ---- permission checkboxes
  $$('.perm', el).forEach(cb => cb.onchange = async () => {
    const id = cb.dataset.role, key = cb.dataset.perm;
    const perms = { ...(roleDef(id)?.permissions || {}) };
    perms[key] = cb.checked;
    if (cb.checked) (PERMISSIONS.find(p => p.key === key).needs || []).forEach(n => perms[n] = true);
    else PERMISSIONS.filter(p => p.needs?.includes(key)).forEach(p => perms[p.key] = false);
    if (id === myRole && !perms.manageRoles) { cb.checked = true; return toast('You cannot remove "Manage roles" from your own role.', 'err'); }
    const base = roleDef(id);
    try {
      await setDoc(doc(db, 'roles', id), {
        name: base.name, description: base.description || '', builtin: !!BUILTIN_ROLES[id], permissions: perms, updatedAt: serverTimestamp()
      });
      state.roles[id] = { ...base, permissions: perms };
      $$(`.perm[data-role="${CSS.escape(id)}"]`, el).forEach(x => x.checked = perms[x.dataset.perm] === true);
      toast(`${roleName(id)}: saved.`);
    } catch (e) { cb.checked = !cb.checked; toast(e.message, 'err'); }
  });

  // ---- create / edit / delete roles
  $('#new-role').onclick = () => openModal('New role', `
    <label>Role name<input name="name" required placeholder="e.g. Principal, HR Officer, Accountant"></label>
    <label>Description <small class="muted">(optional)</small><input name="description" placeholder="Who has this role?"></label>
    <label>Start with the permissions of<select name="copy"><option value="">— nothing (choose later) —</option>
      ${ids.map(k => `<option value="${esc(k)}">${esc(roles[k])}</option>`).join('')}</select></label>`, {
    submitLabel: 'Create role',
    onSubmit: async f => {
      const name = f.get('name').trim();
      if (Object.values(roles).some(n => n.toLowerCase() === name.toLowerCase())) { toast('A role with this name already exists.', 'err'); return false; }
      const from = f.get('copy');
      const permissions = from === 'admin' ? Object.fromEntries(PERMISSIONS.map(p => [p.key, true])) : { ...(roleDef(from)?.permissions || {}) };
      let id = slug(name);
      while (roles[id] || ['admin', 'evaluator', 'staff'].includes(id)) id = slug(name) + '-' + Math.random().toString(36).slice(2, 6);
      const data = { name, description: f.get('description').trim(), permissions, builtin: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
      await setDoc(doc(db, 'roles', id), data);
      state.roles[id] = data;
      toast(`Role "${name}" created – now tick what it can do.`); render(el);
    }
  });

  $$('[data-edit-role]', el).forEach(b => b.onclick = () => {
    const id = b.dataset.editRole, r = roleDef(id);
    openModal('Edit role', `
      <label>Role name<input name="name" value="${esc(r.name)}" required></label>
      <label>Description<input name="description" value="${esc(r.description || '')}"></label>`, {
      onSubmit: async f => {
        const name = f.get('name').trim();
        if (Object.entries(roles).some(([k, n]) => k !== id && n.toLowerCase() === name.toLowerCase())) { toast('A role with this name already exists.', 'err'); return false; }
        const data = { name, description: f.get('description').trim(), permissions: r.permissions || {}, builtin: !!BUILTIN_ROLES[id], updatedAt: serverTimestamp() };
        await setDoc(doc(db, 'roles', id), data);
        state.roles[id] = data; toast('Role saved.'); render(el);
      }
    });
  });

  $$('[data-del-role]', el).forEach(b => b.onclick = async () => {
    const id = b.dataset.delRole, n = members(id).length;
    if (n) return toast(`${n} people still have the role "${roleName(id)}". Give them another role first.`, 'err');
    if (!await confirmBox(`Delete the role "${roleName(id)}"?`)) return;
    await deleteDoc(doc(db, 'roles', id));
    delete state.roles[id]; toast('Role deleted.'); render(el);
  });

  // ---- people
  const filter = () => {
    const q = $('#q').value.toLowerCase(), r = $('#rf').value;
    $$('#tbl tbody tr').forEach(tr => tr.hidden = !tr.dataset.search.includes(q) || (r && tr.dataset.role !== r));
  };
  $('#q').oninput = filter; $('#rf').oninput = filter;

  $$('.role-sel', el).forEach(sel => sel.onchange = async () => {
    const u = users.find(x => x.id === sel.dataset.uid), to = sel.value;
    const warn = to === 'admin' ? ' HR Admins have full control, including all staff data.' : '';
    if (!await confirmBox(`Change ${u.name} from ${roleName(u.role)} to ${roleName(to)}?${warn}`)) { sel.value = u.role; return; }
    try {
      await updateDoc(doc(db, 'users', u.id), { role: to, updatedAt: serverTimestamp() });
      toast(`${u.name} is now ${roleName(to)}.`); render(el);
    } catch (e) { sel.value = u.role; toast(e.message, 'err'); }
  });
}
