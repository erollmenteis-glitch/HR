// Salary ranges (pay bands) per position + salary suggestions.
// salaryRanges/school = { currency, width, promotionPct, probationPct, increase: { A: 8, … },
//   positions: { 'science teacher': { title, min, max, probation? } } }  (probation: fixed probation pay, else probationPct % of min)
// Private like salaries: read by HR (manageSalary) and Finance (viewSalary); HR for the whole school edits it (firestore.rules).
import { db, doc, getDoc, setDoc, addDoc, collection, serverTimestamp } from '../firebase.js';
import { can, state } from '../state.js';
import { $, $$, esc, toast, errMsg, fmtDate, confirmBox } from '../ui.js';
import { allBranches } from '../scope.js';
import { money } from './career.js';

const key = s => (s || '').trim().toLowerCase();
export const GRADE_KEYS = ['A', 'B', 'C', 'D', 'E'];
export const DEFAULT_RANGES = { currency: 'USD', width: 30, promotionPct: 10, probationPct: 90, increase: { A: 8, B: 6, C: 4, D: 2, E: 0 }, positions: {} };
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
// round to a "nice" amount: USD 5, KHR 10,000
export const roundPay = (n, cur = 'USD') => { const step = cur === 'KHR' ? 10000 : 5; return Math.round(n / step) * step; };
export const canEditRanges = () => can('manageSalary') && allBranches();

export async function loadRanges() {
  try { const s = await getDoc(doc(db, 'salaryRanges', 'school')); if (s.exists()) { const d = s.data(); return { ...DEFAULT_RANGES, ...d, increase: { ...DEFAULT_RANGES.increase, ...(d.increase || {}) }, positions: d.positions || {} }; } }
  catch { /* no access */ }
  return { ...DEFAULT_RANGES, increase: { ...DEFAULT_RANGES.increase }, positions: {} };
}
export async function saveRanges(cfg) {
  await setDoc(doc(db, 'salaryRanges', 'school'), { currency: cfg.currency, width: Number(cfg.width) || 0, promotionPct: Number(cfg.promotionPct) || 0,
    probationPct: Number(cfg.probationPct) || 0,
    increase: Object.fromEntries(GRADE_KEYS.map(g => [g, Number(cfg.increase[g]) || 0])), positions: cfg.positions, updatedAt: serverTimestamp() });
}
export function rangeFor(cfg, position) {
  const r = cfg?.positions?.[key(position)];
  return r && r.min > 0 && r.max >= r.min ? { ...r, mid: (Number(r.min) + Number(r.max)) / 2, currency: cfg.currency, probation: probationPay(cfg, r), probationFixed: Number(r.probation) > 0 } : null;
}
// pay during probation: the fixed amount of the position, else probationPct % of the range minimum
export const probationPay = (cfg, r) => !r ? null : Number(r.probation) > 0 ? Number(r.probation) : roundPay(Number(r.min) * (Number(cfg.probationPct) || 0) / 100, cfg.currency) || null;
// where a salary sits in its range
// probation: the person is on probation – a salary from the probation salary up to the minimum is "Probation salary", not "Below range"
export function rangeStatus(salary, cur, r, probation = false) {
  if (!r || salary == null || salary === '' || (cur || 'USD') !== r.currency) return null;
  const s = Number(salary), compa = Math.round(s / r.mid * 100);
  if (probation && r.probation && s >= r.probation && s < r.min) return { k: 'prob', label: 'Probation salary', cls: 'b-gray', compa };
  return s < r.min ? { k: 'below', label: 'Below range', cls: 'b-amber', compa } : s > r.max ? { k: 'above', label: 'Above range', cls: 'b-red', compa } : { k: 'in', label: 'Within range', cls: 'b-green', compa };
}
export const statusBadge = st => st ? `<span class="badge ${st.cls}">${esc(st.label)}</span> <span class="muted small" title="Salary ÷ midpoint of the range">${st.compa}%</span>` : '<span class="muted">–</span>';

