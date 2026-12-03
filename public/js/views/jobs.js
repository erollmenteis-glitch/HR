// Settings → Job descriptions (people who manage staff). One job description per position title.
import { db, doc, addDoc, setDoc, deleteDoc, collection, serverTimestamp } from '../firebase.js';
import { can } from '../state.js';
import { $, $$, esc, toast, confirmBox, errMsg } from '../ui.js';
import { tl } from '../i18n.js';
import { POSITIONS } from '../defaults.js';
import { loadJDs, loadSnapshot, jdHtml, printJD } from './orgchart.js';

const key = s => (s || '').trim().toLowerCase();

export async function render(el, id, prefill) {
  if (!can('manageStaff')) { el.innerHTML = '<div class="card empty">Only HR can edit job descriptions.</div>'; return; }
  const [jds, s] = await Promise.all([loadJDs(), loadSnapshot()]);
  if (id) return editor(el, id === 'new' ? null : jds.find(j => j.id === id), jds, s, decodeURIComponent(prefill || ''));
  const people = s ? [...s.leaders, ...s.departments.flatMap(d => [d.head, ...d.members]).filter(Boolean)] : [];
  const inUse = [...new Set(people.map(p => p.position).filter(Boolean))];
  const missing = inUse.filter(p => !jds.some(j => key(j.title) === key(p))).sort();
  const count = pos => people.filter(p => key(p.position) === key(pos)).length;
  el.innerHTML = `
    <div class="page-head"><h1>Job descriptions</h1><div class="btn-row"><a class="btn" href="#/orgchart">🏢 Organisation chart</a><a class="btn btn-primary" href="#/jobs/new">+ New job description</a></div></div>
    <p class="muted">Write one job description per position. Staff see it on the organisation chart and on their profile, in English or Khmer.</p>
    ${missing.length ? `<div class="card"><h2>Positions without a job description</h2><div class="chips">${missing.map(p =>
      `<a class="chip" href="#/jobs/new/${encodeURIComponent(p)}" data-no-i18n>+ ${esc(p)} <span class="muted">(${count(p)})</span></a>`).join('')}</div></div>` : ''}
    <div class="card">${jds.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Position</th><th>Department</th><th>Reports to</th><th class="num">Staff</th><th></th></tr></thead><tbody>
      ${jds.sort((a, b) => a.title.localeCompare(b.title)).map(j => `<tr><td data-no-i18n><b>${esc(j.title)}</b>${j.titleKm ? `<div class="muted small">${esc(j.titleKm)}</div>` : ''}</td>
        <td data-no-i18n>${esc(j.department || '-')}</td><td data-no-i18n>${esc(j.reportsTo || '-')}</td><td class="num">${count(j.title)}</td>
        <td class="nowrap"><a class="btn btn-sm" href="#/jobs/${j.id}">Edit</a> <button class="btn btn-sm" data-print="${j.id}">🖨</button>
          <button class="btn btn-sm btn-danger-ghost" data-del="${j.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>`
      : '<p class="empty">No job descriptions yet.</p>'}</div>`;
  $$('[data-print]', el).forEach(b => b.onclick = () => printJD(jds.find(j => j.id === b.dataset.print)));
  $$('[data-del]', el).forEach(b => b.onclick = async () => {
    if (!await confirmBox('Delete this job description?')) return;
    await deleteDoc(doc(db, 'jobDescriptions', b.dataset.del)); toast('Job description deleted.'); render(el);
  });
}

function editor(el, j, jds, s, prefill) {
  const v = n => esc(j?.[n] ?? '');
  const depts = s ? s.departments.map(d => d.name).filter(Boolean) : [];
  const pair = (n, label, rows, hint = '') => `<div class="grid-2">
      <label>${label} <small class="muted">(English${hint})</small><textarea name="${n}" rows="${rows}" data-no-i18n>${v(n)}</textarea></label>
      <label>${label} <small class="muted">(ខ្មែរ${hint})</small><textarea name="${n}Km" rows="${rows}" class="km-input" data-no-i18n>${v(n + 'Km')}</textarea></label></div>`;
  el.innerHTML = `
    <div class="page-head"><a href="#/jobs" class="link">← Job descriptions</a></div>
    <form class="card stack" id="jd-form">
      <h2>${j ? 'Edit job description' : 'New job description'}</h2>
      <div class="row">
        <label>Position <small class="muted">(exactly as in the staff profiles)</small><input name="title" list="dl-pos" required value="${esc(j?.title || prefill)}" data-no-i18n>
          <datalist id="dl-pos">${[...new Set([...POSITIONS, ...(s ? [...s.leaders, ...s.departments.flatMap(d => [d.head, ...d.members]).filter(Boolean)].map(p => p.position) : [])].filter(Boolean))].sort().map(p => `<option value="${esc(p)}">`).join('')}</datalist></label>
        <label>Position (Khmer)<input name="titleKm" value="${v('titleKm')}" class="km-input" data-no-i18n></label>
      </div>
      <div class="row">
        <label>Department<input name="department" list="dl-dep" value="${v('department')}" data-no-i18n><datalist id="dl-dep">${depts.map(d => `<option value="${esc(d)}">`).join('')}</datalist></label>
        <label>Reports to<input name="reportsTo" value="${v('reportsTo')}" placeholder="e.g. School Director" data-no-i18n></label>
      </div>
      ${pair('purpose', 'Purpose of the job', 3)}
      ${pair('responsibilities', 'Main responsibilities', 8, ', one per line')}
      ${pair('qualifications', 'Qualifications and skills', 5, ', one per line')}
      <div class="btn-row"><button type="button" class="btn" id="jd-preview">Preview</button><button class="btn btn-primary">Save</button></div>
    </form><div class="card" id="jd-pv" hidden></div>`;
  const f = $('#jd-form');
  const read = () => Object.fromEntries(['title', 'titleKm', 'department', 'reportsTo', 'purpose', 'purposeKm', 'responsibilities', 'responsibilitiesKm', 'qualifications', 'qualificationsKm']
    .map(n => [n, f[n].value.trim()]));
  $('#jd-preview').onclick = () => { $('#jd-pv').hidden = false; $('#jd-pv').innerHTML = jdHtml(read()); };
  f.onsubmit = async e => {
    e.preventDefault();
    const d = read();
    if (!d.title) return toast('Please enter the position.', 'err');
    if (jds.some(x => x.id !== j?.id && key(x.title) === key(d.title))) return toast('There is already a job description for this position.', 'err');
    try {
      if (j) await setDoc(doc(db, 'jobDescriptions', j.id), { ...d, updatedAt: serverTimestamp() });
      else await addDoc(collection(db, 'jobDescriptions'), { ...d, updatedAt: serverTimestamp() });
    } catch (err) { return toast(errMsg(err), 'err'); }
    toast('Job description saved.'); location.hash = '#/jobs';
  };
}
