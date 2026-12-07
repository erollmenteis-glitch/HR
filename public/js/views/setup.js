// Evaluation Setup (admin): yearly cycle settings, competency list and KPI templates.
import { db, doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, collection, query, where, serverTimestamp } from '../firebase.js';
import { state, can, STAFF_TYPES, MONTH_NAMES } from '../state.js';
import { AGG, defaultAgg } from '../scoring.js';
import { $, $$, esc, toast, openModal, confirmBox, options } from '../ui.js';
import { tl, tlh } from '../i18n.js';
import { DEFAULT_COMPETENCIES, DEFAULT_TEMPLATES, EXTRA_COMPETENCIES } from '../defaults.js';
import { loadJDs } from './orgchart.js';

export async function seedDefaults(year) {
  const cycleRef = doc(db, 'cycles', year);
  if (!(await getDoc(cycleRef)).exists()) {
    await setDoc(cycleRef, {
      year, kpiWeight: 60, competencyWeight: 40,
      competencies: [...DEFAULT_COMPETENCIES, ...EXTRA_COMPETENCIES.map(([section, title, appliesTo], i) => ({ id: 'x' + (i + 1), section, title, appliesTo }))],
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
  const [cycle, templates, jds] = await Promise.all([loadCycle(year), loadTemplates(year), can('manageStaff') ? loadJDs() : []]);
  const jdOn = can('manageStaff');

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

  el.innerHTML = `
    <h1>Evaluation Setup – ${esc(year)}</h1>
    <div class="grid-2">
      <form class="card stack" id="cycle-form">
        <h2>Yearly evaluation settings</h2>
        <div class="row">
          <label>KPI weight (%)<input type="number" name="kpiWeight" min="0" max="100" value="${esc(cycle.kpiWeight)}" required></label>
          <label>Competency weight (%)<input type="number" name="competencyWeight" min="0" max="100" value="${esc(cycle.competencyWeight)}" required></label>
        </div>
        <label>Evaluation period starts <small class="muted">(time to evaluate – staff and evaluators get a notification)</small><input type="date" name="evalStart" value="${esc(cycle.evalStart || '')}"></label>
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
        <p class="muted small">Changes apply to evaluation forms generated after saving. Already generated forms keep their own copy.</p>
        <button class="btn btn-primary" type="submit">Save settings</button>
      </form>

      <div class="card">
        <div class="card-head"><h2>KPI templates</h2><button class="btn btn-sm btn-primary" id="add-tpl">+ New template</button></div>
        <div class="btn-row xl-row"><button class="btn btn-sm" id="kpi-tpl" title="Empty Excel file with an example and instructions">⬇ Excel template</button>
          <button class="btn btn-sm" id="kpi-exp">⬇ Export</button><button class="btn btn-sm" id="kpi-imp">⬆ Import</button></div>
        <p class="muted small">When forms are generated, each staff member gets the KPIs of their position's <a href="#/jobs">job description</a>. If the job description has no KPIs, they get the template matching their staff type (or an "All staff" template).</p>
        ${templates.length ? templates.map(t => `
          <div class="tpl">
            <div class="tpl-head">
              <div><b>${tlh(t, 'name')}</b> <span class="badge b-gray">${esc(t.staffType === 'all' ? 'All staff' : STAFF_TYPES[t.staffType] || t.staffType)}</span></div>
              <div class="btn-row">
                <button class="btn btn-sm" data-edit="${t.id}">Edit</button>
                <button class="btn btn-sm btn-danger-ghost" data-del="${t.id}">Delete</button>
              </div>
            </div>
            <table class="table table-compact">
              <thead><tr><th>Indicator</th><th class="num">Weight</th><th class="num">Target</th><th class="center">Monthly</th></tr></thead>
              <tbody>${(t.indicators || []).map(k => `<tr><td>${tlh(k)}</td><td class="num">${esc(k.weight)}%</td>
                <td class="num">${k.higherIsBetter === false ? '≤ ' : ''}${esc(k.target)} ${esc(k.unit)}</td>
                <td class="center small">${k.monthly === false ? '—' : '✓' + (k.monthlyTarget ? ' ' + esc(k.monthlyTarget) : '')}</td></tr>`).join('')}</tbody>
            </table>
            <div class="muted small">Total weight: ${(t.indicators || []).reduce((s, k) => s + Number(k.weight || 0), 0)}%</div>
          </div>`).join('') : '<p class="empty">No templates yet.</p>'}
      </div>
    </div>

    ${jdOn ? `<div class="card" id="jd-kpi-card">
      <div class="card-head"><h2>KPIs by job description</h2><a class="btn btn-sm" href="#/jobs">Job descriptions →</a></div>
      <div class="btn-row xl-row"><button class="btn btn-sm" id="jdk-tpl" title="Empty Excel file with an example and instructions">⬇ Excel template</button>
        <button class="btn btn-sm" id="jdk-exp">⬇ Export</button><button class="btn btn-sm" id="jdk-imp">⬆ Import</button></div>
      <p class="muted small">The KPIs of each position, used first when forms are generated. One Excel row per KPI, with the position name. The same file can also be imported on the Job descriptions page.</p>
      ${jds.length ? `<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Position</th><th>Department</th><th class="num">KPIs</th><th class="num">Total weight</th><th></th></tr></thead><tbody>
        ${[...jds].sort((a, b) => (b.kpis?.length ? 1 : 0) - (a.kpis?.length ? 1 : 0) || a.title.localeCompare(b.title)).map(j => {
          const w = (j.kpis || []).reduce((s, k) => s + Number(k.weight || 0), 0);
          return `<tr><td data-no-i18n><b>${esc(j.title)}</b>${j.titleKm ? ` <span class="muted small">${esc(j.titleKm)}</span>` : ''}</td><td data-no-i18n>${esc(j.department || '')}</td>
            <td class="num">${j.kpis?.length || '<span class="muted">–</span>'}</td><td class="num">${j.kpis?.length ? `<span class="${w === 100 ? '' : 'err-text'}">${w}%</span>` : ''}</td>
            <td class="nowrap"><a class="btn btn-sm" href="#/jobs/${j.id}">Edit</a></td></tr>`; }).join('')}</tbody></table></div>`
        : '<p class="empty">No job descriptions yet.</p>'}
    </div>` : ''}

    <div class="card" id="comp-card">
      <div class="card-head"><h2>Competency criteria</h2>
        <div class="btn-row">
          <button type="button" class="btn btn-sm" id="comp-extra">+ Add suggested criteria for support staff & management</button>
          <button type="button" class="btn btn-sm" id="comp-tpl" title="Empty Excel file with an example and instructions">⬇ Excel template</button>
          <button type="button" class="btn btn-sm" id="comp-exp">⬇ Export</button><button type="button" class="btn btn-sm" id="comp-imp">⬆ Import</button>
          <button type="button" class="btn btn-sm" id="comp-add">+ Add criterion</button>
          <button type="button" class="btn btn-sm btn-primary" id="comp-save">Save criteria</button>
        </div></div>
      <p class="muted small">Each staff member is rated on the criteria for "All staff" plus those for their staff type. Use ↑ ↓ to change the order on the form.</p>
      <div class="table-wrap"><table class="table table-edit comp-table">
        <thead><tr><th>Section</th><th>Criterion</th><th>Description <small class="muted">(optional, shown on the form)</small></th><th>Applies to</th><th></th></tr></thead>
        <tbody id="comp-rows"></tbody></table></div>
      <datalist id="dl-sections"></datalist>
      <p class="muted small" id="comp-count"></p>
    </div>`;

  // ---- competency criteria editor
  const APPLIES = { all: 'All staff', ...STAFF_TYPES };
  const compRows = $('#comp-rows');
  const compRow = (c = {}) => `<tr data-id="${esc(c.id || 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5))}">
    <td><input name="section" value="${esc(c.section || '')}" list="dl-sections" placeholder="e.g. Professionalism"></td>
    <td class="bi-cell"><input name="title" value="${esc(c.title || '')}" placeholder="Criterion (English)" required>
      <input name="titleKm" value="${esc(c.titleKm || '')}" placeholder="លក្ខណៈវិនិច្ឆ័យ (ខ្មែរ)" class="km-input" data-no-i18n></td>
    <td class="bi-cell"><input name="description" value="${esc(c.description || '')}" placeholder="English">
      <input name="descriptionKm" value="${esc(c.descriptionKm || '')}" placeholder="ខ្មែរ" class="km-input" data-no-i18n></td>
    <td><select name="appliesTo">${options(APPLIES, c.appliesTo || 'all')}</select></td>
    <td class="nowrap"><button type="button" class="icon-btn" data-up title="Move up">↑</button><button type="button" class="icon-btn" data-down title="Move down">↓</button>
      <button type="button" class="icon-btn" data-rm title="Remove">✕</button></td></tr>`;
  const readComps = () => $$('#comp-rows tr').map(tr => ({
    id: tr.dataset.id, section: $('[name=section]', tr).value.trim() || 'General', title: $('[name=title]', tr).value.trim(),
    description: $('[name=description]', tr).value.trim(), appliesTo: $('[name=appliesTo]', tr).value,
    titleKm: $('[name=titleKm]', tr).value.trim(), descriptionKm: $('[name=descriptionKm]', tr).value.trim()
  }));
  const compInfo = () => {
    const list = readComps().filter(c => c.title);
    $('#dl-sections').innerHTML = [...new Set(list.map(c => c.section))].map(x => `<option value="${esc(x)}">`).join('');
    const n = t => list.filter(c => c.appliesTo === 'all' || c.appliesTo === t).length;
    $('#comp-count').textContent = `${list.length} criteria · ` + Object.entries(STAFF_TYPES).map(([k, v]) => `${v}: ${n(k)}`).join(' · ');
  };
  compRows.innerHTML = (cycle.competencies || []).map(compRow).join('');
  compInfo();
  compRows.addEventListener('input', compInfo);
  compRows.addEventListener('click', e => {
    const tr = e.target.closest('tr'); if (!tr) return;
    if (e.target.closest('[data-rm]')) tr.remove();
    else if (e.target.closest('[data-up]') && tr.previousElementSibling) tr.parentNode.insertBefore(tr, tr.previousElementSibling);
    else if (e.target.closest('[data-down]') && tr.nextElementSibling) tr.parentNode.insertBefore(tr.nextElementSibling, tr);
    compInfo();
  });
  $('#comp-add').onclick = () => { compRows.insertAdjacentHTML('beforeend', compRow()); compRows.lastElementChild.querySelector('[name=section]').focus(); compInfo(); };
  $('#comp-extra').onclick = () => {
    const have = new Set(readComps().map(c => c.title.toLowerCase()));
    const add = EXTRA_COMPETENCIES.filter(([, t]) => !have.has(t.toLowerCase()));
    add.forEach(([section, title, appliesTo]) => compRows.insertAdjacentHTML('beforeend', compRow({ section, title, appliesTo })));
    compInfo(); toast(add.length ? `${add.length} criteria added – click Save criteria.` : 'They are already in the list.');
  };
  $('#comp-save').onclick = async () => {
    const list = readComps();
    if (list.some(c => !c.title)) return toast('Every row needs a criterion (or remove the empty row).', 'err');
    if (!list.length) return toast('Add at least one criterion.', 'err');
    await setDoc(doc(db, 'cycles', year), { ...cycle, competencies: list.map(c => c.description ? c : (({ description, ...r }) => r)(c)), updatedAt: serverTimestamp() });
    cycle.competencies = list;
    toast('Criteria saved.');
  };

  $('#cycle-form').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const kw = Number(f.get('kpiWeight')), cw = Number(f.get('competencyWeight'));
    if (kw + cw !== 100) return toast('KPI weight + competency weight must equal 100%.', 'err');
    await setDoc(doc(db, 'cycles', year), {
      ...cycle, year, kpiWeight: kw, competencyWeight: cw,
      evalStart: f.get('evalStart') || '', selfDeadline: f.get('selfDeadline'), reviewDeadline: f.get('reviewDeadline'),
      startMonth: Number(f.get('startMonth')) || 1, monthlyDueDay: Number(f.get('monthlyDueDay')) || 5,
      reminderDays: Number(f.get('reminderDays') ?? 7), updatedAt: serverTimestamp()
    });
    toast('Settings saved.');
  };

  $('#add-tpl').onclick = () => editTemplate(null, () => render(el));
  const X = () => import('./setup-excel.js');
  if (jdOn) {
    const J = () => import('./jobs-excel.js'), jfail = e => toast(e.message || String(e), 'err');
    const ctx = async () => { const [{ loadLevels }, { loadDepartments }] = await Promise.all([import('./orgchart.js'), import('./departments.js')]);
      return [await loadLevels(), (await loadDepartments()).map(d => d.name)]; };
    $('#jdk-tpl').onclick = () => Promise.all([J(), ctx()]).then(([m, [lv, d]]) => m.jdTemplateFile(lv, d, { kpiOnly: true })).catch(jfail);
    $('#jdk-exp').onclick = () => Promise.all([J(), ctx()]).then(([m, [lv, d]]) => m.exportJDs(jds, lv, d, { kpiOnly: true })).catch(jfail);
    $('#jdk-imp').onclick = () => Promise.all([J(), ctx()]).then(([m, [lv, d]]) => m.importJDsDialog(jds, lv, d, () => render(el), { kpiOnly: true })).catch(jfail);
  }
  const fail = e => toast(e.message || String(e), 'err');
  $('#kpi-tpl').onclick = () => X().then(m => m.kpiTemplateFile()).catch(fail);
  $('#kpi-exp').onclick = () => X().then(m => m.exportKpi(templates, year)).catch(fail);
  $('#kpi-imp').onclick = () => X().then(m => m.importKpiDialog(templates, year, () => render(el))).catch(fail);
  $('#comp-tpl').onclick = () => X().then(m => m.compTemplateFile()).catch(fail);
  $('#comp-exp').onclick = () => X().then(m => m.exportComp(cycle, year)).catch(fail);
  $('#comp-imp').onclick = () => X().then(m => m.importCompDialog(cycle, year, () => render(el))).catch(fail);
  $$('[data-edit]', el).forEach(b => b.onclick = () => editTemplate(templates.find(t => t.id === b.dataset.edit), () => render(el)));
  $$('[data-del]', el).forEach(b => b.onclick = async () => {
    if (!await confirmBox('Delete this KPI template?')) return;
    await deleteDoc(doc(db, 'kpiTemplates', b.dataset.del));
    toast('Template deleted.'); render(el);
  });
}

export function indicatorRow(k = {}) {
  return `<tr data-id="${esc(k.id || '')}">
    <td class="bi-cell"><input name="title" value="${esc(k.title)}" required placeholder="Indicator (English)">
      <input name="titleKm" value="${esc(k.titleKm ?? '')}" placeholder="ឈ្មោះសូចនាករ (ខ្មែរ)" class="km-input" data-no-i18n></td>
    <td><input name="weight" type="number" min="0" max="100" value="${esc(k.weight ?? '')}" required class="w-num"></td>
    <td><input name="target" value="${esc(k.target ?? '')}" required class="w-num"></td>
    <td><input name="unit" value="${esc(k.unit ?? '')}" class="w-unit" placeholder="%"></td>
    <td><select name="dir"><option value="up" ${k.higherIsBetter !== false ? 'selected' : ''}>Higher is better</option>
      <option value="down" ${k.higherIsBetter === false ? 'selected' : ''}>Lower is better</option></select></td>
    <td class="center"><input type="checkbox" name="monthly" ${k.monthly === false ? '' : 'checked'} title="Report this indicator every month"></td>
    <td><input name="monthlyTarget" value="${esc(k.monthlyTarget ?? '')}" class="w-num" placeholder="–" title="Optional target for one month"></td>
    <td><select name="agg">${Object.entries(AGG).map(([v, l]) => `<option value="${v}" ${(k.title ? defaultAgg(k) : 'avg') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><button type="button" class="icon-btn" data-rm>✕</button></td>
  </tr>`;
}

// Indicator table editor, used for KPI templates and for one staff member's own KPI list.
// opts: { title, indicators, head (extra HTML above the table), note, onSave(indicators, formData) }
// Split 100% over n indicators in whole numbers (the first ones get the remainder).
export const equalWeights = n => Array.from({ length: n }, (_, i) => Math.floor(100 / n) + (i < 100 % n ? 1 : 0));

// loaders: [{ label, get: async () => indicators | null }] — buttons that replace the whole list.
export function openIndicatorEditor({ title, indicators, head = '', note = '', loaders = [], onSave }) {
  const m = openModal(title, `${head}
    ${loaders.length ? `<div class="btn-row ind-loaders">${loaders.map((l, i) => `<button type="button" class="btn btn-sm" data-load="${i}">${l.label}</button>`).join('')}</div>` : ''}
    <div class="table-wrap"><table class="table table-edit ind-table">
      <thead><tr><th>Indicator</th><th>Weight %</th><th>Yearly target</th><th>Unit</th><th>Direction</th>
        <th title="Staff report this indicator in the monthly KPI form">Report monthly</th><th>Monthly target</th><th>Yearly total from months</th><th></th></tr></thead>
      <tbody id="rows">${(indicators?.length ? indicators : [{}]).map(indicatorRow).join('')}</tbody>
    </table></div>
    <button type="button" class="btn btn-sm" id="add-row">+ Add indicator</button>
    <span class="muted small" id="wsum"></span>
    ${note ? `<p class="muted small">${note}</p>` : ''}`, {
    wide: true,
    onSubmit: async (f, form) => {
      const trs = $$('#rows tr', form);
      let next = Math.max(0, ...trs.map(tr => parseInt((tr.dataset.id || '').replace(/\D/g, '')) || 0)) + 1;
      const list = trs.map(tr => {
        const mt = $('[name=monthlyTarget]', tr).value.trim();
        return {
          id: tr.dataset.id || 'k' + next++,
          title: $('[name=title]', tr).value.trim(),
          ...($('[name=titleKm]', tr).value.trim() ? { titleKm: $('[name=titleKm]', tr).value.trim() } : {}),
          weight: Number($('[name=weight]', tr).value),
          target: $('[name=target]', tr).value.trim(),
          unit: $('[name=unit]', tr).value.trim(),
          higherIsBetter: $('[name=dir]', tr).value === 'up',
          monthly: $('[name=monthly]', tr).checked,
          ...(mt ? { monthlyTarget: mt } : {}),
          agg: $('[name=agg]', tr).value
        };
      });
      if (!list.length) { toast('Add at least one indicator.', 'err'); return false; }
      const sum = list.reduce((s, k) => s + k.weight, 0);
      if (sum !== 100) { toast(`Weights must total 100% (currently ${sum}%).`, 'err'); return false; }
      return onSave(list, f);
    }
  });
  const rows = $('#rows', m.form);
  const sum = () => $('#wsum', m.form).textContent =
    ` Total weight: ${$$('[name=weight]', rows).reduce((s, i) => s + Number(i.value || 0), 0)}%`;
  rows.addEventListener('input', sum);
  rows.addEventListener('click', e => { if (e.target.closest('[data-rm]')) { e.target.closest('tr').remove(); sum(); } });
  $('#add-row', m.form).onclick = () => { rows.insertAdjacentHTML('beforeend', indicatorRow()); sum(); };
  $$('[data-load]', m.form).forEach(b => b.onclick = async () => {
    const list = await loaders[b.dataset.load].get();
    if (!list?.length) return;
    if ($$('[name=title]', rows).some(i => i.value.trim()) && !await confirmBox('Replace the indicators in the list?')) return;
    rows.innerHTML = list.map(indicatorRow).join(''); sum();
  });
  sum();
  return m;
}

function editTemplate(t, done) {
  openIndicatorEditor({
    title: t ? 'Edit KPI template' : 'New KPI template',
    indicators: t?.indicators,
    head: `<div class="row">
      <label>Template name<input name="name" value="${esc(t?.name)}" required></label>
      <label>Template name (Khmer)<input name="nameKm" value="${esc(t?.nameKm ?? '')}" class="km-input" data-no-i18n></label>
      <label>Applies to<select name="staffType">${options({ all: 'All staff', ...STAFF_TYPES }, t?.staffType || 'teacher')}</select></label>
    </div>`,
    note: 'Untick "Report monthly" for indicators that are only measured once a year. The monthly target is optional and shown on the monthly form.',
    onSave: async (indicators, f) => {
      const data = { name: f.get('name').trim(), nameKm: (f.get('nameKm') || '').trim(), staffType: f.get('staffType'), indicators, year: state.year, updatedAt: serverTimestamp() };
      if (t) await setDoc(doc(db, 'kpiTemplates', t.id), data);
      else await addDoc(collection(db, 'kpiTemplates'), data);
      toast('Template saved.'); done();
    }
  });
}
