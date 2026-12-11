// Notifications: the 🔔 bell in the top bar.
//  - Automatic alerts, worked out from deadlines and form statuses each time the app opens
//    (self-assessment due/overdue, forms to review, result to acknowledge, monthly KPI due/returned/to approve).
//  - Reminders sent by HR or a head of department (stored in Firestore: notifications/{id}).
import { db, doc, getDocs, addDoc, updateDoc, deleteDoc, collection, query, where, serverTimestamp } from './firebase.js';
import { state, can, academicMonths, monthDueDate, monthRequired } from './state.js';
import { $, $$, esc, toast, fmtDate, openModal, errMsg } from './ui.js';
import { t } from './i18n.js';
import { brWhere } from './scope.js';

const DAY = 86400000;
const daysUntil = d => Math.ceil((new Date(d).setHours(23, 59, 59) - Date.now()) / DAY);
const rows = s => s.docs.map(d => ({ id: d.id, ...d.data() }));

async function safe(p, fallback) { try { return await p; } catch (e) { console.warn(e); return fallback; } }

// ---- automatic alerts ------------------------------------------------------------------
export async function computeAlerts() {
  const me = state.profile.id, year = state.year;
  const { loadCycle } = await import('./views/setup.js');
  const { loadMine, loadToReview } = await import('./views/evaluations.js');
  const col = collection(db, 'monthlyKpis');
  const [cycle, mine, toReview, myMonths, monthReview] = await Promise.all([
    safe(loadCycle(year), null), safe(loadMine(year), null), safe(loadToReview(year), []),
    safe(getDocs(query(col, where('uid', '==', me))).then(rows), []),
    safe(getDocs(query(col, where('evaluatorUid', '==', me))).then(rows), [])
  ]);
  const remind = Number(cycle?.reminderDays ?? 7);
  const alerts = [];
  const dl = (date, what) => {
    const d = daysUntil(date);
    if (d < 0) return { level: 'urgent', text: `${what} was due on ${fmtDate(date)} (overdue).` };
    if (d <= remind) return { level: d <= 2 ? 'urgent' : 'soon', text: `${what} is due on ${fmtDate(date)} (${d === 0 ? 'today' : d + ' days left'}).` };
    return null;
  };

  const started = !cycle?.evalStart || daysUntil(cycle.evalStart) <= 0; // evaluation period has started
  if (mine?.status === 'draft') {
    const a = cycle?.selfDeadline ? dl(cycle.selfDeadline, 'Your self-assessment') : null;
    alerts.push(a ? { ...a, link: `#/evaluation/${mine.id}` }
      : cycle?.evalStart && !started ? { level: 'info', text: `Your yearly evaluation starts on ${fmtDate(cycle.evalStart)}.`, link: `#/evaluation/${mine.id}` }
      : cycle?.evalStart ? { level: 'soon', text: 'It is time for your yearly evaluation – please fill in your self-assessment.', link: `#/evaluation/${mine.id}` }
      : { level: 'info', text: 'Your yearly evaluation form is ready – please fill in your self-assessment.', link: `#/evaluation/${mine.id}` });
  }
  // evaluators: the period is open but some of their staff have not sent the self-assessment yet
  const notSent = toReview.filter(e => e.status === 'draft');
  if (cycle?.evalStart && started && notSent.length) alerts.push({ level: 'info', text: `Evaluation time: ${notSent.length} staff you evaluate have not sent their self-assessment yet.`, link: '#/evaluations' });
  // HR: time to evaluate – staff without a form
  if (can('manageEvaluations') && cycle?.evalStart) {
    const d = daysUntil(cycle.evalStart);
    if (d > 0 && d <= remind) alerts.push({ level: 'soon', text: `The evaluation period starts on ${fmtDate(cycle.evalStart)} (${d} days left) – generate the evaluation forms.`, link: '#/evaluations' });
    if (d <= 0) {
      const { loadAllEvaluations } = await import('./views/evaluations.js');
      const { loadUsers } = await import('./views/staff.js');
      const [all, users] = await Promise.all([safe(loadAllEvaluations(year), []), safe(loadUsers(), [])]);
      const has = new Set(all.map(e => e.uid));
      const missing = users.filter(u => u.active && !['resigned', 'probation_failed', 'suspended'].includes(u.employmentStatus) && !has.has(u.id));
      if (missing.length) alerts.push({ level: 'urgent', text: `Evaluation time: ${missing.length} staff have no ${year} evaluation form yet.`, link: '#/evaluations' });
    }
  }
  if (mine?.status === 'evaluated') alerts.push({ level: 'soon', text: 'Your evaluation result is ready – please read and acknowledge it.', link: `#/evaluation/${mine.id}` });
  const waiting = toReview.filter(e => e.status === 'self_submitted');
  if (waiting.length) {
    const a = cycle?.reviewDeadline ? dl(cycle.reviewDeadline, `Reviewing ${waiting.length} evaluation form(s)`) : null;
    alerts.push({ ...(a || { level: 'soon', text: `${waiting.length} evaluation form(s) are waiting for your review.` }), link: '#/evaluations' });
  }
  if (mine && cycle) {
    const months = academicMonths(year, cycle.startMonth || 1);
    const now = new Date();
    const ended = months.filter(mo => new Date(mo.calYear, mo.month, 1) <= now && monthRequired(mo, mine, cycle.monthlyDueDay || 5));
    const done = mo => { const r = myMonths.find(m => m.year === year && m.key === mo.key); return r && ['submitted', 'approved'].includes(r.status); };
    // Returned reports always need attention.
    for (const r of myMonths.filter(m => m.year === year && m.status === 'returned').sort((a, b) => a.period - b.period)) {
      alerts.push({ level: 'urgent', text: `Your monthly KPI report for ${r.label} was returned for correction.`, link: `#/monthly/${r.id}` });
    }
    // The most recent finished month: due soon / overdue.
    const last = ended[ended.length - 1];
    if (last && !done(last) && myMonths.find(m => m.key === last.key && m.year === year)?.status !== 'returned') {
      const a = dl(monthDueDate(last, cycle.monthlyDueDay || 5), `Your monthly KPI report for ${last.label}`);
      if (a) alerts.push({ ...a, link: `#/monthly/${year}_${me}_${last.key}` });
    }
    // Older months still missing: one summary line.
    const older = ended.slice(0, -1).filter(mo => !done(mo) && myMonths.find(m => m.key === mo.key && m.year === year)?.status !== 'returned');
    if (older.length) alerts.push({ level: 'info', text: `${older.length} earlier month(s) have no monthly KPI report yet.`, link: '#/monthly' });
  }
  const mWaiting = monthReview.filter(m => m.status === 'submitted' && m.year === year);
  if (mWaiting.length) alerts.push({ level: 'soon', text: `${mWaiting.length} monthly KPI report(s) are waiting for your approval.`, link: '#/monthly' });
  try { const { probationAlerts } = await import('./views/probation.js'); alerts.push(...await probationAlerts()); } catch (e) { console.warn(e); }
  try { const { requestAlerts } = await import('./views/requests.js'); alerts.push(...await requestAlerts()); } catch (e) { console.warn(e); }
  try { const { suspensionAlerts } = await import('./views/staff.js'); alerts.push(...await suspensionAlerts()); } catch (e) { console.warn(e); }
  try { const { personalAlerts } = await import('./views/personal.js'); alerts.push(...await personalAlerts()); } catch (e) { console.warn(e); }
  try { const { financeAlerts } = await import('./views/finance.js'); alerts.push(...await financeAlerts()); } catch (e) { console.warn(e); }
  try { const { attendanceAlerts } = await import('./views/attendance.js'); alerts.push(...await attendanceAlerts()); } catch (e) { console.warn(e); }
  try { const { announcementAlerts } = await import('./views/announcements.js'); alerts.unshift(...await announcementAlerts()); } catch (e) { console.warn(e); }
  return alerts;
}

