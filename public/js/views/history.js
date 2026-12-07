// Staff history.
//   #/history        → Staff movements report (joined, left, promotions, probation results, suspensions) for a period
//   #/history/{uid}  → one person's full history: timeline + evaluation results, printable and exportable to Excel
// Each source is loaded separately; sections the viewer has no permission for are simply left out.
import { db, doc, getDoc, getDocs, collection, query, where } from '../firebase.js';
import { state, can, STAFF_TYPES } from '../state.js';
import { $, $$, esc, toast, fmtDate } from '../ui.js';
import { printHeader, printFooter } from './settings.js';
import { loadXLSX } from './staff-import.js';
import { DOC_CATEGORIES } from '../defaults.js';
import { brWhere, brWhereFor } from '../scope.js';

const CATS = {
  employment: { label: 'Employment', icon: '🧑‍💼' }, probation: { label: 'Probation', icon: '🌱' }, career: { label: 'Career & salary', icon: '💼' },
  evaluation: { label: 'Evaluation', icon: '📝' }, letters: { label: 'Letters', icon: '📄' }, documents: { label: 'Documents', icon: '📁' },
  discipline: { label: 'Suspension', icon: '⛔' }
};
const STATUS_TXT = { probation: 'On probation', fulltime: 'Full-time staff', resigned: 'Resigned', probation_failed: 'Probation not passed', suspended: 'Suspended' };
const iso = v => { if (!v) return ''; const d = v.toDate ? v.toDate() : new Date(v); return isNaN(d) ? '' : d.toISOString().slice(0, 10); };
const rows = s => s.docs.map(d => ({ id: d.id, ...d.data() }));
const settled = async p => { try { return await p; } catch { return null; } };
const money = (n, c) => import('./career.js').then(m => m.money(n, c));
const autoWidth = ws => { const a = window.XLSX.utils.sheet_to_json(ws, { header: 1 }); ws['!cols'] = (a[0] || []).map((_, i) => ({ wch: Math.min(60, Math.max(10, ...a.map(r => String(r[i] ?? '').length + 2))) })); };

export async function render(el, uid) {
  if (uid) return renderPerson(el, uid);
  if (!can('viewStaff')) { location.hash = `#/history/${state.profile.id}`; return; }
  return renderMovements(el);
}

