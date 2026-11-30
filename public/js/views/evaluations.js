// KPI & yearly evaluation list: my form, forms to review, and (admin) all forms + generation.
import { db, doc, getDoc, getDocs, setDoc, collection, query, where, serverTimestamp } from '../firebase.js';
import { state, STATUS, can } from '../state.js';
import { $, $$, esc, toast, confirmBox, fmtDate } from '../ui.js';
import { loadCycle, loadTemplates } from './setup.js';
import { loadUsers } from './staff.js';

export const evalId = (year, uid) => `${year}_${uid}`;

export const statusBadge = s => `<span class="badge ${STATUS[s]?.cls || 'b-gray'}">${esc(STATUS[s]?.label || s)}</span>`;

export async function loadAllEvaluations(year) {
  const s = await getDocs(query(collection(db, 'evaluations'), where('year', '==', year)));
  return s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.staffName.localeCompare(b.staffName));
}

export async function loadToReview(year) {
  const s = await getDocs(query(collection(db, 'evaluations'), where('evaluatorUid', '==', state.profile.id)));
  return s.docs.map(d => ({ id: d.id, ...d.data() })).filter(e => e.year === year)
    .sort((a, b) => a.staffName.localeCompare(b.staffName));
}

export async function loadMine(year) {
  const s = await getDoc(doc(db, 'evaluations', evalId(year, state.profile.id))).catch(() => null);
  return s?.exists() ? { id: s.id, ...s.data() } : null;
}

function rows(list, { showEvaluator = true } = {}) {
  if (!list.length) return '<p class="empty">No evaluation forms.</p>';
  return `<table class="table" id="eval-tbl">
    <thead><tr><th>Staff</th><th>Position / Department</th>${showEvaluator ? '<th>Evaluator</th>' : ''}<th>Status</th>
      <th class="num">KPI %</th><th class="num">Competency %</th><th class="num">Total</th><th>Grade</th><th></th></tr></thead>
    <tbody>${list.map(e => `
      <tr data-status="${esc(e.status)}" data-search="${esc([e.staffName, e.department, e.position].join(' ').toLowerCase())}">
        <td><b>${esc(e.staffName)}</b><div class="muted small">${esc(e.employeeId || '')}</div></td>
        <td>${esc(e.position || '-')}<div class="muted small">${esc(e.department || '')}</div></td>
        ${showEvaluator ? `<td>${esc(e.evaluatorName || 'HR admin')}</td>` : ''}
        <td>${statusBadge(e.status)}</td>
        <td class="num">${e.scores?.kpi ?? '-'}</td>
        <td class="num">${e.scores?.competency ?? '-'}</td>
        <td class="num"><b>${e.scores?.total ?? '-'}</b></td>
        <td>${e.scores?.grade ? `<span class="grade g-${e.scores.grade}">${e.scores.grade}</span>` : '-'}</td>
        <td><a class="btn btn-sm" href="#/evaluation/${encodeURIComponent(e.id)}">Open</a></td>
      </tr>`).join('')}</tbody></table>`;
}

