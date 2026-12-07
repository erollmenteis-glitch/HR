// KPI & yearly evaluation list: my form, forms to review, and (admin) all forms + generation.
import { db, doc, getDoc, getDocs, collection, query, where, writeBatch } from '../firebase.js';
import { state, STATUS, can } from '../state.js';
import { $, $$, esc, toast, fmtDate, confirmBox, errMsg } from '../ui.js';
import { tl, tlh } from '../i18n.js';
import { loadCycle } from './setup.js';
import { loadUsers } from './staff.js';
import { openGenerateDialog, generatableDepartments, evalId } from './generate.js';
import { brWhere } from '../scope.js';

export { evalId };

export const statusBadge = s => `<span class="badge ${STATUS[s]?.cls || 'b-gray'}">${esc(STATUS[s]?.label || s)}</span>`;

export async function loadAllEvaluations(year) {
  const s = await getDocs(query(collection(db, 'evaluations'), where('year', '==', year), ...brWhere()));
  return s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.staffName.localeCompare(b.staffName));
}

export async function loadToReview(year) {
  const s = await getDocs(query(collection(db, 'evaluations'), where('evaluatorUid', '==', state.profile.id)));
  return s.docs.map(d => ({ id: d.id, ...d.data() })).filter(e => e.year === year)
    .sort((a, b) => a.staffName.localeCompare(b.staffName));
}

// Forms of the department(s) this person leads as Head of Department.
export async function loadDeptForms(year) {
  const s = await getDocs(query(collection(db, 'evaluations'), where('deptHeadUid', '==', state.profile.id)));
  return s.docs.map(d => ({ id: d.id, ...d.data() })).filter(e => e.year === year)
    .sort((a, b) => a.staffName.localeCompare(b.staffName));
}

export async function loadMine(year) {
  const s = await getDoc(doc(db, 'evaluations', evalId(year, state.profile.id))).catch(() => null);
  return s?.exists() ? { id: s.id, ...s.data() } : null;
}

