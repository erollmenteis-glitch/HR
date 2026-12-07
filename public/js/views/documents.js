// HR documents. Files are stored in Firestore in 900KB chunks, so the system works on the free Spark plan.
import { db, doc, getDocs, setDoc, deleteDoc, collection, query, where, serverTimestamp, Bytes } from '../firebase.js';
import { state, can } from '../state.js';
import { $, $$, esc, toast, openModal, confirmBox, options, fmtDate, fmtSize } from '../ui.js';
import { DOC_CATEGORIES } from '../defaults.js';
import { loadUsers } from './staff.js';
import { openViewer, fetchBlob, downloadBlob, viewable } from './doc-viewer.js';
import { brWhere, allBranches } from '../scope.js';

const CHUNK = 900 * 1024;
const MAX_SIZE = 10 * 1024 * 1024;

async function loadDocuments() {
  const col = collection(db, 'documents');
  let snaps;
  if ((can('viewAllDocuments') || can('manageDocuments')) && allBranches()) snaps = [await getDocs(col)];
  else if (can('viewAllDocuments') || can('manageDocuments')) snaps = await Promise.all([ // own branch + school-wide
    getDocs(query(col, ...brWhere())),
    getDocs(query(col, where('ownerUid', '==', 'school'))),
    getDocs(query(col, where('ownerUid', '==', state.profile.id)))
  ]);
  else snaps = await Promise.all([
    getDocs(query(col, where('ownerUid', '==', state.profile.id))),
    getDocs(query(col, where('ownerUid', '==', 'school')))
  ]);
  return [...new Map(snaps.flatMap(s => s.docs.map(d => [d.id, { id: d.id, ...d.data() }]))).values()]
    .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
}

function expiryBadge(d) {
  if (!d.expiryDate) return '-';
  const days = Math.ceil((new Date(d.expiryDate) - new Date()) / 86400000);
  const cls = days < 0 ? 'b-red' : days <= 60 ? 'b-amber' : 'b-gray';
  const note = days < 0 ? 'Expired' : days <= 60 ? `${days} days left` : '';
  return `<span class="badge ${cls}">${fmtDate(d.expiryDate)}${note ? ' · ' + note : ''}</span>`;
}