// Suggested range for every position, from the salaries paid today.
// Position with salaries: midpoint = median salary (staff on probation are left out). Otherwise: median of its position level, or the nearest level
// with data (±20% per level). Range = midpoint ± width/2 %.
export function suggestRanges(positions, people, cfg, lv, levelOf) {
  const cur = cfg.currency, half = (Number(cfg.width) || 0) / 200, by = {}, mids = {};
  for (const p of people) if (p.salary > 0 && !p.probation && (p.currency || 'USD') === cur && p.position) (by[key(p.position)] ||= []).push(Number(p.salary));
  for (const pos of positions) { const s = by[key(pos)]; if (s) mids[key(pos)] = median(s); }
  const lvMid = {};
  for (const pos of positions) if (mids[key(pos)] != null) (lvMid[levelOf(lv, pos)] ||= []).push(mids[key(pos)]);
  const levelMid = Object.fromEntries(Object.entries(lvMid).map(([n, a]) => [n, median(a)]));
  const known = Object.keys(levelMid).map(Number);
  const out = {};
  for (const pos of positions) {
    let mid = mids[key(pos)], basis = mid != null ? 'salaries' : '';
    if (mid == null && known.length) {
      const n = levelOf(lv, pos);
      if (levelMid[n] != null) { mid = levelMid[n]; basis = 'level'; }
      else { const near = known.sort((a, b) => Math.abs(a - n) - Math.abs(b - n) || a - b)[0]; mid = levelMid[near] * Math.pow(1.2, near - n); basis = 'nearby level'; }
    }
    if (mid == null) continue;
    const s = by[key(pos)] || [];
    out[key(pos)] = { title: pos, min: roundPay(mid * (1 - half), cur), max: roundPay(mid * (1 + half), cur), basis, n: s.length,
      low: s.length ? Math.min(...s) : null, high: s.length ? Math.max(...s) : null, median: s.length ? median(s) : null };
  }
  return out;
}

// Suggested new salary for one person.
// promotion: at least +promotionPct % and at least the minimum of the new range; otherwise the increase for the last
// evaluation grade. Always kept inside the range (when there is one). No current salary: the minimum of the range.
export function suggestSalary(cfg, { current, currency, range, grade, promotion, probation, passed }) {
  const cur = currency || cfg.currency, why = [];
  if (range && range.currency !== cur && current) return null;
  let amt;
  if (probation && !promotion) {
    if (!range?.probation) return null;
    if (current > 0 && current >= range.probation) return { amount: roundPay(current, cur), currency: cur, why: 'on probation: no increase until probation is passed' };
    amt = range.probation; why.push(range.probationFixed ? 'probation salary of the position' : `probation salary = ${Number(cfg.probationPct) || 0}% of the minimum`);
    return { amount: roundPay(amt, cur), currency: cur, why: why.join(', ') };
  }
  if (!(current > 0)) {
    if (!range) return null;
    amt = range.min; why.push('starting salary = minimum of the range');
  } else if (passed && range && current < range.min) {
    amt = range.min; why.push('probation passed: raised to the minimum of the range');
  } else if (promotion) {
    const pct = Number(cfg.promotionPct) || 0; amt = current * (1 + pct / 100); why.push(`promotion +${pct}%`);
    if (range && amt < range.min) { amt = range.min; why.push('raised to the minimum of the new range'); }
  } else {
    const pct = grade ? Number(cfg.increase?.[grade]) || 0 : 0;
    amt = current * (1 + pct / 100); why.push(grade ? `grade ${grade}: +${pct}%` : 'no evaluation grade: no increase');
    if (range && amt < range.min) { amt = range.min; why.push('raised to the minimum of the range'); }
  }
  if (range && amt > range.max) { amt = Math.max(range.max, current || 0); why.push(current > range.max ? 'already above the range: kept' : 'capped at the maximum of the range'); }
  return { amount: roundPay(amt, cur), currency: cur, why: why.join(', ') };
}

// ---- Finance › Salary ranges tab
const sugCell = (s, cur, edit) => s ? `<span data-no-i18n class="nowrap">${money(s.min, cur)} – ${money(s.max, cur)}</span><br><span class="muted small">(<span>from ${s.basis}</span>)</span>
  ${edit ? ` <button type="button" class="btn btn-sm btn-ghost" data-use>Use</button>` : ''}` : '<span class="muted small">No salary data</span>';