export async function render(el) {
  const year = state.year;
  const admin = can('manageEvaluations'), seeAll = admin || can('viewReports');
  const [mine, toReview, all, cycle] = await Promise.all([
    loadMine(year), loadToReview(year), seeAll ? loadAllEvaluations(year) : [], loadCycle(year)
  ]);
  const pending = toReview.filter(e => e.status === 'self_submitted');

  el.innerHTML = `
    <h1>KPI & Yearly Evaluation – ${esc(year)}</h1>
    ${cycle && (cycle.selfDeadline || cycle.reviewDeadline) ? `<p class="muted">
      ${cycle.selfDeadline ? `Self-assessment deadline: <b>${fmtDate(cycle.selfDeadline)}</b>. ` : ''}
      ${cycle.reviewDeadline ? `Evaluator review deadline: <b>${fmtDate(cycle.reviewDeadline)}</b>.` : ''}</p>` : ''}

    <div class="card">
      <h2>My evaluation</h2>
      ${mine ? `<div class="mine">
          <div>${statusBadge(mine.status)}
            <p class="muted small">KPI template: ${esc(mine.kpiTemplateName)} · Evaluator: ${esc(mine.evaluatorName || 'HR admin')}</p></div>
          <div class="mine-score">${mine.scores?.total != null ? `<b>${mine.scores.total}</b>/100 <span class="grade g-${mine.scores.grade}">${mine.scores.grade}</span>` : ''}</div>
          <a class="btn btn-primary" href="#/evaluation/${encodeURIComponent(mine.id)}">
            ${mine.status === 'draft' ? 'Fill in self-assessment' : mine.status === 'evaluated' ? 'View result & acknowledge' : 'Open form'}</a>
        </div>`
        : '<p class="empty">No evaluation form has been issued to you for this year yet.</p>'}
    </div>

    ${toReview.length ? `<div class="card">
      <div class="card-head"><h2>Staff I evaluate</h2>
        ${pending.length ? `<span class="badge b-amber">${pending.length} waiting for your review</span>` : ''}</div>
      <div class="table-wrap">${rows(toReview, { showEvaluator: false })}</div>
    </div>` : ''}

    ${seeAll ? `<div class="card">
      <div class="card-head"><h2>All evaluation forms (${all.length})</h2>
        <div class="btn-row">
          <input type="search" id="q" placeholder="Search…">
          <select id="st"><option value="">All statuses</option>
            ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select>
          ${admin ? '<button class="btn btn-primary" id="gen">Generate forms for staff</button>' : ''}
        </div></div>
      ${cycle || !admin ? '' : `<p class="note">Set up the ${esc(year)} cycle in <a href="#/setup">Evaluation Setup</a> before generating forms.</p>`}
      <div class="table-wrap">${rows(all)}</div>
    </div>` : ''}`;

  if (!seeAll) return;
  const filter = () => {
    const q = $('#q').value.toLowerCase(), st = $('#st').value;
    $$('#eval-tbl tbody tr', el.lastElementChild).forEach(tr =>
      tr.hidden = !tr.dataset.search.includes(q) || (st && tr.dataset.status !== st));
  };
  $('#q').oninput = filter; $('#st').oninput = filter;
  if (!admin) return;
  $('#gen').onclick = async () => {
    if (!cycle) return toast('Create the evaluation cycle first.', 'err');
    const created = await generateForms(year, cycle, all);
    if (created !== null) render(el);
  };
}

async function generateForms(year, cycle, existing) {
  const [users, templates] = await Promise.all([loadUsers(), loadTemplates(year)]);
  const have = new Set(existing.map(e => e.uid));
  const targets = users.filter(u => u.active && !have.has(u.id));
  if (!targets.length) { toast('All active staff already have a form for ' + year + '.'); return null; }
  if (!await confirmBox(`Create ${targets.length} evaluation form(s) for ${year}?`)) return null;

  let created = 0; const skipped = [];
  for (const u of targets) {
    const tpl = templates.find(t => t.staffType === u.staffType) || templates.find(t => t.staffType === 'all');
    if (!tpl) { skipped.push(u.name); continue; }
    const evaluator = users.find(x => x.id === u.evaluatorUid);
    await setDoc(doc(db, 'evaluations', evalId(year, u.id)), {
      year, uid: u.id, staffName: u.name, employeeId: u.employeeId || '', position: u.position || '',
      department: u.department || '', staffType: u.staffType || '',
      evaluatorUid: evaluator?.id || '', evaluatorName: evaluator?.name || '',
      kpiTemplateName: tpl.name, kpis: tpl.indicators, competencies: cycle.competencies,
      kpiWeight: cycle.kpiWeight, competencyWeight: cycle.competencyWeight,
      status: 'draft', self: {}, review: {}, scores: null,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    created++;
  }
  toast(`${created} form(s) created.` + (skipped.length ? ` No matching KPI template for: ${skipped.join(', ')}` : ''),
    skipped.length ? 'err' : 'ok');
  return created;
}