export async function loadMessages() {
  const list = await safe(getDocs(query(collection(db, 'notifications'), where('uid', '==', state.profile.id))).then(rows), []);
  return list.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)).slice(0, 30);
}

// ---- bell --------------------------------------------------------------------------------
let cache = { alerts: [], messages: [] };
export async function refreshBell(first = false) {
  const btn = $('#bell'); if (!btn) return;
  const [alerts, messages] = await Promise.all([safe(computeAlerts(), []), loadMessages()]);
  cache = { alerts, messages };
  const n = alerts.filter(a => a.level !== 'info').length + messages.filter(m => !m.read).length;
  const cnt = $('#bell-count'); if (!cnt) return; // signed out meanwhile
  cnt.textContent = n || '';
  cnt.hidden = !n;
  if (first) {
    let shown = false; try { shown = sessionStorage.getItem('hr.reminded') === '1'; } catch { /* ignore */ }
    const urgent = alerts.filter(a => a.level === 'urgent').length + messages.filter(m => !m.read).length;
    if (urgent && !shown) {
      toast(`You have ${urgent} reminder(s) – click the bell 🔔 to see them.`, 'err');
      try { sessionStorage.setItem('hr.reminded', '1'); } catch { /* ignore */ }
    }
  }
}

export function bellButton() {
  return `<button class="btn btn-ghost btn-sm bell" id="bell" type="button" aria-label="Notifications" title="Notifications">🔔<span class="bell-count" id="bell-count" hidden></span></button>`;
}

