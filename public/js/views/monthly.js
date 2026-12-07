// Monthly KPI: staff report their KPI results every month; the evaluator (or head of department) approves.
// The yearly evaluation form adds the months up (average / total / latest – set per KPI in the template).
import { db, doc, getDoc, getDocs, setDoc, updateDoc, collection, query, where, serverTimestamp } from '../firebase.js';
import { state, can, academicMonths, monthDueDate, monthRequired } from '../state.js';
import { $, $$, esc, toast, confirmBox, fmtDate, errMsg } from '../ui.js';
import { tl, tlh } from '../i18n.js';
import { aggregateMonthly, defaultAgg, AGG } from '../scoring.js';
import { loadCycle } from './setup.js';
import { printHeader, printFooter } from './settings.js';
import { loadMine, loadAllEvaluations, loadDeptForms } from './evaluations.js';
import { brWhere, inMyBranch } from '../scope.js';

export const MSTATUS = {
  none: { label: 'Not started', cls: 'b-gray' },
  draft: { label: 'Draft', cls: 'b-gray' },
  submitted: { label: 'Submitted – awaiting approval', cls: 'b-amber' },
  returned: { label: 'Returned – please correct', cls: 'b-red' },
  approved: { label: 'Approved', cls: 'b-green' }
};
export const mBadge = s => `<span class="badge ${MSTATUS[s]?.cls || 'b-gray'}">${esc(MSTATUS[s]?.label || s)}</span>`;
export const monthlyId = (year, uid, key) => `${year}_${uid}_${key}`;
// KPIs that are reported every month (from the staff member's yearly form), with the monthly settings.
export const monthlyKpis = (kpis = []) => kpis.filter(k => k.monthly !== false)
  .map(({ id, title, titleKm, unit, target, higherIsBetter, agg, monthlyTarget }) => ({ id, title, ...(titleKm ? { titleKm } : {}), unit: unit || '', target,
    higherIsBetter: higherIsBetter !== false, agg: agg || defaultAgg({ unit }), monthly: true, ...(monthlyTarget ? { monthlyTarget } : {}) }));
const rows = s => s.docs.map(d => ({ id: d.id, ...d.data() }));

export async function loadMyMonths(year, uid = state.profile.id) {
  return rows(await getDocs(query(collection(db, 'monthlyKpis'), where('uid', '==', uid)))).filter(m => m.year === year);
}
// Monthly reports of one person, queried so that the security rules can allow it for this viewer.
export async function loadMonthsFor(ev) {
  const me = state.profile.id, col = collection(db, 'monthlyKpis');
  let q;
  if (ev.uid === me) q = query(col, where('uid', '==', ev.uid));
  else if ((can('manageEvaluations') || can('viewReports')) && inMyBranch(ev)) q = query(col, where('uid', '==', ev.uid), ...brWhere());
  else if (ev.evaluatorUid === me) q = query(col, where('uid', '==', ev.uid), where('evaluatorUid', '==', me));
  else if (ev.deptHeadUid === me) q = query(col, where('uid', '==', ev.uid), where('deptHeadUid', '==', me));
  else return [];
  try { return rows(await getDocs(q)).filter(m => m.year === ev.year); } catch (e) { console.warn(e); return []; }
}
async function loadToReview(year) {
  const me = state.profile.id, col = collection(db, 'monthlyKpis');
  const qs = [getDocs(query(col, where('evaluatorUid', '==', me)))];
  if (can('manageDeptEvaluations')) qs.push(getDocs(query(col, where('deptHeadUid', '==', me))));
  if (can('manageEvaluations')) qs.push(getDocs(query(col, where('evaluatorUid', '==', ''), ...brWhere())));
  const map = new Map();
  (await Promise.all(qs)).forEach(s => rows(s).forEach(m => map.set(m.id, m)));
  return [...map.values()].filter(m => m.year === year && m.uid !== me);
}
async function loadOverview(year) {
  const col = collection(db, 'monthlyKpis');
  if (can('manageEvaluations') || can('viewReports')) return rows(await getDocs(query(col, where('year', '==', year), ...brWhere())));
  if (can('manageDeptEvaluations')) return rows(await getDocs(query(col, where('deptHeadUid', '==', state.profile.id)))).filter(m => m.year === year);
  return [];
}

