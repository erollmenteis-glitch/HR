// Finance (read-only): current salaries, promotions & salary changes, salary-certificate requests.
// For the Finance role (viewSalary) and HR (manageSalary). Finance cannot change anything here.
import { db, doc, getDoc, getDocs, updateDoc, collection, query, where, serverTimestamp } from '../firebase.js';
import { state, can } from '../state.js';
import { $, $$, esc, fmtDate } from '../ui.js';
import { money, bindLetters } from './career.js';
import { loadXLSX } from './staff-import.js';
import { brWhere, allBranches } from '../scope.js';
import { loadRanges, rangeFor, rangeStatus, statusBadge, rangesTab, salaryUpdates, updatesTab, UPDATE_KINDS } from './salary-ranges.js';
import { loadLevels, levelOf, levelName, loadJDs } from './orgchart.js';

const ms = t => t?.toMillis?.() ?? (t ? new Date(t).getTime() : 0);
const rows = s => s.docs.map(d => ({ id: d.id, ...d.data() }));
const autoWidth = ws => { const a = window.XLSX.utils.sheet_to_json(ws, { header: 1 }); ws['!cols'] = (a[0] || []).map((_, i) => ({ wch: Math.min(50, Math.max(10, ...a.map(r => String(r[i] ?? '').length + 2))) })); };
export const canFinance = () => can('viewSalary') || can('manageSalary');
// filter (kept while switching tabs)
const F = { q: '', dep: '', pos: '', st: '', reason: '', status: '' };
const low = s => (s || '').toString().trim().toLowerCase();
// a row matches when it passes every filter it has a value for (e.g. "reason" only applies to promotions & salary changes)
const matchF = (o, f = F) => (!f.q || f.q.split(/\s+/).every(w => o.q.includes(w))) && (!f.dep || o.dep.some(d => low(d) === f.dep))
  && (!f.pos || o.pos.some(x => low(x) === f.pos)) && ['st', 'reason', 'status'].every(k => !f[k] || o[k] === undefined || o[k] === f[k]);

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
  // grades of the last evaluation (this year, else last year) for the yearly increase; HR only
  const grades = {};
  const yr = Number(state.year) || new Date().getFullYear();
  if (can('manageSalary')) for (const y of [String(yr - 1), String(yr)]) {
    const ev = await getDocs(query(collection(db, 'evaluations'), where('year', '==', y), ...brWhere())).then(rows).catch(() => []);
    for (const e of ev) if (e.uid && e.scores?.grade) grades[e.uid] = e.scores.grade;
  }
  const upd = salaryUpdates(cfg, { users: current, payBy, changes, grades, year: new Date().getFullYear() });
  // what each row can be filtered by
  const uq = u => u ? [u.name, u.khmerName, u.employeeId, u.position, u.department, u.email].join(' ') : '';
  const stOf = u => { const p = payBy[u.id], rg = rangeFor(cfg, u.position); return !p ? 'nosalary' : !rg ? 'norange' : rangeStatus(p.salary, p.currency, rg, u.employmentStatus === 'probation')?.k || 'norange'; };
  const updF = upd.map(x => ({ q: low(uq(x.u)), dep: [x.u.department], pos: [x.u.position] }));
  const salF = current.map(u => ({ q: low(uq(u)), dep: [u.department], pos: [u.position], st: stOf(u) }));
  const chgF = changes.map(c => { const u = byId[c.uid]; return { q: low([c.staffName, uq(u), c.fromPosition, c.toPosition, c.reason, c.letter?.refNo].join(' ')),
    dep: [u?.department, c.fromDepartment, c.toDepartment], pos: [u?.position, c.fromPosition, c.toPosition], reason: c.reason || '' }; });
  const reqF = reqs.map(r => { const u = byId[r.uid]; return { q: low([r.staffName, uq(u), r.purpose, r.letter?.refNo].join(' ')), dep: [r.department, u?.department], pos: [r.position, u?.position], status: r.status || '' }; });
  const uniq = a => [...new Map(a.filter(Boolean).map(x => [low(x), x.trim()])).values()].sort((x, y) => x.localeCompare(y));
  const depOpts = uniq(users.map(u => u.department)), posOpts = uniq([...users.map(u => u.position), ...changes.flatMap(c => [c.fromPosition, c.toPosition])]);
  const sel = (id, all, opts, cur) => `<select id="${id}"><option value="">${all}</option>${opts.map(([v, t]) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  el.innerHTML = `
    <div class="page-head"><h1>Finance</h1><div class="btn-row"><button class="btn" id="xl">⬇ Excel</button></div></div>
    <p class="muted"><span>Salaries, promotions and salary certificate requests.</span> ${can('manageSalary') ? '' : '<span>Read only – changes are made by HR.</span>'}</p>
    <div class="tabs">
      <a href="#/finance/changes" class="tab ${tab === 'changes' ? 'on' : ''}">💼 <span>Promotions &amp; salary changes</span>${nNew ? ` <span class="badge b-blue">${nNew} <span>new</span></span>` : ''}</a>
      <a href="#/finance/requests" class="tab ${tab === 'requests' ? 'on' : ''}">💵 <span>Salary certificate requests</span>${rNew ? ` <span class="badge b-blue">${rNew} <span>new</span></span>` : ''}</a>
      <a href="#/finance/salaries" class="tab ${tab === 'salaries' ? 'on' : ''}">📋 <span>Current salaries</span></a>
      <a href="#/finance/ranges" class="tab ${tab === 'ranges' ? 'on' : ''}">📊 <span>Salary ranges</span></a>
      <a href="#/finance/updates" class="tab ${tab === 'updates' ? 'on' : ''}">🔄 <span>Salary update list</span>${upd.length ? ` <span class="badge b-amber">${upd.length}</span>` : ''}</a>
    </div>
    <div class="filter-bar" id="fin-filter">
      <input type="search" id="ff-q" placeholder="Search name, ID, position…" value="${esc(F.q)}">
      ${tab === 'ranges' ? '' : sel('ff-dep', 'All departments', depOpts.map(d => [low(d), d]), F.dep)}
      ${sel('ff-pos', 'All positions', posOpts.map(x => [low(x), x]), F.pos)}
      ${tab === 'salaries' ? sel('ff-st', 'All range statuses', [['in', 'Within range'], ['prob', 'Probation salary'], ['below', 'Below range'], ['above', 'Above range'], ['norange', 'No range set'], ['nosalary', 'No salary recorded']], F.st) : ''}
      ${tab === 'changes' ? sel('ff-reason', 'All reasons', uniq(changes.map(c => c.reason)).map(x => [x, x]), F.reason) : ''}
      ${tab === 'requests' ? sel('ff-status', 'All statuses', uniq(reqs.map(r => r.status)).map(x => [x, REQ_STATUS[x]?.label || x]), F.status) : ''}
      <button type="button" class="btn btn-sm btn-ghost" id="ff-clear">✕ Clear</button>
      <span class="muted small" id="ff-count"></span>
    </div>
    <div class="card" id="fin-body">
    ${tab === 'ranges' ? '<div id="sr-root"></div>' : tab === 'updates' ? '<div id="su-root"></div>' : tab === 'salaries' ? `
      <div class="stats">${Object.entries(totals).map(([c, t]) => `<div class="stat"><div class="stat-label">Monthly total (${c})</div><div class="stat-value" data-no-i18n data-total="${c}">${money(t, c)}</div></div>`).join('')}
        <div class="stat"><div class="stat-label">Staff with a recorded salary</div><div class="stat-value" id="fin-withpay">${current.filter(u => payBy[u.id]).length}<small>/${current.length}</small></div></div></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Employee ID</th><th>Department</th><th>Position</th><th class="num">Monthly salary</th><th>Since</th><th>Salary range</th><th>In range</th></tr></thead><tbody>
        ${current.map((u, i) => { const p = payBy[u.id]; return `<tr data-i="${i}"><td data-no-i18n><b>${esc(u.name)}</b></td><td>${esc(u.employeeId || '-')}</td><td data-no-i18n>${esc(u.department || '-')}</td>
          <td data-no-i18n>${esc(u.position || '-')}</td><td class="num" data-no-i18n>${p ? money(p.salary, p.currency) : '<span class="muted">–</span>'}</td><td>${p ? fmtDate(p.effectiveDate) : ''}</td>
          <td class="nowrap" data-no-i18n>${(r => r ? `${money(r.min, r.currency)} – ${money(r.max, r.currency)}` : '<span class="muted">–</span>')(rangeFor(cfg, u.position))}</td>
          <td class="nowrap">${statusBadge(p && rangeStatus(p.salary, p.currency, rangeFor(cfg, u.position), u.employmentStatus === 'probation'))}</td></tr>`; }).join('')}
      </tbody></table></div>`
    : tab === 'requests' ? (reqs.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Requested</th><th>Staff</th><th>Purpose</th><th>Status</th><th>Reference no.</th><th></th></tr></thead><tbody>
        ${reqs.map((r, i) => `<tr data-i="${i}" class="${isNew(r.createdAt) || isNew(r.decidedAt) ? 'row-new' : ''}"><td class="nowrap">${fmtDate(r.createdAt?.toDate?.())}</td>
          <td data-no-i18n><b>${esc(r.staffName)}</b><div class="muted small">${esc(r.department || '')}</div></td><td data-no-i18n>${esc(r.purpose || '-')}</td>
          <td><span class="badge ${REQ_STATUS[r.status]?.cls || 'b-gray'}">${esc(REQ_STATUS[r.status]?.label || r.status)}</span></td>
          <td data-no-i18n>${esc(r.letter?.refNo || '')}</td><td>${r.status === 'issued' ? `<button class="btn btn-sm" data-req="${r.id}">📄 View letter</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">No salary certificate requests yet.</p>')
    : (changes.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Effective</th><th>Staff</th><th>Reason</th><th>Position</th><th class="num">Salary</th><th class="num">Change</th><th></th></tr></thead><tbody>
        ${changes.map((c, i) => { const sal = c.newSalary !== '' && c.newSalary != null, old = Number(c.oldSalary), pct = sal && old && (c.oldCurrency || c.currency) === c.currency ? (c.newSalary - old) / old * 100 : null;
          return `<tr data-i="${i}" class="${isNew(c.createdAt) ? 'row-new' : ''}"><td class="nowrap">${fmtDate(c.effectiveDate)}</td>
          <td data-no-i18n><b>${esc(c.staffName || byId[c.uid]?.name || '')}</b><div class="muted small">${esc(byId[c.uid]?.department || '')}</div></td><td>${esc(c.reason || '')}</td>
          <td data-no-i18n>${c.toPosition && c.toPosition !== c.fromPosition ? `${esc(c.fromPosition || '-')} → <b>${esc(c.toPosition)}</b>` : '<span class="muted">–</span>'}</td>
          <td class="num nowrap" data-no-i18n>${sal ? `${c.oldSalary !== '' && c.oldSalary != null ? `${money(c.oldSalary, c.oldCurrency || c.currency)} → ` : ''}<b>${money(c.newSalary, c.currency)}</b>` : '<span class="muted">–</span>'}</td>
          <td class="num">${pct == null ? '' : `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`}</td>
          <td>${c.letter ? `<button class="btn btn-sm" data-letter="${c.id}">📄 <span data-no-i18n>${esc(c.letter.refNo)}</span></button>` : ''}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<p class="empty">No promotions or salary changes recorded yet.</p>')}
    </div>`;
  bindLetters($('#fin-body'), changes);
  let rngF = {}; // filter data of the Salary ranges tab (one row per position)
  if (tab === 'updates') updatesTab($('#su-root'), { cfg, list: upd, done: () => render(el, 'updates') });
  if (tab === 'ranges') {
    const [lv, jds] = await Promise.all([loadLevels(), loadJDs()]);
    const k = s => (s || '').trim().toLowerCase(), seenPos = new Set(), positions = [];
    for (const t of [...jds.map(j => j.title), ...current.map(u => u.position)]) if (t && !seenPos.has(k(t))) { seenPos.add(k(t)); positions.push(t.trim()); }
    const people = current.map(u => ({ position: u.position, salary: payBy[u.id]?.salary, currency: payBy[u.id]?.currency, probation: u.employmentStatus === 'probation' }));
    rangesTab($('#sr-root'), { cfg, positions, people, lv, levelOf, levelName, done: () => render(el, 'ranges') });
    // positions: search also finds the people in the position and the department of its job description
    const jdDep = Object.fromEntries(jds.map(j => [low(j.title), j.department]));
    rngF = Object.fromEntries(positions.map(t => { const st = current.filter(u => low(u.position) === low(t));
      return [low(t), { q: low([t, ...st.map(uq)].join(' ')), dep: [jdDep[low(t)], ...st.map(u => u.department)], pos: [t] }]; }));
  }
  // ---- filter
  const list = { salaries: salF, changes: chgF, requests: reqF, updates: updF }[tab];
  // only the filters shown on this tab
  const curF = () => Object.fromEntries(Object.entries({ q: 'ff-q', dep: 'ff-dep', pos: 'ff-pos', st: 'ff-st', reason: 'ff-reason', status: 'ff-status' }).map(([k, id]) => [k, $('#' + id, el) ? F[k] : '']));
  const apply = () => {
    const rows = tab === 'ranges' ? $$('#sr-tbl tbody tr[data-k]', el) : tab === 'updates' ? $$('#su-tbl tbody tr[data-i]', el) : $$('#fin-body tbody tr[data-i]', el);
    let shown = 0; const tot = {}; let withPay = 0;
    const f = curF();
    const kindSel = tab === 'updates' ? $('#su-kind', el)?.value : '';
    rows.forEach(tr => { const o = tab === 'ranges' ? rngF[tr.dataset.k] : list[tr.dataset.i]; const ok = (!o || matchF(o, f)) && (!kindSel || tr.dataset.kind === kindSel); tr.hidden = !ok;
      if (!ok) { const c = tr.querySelector('[data-pick]'); if (c) c.checked = false; }
      if (ok) { shown++; if (tab === 'salaries') { const p = payBy[current[tr.dataset.i].id]; if (p) { withPay++; tot[p.currency || 'USD'] = (tot[p.currency || 'USD'] || 0) + Number(p.salary || 0); } } } });
    const filtered = Object.values(f).some(Boolean);
    $('#ff-count', el).textContent = filtered ? `${shown} / ${rows.length} shown` : '';
    $('#ff-clear', el).hidden = !filtered;
    if (tab === 'updates') $('#su-root', el)?._sync?.();
    if (tab === 'salaries') { $$('[data-total]', el).forEach(d => d.textContent = money(tot[d.dataset.total] || 0, d.dataset.total));
      $('#fin-withpay', el).innerHTML = `${withPay}<small>/${shown}</small>`; }
  };
  const bindF = (id, k, ev = 'change') => { const i = $('#' + id, el); if (i) i.addEventListener(ev, () => { F[k] = k === 'q' ? low(i.value) : i.value; apply(); }); };
  $('#su-kind', el)?.addEventListener('change', () => apply());
  bindF('ff-q', 'q', 'input'); bindF('ff-dep', 'dep'); bindF('ff-pos', 'pos'); bindF('ff-st', 'st'); bindF('ff-reason', 'reason'); bindF('ff-status', 'status');
  $('#ff-clear', el).onclick = () => { Object.keys(F).forEach(k => F[k] = ''); $$('#fin-filter input, #fin-filter select', el).forEach(i => i.value = ''); apply(); };
  apply();
  $$('[data-req]', el).forEach(b => b.onclick = async () => { const { printLetter } = await import('./requests.js'); printLetter(reqs.find(r => r.id === b.dataset.req)); });
  $('#xl').onclick = async () => {
    const XLSX = await loadXLSX(), wb = XLSX.utils.book_new(), xf = curF(); // only the rows that match the filter
    const add = (name, aoa) => { const s = XLSX.utils.aoa_to_sheet(aoa); autoWidth(s); XLSX.utils.book_append_sheet(wb, s, name); };
    add('Salaries', [['Name', 'Employee ID', 'Department', 'Position', 'Monthly salary', 'Currency', 'Since', 'Range minimum', 'Range maximum', 'In range', 'Salary ÷ midpoint'],
      ...current.filter((u, i) => matchF(salF[i], xf)).map(u => { const p = payBy[u.id], r = rangeFor(cfg, u.position), st = p && rangeStatus(p.salary, p.currency, r, u.employmentStatus === 'probation');
        return [u.name, u.employeeId || '', u.department || '', u.position || '', p ? Number(p.salary) : '', p?.currency || '', p?.effectiveDate || '', r?.min ?? '', r?.max ?? '', st?.label || '', st ? st.compa / 100 : '']; })]);
    add('Salary ranges', [['Position', 'Probation salary', 'Minimum', 'Midpoint', 'Maximum', 'Currency'],
      ...Object.values(cfg.positions).map(x => rangeFor(cfg, x.title)).filter(Boolean).sort((a, b) => a.title.localeCompare(b.title)).map(r => [r.title, r.probation ?? '', r.min, r.mid, r.max, r.currency])]);
    add('Salary update list', [['Name', 'Employee ID', 'Department', 'Position', 'Type', 'Grade', 'Current salary', 'Suggested new salary', 'Currency', 'Why'],
      ...upd.filter((x, i) => matchF(updF[i], xf)).map(x => [x.u.name, x.u.employeeId || '', x.u.department || '', x.u.position || '', UPDATE_KINDS[x.kind].label, x.grade || '', x.current ?? '', x.amount, x.currency, x.why])]);
    add('Changes', [['Effective', 'Staff', 'Reason', 'From position', 'To position', 'Old salary', 'New salary', 'Currency', 'Letter'],
      ...changes.filter((c, i) => matchF(chgF[i], xf)).map(c => [c.effectiveDate || '', c.staffName || '', c.reason || '', c.fromPosition || '', c.toPosition || '', c.oldSalary ?? '', c.newSalary ?? '', c.currency || '', c.letter?.refNo || ''])]);
    add('Salary requests', [['Requested', 'Staff', 'Department', 'Purpose', 'Status', 'Reference no.'],
      ...reqs.filter((r, i) => matchF(reqF[i], xf)).map(r => [r.createdAt?.toDate?.().toISOString().slice(0, 10) || '', r.staffName, r.department || '', r.purpose || '', r.status, r.letter?.refNo || ''])]);
    XLSX.writeFile(wb, `Finance ${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  // mark as seen (Finance only)
  if ((nNew || rNew) && can('viewSalary') && !can('manageSalary')) {
    updateDoc(doc(db, 'users', state.profile.id), { finSeenAt: serverTimestamp() }).catch(() => {});
    setTimeout(() => { state.profile.finSeenAt = new Date(); import('../notifications.js').then(m => m.refreshBell?.()).catch(() => {}); }, 1500);
  }
}