let bound = false;
export function initBell() {
  refreshBell(true);
  sendEvalReminders().catch(e => console.warn(e));
  if (bound) return;
  bound = true;
  setInterval(() => { if (state.profile) refreshBell(); }, 5 * 60 * 1000);
  window.addEventListener('hashchange', () => $('#bell-panel')?.remove());
  document.addEventListener('click', e => {
    const panel = $('#bell-panel');
    if (e.target.closest('#bell')) { panel ? panel.remove() : openPanel(); return; }
    if (panel && !e.target.closest('#bell-panel')) panel.remove();
  });
}

function openPanel() {
  const { alerts, messages } = cache;
  const icon = { urgent: '⏰', soon: '📌', info: 'ℹ️' };
  const p = document.createElement('div');
  p.id = 'bell-panel'; p.className = 'bell-panel';
  p.innerHTML = `
    <div class="bell-head"><b>Notifications</b></div>
    ${alerts.length || messages.length ? '' : '<p class="empty">Nothing to do right now. 👍</p>'}
    ${alerts.map(a => `<a class="bell-item lvl-${a.level}" href="${esc(a.link || '#/dashboard')}"><span>${icon[a.level]}</span><span>${esc(a.text)}</span></a>`).join('')}
    ${messages.length ? '<div class="bell-sub">Messages</div>' : ''}
    ${messages.map(m => `<div class="bell-item msg ${m.read ? '' : 'unread'}" data-id="${m.id}">
      <span>✉️</span><span><b>${esc(m.title || '')}</b><br>${esc(m.body || '')}
        <span class="muted small"><br>${esc(m.fromName || '')} · ${fmtDate(m.createdAt)}</span>
        ${m.link ? `<br><a href="${esc(m.link)}" class="link small">Open</a>` : ''}</span>
      <button class="icon-btn small" data-del="${m.id}" title="Delete">✕</button></div>`).join('')}`;
  document.body.appendChild(p);
  p.addEventListener('click', async e => {
    const del = e.target.closest('[data-del]');
    if (del) { await safe(deleteDoc(doc(db, 'notifications', del.dataset.del))); del.closest('.bell-item').remove(); refreshBell(); return; }
    if (e.target.closest('a')) p.remove();
  });
  // mark unread messages as read
  messages.filter(m => !m.read).forEach(m => safe(updateDoc(doc(db, 'notifications', m.id), { read: true, readAt: serverTimestamp() })));
  setTimeout(() => refreshBell(), 1500);
}

