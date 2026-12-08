// Finance (read-only): current salaries, promotions & salary changes, salary-certificate requests.
// For the Finance role (viewSalary) and HR (manageSalary). Finance cannot change anything here.
import { db, doc, getDoc, getDocs, updateDoc, collection, query, where, serverTimestamp } from '../firebase.js';
import { state, can } from '../state.js';
import { $, $$, esc, fmtDate } from '../ui.js';
import { money, bindLetters } from './career.js';
import { loadXLSX } from './staff-import.js';
import { brWhere, allBranches } from '../scope.js';
import { loadRanges, rangeFor, rangeStatus, statusBadge, rangesTab } from './salary-ranges.js';
import { loadLevels, levelOf, levelName, loadJDs } from './orgchart.js';

const ms = t => t?.toMillis?.() ?? (t ? new Date(t).getTime() : 0);
const rows = s => s.docs.map(d => ({ id: d.id, ...d.data() }));
const autoWidth = ws => { const a = window.XLSX.utils.sheet_to_json(ws, { header: 1 }); ws['!cols'] = (a[0] || []).map((_, i) => ({ wch: Math.min(50, Math.max(10, ...a.map(r => String(r[i] ?? '').length + 2))) })); };
export const canFinance = () => can('viewSalary') || can('manageSalary');

async function loadAll() {
  const { loadUsers } = await import('./staff.js');
  const users = await loadUsers();
  // whole school: one query; own branch only: the salary of each person in the branch
  const payQ = allBranches() ? getDocs(collection(db, 'compensation')).then(rows).catch(() => [])
    : Promise.all(users.map(u => getDoc(doc(db, 'compensation', u.id)).then(s => s.exists() ? [{ id: s.id, ...s.data() }] : []).catch(() => []))).then(a => a.flat());
  const [pay, changes, reqs] = await Promise.all([payQ,
    getDocs(query(collection(db, 'careerChanges'), ...brWhere())).then(rows).catch(() => []),
    getDocs(query(collection(db, 'requests'), where('type', '==', 'salary'), ...brWhere())).then(rows).catch(() => [])]);
  return { users, pay, changes: changes.sort((a, b) => (b.effectiveDate || '').localeCompare(a.effectiveDate || '') || ms(b.createdAt) - ms(a.createdAt)),
    reqs: reqs.sort((a, b) => ms(b.createdAt) - ms(a.createdAt)) };
}

// 🔔 for Finance: what is new since their last visit
export async function financeAlerts() {
  if (!can('viewSalary') || can('manageSalary')) return [];
  try {
    const { changes, reqs } = await loadAll(), seen = ms(state.profile.finSeenAt);
    const n = changes.filter(c => ms(c.createdAt) > seen).length + reqs.filter(r => ms(r.createdAt) > seen || ms(r.decidedAt) > seen).length;
    return n ? [{ level: 'soon', text: `${n} new salary / promotion update(s) for Finance.`, link: '#/finance' }] : [];
  } catch { return []; }
}

