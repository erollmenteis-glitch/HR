// Announcements from HR / school management to staff, written in English and/or Khmer.
// Each person reads them in their own language (falls back to the other language if one is empty).
// Audience: everyone, one department or one branch. users/{uid}.annSeenAt marks what a person has seen.
import { db, doc, getDocs, addDoc, deleteDoc, updateDoc, collection, serverTimestamp } from '../firebase.js';
import { state, can } from '../state.js';
import { $, $$, esc, toast, openModal, confirmBox, fmtDate, errMsg } from '../ui.js';
import { lang, tl } from '../i18n.js';
import { loadDepartments } from './departments.js';
import { loadBranches } from './branches.js';
import { notifyTelegram } from '../telegram.js';

const same = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
const ms = t => t?.toMillis?.() ?? (t ? new Date(t).getTime() : 0);
const today = () => new Date().toISOString().slice(0, 10);

export async function loadAnnouncements({ all = false } = {}) {
  const s = await getDocs(collection(db, 'announcements'));
  const p = state.profile, list = s.docs.map(d => ({ id: d.id, ...d.data() }));
  return list.filter(a => all || ((!a.expiresOn || a.expiresOn >= today())
      && (a.audience === 'all' || !a.audience
        || (a.audience === 'department' && same(a.audienceValue, p.department))
        || (a.audience === 'branch' && same(a.audienceValue, p.branch)))))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || ms(b.createdAt) - ms(a.createdAt));
}
export const unseen = list => list.filter(a => ms(a.createdAt) > ms(state.profile.annSeenAt) && a.createdBy !== state.profile.id);

// For the 🔔 bell
export async function announcementAlerts() {
  try {
    const n = unseen(await loadAnnouncements()).length;
    return n ? [{ level: 'soon', text: `${n} new announcement(s).`, link: '#/announcements' }] : [];
  } catch { return []; }
}

// Turn plain text into safe HTML with clickable links and line breaks.
const linkify = s => esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
const audienceLabel = a => a.audience === 'department' ? `🏢 ${esc(a.audienceValue)}` : a.audience === 'branch' ? `🏫 ${esc(a.audienceValue)}` : '<span>Everyone</span>';

export function announcementCard(a, { manage = false, isNew = false, short = false } = {}) {
  const body = tl(a, 'body');
  const other = lang() === 'km' ? (a.titleKm ? a.title : '') : (a.title ? a.titleKm : '');
  return `<article class="ann ${a.pinned ? 'ann-pinned' : ''}" data-id="${a.id}">
    <div class="ann-head"><h3 data-no-i18n>${a.pinned ? '📌 ' : ''}${esc(tl(a))}</h3>
      ${isNew ? '<span class="badge b-blue">New</span>' : ''}</div>
    ${other && !short ? `<div class="muted small" data-no-i18n>${esc(other)}</div>` : ''}
    <div class="ann-body ${short ? 'ann-short' : ''}" data-no-i18n>${linkify(body)}</div>
    <div class="ann-meta muted small"><span data-no-i18n>${esc(a.createdByName || '')}</span> · ${fmtDate(a.createdAt?.toDate?.() || a.createdAt)} · ${audienceLabel(a)}
      ${a.expiresOn ? ` · <span>until</span> ${fmtDate(a.expiresOn)}` : ''}</div>
    ${manage ? `<div class="btn-row ann-actions no-print"><button class="btn btn-sm" data-edit="${a.id}">Edit</button>
      <button class="btn btn-sm" data-pin="${a.id}">${a.pinned ? 'Unpin' : 'Pin to top'}</button>
      <button class="btn btn-sm btn-danger-ghost" data-del="${a.id}">Delete</button></div>` : ''}
  </article>`;
}

export async function render(el) {
  const manage = can('manageAnnouncements');
  const list = await loadAnnouncements({ all: manage });
  const fresh = new Set(unseen(list).map(a => a.id));
  el.innerHTML = `
    <div class="page-head"><h1>Announcements</h1>
      ${manage ? '<div class="btn-row"><button class="btn btn-primary" id="new-ann">+ New announcement</button></div>' : ''}</div>
    ${list.length ? `<div class="ann-list">${list.map(a => announcementCard(a, { manage, isNew: fresh.has(a.id) })
        .replace('<article class="ann', `<article class="ann${a.expiresOn && a.expiresOn < today() ? ' ann-expired' : ''}`)).join('')}</div>`
      : '<div class="card empty">No announcements yet.</div>'}`;
  // mark as seen
  if (fresh.size) {
    updateDoc(doc(db, 'users', state.profile.id), { annSeenAt: serverTimestamp() }).catch(() => {});
    state.profile.annSeenAt = new Date();
    import('../notifications.js').then(m => m.refreshBell?.()).catch(() => {});
    $('.nav-badge[data-for=announcements]')?.remove();
  }
  if (!manage) return;
  $('#new-ann').onclick = () => editDialog(null, () => render(el));
  $$('[data-edit]', el).forEach(b => b.onclick = () => editDialog(list.find(a => a.id === b.dataset.edit), () => render(el)));
  $$('[data-pin]', el).forEach(b => b.onclick = async () => {
    const a = list.find(x => x.id === b.dataset.pin);
    await updateDoc(doc(db, 'announcements', a.id), { pinned: !a.pinned }); render(el);
  });
  $$('[data-del]', el).forEach(b => b.onclick = async () => {
    if (!await confirmBox('Delete this announcement?')) return;
    await deleteDoc(doc(db, 'announcements', b.dataset.del)); toast('Announcement deleted.'); render(el);
  });
}

