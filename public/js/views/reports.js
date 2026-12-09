// Reports: customisable results report (columns, filters, grouping, title) with Excel / CSV export and
// printing on the school's letterhead (logo, header, footer from School Settings).
import { db, getDocs, collection, query, where } from '../firebase.js';
import { state, STATUS, STAFF_TYPES } from '../state.js';
import { $, $$, esc, downloadText, fmtDate, toast } from '../ui.js';
import { GRADES } from '../scoring.js';
import { loadAllEvaluations, statusBadge } from './evaluations.js';
import { printHeader, printFooter, signatureBlock } from './settings.js';
import { loadXLSX, autoWidth } from './staff-import.js';
import { brWhere } from '../scope.js';

export const COLUMNS = [
  ['employeeId', 'Employee ID'], ['staffName', 'Name'], ['branch', 'Branch'], ['department', 'Department'], ['position', 'Position'],
  ['staffType', 'Staff type'], ['evaluatorName', 'Evaluator'], ['status', 'Status'], ['kpi', 'KPI %'], ['competency', 'Competency %'],
  ['total', 'Total'], ['grade', 'Grade'], ['monthly', 'Monthly reports approved'], ['strengths', 'Strengths'],
  ['improvements', 'Areas for improvement'], ['goals', 'Development plan & goals'], ['comment', 'Overall comment'], ['ack', 'Acknowledged on']
];
// default layout = School Settings › Evaluation report (settings/report); with "lock" everyone uses it
let DEFAULT = { title: '', cols: ['staffName', 'department', 'position', 'status', 'kpi', 'competency', 'total', 'grade'],
  branch: '', department: '', staffType: '', status: '', grade: '', group: 'department', sort: 'name', charts: true };
let RS = { lock: false, signatures: false };
const LAYOUT = ['title', 'cols', 'group', 'sort', 'charts'];
const NUM = new Set(['kpi', 'competency', 'total', 'monthly']);
export const GROUPS = { '': 'No grouping', branch: 'Branch', department: 'Department', staffType: 'Staff type', grade: 'Grade' };
export const SORTS = { name: 'Name (A–Z)', total: 'Total score (high → low)', department: 'Department', branch: 'Branch' };

function loadPrefs() {
  let mine = {}; try { mine = JSON.parse(localStorage.getItem('hr.report') || '{}'); } catch { /* ignore */ }
  if (RS.lock) LAYOUT.forEach(k => delete mine[k]);
  return { ...DEFAULT, ...mine };
}
function savePrefs(p) { try { localStorage.setItem('hr.report', JSON.stringify(p)); } catch { /* ignore */ } }

