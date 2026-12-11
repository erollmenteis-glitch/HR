// Attendance: check-in / check-out from the ZKBio CVSecurity scanners.
// attendance/{YYYY-MM}_{uid} = { uid, month, branch, name, pin, days: { d01: ['07:28:10', '17:02:44'], … } }
//   written by the ZKBio sync program (public/tools/zkbio-sync) or by HR (Excel import / manual time).
// attendanceSync/status    = last run of the sync program + today's summary (present / late / not scanned)
// attendanceSync/unmatched = ZKBio person IDs that are not found in the HR system
// settings/attendance      = work time, grace minutes, work days, alerts, links { zkbioPin: uid }
import { db, doc, getDoc, getDocs, setDoc, updateDoc, collection, query, where, serverTimestamp, arrayUnion, createLoginForStaff, loginEmailFor } from '../firebase.js';
import { state, can } from '../state.js';
import { $, $$, esc, toast, errMsg, fmtDate, openModal, confirmBox, downloadText } from '../ui.js';
import { brWhere, allBranches } from '../scope.js';
import { firebaseConfig } from '../firebase-config.js';

export const canSeeAttendance = () => can('viewAttendance') || can('manageAttendance');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DEFAULT_ATT = { workStart: '07:30', workEnd: '17:00', graceMin: 5, workDays: [1, 2, 3, 4, 5], alertTime: '08:30', telegram: false, alerts: true, links: {} };
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMin = t => { const m = /^(\d{1,2}):(\d\d)/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
const hm = t => (t || '').slice(0, 5);
const mins = m => m ? (m >= 60 ? `${Math.floor(m / 60)}h ${pad(m % 60)}′` : `${m}′`) : '';
const low = s => (s || '').toString().trim().toLowerCase();
const ms = t => t?.toMillis?.() ?? (t ? new Date(t).getTime() : 0);

export async function loadAttSettings() {
  try { const s = await getDoc(doc(db, 'settings', 'attendance')); if (s.exists()) { const d = s.data(); return { ...DEFAULT_ATT, ...d, links: d.links || {} }; } } catch { /* defaults */ }
  return { ...DEFAULT_ATT, links: {} };
}
// first scan = check-in, last = check-out; one scan only: check-in before the middle of the work day, otherwise check-out
export function dayInfo(times, s) {
  const t = [...new Set(times || [])].sort(); if (!t.length) return null;
  const ws = toMin(s.workStart), we = toMin(s.workEnd), mid = (ws + we) / 2;
  let inT = t[0], outT = t.length > 1 ? t[t.length - 1] : '';
  if (t.length === 1 && toMin(inT) >= mid) { outT = inT; inT = ''; }
  const late = inT ? Math.max(0, toMin(inT) - ws) : 0, early = outT ? Math.max(0, we - toMin(outT)) : 0;
  return { in: inT, out: outT, all: t, lateMin: late > Number(s.graceMin || 0) ? late : 0, earlyMin: early, noIn: !inT, noOut: !outT };
}
const isWorkDay = (date, s) => (s.workDays || []).includes(new Date(date + 'T00:00:00').getDay());
// staff expected at work on a day
const expected = (u, date) => u.active !== false && !u.system && !['resigned', 'probation_failed'].includes(u.employmentStatus)
  && (!u.startDate || u.startDate <= date) && !(u.employmentStatus === 'suspended');
export async function loadMonth(month) {
  const s = await getDocs(query(collection(db, 'attendance'), where('month', '==', month), ...brWhere()));
  return Object.fromEntries(s.docs.map(d => [d.data().uid, d.data()]));
}
const timesOf = (rec, date) => rec?.days?.['d' + date.slice(8)] || [];

// ---------------------------------------------------------------- 🔔
export async function attendanceAlerts() {
  if (!canSeeAttendance()) return [];
  try {
    const [st, cfg] = await Promise.all([getDoc(doc(db, 'attendanceSync', 'status')), loadAttSettings()]);
    if (!st.exists()) return [];
    const x = st.data(), out = [], age = Date.now() - ms(x.lastRun);
    if (can('manageAttendance') && x.lastRun && age > Math.max(30, 3 * (x.intervalMinutes || 5)) * 60000)
      out.push({ level: 'soon', text: `The ZKBio sync has not run since ${new Date(ms(x.lastRun)).toLocaleString('en-GB')}. Check the sync computer.`, link: '#/attendance/zkbio' });
    else if (can('manageAttendance') && x.ok === false) out.push({ level: 'soon', text: `ZKBio sync error: ${x.message || ''}`, link: '#/attendance/zkbio' });
    const t = x.today, now = new Date();
    if (cfg.alerts !== false && t?.date === ymd(now) && t.workDay && now.getHours() * 60 + now.getMinutes() >= toMin(cfg.alertTime || '08:30') && (t.late?.length || t.absentCount))
      out.push({ level: 'info', text: `Today: ${t.late?.length || 0} late, ${t.absentCount || 0} not scanned in yet (${t.present}/${t.staff} present).`, link: '#/attendance' });
    return out;
  } catch { return []; }
}

// ---------------------------------------------------------------- My Profile
export async function myAttendanceCard(p) {
  const cfg = await loadAttSettings(), now = new Date(), month = ymd(now).slice(0, 7);
  let rec = null; try { const s = await getDoc(doc(db, 'attendance', `${month}_${p.id}`)); rec = s.exists() ? s.data() : null; } catch { return ''; }
  if (!rec && !(await getDoc(doc(db, 'attendanceSync', 'status')).then(s => s.exists()).catch(() => false))) return '';
  return `<div class="card" id="my-att"><div class="row-between"><h2>My attendance</h2><input type="month" id="my-att-m" value="${month}" max="${month}"></div>
    <div id="my-att-body">${monthDetail(p, rec, month, cfg)}</div></div>`;
}
export function bindMyAttendance(root, p) {
  const i = $('#my-att-m', root); if (!i) return;
  i.onchange = async () => { const cfg = await loadAttSettings(); let rec = null;
    try { const s = await getDoc(doc(db, 'attendance', `${i.value}_${p.id}`)); rec = s.exists() ? s.data() : null; } catch { /* none */ }
    $('#my-att-body', root).innerHTML = monthDetail(p, rec, i.value, cfg); };
}
// one person, one month, day by day
function monthSummary(u, rec, month, cfg, until = ymd(new Date())) {
  const nowD = new Date(), todayStr = ymd(nowD), before = nowD.getHours() * 60 + nowD.getMinutes() < toMin(cfg.workEnd);
  const [y, m] = month.split('-').map(Number), n = new Date(y, m, 0).getDate(), r = { work: 0, present: 0, absent: 0, late: 0, lateMin: 0, early: 0, earlyMin: 0, missing: 0, days: [] };
  for (let d = 1; d <= n; d++) {
    const date = `${month}-${pad(d)}`; if (date > until) break;
    const di0 = dayInfo(timesOf(rec, date), cfg), work = isWorkDay(date, cfg) && expected(u, date);
    // today before the end of the work day: the last scan is not a check-out yet
    const di = di0 && date === todayStr && before ? { ...di0, out: di0.noIn ? di0.out : '', earlyMin: 0, noOut: false } : di0;
    if (work) r.work++;
    if (di) { r.present++; if (di.lateMin) { r.late++; r.lateMin += di.lateMin; } if (di.earlyMin && di.out) { r.early++; r.earlyMin += di.earlyMin; } if (di.noIn || di.noOut) r.missing++; }
    else if (work) r.absent++;
    r.days.push({ date, di, work });
  }
  return r;
}
function monthDetail(u, rec, month, cfg) {
  const r = monthSummary(u, rec, month, cfg);
  return `<div class="att-chips"><span class="badge b-green">${r.present} <span>present</span></span> <span class="badge ${r.absent ? 'b-red' : 'b-gray'}">${r.absent} <span>absent</span></span>
      <span class="badge ${r.late ? 'b-amber' : 'b-gray'}">${r.late} <span>late</span> ${r.lateMin ? `(${mins(r.lateMin)})` : ''}</span> <span class="badge b-gray">${r.early} <span>early leave</span></span>
      <span class="muted small"><span>Work time</span> <span data-no-i18n>${esc(cfg.workStart)}–${esc(cfg.workEnd)}</span></span></div>
    <div class="table-wrap"><table class="table att-days"><thead><tr><th>Date</th><th>Check-in</th><th>Check-out</th><th>Late</th><th>Early leave</th><th>All scans</th></tr></thead><tbody>
    ${r.days.slice().reverse().map(x => `<tr class="${x.work ? '' : 'att-off'}"><td class="nowrap">${fmtDate(x.date)} <span class="muted small">${DAYS[new Date(x.date + 'T00:00:00').getDay()]}</span></td>
      ${x.di ? `<td>${hm(x.di.in) || '<span class="muted">–</span>'}</td><td>${hm(x.di.out) || '<span class="muted">–</span>'}</td>
        <td>${x.di.lateMin ? `<span class="badge b-amber">${mins(x.di.lateMin)}</span>` : ''}</td><td>${x.di.earlyMin && x.di.out ? `<span class="badge b-gray">${mins(x.di.earlyMin)}</span>` : ''}</td>
        <td class="muted small" data-no-i18n>${x.di.all.map(hm).join(' · ')}</td>`
      : `<td colspan="5">${x.work ? '<span class="badge b-red">Absent / no scan</span>' : '<span class="muted small">Day off</span>'}</td>`}</tr>`).join('')}
    </tbody></table></div>`;
}

// ---------------------------------------------------------------- page
export async function render(el, tab = 'daily') {
  if (!canSeeAttendance()) { el.innerHTML = '<div class="card empty">You do not have access to Attendance.</div>'; return; }
  if (tab === 'zkbio' && !can('manageAttendance')) tab = 'daily';
  const { loadUsers } = await import('./staff.js');
  const [users, cfg] = await Promise.all([loadUsers(), loadAttSettings()]);
  const staff = users.filter(u => !u.system);
  el.innerHTML = `
    <div class="page-head"><h1>Attendance</h1><div class="btn-row"><button class="btn" id="att-xl">⬇ Excel</button></div></div>
    <p class="muted"><span>Check-in and check-out from the ZKBio CVSecurity scanners.</span> <span>Work time</span> <b data-no-i18n>${esc(cfg.workStart)}–${esc(cfg.workEnd)}</b>
      (<span>late after</span> <span data-no-i18n>${cfg.graceMin}′</span>) · <span data-no-i18n>${(cfg.workDays || []).map(d => DAYS[d]).join(', ')}</span></p>
    <div class="tabs">
      <a href="#/attendance/daily" class="tab ${tab === 'daily' ? 'on' : ''}">📅 <span>Daily</span></a>
      <a href="#/attendance/monthly" class="tab ${tab === 'monthly' ? 'on' : ''}">📊 <span>Monthly report</span></a>
      ${can('manageAttendance') ? `<a href="#/attendance/zkbio" class="tab ${tab === 'zkbio' ? 'on' : ''}">🔌 <span>ZKBio connection</span></a>` : ''}
    </div>
    <div id="att-body"></div>`;
  const body = $('#att-body');
  if (tab === 'zkbio') return zkbioTab(body, staff, cfg, () => render(el, 'zkbio'));
  return tab === 'monthly' ? monthlyTab(body, staff, cfg) : dailyTab(body, staff, cfg);
}

const depOpts = staff => [...new Set(staff.map(u => u.department).filter(Boolean))].sort();
const filterBar = (staff, extra = '') => `<div class="filter-bar" id="att-filter">
  <input type="search" id="af-q" placeholder="Search name, ID, position…">
  <select id="af-dep"><option value="">All departments</option>${depOpts(staff).map(d => `<option value="${esc(low(d))}">${esc(d)}</option>`).join('')}</select>
  ${extra}<span class="muted small" id="af-count"></span></div>`;
const searchText = u => low([u.name, u.khmerName, u.employeeId, u.position, u.department].join(' '));
function bindFilter(root, rows, onApply) {
  const apply = () => {
    const q = low($('#af-q', root).value), dep = $('#af-dep', root).value, st = $('#af-st', root)?.value || '';
    let n = 0;
    rows().forEach(tr => { const ok = (!q || q.split(/\s+/).every(w => tr.dataset.q.includes(w))) && (!dep || tr.dataset.dep === dep) && (!st || tr.dataset.st.split(' ').includes(st));
      tr.hidden = !ok; if (ok) n++; });
    $('#af-count', root).textContent = q || dep || st ? `${n} / ${rows().length} shown` : '';
    onApply?.();
  };
  $$('#att-filter input, #att-filter select', root).forEach(i => i.addEventListener(i.tagName === 'INPUT' ? 'input' : 'change', apply));
  apply();
}

// ---- Daily
async function dailyTab(root, staff, cfg, date = ymd(new Date())) {
  root.innerHTML = '<p class="muted">Loading…</p>';
  let recs = {}; try { recs = await loadMonth(date.slice(0, 7)); } catch (e) { root.innerHTML = `<p class="empty">${esc(errMsg(e))}</p>`; return; }
  const work = isWorkDay(date, cfg), today = date === ymd(new Date()), nowD = new Date();
  const dayOver = !today || nowD.getHours() * 60 + nowD.getMinutes() >= toMin(cfg.workEnd);
  const rows = staff.filter(u => expected(u, date) || timesOf(recs[u.id], date).length).map(u => {
    const di0 = dayInfo(timesOf(recs[u.id], date), cfg);
    // today before the end of the work day: the last scan is not a check-out yet
    const di = di0 && !dayOver && !di0.noIn ? { ...di0, out: '', earlyMin: 0, noOut: false } : di0;
    const st = !di ? (work ? 'absent' : 'off') : ['present', di.lateMin ? 'late' : '', di.earlyMin && di.out && dayOver ? 'early' : '', di.noIn || (di.noOut && dayOver) ? 'missing' : ''].filter(Boolean).join(' ');
    return { u, di, st };
  });
  const c = k => rows.filter(r => r.st.split(' ').includes(k)).length;
  root.innerHTML = `
    <div class="row att-date"><label>Date<input type="date" id="att-date" value="${date}" max="${ymd(new Date())}"></label>
      ${work ? '' : '<span class="badge b-gray">Day off (not a work day)</span>'}</div>
    <div class="stats">
      <div class="stat"><div class="stat-label">Present</div><div class="stat-value">${c('present')}<small>/${rows.filter(r => expected(r.u, date)).length}</small></div></div>
      <div class="stat"><div class="stat-label">Late</div><div class="stat-value">${c('late')}</div></div>
      <div class="stat"><div class="stat-label">${today ? 'Not scanned in yet' : 'Absent / no scan'}</div><div class="stat-value">${c('absent')}</div></div>
      <div class="stat"><div class="stat-label">Early leave</div><div class="stat-value">${dayOver ? c('early') : '–'}</div></div>
    </div>
    ${filterBar(staff, `<select id="af-st"><option value="">All</option><option value="present">Present</option><option value="late">Late</option>
      <option value="absent">${today ? 'Not scanned in yet' : 'Absent / no scan'}</option><option value="early">Early leave</option><option value="missing">Missing check-in or check-out</option></select>`)}
    <div class="table-wrap"><table class="table" id="att-tbl"><thead><tr><th>Name</th><th>Employee ID</th><th>Department</th><th>Check-in</th><th>Check-out</th><th>Late</th><th>Early leave</th><th>All scans</th>${can('manageAttendance') ? '<th></th>' : ''}</tr></thead><tbody>
    ${rows.map(({ u, di, st }) => `<tr data-q="${esc(searchText(u))}" data-dep="${esc(low(u.department))}" data-st="${st}" data-uid="${u.id}">
      <td data-no-i18n><b>${esc(u.name)}</b>${u.khmerName ? `<div class="muted small km-cell">${esc(u.khmerName)}</div>` : ''}</td><td data-no-i18n>${esc(u.employeeId || '')}</td>
      <td data-no-i18n>${esc(u.department || '')}</td>
      ${di ? `<td>${hm(di.in) || '<span class="badge b-gray">No check-in</span>'}</td><td>${hm(di.out) || (dayOver ? '<span class="badge b-gray">No check-out</span>' : '<span class="muted">–</span>')}</td>
        <td>${di.lateMin ? `<span class="badge b-amber">${mins(di.lateMin)}</span>` : ''}</td><td>${di.earlyMin && di.out && dayOver ? `<span class="badge b-gray">${mins(di.earlyMin)}</span>` : ''}</td>
        <td class="muted small" data-no-i18n>${di.all.map(hm).join(' · ')}</td>`
        : `<td colspan="5">${work ? `<span class="badge b-red">${today ? 'Not scanned in yet' : 'Absent / no scan'}</span>` : '<span class="muted small">Day off</span>'}</td>`}
      ${can('manageAttendance') ? `<td><button class="btn btn-sm btn-ghost" data-add title="Add a time the person forgot to scan">+ <span>Time</span></button></td>` : ''}</tr>`).join('') || '<tr><td colspan="9" class="empty">No staff.</td></tr>'}
    </tbody></table></div>`;
  $('#att-date', root).onchange = e => e.target.value && dailyTab(root, staff, cfg, e.target.value);
  bindFilter(root, () => $$('#att-tbl tbody tr[data-uid]', root));
  $$('[data-add]', root).forEach(b => b.onclick = () => addTime(staff.find(u => u.id === b.closest('tr').dataset.uid), date, () => dailyTab(root, staff, cfg, date)));
  $('#att-xl').onclick = async () => {
    const { loadXLSX } = await import('./staff-import.js'); const XLSX = await loadXLSX(), wb = XLSX.utils.book_new();
    const vis = new Set($$('#att-tbl tbody tr[data-uid]:not([hidden])', root).map(tr => tr.dataset.uid));
    const ws = XLSX.utils.aoa_to_sheet([['Date', 'Name', 'Name in Khmer', 'Employee ID', 'Department', 'Position', 'Check-in', 'Check-out', 'Late (min)', 'Early leave (min)', 'All scans', 'Status'],
      ...rows.filter(r => vis.has(r.u.id)).map(({ u, di, st }) => [date, u.name, u.khmerName || '', u.employeeId || '', u.department || '', u.position || '', di?.in || '', di?.out || '', di?.lateMin || '', di?.out ? di.earlyMin || '' : '', di ? di.all.join(' ') : '', st])]);
    XLSX.utils.book_append_sheet(wb, ws, 'Attendance ' + date); XLSX.writeFile(wb, `Attendance ${date}.xlsx`);
  };
}
// HR adds a time the person forgot to scan (saved like a scan, marked in "manual")
function addTime(u, date, done) {
  openModal(`Add a time – ${u.name}`, `<p class="muted small">For a day the person forgot to scan. It is saved with your name.</p>
    <label>Date<input type="date" name="date" value="${date}" required></label><label>Time<input type="time" name="time" required step="60"></label>
    <label>Reason<input name="reason" placeholder="e.g. forgot to scan, scanner broken" required></label>`, { submitLabel: 'Save', onSubmit: async f => {
    const d = f.get('date'), t = f.get('time') + ':00', month = d.slice(0, 7), ref = doc(db, 'attendance', `${month}_${u.id}`);
    try {
      await setDoc(ref, { uid: u.id, month, branch: u.branch || '', name: u.name || '', pin: u.employeeId || '', updatedAt: serverTimestamp(),
        days: { ['d' + d.slice(8)]: arrayUnion(t) }, manual: { ['d' + d.slice(8)]: arrayUnion(`${t} ${state.profile.name}: ${f.get('reason').trim()}`) } }, { merge: true });
      toast('Time saved.'); done();
    } catch (e) { toast(errMsg(e), 'err'); return false; }
  } });
}

// ---- Monthly
async function monthlyTab(root, staff, cfg, month = ymd(new Date()).slice(0, 7)) {
  root.innerHTML = '<p class="muted">Loading…</p>';
  let recs = {}; try { recs = await loadMonth(month); } catch (e) { root.innerHTML = `<p class="empty">${esc(errMsg(e))}</p>`; return; }
  const rows = staff.filter(u => u.active !== false || recs[u.id]).map(u => ({ u, r: monthSummary(u, recs[u.id], month, cfg) })).filter(x => x.r.work || x.r.present);
  root.innerHTML = `
    <div class="row att-date"><label>Month<input type="month" id="att-month" value="${month}" max="${ymd(new Date()).slice(0, 7)}"></label></div>
    ${filterBar(staff, `<select id="af-st"><option value="">All</option><option value="late">Late at least once</option><option value="absent">Absent at least once</option><option value="missing">Missing check-in or check-out</option></select>`)}
    <div class="table-wrap"><table class="table" id="att-tbl"><thead><tr><th>Name</th><th>Employee ID</th><th>Department</th><th class="num">Work days</th><th class="num">Present</th>
      <th class="num">Absent</th><th class="num">Late</th><th class="num">Minutes late</th><th class="num">Early leave</th><th class="num">Missing scan</th></tr></thead><tbody>
    ${rows.map(({ u, r }) => `<tr data-q="${esc(searchText(u))}" data-dep="${esc(low(u.department))}" data-uid="${u.id}" class="clickable"
      data-st="${[r.late ? 'late' : '', r.absent ? 'absent' : '', r.missing ? 'missing' : ''].join(' ')}">
      <td data-no-i18n><b>${esc(u.name)}</b></td><td data-no-i18n>${esc(u.employeeId || '')}</td><td data-no-i18n>${esc(u.department || '')}</td>
      <td class="num">${r.work}</td><td class="num">${r.present}</td><td class="num">${r.absent ? `<span class="badge b-red">${r.absent}</span>` : 0}</td>
      <td class="num">${r.late ? `<span class="badge b-amber">${r.late}</span>` : 0}</td><td class="num">${mins(r.lateMin) || 0}</td>
      <td class="num">${r.early}${r.earlyMin ? ` <span class="muted small">(${mins(r.earlyMin)})</span>` : ''}</td><td class="num">${r.missing}</td></tr>`).join('') || '<tr><td colspan="10" class="empty">No staff.</td></tr>'}
    </tbody></table></div><p class="muted small">Click a name to see each day.</p>`;
  $('#att-month', root).onchange = e => e.target.value && monthlyTab(root, staff, cfg, e.target.value);
  bindFilter(root, () => $$('#att-tbl tbody tr[data-uid]', root));
  $$('#att-tbl tbody tr[data-uid]', root).forEach(tr => tr.onclick = () => { const u = staff.find(x => x.id === tr.dataset.uid);
    const m = openModal(`${u.name} – ${month}`, monthDetail(u, recs[u.id], month, cfg), { wide: true, submitLabel: 'Close', onSubmit: () => true }); });
  $('#att-xl').onclick = async () => {
    const { loadXLSX } = await import('./staff-import.js'); const XLSX = await loadXLSX(), wb = XLSX.utils.book_new();
    const vis = new Set($$('#att-tbl tbody tr[data-uid]:not([hidden])', root).map(tr => tr.dataset.uid)), sel = rows.filter(x => vis.has(x.u.id));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Name', 'Name in Khmer', 'Employee ID', 'Department', 'Position', 'Work days', 'Present', 'Absent', 'Late (times)', 'Late (minutes)', 'Early leave (times)', 'Early leave (minutes)', 'Missing scan'],
      ...sel.map(({ u, r }) => [u.name, u.khmerName || '', u.employeeId || '', u.department || '', u.position || '', r.work, r.present, r.absent, r.late, r.lateMin, r.early, r.earlyMin, r.missing])]), 'Summary ' + month);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Date', 'Name', 'Employee ID', 'Department', 'Work day', 'Check-in', 'Check-out', 'Late (min)', 'Early leave (min)', 'All scans'],
      ...sel.flatMap(({ u, r }) => r.days.map(x => [x.date, u.name, u.employeeId || '', u.department || '', x.work ? 'yes' : 'no', x.di?.in || '', x.di?.out || '', x.di?.lateMin || '', x.di?.out ? x.di.earlyMin || '' : '', x.di ? x.di.all.join(' ') : (x.work ? 'absent' : '')]))]), 'Days ' + month);
    XLSX.writeFile(wb, `Attendance ${month}.xlsx`);
  };
}

