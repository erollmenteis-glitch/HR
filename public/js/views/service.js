// Length of service report (Staff history → Length of service): how long each staff member has worked at the school.
import { can, STAFF_TYPES } from '../state.js';
import { $, $$, esc, fmtDate } from '../ui.js';
import { printHeader, printFooter } from './settings.js';
import { loadXLSX } from './staff-import.js';

const MILESTONES = [1, 3, 5, 10, 15, 20, 25, 30, 35, 40];
const BANDS = [['< 1 year', 0, 1], ['1 – 3 years', 1, 3], ['3 – 5 years', 3, 5], ['5 – 10 years', 5, 10], ['10+ years', 10, 999]];
const FORMER = ['resigned', 'probation_failed'];
const iso = d => d.toISOString().slice(0, 10);
const day = s => { const d = new Date(s + 'T00:00:00'); return isNaN(d) ? null : d; };

// years / months / days between two dates (from ≤ to)
export function serviceLength(from, to) {
  if (!from || !to || to < from) return null;
  let y = to.getFullYear() - from.getFullYear(), m = to.getMonth() - from.getMonth(), d = to.getDate() - from.getDate();
  if (d < 0) { m--; d += new Date(to.getFullYear(), to.getMonth(), 0).getDate(); }
  if (m < 0) { y--; m += 12; }
  return { y, m, d, years: (to - from) / (365.2425 * 86400000) };
}
export const fmtLen = l => !l ? '-' : [l.y && `${l.y} y`, l.m && `${l.m} m`, (!l.y && !l.m || l.d) && `${l.d} d`].filter(Boolean).join(' ');

function nextMilestone(start, asOf) {
  for (const n of MILESTONES) {
    const d = new Date(start); d.setFullYear(start.getFullYear() + n);
    if (d >= asOf) return { years: n, date: d, days: Math.round((d - asOf) / 86400000) };
  }
  return null;
}

