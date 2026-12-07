// Branches / campuses (School Settings permission): name, code, address, manager, staff count.
import { db, doc, getDocs, addDoc, updateDoc, deleteDoc, collection, writeBatch, serverTimestamp } from '../firebase.js';
import { esc, toast, openModal, confirmBox, $, $$ } from '../ui.js';
import { loadUsers } from './staff.js';
import { state } from '../state.js';

export async function loadBranches() {
  try {
    const s = await getDocs(collection(db, 'branches'));
    return s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } catch (e) { console.warn(e); return []; }
}

// Adds branch names that are not in the list yet (used by Excel import).
export async function ensureBranches(names, existing) {
  const have = new Set(existing.map(b => b.name.toLowerCase()));
  const added = [];
  for (const name of [...new Set(names.map(n => (n || '').trim()).filter(Boolean))]) {
    if (have.has(name.toLowerCase())) continue;
    await addDoc(collection(db, 'branches'), { name, code: '', address: '', phone: '', managerUid: '', createdAt: serverTimestamp() });
    have.add(name.toLowerCase()); added.push(name);
  }
  return added;
}

export async function render(el) {
  const [branches, users] = await Promise.all([loadBranches(), loadUsers()]);
  state.branches = branches; // printed documents use the latest branch details
  const members = name => users.filter(u => (u.branch || '').toLowerCase() === name.toLowerCase());
  const known = new Set(branches.map(b => b.name.toLowerCase()));
  const missing = [...new Set(users.map(u => (u.branch || '').trim()).filter(n => n && !known.has(n.toLowerCase())))].sort();
  const name = uid => users.find(u => u.id === uid)?.name || '-';
  const unassigned = users.filter(u => u.active && !u.branch).length;

  el.innerHTML = `
    <div class="page-head"><h1>Branches</h1>
      <div class="btn-row"><button class="btn btn-primary" id="add">+ Add branch</button></div></div>
    <p class="muted">Campuses or branches of the school. Give each staff member a branch on the Staff page (or the Excel "Branch" column) to filter staff, forms, monthly KPI and reports by branch.</p>
    ${missing.length ? `<div class="note"><span>Branch names used by staff but not in this list:</span> <b>${missing.map(esc).join(', ')}</b>.
      <button class="btn btn-sm" id="add-missing">Add them to the list</button></div><br>` : ''}
    <div class="card table-wrap">
      ${branches.length ? `<table class="table" id="tbl">
        <thead><tr><th>Branch</th><th>Code</th><th>Address / location</th><th>Phone</th><th>Manager</th><th class="num">Staff</th><th></th></tr></thead>
        <tbody>${branches.map(b => `<tr>
          <td><b>${esc(b.name)}</b></td><td>${esc(b.code || '-')}</td><td class="small" data-no-i18n>${esc(b.address || '-')}${b.location ? `<div class="muted">📍 ${esc(b.location)}</div>` : ''}${b.reportFooter ? `<div class="muted">🦶 ${esc(b.reportFooter)}</div>` : ''}</td><td>${esc(b.phone || '-')}</td>
          <td>${esc(name(b.managerUid))}</td>
          <td class="num"><a href="#" data-members="${b.id}">${members(b.name).filter(u => u.active).length}</a></td>
          <td class="nowrap"><button class="btn btn-sm" data-edit="${b.id}">Edit</button>
            <button class="btn btn-sm btn-danger-ghost" data-del="${b.id}">Delete</button></td></tr>`).join('')}</tbody></table>`
        : '<p class="empty">No branches yet. A single-campus school does not need any.</p>'}
      ${branches.length && unassigned ? `<p class="muted small"><span>Active staff without a branch</span>: ${unassigned}</p>` : ''}
    </div>`;

  $('#add').onclick = () => edit(null);
  $('#add-missing')?.addEventListener('click', async () => { const a = await ensureBranches(missing, branches); toast(`${a.length} branch(es) added.`); render(el); });
  $$('[data-edit]', el).forEach(b => b.onclick = () => edit(branches.find(x => x.id === b.dataset.edit)));
  $$('[data-members]', el).forEach(a => a.onclick = e => {
    e.preventDefault();
    const b = branches.find(x => x.id === a.dataset.members), m = members(b.name);
    openModal(`${b.name} – staff (${m.length})`, m.length ? `<table class="table table-compact"><tbody>${m.map(u =>
      `<tr><td>${esc(u.name)}</td><td>${esc(u.position || '')}</td><td>${esc(u.department || '')}</td></tr>`).join('')}</tbody></table>`
      : '<p class="empty">Nobody in this branch yet.</p>');
  });
  $$('[data-del]', el).forEach(btn => btn.onclick = async () => {
    const b = branches.find(x => x.id === btn.dataset.del), n = members(b.name).length;
    if (!await confirmBox(n ? `${n} staff are in "${b.name}". Delete it from the list anyway? (Their profiles keep the name until you change it.)` : `Delete branch "${b.name}"?`)) return;
    await deleteDoc(doc(db, 'branches', b.id)); toast('Branch deleted.'); render(el);
  });

  function edit(b) {
    openModal(b ? 'Edit branch' : 'Add branch', `
      <div class="row"><label>Branch name<input name="name" value="${esc(b?.name)}" required placeholder="e.g. Phnom Penh Campus"></label>
        <label>Code <small class="muted">(optional)</small><input name="code" value="${esc(b?.code)}" placeholder="e.g. PP"></label></div>
      <label>Address<input name="address" value="${esc(b?.address)}" data-no-i18n></label>
      <div class="row"><label>Location <small class="muted">(city written before the date of letters)</small><input name="location" value="${esc(b?.location)}" placeholder="e.g. Poipet" data-no-i18n></label>
        <label>Location in Khmer<input name="locationKm" value="${esc(b?.locationKm)}" placeholder="e.g. ក្រុងប៉ោយប៉ែត" data-no-i18n></label></div>
      <div class="row"><label>Email<input name="email" type="email" value="${esc(b?.email)}"></label>
        <label>Footer of printed documents<input name="reportFooter" value="${esc(b?.reportFooter)}" data-no-i18n></label></div>
      <div class="row"><label>Letters signed by (name)<input name="signerName" value="${esc(b?.signerName)}" data-no-i18n></label>
        <label>Signer's title<input name="signerTitle" value="${esc(b?.signerTitle)}" placeholder="e.g. Campus Principal" data-no-i18n></label></div>
      <p class="muted small">Printed forms, reports and letters of staff in this branch use these details. Empty fields use the School Settings.</p>
      <div class="row"><label>Phone<input name="phone" value="${esc(b?.phone)}"></label>
        <label>Branch manager<select name="managerUid"><option value="">— None —</option>
          ${users.filter(u => u.active).map(u => `<option value="${u.id}" ${u.id === b?.managerUid ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label></div>
      ${b ? '<p class="muted small">Renaming also updates every staff member in this branch.</p>' : ''}`, {
      onSubmit: async f => {
        const nm = f.get('name').trim();
        if (branches.some(x => x.id !== b?.id && x.name.toLowerCase() === nm.toLowerCase())) { toast('A branch with this name already exists.', 'err'); return false; }
        const data = { name: nm, code: f.get('code').trim(), address: f.get('address').trim(), phone: f.get('phone').trim(),
          ...Object.fromEntries(['location', 'locationKm', 'email', 'reportFooter', 'signerName', 'signerTitle'].map(k => [k, f.get(k).trim()])), managerUid: f.get('managerUid'), updatedAt: serverTimestamp() };
        if (!b) { await addDoc(collection(db, 'branches'), { ...data, createdAt: serverTimestamp() }); toast('Branch added.'); return render(el); }
        await updateDoc(doc(db, 'branches', b.id), data);
        if (nm !== b.name) {
          const m = members(b.name);
          for (let i = 0; i < m.length; i += 400) {
            const batch = writeBatch(db);
            m.slice(i, i + 400).forEach(u => batch.update(doc(db, 'users', u.id), { branch: nm, updatedAt: serverTimestamp() }));
            await batch.commit();
          }
          toast(m.length ? `Renamed, and ${m.length} staff updated.` : 'Branch saved.');
        } else toast('Branch saved.');
        render(el);
      }
    });
  }
}