// ---------------------------------------------------------------- one person
export async function collectHistory(uid) {
  const u = (await getDoc(doc(db, 'users', uid))).data();
  if (!u) return null;
  const me = uid === state.profile.id;
  const q = (c, f = 'uid') => settled(getDocs(query(collection(db, c), where(f, '==', uid), ...brWhereFor(uid))).then(rows));
  const [probs, evals, months, career, reqs, docs, susp] = await Promise.all([
    me || can('manageProbation') ? q('probations') : null,
    me || can('manageEvaluations') || can('viewReports') ? q('evaluations') : null,
    me || can('manageEvaluations') || can('viewReports') ? q('monthlyKpis') : null,
    me || can('manageSalary') || can('viewSalary') ? q('careerChanges') : null,
    me || can('manageRequests') ? q('requests') : null,
    me || can('viewAllDocuments') || can('manageDocuments') ? q('documents', 'ownerUid') : null,
    can('manageStaff') ? q('suspensions') : null
  ]);
  const ev = [];
  const add = (date, cat, title, detail = '') => date && ev.push({ date: iso(date), cat, title, detail });
  // employment
  const firstPos = career?.slice().sort((a, b) => (a.effectiveDate || '').localeCompare(b.effectiveDate || '')).find(c => c.fromPosition)?.fromPosition;
  add(u.startDate, 'employment', 'Joined the school', [firstPos || u.position, u.department].filter(Boolean).join(' · '));
  add(u.confirmedDate, 'employment', 'Confirmed as full-time staff');
  add(u.termsAcceptedAt, 'employment', 'Accepted the terms and conditions');
  if (u.resignDate) add(u.resignDate, 'employment', 'Resignation received', u.resignReason || '');
  if (u.lastWorkingDay) add(u.lastWorkingDay, 'employment', 'Last working day');
  // probation
  for (const p of probs || []) {
    add(p.startDate, 'probation', 'Probation started', `${fmtDate(p.startDate)} → ${fmtDate(p.originalEndDate || p.endDate)}`);
    for (const x of p.extensions || []) add(x.at || x.from, 'probation', 'Probation extended', `→ ${fmtDate(x.to)}`);
    if (p.status === 'passed') add(p.decidedAt || p.effectiveDate, 'probation', 'Probation passed', p.recommendation ? `Average ${p.review?.average ?? '-'}` : '');
    if (p.status === 'failed') add(p.decidedAt, 'probation', 'Probation not passed', p.hrComment || '');
    if (p.status === 'closed') add(p.closedAt, 'probation', 'Probation closed', p.closedReason || '');
  }
  // career
  for (const c of career || []) {
    const parts = [];
    if (c.toPosition && c.toPosition !== c.fromPosition) parts.push(`${c.fromPosition || '-'} → ${c.toPosition}`);
    if (c.toDepartment && c.toDepartment !== c.fromDepartment) parts.push(`${c.fromDepartment || '-'} → ${c.toDepartment}`);
    if (c.newSalary != null && c.newSalary !== '') parts.push(`${c.oldSalary !== '' && c.oldSalary != null ? `${await money(c.oldSalary, c.oldCurrency || c.currency)} → ` : ''}${await money(c.newSalary, c.currency)}`);
    add(c.effectiveDate, 'career', c.reason || 'Change', parts.join(' · ') + (c.letter ? ` · ${c.letter.refNo}` : ''));
  }
  // evaluations
  for (const e of evals || []) {
    add(e.submittedAt, 'evaluation', `Self-assessment ${e.year} submitted`);
    add(e.evaluatedAt, 'evaluation', `Evaluation ${e.year} completed`, e.scores?.total != null ? `${e.scores.total}% · Grade ${e.scores.grade || '-'}${e.evaluatorName ? ` · ${e.evaluatorName}` : ''}` : '');
    add(e.acknowledgedAt, 'evaluation', `Evaluation ${e.year} acknowledged`);
  }
  // letters
  for (const r of reqs || []) if (r.status === 'issued') add(r.letter?.issueDate || r.decidedAt, 'letters', `Letter issued: ${({ recommendation: 'Recommendation letter', employment: 'Employment certificate', salary: 'Salary certificate' })[r.type] || r.type}`, `${r.letter?.refNo || ''}${r.purpose ? ` · ${r.purpose}` : ''}`);
  // documents
  for (const d of docs || []) add(d.createdAt, 'documents', `Document added: ${d.title || d.fileName}`, DOC_CATEGORIES[d.category] || d.category || '');
  // suspensions (HR only)
  if (can('manageStaff')) {
    const list = susp || [];
    const legacy = [...(u.suspensionHistory || []), ...(u.suspension?.reason !== undefined && !list.some(s => s.status === 'active') ? [u.suspension] : [])];
    for (const s of [...list, ...legacy]) {
      add(s.from, 'discipline', 'Suspended', [s.until ? `until ${fmtDate(s.until)}` : 'until further notice', s.reason].filter(Boolean).join(' · '));
      if (s.liftedAt) add(s.liftedAt, 'discipline', 'Suspension lifted', s.outcome || '');
    }
  } else if (u.employmentStatus === 'suspended') add(u.suspension?.from, 'discipline', 'Suspended', u.suspension?.until ? `until ${fmtDate(u.suspension.until)}` : '');
  ev.sort((a, b) => b.date.localeCompare(a.date));
  const evalRows = (evals || []).sort((a, b) => String(b.year).localeCompare(String(a.year))).map(e => ({
    year: e.year, position: e.position, status: e.status, kpi: e.scores?.kpi, comp: e.scores?.competency, total: e.scores?.total, grade: e.scores?.grade,
    months: (months || []).filter(m => m.year === e.year && m.status === 'approved').length, evaluator: e.evaluatorName
  }));
  return { u: { id: uid, ...u }, events: ev, evalRows, hidden: { evals: !evals, career: !career, probs: !probs } };
}

function yearsOfService(start, end) {
  if (!start) return '-';
  const a = new Date(start), b = end ? new Date(end) : new Date();
  const m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0);
  return m < 0 ? '-' : `${Math.floor(m / 12)} y ${m % 12} m`;
}

