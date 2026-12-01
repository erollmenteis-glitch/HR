// Evaluation Setup (admin): yearly cycle settings, competency list and KPI templates.
import { db, doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, collection, query, where, serverTimestamp } from '../firebase.js';
import { state, STAFF_TYPES, MONTH_NAMES } from '../state.js';
import { AGG, defaultAgg } from '../scoring.js';
import { $, $$, esc, toast, openModal, confirmBox, options } from '../ui.js';
import { DEFAULT_COMPETENCIES, DEFAULT_TEMPLATES } from '../defaults.js';

export async function seedDefaults(year) {
  const cycleRef = doc(db, 'cycles', year);
  if (!(await getDoc(cycleRef)).exists()) {
    await setDoc(cycleRef, {
      year, kpiWeight: 60, competencyWeight: 40, competencies: DEFAULT_COMPETENCIES,
      selfDeadline: '', reviewDeadline: '', startMonth: 1, monthlyDueDay: 5, reminderDays: 7, updatedAt: serverTimestamp()
    });
  }
  const existing = await getDocs(query(collection(db, 'kpiTemplates'), where('year', '==', year)));
  if (existing.empty) {
    for (const t of DEFAULT_TEMPLATES) await addDoc(collection(db, 'kpiTemplates'), { ...t, year, updatedAt: serverTimestamp() });
  }
}

export async function loadCycle(year) {
  const s = await getDoc(doc(db, 'cycles', year));
  return s.exists() ? s.data() : null;
}

