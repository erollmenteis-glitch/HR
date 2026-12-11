// Terms & conditions + staff orientation files, accepted at first sign-in.
// settings/terms: { enabled, version, title, text, requireOpen }. Orientation files are school-wide
// HR documents with category "orientation". users/{uid}.termsAcceptedVersion records acceptance;
// raising the version asks everyone to accept again.
import { db, auth, signOut, doc, getDoc, getDocs, setDoc, updateDoc, collection, query, where, serverTimestamp } from './firebase.js';
import { state, can, school } from './state.js';
import { $, $$, esc, toast, openModal, fmtDate, fmtSize, errMsg } from './ui.js';
import { logoImg } from './views/settings.js';
import { lang } from './i18n.js';
import { brWhere } from './scope.js';

export const DEFAULT_TERMS = `1. I will keep staff and student information confidential and use this HR system only for school work.
2. I will not share my password or let another person sign in with my account.
3. I will follow the school's policies, code of conduct and child-protection rules.
4. The information I give in this system (profile, self-assessment, documents) is true and complete.
5. I understand that my performance will be reviewed through monthly KPIs and a yearly evaluation.
6. I have read the staff orientation documents and will ask HR if anything is unclear.`;

export async function loadTerms() {
  try { const s = await getDoc(doc(db, 'settings', 'terms')); return s.exists() ? s.data() : {}; }
  catch { return {}; }
}
export async function orientationFiles() {
  try {
    const s = await getDocs(query(collection(db, 'documents'), where('ownerUid', '==', 'school')));
    return s.docs.map(d => ({ id: d.id, ...d.data() })).filter(d => d.category === 'orientation')
      .sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  } catch { return []; }
}
const needs = (t, p) => !!t.enabled && Number(p.termsAcceptedVersion || 0) < Number(t.version || 1);

// Called after sign-in. Shows the acceptance page and resolves when the person has accepted (or nothing is needed).
export async function termsGate() {
  const t = await loadTerms();
  if (!needs(t, state.profile)) return;
  const files = await orientationFiles();
  await new Promise(resolve => renderGate(t, files, resolve));
}

function renderGate(t, files, done) {
  const opened = new Set(state.profile.orientationViewed || []);
  const again = Number(state.profile.termsAcceptedVersion || 0) > 0;
  $('#app').innerHTML = `
    <div class="terms-page">
      <div class="terms-card card">
        <div class="terms-top"><div class="brand">${logoImg('logo-sm') || '🏫'} <span>${esc(school().name)}</span></div>
          <div class="btn-row"><button class="btn btn-ghost btn-sm lang-btn" id="lang" type="button" data-no-i18n>${lang() === 'km' ? 'EN' : 'ខ្មែរ'}</button>
          <button class="btn btn-ghost btn-sm" id="t-out">Sign out</button></div></div>
        <h1>${esc(t.title || 'Terms and conditions')}</h1>
        <p class="muted">${again ? 'The terms and conditions have been updated. Please read and accept them again to continue.'
          : `<span>Welcome,</span> <b data-no-i18n>${esc(state.profile.name)}</b>! <span>Before you start, please read the staff orientation and accept the terms and conditions.</span>`}</p>
        ${files.length ? `<section><h2>📘 Staff orientation</h2>
          ${t.requireOpen !== false ? '<p class="muted small">Open each file to continue. ✓ shows the files you have opened.</p>' : ''}
          <ul class="orient-list">${files.map(f => `<li><button type="button" class="orient-item" data-f="${f.id}">
            <span class="o-check">${opened.has(f.id) ? '✓' : '○'}</span><span class="o-title" data-no-i18n>${esc(f.title || f.fileName)}</span>
            <span class="muted small" data-no-i18n>${esc(f.fileName || '')} · ${fmtSize(f.size || 0)}</span></button></li>`).join('')}</ul></section>` : ''}
        <section><h2>📜 ${esc(t.title || 'Terms and conditions')}</h2>
          <div class="terms-text" data-no-i18n>${esc(t.text || DEFAULT_TERMS)}</div></section>
        <label class="check terms-agree"><input type="checkbox" id="t-agree"> <span>I have read the staff orientation and I agree to the terms and conditions.</span></label>
        <div class="btn-row terms-actions"><button class="btn btn-primary" id="t-accept" disabled>Accept and continue</button></div>
        <p class="muted small" id="t-hint"></p>
      </div>
    </div>`;
  const must = () => t.requireOpen === false ? [] : files.filter(f => !opened.has(f.id));
  const sync = () => {
    const left = must();
    $('#t-accept').disabled = !$('#t-agree').checked || left.length > 0;
    $('#t-hint').textContent = left.length ? `Please open: ${left.map(f => f.title || f.fileName).join(', ')}` : '';
    $$('.orient-item').forEach(b => { const ok = opened.has(b.dataset.f); b.classList.toggle('done', ok); $('.o-check', b).textContent = ok ? '✓' : '○'; });
  };
  $('#t-agree').onchange = sync;
  $('#t-out').onclick = () => signOut(auth);
  $$('.orient-item').forEach(b => b.onclick = async () => {
    const f = files.find(x => x.id === b.dataset.f);
    const { openViewer } = await import('./views/doc-viewer.js');
    openViewer(f, files); opened.add(f.id); sync();
  });
  $('#t-accept').onclick = async () => {
    try {
      const data = { termsAcceptedVersion: Number(t.version || 1), termsAcceptedAt: serverTimestamp(), orientationViewed: [...opened] };
      await updateDoc(doc(db, 'users', state.profile.id), data);
      Object.assign(state.profile, data, { termsAcceptedAt: new Date() });
      toast('Thank you. Welcome to the HR system!'); done();
    } catch (e) { toast(errMsg(e), 'err'); }
  };
  sync();
}

