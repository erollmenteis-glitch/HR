// Yearly evaluation form: KPI results + competency ratings, self-assessment, evaluator review, acknowledgement.
import { db, doc, getDoc, updateDoc, deleteDoc, serverTimestamp } from '../firebase.js';
import { printHeader, printFooter, signatureBlock } from './settings.js';
import { state, can, roleCan, STAFF_TYPES } from '../state.js';
import { $, $$, esc, toast, confirmBox, openModal, fmtDate } from '../ui.js';
import { tl, tlh } from '../i18n.js';
import { SCALE, GRADES, computeScores, suggestKpiScore, aggregateMonthly, AGG } from '../scoring.js';
import { loadMonthsFor } from './monthly.js';
import { statusBadge } from './evaluations.js';
import { loadUsers } from './staff.js';
import { openIndicatorEditor } from './setup.js';
import { loadJDs, jdFor } from './orgchart.js';
import { notifyTelegram } from '../telegram.js';

const scoreSelect = (part, group, key, value, enabled) => `
  <select class="score" data-part="${part}" data-group="${group}" data-key="${esc(key)}" ${enabled ? '' : 'disabled'}>
    <option value="">–</option>
    ${SCALE.map(s => `<option value="${s.v}" ${Number(value) === s.v ? 'selected' : ''}>${s.v}</option>`).join('')}
  </select>`;