// ---------------------------------------------------------------- list page
export async function render(el, docId) {
  if (docId) return renderForm(el, docId);
  const year = state.year, me = state.profile.id;
  const seeAll = can('manageEvaluations') || can('viewReports'), head = can('manageDeptEvaluations');
  const [cycle, ev, mine, toReview, overview, forms] = await Promise.all([
    loadCycle(year), loadMine(year), loadMyMonths(year), loadToReview(year),
    seeAll || head ? loadOverview(year) : [],
    seeAll ? loadAllEvaluations(year) : head ? loadDeptForms(year) : []
  ]);
  const months = academicMonths(year, cycle?.startMonth || 1);
  const dueDay = cycle?.monthlyDueDay || 5;
  const byKey = Object.fromEntries(mine.map(m => [m.key, m]));
  const today = new Date();
  const pending = toReview.filter(m => m.status === 'submitted');

  el.innerHTML = `
    <h1>Monthly KPI – ${esc(year)}</h1>
    <p class="muted"><span>Report your KPI results every month. Each month is due on day</span> <b>${esc(dueDay)}</b> <span>of the following month. Approved months are added up in your yearly evaluation.</span></p>

    <div class="card">
      <div class="card-head"><h2>My monthly KPI</h2>${ev ? '<button class="btn btn-sm" id="x-mine">⬇ Export my monthly KPI</button>' : ''}</div>
      ${!ev ? '<p class="empty">Your monthly KPI form opens once your yearly evaluation form for this year has been generated.</p>' : `
      <div class="table-wrap"><table class="table" id="my-months">
        <thead><tr><th>Month</th><th>Due</th><th>Status</th><th>Updated</th><th></th></tr></thead>
        <tbody>${months.map(mo => {
          const r = byKey[mo.key], st = r?.status || 'none', due = monthDueDate(mo, dueDay);
          const started = new Date(mo.calYear, mo.month - 1, 1) <= today;
          const required = monthRequired(mo, ev, dueDay);
          const late = required && st !== 'approved' && st !== 'submitted' && due < today;
          return `<tr><td><b>${esc(mo.label)}</b></td>
            <td class="${late ? 'err-text' : ''}">${fmtDate(due)}${late ? ' <span class="badge b-red">Overdue</span>' : required ? '' : ' <span class="muted small">(optional)</span>'}</td>
            <td>${mBadge(st)}</td><td>${r?.updatedAt ? fmtDate(r.updatedAt) : '-'}</td>
            <td>${started || r ? `<a class="btn btn-sm ${['none', 'draft', 'returned'].includes(st) ? 'btn-primary' : ''}" href="#/monthly/${encodeURIComponent(monthlyId(year, me, mo.key))}">
              ${st === 'none' ? 'Fill in' : ['draft', 'returned'].includes(st) ? 'Continue' : 'Open'}</a>` : '<span class="muted small">Not open yet</span>'}</td></tr>`;
        }).join('')}</tbody></table></div>
      ${ytdTable(ev.kpis || [], mine)}`}
    </div>

    ${toReview.length ? `<div class="card">
      <div class="card-head"><h2>Monthly reports to review</h2>
        ${pending.length ? `<span class="badge b-amber">${pending.length} waiting for your approval</span>` : ''}</div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Staff</th><th>Month</th><th>Status</th><th>Submitted</th><th></th></tr></thead>
        <tbody>${toReview.sort((a, b) => (a.status === 'submitted' ? 0 : 1) - (b.status === 'submitted' ? 0 : 1) || a.staffName.localeCompare(b.staffName) || a.period - b.period)
          .map(m => `<tr><td><b>${esc(m.staffName)}</b><div class="muted small">${esc(m.department || '')}</div></td>
            <td>${esc(m.label)}</td><td>${mBadge(m.status)}</td><td>${m.submittedAt ? fmtDate(m.submittedAt) : '-'}</td>
            <td><a class="btn btn-sm ${m.status === 'submitted' ? 'btn-primary' : ''}" href="#/monthly/${encodeURIComponent(m.id)}">${m.status === 'submitted' ? 'Review' : 'Open'}</a></td></tr>`).join('')}
        </tbody></table></div>
    </div>` : ''}

    ${(seeAll || head) && forms.length ? `<div class="card">
      <div class="card-head"><h2>${seeAll ? 'Overview – all staff' : 'Overview – my department'}</h2>
        <div class="btn-row"><input type="search" id="q" placeholder="Search…">
          ${[...new Set(forms.map(f => f.branch).filter(Boolean))].length ? `<select id="gbr"><option value="">All branches</option>
            ${[...new Set(forms.map(f => f.branch).filter(Boolean))].sort().map(b => `<option>${esc(b)}</option>`).join('')}</select>` : ''}
          <button class="btn" id="x-export">⬇ Export Excel</button>
          ${can('manageEvaluations') || head ? '<button class="btn" id="x-import">⬆ Import Excel</button>' : ''}
          ${can('manageEvaluations') || head ? '<button class="btn" id="remind">🔔 Send reminders</button>' : ''}</div></div>
      <div class="table-wrap"><table class="table table-compact month-grid" id="grid">
        <thead><tr><th>Staff</th>${months.map(mo => `<th class="center" title="${esc(mo.label)}">${esc(mo.label.slice(0, 3))}</th>`).join('')}<th class="num">Done</th></tr></thead>
        <tbody>${forms.map(f => {
          const ms = overview.filter(m => m.uid === f.uid);
          const done = ms.filter(m => ['submitted', 'approved'].includes(m.status)).length;
          return `<tr data-br="${esc(f.branch || '')}" data-search="${esc([f.staffName, f.department, f.branch].join(' ').toLowerCase())}"><td><b>${esc(f.staffName)}</b><div class="muted small">${esc(f.department || '')}</div></td>
            ${months.map(mo => {
              const r = ms.find(m => m.key === mo.key), st = r?.status || 'none';
              const late = (!r || !['submitted', 'approved'].includes(st)) && monthRequired(mo, f, dueDay) && monthDueDate(mo, dueDay) < today;
              const icon = { approved: '✓', submitted: '•', returned: '↩', draft: '…', none: late ? '!' : '' }[st];
              return `<td class="center"><span class="cell c-${late && st === 'none' ? 'late' : st}" title="${esc(mo.label)}: ${esc(MSTATUS[st].label)}">${r ? `<a href="#/monthly/${encodeURIComponent(r.id)}">${icon}</a>` : icon}</span></td>`;
            }).join('')}
            <td class="num">${done}/12</td></tr>`;
        }).join('')}</tbody></table></div>
      <p class="muted small legend"><span class="cell c-approved">✓</span> <span>Approved</span> · <span class="cell c-submitted">•</span> <span>Submitted</span> ·
        <span class="cell c-returned">↩</span> <span>Returned</span> · <span class="cell c-draft">…</span> <span>Draft</span> · <span class="cell c-late">!</span> <span>Overdue, not started</span></p>
    </div>` : ''}`;

  const excel = () => import('./monthly-excel.js');
  $('#x-mine')?.addEventListener('click', async () => (await excel()).openExportDialog({
    forms: [ev], reports: mine, users: [state.profile], cycle, year, title: 'Export my monthly KPI' }));
  $('#x-export')?.addEventListener('click', async () => {
    const [{ openExportDialog }, { loadUsers }] = await Promise.all([excel(), import('./staff.js')]);
    openExportDialog({ forms, reports: overview, users: await loadUsers(), cycle, year });
  });
  $('#x-import')?.addEventListener('click', async () => {
    const [{ openImportDialog }, { loadUsers }] = await Promise.all([excel(), import('./staff.js')]);
    openImportDialog({ forms, reports: overview, users: await loadUsers(), cycle, year, done: () => render(el) });
  });
  $('#remind')?.addEventListener('click', async () => {
    const [{ openReminderDialog }, { loadUsers }] = await Promise.all([import('../notifications.js'), import('./staff.js')]);
    openReminderDialog(forms, await loadUsers(), cycle);
  });
  const gfilter = () => {
    const q = ($('#q')?.value || '').toLowerCase(), br = $('#gbr')?.value || '';
    $$('#grid tbody tr').forEach(tr => tr.hidden = !tr.dataset.search.includes(q) || (br && tr.dataset.br !== br));
  };
  $('#q')?.addEventListener('input', gfilter);
  $('#gbr')?.addEventListener('input', gfilter);
}