// ---- Profile: show what the person accepted
export async function profileTermsLine(p) {
  const t = await loadTerms();
  if (!t.enabled && !p.termsAcceptedVersion) return '';
  const at = p.termsAcceptedAt?.toDate ? p.termsAcceptedAt.toDate() : p.termsAcceptedAt;
  return `<div><dt>Terms and conditions</dt><dd>${p.termsAcceptedVersion ? `<span>Accepted</span> ${fmtDate(at)}` : '<span>Not accepted yet</span>'}
    <button type="button" class="btn btn-sm btn-ghost" id="view-terms">View</button></dd></div>`;
}
export async function showTerms() {
  const [t, files] = await Promise.all([loadTerms(), orientationFiles()]);
  const m = openModal(t.title || 'Terms and conditions', `
    ${files.length ? `<h3>Staff orientation</h3><ul class="orient-list">${files.map(f => `<li><button type="button" class="orient-item" data-f="${f.id}"><span>📘</span><span data-no-i18n>${esc(f.title || f.fileName)}</span></button></li>`).join('')}</ul>` : ''}
    <div class="terms-text" data-no-i18n>${esc(t.text || DEFAULT_TERMS)}</div>`, { submitLabel: 'Close', onSubmit: () => {} });
  $$('.orient-item', m.form).forEach(b => b.onclick = async () => { const { openViewer } = await import('./views/doc-viewer.js'); openViewer(files.find(x => x.id === b.dataset.f), files); });
}

