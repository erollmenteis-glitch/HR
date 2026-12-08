// Salary ranges (pay bands) per position + salary suggestions.
// salaryRanges/school = { currency, width, promotionPct, increase: { A: 8, … }, positions: { 'science teacher': { title, min, max } } }
// Private like salaries: read by HR (manageSalary) and Finance (viewSalary); HR for the whole school edits it (firestore.rules).
import { db, doc, getDoc, setDoc, serverTimestamp } from '../firebase.js';
import { can } from '../state.js';
import { $, $$, esc, toast, errMsg } from '../ui.js';
import { allBranches } from '../scope.js';
import { money } from './career.js';

const key = s => (s || '').trim().toLowerCase();
export const GRADE_KEYS = ['A', 'B', 'C', 'D', 'E'];
export const DEFAULT_RANGES = { currency: 'USD', width: 30, promotionPct: 10, increase: { A: 8, B: 6, C: 4, D: 2, E: 0 }, positions: {} };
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
    increase: Object.fromEntries(GRADE_KEYS.map(g => [g, Number(cfg.increase[g]) || 0])), positions: cfg.positions, updatedAt: serverTimestamp() });
}
export function rangeFor(cfg, position) {
  const r = cfg?.positions?.[key(position)];
  return r && r.min > 0 && r.max >= r.min ? { ...r, mid: (Number(r.min) + Number(r.max)) / 2, currency: cfg.currency } : null;
}
// where a salary sits in its range
export function rangeStatus(salary, cur, r) {
  if (!r || salary == null || salary === '' || (cur || 'USD') !== r.currency) return null;
  const s = Number(salary), compa = Math.round(s / r.mid * 100);
  return s < r.min ? { k: 'below', label: 'Below range', cls: 'b-amber', compa } : s > r.max ? { k: 'above', label: 'Above range', cls: 'b-red', compa } : { k: 'in', label: 'Within range', cls: 'b-green', compa };
}
export const statusBadge = st => st ? `<span class="badge ${st.cls}">${esc(st.label)}</span> <span class="muted small" title="Salary ÷ midpoint of the range">${st.compa}%</span>` : '<span class="muted">–</span>';