// ---- HR / head: send reminders -------------------------------------------------------------
// forms: yearly evaluation forms in scope (all for HR, own department for heads); users: staff list.
export async function openReminderDialog(forms, users, cycle) {
  const year = state.year, now = new Date();
  const userById = Object.fromEntries(users.map(u => [u.id, u]));
  const months = academicMonths(year, cycle?.startMonth || 1).filter(mo => new Date(mo.calYear, mo.month, 1) <= now);
  const lastMonth = months[months.length - 1];
  let monthly = [];
  if (lastMonth) {
    const col = collection(db, 'monthlyKpis');
    monthly = await safe(getDocs(can('manageEvaluations') || can('viewReports') ? query(col, where('year', '==', year), ...brWhere())
      : query(col, where('deptHeadUid', '==', state.profile.id))).then(rows), []);
  }
  const groups = {
    self: { label: 'Staff who have not submitted their self-assessment', ids: forms.filter(f => f.status === 'draft').map(f => f.uid),
      title: 'Reminder: yearly self-assessment', body: `Please complete and submit your ${year} self-assessment${cycle?.selfDeadline ? ' by ' + fmtDate(cycle.selfDeadline) : ''}.`, link: f => `#/evaluation/${year}_${f}` },
    review: { label: 'Evaluators with forms waiting for their review', ids: [...new Set(forms.filter(f => f.status === 'self_submitted' && f.evaluatorUid).map(f => f.evaluatorUid))],
      title: 'Reminder: evaluations to review', body: `You have evaluation forms waiting for your review${cycle?.reviewDeadline ? ' – deadline ' + fmtDate(cycle.reviewDeadline) : ''}.`, link: () => '#/evaluations' },
    ack: { label: 'Staff who have not acknowledged their result', ids: forms.filter(f => f.status === 'evaluated').map(f => f.uid),
      title: 'Reminder: acknowledge your evaluation', body: 'Your evaluation result is ready. Please read and acknowledge it.', link: f => `#/evaluation/${year}_${f}` },
    monthly: lastMonth ? { label: `Staff missing the monthly KPI report for ${lastMonth.label}`,
      ids: forms.filter(f => !monthly.some(m => m.uid === f.uid && m.key === lastMonth.key && ['submitted', 'approved'].includes(m.status))).map(f => f.uid),
      title: `Reminder: monthly KPI – ${lastMonth.label}`, body: `Please submit your monthly KPI report for ${lastMonth.label} by ${fmtDate(monthDueDate(lastMonth, cycle?.monthlyDueDay || 5))}.`,
      link: f => `#/monthly/${year}_${f}_${lastMonth.key}` } : null
  };
  Object.keys(groups).forEach(k => { if (!groups[k]) delete groups[k]; });

  const m = openModal('Send reminders', `
    <label>Send to<select name="group">${Object.entries(groups).map(([k, g]) => `<option value="${k}">${esc(g.label)} (${g.ids.length})</option>`).join('')}</select></label>
    <label>Title<input name="title" required></label>
    <label>Message<textarea name="body" rows="3" required></textarea></label>
    <div id="rem-who" class="muted small"></div>
    <p class="muted small">The reminder appears under the 🔔 bell when they sign in. You can also send it by email from your own email program.</p>
    <div class="btn-row"><a class="btn btn-sm" id="rem-mail" target="_blank" rel="noopener">✉️ Open in my email program</a>
      <button type="button" class="btn btn-sm" id="rem-copy">Copy email addresses</button></div>`, {
    submitLabel: 'Send in the system',
    onSubmit: async f => {
      const g = groups[f.get('group')];
      if (!g.ids.length) { toast('Nobody in this group.', 'err'); return false; }
      let sent = 0;
      for (const uid of g.ids) {
        try {
          await addDoc(collection(db, 'notifications'), {
            uid, title: f.get('title').trim(), body: f.get('body').trim(), link: g.link(uid), read: false,
            fromUid: state.profile.id, fromName: state.profile.name, createdAt: serverTimestamp()
          });
          sent++;
        } catch (e) { console.warn(errMsg(e)); }
      }
      toast(`Reminder sent to ${sent} people.`);
    }
  });
  const fill = () => {
    const g = groups[$('[name=group]', m.form).value];
    $('[name=title]', m.form).value = t(g.title); $('[name=body]', m.form).value = t(g.body);
    who();
  };
  const who = () => {
    const g = groups[$('[name=group]', m.form).value];
    const people = g.ids.map(id => userById[id]).filter(Boolean);
    $('#rem-who', m.form).textContent = people.length ? people.map(u => u.name).join(', ') : '—';
    const emails = people.map(u => u.email).filter(Boolean).join(',');
    $('#rem-mail', m.form).href = `mailto:?bcc=${encodeURIComponent(emails)}&subject=${encodeURIComponent($('[name=title]', m.form).value)}&body=${encodeURIComponent($('[name=body]', m.form).value + '\n\n' + location.origin)}`;
    $('#rem-copy', m.form).onclick = async () => { try { await navigator.clipboard.writeText(emails); toast('Email addresses copied.'); } catch { toast(emails); } };
  };
  $('[name=group]', m.form).onchange = fill;
  m.form.addEventListener('input', who);
  fill();
}