async function editDialog(a, done) {
  const [depts, branches] = await Promise.all([loadDepartments().catch(() => []), loadBranches().catch(() => [])]);
  const m = openModal(a ? 'Edit announcement' : 'New announcement', `
    <p class="muted small">Write in English, Khmer or both. Each person sees their own language; if one language is empty they see the other.</p>
    <div class="grid-2">
      <div class="stack"><b>English</b>
        <label>Title<input name="title" value="${esc(a?.title || '')}" data-no-i18n></label>
        <label>Message<textarea name="body" rows="7" data-no-i18n>${esc(a?.body || '')}</textarea></label></div>
      <div class="stack"><b>ខ្មែរ (Khmer)</b>
        <label>Title<input name="titleKm" value="${esc(a?.titleKm || '')}" class="km-input" data-no-i18n></label>
        <label>Message<textarea name="bodyKm" rows="7" class="km-input" data-no-i18n>${esc(a?.bodyKm || '')}</textarea></label></div>
    </div>
    <div class="row">
      <label>Send to<select name="audience">
        <option value="all" ${!a || a.audience === 'all' ? 'selected' : ''}>Everyone</option>
        ${depts.length ? `<option value="department" ${a?.audience === 'department' ? 'selected' : ''}>One department</option>` : ''}
        ${branches.length ? `<option value="branch" ${a?.audience === 'branch' ? 'selected' : ''}>One branch</option>` : ''}</select></label>
      <label id="aud-dept" hidden>Department<select name="dept">${depts.map(d => `<option ${a?.audienceValue === d.name ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
      <label id="aud-branch" hidden>Branch<select name="branch">${branches.map(b => `<option ${a?.audienceValue === b.name ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
    </div>
    <div class="row">
      <label>Show until <small class="muted">(optional)</small><input type="date" name="expiresOn" value="${esc(a?.expiresOn || '')}"></label>
      <label class="check"><input type="checkbox" name="pinned" ${a?.pinned ? 'checked' : ''}> Pin to top</label>
    </div>
    <label class="check"><input type="checkbox" name="telegram" ${a ? '' : 'checked'}> Also post to the Telegram group (if Telegram is set up)</label>`, {
    wide: true, submitLabel: a ? 'Save' : 'Publish',
    onSubmit: async f => {
      const g = k => (f.get(k) || '').trim();
      if (!g('title') && !g('titleKm')) { toast('Write a title in English or Khmer.', 'err'); return false; }
      if (!g('body') && !g('bodyKm')) { toast('Write the message in English or Khmer.', 'err'); return false; }
      const audience = f.get('audience');
      const data = { title: g('title'), titleKm: g('titleKm'), body: g('body'), bodyKm: g('bodyKm'), audience,
        audienceValue: audience === 'department' ? f.get('dept') : audience === 'branch' ? f.get('branch') : '',
        expiresOn: f.get('expiresOn') || '', pinned: f.get('pinned') === 'on', updatedAt: serverTimestamp() };
      try {
        let id = a?.id;
        if (a) await updateDoc(doc(db, 'announcements', a.id), data);
        else id = (await addDoc(collection(db, 'announcements'), { ...data, createdAt: serverTimestamp(), createdBy: state.profile.id, createdByName: state.profile.name })).id;
        if (f.get('telegram') === 'on') notifyTelegram('announcement', 'announcement', { title: data.title, titleKm: data.titleKm, body: data.body, bodyKm: data.bodyKm,
          audience: data.audienceValue }, '#/announcements');
      } catch (e) { toast(errMsg(e), 'err'); return false; }
      toast(a ? 'Announcement saved.' : 'Announcement published.'); done();
    }
  });
  const sync = () => { const v = m.form.audience.value; $('#aud-dept', m.form).hidden = v !== 'department'; $('#aud-branch', m.form).hidden = v !== 'branch'; };
  m.form.audience.onchange = sync; sync();
}