export function rangesTab(root, { cfg, positions, people, lv, levelOf, levelName, done }) {
  const edit = canEditRanges(), cur = cfg.currency;
  const sug = suggestRanges(positions, people, cfg, lv, levelOf);
  const staffOf = pos => people.filter(p => key(p.position) === key(pos));
  const out = people.map(p => rangeStatus(p.salary, p.currency, rangeFor(cfg, p.position), p.probation)).filter(Boolean);
  const cnt = k => out.filter(s => s.k === k).length;
  const sorted = [...positions].sort((a, b) => levelOf(lv, a) - levelOf(lv, b) || a.localeCompare(b));
  const num = (pos, f) => { const r = cfg.positions[key(pos)]; return r?.[f] ?? ''; };
  root.innerHTML = `
    <div class="stats">
      <div class="stat"><div class="stat-label">Positions with a range</div><div class="stat-value">${positions.filter(p => rangeFor(cfg, p)).length}<small>/${positions.length}</small></div></div>
      <div class="stat"><div class="stat-label">Within range</div><div class="stat-value">${cnt('in')}</div></div>
      <div class="stat"><div class="stat-label">Below range</div><div class="stat-value">${cnt('below')}</div></div>
      <div class="stat"><div class="stat-label">Above range</div><div class="stat-value">${cnt('above')}</div></div>
    </div>
    <p class="muted small">The suggested range is worked out from the salaries paid today: the midpoint is the median salary of the position
      (or of its position level), and the range is the midpoint ± half the range width. Check it before you use it.</p>
    ${edit ? `<div class="row sr-settings">
      <label>Currency<select id="sr-cur"><option ${cur === 'USD' ? 'selected' : ''}>USD</option><option ${cur === 'KHR' ? 'selected' : ''}>KHR</option></select></label>
      <label>Range width (%)<input id="sr-width" type="number" min="0" max="200" value="${esc(cfg.width)}" class="w-num"></label>
      <label>Promotion increase (%)<input id="sr-promo" type="number" min="0" max="100" step="0.5" value="${esc(cfg.promotionPct)}" class="w-num"></label>
      <label>Probation salary (% of minimum)<input id="sr-prob" type="number" min="0" max="100" step="1" value="${esc(cfg.probationPct)}" class="w-num"></label>
      ${GRADE_KEYS.map(g => `<label><span>Increase for grade</span> ${g} (%)<input data-inc="${g}" type="number" min="0" max="100" step="0.5" value="${esc(cfg.increase[g])}" class="w-num"></label>`).join('')}
    </div>
    <div class="btn-row"><button type="button" class="btn" id="sr-fill">✨ Use suggestions for empty ranges</button>
      <button type="button" class="btn" id="sr-fill-all">Use all suggestions</button>
      <button type="button" class="btn btn-primary" id="sr-save">Save salary ranges</button></div>`
    : `<p class="muted small"><span>Annual increase by evaluation grade</span>: <span data-no-i18n>${GRADE_KEYS.map(g => `${g} +${cfg.increase[g]}%`).join(' · ')}</span> · <span>Promotion</span> <span data-no-i18n>+${cfg.promotionPct}%</span> · <span>Probation salary</span> <span data-no-i18n>${cfg.probationPct}%</span> <span>of the minimum</span></p>`}
    <div class="table-wrap"><table class="table" id="sr-tbl"><thead><tr><th>Position</th><th>Level</th><th class="num">Staff</th><th>Salaries paid now</th>
      <th class="num">Probation</th><th class="num">Minimum</th><th class="num">Midpoint</th><th class="num">Maximum</th><th>Suggested range</th></tr></thead><tbody>
      ${sorted.map(pos => { const k = key(pos), s = sug[k], st = staffOf(pos), r = rangeFor(cfg, pos);
        const outN = st.map(p => rangeStatus(p.salary, p.currency, r, p.probation)).filter(x => x && !['in', 'prob'].includes(x.k)).length;
        return `<tr data-k="${esc(k)}" data-title="${esc(pos)}"><td data-no-i18n><b>${esc(pos)}</b>${outN ? ` <span class="badge b-amber" title="Staff outside the range">${outN} <span>outside</span></span>` : ''}</td>
          <td class="nowrap">${esc(levelName(lv.levels.find(l => l.n === levelOf(lv, pos))) || levelOf(lv, pos))}</td><td class="num">${st.length}</td>
          <td class="nowrap" data-no-i18n>${s?.n ? `${money(s.low, cur)}${s.n > 1 ? ` – ${money(s.high, cur)}` : ''}${s.n > 2 ? `<div class="muted small">median ${money(s.median, cur)}</div>` : ''}` : '<span class="muted">–</span>'}</td>
          ${edit ? `<td class="num"><input type="number" min="0" step="any" data-f="probation" value="${esc(num(pos, 'probation'))}" placeholder="${r ? esc(roundPay(r.min * (Number(cfg.probationPct) || 0) / 100, cur)) : ''}" class="w-num" title="Empty: worked out from the minimum"></td>
            <td class="num"><input type="number" min="0" step="any" data-f="min" value="${esc(num(pos, 'min'))}" class="w-num"></td>
            <td class="num" data-mid data-no-i18n>${r ? money(r.mid, cur) : ''}</td>
            <td class="num"><input type="number" min="0" step="any" data-f="max" value="${esc(num(pos, 'max'))}" class="w-num"></td>`
          : `<td class="num" data-no-i18n>${r?.probation ? money(r.probation, cur) : '–'}</td><td class="num" data-no-i18n>${r ? money(r.min, cur) : '–'}</td><td class="num" data-no-i18n>${r ? money(r.mid, cur) : '–'}</td><td class="num" data-no-i18n>${r ? money(r.max, cur) : '–'}</td>`}
          <td data-sug>${sugCell(s, cur, edit)}</td></tr>`; }).join('') || '<tr><td colspan="9" class="empty">No positions yet.</td></tr>'}
    </tbody></table></div>`;
  if (!edit) return;
  const rowSet = (tr, min, max) => { tr.querySelector('[data-f=min]').value = min; tr.querySelector('[data-f=max]').value = max; mid(tr); };
  const mid = tr => { const a = Number(tr.querySelector('[data-f=min]').value), b = Number(tr.querySelector('[data-f=max]').value), c = $('#sr-cur', root).value;
    tr.querySelector('[data-mid]').textContent = a > 0 && b >= a ? money((a + b) / 2, c) : '';
    tr.querySelector('[data-f=probation]').placeholder = a > 0 ? roundPay(a * (Number($('#sr-prob', root).value) || 0) / 100, c) : ''; };
  $$('#sr-tbl tbody tr[data-k]', root).forEach(tr => tr.addEventListener('input', () => mid(tr)));
  $('#sr-tbl', root).addEventListener('click', e => { const b = e.target.closest('[data-use]'); if (!b) return; const tr = b.closest('tr'), s = sug[tr.dataset.k]; if (s) rowSet(tr, s.min, s.max); });
  const fill = all => { let n = 0; $$('#sr-tbl tbody tr[data-k]', root).forEach(tr => { const s = sug[tr.dataset.k];
    if (s && (all || !tr.querySelector('[data-f=min]').value)) { rowSet(tr, s.min, s.max); n++; } }); toast(`${n} range(s) filled in. Check them, then save.`); };
  $('#sr-fill', root).onclick = () => fill(false);
  $('#sr-fill-all', root).onclick = () => fill(true);
  // the suggestions depend on the width / currency: recompute them on change (keeps what is typed in the table)
  const reSuggest = () => { const c = read(); for (const k in sug) delete sug[k]; Object.assign(sug, suggestRanges(positions, people, c, lv, levelOf));
    $$('#sr-tbl tbody tr[data-k]', root).forEach(tr => { tr.querySelector('[data-sug]').innerHTML = sugCell(sug[tr.dataset.k], c.currency, true); mid(tr); }); };
  const read = () => {
    const positionsOut = { ...cfg.positions };
    for (const tr of $$('#sr-tbl tbody tr[data-k]', root)) {
      const min = tr.querySelector('[data-f=min]').value, max = tr.querySelector('[data-f=max]').value, pb = tr.querySelector('[data-f=probation]').value;
      if (min === '' && max === '') delete positionsOut[tr.dataset.k];
      else positionsOut[tr.dataset.k] = { title: tr.dataset.title, min: Number(min) || 0, max: Number(max) || 0, ...(Number(pb) > 0 ? { probation: Number(pb) } : {}) };
    }
    return { currency: $('#sr-cur', root).value, width: $('#sr-width', root).value, promotionPct: $('#sr-promo', root).value, probationPct: $('#sr-prob', root).value,
      increase: Object.fromEntries($$('[data-inc]', root).map(i => [i.dataset.inc, i.value])), positions: positionsOut };
  };
  $('#sr-width', root).onchange = reSuggest; $('#sr-cur', root).onchange = reSuggest;
  $('#sr-prob', root).oninput = () => $$('#sr-tbl tbody tr[data-k]', root).forEach(mid);
  $('#sr-save', root).onclick = async () => {
    const c = read(), bad = Object.values(c.positions).filter(r => !(r.min > 0) || !(r.max >= r.min));
    if (bad.length) return toast(`Check the range of ${bad.map(r => r.title).join(', ')}: the maximum must be at least the minimum.`, 'err');
    const badP = Object.values(c.positions).filter(r => r.probation > r.max);
    if (badP.length) return toast(`The probation salary of ${badP.map(r => r.title).join(', ')} is above the maximum.`, 'err');
    try { await saveRanges(c); toast('Salary ranges saved.'); done(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

// ---- Finance › Salary update list
// One row per person who is due a salary change, with a suggested new salary:
//   probation  – on probation, no salary yet → probation salary of the position
//   passed     – probation passed, salary below the range → minimum of the range
//   start      – no salary recorded yet → minimum of the range
//   below      – salary below the range → minimum
//   annual     – yearly increase for the last evaluation grade (not yet given this year)
export const UPDATE_KINDS = {
  probation: { label: 'Probation salary', reason: 'Starting salary', note: 'Probation salary', cls: 'b-gray' },
  passed: { label: 'Probation passed', reason: 'End of probation', note: 'Probation passed', cls: 'b-green' },
  start: { label: 'No salary yet', reason: 'Starting salary', note: 'Starting salary = minimum of the salary range', cls: 'b-gray' },
  below: { label: 'Below range', reason: 'Salary adjustment', note: 'Raised to the minimum of the salary range', cls: 'b-amber' },
  annual: { label: 'Annual increase', reason: 'Annual salary increase', note: '', cls: 'b-blue' }
};
export function salaryUpdates(cfg, { users, payBy, changes, grades, year }) {
  const out = [], raisedThisYear = new Set(changes.filter(c => (c.effectiveDate || '').startsWith(String(year)) && c.newSalary != null && c.newSalary !== ''
    && !['Starting salary', 'End of probation'].includes(c.reason)).map(c => c.uid));
  for (const u of users) {
    const p = payBy[u.id], current = Number(p?.salary) || 0, currency = p?.currency || cfg.currency, range = rangeFor(cfg, u.position);
    const probation = u.employmentStatus === 'probation', passed = !probation && !!u.confirmedDate, grade = grades[u.id] || '';
    let kind = '';
    if (probation) kind = !(current > 0) && range?.probation ? 'probation' : '';
    else if (range && range.currency === currency && current > 0 && current < range.min) kind = passed ? 'passed' : 'below';
    else if (!(current > 0) && range) kind = 'start';
    else if (current > 0 && grade && Number(cfg.increase?.[grade]) > 0 && !raisedThisYear.has(u.id)) kind = 'annual';
    if (!kind) continue;
    const sg = suggestSalary(cfg, { current, currency, range, grade: kind === 'annual' ? grade : '', probation, passed: kind === 'passed' });
    if (!sg || (current > 0 && sg.amount <= current && kind !== 'probation')) continue;
    const why = kind === 'below' ? 'raised to the minimum of the range' : sg.why;
    out.push({ u, kind, current: p ? current : null, currency: sg.currency, range, grade, amount: sg.amount, why });
  }
  const order = Object.keys(UPDATE_KINDS);
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.u.name || '').localeCompare(b.u.name || ''));
}
export function updatesTab(root, { cfg, list, done }) {
  const edit = can('manageSalary'), me = state.profile.id, today = new Date().toISOString().slice(0, 10);
  const cnt = k => list.filter(x => x.kind === k).length;
  root.innerHTML = `
    <div class="stats">${Object.entries(UPDATE_KINDS).map(([k, v]) => `<div class="stat"><div class="stat-label">${v.label}</div><div class="stat-value">${cnt(k)}</div></div>`).join('')}</div>
    <p class="muted small">Staff who are due a salary change, with a suggested new salary from the salary ranges:
      on probation without a salary → the probation salary of the position; probation passed or below the range → the minimum of the range;
      otherwise the yearly increase for the last evaluation grade (once a year). ${edit ? 'Change any amount, tick the people and apply.' : ''}</p>
    ${edit ? `<div class="row sr-settings"><label>Effective date<input type="date" id="su-date" value="${today}"></label>
      <label>Type<select id="su-kind"><option value="">All</option>${Object.entries(UPDATE_KINDS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" id="su-notify" checked> Notify the staff member in the HR system</label></div>` : ''}
    ${list.length ? `<div class="table-wrap"><table class="table" id="su-tbl"><thead><tr>${edit ? '<th><input type="checkbox" id="su-all" title="Select all"></th>' : ''}
      <th>Name</th><th>Position</th><th>Type</th><th class="num">Current salary</th><th>Salary range</th><th class="num">New salary</th><th class="num">Change</th></tr></thead><tbody>
      ${list.map((x, i) => { const own = x.u.id === me;
        return `<tr data-i="${i}" data-kind="${x.kind}">${edit ? `<td><input type="checkbox" data-pick ${own ? 'disabled title="You cannot change your own salary"' : ''}></td>` : ''}
        <td data-no-i18n><b>${esc(x.u.name)}</b><div class="muted small">${esc(x.u.employeeId || '')}</div></td>
        <td data-no-i18n>${esc(x.u.position || '-')}<div class="muted small">${esc(x.u.department || '')}</div></td>
        <td><span class="badge ${UPDATE_KINDS[x.kind].cls}">${UPDATE_KINDS[x.kind].label}</span>
          ${x.kind === 'probation' && x.u.probationEnd ? `<div class="muted small"><span>until</span> ${fmtDate(x.u.probationEnd)}</div>` : ''}
          ${x.kind === 'passed' ? `<div class="muted small"><span>since</span> ${fmtDate(x.u.confirmedDate)}</div>` : ''}
          ${x.kind === 'annual' ? `<div class="muted small"><span>Grade</span> <span data-no-i18n>${esc(x.grade)} (+${cfg.increase[x.grade]}%)</span></div>` : ''}</td>
        <td class="num nowrap" data-no-i18n>${x.current != null ? money(x.current, x.currency) : '<span class="muted">–</span>'}</td>
        <td class="nowrap small" data-no-i18n>${x.range ? `${money(x.range.min, x.range.currency)} – ${money(x.range.max, x.range.currency)}${x.range.probation ? `<div class="muted">probation ${money(x.range.probation, x.range.currency)}</div>` : ''}` : '–'}</td>
        <td class="num su-new">${edit ? `<input type="number" min="0" step="any" data-amt value="${esc(x.amount)}" class="w-num"> <span class="muted small">${esc(x.currency)}</span>` : `<b data-no-i18n>${money(x.amount, x.currency)}</b>`}
          <div class="muted small su-why" data-no-i18n>${esc(x.why)}</div></td>
        <td class="num nowrap" data-pct data-no-i18n></td></tr>`; }).join('')}
    </tbody></table></div>
    ${edit ? `<div class="btn-row"><span class="muted" id="su-sel"></span><button type="button" class="btn btn-primary" id="su-apply" disabled>Apply new salaries</button></div>` : ''}`
    : '<p class="empty">No salary changes are due. Set the salary ranges first if the list should not be empty.</p>'}`;
  const rowsEl = () => $$('#su-tbl tbody tr', root);
  const pct = tr => { const x = list[tr.dataset.i], a = edit ? Number($('[data-amt]', tr).value) : x.amount;
    $('[data-pct]', tr).textContent = x.current > 0 && a > 0 ? `${a >= x.current ? '+' : ''}${((a - x.current) / x.current * 100).toFixed(1)}%` : ''; };
  rowsEl().forEach(pct);
  if (!edit || !list.length) return;
  const picked = () => rowsEl().filter(tr => !tr.hidden && $('[data-pick]', tr).checked);
  const sync = () => { const n = picked().length; $('#su-apply', root).disabled = !n; $('#su-sel', root).textContent = n ? `${n} selected` : ''; };
  root.addEventListener('input', e => { const tr = e.target.closest('tr[data-i]'); if (tr && e.target.matches('[data-amt]')) pct(tr); });
  root.addEventListener('change', e => { if (e.target.matches('[data-pick]')) sync(); });
  $('#su-all', root).onchange = e => { rowsEl().forEach(tr => { const c = $('[data-pick]', tr); if (!tr.hidden && !c.disabled) c.checked = e.target.checked; }); sync(); };
  root._sync = sync; // the Finance filter (incl. the Type select) hides rows and calls this
  $('#su-apply', root).onclick = async () => {
    const date = $('#su-date', root).value, notify = $('#su-notify', root).checked, sel = picked();
    if (!date) return toast('Choose the effective date.', 'err');
    const bad = sel.filter(tr => !(Number($('[data-amt]', tr).value) > 0));
    if (bad.length) return toast(`Enter a new salary for ${bad.map(tr => list[tr.dataset.i].u.name).join(', ')}.`, 'err');
    if (!await confirmBox(`Apply the new salary to ${sel.length} staff, effective ${fmtDate(date)}?`)) return;
    const btn = $('#su-apply', root); btn.disabled = true; let ok = 0; const fail = [];
    for (const tr of sel) {
      const x = list[tr.dataset.i], k = UPDATE_KINDS[x.kind], amount = Number($('[data-amt]', tr).value);
      btn.textContent = `${ok + fail.length + 1} / ${sel.length}…`;
      try {
        await addDoc(collection(db, 'careerChanges'), { uid: x.u.id, staffName: x.u.name, branch: x.u.branch || '', reason: k.reason, effectiveDate: date,
          note: x.kind === 'annual' ? `Grade ${x.grade} (+${cfg.increase[x.grade]}%)` : k.note, fromPosition: x.u.position || '', toPosition: '', fromDepartment: x.u.department || '', toDepartment: '',
          newSalary: amount, currency: x.currency, oldSalary: x.current ?? '', oldCurrency: x.current != null ? x.currency : '',
          createdBy: state.profile.id, createdByName: state.profile.name, createdAt: serverTimestamp(), source: 'update-list' });
        await setDoc(doc(db, 'compensation', x.u.id), { uid: x.u.id, salary: amount, currency: x.currency, effectiveDate: date, updatedAt: serverTimestamp(), updatedBy: state.profile.name });
        if (notify) await addDoc(collection(db, 'notifications'), { uid: x.u.id, title: 'Your salary has been updated', body: `Your new salary is effective ${fmtDate(date)}. See My Profile.`,
          link: '#/profile', read: false, fromUid: state.profile.id, fromName: state.profile.name, createdAt: serverTimestamp() }).catch(e => console.warn(e));
        ok++;
      } catch (e) { fail.push(`${x.u.name}: ${errMsg(e)}`); }
    }
    toast(fail.length ? `${ok} updated. Not updated: ${fail.join('; ')}` : `${ok} salaries updated.`, fail.length ? 'err' : 'ok');
    done();
  };
}