export async function render(el, tab = 'changes') {
  if (!canFinance()) { el.innerHTML = '<div class="card empty">You do not have access to Finance.</div>'; return; }
  const [{ users, pay, changes, reqs }, cfg] = await Promise.all([loadAll(), loadRanges()]);
  const seen = ms(state.profile.finSeenAt), byId = Object.fromEntries(users.map(u => [u.id, u]));
  const payBy = Object.fromEntries(pay.map(p => [p.uid || p.id, p]));
  const isNew = t => can('viewSalary') && !can('manageSalary') && ms(t) > seen;
  const current = users.filter(u => !['resigned', 'probation_failed'].includes(u.employmentStatus));
  const totals = {};
  for (const u of current) { const p = payBy[u.id]; if (p) totals[p.currency || 'USD'] = (totals[p.currency || 'USD'] || 0) + Number(p.salary || 0); }
  const nNew = changes.filter(c => isNew(c.createdAt)).length, rNew = reqs.filter(r => isNew(r.createdAt) || isNew(r.decidedAt)).length;
  const { REQ_STATUS } = await import('./requests.js');
  el.innerHTML = `
    <div class="page-head"><h1>Finance</h1><div class="btn-row"><button class="btn" id="xl">⬇ Excel</button></div></div>
    <p class="muted"><span>Salaries, promotions and salary certificate requests.</span> ${can('manageSalary') ? '' : '<span>Read only – changes are made by HR.</span>'}</p>
    <div class="tabs">
      <a href="#/finance/changes" class="tab ${tab === 'changes' ? 'on' : ''}">💼 <span>Promotions &amp; salary changes</span>${nNew ? ` <span class="badge b-blue">${nNew} <span>new</span></span>` : ''}</a>
      <a href="#/finance/requests" class="tab ${tab === 'requests' ? 'on' : ''}">💵 <span>Salary certificate requests</span>${rNew ? ` <span class="badge b-blue">${rNew} <span>new</span></span>` : ''}</a>
      <a href="#/finance/salaries" class="tab ${tab === 'salaries' ? 'on' : ''}">📋 <span>Current salaries</span></a>
      <a href="#/finance/ranges" class="tab ${tab === 'ranges' ? 'on' : ''}">📊 <span>Salary ranges</span></a>
    </div>
    <div class="card" id="fin-body">
    ${tab === 'ranges' ? '<div id="sr-root"></div>' : tab === 'salaries' ? `
      <div class="stats">${Object.entries(totals).map(([c, t]) => `<div class="stat"><div class="stat-label">Monthly total (${c})</div><div class="stat-value" data-no-i18n>${money(t, c)}</div></div>`).join('')}
        <div class="stat"><div class="stat-label">Staff with a recorded salary</div><div class="stat-value">${current.filter(u => payBy[u.id]).length}<small>/${current.length}</small></div></div></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Employee ID</th><th>Department</th><th>Position</th><th class="num">Monthly salary</th><th>Since</th><th>Salary range</th><th>In range</th></tr></thead><tbody>
        ${current.map(u => { const p = payBy[u.id]; return `<tr><td data-no-i18n><b>${esc(u.name)}</b></td><td>${esc(u.employeeId || '-')}</td><td data-no-i18n>${esc(u.department || '-')}</td>
          <td data-no-i18n>${esc(u.position || '-')}</td><td class="num" data-no-i18n>${p ? money(p.salary, p.currency) : '<span class="muted">–</span>'}</td><td>${p ? fmtDate(p.effectiveDate) : ''}</td>
          <td class="nowrap" data-no-i18n>${(r => r ? `${money(r.min, r.currency)} – ${money(r.max, r.currency)}` : '<span class="muted">–</span>')(rangeFor(cfg, u.position))}</td>
          <td class="nowrap">${statusBadge(p && rangeStatus(p.salary, p.currency, rangeFor(cfg, u.position)))}</td></tr>`; }).join('')}
      </tbody></table></div>`
    : tab === 'requests' ? (reqs.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Requested</th><th>Staff</th><th>Purpose</th><th>Status</th><th>Reference no.</th><th></th></tr></thead><tbody>
        ${reqs.map(r => `<tr class="${isNew(r.createdAt) || isNew(r.decidedAt) ? 'row-new' : ''}"><td class="nowrap">${fmtDate(r.createdAt?.toDate?.())}</td>
          <td data-no-i18n><b>${esc(r.staffName)}</b><div class="muted small">${esc(r.department || '')}</div></td><td data-no-i18n>${esc(r.purpose || '-')}</td>
          <td><span class="badge ${REQ_STATUS[r.status]?.cls || 'b-gray'}">${esc(REQ_STATUS[r.status]?.label || r.status)}</span></td>
          <td data-no-i18n>${esc(r.letter?.refNo || '')}</td><td>${r.status === 'issued' ? `<button class="btn btn-sm" data-req="${r.id}">📄 View letter</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">No salary certificate requests yet.</p>')
    : (changes.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Effective</th><th>Staff</th><th>Reason</th><th>Position</th><th class="num">Salary</th><th class="num">Change</th><th></th></tr></thead><tbody>
        ${changes.map(c => { const sal = c.newSalary !== '' && c.newSalary != null, old = Number(c.oldSalary), pct = sal && old && (c.oldCurrency || c.currency) === c.currency ? (c.newSalary - old) / old * 100 : null;
          return `<tr class="${isNew(c.createdAt) ? 'row-new' : ''}"><td class="nowrap">${fmtDate(c.effectiveDate)}</td>
          <td data-no-i18n><b>${esc(c.staffName || byId[c.uid]?.name || '')}</b><div class="muted small">${esc(byId[c.uid]?.department || '')}</div></td><td>${esc(c.reason || '')}</td>
          <td data-no-i18n>${c.toPosition && c.toPosition !== c.fromPosition ? `${esc(c.fromPosition || '-')} → <b>${esc(c.toPosition)}</b>` : '<span class="muted">–</span>'}</td>
          <td class="num nowrap" data-no-i18n>${sal ? `${c.oldSalary !== '' && c.oldSalary != null ? `${money(c.oldSalary, c.oldCurrency || c.currency)} → ` : ''}<b>${money(c.newSalary, c.currency)}</b>` : '<span class="muted">–</span>'}</td>
          <td class="num">${pct == null ? '' : `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`}</td>
          <td>${c.letter ? `<button class="btn btn-sm" data-letter="${c.id}">📄 <span data-no-i18n>${esc(c.letter.refNo)}</span></button>` : ''}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<p class="empty">No promotions or salary changes recorded yet.</p>')}
    </div>`;
  bindLetters($('#fin-body'), changes);
  if (tab === 'ranges') {
    const [lv, jds] = await Promise.all([loadLevels(), loadJDs()]);
    const k = s => (s || '').trim().toLowerCase(), seenPos = new Set(), positions = [];
    for (const t of [...jds.map(j => j.title), ...current.map(u => u.position)]) if (t && !seenPos.has(k(t))) { seenPos.add(k(t)); positions.push(t.trim()); }
    const people = current.map(u => ({ position: u.position, salary: payBy[u.id]?.salary, currency: payBy[u.id]?.currency }));
    rangesTab($('#sr-root'), { cfg, positions, people, lv, levelOf, levelName, done: () => render(el, 'ranges') });
  }
  $$('[data-req]', el).forEach(b => b.onclick = async () => { const { printLetter } = await import('./requests.js'); printLetter(reqs.find(r => r.id === b.dataset.req)); });
  $('#xl').onclick = async () => {
    const XLSX = await loadXLSX(), wb = XLSX.utils.book_new();
    const add = (name, aoa) => { const s = XLSX.utils.aoa_to_sheet(aoa); autoWidth(s); XLSX.utils.book_append_sheet(wb, s, name); };
    add('Salaries', [['Name', 'Employee ID', 'Department', 'Position', 'Monthly salary', 'Currency', 'Since', 'Range minimum', 'Range maximum', 'In range', 'Salary ÷ midpoint'],
      ...current.map(u => { const p = payBy[u.id], r = rangeFor(cfg, u.position), st = p && rangeStatus(p.salary, p.currency, r);
        return [u.name, u.employeeId || '', u.department || '', u.position || '', p ? Number(p.salary) : '', p?.currency || '', p?.effectiveDate || '', r?.min ?? '', r?.max ?? '', st?.label || '', st ? st.compa / 100 : '']; })]);
    add('Salary ranges', [['Position', 'Minimum', 'Midpoint', 'Maximum', 'Currency'],
      ...Object.values(cfg.positions).map(x => rangeFor(cfg, x.title)).filter(Boolean).sort((a, b) => a.title.localeCompare(b.title)).map(r => [r.title, r.min, r.mid, r.max, r.currency])]);
    add('Changes', [['Effective', 'Staff', 'Reason', 'From position', 'To position', 'Old salary', 'New salary', 'Currency', 'Letter'],
      ...changes.map(c => [c.effectiveDate || '', c.staffName || '', c.reason || '', c.fromPosition || '', c.toPosition || '', c.oldSalary ?? '', c.newSalary ?? '', c.currency || '', c.letter?.refNo || ''])]);
    add('Salary requests', [['Requested', 'Staff', 'Department', 'Purpose', 'Status', 'Reference no.'],
      ...reqs.map(r => [r.createdAt?.toDate?.().toISOString().slice(0, 10) || '', r.staffName, r.department || '', r.purpose || '', r.status, r.letter?.refNo || ''])]);
    XLSX.writeFile(wb, `Finance ${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  // mark as seen (Finance only)
  if ((nNew || rNew) && can('viewSalary') && !can('manageSalary')) {
    updateDoc(doc(db, 'users', state.profile.id), { finSeenAt: serverTimestamp() }).catch(() => {});
    setTimeout(() => { state.profile.finSeenAt = new Date(); import('../notifications.js').then(m => m.refreshBell?.()).catch(() => {}); }, 1500);
  }
}
