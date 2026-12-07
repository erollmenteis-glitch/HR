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
import { allBranches, myBranch } from '../scope.js';

const LEADER = /\b(school )?director\b|principal|head of school|\bceo\b|founder|owner|deputy director|vice[- ]principal/i;
const key = s => (s || '').trim().toLowerCase();
const initials = n => (n || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const ms = t => t?.toMillis?.() ?? 0;

// ---- position levels: settings/positionLevels = { levels: [{ n, name, nameKm }], positions: { 'science teacher': 4, … } }
export const DEFAULT_LEVELS = [
  { n: 1, name: 'Executive', nameKm: 'ថ្នាក់ដឹកនាំកំពូល' }, { n: 2, name: 'Senior leadership', nameKm: 'ថ្នាក់ដឹកនាំជាន់ខ្ពស់' },
  { n: 3, name: 'Middle management', nameKm: 'ថ្នាក់គ្រប់គ្រងកណ្តាល' }, { n: 4, name: 'Teaching & professional staff', nameKm: 'គ្រូ និងបុគ្គលិកជំនាញ' },
  { n: 5, name: 'Support staff', nameKm: 'បុគ្គលិកគាំទ្រ' }];
// Suggested level from the position name, used until HR sets one.
export function guessLevel(pos, max = 5) {
  const p = (pos || '').toLowerCase();
  const n = /deputy|vice|assistant (director|principal)/.test(p) ? 2 : /director|owner|founder|\bceo\b|chair|board/.test(p) ? 1
    : /principal|head of school/.test(p) ? 2 : /head of|coordinator|manager|supervisor|chief|\blead/.test(p) ? 3
    : /driver|cleaner|security|guard|janitor|gardener|cook|maid|nanny|helper|receptionist|assistant|clerk/.test(p) ? 5 : 4;
  return Math.min(n, max);
}
export async function loadLevels() {
  let d = {};
  try { const s = await getDoc(doc(db, 'settings', 'positionLevels')); if (s.exists()) d = s.data(); } catch { /* defaults */ }
  return { levels: d.levels?.length ? d.levels : DEFAULT_LEVELS, positions: d.positions || {}, auto: d.auto || {} };
}
// Give every position that has no level yet the suggested level and save it (marked "auto" until HR checks it).
export async function fillSuggestedLevels(positionNames, lv) {
  lv ||= await loadLevels();
  const max = Math.max(...lv.levels.map(l => l.n)), add = {};
  for (const p of positionNames) { const k = key(p); if (k && lv.positions[k] == null && add[k] == null) add[k] = guessLevel(p, max); }
  if (!Object.keys(add).length || !can('manageStaff')) return lv;
  const positions = { ...lv.positions, ...add }, auto = { ...lv.auto, ...Object.fromEntries(Object.keys(add).map(k => [k, true])) };
  try { await setDoc(doc(db, 'settings', 'positionLevels'), { levels: lv.levels, positions, auto, updatedAt: serverTimestamp() }); }
  catch (e) { console.warn(e); return lv; }
  return { ...lv, positions, auto };
}
export function levelOf(lv, position) {
  const set = lv.positions[key(position)];
  return set ?? guessLevel(position, Math.max(...lv.levels.map(l => l.n)));
}
export const levelName = l => l ? `${l.n}. ${lang() === 'km' && l.nameKm ? l.nameKm : l.name}` : '';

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
  const p = u => ({ uid: u.id, name: u.name, position: u.position || '', department: u.department || '', branch: u.branch || '' });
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
  // new positions get their suggested level straight away
  await fillSuggestedLevels(cur.map(u => u.position).filter(Boolean)).catch(e => console.warn(e));
  return { ...snap, updatedAt: new Date() };
}
export async function loadSnapshot({ refresh = false } = {}) {
  let s = null;
  try { const d = await getDoc(doc(db, 'settings', 'orgchart')); if (d.exists()) s = d.data(); } catch { /* none */ }
  const stale = !s || Date.now() - (ms(s.updatedAt) || 0) > 30000; // HR rebuilds it whenever they open the chart
  // only whole-school HR rebuilds it; everyone else sees only their own branch
  if ((refresh || stale) && can('viewStaff') && can('manageStaff') && allBranches()) { try { s = await buildSnapshot(); } catch (e) { console.warn(e); } }
  return allBranches() ? s : filterSnap(s, myBranch(), true);
}