async function renderPerson(el, uid) {
  if (uid !== state.profile.id && !can('viewStaff')) { el.innerHTML = '<div class="card empty">You can only see your own history.</div>'; return; }
  const h = await collectHistory(uid).catch(() => null);
  if (!h) { el.innerHTML = '<div class="card empty">Staff member not found.</div>'; return; }
  const { u, events, evalRows } = h;
  const used = [...new Set(events.map(e => e.cat))];
  el.innerHTML = `
    <div class="page-head no-print">${can('viewStaff') ? '<a href="#/history" class="link">← Staff history</a>' : '<span></span>'}
      <div class="btn-row"><button class="btn" id="xl">⬇ Excel</button><button class="btn" onclick="window.print()">🖨 Print / PDF</button></div></div>
    <article class="card form-doc">
      ${printHeader('Staff history report', `<span data-no-i18n>${esc(u.name)}</span> · <span>printed</span> ${fmtDate(new Date())}`, u.branch || '')}
      <dl class="info-grid">
        <div><dt>Employee name</dt><dd data-no-i18n>${esc(u.name)}</dd></div><div><dt>Employee ID</dt><dd>${esc(u.employeeId || '-')}</dd></div>
        <div><dt>Position</dt><dd data-no-i18n>${esc(u.position || '-')}</dd></div><div><dt>Department</dt><dd data-no-i18n>${esc(u.department || '-')}</dd></div>
        ${u.branch ? `<div><dt>Branch</dt><dd data-no-i18n>${esc(u.branch)}</dd></div>` : ''}
        <div><dt>Nationality</dt><dd data-no-i18n>${esc(u.nationality || '-')}</dd></div><div><dt>Staff type</dt><dd>${esc(STAFF_TYPES[u.staffType] || '-')}</dd></div>
        <div><dt>Start date</dt><dd>${fmtDate(u.startDate)}</dd></div>
        <div><dt>Years of service</dt><dd data-no-i18n>${yearsOfService(u.startDate, u.employmentStatus === 'resigned' ? u.lastWorkingDay : '')}</dd></div>
        <div><dt>Employment status</dt><dd>${esc(STATUS_TXT[u.employmentStatus] || 'Full-time staff')}${u.active === false ? ' · <span>login off</span>' : ''}</dd></div>
      </dl>
      <section><h2>Evaluation results</h2>
        ${evalRows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Year</th><th>Position</th><th class="num">KPI %</th><th class="num">Competency %</th>
          <th class="num">Total</th><th>Grade</th><th class="num">Monthly reports approved</th><th>Evaluator</th></tr></thead><tbody>
          ${evalRows.map(r => `<tr><td>${esc(r.year)}</td><td data-no-i18n>${esc(r.position || '')}</td><td class="num">${r.kpi ?? '-'}</td><td class="num">${r.comp ?? '-'}</td>
            <td class="num"><b>${r.total ?? '-'}</b></td><td>${esc(r.grade || '-')}</td><td class="num">${r.months}</td><td data-no-i18n>${esc(r.evaluator || '')}</td></tr>`).join('')}</tbody></table></div>`
          : `<p class="muted">${h.hidden.evals ? 'You do not have permission to see evaluations.' : 'No evaluations yet.'}</p>`}
      </section>
      <section><div class="card-head"><h2>Timeline</h2>
        <div class="chips no-print"><button class="chip on" data-cat="">All</button>${used.map(c => `<button class="chip" data-cat="${c}">${CATS[c].icon} ${esc(CATS[c].label)}</button>`).join('')}</div></div>
        ${events.length ? `<ol class="timeline">${events.map(e => `<li data-cat="${e.cat}"><span class="tl-date">${fmtDate(e.date)}</span>
          <span class="tl-icon">${CATS[e.cat].icon}</span><div><b>${esc(e.title)}</b>${e.detail ? `<div class="muted small" data-no-i18n>${esc(e.detail)}</div>` : ''}</div></li>`).join('')}</ol>`
          : '<p class="muted">Nothing recorded yet.</p>'}
      </section>
      ${printFooter(u.branch || '')}
    </article>`;
  $$('.chip', el).forEach(b => b.onclick = () => {
    $$('.chip', el).forEach(x => x.classList.toggle('on', x === b));
    $$('.timeline li', el).forEach(li => li.hidden = !!b.dataset.cat && li.dataset.cat !== b.dataset.cat);
  });
  $('#xl').onclick = async () => {
    const XLSX = await loadXLSX(), wb = XLSX.utils.book_new();
    const info = [['Name', u.name], ['Employee ID', u.employeeId || ''], ['Position', u.position || ''], ['Department', u.department || ''], ['Start date', u.startDate || ''],
      ['Years of service', yearsOfService(u.startDate, u.employmentStatus === 'resigned' ? u.lastWorkingDay : '')], ['Status', STATUS_TXT[u.employmentStatus] || 'Full-time staff']];
    const s1 = XLSX.utils.aoa_to_sheet([['Date', 'Category', 'Event', 'Details'], ...events.map(e => [e.date, CATS[e.cat].label, e.title, e.detail])]);
    const s2 = XLSX.utils.aoa_to_sheet([['Year', 'Position', 'KPI %', 'Competency %', 'Total', 'Grade', 'Monthly reports approved', 'Evaluator'],
      ...evalRows.map(r => [r.year, r.position || '', r.kpi ?? '', r.comp ?? '', r.total ?? '', r.grade || '', r.months, r.evaluator || ''])]);
    const s0 = XLSX.utils.aoa_to_sheet(info);
    [s0, s1, s2].forEach(autoWidth);
    XLSX.utils.book_append_sheet(wb, s0, 'Staff'); XLSX.utils.book_append_sheet(wb, s1, 'Timeline'); XLSX.utils.book_append_sheet(wb, s2, 'Evaluations');
    XLSX.writeFile(wb, `History - ${u.name}.xlsx`);
  };
}

// ---------------------------------------------------------------- movements report
const MOVES = { joined: 'Joined', left: 'Left the school', promotion: 'Promotion / transfer', salary: 'Salary change', passed: 'Probation passed', failed: 'Probation not passed', suspended: 'Suspended' };
async function renderMovements(el) {
  const y = new Date().getFullYear();
  const pref = (() => { try { return JSON.parse(localStorage.getItem('hr.moves') || '{}'); } catch { return {}; } })();
  const from = pref.from || `${y}-01-01`, to = pref.to || `${y}-12-31`;
  const { loadUsers } = await import('./staff.js');
  const [users, career, probs, susp] = await Promise.all([loadUsers(),
    can('manageSalary') || can('viewSalary') ? settled(getDocs(query(collection(db, 'careerChanges'), ...brWhere())).then(rows)) : null,
    can('manageProbation') ? settled(getDocs(query(collection(db, 'probations'), ...brWhere())).then(rows)) : null,
    can('manageStaff') ? settled(getDocs(query(collection(db, 'suspensions'), ...brWhere())).then(rows)) : null]);
  const byId = Object.fromEntries(users.map(u => [u.id, u]));
  const all = [];
  const add = (date, type, u, detail = '') => date && all.push({ date: iso(date), type, uid: u?.id, name: u?.name || '-', department: u?.department || '', detail });
  for (const u of users) {
    add(u.startDate, 'joined', u, u.position || '');
    if (u.employmentStatus === 'resigned') add(u.lastWorkingDay || u.resignDate, 'left', u, u.resignReason || 'Resigned');
  }
  for (const c of career || []) {
    const u = byId[c.uid] || { id: c.uid, name: c.staffName };
    if ((c.toPosition && c.toPosition !== c.fromPosition) || (c.toDepartment && c.toDepartment !== c.fromDepartment))
      add(c.effectiveDate, 'promotion', u, [c.toPosition && `${c.fromPosition || '-'} → ${c.toPosition}`, c.toDepartment && `${c.fromDepartment || '-'} → ${c.toDepartment}`].filter(Boolean).join(' · '));
    if (c.newSalary != null && c.newSalary !== '') add(c.effectiveDate, 'salary', u, c.reason || '');
  }
  for (const p of probs || []) {
    const u = byId[p.uid] || { id: p.uid, name: p.staffName };
    if (p.status === 'passed') add(p.decidedAt || p.effectiveDate, 'passed', u);
    if (p.status === 'failed') { add(p.decidedAt, 'failed', u); }
  }
  const legacyS = users.flatMap(u => [...(u.suspensionHistory || []), ...(u.suspension?.reason !== undefined ? [u.suspension] : [])].map(s => ({ ...s, uid: u.id })));
  for (const s of [...(susp || []), ...(can('manageStaff') ? legacyS : [])]) add(s.from, 'suspended', byId[s.uid] || { id: s.uid, name: s.staffName }, s.reason || '');

  el.innerHTML = `
    <div class="page-head no-print"><h1>Staff history</h1>
      <div class="btn-row"><button class="btn" id="xl">⬇ Excel</button><button class="btn" onclick="window.print()">🖨 Print / PDF</button></div></div>
    <div class="card no-print"><div class="row">
      <label>Find a staff member<input id="who" list="dl-who" placeholder="Type a name…" data-no-i18n>
        <datalist id="dl-who">${users.map(u => `<option value="${esc(u.name)}">`).join('')}</datalist></label>
      <label>From<input type="date" id="from" value="${from}"></label><label>To<input type="date" id="to" value="${to}"></label>
      <label>Department<select id="dep"><option value="">All departments</option>${[...new Set(users.map(u => u.department).filter(Boolean))].sort().map(d => `<option>${esc(d)}</option>`).join('')}</select></label>
    </div></div>
    <article class="card form-doc" id="moves"></article>`;
  const draw = () => {
    const f = $('#from').value, t = $('#to').value, dep = $('#dep').value;
    try { localStorage.setItem('hr.moves', JSON.stringify({ from: f, to: t })); } catch { /* ignore */ }
    const list = all.filter(e => (!f || e.date >= f) && (!t || e.date <= t) && (!dep || e.department === dep)).sort((a, b) => b.date.localeCompare(a.date));
    const count = k => list.filter(e => e.type === k).length;
    const active = users.filter(u => u.active && !['resigned', 'probation_failed'].includes(u.employmentStatus)).length;
    $('#moves').innerHTML = `${printHeader('Staff movements report', `${fmtDate(f)} – ${fmtDate(t)}${dep ? ` · <span data-no-i18n>${esc(dep)}</span>` : ''}`)}
      <div class="stats">${[['Current staff', active], ['Joined', count('joined')], ['Left the school', count('left')], ...(career ? [['Promotion / transfer', count('promotion')]] : []),
        ...(probs ? [['Probation passed', count('passed')]] : [])].map(([l, n]) => `<div class="stat"><div class="stat-label">${esc(l)}</div><div class="stat-value">${n}</div></div>`).join('')}</div>
      ${list.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Staff</th><th>Department</th><th>Event</th><th>Details</th></tr></thead><tbody>
        ${list.map(e => `<tr><td class="nowrap">${fmtDate(e.date)}</td><td data-no-i18n><a href="#/history/${e.uid}">${esc(e.name)}</a></td><td data-no-i18n>${esc(e.department)}</td>
          <td><span class="badge mv-${e.type}">${esc(MOVES[e.type])}</span></td><td data-no-i18n>${esc(e.detail)}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="empty">No staff movements in this period.</p>'}
      <p class="muted small no-print">Click a name to see that person's full history.${!career ? ' Promotions and salary changes need the "Promotions and salary" permission.' : ''}</p>
      ${printFooter()}`;
    return list;
  };
  let list = draw();
  ['#from', '#to', '#dep'].forEach(s => $(s).addEventListener('change', () => { list = draw(); }));
  $('#who').addEventListener('change', e => { const u = users.find(x => x.name === e.target.value); if (u) location.hash = `#/history/${u.id}`; });
  $('#xl').onclick = async () => {
    const XLSX = await loadXLSX(), wb = XLSX.utils.book_new();
    const s = XLSX.utils.aoa_to_sheet([['Date', 'Staff', 'Department', 'Event', 'Details'], ...list.map(e => [e.date, e.name, e.department, MOVES[e.type], e.detail])]);
    autoWidth(s); XLSX.utils.book_append_sheet(wb, s, 'Movements'); XLSX.writeFile(wb, `Staff movements ${$('#from').value} to ${$('#to').value}.xlsx`);
  };
}
