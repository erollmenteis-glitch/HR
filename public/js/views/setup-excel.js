// Excel template / export / import for KPI templates and competency criteria (Evaluation Setup).
// KPI file: one row per indicator; rows with the same "Template name" form one template.
// Competency file: one row per criterion, in the order they appear on the form.
import { db, doc, getDocs, setDoc, addDoc, deleteDoc, collection, query, where, serverTimestamp } from '../firebase.js';
import { STAFF_TYPES } from '../state.js';
import { AGG, defaultAgg } from '../scoring.js';
import { $, esc, toast, openModal, errMsg } from '../ui.js';
import { loadXLSX } from './staff-import.js';

const APPLIES = { all: 'All staff', ...STAFF_TYPES };
export const DIR = { up: 'Higher is better', down: 'Lower is better' };
export const norm = v => String(v ?? '').trim();
export const low = v => norm(v).toLowerCase();
export const fromLabel = (map, v, aliases = {}) => {
  const x = low(v); if (!x) return '';
  if (aliases[x]) return aliases[x];
  return Object.entries(map).find(([k, l]) => k.toLowerCase() === x || l.toLowerCase() === x)?.[0] ?? null;
};
export const yes = v => { const x = low(v); return x === '' ? null : ['yes', 'y', 'true', '1', 'x', '✓', 'បាទ', 'ចាស', 'មាន'].includes(x) ? true : ['no', 'n', 'false', '0', '-', 'ទេ', 'គ្មាន'].includes(x) ? false : undefined; };
export function sheet(XLSX, aoa, widths) { const s = XLSX.utils.aoa_to_sheet(aoa); s['!cols'] = widths.map(w => ({ wch: w })); return s; }
function readRows(XLSX, wb, want) {
  const name = wb.SheetNames.find(n => n.toLowerCase() === want.toLowerCase()) || wb.SheetNames[0];
  const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' });
  const hi = aoa.findIndex(r => r.some(c => /criterion|indicator|template name/i.test(String(c))));
  if (hi < 0) throw new Error('The header row was not found. Please use the Excel template from this page.');
  const head = aoa[hi].map(h => low(h).replace(/\s*\*$/, ''));
  return aoa.slice(hi + 1).map((r, i) => ({ line: hi + i + 2, get: col => { const x = head.indexOf(col), j = x >= 0 ? x : head.findIndex(h => h.startsWith(col)); return j < 0 ? '' : r[j]; }, empty: r.every(c => norm(c) === '') }))
    .filter(r => !r.empty);
}
export const readFile = async file => { const XLSX = await loadXLSX(); return { XLSX, wb: XLSX.read(await file.arrayBuffer(), { type: 'array' }) }; };

// ================================================================ KPI templates
const KPI_HEAD = ['Template name *', 'Template name (Khmer)', 'Applies to *', 'Indicator *', 'Indicator (Khmer)', 'Weight % *', 'Yearly target *', 'Unit',
  'Direction', 'Report monthly', 'Monthly target', 'Yearly total from months'];
const KPI_W = [24, 22, 14, 40, 34, 10, 13, 12, 17, 15, 14, 22];
const kpiRow = (t, k) => [t.name, t.nameKm || '', APPLIES[t.staffType] || t.staffType, k.title, k.titleKm || '', Number(k.weight), k.target, k.unit || '',
  DIR[k.higherIsBetter === false ? 'down' : 'up'], k.monthly === false ? 'No' : 'Yes', k.monthlyTarget || '', AGG[defaultAgg(k)]];
