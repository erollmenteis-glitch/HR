// Probation: new staff start "on probation". Before the end date their reviewer (evaluator or head of
// department) rates them and requests Pass / Fail / Extend. HR approves the request – a pass promotes the
// person to full-time staff, a fail ends the probation, an extension sets a new end date.
import { db, doc, getDoc, getDocs, addDoc, updateDoc, collection, query, where, serverTimestamp } from '../firebase.js';
import { state, can, school } from '../state.js';
import { $, $$, esc, toast, confirmBox, openModal, fmtDate, errMsg } from '../ui.js';
import { SCALE } from '../scoring.js';
import { printHeader, printFooter } from './settings.js';

export const PROB_STATUS = {
  in_probation: { label: 'On probation', cls: 'b-gray' },
  requested: { label: 'Waiting for HR decision', cls: 'b-amber' },
  returned: { label: 'Returned to reviewer', cls: 'b-red' },
  passed: { label: 'Passed – full-time staff', cls: 'b-green' },
  failed: { label: 'Not passed', cls: 'b-red' }
};
export const RECOMMEND = { pass: 'Pass – confirm as full-time staff', extend: 'Extend probation', fail: 'Not pass – end employment' };
export const PROBATION_CRITERIA = [
  ['quality', 'Quality of work'], ['knowledge', 'Job knowledge and skills'], ['attendance', 'Attendance and punctuality'],
  ['attitude', 'Attitude and professionalism'], ['teamwork', 'Teamwork and communication'], ['policies', 'Follows school policies and code of conduct'],
  ['learning', 'Willingness to learn and take feedback']
];
const OPEN = ['in_probation', 'requested', 'returned'];
export const probBadge = s => `<span class="badge ${PROB_STATUS[s]?.cls || 'b-gray'}">${esc(PROB_STATUS[s]?.label || s)}</span>`;
const rows = s => s.docs.map(d => ({ id: d.id, ...d.data() }));
const daysLeft = d => Math.ceil((new Date(d).setHours(23, 59, 59) - Date.now()) / 86400000);
export const addMonths = (iso, n) => { const d = iso ? new Date(iso) : new Date(); d.setMonth(d.getMonth() + Number(n || 3)); return d.toISOString().slice(0, 10); };

export async function loadProbations() {
  const col = collection(db, 'probations'), me = state.profile.id;
  const qs = [getDocs(query(col, where('reviewerUid', '==', me))), getDocs(query(col, where('uid', '==', me)))];
  if (can('manageDeptEvaluations')) qs.push(getDocs(query(col, where('deptHeadUid', '==', me))));
  if (can('manageProbation')) qs.push(getDocs(col));
  const map = new Map();
  for (const r of await Promise.allSettled(qs)) if (r.status === 'fulfilled') rows(r.value).forEach(p => map.set(p.id, p));
  return [...map.values()].sort((a, b) => (a.endDate || '').localeCompare(b.endDate || ''));
}

// Reviewer = the person's evaluator, else the head of their department.
export async function reviewerFor(u) {
  if (u.evaluatorUid) return { reviewerUid: u.evaluatorUid, deptHeadUid: await headOf(u) };
  const h = await headOf(u);
  return { reviewerUid: h, deptHeadUid: h };
}
async function headOf(u) {
  if (!u.department) return '';
  try {
    const s = await getDocs(collection(db, 'departments'));
    return s.docs.map(d => d.data()).find(d => (d.name || '').toLowerCase() === u.department.toLowerCase())?.headUid || '';
  } catch { return ''; }
}

// Called when HR saves a staff member as "Probation" (staff form / Excel import / Start probation).
export async function startProbation(uid, u, { startDate, endDate }) {
  const { reviewerUid, deptHeadUid } = await reviewerFor(u);
  let reviewerName = '';
  if (reviewerUid) { try { reviewerName = (await getDoc(doc(db, 'users', reviewerUid))).data()?.name || ''; } catch { /* ignore */ } }
  return addDoc(collection(db, 'probations'), {
    uid, staffName: u.name, employeeId: u.employeeId || '', position: u.position || '', department: u.department || '', branch: u.branch || '',
    startDate: startDate || '', endDate, originalEndDate: endDate, status: 'in_probation', reviewerUid, reviewerName, deptHeadUid,
    extensions: [], createdBy: state.profile.id, createdAt: serverTimestamp(), updatedAt: serverTimestamp()
  });
}