// ---- automatic evaluation reminders ------------------------------------------------------
// Sent from the browser of HR (evaluation setup + manage evaluations) each time the app opens:
//  - when the evaluation period starts: every staff member with a form in draft + their evaluators,
//  - … days before the self-assessment deadline: staff who have not sent it yet,
//  - … days before the review deadline: evaluators with forms waiting.
// Each person is reminded once per step (the list is kept in the cycle document). Telegram gets one post per step.
export async function sendEvalReminders() {
  if (!can('manageEvaluations') || !can('evaluationSetup')) return 0;
  const year = state.year, today = new Date().toISOString().slice(0, 10);
  const { loadCycle } = await import('./views/setup.js');
  const { loadAllEvaluations } = await import('./views/evaluations.js');
  const cycle = await safe(loadCycle(year), null);
  if (!cycle) return 0;
  const forms = await safe(loadAllEvaluations(year), []);
  const remind = Number(cycle.reminderDays ?? 7), sent = cycle.reminded || {};
  const steps = [];
  const due = (date, d = daysUntil(date)) => date && d >= 0 && d <= remind;
  if (cycle.evalStart && daysUntil(cycle.evalStart) <= 0) {
    const staff = forms.filter(e => e.status === 'draft');
    const evs = groupBy(forms.filter(e => e.evaluatorUid && ['draft', 'self_submitted'].includes(e.status)), 'evaluatorUid');
    steps.push({ step: 'open', tg: { year, start: cycle.evalStart, selfDeadline: cycle.selfDeadline, reviewDeadline: cycle.reviewDeadline, kind: 'open' }, msgs: [
      ...staff.map(e => [e.uid, 'Time for your yearly evaluation', `The ${year} evaluation period has started. Please fill in your self-assessment${cycle.selfDeadline ? ` by ${fmtDate(cycle.selfDeadline)}` : ''}.`, `#/evaluation/${e.id}`]),
      ...Object.entries(evs).map(([uid, l]) => ['ev:' + uid, 'Evaluation period started', `You evaluate ${l.length} staff this year${cycle.reviewDeadline ? ` – review deadline ${fmtDate(cycle.reviewDeadline)}` : ''}.`, '#/evaluations'])] });
  }
  if (due(cycle.selfDeadline)) steps.push({ step: 'self', tg: { year, selfDeadline: cycle.selfDeadline, kind: 'self' }, msgs: forms.filter(e => e.status === 'draft')
    .map(e => [e.uid, 'Reminder: self-assessment', `Please send your ${year} self-assessment by ${fmtDate(cycle.selfDeadline)}.`, `#/evaluation/${e.id}`]) });
  if (due(cycle.reviewDeadline)) steps.push({ step: 'review', tg: { year, reviewDeadline: cycle.reviewDeadline, kind: 'review' }, msgs: Object.entries(groupBy(forms.filter(e => e.status === 'self_submitted' && e.evaluatorUid), 'evaluatorUid'))
    .map(([uid, l]) => ['ev:' + uid, 'Reminder: evaluations to review', `${l.length} evaluation form(s) are waiting for your review – deadline ${fmtDate(cycle.reviewDeadline)}.`, '#/evaluations']) });

  let n = 0; const update = {};
  for (const s of steps) {
    const done = new Set(sent[s.step] || []), fresh = s.msgs.filter(([k]) => !done.has(k));
    for (const [k, title, body, link] of fresh) {
      try {
        await addDoc(collection(db, 'notifications'), { uid: k.replace(/^ev:/, ''), title, body, link, read: false, auto: true,
          fromUid: state.profile.id, fromName: state.profile.name, createdAt: serverTimestamp() });
        done.add(k); n++;
      } catch (e) { console.warn(e); }
    }
    if (fresh.length) update[`reminded.${s.step}`] = [...done];
    if (!sent[s.step + 'Tg'] && s.msgs.length) {
      const { notifyTelegram } = await import('./telegram.js');
      notifyTelegram('evaluation', 'evalReminder', { ...s.tg, count: s.msgs.filter(([k]) => !k.startsWith('ev:')).length }, '#/evaluations');
      update[`reminded.${s.step}Tg`] = today;
    }
  }
  if (Object.keys(update).length) { try { await updateDoc(doc(db, 'cycles', year), update); } catch (e) { console.warn(e); } }
  return n;
}
function groupBy(list, k) { return list.reduce((o, x) => ((o[x[k]] ||= []).push(x), o), {}); }