function kpiInstructions() {
  return [['How to fill in the KPI templates sheet'], [],
    ['Column', 'Required', 'What to write'],
    ['Template name', 'Yes', 'One template = all rows with the same name (e.g. "Teacher KPI"). Leave it empty to continue the template of the row above.'],
    ['Template name (Khmer)', 'No', 'Khmer name shown to staff who use Khmer.'],
    ['Applies to', 'Yes', `${Object.values(APPLIES).join(' | ')} – staff of this type get this template.`],
    ['Indicator', 'Yes', 'The KPI, e.g. "Student pass rate".'],
    ['Indicator (Khmer)', 'No', 'Khmer name of the indicator.'],
    ['Weight %', 'Yes', 'The weights of one template must add up to 100.'],
    ['Yearly target', 'Yes', 'e.g. 90'],
    ['Unit', 'No', 'e.g. %, hours, cases, score /5'],
    ['Direction', 'No', `${Object.values(DIR).join(' | ')} (default: Higher is better)`],
    ['Report monthly', 'No', 'Yes | No (default: Yes). No = only measured once a year.'],
    ['Monthly target', 'No', 'Optional target for one month.'],
    ['Yearly total from months', 'No', `${Object.values(AGG).join(' | ')} (default: total for hours / cases / counts, otherwise average)`],
    [], ['Import: templates with the same name are replaced; other templates are kept (or choose "replace all" in the import window).'],
    ['Evaluation forms already generated keep their own copy of the KPIs.']];
}
export async function kpiTemplateFile() {
  const XLSX = await loadXLSX(), wb = XLSX.utils.book_new();
  const ex = [{ name: 'Teacher KPI', nameKm: 'KPI គ្រូបង្រៀន', staffType: 'teacher', indicators: [
    { title: 'Student pass rate', titleKm: 'អត្រាជាប់របស់សិស្ស', weight: 40, target: 90, unit: '%' },
    { title: 'Lesson plans submitted on time', titleKm: 'ផែនការបង្រៀនដាក់ទាន់ពេល', weight: 30, target: 100, unit: '%' },
    { title: 'Professional development', titleKm: 'ការអភិវឌ្ឍវិជ្ជាជីវៈ', weight: 20, target: 20, unit: 'hours', monthlyTarget: 2 },
    { title: 'Parent complaints', titleKm: 'ពាក្យបណ្តឹងពីមាតាបិតា', weight: 10, target: 2, unit: 'cases', higherIsBetter: false }] }];
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, [KPI_HEAD, ...ex.flatMap(t => t.indicators.map(k => kpiRow(t, k)))], KPI_W), 'KPI templates');
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, kpiInstructions(), [26, 10, 100]), 'Instructions');
  XLSX.writeFile(wb, 'KPI templates - Excel template.xlsx');
}
export async function exportKpi(templates, year) {
  const XLSX = await loadXLSX(), wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, [KPI_HEAD, ...templates.flatMap(t => (t.indicators || []).map(k => kpiRow(t, k)))], KPI_W), 'KPI templates');
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, kpiInstructions(), [26, 10, 100]), 'Instructions');
  XLSX.writeFile(wb, `KPI templates ${year}.xlsx`);
}
export function parseKpi(XLSX, wb, existing) {
  const rows = readRows(XLSX, wb, 'KPI templates'), groups = new Map(); let cur = '';
  for (const r of rows) {
    cur = norm(r.get('template name')) || cur;
    const key = cur.toLowerCase();
    if (!groups.has(key)) groups.set(key, { name: cur, nameKm: '', staffType: '', indicators: [], errors: [] });
    const g = groups.get(key), e = m => g.errors.push(`Row ${r.line}: ${m}`);
    if (!cur) { e('template name is empty'); continue; }
    if (norm(r.get('template name (khmer)'))) g.nameKm = norm(r.get('template name (khmer)'));
    const st = fromLabel(APPLIES, r.get('applies to'), { teachers: 'teacher', support: 'support', 'all': 'all' });
    if (st === null) e(`"Applies to" must be one of: ${Object.values(APPLIES).join(', ')}`); else if (st) g.staffType ||= st;
    const title = norm(r.get('indicator')); if (!title) { e('indicator is empty'); continue; }
    const weight = Number(norm(r.get('weight')).replace('%', ''));
    if (!(weight >= 0) || norm(r.get('weight')) === '') e(`weight of "${title}" is not a number`);
    const target = norm(r.get('yearly target')); if (!target) e(`yearly target of "${title}" is empty`);
    const dir = fromLabel(DIR, r.get('direction'), { higher: 'up', lower: 'down', 'higher is better': 'up', 'lower is better': 'down' });
    if (dir === null) e(`direction of "${title}" must be "Higher is better" or "Lower is better"`);
    const monthly = yes(r.get('report monthly')); if (monthly === undefined) e(`"Report monthly" of "${title}" must be Yes or No`);
    const agg = fromLabel(AGG, r.get('yearly total from months'), { average: 'avg', total: 'sum', sum: 'sum', latest: 'last', last: 'last' });
    if (agg === null) e(`"Yearly total from months" of "${title}" must be one of: ${Object.values(AGG).join(', ')}`);
    const k = { title, weight, target, unit: norm(r.get('unit')), higherIsBetter: dir !== 'down', monthly: monthly !== false };
    if (norm(r.get('indicator (khmer)'))) k.titleKm = norm(r.get('indicator (khmer)'));
    if (norm(r.get('monthly target'))) k.monthlyTarget = norm(r.get('monthly target'));
    k.agg = agg || defaultAgg(k);
    g.indicators.push(k);
  }
  const list = [...groups.values()].filter(g => g.name);
  for (const g of list) {
    if (!g.staffType) g.errors.push('"Applies to" is empty');
    const sum = g.indicators.reduce((s, k) => s + (Number(k.weight) || 0), 0);
    if (g.indicators.length && Math.round(sum * 100) / 100 !== 100) g.errors.push(`weights add up to ${sum}%, not 100%`);
    if (!g.indicators.length) g.errors.push('no indicators');
    g.existing = existing.find(t => t.name.trim().toLowerCase() === g.name.toLowerCase());
    // keep indicator ids of a replaced template when the indicator name is the same
    const used = new Set(); let n = 1;
    g.indicators.forEach(k => {
      let id = g.existing?.indicators?.find(x => x.title.toLowerCase() === k.title.toLowerCase())?.id;
      if (!id || used.has(id)) { while (used.has('k' + n) || g.existing?.indicators?.some(x => x.id === 'k' + n && x.title.toLowerCase() !== k.title.toLowerCase())) n++; id = 'k' + n; }
      used.add(id); k.id = id;
    });
    g.total = sum;
  }
  return list;
}
export function importKpiDialog(templates, year, done) {
  let parsed = [];
  const m = openModal('Import KPI templates', `
    <p class="muted small">Use the Excel template from this page (⬇ Excel template or ⬇ Export). One row per indicator; rows with the same template name form one template.</p>
    <label>Excel file<input type="file" name="file" accept=".xlsx,.xls" required></label>
    <div class="stack" id="kpi-mode">
      <label class="check"><input type="radio" name="mode" value="merge" checked> Replace templates with the same name, keep the other templates</label>
      <label class="check"><input type="radio" name="mode" value="all"> Replace <b>all</b> KPI templates of ${esc(year)} with the file</label>
    </div>
    <div id="kpi-preview"></div>`, {
    wide: true, submitLabel: 'Import',
    onSubmit: async f => {
      const ok = parsed.filter(g => !g.errors.length);
      if (!ok.length) { toast('Nothing to import – please fix the errors in the file.', 'err'); return false; }
      try {
        if (f.get('mode') === 'all') for (const t of templates) if (!ok.some(g => g.existing?.id === t.id)) await deleteDoc(doc(db, 'kpiTemplates', t.id));
        for (const g of ok) {
          const data = { name: g.name, nameKm: g.nameKm, staffType: g.staffType, indicators: g.indicators, year, updatedAt: serverTimestamp() };
          if (g.existing) await setDoc(doc(db, 'kpiTemplates', g.existing.id), data); else await addDoc(collection(db, 'kpiTemplates'), data);
        }
      } catch (e) { toast(errMsg(e), 'err'); return false; }
      toast(`${ok.length} KPI template(s) imported.`); done();
    }
  });
  const sub = $('[type=submit]', m.form); sub.disabled = true;
  m.form.file.onchange = async () => {
    const box = $('#kpi-preview', m.form);
    try {
      const { XLSX, wb } = await readFile(m.form.file.files[0]);
      parsed = parseKpi(XLSX, wb, templates);
    } catch (e) { parsed = []; box.innerHTML = `<p class="note err-note">${esc(e.message)}</p>`; sub.disabled = true; return; }
    const ok = parsed.filter(g => !g.errors.length).length;
    box.innerHTML = parsed.length ? `<div class="table-wrap"><table class="table preview-table"><thead><tr><th>Template</th><th>Applies to</th><th class="num">Indicators</th><th class="num">Total weight</th><th>Action</th></tr></thead><tbody>
      ${parsed.map(g => `<tr class="${g.errors.length ? 'row-err' : ''}"><td data-no-i18n><b>${esc(g.name)}</b>${g.nameKm ? `<div class="muted small">${esc(g.nameKm)}</div>` : ''}</td>
        <td>${esc(APPLIES[g.staffType] || '-')}</td><td class="num">${g.indicators.length}</td><td class="num">${g.total}%</td>
        <td>${g.errors.length ? `<span class="badge b-red">Error</span><div class="small err-text" data-no-i18n>${g.errors.map(esc).join('<br>')}</div>` : g.existing ? '<span class="badge b-amber">Replace</span>' : '<span class="badge b-green">New</span>'}</td></tr>`).join('')}
      </tbody></table></div><p class="small"><b>${ok}</b> <span>template(s) ready to import.</span>${parsed.length - ok ? ` <span class="err-text">${parsed.length - ok} <span>with errors will be skipped.</span></span>` : ''}</p>`
      : '<p class="note err-note">No rows found in the file.</p>';
    sub.disabled = !ok;
  };
}

