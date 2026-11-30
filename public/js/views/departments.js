// Departments (HR admin): list, head of department, staff count. Used by the staff form and Excel import.
import { db, doc, getDocs, addDoc, updateDoc, deleteDoc, collection, writeBatch, serverTimestamp } from '../firebase.js';
import { esc, toast, openModal, confirmBox, $, $$ } from '../ui.js';
import { loadUsers } from './staff.js';

export async function loadDepartments() {
  const s = await getDocs(collection(db, 'departments'));
  return s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

// Creates any department names that are not in the list yet (used by Excel import).
export async function ensureDepartments(names, existing) {
  const have = new Set(existing.map(d => d.name.toLowerCase()));
  const added = [];
  for (const name of [...new Set(names.map(n => n.trim()).filter(Boolean))]) {
    if (have.has(name.toLowerCase())) continue;
    await addDoc(collection(db, 'departments'), { name, code: '', headUid: '', description: '', createdAt: serverTimestamp() });
    have.add(name.toLowerCase()); added.push(name);
  }
  return added;
}

export async function render(el) {
  const [depts, users] = await Promise.all([loadDepartments(), loadUsers()]);
  const count = name => users.filter(u => (u.department || '').toLowerCase() === name.toLowerCase());
  const known = new Set(depts.map(d => d.name.toLowerCase()));
  const missing = [...new Set(users.map(u => (u.department || '').trim()).filter(n => n && !known.has(n.toLowerCase())))].sort();
  const name = uid => users.find(u => u.id === uid)?.name || '-';

  el.innerHTML = `
    <div class="page-head">
      <h1>Departments</h1>
      <div class="btn-row"><button class="btn btn-primary" id="add">+ Add department</button></div>
    </div>
    ${missing.length ? `<div class="note">Staff use ${missing.length} department name(s) that are not in this list: <b>${missing.map(esc).join(', ')}</b>.
      <button class="btn btn-sm" id="add-missing">Add them to the list</button></div><br>` : ''}
    <div class="card table-wrap">
      ${depts.length ? `<table class="table" id="tbl">
        <thead><tr><th>Department</th><th>Code</th><th>Head of department</th><th class="num">Staff</th><th>Description</th><th></th></tr></thead>
        <tbody>${depts.map(d => {
          const members = count(d.name);
          return `<tr>
            <td><b>${esc(d.name)}</b></td>
            <td>${esc(d.code || '-')}</td>
            <td>${esc(name(d.headUid))}</td>
            <td class="num"><a href="#" data-members="${d.id}">${members.filter(u => u.active).length}</a></td>
            <td class="small">${esc(d.description || '')}</td>
            <td class="nowrap"><button class="btn btn-sm" data-edit="${d.id}">Edit</button>
              <button class="btn btn-sm btn-danger-ghost" data-del="${d.id}">Delete</button></td>
          </tr>`;
        }).join('')}</tbody></table>` : '<p class="empty">No departments yet. Add one, or add the names your staff already use.</p>'}
    </div>`;

  $('#add').onclick = () => editDept(null, depts, users, () => render(el));
  $('#add-missing')?.addEventListener('click', async () => {
    const added = await ensureDepartments(missing, depts);
    toast(`${added.length} department(s) added.`); render(el);
  });
  $$('[data-edit]', el).forEach(b => b.onclick = () => editDept(depts.find(d => d.id === b.dataset.edit), depts, users, () => render(el)));
  $$('[data-members]', el).forEach(a => a.onclick = e => {
    e.preventDefault();
    const d = depts.find(x => x.id === a.dataset.members);
    const m = count(d.name);
    openModal(`${d.name} – staff (${m.length})`, m.length ? `<table class="table table-compact"><tbody>${m.map(u =>
      `<tr><td>${esc(u.name)}</td><td>${esc(u.position || '')}</td><td>${u.active ? '' : '<span class="badge b-gray">Inactive</span>'}</td></tr>`).join('')}</tbody></table>`
      : '<p class="empty">Nobody in this department yet.</p>');
  });
  $$('[data-del]', el).forEach(b => b.onclick = async () => {
    const d = depts.find(x => x.id === b.dataset.del);
    const n = count(d.name).length;
    if (!await confirmBox(n ? `${n} staff are in "${d.name}". Delete it from the list anyway? (Their profiles keep the name until you change it.)`
      : `Delete department "${d.name}"?`)) return;
    await deleteDoc(doc(db, 'departments', d.id));
    toast('Department deleted.'); render(el);
  });
}

function editDept(d, depts, users, done) {
  const heads = users.filter(u => u.active);
  openModal(d ? 'Edit department' : 'Add department', `
    <div class="row">
      <label>Department name<input name="name" value="${esc(d?.name)}" required placeholder="e.g. Science"></label>
      <label>Code <small class="muted">(optional)</small><input name="code" value="${esc(d?.code)}" placeholder="e.g. SCI"></label>
    </div>
    <label>Head of department<select name="headUid"><option value="">— None —</option>
      ${heads.map(u => `<option value="${u.id}" ${u.id === d?.headUid ? 'selected' : ''}>${esc(u.name)}${u.position ? ' – ' + esc(u.position) : ''}</option>`).join('')}</select></label>
    <label>Description <small class="muted">(optional)</small><input name="description" value="${esc(d?.description)}"></label>
    ${d ? '<p class="muted small">Renaming also updates every staff member in this department.</p>' : ''}`, {
    onSubmit: async f => {
      const name = f.get('name').trim();
      if (depts.some(x => x.id !== d?.id && x.name.toLowerCase() === name.toLowerCase())) {
        toast('A department with this name already exists.', 'err'); return false;
      }
      const data = { name, code: f.get('code').trim(), headUid: f.get('headUid'), description: f.get('description').trim(), updatedAt: serverTimestamp() };
      if (!d) { await addDoc(collection(db, 'departments'), { ...data, createdAt: serverTimestamp() }); toast('Department added.'); return done(); }
      await updateDoc(doc(db, 'departments', d.id), data);
      if (name !== d.name) {
        const members = users.filter(u => (u.department || '').toLowerCase() === d.name.toLowerCase());
        for (let i = 0; i < members.length; i += 400) {
          const batch = writeBatch(db);
          members.slice(i, i + 400).forEach(u => batch.update(doc(db, 'users', u.id), { department: name, updatedAt: serverTimestamp() }));
          await batch.commit();
        }
        if (members.length) toast(`Renamed, and ${members.length} staff updated.`);
      } else toast('Department saved.');
      done();
    }
  });
}