// select: null (no tick boxes) or a function form => can this form be deleted
function rows(list, { showEvaluator = true, select = null, id = 'eval-tbl' } = {}) {
  if (!list.length) return '<p class="empty">No evaluation forms.</p>';
  return `<table class="table" id="${id}">
    <thead><tr>${select ? '<th class="sel-col"><input type="checkbox" class="sel-all" title="Select all"></th>' : ''}<th>Staff</th><th>Position / Department</th>${showEvaluator ? '<th>Evaluator</th>' : ''}<th>Status</th>
      <th class="num">KPI %</th><th class="num">Competency %</th><th class="num">Total</th><th>Grade</th><th></th></tr></thead>
    <tbody>${list.map(e => `
      <tr data-status="${esc(e.status)}" data-search="${esc([e.staffName, e.department, e.position].join(' ').toLowerCase())}">
        ${select ? `<td class="sel-col">${select(e) ? `<input type="checkbox" class="sel" value="${esc(e.id)}">` : ''}</td>` : ''}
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
  const head = !admin && can('manageDeptEvaluations');
  const [mine, toReview, all, cycle, deptForms, gen] = await Promise.all([
    loadMine(year), loadToReview(year), seeAll ? loadAllEvaluations(year) : [], loadCycle(year),
    head ? loadDeptForms(year) : [], head ? generatableDepartments() : { depts: [] }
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
            <p class="muted small">${mine.kpiSource === 'jd' ? '<span>KPIs from job description</span>' : '<span>KPI template</span>'}: ${tlh(mine, 'kpiTemplateName')} · Evaluator: ${esc(mine.evaluatorName || 'HR admin')}</p></div>
          <div class="mine-score">${mine.scores?.total != null ? `<b>${mine.scores.total}</b>/100 <span class="grade g-${mine.scores.grade}">${mine.scores.grade}</span>` : ''}</div>
          <a class="btn btn-primary" href="#/evaluation/${encodeURIComponent(mine.id)}">
            ${mine.status === 'draft' ? 'Fill in self-assessment' : mine.status === 'evaluated' ? 'View result & acknowledge' : 'Open form'}</a>
        </div>`
        : '<p class="empty">No evaluation form has been issued to you for this year yet.</p>'}
    </div>

    ${toReview.length ? `<div class="card">
      <div class="card-head"><h2>Staff I evaluate</h2>
        ${pending.length ? `<span class="badge b-amber">${pending.length} waiting for your review</span>` : ''}</div>
      <div class="table-wrap">${rows(toReview, { showEvaluator: false, id: 'review-tbl' })}</div>
    </div>` : ''}

    ${head ? `<div class="card">
      <div class="card-head"><h2>My department: ${esc(gen.depts.map(d => d.name).join(', ') || '-')} (${deptForms.length})</h2>
        <div class="btn-row">${deptForms.length ? '<button class="btn" id="remind-dept">🔔 Send reminders</button>' : ''}
          ${gen.depts.length ? '<button class="btn btn-primary" id="gen-dept">Generate forms for my department</button>' : ''}</div></div>
      ${gen.depts.length ? '' : '<p class="note">You are not set as head of a department yet. Ask HR to choose you as head on the Departments page.</p>'}
      ${cycle || !gen.depts.length ? '' : `<p class="note">HR has not set up the ${esc(year)} evaluation cycle yet.</p>`}
      ${deptForms.some(e => e.status === 'draft') ? '<div class="bulk-bar" data-bulk="dept-tbl"><button class="btn btn-sm btn-danger-ghost" data-bulk-del disabled>🗑 Delete selected</button><span class="muted small">Only forms not yet submitted (draft) can be deleted.</span></div>' : ''}
      <div class="table-wrap">${rows(deptForms, { id: 'dept-tbl', select: deptForms.some(e => e.status === 'draft') ? e => e.status === 'draft' : null })}</div>
    </div>` : ''}

    ${seeAll ? `<div class="card">
      <div class="card-head"><h2>All evaluation forms (${all.length})</h2>
        <div class="btn-row">
          <input type="search" id="q" placeholder="Search…">
          <select id="st"><option value="">All statuses</option>
            ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select>
          ${admin && all.length ? '<button class="btn" id="remind">🔔 Send reminders</button>' : ''}
          ${admin ? '<button class="btn btn-primary" id="gen">Generate forms…</button>' : ''}
        </div></div>
      ${cycle || !admin ? '' : `<p class="note">Set up the ${esc(year)} cycle in <a href="#/setup">Evaluation Setup</a> before generating forms.</p>`}
      ${admin && all.length ? '<div class="bulk-bar" data-bulk="eval-tbl"><button class="btn btn-sm btn-danger-ghost" data-bulk-del disabled>🗑 Delete selected</button><span class="muted small">Tick the box in the header to select all forms shown.</span></div>' : ''}
      <div class="table-wrap">${rows(all, { select: admin ? () => true : null })}</div>
    </div>` : ''}`;

  const remind = async forms => {
    const { openReminderDialog } = await import('../notifications.js');
    openReminderDialog(forms, await loadUsers(), cycle);
  };
  $('#remind-dept')?.addEventListener('click', () => remind(deptForms));
  $('#remind')?.addEventListener('click', () => remind(all));
  $('#gen-dept')?.addEventListener('click', () => {
    if (!cycle) return toast('HR has not set up the evaluation cycle yet.', 'err');
    openGenerateDialog(year, cycle, deptForms, () => render(el));
  });
  $$('[data-bulk]', el).forEach(bar => bulkDelete(bar, $('#' + bar.dataset.bulk, el), [...all, ...deptForms], () => render(el)));
  if (!seeAll) return;
  const filter = () => {
    const q = $('#q').value.toLowerCase(), st = $('#st').value;
    $$('#eval-tbl tbody tr', el.lastElementChild).forEach(tr =>
      tr.hidden = !tr.dataset.search.includes(q) || (st && tr.dataset.status !== st));
    // a hidden row is never selected
    $$('#eval-tbl tbody tr[hidden] .sel', el).forEach(c => { c.checked = false; });
    $('#eval-tbl', el)?.dispatchEvent(new Event('change'));
  };
  $('#q').oninput = filter; $('#st').oninput = filter;
  if (!admin) return;
  $('#gen').onclick = () => {
    if (!cycle) return toast('Create the evaluation cycle first.', 'err');
    openGenerateDialog(year, cycle, all, () => render(el));
  };
}

// Tick boxes + "Delete selected" for one table. The header box selects every visible row.
function bulkDelete(bar, table, forms, done) {
  if (!table) return;
  const btn = $('[data-bulk-del]', bar), all = $('.sel-all', table);
  const visible = () => $$('tbody tr:not([hidden]) .sel', table);
  const picked = () => $$('.sel:checked', table).map(c => forms.find(f => f.id === c.value)).filter(Boolean);
  const sync = () => {
    const n = picked().length, v = visible();
    btn.disabled = !n; btn.textContent = n ? `🗑 Delete selected (${n})` : '🗑 Delete selected';
    if (all) { all.checked = v.length > 0 && v.every(c => c.checked); all.indeterminate = n > 0 && !all.checked; }
  };
  table.addEventListener('change', e => {
    if (e.target === all) visible().forEach(c => { c.checked = all.checked; });
    sync();
  });
  btn.onclick = async () => {
    const list = picked();
    if (!list.length) return;
    const done_ = list.filter(f => f.status !== 'draft').length;
    if (!await confirmBox(`Delete ${list.length} evaluation form(s) permanently?` +
      (done_ ? ` ${done_} of them already have a self-assessment or a result, which will be lost.` : '') +
      ' Monthly KPI reports are kept and come back if a form is generated again.')) return;
    btn.disabled = true;
    let deleted = 0;
    try {
      for (let i = 0; i < list.length; i += 100) {
        const b = writeBatch(db);
        list.slice(i, i + 100).forEach(f => b.delete(doc(db, 'evaluations', f.id)));
        await b.commit(); deleted += Math.min(100, list.length - i);
      }
      toast(`${deleted} form(s) deleted.`);
    } catch (err) { toast((deleted ? `${deleted} form(s) deleted. ` : '') + errMsg(err), 'err'); }
    done();
  };
  sync();
}