// ---- chart
function person(x, jds, cls = '') {
  const jd = jdFor(jds, x.position);
  return `<button type="button" class="org-person ${cls} ${x.uid === state.profile.id ? 'me' : ''}" data-pos="${esc(x.position)}" title="${jd ? 'Job description' : ''}">
    <span class="org-av" data-photo-uid="${esc(x.uid || '')}">${esc(initials(x.name))}</span><span class="org-txt"><b data-no-i18n>${esc(x.name)}</b>
    <span class="org-pos" data-no-i18n>${esc(jd ? tl(jd) : x.position || '—')}${jd ? ' 📄' : ''}</span></span></button>`;
}
export function chartHtml(s, jds, { compact = false, lv = null } = {}) {
  if (!s || !s.count) return '<p class="empty">The organisation chart is not available yet. It appears after HR has added staff.</p>';
  lv ||= { levels: DEFAULT_LEVELS, positions: {}, auto: {} };
  const L = x => levelOf(lv, x.position);
  const byLevel = (a, b) => L(a) - L(b) || (a.position || '').localeCompare(b.position || '') || a.name.localeCompare(b.name);
  const lvlName = n => { const l = lv.levels.find(x => x.n === n); return l ? (lang() === 'km' && l.nameKm ? l.nameKm : l.name) : `Level ${n}`; };
  // departments with the highest level (smallest number) first
  const top = d => Math.min(...[d.head, ...d.members].filter(Boolean).map(L), 99);
  const depts = [...s.departments].sort((a, b) => (a.name ? 0 : 1) - (b.name ? 0 : 1) || top(a) - top(b) || a.name.localeCompare(b.name));
  const members = d => {
    const ms = [...d.members].sort(byLevel), out = [];
    let cur = null;
    for (const [pos, g] of [...ms.reduce((m, x) => { const k = (x.position || '—') + '|' + L(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); return m; }, new Map())]) {
      const n = L(g[0]);
      if (n !== cur) { out.push(`<div class="org-lvl-sep"><span class="lvl-n">${n}</span><span data-no-i18n>${esc(lvlName(n))}</span></div>`); cur = n; }
      const position = pos.split('|')[0];
      out.push(compact && g.length > 3
        ? `<button type="button" class="org-group" data-pos="${esc(position)}"><b data-no-i18n>${esc(tl(jdFor(jds, position)) || position)}</b> <span class="badge b-gray">${g.length}</span>${jdFor(jds, position) ? ' 📄' : ''}</button>`
        : g.map(m => person(m, jds)).join(''));
    }
    return out.join('');
  };
  const headTag = x => x ? person(x, jds, 'head').replace('<span class="org-txt">', `<span class="lvl-n lvl-mini" title="${esc(lvlName(L(x)))}">${L(x)}</span><span class="org-txt">`) : '';
  return `<div class="org ${compact ? 'org-compact' : ''}">
    <div class="org-top"><div class="org-school">${school().logo ? `<img src="${esc(school().logo)}" alt="">` : '🏫'} <b data-no-i18n>${esc(school().name)}</b></div>
      ${s.leaders.length ? `<div class="org-leaders">${[...s.leaders].sort(byLevel).map(l => person(l, jds, 'leader').replace('<span class="org-txt">', `<span class="lvl-n lvl-mini" title="${esc(lvlName(L(l)))}">${L(l)}</span><span class="org-txt">`)).join('')}</div>` : ''}</div>
    <div class="org-depts">${depts.map(d => `<div class="org-dept">
      <div class="org-dept-name">${d.name ? `<button type="button" class="link org-dept-link" data-dept-jd="${esc(d.name)}" title="Job descriptions of this department">🏢 <span data-no-i18n>${esc(d.name)}</span> 📄</button>` : '<span>Other staff</span>'}</div>
      ${headTag(d.head)}
      <div class="org-members">${members(d)}</div>
    </div>`).join('')}</div></div>`;
}
// Everyone in the snapshot, with their department.
const everyone = s => [...s.leaders, ...s.departments.flatMap(d => [d.head, ...d.members.map(m => ({ ...m, department: m.department || d.name }))]).filter(Boolean)]
  .map(x => ({ ...x, department: x.department || s.departments.find(d => d.head?.uid === x.uid)?.name || '' }));