// Suggested range for every position, from the salaries paid today.
// Position with salaries: midpoint = median salary. Otherwise: median of its position level, or the nearest level
// with data (±20% per level). Range = midpoint ± width/2 %.
export function suggestRanges(positions, people, cfg, lv, levelOf) {
  const cur = cfg.currency, half = (Number(cfg.width) || 0) / 200, by = {}, mids = {};
  for (const p of people) if (p.salary > 0 && (p.currency || 'USD') === cur && p.position) (by[key(p.position)] ||= []).push(Number(p.salary));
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
export function suggestSalary(cfg, { current, currency, range, grade, promotion }) {
  const cur = currency || cfg.currency, why = [];
  if (range && range.currency !== cur && current) return null;
  let amt;
  if (!(current > 0)) {
    if (!range) return null;
    amt = range.min; why.push('starting salary = minimum of the range');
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
  const out = people.map(p => rangeStatus(p.salary, p.currency, rangeFor(cfg, p.position))).filter(Boolean);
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
      ${GRADE_KEYS.map(g => `<label><span>Increase for grade</span> ${g} (%)<input data-inc="${g}" type="number" min="0" max="100" step="0.5" value="${esc(cfg.increase[g])}" class="w-num"></label>`).join('')}
    </div>
    <div class="btn-row"><button type="button" class="btn" id="sr-fill">✨ Use suggestions for empty ranges</button>
      <button type="button" class="btn" id="sr-fill-all">Use all suggestions</button>
      <button type="button" class="btn btn-primary" id="sr-save">Save salary ranges</button></div>`
    : `<p class="muted small"><span>Annual increase by evaluation grade</span>: <span data-no-i18n>${GRADE_KEYS.map(g => `${g} +${cfg.increase[g]}%`).join(' · ')}</span> · <span>Promotion</span> <span data-no-i18n>+${cfg.promotionPct}%</span></p>`}
    <div class="table-wrap"><table class="table" id="sr-tbl"><thead><tr><th>Position</th><th>Level</th><th class="num">Staff</th><th>Salaries paid now</th>
      <th class="num">Minimum</th><th class="num">Midpoint</th><th class="num">Maximum</th><th>Suggested range</th></tr></thead><tbody>
      ${sorted.map(pos => { const k = key(pos), s = sug[k], st = staffOf(pos), r = rangeFor(cfg, pos);
        const outN = st.map(p => rangeStatus(p.salary, p.currency, r)).filter(x => x && x.k !== 'in').length;
        return `<tr data-k="${esc(k)}" data-title="${esc(pos)}"><td data-no-i18n><b>${esc(pos)}</b>${outN ? ` <span class="badge b-amber" title="Staff outside the range">${outN} <span>outside</span></span>` : ''}</td>
          <td class="nowrap">${esc(levelName(lv.levels.find(l => l.n === levelOf(lv, pos))) || levelOf(lv, pos))}</td><td class="num">${st.length}</td>
          <td class="nowrap" data-no-i18n>${s?.n ? `${money(s.low, cur)}${s.n > 1 ? ` – ${money(s.high, cur)}` : ''}${s.n > 2 ? `<div class="muted small">median ${money(s.median, cur)}</div>` : ''}` : '<span class="muted">–</span>'}</td>
          ${edit ? `<td class="num"><input type="number" min="0" step="any" data-f="min" value="${esc(num(pos, 'min'))}" class="w-num"></td>
            <td class="num" data-mid data-no-i18n>${r ? money(r.mid, cur) : ''}</td>
            <td class="num"><input type="number" min="0" step="any" data-f="max" value="${esc(num(pos, 'max'))}" class="w-num"></td>`
          : `<td class="num" data-no-i18n>${r ? money(r.min, cur) : '–'}</td><td class="num" data-no-i18n>${r ? money(r.mid, cur) : '–'}</td><td class="num" data-no-i18n>${r ? money(r.max, cur) : '–'}</td>`}
          <td data-sug>${sugCell(s, cur, edit)}</td></tr>`; }).join('') || '<tr><td colspan="8" class="empty">No positions yet.</td></tr>'}
    </tbody></table></div>`;
  if (!edit) return;
  const rowSet = (tr, min, max) => { tr.querySelector('[data-f=min]').value = min; tr.querySelector('[data-f=max]').value = max; mid(tr); };
  const mid = tr => { const a = Number(tr.querySelector('[data-f=min]').value), b = Number(tr.querySelector('[data-f=max]').value);
    tr.querySelector('[data-mid]').textContent = a > 0 && b >= a ? money((a + b) / 2, $('#sr-cur', root).value) : ''; };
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
      const min = tr.querySelector('[data-f=min]').value, max = tr.querySelector('[data-f=max]').value;
      if (min === '' && max === '') delete positionsOut[tr.dataset.k]; else positionsOut[tr.dataset.k] = { title: tr.dataset.title, min: Number(min) || 0, max: Number(max) || 0 };
    }
    return { currency: $('#sr-cur', root).value, width: $('#sr-width', root).value, promotionPct: $('#sr-promo', root).value,
      increase: Object.fromEntries($$('[data-inc]', root).map(i => [i.dataset.inc, i.value])), positions: positionsOut };
  };
  $('#sr-width', root).onchange = reSuggest; $('#sr-cur', root).onchange = reSuggest;
  $('#sr-save', root).onclick = async () => {
    const c = read(), bad = Object.values(c.positions).filter(r => !(r.min > 0) || !(r.max >= r.min));
    if (bad.length) return toast(`Check the range of ${bad.map(r => r.title).join(', ')}: the maximum must be at least the minimum.`, 'err');
    try { await saveRanges(c); toast('Salary ranges saved.'); done(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