// ---- School Settings card
export async function renderTermsSettings(el) {
  const [t, files] = await Promise.all([loadTerms(), orientationFiles()]);
  let users = [];
  try { users = (await getDocs(query(collection(db, 'users'), ...brWhere()))).docs.map(d => ({ id: d.id, ...d.data() })).filter(u => u.active && !u.system); } catch { /* no viewStaff */ }
  const v = Number(t.version || 1);
  const accepted = users.filter(u => Number(u.termsAcceptedVersion || 0) >= v), pending = users.filter(u => Number(u.termsAcceptedVersion || 0) < v);
  el.innerHTML = `
    <form class="card stack" id="terms-form">
      <div class="card-head"><h2>📜 Terms and conditions &amp; staff orientation</h2>${t.enabled ? `<span class="badge b-green">On · <span>version</span> ${v}</span>` : '<span class="badge b-gray">Off</span>'}</div>
      <p class="muted small">When this is on, every staff member must open the orientation files and accept the terms the first time they sign in.</p>
      <label class="check"><input type="checkbox" name="enabled" ${t.enabled ? 'checked' : ''}> Ask staff to accept the terms and conditions at sign-in</label>
      <label>Title<input name="title" value="${esc(t.title || 'Terms and conditions')}" data-no-i18n></label>
      <label>Terms and conditions text<textarea name="text" rows="10" data-no-i18n>${esc(t.text || DEFAULT_TERMS)}</textarea></label>
      <div><b>Staff orientation files</b> <span class="muted small">(<span>school-wide files in</span> <a href="#/documents">HR Documents</a> <span>with the category</span> "Staff orientation")</span>
        ${files.length ? `<ul class="orient-mini">${files.map(f => `<li data-no-i18n>📘 ${esc(f.title || f.fileName)} <span class="muted small">${esc(f.fileName || '')}</span></li>`).join('')}</ul>`
          : '<p class="note err-note">No orientation file yet. Upload one in HR Documents: Owner "School-wide", Category "Staff orientation".</p>'}</div>
      <label class="check"><input type="checkbox" name="requireOpen" ${t.requireOpen === false ? '' : 'checked'}> Staff must open every orientation file before accepting</label>
      ${t.enabled && users.length ? `<details><summary><b>${accepted.length}</b> / ${users.length} <span>active staff have accepted</span>${pending.length ? ` · <span class="warn-text">${pending.length} <span>not yet</span></span>` : ''}</summary>
        <div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Department</th><th>Accepted</th></tr></thead><tbody>
          ${users.sort((a, b) => (a.name || '').localeCompare(b.name || '')).map(u => { const ok = Number(u.termsAcceptedVersion || 0) >= v; const at = u.termsAcceptedAt?.toDate?.();
            return `<tr><td data-no-i18n>${esc(u.name)}</td><td>${esc(u.department || '-')}</td><td>${ok ? `<span class="badge b-green">✓ ${fmtDate(at)}</span>` : '<span class="badge b-amber">Not yet</span>'}</td></tr>`; }).join('')}
        </tbody></table></div></details>` : ''}
      <div class="btn-row">
        ${t.enabled ? '<button type="button" class="btn" id="terms-again" title="Use after changing the terms">Ask everyone to accept again</button>' : ''}
        <button type="button" class="btn" id="terms-preview">Preview</button>
        <button class="btn btn-primary">Save terms</button></div>
    </form>`;
  const f = $('#terms-form', el);
  const read = () => ({ enabled: f.enabled.checked, title: f.title.value.trim() || 'Terms and conditions', text: f.text.value.trim(), requireOpen: f.requireOpen.checked });
  const save = async version => {
    const data = read();
    if (data.enabled && !data.text) return toast('Please write the terms and conditions.', 'err');
    try {
      await setDoc(doc(db, 'settings', 'terms'), { ...data, version, updatedAt: serverTimestamp(), updatedBy: state.profile.name });
      // The person saving has obviously read them.
      if (data.enabled) await updateDoc(doc(db, 'users', state.profile.id), { termsAcceptedVersion: version, termsAcceptedAt: serverTimestamp() });
      toast(version > v ? 'Everyone will be asked to accept the terms again at their next sign-in.' : 'Terms saved.'); renderTermsSettings(el);
    } catch (e) { toast(errMsg(e), 'err'); }
  };
  f.onsubmit = e => { e.preventDefault(); save(v); };
  $('#terms-again', el)?.addEventListener('click', async () => {
    const { confirmBox } = await import('./ui.js');
    if (await confirmBox('Ask every staff member to read and accept the terms again at their next sign-in?')) save(v + 1);
  });
  $('#terms-preview', el).onclick = () => {
    const d = read();
    openModal(d.title, `${files.length ? `<p><b>Staff orientation</b>: <span data-no-i18n>${files.map(x => esc(x.title || x.fileName)).join(', ')}</span></p>` : ''}
      <div class="terms-text" data-no-i18n>${esc(d.text)}</div>
      <label class="check"><input type="checkbox" disabled> I have read the staff orientation and I agree to the terms and conditions.</label>`, { submitLabel: 'Close', onSubmit: () => {} });
  };
}