// ---- ZKBio connection (HR)
const SYNC_ROLE = 'zkbio_sync';
async function zkbioTab(root, staff, cfg, done) {
  const [st, um, acct] = await Promise.all([getDoc(doc(db, 'attendanceSync', 'status')).catch(() => null), getDoc(doc(db, 'attendanceSync', 'unmatched')).catch(() => null),
    getDocs(query(collection(db, 'users'), where('role', '==', SYNC_ROLE))).catch(() => null)]);
  const s = st?.exists() ? st.data() : null, pins = Object.values(um?.exists() ? um.data().pins || {} : {}).sort((a, b) => (b.last || '').localeCompare(a.last || ''));
  const account = acct?.docs?.[0] ? { id: acct.docs[0].id, ...acct.docs[0].data() } : null;
  const age = s?.lastRun ? Date.now() - ms(s.lastRun) : null, stale = age != null && age > Math.max(30, 3 * (s.intervalMinutes || 5)) * 60000;
  const linkedUid = new Set(Object.values(cfg.links || {}));
  root.innerHTML = `
    <div class="grid-2">
      <div class="card stack"><h2>Sync status</h2>
        ${s ? `<dl class="info-grid one-col">
          <div><dt>Last sync</dt><dd>${new Date(ms(s.lastRun)).toLocaleString('en-GB')} ${stale ? '<span class="badge b-red">Not running</span>' : s.ok === false ? '<span class="badge b-red">Error</span>' : '<span class="badge b-green">OK</span>'}</dd></div>
          ${s.ok === false ? `<div><dt>Error</dt><dd class="danger" data-no-i18n>${esc(s.message || '')}</dd></div>` : ''}
          <div><dt>ZKBio server</dt><dd data-no-i18n>${esc(s.zkbioUrl || '')} <span class="muted small">(${esc(s.source || '')}, <span>every</span> ${s.intervalMinutes || 5} <span>min</span>)</span></dd></div>
          <div><dt>Last scan received</dt><dd data-no-i18n>${esc(s.lastEventTime || '–')}</dd></div>
          <div><dt>Last run</dt><dd>${s.scansRead || 0} <span>scans read</span>, ${s.scansSaved || 0} <span>saved</span></dd></div></dl>`
        : '<p class="muted">The sync program has not run yet. Follow the steps on the right.</p>'}
        <h3>Not found in the HR system <span class="badge ${pins.length ? 'b-amber' : 'b-gray'}">${pins.length}</span></h3>
        <p class="muted small">ZKBio person IDs that do not match any Staff ID. Correct the Staff ID in the staff profile, or link the person here. Their scans are saved from the next sync.</p>
        ${pins.length ? `<div class="table-wrap"><table class="table" id="um-tbl"><thead><tr><th>ZKBio ID</th><th>Name in ZKBio</th><th class="num">Scans</th><th>Last</th><th>Link to staff</th></tr></thead><tbody>
          ${pins.map(x => `<tr data-pin="${esc(x.pin)}"><td data-no-i18n><b>${esc(x.pin)}</b></td><td data-no-i18n>${esc(x.name || '')}</td><td class="num">${x.count}</td><td class="nowrap small" data-no-i18n>${esc(x.last || '')}</td>
            <td><select data-link><option value="">– choose –</option>${staff.filter(u => u.active !== false && !linkedUid.has(u.id)).map(u => `<option value="${u.id}">${esc(u.name)}${u.employeeId ? ` (${esc(u.employeeId)})` : ''}</option>`).join('')}</select></td></tr>`).join('')}
          </tbody></table></div>` : '<p class="muted small">Everyone is matched.</p>'}
        ${Object.keys(cfg.links || {}).length ? `<h3>Linked by HR</h3><ul class="plain-list">${Object.entries(cfg.links).map(([pin, uid]) => { const u = staff.find(x => x.id === uid);
          return `<li><span data-no-i18n><b>${esc(pin)}</b> → ${esc(u?.name || uid)}</span> <button class="link small danger" data-unlink="${esc(pin)}">Remove</button></li>`; }).join('')}</ul>` : ''}
      </div>
      <div class="stack">
        <form class="card stack" id="att-set"><h2>Work time</h2>
          <div class="row"><label>Start<input type="time" name="workStart" value="${esc(cfg.workStart)}" required></label><label>End<input type="time" name="workEnd" value="${esc(cfg.workEnd)}" required></label>
            <label>Late after (minutes)<input type="number" name="graceMin" min="0" max="120" value="${esc(cfg.graceMin)}" class="w-num"></label></div>
          <div><span class="small">Work days</span><div class="row">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label class="check"><input type="checkbox" name="wd" value="${d}" ${(cfg.workDays || []).includes(d) ? 'checked' : ''}> ${DAYS[d]}</label>`).join('')}</div></div>
          <h3>Alerts</h3>
          <label class="check"><input type="checkbox" name="alerts" ${cfg.alerts !== false ? 'checked' : ''}> Show late / not scanned staff in the 🔔 bell (HR)</label>
          <label class="check"><input type="checkbox" name="telegram" ${cfg.telegram ? 'checked' : ''}> Send a daily summary to the Telegram group</label>
          <label>From (time of day)<input type="time" name="alertTime" value="${esc(cfg.alertTime || '08:30')}"></label>
          <button class="btn btn-primary">Save</button></form>
        <div class="card stack" id="att-setup"><h2>Connect ZKBio CVSecurity</h2>
          <ol class="steps">
            <li>In ZKBio CVSecurity: <b>System › Authority Management › API Authorization › New</b> and copy the API token. <span class="muted small">(The menu only appears when the ZKBio API licence is activated.)</span></li>
            <li>${account ? `<span class="badge b-green">Done</span> <span>Sync account</span> <span data-no-i18n>${esc(account.email || '')}</span>` : `<button type="button" class="btn" id="mk-acct">Create sync account</button>`}
              <div class="muted small">A login only for the sync program. It can only save scans; it is not shown in the staff list.</div></li>
            <li><span>Download the settings file</span> <span class="muted small">(${account ? 'it contains the login of the sync account – keep it only on the sync computer' : 'after step 2'})</span>
              <div class="row"><label>ZKBio address<input id="zk-url" placeholder="https://192.168.1.100:8098" value="${esc(s?.zkbioUrl || '')}" data-no-i18n></label>
                <label>API token<input id="zk-token" autocomplete="off" data-no-i18n></label>
                <label>Read<select id="zk-src"><option value="att">Attendance punches</option><option value="acc">Door access events</option><option value="both">Both</option></select></label></div>
              <button type="button" class="btn" id="dl-cfg" ${account ? '' : 'disabled'}>⬇ zkbio-sync-config.json</button></li>
            <li>On a school computer that can open ZKBio: install <b>Node.js (LTS)</b> from nodejs.org, then put these files in one folder:
              <div class="btn-row"><a class="btn btn-sm" href="/tools/zkbio-sync/zkbio-sync.js" download>⬇ zkbio-sync.js</a><button type="button" class="btn btn-sm" data-bat="start-sync.bat">⬇ start-sync.bat</button>
                <button type="button" class="btn btn-sm" data-bat="test-connection.bat">⬇ test-connection.bat</button><a class="btn btn-sm" href="/tools/zkbio-sync/README.txt" download>⬇ README.txt</a></div></li>
            <li>Double-click <b>test-connection.bat</b>, then <b>start-sync.bat</b> (keep the window open, or add it to Windows Task Scheduler "when the computer starts").</li>
          </ol>
          <p class="muted small">The ZKBio person ID must be the same as the Staff ID (e.g. EIS545 or 545).</p></div>
        <div class="card stack"><h2>Import a ZKBio export</h2>
          <p class="muted small">Without the API: in ZKBio export the attendance or access transactions to Excel / CSV and import the file here. Scans already saved are not duplicated.</p>
          <input type="file" id="att-file" accept=".xlsx,.xls,.csv"><div id="att-imp-msg" class="muted small"></div></div>
      </div>
    </div>`;
  // settings
  $('#att-set', root).onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target);
    if (toMin(f.get('workEnd')) <= toMin(f.get('workStart'))) return toast('The end of the work day must be after the start.', 'err');
    try { await setDoc(doc(db, 'settings', 'attendance'), { workStart: f.get('workStart'), workEnd: f.get('workEnd'), graceMin: Number(f.get('graceMin')) || 0,
      workDays: f.getAll('wd').map(Number).sort(), alerts: f.get('alerts') === 'on', telegram: f.get('telegram') === 'on', alertTime: f.get('alertTime') || '08:30', updatedAt: serverTimestamp() }, { merge: true });
      toast('Saved.'); done(); } catch (er) { toast(errMsg(er), 'err'); } };
  // link / unlink ZKBio IDs
  $$('[data-link]', root).forEach(sel => sel.onchange = async () => { if (!sel.value) return; const pin = sel.closest('tr').dataset.pin;
    try { await setDoc(doc(db, 'settings', 'attendance'), { links: { [pin]: sel.value } }, { merge: true });
      toast('Linked. The scans are saved from the next sync.'); done(); } catch (er) { toast(errMsg(er), 'err'); } });
  $$('[data-unlink]', root).forEach(b => b.onclick = async () => { const links = { ...cfg.links }; delete links[b.dataset.unlink];
    try { await updateDoc(doc(db, 'settings', 'attendance'), { links }); done(); } catch (er) { toast(errMsg(er), 'err'); } });
  // sync account + settings file
  const newPw = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'[b % 56]).join('');
  $('#mk-acct', root)?.addEventListener('click', async () => {
    if (!await confirmBox('Create a login for the ZKBio sync program? It can read the staff list and save attendance scans only.')) return;
    try {
      await setDoc(doc(db, 'roles', SYNC_ROLE), { name: 'ZKBio sync (system)', description: 'Used only by the ZKBio sync program.', system: true, builtin: false,
        permissions: { viewStaff: true, allBranches: true, syncAttendance: true }, updatedAt: serverTimestamp() });
      const email = loginEmailFor('ZKBIOSYNC'), pw = newPw(), uid = await createLoginForStaff(email, pw);
      await setDoc(doc(db, 'users', uid), { name: 'ZKBio sync', email, role: SYNC_ROLE, active: true, system: true, branch: '', createdAt: serverTimestamp() });
      await setDoc(doc(db, 'attendanceSync', 'account'), { uid, email, password: pw, createdAt: serverTimestamp() });
      toast('Sync account created. Now download the settings file.'); done();
    } catch (er) { toast(errMsg(er), 'err'); }
  });
  $('#dl-cfg', root).onclick = async () => {
    const url = $('#zk-url', root).value.trim().replace(/\/+$/, ''), token = $('#zk-token', root).value.trim();
    if (!/^https?:\/\/.+/.test(url)) return toast('Enter the ZKBio address, e.g. https://192.168.1.100:8098', 'err');
    if (!token) return toast('Enter the API token from ZKBio.', 'err');
    const sec = await getDoc(doc(db, 'attendanceSync', 'account')).catch(() => null), pw = sec?.data()?.password;
    if (!pw) return toast('The password of the sync account is not available. Ask the HR Admin.', 'err');
    const conf = { zkbio: { url, token, source: $('#zk-src', root).value, allowSelfSigned: true, devices: [] },
      hr: { apiKey: firebaseConfig.apiKey, projectId: firebaseConfig.projectId, email: account.email, password: pw, referer: location.origin + '/' },
      intervalMinutes: 5, backfillDays: 31 };
    downloadText('zkbio-sync-config.json', JSON.stringify(conf, null, 2), 'application/json');
  };
  // Windows start files (made here: Firebase Hosting on the free plan does not serve .bat files)
  const BAT = {
    'start-sync.bat': '@echo off\r\ncd /d "%~dp0"\r\ntitle ZKBio attendance sync - keep this window open\r\nwhere node >nul 2>nul || (echo Node.js is not installed. Download the LTS version from https://nodejs.org and run this file again. & pause & exit /b 1)\r\nnode zkbio-sync.js\r\npause\r\n',
    'test-connection.bat': '@echo off\r\ncd /d "%~dp0"\r\nnode zkbio-sync.js --test\r\npause\r\n'
  };
  $$('[data-bat]', root).forEach(b => b.onclick = () => { const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([BAT[b.dataset.bat]], { type: 'application/octet-stream' })); a.download = b.dataset.bat; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); });
  $('#att-file', root).onchange = e => e.target.files[0] && importFile(e.target.files[0], staff, cfg, $('#att-imp-msg', root));
}

// ---- Excel / CSV export of ZKBio (columns found by name: person ID + date/time)
async function importFile(file, staff, cfg, msg) {
  msg.textContent = 'Reading…';
  try {
    const { loadXLSX } = await import('./staff-import.js'); const XLSX = await loadXLSX();
    const csv = /\.csv$/i.test(file.name);
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true, raw: csv }), ws = wb.Sheets[wb.SheetNames[0]];
    const cell = v => v instanceof Date ? `${ymd(v)} ${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}` : String(v ?? '');
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true }).map(r => r.map(cell));
    const hi = aoa.findIndex(r => r.some(c => /person\s*id|^pin$|personnel\s*id|user\s*id|employee\s*id|^id$/i.test(String(c).trim())) && r.some(c => /time|date/i.test(String(c))));
    if (hi < 0) throw new Error('No "Person ID" and "Time" columns found in the first sheet.');
    const H = aoa[hi].map(c => String(c).trim()), col = re => H.findIndex(c => re.test(c));
    const cPin = col(/person\s*id|^pin$|personnel\s*id|user\s*id|employee\s*id|^id$/i), cDT = col(/date\s*time|event\s*time|^time$|punch|record\s*time|verify\s*time/i);
    const cD = col(/^date$/i), cT = col(/^time$/i), cEv = col(/event|description/i);
    const users = staff, norm = v => String(v ?? '').replace(/\s+/g, '').toUpperCase(), dig = v => { const m = String(v ?? '').match(/\d+/g); return m ? String(+m.join('')) : ''; };
    const exact = new Map(), num = new Map();
    for (const u of users) for (const v of [u.employeeId, u.loginId]) if (v) { exact.set(norm(v), u); const d = dig(v); if (d) num.set(d, num.has(d) && num.get(d) !== u ? null : u); }
    const byId = new Map(users.map(u => [u.id, u])), find = p => byId.get(cfg.links?.[p]) || exact.get(norm(p)) || num.get(dig(p)) || null;
    const docs = {}, miss = new Set(); let n = 0, skipped = 0;
    for (const r of aoa.slice(hi + 1)) {
      const pin = String(r[cPin] ?? '').trim(); if (!pin) continue;
      if (cEv >= 0 && /illegal|invalid|unregistered|not registered|denied|fail/i.test(r[cEv])) { skipped++; continue; }
      const raw = cDT >= 0 ? String(r[cDT]) : `${r[cD]} ${r[cT]}`, m = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T]+(\d{1,2}):(\d\d)(?::(\d\d))?/.exec(raw)
        || /(\d{1,2})[-/](\d{1,2})[-/](\d{4})[ T]+(\d{1,2}):(\d\d)(?::(\d\d))?/.exec(raw);
      if (!m) { skipped++; continue; }
      const [y, mo, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]], date = `${y}-${pad(mo)}-${pad(d)}`, time = `${pad(m[4])}:${m[5]}:${m[6] || '00'}`;
      const u = find(pin); if (!u) { miss.add(pin); continue; }
      const k = `${date.slice(0, 7)}_${u.id}`, x = docs[k] ||= { u, month: date.slice(0, 7), days: {} };
      (x.days['d' + date.slice(8)] ||= new Set()).add(time); n++;
    }
    if (!n) throw new Error(`No scans matched to staff.${miss.size ? ` Not found: ${[...miss].slice(0, 10).join(', ')}` : ''}`);
    if (!await confirmBox(`Save ${n} scans of ${new Set(Object.values(docs).map(x => x.u.id)).size} staff?${miss.size ? ` ${miss.size} person ID(s) not found.` : ''}`)) { msg.textContent = ''; return; }
    let i = 0;
    for (const [id, x] of Object.entries(docs)) {
      msg.textContent = `Saving ${++i} / ${Object.keys(docs).length}…`;
      await setDoc(doc(db, 'attendance', id), { uid: x.u.id, month: x.month, branch: x.u.branch || '', name: x.u.name || '', pin: x.u.employeeId || '', updatedAt: serverTimestamp(),
        days: Object.fromEntries(Object.entries(x.days).map(([k, s]) => [k, arrayUnion(...[...s].sort())])) }, { merge: true });
    }
    msg.textContent = `${n} scans saved.${miss.size ? ` Not found: ${[...miss].slice(0, 20).join(', ')}` : ''}${skipped ? ` ${skipped} row(s) skipped.` : ''}`;
    toast(`${n} scans saved.`);
  } catch (e) { msg.textContent = ''; toast(errMsg(e), 'err'); }
}