export const branchesOf = s => s ? [...new Set(everyone(s).map(x => x.branch).filter(Boolean))].sort() : [];
// Only the people of one branch ('' = all branches).
export function filterSnap(s, branch, strict = false) {
  if (!s || (!branch && !strict)) return s;
  const ok = x => x && (x.branch || '') === branch;
  const departments = s.departments.map(d => ({ ...d, head: ok(d.head) ? d.head : null, members: d.members.filter(ok) })).filter(d => d.head || d.members.length);
  const leaders = s.leaders.filter(ok);
  return { ...s, leaders, departments, count: leaders.length + departments.reduce((n, d) => n + (d.head ? 1 : 0) + d.members.length, 0) };
}
// One column per branch, people ordered by position level.
export function branchChartHtml(s, jds, lv) {
  if (!s || !s.count) return chartHtml(s, jds);
  const L = x => levelOf(lv, x.position);
  const lvlName = n => { const l = lv.levels.find(x => x.n === n); return l ? (lang() === 'km' && l.nameKm ? l.nameKm : l.name) : `Level ${n}`; };
  const all = everyone(s), names = [...new Set(all.map(x => x.branch || ''))].sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b));
  const col = people => {
    const out = []; let cur = null;
    for (const x of people.sort((a, b) => L(a) - L(b) || (a.position || '').localeCompare(b.position || '') || a.name.localeCompare(b.name))) {
      if (L(x) !== cur) { cur = L(x); out.push(`<div class="org-lvl-sep"><span class="lvl-n">${cur}</span><span data-no-i18n>${esc(lvlName(cur))}</span></div>`); }
      out.push(person(x, jds).replace('</span></span></button>', `</span>${x.department ? `<span class="org-dept-tag" data-no-i18n>${esc(x.department)}</span>` : ''}</span></button>`));
    }
    return out.join('');
  };
  return `<div class="org org-branches"><div class="org-top"><div class="org-school">${school().logo ? `<img src="${esc(school().logo)}" alt="">` : '🏫'} <b data-no-i18n>${esc(school().name)}</b></div></div>
    <div class="org-depts">${names.map(b => { const ppl = all.filter(x => (x.branch || '') === b);
      return `<div class="org-dept org-branch"><div class="org-dept-name">${b ? `🏫 <span data-no-i18n>${esc(b)}</span>` : '<span>No branch</span>'} <span class="muted small">(${ppl.length})</span></div>
        <div class="org-members">${col(ppl)}</div></div>`; }).join('')}</div></div>`;
}