const textArea = (part, key, value, enabled, placeholder = '') => enabled
  ? `<textarea data-part="${part}" data-key="${key}" rows="3" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
  : `<div class="readonly-text">${esc(value) || '<span class="muted">—</span>'}</div>`;

function collect(el, part, base = {}) {
  const out = { ...base, kpiScores: { ...(base.kpiScores || {}) }, competencies: { ...(base.competencies || {}) } };
  if (part === 'self') out.kpiActuals = { ...(base.kpiActuals || {}) };
  $$(`[data-part="${part}"]`, el).forEach(i => {
    if (i.disabled) return;
    const v = i.value.trim();
    if (i.dataset.group) {
      if (!out[i.dataset.group]) out[i.dataset.group] = {};
      if (v === '') delete out[i.dataset.group][i.dataset.key];
      else out[i.dataset.group][i.dataset.key] = i.classList.contains('score') ? Number(v) : v;
    } else out[i.dataset.key] = v;
  });
  return out;
}

function summaryBox(label, s) {
  return `<div class="sum-box">
    <div class="sum-title">${label}</div>
    <div class="sum-line"><span>KPI</span><b>${s.kpi ?? '–'}%</b></div>
    <div class="sum-line"><span>Competency</span><b>${s.competency ?? '–'}%</b></div>
    <div class="sum-total">${s.total ?? '–'}<small>/100</small></div>
    <div>${s.grade ? `<span class="grade g-${s.grade}">${s.grade}</span> ${esc(s.gradeLabel)}` : '<span class="muted">Incomplete</span>'}</div>
  </div>`;
}

export async function render(el, id) {
  const snap = await getDoc(doc(db, 'evaluations', id));
  if (!snap.exists()) { el.innerHTML = '<div class="card empty">Evaluation form not found.</div>'; return; }
  const ev = { id: snap.id, ...snap.data() };
  const me = state.profile.id;
  const admin = can('manageEvaluations');
  const headOfThis = !admin && ev.deptHeadUid === state.profile.id && can('manageDeptEvaluations');

  const canSelf = ev.uid === me && ev.status === 'draft';
  const canReview = ev.status === 'self_submitted' && ev.uid !== me && (ev.evaluatorUid === me || admin);
  const canAck = ev.uid === me && ev.status === 'evaluated';
  const showReview = ['evaluated', 'acknowledged'].includes(ev.status) || canReview || admin || can('viewReports') || ev.evaluatorUid === me;
  const self = ev.self || {}, review = ev.review || {};
  const months = await loadMonthsFor(ev);
  const monthly = Object.fromEntries((ev.kpis || []).map(k => [k.id, aggregateMonthly(k, months)]));
  const hasMonthly = Object.values(monthly).some(Boolean);

  const sections = [];
  for (const c of ev.competencies || []) {
    let s = sections.find(x => x.name === c.section);
    if (!s) sections.push(s = { name: c.section, items: [] });
    s.items.push(c);
  }

  el.innerHTML = `
    <div class="page-head no-print">
      <a href="#/evaluations" class="link">← Back to evaluations</a>
      <div class="btn-row">
        ${(admin || headOfThis) && ev.status === 'draft' ? '<button class="btn btn-ghost" id="edit-kpis">✏️ Edit KPIs for this staff member</button>' : ''}
        ${admin ? '<button class="btn btn-ghost" id="admin-actions">Admin actions</button>' : headOfThis ? '<button class="btn btn-ghost" id="admin-actions">Change evaluator</button>' : ''}
        <button class="btn" onclick="window.print()">🖨 Print / PDF</button>
      </div>
    </div>

    <article class="card form-doc" id="form">
      <div class="form-header">
        ${printHeader(`Yearly Performance Evaluation – ${ev.year}`, '', ev.branch || '')}
        <div class="no-print">${statusBadge(ev.status)}</div>
      </div>

      <dl class="info-grid">
        <div><dt>Employee name</dt><dd>${esc(ev.staffName)}</dd></div>
        <div><dt>Employee ID</dt><dd>${esc(ev.employeeId || '-')}</dd></div>
        <div><dt>Position</dt><dd>${esc(ev.position || '-')}</dd></div>
        <div><dt>Department</dt><dd>${esc(ev.department || '-')}</dd></div>
        <div><dt>Staff type</dt><dd>${esc(STAFF_TYPES[ev.staffType] || '-')}</dd></div>
        <div><dt>Evaluator</dt><dd>${esc(ev.evaluatorName || 'HR admin')}</dd></div>
        <div><dt>Weighting</dt><dd>KPI ${esc(ev.kpiWeight)}% · Competency ${esc(ev.competencyWeight)}%</dd></div>
        <div><dt>Rating scale</dt><dd class="small">${SCALE.map(s => esc(s.label)).join(' · ')}</dd></div>
      </dl>

      ${canSelf ? '<p class="note no-print">Step 1: enter your actual results and rate yourself, then click <b>Submit self-assessment</b>.</p>' : ''}
      ${canReview ? '<p class="note no-print">Please review the self-assessment, give your rating for each item and add comments, then click <b>Complete evaluation</b>.</p>' : ''}

      <section>
        <h2>Part 1 · Key Performance Indicators (${tlh(ev, 'kpiTemplateName')})</h2>
        ${hasMonthly && canSelf ? '<p class="no-print"><button type="button" class="btn btn-sm" id="use-monthly">Use monthly results as actual results</button> <span class="muted small">Copies the totals of your submitted/approved monthly reports into "Actual result".</span></p>' : ''}
        <div class="table-wrap"><table class="table form-table">
          <thead><tr><th>#</th><th>Indicator</th><th class="num">Weight</th><th class="num">Target</th>
            ${hasMonthly ? '<th class="num">From monthly reports</th>' : ''}<th class="num">Actual result</th><th class="num">Suggested</th><th class="num">Self</th>${showReview ? '<th class="num">Evaluator</th>' : ''}</tr></thead>
          <tbody>${(ev.kpis || []).map((k, i) => {
            const actual = self.kpiActuals?.[k.id] ?? '';
            const sug = suggestKpiScore(actual, k.target, k.higherIsBetter !== false);
            return `<tr data-kpi="${esc(k.id)}">
              <td>${i + 1}</td><td>${tlh(k)}</td><td class="num">${esc(k.weight)}%</td>
              <td class="num nowrap">${k.higherIsBetter === false ? '≤ ' : ''}${esc(k.target)} ${esc(k.unit)}</td>
              ${hasMonthly ? `<td class="num small">${monthly[k.id] ? `<b>${esc(monthly[k.id].value)}</b> ${esc(k.unit)}<div class="muted" title="${esc(AGG[monthly[k.id].agg])}">${monthly[k.id].count} <span>months</span></div>` : '–'}</td>` : ''}
              <td class="num">${canSelf ? `<input class="w-num actual" data-part="self" data-group="kpiActuals" data-key="${esc(k.id)}" value="${esc(actual)}" inputmode="decimal">` : esc(actual || '–')}</td>
              <td class="num sug">${sug ?? '–'}</td>
              <td class="num">${scoreSelect('self', 'kpiScores', k.id, self.kpiScores?.[k.id], canSelf)}</td>
              ${showReview ? `<td class="num">${scoreSelect('review', 'kpiScores', k.id, review.kpiScores?.[k.id], canReview)}</td>` : ''}
            </tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>

      <section>
        <h2>Part 2 · Competencies & Professional Standards</h2>
        <div class="table-wrap"><table class="table form-table">
          <thead><tr><th>Criterion</th><th class="num">Self</th>${showReview ? '<th class="num">Evaluator</th>' : ''}</tr></thead>
          <tbody>${sections.map(s => `
            <tr class="section-row"><td colspan="${showReview ? 3 : 2}">${esc(s.name)}</td></tr>
            ${s.items.map(c => `<tr><td>${tlh(c)}${tl(c, 'description') ? `<div class="muted small">${tlh(c, 'description')}</div>` : ""}</td>
              <td class="num">${scoreSelect('self', 'competencies', c.id, self.competencies?.[c.id], canSelf)}</td>
              ${showReview ? `<td class="num">${scoreSelect('review', 'competencies', c.id, review.competencies?.[c.id], canReview)}</td>` : ''}</tr>`).join('')}
          `).join('')}</tbody>
        </table></div>
      </section>

      <section class="grid-2">
        <div>
          <h2>Part 3 · Self-assessment comments</h2>
          <label>Key achievements this year${textArea('self', 'achievements', self.achievements, canSelf, 'Projects, awards, student results, contributions…')}</label>
          <label>Challenges & support needed${textArea('self', 'comment', self.comment, canSelf)}</label>
        </div>
        ${showReview ? `<div>
          <h2>Part 4 · Evaluator comments</h2>
          <label>Strengths${textArea('review', 'strengths', review.strengths, canReview)}</label>
          <label>Areas for improvement${textArea('review', 'improvements', review.improvements, canReview)}</label>
          <label>Development plan & goals for next year${textArea('review', 'goals', review.goals, canReview)}</label>
          <label>Overall comment${textArea('review', 'comment', review.comment, canReview)}</label>
        </div>` : ''}
      </section>

      <section>
        <h2>Summary</h2>
        <div class="summary" id="summary"></div>
        <p class="muted small">Total = KPI% × ${esc(ev.kpiWeight)}% + Competency% × ${esc(ev.competencyWeight)}%.
          Grades: ${GRADES.map(g => `${g.grade} ≥ ${g.min} (${g.label})`).join(', ')}.</p>
      </section>

      ${['evaluated', 'acknowledged'].includes(ev.status) || canAck ? `<section>
        <h2>Part 5 · Employee acknowledgement</h2>
        ${ev.status === 'acknowledged'
          ? `<p>Acknowledged on <b>${fmtDate(ev.acknowledgedAt)}</b>.</p>${ev.ackComment ? `<div class="readonly-text">${esc(ev.ackComment)}</div>` : ''}`
          : canAck ? `<label>Your comment (optional)<textarea id="ack-comment" rows="2"></textarea></label>` : '<p class="muted">Waiting for employee acknowledgement.</p>'}
      </section>` : ''}

      ${signatureBlock()}
      ${printFooter(ev.branch || '')}
      <p class="muted small timeline">
        ${ev.submittedAt ? `<span>Self-assessment submitted:</span> ${fmtDate(ev.submittedAt)}. ` : ''}
        ${ev.evaluatedAt ? `<span>Evaluated:</span> ${fmtDate(ev.evaluatedAt)}. ` : ''}
        ${ev.acknowledgedAt ? `<span>Acknowledged:</span> ${fmtDate(ev.acknowledgedAt)}.` : ''}</p>
    </article>

    <div class="action-bar no-print">
      ${canSelf ? `<button class="btn" id="save-self">Save draft</button>
        <button class="btn btn-primary" id="submit-self">Submit self-assessment</button>` : ''}
      ${canReview ? `<button class="btn" id="save-review">Save draft</button>
        <button class="btn btn-primary" id="submit-review">Complete evaluation</button>` : ''}
      ${canAck ? '<button class="btn btn-primary" id="ack">Acknowledge result</button>' : ''}
    </div>`;

  $('#use-monthly')?.addEventListener('click', () => {
    $$('input.actual', el).forEach(inp => {
      const a = monthly[inp.dataset.key];
      if (a) { inp.value = a.value; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    });
    toast('Monthly results copied – check them, then save.');
  });
  const updateSummary = () => {
    const s = computeScores(ev, collect(el, 'self', self));
    const boxes = [summaryBox('Self-assessment', s)];
    if (showReview) boxes.push(summaryBox('Evaluator (final)', computeScores(ev, collect(el, 'review', review))));
    $('#summary', el).innerHTML = boxes.join('');
  };
  updateSummary();
  el.addEventListener('input', e => {
    if (e.target.classList.contains('actual')) {
      const k = ev.kpis.find(x => x.id === e.target.dataset.key);
      const sug = suggestKpiScore(e.target.value, k.target, k.higherIsBetter !== false);
      e.target.closest('tr').querySelector('.sug').textContent = sug ?? '–';
      const sel = e.target.closest('tr').querySelector('select[data-part=self]');
      if (sug && !sel.value) sel.value = sug;
    }
    updateSummary();
  });

  const reload = () => render(el, id);
  const missing = (part, data) => {
    const miss = [];
    for (const k of ev.kpis) {
      if (!data.kpiScores?.[k.id]) miss.push('KPI: ' + tl(k));
      if (part === 'self' && (data.kpiActuals?.[k.id] ?? '') === '') miss.push('Actual result: ' + tl(k));
    }
    for (const c of ev.competencies) if (!data.competencies?.[c.id]) miss.push(tl(c));
    return miss;
  };
  const warnMissing = miss => toast(`Please complete all items (${miss.length} missing): ${miss.slice(0, 3).join('; ')}${miss.length > 3 ? '…' : ''}`, 'err');
  const ref = doc(db, 'evaluations', id);

  $('#save-self')?.addEventListener('click', async () => {
    await updateDoc(ref, { self: collect(el, 'self', self), updatedAt: serverTimestamp() });
    toast('Draft saved.');
  });
  $('#submit-self')?.addEventListener('click', async () => {
    const data = collect(el, 'self', self);
    const miss = missing('self', data);
    if (miss.length) return warnMissing(miss);
    if (!await confirmBox('Submit your self-assessment? You will not be able to edit it afterwards.')) return;
    await updateDoc(ref, { self: data, status: 'self_submitted', submittedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    notifyTelegram('evaluation', 'evalSelf', { name: ev.staffName, year: ev.year, evaluator: ev.evaluatorName || '' }, `#/evaluation/${id}`);
    toast('Self-assessment submitted to your evaluator.'); reload();
  });
  $('#save-review')?.addEventListener('click', async () => {
    const data = collect(el, 'review', review);
    await updateDoc(ref, { review: data, scores: computeScores(ev, data), updatedAt: serverTimestamp() });
    toast('Review draft saved.');
  });
  $('#submit-review')?.addEventListener('click', async () => {
    const data = collect(el, 'review', review);
    const miss = missing('review', data);
    if (miss.length) return warnMissing(miss);
    if (!await confirmBox('Complete this evaluation? The employee will be able to see the result.')) return;
    const sc = computeScores(ev, data);
    await updateDoc(ref, { review: data, scores: sc, status: 'evaluated', evaluatedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    notifyTelegram('evaluation', 'evalCompleted', { name: ev.staffName, year: ev.year, evaluator: state.profile.name, total: sc?.total ?? null, grade: sc?.grade || '' }, `#/evaluation/${id}`);
    toast('Evaluation completed.'); reload();
  });
  $('#ack')?.addEventListener('click', async () => {
    if (!await confirmBox('Confirm that you have read and acknowledged this evaluation result.')) return;
    await updateDoc(ref, { status: 'acknowledged', ackComment: $('#ack-comment').value.trim(), acknowledgedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    notifyTelegram('evaluation', 'evalAck', { name: ev.staffName, year: ev.year }, `#/evaluation/${id}`);
    toast('Thank you – evaluation acknowledged.'); reload();
  });

  $('#edit-kpis')?.addEventListener('click', () => openIndicatorEditor({
    title: `KPIs for ${ev.staffName} – ${ev.year}`,
    indicators: ev.kpis,
    loaders: [{ label: '📄 Use the job description KPIs', get: async () => {
      const jd = jdFor(await loadJDs(), ev.position);
      if (!jd) { toast(`No job description for "${ev.position || '–'}".`, 'err'); return null; }
      if (!jd.kpis?.length) { toast('This job description has no KPIs yet.', 'err'); return null; }
      return jd.kpis;
    } }],
    note: 'Changes apply only to this staff member\'s form. Monthly reports already submitted keep their values; months not yet reported use the new list.',
    onSave: async kpis => {
      const name = ev.kpiTemplateName.replace(/ \(adjusted\)$/, '') + ' (adjusted)';
      await updateDoc(ref, { kpis, kpiTemplateName: name, updatedAt: serverTimestamp() });
      toast('KPIs updated.'); reload();
    }
  }));
  $('#admin-actions')?.addEventListener('click', async () => {
    const users = (await loadUsers()).filter(u => roleCan(u.role, 'reviewAssigned') && u.active && u.id !== ev.uid);
    openModal(admin ? 'Admin actions' : 'Change evaluator', `
      <label>Evaluator<select name="evaluatorUid"><option value="">— HR admin reviews —</option>
        ${users.map(u => `<option value="${u.id}" ${u.id === ev.evaluatorUid ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      ${admin ? `<label>Status<select name="status">
        <option value="">(keep current)</option>
        <option value="draft">Return to employee (self-assessment)</option>
        <option value="self_submitted">Reopen evaluator review</option>
      </select></label>` : ''}
      ${admin || ev.status === 'draft' ? '<label class="check"><input type="checkbox" name="delete"> Delete this evaluation form</label>' : ''}`, {
      submitLabel: 'Apply',
      onSubmit: async f => {
        if (f.get('delete') === 'on') {
          if (!await confirmBox('Delete this form permanently?')) return false;
          await deleteDoc(ref); toast('Form deleted.'); location.hash = '#/evaluations'; return;
        }
        const evaluator = users.find(u => u.id === f.get('evaluatorUid'));
        const upd = { evaluatorUid: evaluator?.id || '', evaluatorName: evaluator?.name || '', updatedAt: serverTimestamp() };
        if (f.get('status')) upd.status = f.get('status');
        await updateDoc(ref, upd);
        toast('Updated.'); reload();
      }
    });
  });
}
