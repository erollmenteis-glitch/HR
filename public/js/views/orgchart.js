// Organisation chart + job descriptions.
// The chart is built from a small snapshot (settings/orgchart: names, positions, departments only) so that
// every signed-in person can see it, even without permission to read the staff list. People who manage staff
// refresh the snapshot automatically when they open the Dashboard.
// Job descriptions: jobDescriptions/{id} = { title (= position), titleKm, department, reportsTo, purpose, purposeKm,
// responsibilities, responsibilitiesKm, qualifications, qualificationsKm }.
import { db, doc, getDoc, getDocs, setDoc, collection, serverTimestamp } from '../firebase.js';
import { state, can, school } from '../state.js';
import { $, $$, esc, toast, openModal, fmtDate } from '../ui.js';
import { lang, tl } from '../i18n.js';
import { printHeader, printFooter } from './settings.js';

const LEADER = /\b(school )?director\b|principal|head of school|\bceo\b|founder|owner|deputy director|vice[- ]principal/i;
const key = s => (s || '').trim().toLowerCase();
const initials = n => (n || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const ms = t => t?.toMillis?.() ?? 0;

export async function loadJDs() {
  try { return (await getDocs(collection(db, 'jobDescriptions'))).docs.map(d => ({ id: d.id, ...d.data() })); } catch { return []; }
}
export const jdFor = (jds, position) => jds.find(j => key(j.title) === key(position));

// ---- snapshot (only people who can read the staff list and manage staff write it)
export async function buildSnapshot() {
  const { loadUsers } = await import('./staff.js');
  const { loadDepartments } = await import('./departments.js');
  const [users, depts] = await Promise.all([loadUsers(), loadDepartments()]);
  const cur = users.filter(u => u.active !== false && !['resigned', 'probation_failed'].includes(u.employmentStatus));
  const p = u => ({ uid: u.id, name: u.name, position: u.position || '', branch: u.branch || '' });
  const headIds = new Set(depts.map(d => d.headUid).filter(Boolean));
  const leaders = cur.filter(u => LEADER.test(u.position || '') && !headIds.has(u.id)).map(p);
  const leaderIds = new Set(leaders.map(l => l.uid));
  const names = [...new Set([...depts.map(d => d.name), ...cur.map(u => u.department).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
  const departments = names.map(n => {
    const d = depts.find(x => key(x.name) === key(n)), head = cur.find(u => u.id === d?.headUid);
    return { name: n, head: head ? p(head) : null,
      members: cur.filter(u => key(u.department) === key(n) && u.id !== head?.id && !leaderIds.has(u.id)).map(p).sort((a, b) => a.position.localeCompare(b.position) || a.name.localeCompare(b.name)) };
  }).filter(d => d.head || d.members.length);
  const other = cur.filter(u => !u.department && !leaderIds.has(u.id) && !headIds.has(u.id)).map(p);
  if (other.length) departments.push({ name: '', head: null, members: other });
  const snap = { leaders, departments, count: cur.length, updatedAt: serverTimestamp() };
  await setDoc(doc(db, 'settings', 'orgchart'), snap);
  return { ...snap, updatedAt: new Date() };
}
export async function loadSnapshot({ refresh = false } = {}) {
  let s = null;
  try { const d = await getDoc(doc(db, 'settings', 'orgchart')); if (d.exists()) s = d.data(); } catch { /* none */ }
  const stale = !s || Date.now() - (ms(s.updatedAt) || 0) > 30000; // HR rebuilds it whenever they open the chart
  if ((refresh || stale) && can('viewStaff') && can('manageStaff')) { try { s = await buildSnapshot(); } catch (e) { console.warn(e); } }
  return s;
}

// ---- chart
function person(x, jds, cls = '') {
  const jd = jdFor(jds, x.position);
  return `<button type="button" class="org-person ${cls} ${x.uid === state.profile.id ? 'me' : ''}" data-pos="${esc(x.position)}" title="${jd ? 'Job description' : ''}">
    <span class="org-av">${esc(initials(x.name))}</span><span class="org-txt"><b data-no-i18n>${esc(x.name)}</b>
    <span class="org-pos" data-no-i18n>${esc(jd ? tl(jd) : x.position || '—')}${jd ? ' 📄' : ''}</span></span></button>`;
}
export function chartHtml(s, jds, { compact = false } = {}) {
  if (!s || !s.count) return '<p class="empty">The organisation chart is not available yet. It appears after HR has added staff.</p>';
  const groups = d => { const g = new Map(); for (const m of d.members) { const k = m.position || '—'; if (!g.has(k)) g.set(k, []); g.get(k).push(m); } return [...g]; };
  return `<div class="org ${compact ? 'org-compact' : ''}">
    <div class="org-top"><div class="org-school">${school().logo ? `<img src="${esc(school().logo)}" alt="">` : '🏫'} <b data-no-i18n>${esc(school().name)}</b></div>
      ${s.leaders.length ? `<div class="org-leaders">${s.leaders.map(l => person(l, jds, 'leader')).join('')}</div>` : ''}</div>
    <div class="org-depts">${s.departments.map(d => `<div class="org-dept">
      <div class="org-dept-name">${d.name ? `🏢 <span data-no-i18n>${esc(d.name)}</span>` : '<span>Other staff</span>'}</div>
      ${d.head ? person(d.head, jds, 'head') : ''}
      <div class="org-members">${groups(d).map(([pos, ms]) => compact && ms.length > 3
        ? `<button type="button" class="org-group" data-pos="${esc(pos)}"><b data-no-i18n>${esc(tl(jdFor(jds, pos)) || pos)}</b> <span class="badge b-gray">${ms.length}</span>${jdFor(jds, pos) ? ' 📄' : ''}</button>`
        : ms.map(m => person(m, jds)).join('')).join('')}</div>
    </div>`).join('')}</div></div>`;
}
export function bindChart(root, s, jds) {
  $$('[data-pos]', root).forEach(b => b.onclick = () => showJD(b.dataset.pos, jds, s));
}

// ---- one job description
const lines = (v) => String(v || '').split('\n').map(x => x.replace(/^[\s•\-–*]+/, '').trim()).filter(Boolean);
export function jdHtml(j) {
  const km = lang() === 'km', f = n => (km && j[n + 'Km']) || j[n] || j[n + 'Km'] || '';
  const list = n => { const l = lines(f(n)); return l.length ? `<ul class="jd-list">${l.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">—</p>'; };
  return `<div class="jd" data-no-i18n-children>
    <dl class="info-grid">
      <div><dt>Position</dt><dd data-no-i18n>${esc(tl(j))}</dd></div>
      ${j.department ? `<div><dt>Department</dt><dd data-no-i18n>${esc(j.department)}</dd></div>` : ''}
      ${j.reportsTo ? `<div><dt>Reports to</dt><dd data-no-i18n>${esc(j.reportsTo)}</dd></div>` : ''}
    </dl>
    ${f('purpose') ? `<h3>Purpose of the job</h3><p class="jd-purpose" data-no-i18n>${esc(f('purpose'))}</p>` : ''}
    <h3>Main responsibilities</h3><div data-no-i18n>${list('responsibilities')}</div>
    <h3>Qualifications and skills</h3><div data-no-i18n>${list('qualifications')}</div>
    ${j.updatedAt ? `<p class="muted small"><span>Updated</span> ${fmtDate(j.updatedAt.toDate?.() || j.updatedAt)}</p>` : ''}
  </div>`;
}
export function showJD(position, jds, s) {
  const j = jdFor(jds, position);
  const holders = s ? [...s.leaders, ...s.departments.flatMap(d => [d.head, ...d.members]).filter(Boolean)].filter(x => key(x.position) === key(position)) : [];
  const m = openModal(j ? tl(j) : position || 'Job description', `
    ${j ? jdHtml(j) : `<p class="empty">No job description has been written for this position yet.</p>`}
    ${holders.length ? `<p class="small"><b>Staff in this position</b>: <span data-no-i18n>${holders.map(h => esc(h.name)).join(', ')}</span></p>` : ''}
    ${can('manageStaff') ? `<p class="no-print"><a href="#/jobs${j ? '/' + j.id : '/new/' + encodeURIComponent(position)}" class="link" data-close>${j ? '✏️ Edit job description' : '+ Write the job description'}</a></p>` : ''}`,
  { wide: true, submitLabel: '🖨 Print', onSubmit: () => { if (j) printJD(j); return false; } });
  if (!j) $('[type=submit]', m.form).remove();
}
export function printJD(j) {
  const w = window.open('', '_blank'); if (!w) return toast('Please allow pop-ups to print.', 'err');
  const css = [...document.querySelectorAll('link[rel=stylesheet]')].map(l => `<link rel="stylesheet" href="${l.href}">`).join('');
  w.document.write(`<!doctype html><html lang="${lang()}"><head><meta charset="utf-8"><title>${esc(tl(j))}</title>${css}
    <style>body{background:#fff;padding:24px;max-width:820px;margin:auto}</style></head><body class="${lang() === 'km' ? 'lang-km' : ''}">
    <article class="form-doc">${printHeader(lang() === 'km' ? 'ការពិពណ៌នាការងារ' : 'Job description', esc(tl(j)))}${jdHtml(j)}${printFooter()}</article>
    <script>onload=()=>setTimeout(()=>print(),400)<\/script></body></html>`);
  w.document.close();
}

// ---- dashboard card and full page (#/orgchart)
export async function dashboardCard() {
  const [s, jds] = await Promise.all([loadSnapshot(), loadJDs()]);
  if (!s?.count) return null;
  const html = `<div class="card" id="org-card"><div class="card-head"><h2>🏢 Organisation chart</h2><a href="#/orgchart" class="link">Full chart →</a></div>
    <p class="muted small">Click a person to see the job description of their position.</p>${chartHtml(s, jds, { compact: true })}</div>`;
  return { html, bind: root => bindChart(root, s, jds) };
}
export async function render(el) {
  const [s, jds] = await Promise.all([loadSnapshot(), loadJDs()]);
  el.innerHTML = `<div class="page-head no-print"><h1>Organisation chart</h1><div class="btn-row" id="org-tools">
      ${can('manageStaff') ? '<button class="btn" id="org-refresh">↻ Refresh</button><a class="btn" href="#/jobs">📄 Job descriptions</a>' : ''}
      <button class="btn" onclick="window.print()">🖨 Print / PDF</button></div></div>
    <div class="card form-doc">${printHeader('Organisation chart', s?.updatedAt ? `<span>Updated</span> ${fmtDate(s.updatedAt.toDate?.() || s.updatedAt)}` : '')}
      <p class="muted small no-print">Click a person to see the job description of their position. 📄 = job description available.</p>
      ${chartHtml(s, jds)}${printFooter()}</div>`;
  bindChart(el, s, jds);
  $('#org-refresh')?.addEventListener('click', async () => { await loadSnapshot({ refresh: true }); toast('Organisation chart updated.'); render(el); });
}