export async function loadTemplates(year) {
  const s = await getDocs(query(collection(db, 'kpiTemplates'), where('year', '==', year)));
  return s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function render(el) {
  const year = state.year;
  const [cycle, templates] = await Promise.all([loadCycle(year), loadTemplates(year)]);

  if (!cycle) {
    el.innerHTML = `
      <h1>Evaluation Setup – ${esc(year)}</h1>
      <div class="card empty">
        <p>No evaluation cycle has been set up for academic year <b>${esc(year)}</b>.</p>
        <button class="btn btn-primary" id="seed">Create ${esc(year)} cycle with default school template</button>
        ${templates.length ? '' : ''}
      </div>`;
    $('#seed').onclick = async () => { await seedDefaults(year); toast('Cycle created.'); render(el); };
    return;
  }

  const compText = (cycle.competencies || []).map(c => `${c.section} | ${c.title}`).join('\n');
  el.innerHTML = `
    <h1>Evaluation Setup – ${esc(year)}</h1>
    <div class="grid-2">
      <form class="card stack" id="cycle-form">
        <h2>Yearly evaluation settings</h2>
        <div class="row">
          <label>KPI weight (%)<input type="number" name="kpiWeight" min="0" max="100" value="${esc(cycle.kpiWeight)}" required></label>
          <label>Competency weight (%)<input type="number" name="competencyWeight" min="0" max="100" value="${esc(cycle.competencyWeight)}" required></label>
        </div>
        <div class="row">
          <label>Self-assessment deadline<input type="date" name="selfDeadline" value="${esc(cycle.selfDeadline)}"></label>
          <label>Evaluator review deadline<input type="date" name="reviewDeadline" value="${esc(cycle.reviewDeadline)}"></label>
        </div>
        <div class="row">
          <label>First month of the academic year<select name="startMonth">${MONTH_NAMES.map((m, i) =>
            `<option value="${i + 1}" ${Number(cycle.startMonth || 1) === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
          <label>Monthly KPI due on day … of the next month<input type="number" name="monthlyDueDay" min="1" max="28" value="${esc(cycle.monthlyDueDay ?? 5)}"></label>
        </div>
        <label>Send reminders … days before a deadline<input type="number" name="reminderDays" min="0" max="60" value="${esc(cycle.reminderDays ?? 7)}" class="w-num"></label>
        <label>Competency criteria <small class="muted">(one per line: <code>Section | Criterion</code>)</small>
          <textarea name="competencies" rows="14">${esc(compText)}</textarea></label>
        <p class="muted small">Changes apply to evaluation forms generated after saving. Already generated forms keep their own copy.</p>
        <button class="btn btn-primary" type="submit">Save settings</button>
      </form>

      <div class="card">
        <div class="card-head"><h2>KPI templates</h2><button class="btn btn-sm btn-primary" id="add-tpl">+ New template</button></div>
        <p class="muted small">When forms are generated, each staff member gets the template matching their staff type (or an "All staff" template).</p>
        ${templates.length ? templates.map(t => `
          <div class="tpl">
            <div class="tpl-head">
              <div><b>${esc(t.name)}</b> <span class="badge b-gray">${esc(t.staffType === 'all' ? 'All staff' : STAFF_TYPES[t.staffType] || t.staffType)}</span></div>
              <div class="btn-row">
                <button class="btn btn-sm" data-edit="${t.id}">Edit</button>
                <button class="btn btn-sm btn-danger-ghost" data-del="${t.id}">Delete</button>
              </div>
            </div>
            <table class="table table-compact">
              <thead><tr><th>Indicator</th><th class="num">Weight</th><th class="num">Target</th></tr></thead>
              <tbody>${(t.indicators || []).map(k => `<tr><td>${esc(k.title)}</td><td class="num">${esc(k.weight)}%</td>
                <td class="num">${k.higherIsBetter === false ? '≤ ' : ''}${esc(k.target)} ${esc(k.unit)}</td></tr>`).join('')}</tbody>
            </table>
            <div class="muted small">Total weight: ${(t.indicators || []).reduce((s, k) => s + Number(k.weight || 0), 0)}%</div>
          </div>`).join('') : '<p class="empty">No templates yet.</p>'}
      </div>
    </div>`;

  $('#cycle-form').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const kw = Number(f.get('kpiWeight')), cw = Number(f.get('competencyWeight'));
    if (kw + cw !== 100) return toast('KPI weight + competency weight must equal 100%.', 'err');
    const competencies = f.get('competencies').split('\n').map(l => l.trim()).filter(Boolean).map((l, i) => {
      const [section, ...rest] = l.split('|');
      return rest.length ? { id: 'c' + (i + 1), section: section.trim(), title: rest.join('|').trim() }
        : { id: 'c' + (i + 1), section: 'General', title: section.trim() };
    });
    await setDoc(doc(db, 'cycles', year), {
      year, kpiWeight: kw, competencyWeight: cw, competencies,
      selfDeadline: f.get('selfDeadline'), reviewDeadline: f.get('reviewDeadline'),
      startMonth: Number(f.get('startMonth')) || 1, monthlyDueDay: Number(f.get('monthlyDueDay')) || 5,
      reminderDays: Number(f.get('reminderDays') ?? 7), updatedAt: serverTimestamp()
    });
    toast('Settings saved.');
  };

  $('#add-tpl').onclick = () => editTemplate(null, () => render(el));
  $$('[data-edit]', el).forEach(b => b.onclick = () => editTemplate(templates.find(t => t.id === b.dataset.edit), () => render(el)));
  $$('[data-del]', el).forEach(b => b.onclick = async () => {
    if (!await confirmBox('Delete this KPI template?')) return;
    await deleteDoc(doc(db, 'kpiTemplates', b.dataset.del));
    toast('Template deleted.'); render(el);
  });
}

function indicatorRow(k = {}) {
  return `<tr>
    <td><input name="title" value="${esc(k.title)}" required placeholder="Indicator"></td>
    <td><input name="weight" type="number" min="0" max="100" value="${esc(k.weight ?? '')}" required class="w-num"></td>
    <td><input name="target" value="${esc(k.target ?? '')}" required class="w-num"></td>
    <td><input name="unit" value="${esc(k.unit ?? '')}" class="w-unit" placeholder="%"></td>
    <td><select name="dir"><option value="up" ${k.higherIsBetter !== false ? 'selected' : ''}>Higher is better</option>
      <option value="down" ${k.higherIsBetter === false ? 'selected' : ''}>Lower is better</option></select></td>
    <td><select name="agg">${Object.entries(AGG).map(([v, l]) => `<option value="${v}" ${(k.title ? defaultAgg(k) : 'avg') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><button type="button" class="icon-btn" data-rm>✕</button></td>
  </tr>`;
}

function editTemplate(t, done) {
  const m = openModal(t ? 'Edit KPI template' : 'New KPI template', `
    <div class="row">
      <label>Template name<input name="name" value="${esc(t?.name)}" required></label>
      <label>Applies to<select name="staffType">${options({ all: 'All staff', ...STAFF_TYPES }, t?.staffType || 'teacher')}</select></label>
    </div>
    <div class="table-wrap"><table class="table table-edit">
      <thead><tr><th>Indicator</th><th>Weight %</th><th>Target</th><th>Unit</th><th>Direction</th><th>Yearly total from months</th><th></th></tr></thead>
      <tbody id="rows">${(t?.indicators?.length ? t.indicators : [{}]).map(indicatorRow).join('')}</tbody>
    </table></div>
    <button type="button" class="btn btn-sm" id="add-row">+ Add indicator</button>
    <span class="muted small" id="wsum"></span>`, {
    wide: true,
    onSubmit: async (f, form) => {
      const indicators = $$('#rows tr', form).map((tr, i) => ({
        id: 'k' + (i + 1),
        title: $('[name=title]', tr).value.trim(),
        weight: Number($('[name=weight]', tr).value),
        target: $('[name=target]', tr).value.trim(),
        unit: $('[name=unit]', tr).value.trim(),
        higherIsBetter: $('[name=dir]', tr).value === 'up',
        agg: $('[name=agg]', tr).value
      }));
      if (!indicators.length) { toast('Add at least one indicator.', 'err'); return false; }
      const sum = indicators.reduce((s, k) => s + k.weight, 0);
      if (sum !== 100) { toast(`Weights must total 100% (currently ${sum}%).`, 'err'); return false; }
      const data = { name: f.get('name').trim(), staffType: f.get('staffType'), indicators, year: state.year, updatedAt: serverTimestamp() };
      if (t) await setDoc(doc(db, 'kpiTemplates', t.id), data);
      else await addDoc(collection(db, 'kpiTemplates'), data);
      toast('Template saved.'); done();
    }
  });
  const rows = $('#rows', m.form);
  const sum = () => $('#wsum', m.form).textContent =
    ` Total weight: ${$$('[name=weight]', rows).reduce((s, i) => s + Number(i.value || 0), 0)}%`;
  rows.addEventListener('input', sum);
  rows.addEventListener('click', e => { if (e.target.closest('[data-rm]')) { e.target.closest('tr').remove(); sum(); } });
  $('#add-row', m.form).onclick = () => { rows.insertAdjacentHTML('beforeend', indicatorRow()); sum(); };
  sum();
}