// Alerts for the 🔔 bell.
export async function probationAlerts() {
  const me = state.profile.id, out = [];
  let list = [];
  try { list = await loadProbations(); } catch { return out; }
  const remind = 14;
  for (const p of list.filter(x => x.reviewerUid === me && ['in_probation', 'returned'].includes(x.status))) {
    const d = daysLeft(p.endDate);
    if (p.status === 'returned') out.push({ level: 'urgent', text: `Probation review for ${p.staffName} was returned by HR.`, link: `#/probation/${p.id}` });
    else if (d < 0) out.push({ level: 'urgent', text: `Probation review for ${p.staffName} was due on ${fmtDate(p.endDate)} (overdue).`, link: `#/probation/${p.id}` });
    else if (d <= remind) out.push({ level: d <= 3 ? 'urgent' : 'soon', text: `Probation review for ${p.staffName} is due on ${fmtDate(p.endDate)} (${d} days left).`, link: `#/probation/${p.id}` });
  }
  if (can('manageProbation')) {
    const n = list.filter(p => p.status === 'requested').length;
    if (n) out.push({ level: 'soon', text: `${n} probation request(s) are waiting for your decision.`, link: '#/probation' });
  }
  return out;
}

// ---------------------------------------------------------------- list
export async function render(el, id) {
  if (id) return renderOne(el, id);
  const list = await loadProbations();
  const me = state.profile.id, hr = can('manageProbation');
  const mine = list.filter(p => p.uid === me);
  const toReview = list.filter(p => p.reviewerUid === me && p.uid !== me);
  const requests = hr ? list.filter(p => p.status === 'requested') : [];
  const table = (ps, opts = {}) => ps.length ? `<div class="table-wrap"><table class="table prob-table">
    <thead><tr><th>Staff</th><th>Position / Department</th><th>Probation period</th><th>Reviewer</th><th>Status</th>${opts.rec ? '<th>Recommendation</th>' : ''}<th></th></tr></thead>
    <tbody>${ps.map(p => {
      const d = daysLeft(p.endDate), open = OPEN.includes(p.status);
      return `<tr data-status="${esc(p.status)}" data-search="${esc([p.staffName, p.department, p.position, p.branch].join(' ').toLowerCase())}">
        <td><b>${esc(p.staffName)}</b><div class="muted small">${esc(p.employeeId || '')}</div></td>
        <td>${esc(p.position || '-')}<div class="muted small">${esc(p.department || '')}</div></td>
        <td class="nowrap">${fmtDate(p.startDate)} → <b>${fmtDate(p.endDate)}</b>
          ${open ? `<div class="small ${d < 0 ? 'err-text' : d <= 14 ? 'warn-text' : 'muted'}">${d < 0 ? '<span>Overdue</span>' : `${d} <span>days left</span>`}</div>` : ''}
          ${p.extensions?.length ? `<div class="muted small"><span>Extended</span> ×${p.extensions.length}</div>` : ''}</td>
        <td>${esc(p.reviewerName || 'HR')}</td>
        <td>${probBadge(p.status)}</td>
        ${opts.rec ? `<td>${p.recommendation ? esc(RECOMMEND[p.recommendation]) : '-'}</td>` : ''}
        <td><a class="btn btn-sm ${opts.primary?.(p) ? 'btn-primary' : ''}" href="#/probation/${p.id}">${opts.label?.(p) || 'Open'}</a></td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="empty">Nobody here.</p>';

  el.innerHTML = `
    <div class="page-head"><h1>Probation</h1>
      ${hr ? '<div class="btn-row"><button class="btn btn-primary" id="start">+ Start probation</button></div>' : ''}</div>
    <p class="muted">New staff start on probation. Before the end date, their reviewer recommends <b>Pass</b>, <b>Extend</b> or <b>Not pass</b>, and HR approves. A pass promotes the person to full-time staff.</p>
    ${mine.length ? `<div class="card"><h2>My probation</h2>${table(mine)}</div>` : ''}
    ${hr ? `<div class="card"><div class="card-head"><h2>Waiting for HR decision</h2>${requests.length ? `<span class="badge b-amber">${requests.length}</span>` : ''}</div>
      ${table(requests, { rec: true, primary: () => true, label: () => 'Decide' })}</div>` : ''}
    ${toReview.length ? `<div class="card"><h2>Staff I review</h2>${table(toReview, { primary: p => ['in_probation', 'returned'].includes(p.status), label: p => ['in_probation', 'returned'].includes(p.status) ? 'Review' : 'Open' })}</div>` : ''}
    ${hr || can('manageDeptEvaluations') ? `<div class="card"><div class="card-head"><h2>${hr ? 'All probation records' : 'My department'}</h2>
      <div class="btn-row"><input type="search" id="q" placeholder="Search…"><select id="st"><option value="">All statuses</option>
        ${Object.entries(PROB_STATUS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select></div></div>
      <div id="all-wrap">${table(hr ? list : list.filter(p => p.deptHeadUid === me), { rec: true })}</div></div>` : ''}`;

  const f = () => { const q = ($('#q')?.value || '').toLowerCase(), st = $('#st')?.value || '';
    $$('#all-wrap tbody tr').forEach(tr => tr.hidden = !tr.dataset.search.includes(q) || (st && tr.dataset.status !== st)); };
  $('#q')?.addEventListener('input', f); $('#st')?.addEventListener('input', f);
  $('#start')?.addEventListener('click', () => startDialog(list, () => render(el)));
}

async function startDialog(list, done) {
  const { loadUsers } = await import('./staff.js');
  const users = (await loadUsers()).filter(u => u.active && !list.some(p => p.uid === u.id && OPEN.includes(p.status)));
  const months = school().probationMonths || 3;
  const m = openModal('Start probation', `
    <label>Staff member<select name="uid" required><option value="">—</option>
      ${users.map(u => `<option value="${u.id}">${esc(u.name)}${u.position ? ' – ' + esc(u.position) : ''}</option>`).join('')}</select></label>
    <div class="row"><label>Start date<input type="date" name="start" required></label>
      <label>End of probation<input type="date" name="end" required></label></div>
    <p class="muted small"><span>Default length</span>: ${months} <span>months (change it in School Settings).</span> <span>The reviewer is the person's evaluator, or the head of their department.</span></p>`, {
    submitLabel: 'Start probation',
    onSubmit: async fd => {
      const u = users.find(x => x.id === fd.get('uid'));
      if (fd.get('end') <= fd.get('start')) { toast('The end date must be after the start date.', 'err'); return false; }
      await startProbation(u.id, u, { startDate: fd.get('start'), endDate: fd.get('end') });
      await updateDoc(doc(db, 'users', u.id), { employmentStatus: 'probation', probationEnd: fd.get('end'), updatedAt: serverTimestamp() });
      toast('Probation started.'); done();
    }
  });
  const start = $('[name=start]', m.form), end = $('[name=end]', m.form);
  $('[name=uid]', m.form).onchange = e => { const u = users.find(x => x.id === e.target.value); start.value = u?.startDate || new Date().toISOString().slice(0, 10); end.value = addMonths(start.value, months); };
  start.onchange = () => { end.value = addMonths(start.value, months); };
}

// ---------------------------------------------------------------- one record
async function renderOne(el, id) {
  const snap = await getDoc(doc(db, 'probations', id)).catch(() => null);
  if (!snap?.exists()) { el.innerHTML = '<div class="card empty">Probation record not found.</div>'; return; }
  const p = { id, ...snap.data() };
  const me = state.profile.id, hr = can('manageProbation');
  const isReviewer = p.uid !== me && (p.reviewerUid === me || (p.deptHeadUid === me && can('manageDeptEvaluations')) || hr);
  const canReview = isReviewer && ['in_probation', 'returned'].includes(p.status);
  const canDecide = hr && p.status === 'requested' && p.uid !== me;
  const showReview = p.uid !== me || ['passed', 'failed'].includes(p.status);
  const r = p.review || {}, d = daysLeft(p.endDate);
  const ref = doc(db, 'probations', id);

  el.innerHTML = `
    <div class="page-head no-print"><a href="#/probation" class="link">← Back to probation</a>
      <div class="btn-row">${p.status === 'passed' ? '<button class="btn" id="letter">📄 Confirmation letter</button>' : ''}
        <button class="btn" onclick="window.print()">🖨 Print / PDF</button></div></div>
    <article class="card form-doc">
      <div class="form-header">${printHeader('Probation review', esc(p.staffName))}<div>${probBadge(p.status)}</div></div>
      <dl class="info-grid">
        <div><dt>Employee name</dt><dd>${esc(p.staffName)}</dd></div>
        <div><dt>Employee ID</dt><dd>${esc(p.employeeId || '-')}</dd></div>
        <div><dt>Position</dt><dd>${esc(p.position || '-')}</dd></div>
        <div><dt>Department</dt><dd>${esc(p.department || '-')}</dd></div>
        <div><dt>Probation start</dt><dd>${fmtDate(p.startDate)}</dd></div>
        <div><dt>Probation end</dt><dd>${fmtDate(p.endDate)}${OPEN.includes(p.status) ? ` <span class="small ${d < 0 ? 'err-text' : 'muted'}">(${d < 0 ? '<span>Overdue</span>' : d + ' <span>days left</span>'})</span>` : ''}</dd></div>
        <div><dt>Reviewer</dt><dd>${esc(p.reviewerName || 'HR')}</dd></div>
        <div><dt>Status</dt><dd>${esc(PROB_STATUS[p.status]?.label || p.status)}</dd></div>
      </dl>
      ${p.extensions?.length ? `<p class="note"><span>Probation extended</span>: ${p.extensions.map(x => `${fmtDate(x.from)} → <b>${fmtDate(x.to)}</b>`).join(', ')}</p>` : ''}
      ${p.status === 'returned' && p.hrComment ? `<p class="note err-note"><b>Returned by HR</b>: ${esc(p.hrComment)}</p>` : ''}
      ${canReview ? '<p class="note no-print">Rate the staff member, write your comments and choose a recommendation, then click <b>Submit to HR</b>.</p>' : ''}

      ${showReview ? `<section><h2>Reviewer's assessment</h2>
        <div class="table-wrap"><table class="table form-table"><thead><tr><th>Criterion</th><th class="num">Rating</th></tr></thead>
          <tbody>${PROBATION_CRITERIA.map(([k, t]) => `<tr><td>${esc(t)}</td><td class="num">
            <select class="score" data-k="${k}" ${canReview ? '' : 'disabled'}><option value="">–</option>
              ${SCALE.map(s => `<option value="${s.v}" ${Number(r.ratings?.[k]) === s.v ? 'selected' : ''}>${s.v}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div>
        <p class="muted small">${SCALE.map(s => esc(s.label)).join(' · ')}</p>
        <div class="grid-2">
          <label>Strengths${canReview ? `<textarea id="strengths" rows="3">${esc(r.strengths || '')}</textarea>` : `<div class="readonly-text">${esc(r.strengths || '') || '—'}</div>`}</label>
          <label>Concerns / areas to improve${canReview ? `<textarea id="concerns" rows="3">${esc(r.concerns || '')}</textarea>` : `<div class="readonly-text">${esc(r.concerns || '') || '—'}</div>`}</label>
        </div>
        <h2>Recommendation</h2>
        ${canReview ? `<div class="rec-options">${Object.entries(RECOMMEND).map(([k, l]) => `<label class="check rec rec-${k}"><input type="radio" name="rec" value="${k}" ${p.recommendation === k ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>
          <label id="ext-wrap" ${p.recommendation === 'extend' ? '' : 'hidden'}>Extend probation until<input type="date" id="extendTo" value="${esc(p.extendTo || addMonths(p.endDate, 1))}"></label>
          <label>Comment to HR<textarea id="headComment" rows="2">${esc(p.headComment || '')}</textarea></label>`
        : `<p><b>${esc(RECOMMEND[p.recommendation] || '—')}</b>${p.recommendation === 'extend' && p.extendTo ? ` → ${fmtDate(p.extendTo)}` : ''}</p>
          ${p.headComment ? `<div class="readonly-text">${esc(p.headComment)}</div>` : ''}
          ${p.requestedAt ? `<p class="muted small"><span>Submitted by</span> ${esc(p.requestedByName || '')} · ${fmtDate(p.requestedAt)}</p>` : ''}`}
      </section>` : '<p class="muted">Your reviewer will assess your probation before the end date. You will be notified of the result.</p>'}

      ${['passed', 'failed'].includes(p.status) || canDecide ? `<section><h2>HR decision</h2>
        ${canDecide ? `<label>HR comment<textarea id="hrComment" rows="2"></textarea></label>
          <div id="dec-pass" ${p.recommendation === 'pass' ? '' : 'hidden'}><label>Full-time from<input type="date" id="effective" value="${esc(p.endDate)}"></label></div>
          <label class="check" id="dec-fail" ${p.recommendation === 'fail' ? '' : 'hidden'}><input type="checkbox" id="deactivate"> Switch off this person's login now</label>`
        : `<p><b>${esc(PROB_STATUS[p.status].label)}</b>${p.effectiveDate ? ` · <span>Full-time from</span> ${fmtDate(p.effectiveDate)}` : ''}</p>
          ${p.hrComment ? `<div class="readonly-text">${esc(p.hrComment)}</div>` : ''}
          <p class="muted small">${esc(p.decidedByName || '')} · ${fmtDate(p.decidedAt)}</p>`}
      </section>` : ''}
      ${printFooter()}
    </article>
    <div class="action-bar no-print">
      ${canReview ? '<button class="btn" id="save">Save draft</button><button class="btn btn-primary" id="submit">Submit to HR</button>' : ''}
      ${canDecide ? `<button class="btn" id="return">Return to reviewer</button><button class="btn btn-primary" id="approve">Approve: ${esc(RECOMMEND[p.recommendation] || '')}</button>` : ''}
    </div>`;

  // ---- reviewer
  $$('[name=rec]', el).forEach(x => x.onchange = () => { $('#ext-wrap').hidden = $('[name=rec]:checked').value !== 'extend'; });
  const collect = () => ({
    review: { ratings: Object.fromEntries($$('select[data-k]', el).filter(s => s.value).map(s => [s.dataset.k, Number(s.value)])),
      strengths: $('#strengths').value.trim(), concerns: $('#concerns').value.trim() },
    recommendation: $('[name=rec]:checked')?.value || '', extendTo: $('#extendTo').value, headComment: $('#headComment').value.trim()
  });
  $('#save')?.addEventListener('click', async () => {
    try { await updateDoc(ref, { ...collect(), updatedAt: serverTimestamp() }); toast('Draft saved.'); } catch (e) { toast(errMsg(e), 'err'); }
  });
  $('#submit')?.addEventListener('click', async () => {
    const c = collect();
    if (Object.keys(c.review.ratings).length < PROBATION_CRITERIA.length) return toast('Please rate every criterion.', 'err');
    if (!c.recommendation) return toast('Please choose a recommendation.', 'err');
    if (c.recommendation === 'extend' && !(c.extendTo > p.endDate)) return toast('The new end date must be after the current end date.', 'err');
    if (!await confirmBox('Submit this probation review to HR for a decision?')) return;
    try {
      await updateDoc(ref, { ...c, status: 'requested', requestedAt: serverTimestamp(), requestedBy: me, requestedByName: state.profile.name, updatedAt: serverTimestamp() });
      toast('Sent to HR for a decision.'); location.hash = '#/probation';
    } catch (e) { toast(errMsg(e), 'err'); }
  });

  // ---- HR
  $('#return')?.addEventListener('click', async () => {
    const c = $('#hrComment').value.trim();
    if (!c) return toast('Please write why the review is returned.', 'err');
    await updateDoc(ref, { status: 'returned', hrComment: c, updatedAt: serverTimestamp() });
    await notify(p.reviewerUid, 'Probation review returned', `HR returned the probation review for ${p.staffName}: ${c}`, `#/probation/${id}`);
    toast('Returned to the reviewer.'); location.hash = '#/probation';
  });
  $('#approve')?.addEventListener('click', async () => {
    const rec = p.recommendation, hrComment = $('#hrComment').value.trim();
    const msg = rec === 'pass' ? `Confirm ${p.staffName} as full-time staff?` : rec === 'fail' ? `End the probation of ${p.staffName} as not passed?` : `Extend the probation of ${p.staffName} until ${fmtDate(p.extendTo)}?`;
    if (!await confirmBox(msg)) return;
    const base = { hrComment, decidedAt: serverTimestamp(), decidedBy: me, decidedByName: state.profile.name, updatedAt: serverTimestamp() };
    try {
      if (rec === 'pass') {
        const effective = $('#effective').value || p.endDate;
        await updateDoc(ref, { ...base, status: 'passed', effectiveDate: effective });
        await updateDoc(doc(db, 'users', p.uid), { employmentStatus: 'fulltime', confirmedDate: effective, probationEnd: p.endDate, updatedAt: serverTimestamp() });
        await notify(p.uid, 'Probation passed 🎉', `Congratulations! You passed your probation and are full-time staff from ${fmtDate(effective)}.`, `#/probation/${id}`);
      } else if (rec === 'fail') {
        await updateDoc(ref, { ...base, status: 'failed' });
        await updateDoc(doc(db, 'users', p.uid), { employmentStatus: 'probation_failed', ...($('#deactivate').checked ? { active: false } : {}), updatedAt: serverTimestamp() });
      } else {
        const ext = [...(p.extensions || []), { from: p.endDate, to: p.extendTo, at: new Date().toISOString().slice(0, 10), by: state.profile.name }];
        await updateDoc(ref, { ...base, status: 'in_probation', endDate: p.extendTo, extensions: ext, recommendation: '', requestedAt: null });
        await updateDoc(doc(db, 'users', p.uid), { probationEnd: p.extendTo, updatedAt: serverTimestamp() });
        await notify(p.uid, 'Probation extended', `Your probation has been extended until ${fmtDate(p.extendTo)}.`, `#/probation/${id}`);
      }
      if (p.reviewerUid && p.reviewerUid !== me) await notify(p.reviewerUid, 'Probation decision', `HR decision for ${p.staffName}: ${RECOMMEND[rec]}.`, `#/probation/${id}`);
      toast(rec === 'pass' ? `${p.staffName} is now full-time staff.` : 'Decision saved.');
      renderOne(el, id);
    } catch (e) { toast(errMsg(e), 'err'); }
  });
  $('#letter')?.addEventListener('click', () => letter(p));
}

async function notify(uid, title, body, link) {
  if (!uid) return;
  try { await addDoc(collection(db, 'notifications'), { uid, title, body, link, read: false, fromUid: state.profile.id, fromName: state.profile.name, createdAt: serverTimestamp() }); }
  catch (e) { console.warn(e); }
}

function letter(p) {
  const s = school();
  const w = window.open('', '_blank');
  if (!w) return toast('Please allow pop-ups to print the letter.', 'err');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Confirmation of employment – ${esc(p.staffName)}</title>
    <style>body{font-family:system-ui,"Noto Sans Khmer",sans-serif;max-width:720px;margin:40px auto;line-height:1.7;color:#1d2433;padding:0 24px}
    .h{display:flex;gap:14px;align-items:center;border-bottom:2px solid #1f5fbf;padding-bottom:12px;margin-bottom:28px}.h img{height:60px}
    .n{font-weight:700;color:#1f5fbf;font-size:1.2rem}.sig{margin-top:70px;display:flex;justify-content:space-between}.sig div{border-top:1px solid #000;padding-top:6px;width:40%;text-align:center}
    .f{margin-top:40px;font-size:.8rem;color:#777;text-align:center}</style></head><body>
    <div class="h">${s.logo ? `<img src="${esc(s.logo)}">` : ''}<div><div class="n">${esc(s.name)}</div><div style="font-size:.85rem;color:#666">${esc([s.address, s.phone, s.email].filter(Boolean).join(' · '))}</div></div></div>
    <p>${fmtDate(new Date())}</p>
    <p><b>${esc(p.staffName)}</b><br>${esc(p.position || '')}${p.department ? ', ' + esc(p.department) : ''}${p.employeeId ? `<br>Employee ID: ${esc(p.employeeId)}` : ''}</p>
    <h2 style="font-size:1.15rem">Confirmation of employment</h2>
    <p>Dear ${esc(p.staffName)},</p>
    <p>We are pleased to inform you that you have successfully completed your probation period from ${fmtDate(p.startDate)} to ${fmtDate(p.endDate)}.
    Your employment as <b>${esc(p.position || 'staff member')}</b> is hereby confirmed as full-time staff with effect from <b>${fmtDate(p.effectiveDate || p.endDate)}</b>.</p>
    <p>Thank you for your contribution. We look forward to your continued success at ${esc(s.name)}.</p>
    <div class="sig"><div>${esc(s.signatures[s.signatures.length - 1] || 'School Director')}</div><div>Employee</div></div>
    ${s.reportFooter ? `<div class="f">${esc(s.reportFooter)}</div>` : ''}
    <script>onload=()=>print()<\/script></body></html>`);
  w.document.close();
}