export async function render(el) {
  const admin = can('manageDocuments'), seeAll = can('viewAllDocuments') || admin;
  const [docs, users] = await Promise.all([loadDocuments(), can('viewStaff') ? loadUsers() : Promise.resolve([])]);
  const userName = uid => uid === 'school' ? 'School-wide' : uid === state.profile.id ? state.profile.name : users.find(u => u.id === uid)?.name || 'Unknown';

  el.innerHTML = `
    <div class="page-head">
      <h1>HR Documents</h1>
      <div class="btn-row">
        <input type="search" id="q" placeholder="Search…">
        <select id="cat"><option value="">All categories</option>${options(DOC_CATEGORIES)}</select>
        ${seeAll ? `<select id="owner"><option value="">All owners</option><option value="school">School-wide</option>
          ${users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select>` : ''}
        <button class="btn btn-primary" id="upload">+ Upload document</button>
      </div>
    </div>
    <div class="card table-wrap">
      ${docs.length ? `<table class="table" id="tbl">
        <thead><tr><th>Title</th><th>Category</th><th>Belongs to</th><th>File</th><th>Uploaded</th><th>Expiry</th><th></th></tr></thead>
        <tbody>${docs.map(d => `
          <tr data-cat="${esc(d.category)}" data-owner="${esc(d.ownerUid)}" data-search="${esc([d.title, d.fileName, userName(d.ownerUid), d.note].join(' ').toLowerCase())}">
            <td><a href="#" class="doc-link" data-open="${d.id}"><b>${esc(d.title)}</b></a>${d.note ? `<div class="muted small">${esc(d.note)}</div>` : ''}</td>
            <td>${esc(DOC_CATEGORIES[d.category] || d.category)}</td>
            <td>${esc(userName(d.ownerUid))}</td>
            <td class="small">${esc(d.fileName)}<div class="muted">${fmtSize(d.size || 0)}</div></td>
            <td>${fmtDate(d.createdAt)}</td>
            <td>${expiryBadge(d)}</td>
            <td class="nowrap"><button class="btn btn-sm btn-primary" data-view="${d.id}" title="${viewable(d) ? 'View in the system' : 'Preview not available – opens download options'}">👁 View</button>
              <button class="btn btn-sm" data-dl="${d.id}">Download</button>
              ${admin || (d.uploadedBy === state.profile.id && d.ownerUid === state.profile.id)
                ? `<button class="btn btn-sm btn-danger-ghost" data-del="${d.id}">Delete</button>` : ''}</td>
          </tr>`).join('')}</tbody>
      </table>` : '<p class="empty">No documents yet.</p>'}
    </div>`;

  const filter = () => {
    const q = $('#q').value.toLowerCase(), c = $('#cat').value, o = $('#owner')?.value || '';
    $$('#tbl tbody tr').forEach(tr => tr.hidden =
      !tr.dataset.search.includes(q) || (c && tr.dataset.cat !== c) || (o && tr.dataset.owner !== o));
  };
  ['#q', '#cat', '#owner'].forEach(s => $(s) && ($(s).oninput = filter));

  $('#upload').onclick = () => uploadDialog(users, () => render(el));
  $$('[data-dl]', el).forEach(b => b.onclick = () => download(docs.find(d => d.id === b.dataset.dl), b));
  // View: the arrows move through the documents currently visible (after search / filters)
  const visible = () => $$('#tbl tbody tr:not([hidden]) [data-view]').map(b => docs.find(d => d.id === b.dataset.view));
  $$('[data-view]', el).forEach(b => b.onclick = () => openViewer(docs.find(d => d.id === b.dataset.view), visible()));
  $$('[data-open]', el).forEach(a => a.onclick = e => { e.preventDefault(); openViewer(docs.find(d => d.id === a.dataset.open), visible()); });
  $$('[data-del]', el).forEach(b => b.onclick = async () => {
    const d = docs.find(x => x.id === b.dataset.del);
    if (!await confirmBox(`Delete "${d.title}"? This cannot be undone.`)) return;
    for (let i = 0; i < d.chunkCount; i++) await deleteDoc(doc(db, 'documents', d.id, 'chunks', String(i)));
    await deleteDoc(doc(db, 'documents', d.id));
    toast('Document deleted.'); render(el);
  });
}

function uploadDialog(users, done) {
  const admin = can('manageDocuments');
  openModal('Upload document', `
    ${admin ? `<label>Belongs to<select name="ownerUid" required>
      <option value="school">School-wide (visible to all staff)</option>
      ${users.map(u => `<option value="${u.id}">${esc(u.name)}${u.employeeId ? ' – ' + esc(u.employeeId) : ''}</option>`).join('')}
    </select></label>` : ''}
    <div class="row">
      <label>Category<select name="category">${options(DOC_CATEGORIES, admin ? 'contract' : 'certificate')}</select></label>
      <label>Expiry date <small class="muted">(optional – e.g. license, contract)</small><input type="date" name="expiryDate"></label>
    </div>
    <label>Title<input name="title" required placeholder="e.g. Teaching license 2026"></label>
    <label>Note<input name="note" placeholder="optional"></label>
    <label>File <small class="muted">(PDF, image, Word, Excel – max 10 MB)</small><input type="file" name="file" required></label>
    <div class="progress" hidden><div></div></div>`, {
    submitLabel: 'Upload',
    onSubmit: async (f, form) => {
      const file = f.get('file');
      if (!file || !file.size) { toast('Choose a file.', 'err'); return false; }
      if (file.size > MAX_SIZE) { toast('File is larger than 10 MB.', 'err'); return false; }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const chunkCount = Math.ceil(bytes.length / CHUNK);
      const ref = doc(collection(db, 'documents'));
      const ownerUid = admin ? f.get('ownerUid') : state.profile.id;
      const owner = ownerUid === state.profile.id ? state.profile : users.find(u => u.id === ownerUid);
      await setDoc(ref, {
        ownerUid, branch: ownerUid === 'school' ? '' : owner?.branch || '',
        category: f.get('category'), title: f.get('title').trim(), note: f.get('note').trim(),
        expiryDate: f.get('expiryDate'), fileName: file.name, mimeType: file.type || 'application/octet-stream',
        size: file.size, chunkCount, uploadedBy: state.profile.id, uploadedByName: state.profile.name,
        createdAt: serverTimestamp()
      });
      const bar = $('.progress', form); bar.hidden = false;
      try {
        for (let i = 0; i < chunkCount; i++) {
          await setDoc(doc(db, 'documents', ref.id, 'chunks', String(i)),
            { i, data: Bytes.fromUint8Array(bytes.subarray(i * CHUNK, (i + 1) * CHUNK)) });
          bar.firstElementChild.style.width = `${((i + 1) / chunkCount) * 100}%`;
        }
      } catch (e) {
        for (let i = 0; i < chunkCount; i++) await deleteDoc(doc(db, 'documents', ref.id, 'chunks', String(i))).catch(() => {});
        await deleteDoc(ref).catch(() => {});
        throw e;
      }
      toast('Document uploaded.'); done();
    }
  });
}

async function download(d, btn) {
  btn.disabled = true; btn.textContent = 'Loading…';
  try { downloadBlob(await fetchBlob(d), d.fileName); }
  catch (e) { toast(e.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = 'Download'; }
}