function ytdTable(kpis, months) {
  kpis = kpis.filter(k => k.monthly !== false);
  if (!kpis.length) return '';
  return `<h3 class="sub-h">Year to date (submitted & approved months)</h3>
    <div class="table-wrap"><table class="table table-compact"><thead><tr><th>Indicator</th><th class="num">Yearly target</th>
      <th class="num">Months</th><th class="num">Year to date</th><th>Method</th></tr></thead>
    <tbody>${kpis.map(k => {
      const a = aggregateMonthly(k, months);
      return `<tr><td>${tlh(k)}</td><td class="num nowrap">${k.higherIsBetter === false ? '≤ ' : ''}${esc(k.target)} ${esc(k.unit)}</td>
        <td class="num">${a?.count || 0}</td><td class="num"><b>${a ? esc(a.value) + ' ' + esc(k.unit) : '-'}</b></td>
        <td class="small">${esc(AGG[defaultAgg(k)])}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}

// ---------------------------------------------------------------- one month
async function renderForm(el, id) {
  const me = state.profile.id;
  const [year, uid, key] = id.split('_');
  let snap;
  try { snap = await getDoc(doc(db, 'monthlyKpis', id)); } catch (e) { snap = null; }
  let m = snap?.exists() ? { id, ...snap.data() } : null;
  const cycle = await loadCycle(year);
  const mo = academicMonths(year, cycle?.startMonth || 1).find(x => x.key === key);

  if (!m) {
    if (uid !== me || !mo) { el.innerHTML = '<div class="card empty">Monthly report not found.</div>'; return; }
    const ev = await loadMine(year);
    if (!ev) { el.innerHTML = '<div class="card empty">Your monthly KPI form opens once your yearly evaluation form for this year has been generated.</div>'; return; }
    m = {
      id, year, uid, key, period: mo.period, month: mo.month, calYear: mo.calYear, label: mo.label,
      staffName: state.profile.name, department: state.profile.department || '', branch: ev.branch ?? state.profile.branch ?? '',
      evaluatorUid: ev.evaluatorUid || '', evaluatorName: ev.evaluatorName || '', deptHeadUid: ev.deptHeadUid || '',
      kpis: monthlyKpis(ev.kpis),
      actuals: {}, note: '', status: 'new'
    };
  }
  const mine = m.uid === me;
  const canEdit = mine && ['new', 'draft', 'returned'].includes(m.status);
  const canReview = !mine && m.status === 'submitted'
    && (m.evaluatorUid === me || (m.deptHeadUid === me && can('manageDeptEvaluations')) || can('manageEvaluations'));
  const due = mo ? monthDueDate(mo, cycle?.monthlyDueDay || 5) : null;

  el.innerHTML = `
    <div class="page-head no-print"><a href="#/monthly" class="link">← Back to monthly KPI</a>
      <button class="btn" onclick="window.print()">🖨 Print / PDF</button></div>
    <article class="card form-doc">
      <div class="form-header">${printHeader(`Monthly KPI report – ${m.label}`, `${esc(m.staffName)}${m.department ? ' · ' + esc(m.department) : ''}`, m.branch ?? '')}
        <div>${mBadge(m.status === 'new' ? 'none' : m.status)}</div></div>
      ${due ? `<p class="muted small"><span>Due</span>: ${fmtDate(due)} · <span>Reviewer</span>: ${esc(m.evaluatorName || (m.evaluatorUid ? '' : 'HR admin'))}</p>` : ''}
      ${m.status === 'returned' && m.reviewerComment ? `<p class="note err-note"><b>Returned</b>: ${esc(m.reviewerComment)}</p>` : ''}
      ${canEdit ? '<p class="note no-print">Enter this month\'s result for each KPI (only this month, not the year total), then click <b>Submit</b>.</p>' : ''}
      <div class="table-wrap"><table class="table form-table">
        <thead><tr><th>#</th><th>Indicator</th><th class="num">Monthly target</th><th class="num">Yearly target</th><th>Yearly total from months</th><th class="num">This month</th></tr></thead>
        <tbody>${m.kpis.filter(k => k.monthly !== false).map((k, i) => `<tr><td>${i + 1}</td><td>${tlh(k)}</td>
          <td class="num nowrap">${k.monthlyTarget ? `${k.higherIsBetter === false ? '≤ ' : ''}${esc(k.monthlyTarget)} ${esc(k.unit)}` : '–'}</td>
          <td class="num nowrap">${k.higherIsBetter === false ? '≤ ' : ''}${esc(k.target)} ${esc(k.unit)}</td>
          <td class="small">${esc(AGG[defaultAgg(k)])}</td>
          <td class="num">${canEdit ? `<input class="w-num" data-k="${esc(k.id)}" inputmode="decimal" value="${esc(m.actuals?.[k.id] ?? '')}">` : esc(m.actuals?.[k.id] ?? '–')}
            <span class="muted small">${esc(k.unit)}</span></td></tr>`).join('')}</tbody>
      </table></div>
      <label>Notes for this month <small class="muted">(optional)</small>
        ${canEdit ? `<textarea id="note" rows="2">${esc(m.note || '')}</textarea>` : `<div class="readonly-text">${esc(m.note || '') || '—'}</div>`}</label>
      ${canReview ? `<label>Reviewer comment<textarea id="rc" rows="2"></textarea></label>`
        : m.reviewerComment && m.status !== 'returned' ? `<p class="muted"><span>Reviewer comment</span>: ${esc(m.reviewerComment)}</p>` : ''}
      ${m.reviewedAt ? `<p class="muted small">${esc(MSTATUS[m.status]?.label || '')} · ${esc(m.reviewedByName || '')} · ${fmtDate(m.reviewedAt)}</p>` : ''}
      ${printFooter(m.branch ?? '')}
    </article>
    <div class="action-bar no-print">
      ${canEdit ? '<button class="btn" id="save">Save draft</button><button class="btn btn-primary" id="submit">Submit</button>' : ''}
      ${canReview ? '<button class="btn" id="return">Return for correction</button><button class="btn btn-primary" id="approve">Approve</button>' : ''}
    </div>`;

  const ref = doc(db, 'monthlyKpis', id);
  const collect = () => Object.fromEntries($$('[data-k]', el).map(i => [i.dataset.k, i.value.trim()]).filter(([, v]) => v !== ''));
  const save = async status => {
    const actuals = collect(), note = $('#note').value.trim();
    if (status === 'submitted') {
      const missing = m.kpis.filter(k => k.monthly !== false && actuals[k.id] === undefined);
      if (missing.length) return toast(`Please fill in every KPI (${missing.length} missing).`, 'err');
      const bad = Object.values(actuals).filter(v => isNaN(parseFloat(v)));
      if (bad.length) return toast('Results must be numbers.', 'err');
      if (!await confirmBox('Submit this month\'s KPI report to your reviewer?')) return;
    }
    try {
      if (m.status === 'new') {
        const { id: _, status: __, ...base } = m;
        await setDoc(ref, { ...base, actuals, note, status, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          ...(status === 'submitted' ? { submittedAt: serverTimestamp() } : {}) });
      } else {
        await updateDoc(ref, { actuals, note, status, updatedAt: serverTimestamp(), ...(status === 'submitted' ? { submittedAt: serverTimestamp() } : {}) });
      }
      toast(status === 'submitted' ? 'Monthly report submitted.' : 'Draft saved.');
      if (status === 'submitted') location.hash = '#/monthly'; else render(el, id);
    } catch (e) { toast(errMsg(e), 'err'); }
  };
  $('#save')?.addEventListener('click', () => save('draft'));
  $('#submit')?.addEventListener('click', () => save('submitted'));
  const review = async status => {
    const comment = $('#rc').value.trim();
    if (status === 'returned' && !comment) return toast('Please write what needs to be corrected.', 'err');
    try {
      await updateDoc(ref, { status, reviewerComment: comment, reviewedAt: serverTimestamp(), reviewedBy: me,
        reviewedByName: state.profile.name, updatedAt: serverTimestamp() });
      toast(status === 'approved' ? 'Monthly report approved.' : 'Returned to staff for correction.');
      location.hash = '#/monthly';
    } catch (e) { toast(errMsg(e), 'err'); }
  };
  $('#approve')?.addEventListener('click', () => review('approved'));
  $('#return')?.addEventListener('click', () => review('returned'));
}
