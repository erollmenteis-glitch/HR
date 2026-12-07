// Staff photos: a small square JPEG (256 px, ~20 KB) per person in staffPhotos/{uid}.
// Any element with data-photo-uid="<uid>" shows the photo (initials stay visible until it loads / when there is none).
import { db, doc, getDocs, setDoc, deleteDoc, collection, serverTimestamp } from './firebase.js';
import { state, can } from './state.js';
import { esc, toast, openModal, errMsg } from './ui.js';

let photos = null, loading = null;
export function loadPhotos(force = false) {
  if (photos && !force) return Promise.resolve(photos);
  if (loading && !force) return loading;
  loading = getDocs(collection(db, 'staffPhotos')).then(s => { photos = new Map(s.docs.map(d => [d.id, d.data().data])); return photos; })
    .catch(e => { console.warn(e); photos = new Map(); return photos; }).finally(() => { loading = null; });
  return loading;
}
export const photoOf = uid => photos?.get(uid) || '';
export const initials = name => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
// Round avatar: initials, replaced by the photo when there is one.
export const avatar = (uid, name, cls = '') => `<span class="avatar ${cls}" data-photo-uid="${esc(uid)}" aria-hidden="true">${esc(initials(name))}</span>`;

function apply(el) {
  const src = photoOf(el.dataset.photoUid);
  el.classList.toggle('has-photo', !!src);
  el.style.backgroundImage = src ? `url("${src}")` : '';
}
export function hydrate(root = document) {
  if (!photos) return loadPhotos().then(() => hydrate(root));
  root.querySelectorAll?.('[data-photo-uid]').forEach(apply);
  if (root.dataset?.photoUid) apply(root);
}
// Watch the page so photos appear in every list, chart and dialog.
let observer = null;
export function startPhotos() {
  loadPhotos().then(() => hydrate());
  if (observer) return;
  observer = new MutationObserver(ms => { if (!photos) return; for (const m of ms) m.addedNodes.forEach(n => n.nodeType === 1 && hydrate(n)); });
  observer.observe(document.body, { childList: true, subtree: true });
}
export const canEditPhoto = u => u && (u.id === state.profile?.id || can('manageStaff'));

// Make a centred square JPEG from an image file.
async function squareJpeg(file, size = 256) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('This file is not a picture.')); i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}

// Dialog: choose / change / remove a person's photo. u = { id, name }.
export function photoDialog(u, done = () => {}) {
  let data = photoOf(u.id);
  const m = openModal(`Photo – ${u.name}`, `
    <div class="photo-edit">
      <span class="avatar avatar-xl" id="ph-prev">${esc(initials(u.name))}</span>
      <div class="stack">
        <label>Choose a picture <small class="muted">(JPG or PNG – it is cut to a square)</small><input type="file" accept="image/*" id="ph-file"></label>
        <button type="button" class="btn btn-sm btn-danger-ghost" id="ph-rm">Remove photo</button>
      </div>
    </div>`, {
    submitLabel: 'Save photo',
    onSubmit: async () => {
      try {
        if (data) await setDoc(doc(db, 'staffPhotos', u.id), { data, uid: u.id, updatedAt: serverTimestamp(), by: state.profile.id });
        else await deleteDoc(doc(db, 'staffPhotos', u.id));
      } catch (e) { toast(errMsg(e), 'err'); return false; }
      if (!photos) photos = new Map();
      if (data) photos.set(u.id, data); else photos.delete(u.id);
      hydrate(); toast(data ? 'Photo saved.' : 'Photo removed.'); done();
    }
  });
  const prev = m.form.querySelector('#ph-prev');
  const show = () => { prev.classList.toggle('has-photo', !!data); prev.style.backgroundImage = data ? `url("${data}")` : ''; };
  show();
  m.form.querySelector('#ph-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { data = await squareJpeg(f); show(); } catch (err) { toast(err.message, 'err'); }
  };
  m.form.querySelector('#ph-rm').onclick = () => { data = ''; m.form.querySelector('#ph-file').value = ''; show(); };
}
