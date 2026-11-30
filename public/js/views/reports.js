import { state, STATUS } from '../state.js';
import { $, esc, downloadText } from '../ui.js';
import { GRADES } from '../scoring.js';
import { loadAllEvaluations, statusBadge } from './evaluations.js';

export async function render(el) {
  const year = state.year;
  const evals = await loadAllEvaluations(year);
  const final = evals.filter(e => ['evaluated', 'acknowledged'].includes(e.status) && e.scores?.total != null);
  const depts = [...new Set(evals.map(e => e.department || '-'))].sort();
  const avg = list => list.length ? (list.reduce((s, e) => s + e.scores.total, 0) / list.length).toFixed(1) : '–';

  el.innerHTML = `
    <div class="page-head"><h1>Reports – ${esc(year)}</h1>
      <div class="btn-row"><button class="btn" id="csv">⬇ Export CSV (Excel)</button><button class="btn" onclick="window.print()">🖨 Print</button></div></div>
    <div class="grid-2">
      <div class="card"><h2>Grade distribution (${final.length} completed)</h2>
        ${GRADES.map(g => {
          const n = final.filter(e => e.scores.grade === g.grade).length;
          return `<div class="bar-row"><span><span class="grade g-${g.grade}">${g.grade}</span> ${esc(g.label)}</span>
            <div class="bar"><div class="g-${g.grade}" style="width:${final.length ? n / final.length * 100 : 0}%"></div></div><b>${n}</b></div>`;
        }).join('')}
      </div>
      <div class="card"><h2>By department</h2>
        <table class="table table-compact"><thead><tr><th>Department</th><th class="num">Staff</th><th class="num">Completed</th><th class="num">Avg score</th></tr></thead>
        <tbody>${depts.map(d => {
          const all = evals.filter(e => (e.department || '-') === d), f = final.filter(e => (e.department || '-') === d);
          return `<tr><td>${esc(d)}</td><td class="num">${all.length}</td><td class="num">${f.length}</td><td class="num">${avg(f)}</td></tr>`;
        }).join('')}</tbody></table>
      </div>
    </div>
    <div class="card table-wrap"><h2>All results</h2>
      <table class="table"><thead><tr><th>Staff</th><th>Department</th><th>Position</th><th>Status</th><th class="num">KPI %</th><th class="num">Competency %</th><th class="num">Total</th><th>Grade</th></tr></thead>
      <tbody>${evals.map(e => `<tr><td><a href="#/evaluation/${encodeURIComponent(e.id)}">${esc(e.staffName)}</a></td><td>${esc(e.department)}</td><td>${esc(e.position)}</td>
        <td>${statusBadge(e.status)}</td><td class="num">${e.scores?.kpi ?? '-'}</td><td class="num">${e.scores?.competency ?? '-'}</td>
        <td class="num"><b>${e.scores?.total ?? '-'}</b></td><td>${e.scores?.grade ? `<span class="grade g-${e.scores.grade}">${e.scores.grade}</span>` : '-'}</td></tr>`).join('')}</tbody></table>
    </div>`;

  $('#csv').onclick = () => {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Year', 'Employee ID', 'Name', 'Department', 'Position', 'Evaluator', 'Status', 'KPI %', 'Competency %', 'Total', 'Grade',
      'Strengths', 'Areas for improvement', 'Goals'];
    const lines = evals.map(e => [e.year, e.employeeId, e.staffName, e.department, e.position, e.evaluatorName, STATUS[e.status]?.label,
      e.scores?.kpi, e.scores?.competency, e.scores?.total, e.scores?.grade, e.review?.strengths, e.review?.improvements, e.review?.goals].map(q).join(','));
    downloadText(`evaluation-results-${year}.csv`, [head.map(q).join(','), ...lines].join('\r\n'));
  };
}
