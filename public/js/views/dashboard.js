import { db, getDocs, collection, query, where } from '../firebase.js';
import { state, STATUS, can, roleName } from '../state.js';
import { $, esc, fmtDate } from '../ui.js';
import { loadMine, loadToReview, loadAllEvaluations, statusBadge } from './evaluations.js';
import { loadCycle } from './setup.js';
import { computeAlerts } from '../notifications.js';
import { brWhere, allBranches } from '../scope.js';

const stat = (label, value, sub = '', href = '') => `
  <${href ? `a href="${href}"` : 'div'} class="stat"><div class="stat-label">${esc(label)}</div>
  <div class="stat-value">${value}</div>${sub ? `<div class="stat-sub">${sub}</div>` : ''}</${href ? 'a' : 'div'}>`;

export async function render(el) {
  const year = state.year, p = state.profile;
  const reports = can('viewReports'), staffOk = can('viewStaff'), docsOk = can('viewAllDocuments') || can('manageDocuments');
  const [mine, toReview, cycle, alerts] = await Promise.all([loadMine(year), loadToReview(year), loadCycle(year), computeAlerts().catch(() => [])]);
  let adminHtml = '';

  if (reports || docsOk) {
    const none = { docs: [], size: 0 };
    const [users, evals, docs] = await Promise.all([
      staffOk ? getDocs(query(collection(db, 'users'), ...brWhere())) : none, reports ? loadAllEvaluations(year) : [],
      docsOk ? (allBranches() ? getDocs(collection(db, 'documents')) : getDocs(query(collection(db, 'documents'), ...brWhere()))) : none
    ]);
    const active = users.docs.filter(d => d.data().active && !d.data().system).length;
    const counts = Object.fromEntries(Object.keys(STATUS).map(k => [k, evals.filter(e => e.status === k).length]));
    const done = counts.evaluated + counts.acknowledged;
    const scored = evals.filter(e => e.scores?.total != null && ['evaluated', 'acknowledged'].includes(e.status));
    const avg = scored.length ? (scored.reduce((s, e) => s + e.scores.total, 0) / scored.length).toFixed(1) : '–';
    const soon = Date.now() + 60 * 86400000;
    const expiring = docs.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(d => d.expiryDate && new Date(d.expiryDate).getTime() <= soon)
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
    const names = Object.fromEntries(users.docs.map(d => [d.id, d.data().name]));

    adminHtml = `
      ${reports ? `<div class="stats">
        ${staffOk ? stat('Active staff', active, `${users.size} total accounts`, '#/staff') : ''}
        ${stat('Evaluation forms ' + year, evals.length, staffOk ? (evals.length < active ? `${active - evals.length} staff without a form` : 'all staff covered') : '', '#/evaluations')}
        ${stat('Evaluations completed', `${done}<small>/${evals.length || 0}</small>`, evals.length ? Math.round(done / evals.length * 100) + '% complete' : '', '#/evaluations')}
        ${stat('Average final score', avg, scored.length ? `${scored.length} evaluated` : '', '#/reports')}
      </div>` : ''}
      <div class="grid-2">
        ${reports ? `<div class="card"><h2>Evaluation progress ${esc(year)}</h2>
          ${Object.entries(STATUS).map(([k, v]) => {
            const pct = evals.length ? counts[k] / evals.length * 100 : 0;
            return `<div class="bar-row"><span>${esc(v.label)}</span><div class="bar"><div class="${v.cls}" style="width:${pct}%"></div></div><b>${counts[k]}</b></div>`;
          }).join('')}
          ${cycle ? '' : `<p class="note">No ${esc(year)} cycle yet – <a href="#/setup">set it up</a>.</p>`}
        </div>` : ''}
        ${docsOk ? `<div class="card"><h2>Documents expiring within 60 days</h2>
          ${expiring.length ? `<table class="table table-compact"><tbody>${expiring.slice(0, 10).map(d => `
            <tr><td>${esc(d.title)}<div class="muted small">${esc(d.ownerUid === 'school' ? 'School-wide' : names[d.ownerUid] || '')}</div></td>
            <td class="nowrap"><span class="badge ${new Date(d.expiryDate) < new Date() ? 'b-red' : 'b-amber'}">${fmtDate(d.expiryDate)}</span></td></tr>`).join('')}
            </tbody></table>` : '<p class="empty">Nothing expiring soon. 👍</p>'}
          <a href="#/documents" class="link">All documents →</a>
        </div>` : ''}
      </div>`;
  }

  const pending = toReview.filter(e => e.status === 'self_submitted');
  let annHtml = '';
  try {
    const A = await import('./announcements.js');
    const anns = await A.loadAnnouncements(), fresh = new Set(A.unseen(anns).map(a => a.id));
    if (anns.length) annHtml = `<div class="card"><div class="card-head"><h2>📢 Announcements</h2><a href="#/announcements" class="link">All announcements →</a></div>
      <div class="ann-list">${anns.slice(0, 3).map(a => A.announcementCard(a, { isNew: fresh.has(a.id), short: true })).join('')}</div></div>`;
  } catch (e) { console.warn(e); }
  el.innerHTML = `
    <h1>Welcome, ${esc(p.name)}</h1>
    <p class="muted">${esc(p.position || roleName(p.role))}${p.department ? ' · ' + esc(p.department) : ''} · Academic year ${esc(year)}</p>
    ${alerts.length ? `<div class="card todo"><h2>🔔 To do</h2>
      ${alerts.map(a => `<a class="bell-item lvl-${a.level}" href="${esc(a.link)}"><span>${{ urgent: '⏰', soon: '📌', info: 'ℹ️' }[a.level]}</span><span>${esc(a.text)}</span></a>`).join('')}
    </div>` : ''}
    <div class="stats">
      ${stat('My evaluation', mine ? statusBadge(mine.status) : '<span class="muted small">Not issued yet</span>',
        mine?.scores?.total != null && ['evaluated', 'acknowledged'].includes(mine.status) ? `Score ${mine.scores.total} · Grade ${mine.scores.grade}` : '',
        mine ? `#/evaluation/${encodeURIComponent(mine.id)}` : '#/evaluations')}
      ${toReview.length ? stat('Waiting for my review', pending.length, `${toReview.length} staff assigned to me`, '#/evaluations') : ''}
      ${p.employmentStatus === 'probation' ? stat('On probation until', fmtDate(p.probationEnd), '', '#/probation') : ''}
      ${cycle?.selfDeadline ? stat('Self-assessment deadline', fmtDate(cycle.selfDeadline)) : ''}
      ${cycle?.reviewDeadline ? stat('Review deadline', fmtDate(cycle.reviewDeadline)) : ''}
    </div>
    ${annHtml}
    ${adminHtml}`;
  // keep the organisation-chart snapshot fresh for everyone (HR rebuilds it when it is old)
  import('./orgchart.js').then(o => o.loadSnapshot()).catch(() => {});
}