export function levelChartHtml(s, jds, lv) {
  if (!s || !s.count) return chartHtml(s, jds);
  const all = [...s.leaders, ...s.departments.flatMap(d => [d.head, ...d.members.map(m => ({ ...m, department: m.department || d.name }))]).filter(Boolean)]
    .map(x => ({ ...x, department: x.department || s.departments.find(d => d.head?.uid === x.uid)?.name || '' }));
  const byLevel = new Map();
  for (const x of all) { const n = levelOf(lv, x.position); if (!byLevel.has(n)) byLevel.set(n, []); byLevel.get(n).push(x); }
  const levels = [...lv.levels].sort((a, b) => a.n - b.n);
  for (const n of byLevel.keys()) if (!levels.some(l => l.n === n)) levels.push({ n, name: `Level ${n}` });
  const band = l => {
    const ppl = (byLevel.get(l.n) || []).sort((a, b) => a.position.localeCompare(b.position) || a.name.localeCompare(b.name));
    if (!ppl.length) return '';
    const groups = new Map(); for (const x of ppl) { const k = x.position || '—'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
    return `<div class="lvl-band"><div class="lvl-label"><span class="lvl-n">${l.n}</span><span data-no-i18n>${esc(lang() === 'km' && l.nameKm ? l.nameKm : l.name)}</span> <span class="muted small">(${ppl.length})</span></div>
      <div class="lvl-people">${[...groups].map(([pos, g]) => g.length > 4
        ? `<button type="button" class="org-group lvl-group" data-pos="${esc(pos)}"><b data-no-i18n>${esc(tl(jdFor(jds, pos)) || pos)}</b> <span class="badge b-gray">${g.length}</span>${jdFor(jds, pos) ? ' 📄' : ''}</button>`
        : g.map(x => person(x, jds, x.department ? 'with-dept' : '').replace('</span></span></button>', `</span>${x.department ? `<span class="org-dept-tag" data-no-i18n>${esc(x.department)}</span>` : ''}</span></button>`)).join('')).join('')}</div></div>`;
  };
  return `<div class="org org-levels"><div class="org-top"><div class="org-school">${school().logo ? `<img src="${esc(school().logo)}" alt="">` : '🏫'} <b data-no-i18n>${esc(school().name)}</b></div></div>
    ${levels.map(band).join('')}</div>`;
}

export function bindChart(root, s, jds) {
  $$('[data-pos]', root).forEach(b => b.onclick = () => showJD(b.dataset.pos, jds, s));
  $$('[data-dept-jd]', root).forEach(b => b.onclick = () => showDeptJDs(b.dataset.deptJd, jds, s));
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
export async function showJD(position, jds, s) {
  const j = jdFor(jds, position), lv = await loadLevels(), L = lv.levels.find(l => l.n === levelOf(lv, position));
  const holders = s ? [...s.leaders, ...s.departments.flatMap(d => [d.head, ...d.members]).filter(Boolean)].filter(x => key(x.position) === key(position)) : [];
  const m = openModal(j ? tl(j) : position || 'Job description', `
    ${L ? `<p class="lvl-line"><span class="lvl-n">${L.n}</span> <span>Position level</span>: <b data-no-i18n>${esc(levelName(L).replace(/^\d+\. /, ''))}</b></p>` : ''}
    ${j ? jdHtml(j) : `<p class="empty">No job description has been written for this position yet.</p>`}
    ${holders.length ? `<p class="small"><b>Staff in this position</b>: <span data-no-i18n>${holders.map(h => esc(h.name)).join(', ')}</span></p>` : ''}
    ${can('manageStaff') ? `<p class="no-print"><a href="#/jobs${j ? '/' + j.id : '/new/' + encodeURIComponent(position)}" class="link" data-close>${j ? '✏️ Edit job description' : '+ Write the job description'}</a></p>` : ''}`,
  { wide: true, submitLabel: '🖨 Print', onSubmit: () => { if (j) printJD(j); return false; } });
  if (!j) $('[type=submit]', m.form).remove();
}
// Several job descriptions in one printout (e.g. a whole department), one per page.
export function printJDs(list, dept = '') {
  if (!list.length) return;
  const w = window.open('', '_blank'); if (!w) return toast('Please allow pop-ups to print.', 'err');
  const css = [...document.querySelectorAll('link[rel=stylesheet]')].map(l => `<link rel="stylesheet" href="${l.href}">`).join('');
  const t = lang() === 'km' ? 'ការពិពណ៌នាការងារ' : 'Job description';
  w.document.write(`<!doctype html><html lang="${lang()}"><head><meta charset="utf-8"><title>${esc(t)} – ${esc(dept)}</title>${css}
    <style>body{background:#fff;padding:24px;max-width:820px;margin:auto}.form-doc{page-break-after:always;margin-bottom:28px}</style></head><body class="${lang() === 'km' ? 'lang-km' : ''}">
    ${list.map(j => `<article class="form-doc">${printHeader(t, `${esc(tl(j))}${dept ? ` · ${esc(dept)}` : ''}`)}${jdHtml(j)}${printFooter()}</article>`).join('')}
    <script>onload=()=>setTimeout(()=>print(),400)<\/script></body></html>`);
  w.document.close();
}
// A department's job descriptions (click on a department name on the chart).
export function showDeptJDs(dept, jds, s) {
  const people = s ? [...s.leaders, ...s.departments.flatMap(d => [d.head, ...d.members.map(m => ({ ...m, department: m.department || d.name }))]).filter(Boolean)] : [];
  const positions = [...new Set(people.filter(p => (p.department || '') === dept || s.departments.find(d => d.name === dept)?.head?.uid === p.uid).map(p => p.position).filter(Boolean))];
  const list = jds.filter(j => (j.department || '') === dept || positions.some(p => key(p) === key(j.title)));
  const m = openModal(`${dept} – ${lang() === 'km' ? 'ការពិពណ៌នាការងារ' : 'Job descriptions'}`, list.length
    ? `<ul class="jd-dept-list">${list.map(j => `<li><button type="button" class="org-group" data-pos="${esc(j.title)}"><b data-no-i18n>${esc(tl(j))}</b> 📄</button></li>`).join('')}</ul>
       ${positions.filter(p => !jdFor(jds, p)).length ? `<p class="muted small"><span>No job description yet</span>: <span data-no-i18n>${positions.filter(p => !jdFor(jds, p)).map(esc).join(', ')}</span></p>` : ''}`
    : '<p class="empty">No job descriptions for this department yet.</p>',
    { wide: true, submitLabel: '🖨 Print department', onSubmit: () => { printJDs(list, dept); return false; } });
  if (!list.length) $('[type=submit]', m.form).remove();
  m.form.querySelectorAll('[data-pos]').forEach(b => b.onclick = () => { m.close(); showJD(b.dataset.pos, jds, s); });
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
  const lv = await loadLevels();
  let view = 'level', branch = ''; try { view = localStorage.getItem('hr.orgview') || 'level'; branch = localStorage.getItem('hr.orgbranch') || ''; } catch { /* ignore */ }
  const branches = branchesOf(s); if (!branches.includes(branch)) branch = '';
  if (view === 'branch' && !branches.length) view = 'level';
  const shown = filterSnap(s, branch);
  el.innerHTML = `<div class="page-head no-print"><h1>Organisation chart</h1><div class="btn-row" id="org-tools">
      ${can('manageStaff') ? `${allBranches() ? '<button class="btn" id="org-refresh">↻ Refresh</button>' : ''}<a class="btn" href="#/jobs">📄 Job descriptions</a>` : ''}
      <button class="btn" onclick="window.print()">🖨 Print / PDF</button></div></div>
    <div class="org-controls no-print"><div class="seg" id="org-view"><button type="button" data-v="level" class="${view === 'level' ? 'on' : ''}">📶 By level</button><button type="button" data-v="dept" class="${view === 'dept' ? 'on' : ''}">🏢 By department</button>
      ${branches.length ? `<button type="button" data-v="branch" class="${view === 'branch' ? 'on' : ''}">🏫 By branch</button>` : ''}</div>
      ${branches.length && view !== 'branch' ? `<label class="org-branch-pick">Branch<select id="org-branch"><option value="">All branches</option>${branches.map(b => `<option ${b === branch ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>` : ''}</div>
    <div class="card form-doc">${printHeader('Organisation chart', `${branch && view !== 'branch' ? `🏫 <span data-no-i18n>${esc(branch)}</span> · ` : ''}${s?.updatedAt ? `<span>Updated</span> ${fmtDate(s.updatedAt.toDate?.() || s.updatedAt)}` : ''}`, view !== 'branch' && branch ? branch : undefined)}
      <p class="muted small no-print">Click a person to see the job description of their position. 📄 = job description available.</p>
      ${view === 'branch' ? branchChartHtml(s, jds, lv) : view === 'level' ? levelChartHtml(shown, jds, lv) : chartHtml(shown, jds, { lv })}${printFooter(view !== 'branch' && branch ? branch : undefined)}</div>`;
  bindChart(el, s, jds);
  $('#org-branch')?.addEventListener('change', e => { try { localStorage.setItem('hr.orgbranch', e.target.value); } catch { /* ignore */ } render(el); });
  el.querySelectorAll('#org-view [data-v]').forEach(b => b.onclick = () => { try { localStorage.setItem('hr.orgview', b.dataset.v); } catch { /* ignore */ } render(el); });
  $('#org-refresh')?.addEventListener('click', async () => { await loadSnapshot({ refresh: true }); toast('Organisation chart updated.'); render(el); });
}