// ================================================================ competency criteria
const COMP_HEAD = ['Section', 'Criterion *', 'Criterion (Khmer)', 'Description', 'Description (Khmer)', 'Applies to'];
const COMP_W = [24, 44, 40, 50, 46, 16];
const compRow = c => [c.section || '', c.title, c.titleKm || '', c.description || '', c.descriptionKm || '', APPLIES[c.appliesTo || 'all'] || c.appliesTo];
function compInstructions() {
  return [['How to fill in the competency criteria sheet'], [], ['Column', 'Required', 'What to write'],
    ['Section', 'No', 'Group heading on the form, e.g. "Professionalism" (default: General).'],
    ['Criterion', 'Yes', 'What is rated 1–5, e.g. "Punctuality and attendance".'],
    ['Criterion (Khmer)', 'No', 'Khmer text shown to staff who use Khmer.'],
    ['Description', 'No', 'Short explanation shown under the criterion.'],
    ['Description (Khmer)', 'No', 'Khmer explanation.'],
    ['Applies to', 'No', `${Object.values(APPLIES).join(' | ')} (default: All staff)`],
    [], ['Rows are used in the order of the file. Import can replace the whole list or only add new criteria.'],
    ['Evaluation forms already generated keep their own copy of the criteria.']];
}
export async function compTemplateFile() {
  const XLSX = await loadXLSX(), wb = XLSX.utils.book_new();
  const ex = [{ section: 'Professionalism', title: 'Punctuality and attendance', titleKm: 'ការមកទាន់ពេល និងវត្តមាន', description: 'Arrives on time; rarely absent.', appliesTo: 'all' },
    { section: 'Teaching & Learning', title: 'Lesson planning and preparation', titleKm: 'ការរៀបចំផែនការបង្រៀន', description: '', appliesTo: 'teacher' },
    { section: 'Leadership', title: 'Leads and develops the team', titleKm: 'ដឹកនាំ និងអភិវឌ្ឍក្រុម', description: '', appliesTo: 'management' }];
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, [COMP_HEAD, ...ex.map(compRow)], COMP_W), 'Competency criteria');
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, compInstructions(), [22, 10, 100]), 'Instructions');
  XLSX.writeFile(wb, 'Competency criteria - Excel template.xlsx');
}
export async function exportComp(cycle, year) {
  const XLSX = await loadXLSX(), wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, [COMP_HEAD, ...(cycle.competencies || []).map(compRow)], COMP_W), 'Competency criteria');
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, compInstructions(), [22, 10, 100]), 'Instructions');
  XLSX.writeFile(wb, `Competency criteria ${year}.xlsx`);
}
export function parseComp(XLSX, wb, existing) {
  const rows = readRows(XLSX, wb, 'Competency criteria'), out = [], errors = [], seen = new Set();
  for (const r of rows) {
    const title = norm(r.get('criterion')); if (!title) { errors.push(`Row ${r.line}: criterion is empty`); continue; }
    const at = fromLabel(APPLIES, r.get('applies to'), { teachers: 'teacher', support: 'support' });
    if (at === null) { errors.push(`Row ${r.line}: "Applies to" must be one of: ${Object.values(APPLIES).join(', ')}`); continue; }
    const key = title.toLowerCase() + '|' + (at || 'all');
    if (seen.has(key)) { errors.push(`Row ${r.line}: "${title}" appears twice`); continue; }
    seen.add(key);
    const c = { section: norm(r.get('section')) || 'General', title, appliesTo: at || 'all' };
    for (const [k, col] of [['titleKm', 'criterion (khmer)'], ['description', 'description'], ['descriptionKm', 'description (khmer)']]) if (norm(r.get(col))) c[k] = norm(r.get(col));
    const old = existing.find(x => x.title.toLowerCase() === title.toLowerCase() && (x.appliesTo || 'all') === c.appliesTo);
    c.id = old?.id || 'c' + Date.now().toString(36) + out.length; c.isNew = !old;
    out.push(c);
  }
  return { list: out, errors };
}
export function importCompDialog(cycle, year, done) {
  let parsed = { list: [], errors: [] };
  const existing = cycle.competencies || [];
  const m = openModal('Import competency criteria', `
    <p class="muted small">Use the Excel template from this page (⬇ Excel template or ⬇ Export). One row per criterion, in the order of the form.</p>
    <label>Excel file<input type="file" name="file" accept=".xlsx,.xls" required></label>
    <div class="stack">
      <label class="check"><input type="radio" name="mode" value="replace" checked> Replace the whole list with the file</label>
      <label class="check"><input type="radio" name="mode" value="add"> Only add criteria that are not in the list yet</label>
    </div>
    <div id="comp-preview"></div>`, {
    wide: true, submitLabel: 'Import',
    onSubmit: async f => {
      const add = f.get('mode') === 'add';
      const strip = ({ isNew, ...c }) => c;
      const list = add ? [...existing, ...parsed.list.filter(c => c.isNew).map(strip)] : parsed.list.map(strip);
      if (!list.length) { toast('Nothing to import.', 'err'); return false; }
      try { await setDoc(doc(db, 'cycles', year), { ...cycle, competencies: list, updatedAt: serverTimestamp() }); }
      catch (e) { toast(errMsg(e), 'err'); return false; }
      toast(add ? `${parsed.list.filter(c => c.isNew).length} criteria added.` : `${list.length} criteria imported.`); done();
    }
  });
  const sub = $('[type=submit]', m.form); sub.disabled = true;
  const show = () => {
    const box = $('#comp-preview', m.form), add = m.form.mode.value === 'add', L = parsed.list;
    const nNew = L.filter(c => c.isNew).length, removed = add ? 0 : existing.filter(x => !L.some(c => c.id === x.id)).length;
    box.innerHTML = (parsed.errors.length ? `<div class="note err-note small" data-no-i18n>${parsed.errors.map(esc).join('<br>')}</div>` : '') + (L.length ? `
      <p class="small">${add ? `<b>${nNew}</b> <span>new criteria will be added.</span>` : `<b>${L.length}</b> <span>criteria</span> · <b>${nNew}</b> <span>new</span> · <b>${removed}</b> <span>removed from the current list</span>`}</p>
      <div class="table-wrap"><table class="table preview-table"><thead><tr><th>Section</th><th>Criterion</th><th>Applies to</th><th></th></tr></thead><tbody>
      ${L.filter(c => !add || c.isNew).map(c => `<tr><td data-no-i18n>${esc(c.section)}</td><td data-no-i18n>${esc(c.title)}${c.titleKm ? `<div class="muted small">${esc(c.titleKm)}</div>` : ''}</td>
        <td>${esc(APPLIES[c.appliesTo])}</td><td>${c.isNew ? '<span class="badge b-green">New</span>' : '<span class="badge b-gray">Existing</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="note err-note">No criteria found in the file.</p>');
    sub.disabled = !L.length || (add && !nNew);
  };
  m.form.file.onchange = async () => {
    try { const { XLSX, wb } = await readFile(m.form.file.files[0]); parsed = parseComp(XLSX, wb, existing); }
    catch (e) { parsed = { list: [], errors: [e.message] }; }
    show();
  };
  m.form.querySelectorAll('[name=mode]').forEach(r => r.onchange = () => parsed.list.length && show());
}