export async function render(el) {
  if (!can('viewStaff')) { el.innerHTML = '<div class="card empty">You do not have access to this report.</div>'; return; }
  const { loadUsers } = await import('./staff.js');
  const users = await loadUsers();
  const pref = (() => { try { return JSON.parse(localStorage.getItem('hr.service') || '{}'); } catch { return {}; } })();
  const opts = k => [...new Set(users.map(u => u[k]).filter(Boolean))].sort();
  el.innerHTML = `
    <div class="page-head no-print"><h1>Length of service</h1>
      <div class="btn-row"><button class="btn" id="xl">⬇ Excel</button><button class="btn" onclick="window.print()">🖨 Print / PDF</button></div></div>
    <div class="card no-print"><div class="row">
      <label>As of<input type="date" id="asof" value="${iso(new Date())}"></label>
      <label>Department<select id="dep"><option value="">All departments</option>${opts('department').map(d => `<option ${pref.dep === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
      ${opts('branch').length ? `<label>Branch<select id="br"><option value="">All branches</option>${opts('branch').map(d => `<option ${pref.br === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>` : ''}
      <label>Staff type<select id="type"><option value="">All staff types</option>${Object.entries(STAFF_TYPES).map(([k, v]) => `<option value="${k}" ${pref.type === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label>Sort by<select id="sort"><option value="long" ${pref.sort !== 'short' && pref.sort !== 'name' ? 'selected' : ''}>Longest service first</option>
        <option value="short" ${pref.sort === 'short' ? 'selected' : ''}>Newest staff first</option><option value="name" ${pref.sort === 'name' ? 'selected' : ''}>Name (A–Z)</option></select></label>
    </div><label class="check"><input type="checkbox" id="former" ${pref.former ? 'checked' : ''}> Include former staff (resigned / not passed probation)</label></div>
    <article class="card form-doc" id="svc"></article>`;

  let rows = [];
  const draw = () => {
    const asOf = day($('#asof').value) || new Date(), dep = $('#dep').value, br = $('#br')?.value || '', type = $('#type').value, sort = $('#sort').value, former = $('#former').checked;
    try { localStorage.setItem('hr.service', JSON.stringify({ dep, br, type, sort, former })); } catch { /* ignore */ }
    rows = users.filter(u => (former || !FORMER.includes(u.employmentStatus)) && (!dep || u.department === dep) && (!br || u.branch === br) && (!type || u.staffType === type))
      .map(u => {
        const start = day(u.startDate || ''), left = FORMER.includes(u.employmentStatus) ? day(u.lastWorkingDay || '') : null;
        const end = left && left < asOf ? left : asOf, len = start ? serviceLength(start, end) : null;
        return { u, start, end: left, len, next: start && !left ? nextMilestone(start, asOf) : null };
      });
    rows.sort((a, b) => sort === 'name' ? a.u.name.localeCompare(b.u.name)
      : !a.len !== !b.len ? (a.len ? -1 : 1) : sort === 'short' ? (a.len?.years ?? 0) - (b.len?.years ?? 0) : (b.len?.years ?? 0) - (a.len?.years ?? 0));
    const cur = rows.filter(r => r.len && !r.end), years = cur.map(r => r.len.years);
    const avg = years.length ? years.reduce((a, b) => a + b, 0) / years.length : 0;
    const longest = cur.reduce((m, r) => !m || r.len.years > m.len.years ? r : m, null), newest = cur.reduce((m, r) => !m || r.len.years < m.len.years ? r : m, null);
    const band = BANDS.map(([l, a, b]) => [l, cur.filter(r => r.len.years >= a && r.len.years < b).length]);
    const maxBand = Math.max(1, ...band.map(x => x[1]));
    const soon = cur.filter(r => r.next && r.next.days <= 60).sort((a, b) => a.next.days - b.next.days);
    const missing = rows.filter(r => !r.start);
    $('#svc').innerHTML = `${printHeader('Length of service', `<span>As of</span> ${fmtDate(asOf)}${dep ? ` · <span data-no-i18n>${esc(dep)}</span>` : ''}`)}
      <div class="stats">
        <div class="stat"><div class="stat-label">Current staff</div><div class="stat-value">${cur.length}</div></div>
        <div class="stat"><div class="stat-label">Average length of service</div><div class="stat-value">${avg.toFixed(1)} <small>y</small></div></div>
        <div class="stat"><div class="stat-label">Longest serving</div><div class="stat-value small-val" data-no-i18n>${longest ? esc(longest.u.name) : '-'}</div><div class="stat-sub">${longest ? fmtLen(longest.len) : ''}</div></div>
        <div class="stat"><div class="stat-label">Newest</div><div class="stat-value small-val" data-no-i18n>${newest ? esc(newest.u.name) : '-'}</div><div class="stat-sub">${newest ? fmtLen(newest.len) : ''}</div></div>
      </div>
      <div class="grid-2 svc-top">
        <div><h3>Staff by length of service</h3>${band.map(([l, n]) => `<div class="bar-row"><span>${esc(l)}</span><div class="bar"><div class="b-blue" style="width:${n / maxBand * 100}%"></div></div><b>${n}</b></div>`).join('')}</div>
        <div><h3>Work anniversaries in the next 60 days</h3>${soon.length ? `<ul class="svc-soon">${soon.map(r => `<li><b data-no-i18n>${esc(r.u.name)}</b> – <span class="badge b-green">${r.next.years} <span>${r.next.years === 1 ? 'year' : 'years'}</span></span>
            <span class="muted small">${fmtDate(r.next.date)} · ${r.next.days === 0 ? '<span>today</span>' : `${r.next.days} <span>days</span>`}</span></li>`).join('')}</ul>` : '<p class="muted">None.</p>'}</div>
      </div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Department</th><th>Position</th><th>Start date</th><th>Length of service</th><th class="num">Years</th><th>Status</th><th>Next anniversary</th></tr></thead><tbody>
        ${rows.map(r => `<tr class="${r.end ? 'row-former' : ''}"><td data-no-i18n><a href="#/history/${r.u.id}"><b>${esc(r.u.name)}</b></a><div class="muted small">${esc(r.u.employeeId || '')}</div></td>
          <td data-no-i18n>${esc(r.u.department || '-')}</td><td data-no-i18n>${esc(r.u.position || '-')}</td>
          <td class="nowrap">${r.start ? fmtDate(r.start) : '<span class="badge b-amber">Start date missing</span>'}${r.end ? `<div class="muted small"><span>until</span> ${fmtDate(r.end)}</div>` : ''}</td>
          <td class="nowrap"><b>${fmtLen(r.len)}</b></td><td class="num">${r.len ? (Math.floor(r.len.years * 10) / 10).toFixed(1) : '-'}</td>
          <td>${r.end ? '<span class="badge b-gray">Former staff</span>' : r.u.employmentStatus === 'probation' ? '<span class="badge b-amber">On probation</span>' : r.u.employmentStatus === 'suspended' ? '<span class="badge b-red">Suspended</span>' : '<span class="badge b-green">Full-time staff</span>'}</td>
          <td class="nowrap">${r.next ? `${r.next.years} <span>${r.next.years === 1 ? 'year' : 'years'}</span> <span class="muted small">${fmtDate(r.next.date)}</span>` : '-'}</td></tr>`).join('')}
      </tbody></table></div>
      ${missing.length ? `<p class="note no-print"><b>${missing.length}</b> <span>staff have no start date – add it in Staff → Edit so their length of service can be calculated.</span></p>` : ''}
      ${printFooter()}`;
  };
  draw();
  ['#asof', '#dep', '#br', '#type', '#sort', '#former'].forEach(s => $(s)?.addEventListener('change', draw));
  $('#xl').onclick = async () => {
    const XLSX = await loadXLSX(), asOf = $('#asof').value;
    const aoa = [['Name', 'Employee ID', 'Department', 'Branch', 'Position', 'Staff type', 'Start date', 'End date', 'Years', 'Months', 'Days', 'Years (decimal)', 'Status', 'Next anniversary', 'Next anniversary date'],
      ...rows.map(r => [r.u.name, r.u.employeeId || '', r.u.department || '', r.u.branch || '', r.u.position || '', STAFF_TYPES[r.u.staffType] || '', r.start ? iso(r.start) : '', r.end ? iso(r.end) : '',
        r.len?.y ?? '', r.len?.m ?? '', r.len?.d ?? '', r.len ? Math.round(r.len.years * 100) / 100 : '', r.end ? 'Former staff' : (r.u.employmentStatus || 'fulltime'),
        r.next ? `${r.next.years} years` : '', r.next ? iso(r.next.date) : ''])];
    const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = aoa[0].map((h, i) => ({ wch: Math.min(40, Math.max(10, ...aoa.map(x => String(x[i] ?? '').length + 2))) }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Length of service'); XLSX.writeFile(wb, `Length of service ${asOf}.xlsx`);
  };
}