export async function render(el) {
  const year = state.year;
  const { loadReportSettings } = await import('./config-settings.js');
  RS = await loadReportSettings();
  DEFAULT = { ...DEFAULT, ...Object.fromEntries(LAYOUT.map(k => [k, RS[k]])) };
  const [evals, users, months] = await Promise.all([
    loadAllEvaluations(year),
    import('./staff.js').then(m => m.loadUsers()).catch(() => []),
    getDocs(query(collection(db, 'monthlyKpis'), where('year', '==', year), ...brWhere())).then(s => s.docs.map(d => d.data())).catch(() => [])
  ]);
  const userById = Object.fromEntries(users.map(u => [u.id, u]));
  const rows = evals.map(e => ({
    ...e, branch: e.branch || userById[e.uid]?.branch || '',
    monthly: months.filter(m => m.uid === e.uid && m.status === 'approved').length
  }));
  const p = loadPrefs();
  const hasPrefs = (() => { try { return !!localStorage.getItem('hr.report'); } catch { return false; } })();
  const opts = key => [...new Set(rows.map(r => r[key]).filter(Boolean))].sort();
  const sel = (name, label, map, value) => `<label>${label}<select name="${name}"><option value="">All</option>
    ${Object.entries(map).map(([k, v]) => `<option value="${esc(k)}" ${k === value ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`;
  const asMap = list => Object.fromEntries(list.map(x => [x, x]));

  el.innerHTML = `
    <div class="page-head no-print"><h1>Reports – ${esc(year)}</h1>
      <div class="btn-row"><button class="btn" id="xlsx">⬇ Excel</button><button class="btn" id="csv">⬇ CSV</button>
        <button class="btn" onclick="window.print()">🖨 Print / PDF</button></div></div>

    <details class="card no-print" id="cust" ${hasPrefs ? '' : 'open'}>
      <summary><b>⚙️ Customise report</b> <span class="muted small">columns, filters, grouping, title</span></summary>
      <form id="rf" class="stack cust-form">
        ${RS.lock ? '<p class="muted small">The columns, grouping and title are set by HR in School Settings.</p>' : ''}
        <label ${RS.lock ? 'hidden' : ''}>Report title<input name="title" value="${esc(p.title)}" placeholder="Evaluation results – ${esc(year)}"></label>
        <div class="filters">
          ${sel('branch', 'Branch', asMap(opts('branch')), p.branch)}
          ${sel('department', 'Department', asMap(opts('department')), p.department)}
          ${sel('staffType', 'Staff type', STAFF_TYPES, p.staffType)}
          ${sel('status', 'Status', Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, v.label])), p.status)}
          ${sel('grade', 'Grade', Object.fromEntries(GRADES.map(g => [g.grade, `${g.grade} – ${g.label}`])), p.grade)}
        </div>
        <div class="filters" ${RS.lock ? 'hidden' : ''}>
          <label>Group summary by<select name="group">${Object.entries(GROUPS).map(([k, v]) => `<option value="${k}" ${k === p.group ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
          <label>Sort by<select name="sort">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${k === p.sort ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" name="charts" ${p.charts ? 'checked' : ''}> Show summary (grades & groups)</label>
        </div>
        <fieldset class="cols" ${RS.lock ? 'hidden' : ''}><legend>Columns</legend>
          ${COLUMNS.map(([k, l]) => `<label class="check"><input type="checkbox" name="col" value="${k}" ${p.cols.includes(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}
        </fieldset>
        <div class="btn-row"><button type="button" class="btn btn-sm" id="reset">Reset to default</button>
          <span class="muted small">Your choices are remembered on this computer. "Reset" goes back to the school's default layout.</span></div>
      </form>
    </details>
    <div id="out"></div>`;

  const read = () => {
    const f = new FormData($('#rf'));
    return { title: f.get('title').trim(), cols: f.getAll('col'), branch: f.get('branch'), department: f.get('department'),
      staffType: f.get('staffType'), status: f.get('status'), grade: f.get('grade'), group: f.get('group'), sort: f.get('sort'), charts: f.get('charts') === 'on' };
  };
  const filtered = c => rows.filter(r => (!c.branch || r.branch === c.branch) && (!c.department || r.department === c.department)
    && (!c.staffType || r.staffType === c.staffType) && (!c.status || r.status === c.status) && (!c.grade || r.scores?.grade === c.grade))
    .sort((a, b) => c.sort === 'total' ? (b.scores?.total ?? -1) - (a.scores?.total ?? -1)
      : c.sort === 'department' ? (a.department || '').localeCompare(b.department || '') || a.staffName.localeCompare(b.staffName)
      : c.sort === 'branch' ? (a.branch || '').localeCompare(b.branch || '') || a.staffName.localeCompare(b.staffName)
      : a.staffName.localeCompare(b.staffName));
  const value = (r, k, html) => {
    switch (k) {
      case 'status': return html ? statusBadge(r.status) : STATUS[r.status]?.label || r.status;
      case 'staffType': return STAFF_TYPES[r.staffType] || r.staffType || '';
      case 'kpi': case 'competency': case 'total': return r.scores?.[k] ?? '';
      case 'grade': return html && r.scores?.grade ? `<span class="grade g-${r.scores.grade}">${r.scores.grade}</span>` : r.scores?.grade || '';
      case 'strengths': case 'improvements': case 'goals': case 'comment': return r.review?.[k] || '';
      case 'ack': return r.acknowledgedAt ? fmtDate(r.acknowledgedAt) : '';
      case 'staffName': return html ? `<a href="#/evaluation/${encodeURIComponent(r.id)}">${esc(r.staffName)}</a>` : r.staffName;
      default: return r[k] ?? '';
    }
  };
  const filterText = c => [c.branch && `Branch: ${c.branch}`, c.department && `Department: ${c.department}`, c.staffType && `Staff type: ${STAFF_TYPES[c.staffType]}`,
    c.status && `Status: ${STATUS[c.status]?.label}`, c.grade && `Grade: ${c.grade}`].filter(Boolean).join(' · ');

  const draw = () => {
    const c = read(); savePrefs(c);
    const list = filtered(c);
    const cols = COLUMNS.filter(([k]) => c.cols.includes(k));
    const final = list.filter(r => ['evaluated', 'acknowledged'].includes(r.status) && r.scores?.total != null);
    const avg = l => l.length ? (l.reduce((s, r) => s + r.scores.total, 0) / l.length).toFixed(1) : '–';
    const groups = c.group ? [...new Set(list.map(r => c.group === 'grade' ? r.scores?.grade || '-' : c.group === 'staffType' ? STAFF_TYPES[r.staffType] || '-' : r[c.group] || '-'))].sort() : [];
    const gOf = r => c.group === 'grade' ? r.scores?.grade || '-' : c.group === 'staffType' ? STAFF_TYPES[r.staffType] || '-' : r[c.group] || '-';
    const title = c.title || `Evaluation results – ${year}`;
    $('#out').innerHTML = `
      <article class="card report-doc">
        ${printHeader(title, `<span>${esc(filterText(c) || 'All staff')}</span> · ${list.length} <span>staff</span> · <span>Printed</span> ${fmtDate(new Date())}`, c.branch || undefined)}
        ${c.charts ? `<div class="grid-2 report-summary">
          <div><h2>Grade distribution (${final.length} completed)</h2>
            ${GRADES.map(g => { const n = final.filter(r => r.scores.grade === g.grade).length;
              return `<div class="bar-row"><span><span class="grade g-${g.grade}">${g.grade}</span> ${esc(g.label)}</span>
                <div class="bar"><div class="g-${g.grade}" style="width:${final.length ? n / final.length * 100 : 0}%"></div></div><b>${n}</b></div>`; }).join('')}
            <p class="muted small"><span>Average final score</span>: <b>${avg(final)}</b></p></div>
          ${c.group ? `<div><h2>By ${esc(GROUPS[c.group].toLowerCase())}</h2>
            <table class="table table-compact"><thead><tr><th>${esc(GROUPS[c.group])}</th><th class="num">Staff</th><th class="num">Completed</th><th class="num">Avg score</th></tr></thead>
            <tbody>${groups.map(g => { const a = list.filter(r => gOf(r) === g), f = final.filter(r => gOf(r) === g);
              return `<tr><td>${esc(g)}</td><td class="num">${a.length}</td><td class="num">${f.length}</td><td class="num">${avg(f)}</td></tr>`; }).join('')}</tbody></table></div>` : '<div></div>'}
        </div>` : ''}
        <div class="table-wrap"><table class="table report-table">
          <thead><tr><th>#</th>${cols.map(([k, l]) => `<th class="${NUM.has(k) ? 'num' : ''}">${esc(l)}</th>`).join('')}</tr></thead>
          <tbody>${list.map((r, i) => `<tr><td>${i + 1}</td>${cols.map(([k]) => `<td class="${NUM.has(k) ? 'num' : ''}">${['status', 'grade', 'staffName'].includes(k) ? value(r, k, true) : esc(value(r, k, true))}</td>`).join('')}</tr>`).join('')
            || `<tr><td colspan="${cols.length + 1}" class="empty">No staff match these filters.</td></tr>`}</tbody>
        </table></div>
        ${RS.signatures ? signatureBlock() : ''}
        ${printFooter(c.branch || undefined)}
      </article>`;
    return { c, list, cols, title };
  };
  $('#rf').addEventListener('input', draw);
  $('#reset').onclick = () => { try { localStorage.removeItem('hr.report'); } catch { /* ignore */ } render(el); };
  draw();

  $('#csv').onclick = () => {
    const { list, cols, c } = draw();
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    downloadText(`report-${year}.csv`, [cols.map(([, l]) => q(l)).join(','), ...list.map(r => cols.map(([k]) => q(value(r, k, false))).join(','))].join('\r\n'));
  };
  $('#xlsx').onclick = async () => {
    const { list, cols, title, c } = draw();
    if (!cols.length) return toast('Choose at least one column.', 'err');
    const XLSX = await loadXLSX();
    const aoa = [[title], [filterText(c) || 'All staff'], [], cols.map(([, l]) => l),
      ...list.map(r => cols.map(([k]) => { const v = value(r, k, false); return NUM.has(k) && v !== '' ? Number(v) : v; }))];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    autoWidth(ws, cols.map(([k]) => ['strengths', 'improvements', 'goals', 'comment'].includes(k) ? 40 : k === 'staffName' ? 24 : 14));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Report');
    XLSX.writeFile(wb, `report-${year}${c.department ? '-' + c.department.replace(/\W+/g, '-') : ''}.xlsx`);
  };
}
