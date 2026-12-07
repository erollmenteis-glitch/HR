// Excel template / export / import for job descriptions (Settings → Job descriptions).
// Sheet "Job descriptions": one row per position. Sheet "KPIs": one row per KPI, linked by the position name.
import { db, doc, setDoc, addDoc, collection, serverTimestamp } from '../firebase.js';
import { AGG, defaultAgg } from '../scoring.js';
import { $, esc, toast, openModal, errMsg } from '../ui.js';
import { loadXLSX } from './staff-import.js';
import { DIR, norm, low, fromLabel, yes, sheet, readFile } from './setup-excel.js';
import { levelOf } from './orgchart.js';

const key = s => norm(s).toLowerCase();
const JD_HEAD = ['Position *', 'Position (Khmer)', 'Department', 'Reports to', 'Level', 'Purpose', 'Purpose (Khmer)',
  'Main responsibilities', 'Main responsibilities (Khmer)', 'Qualifications and skills', 'Qualifications and skills (Khmer)'];
const JD_W = [26, 24, 22, 22, 8, 40, 40, 50, 50, 44, 44];
const KPI_HEAD = ['Position *', 'Indicator *', 'Indicator (Khmer)', 'Weight % *', 'Yearly target *', 'Unit', 'Direction', 'Report monthly', 'Monthly target', 'Yearly total from months'];
const KPI_W = [26, 40, 34, 10, 13, 12, 17, 15, 14, 22];
const TEXT = [['purpose', 'purpose'], ['purposeKm', 'purpose (khmer)'], ['responsibilities', 'main responsibilities'], ['responsibilitiesKm', 'main responsibilities (khmer)'],
  ['qualifications', 'qualifications and skills'], ['qualificationsKm', 'qualifications and skills (khmer)']];
// one item per line inside the cell (Alt+Enter in Excel)
const cellLines = v => norm(v).replace(/\r/g, '').split('\n').map(x => x.trim()).filter(Boolean).join('\n');

const jdRow = (j, lv) => [j.title, j.titleKm || '', j.department || '', j.reportsTo || '', levelOf(lv, j.title), j.purpose || '', j.purposeKm || '',
  j.responsibilities || '', j.responsibilitiesKm || '', j.qualifications || '', j.qualificationsKm || ''];
const kpiRow = (j, k) => [j.title, k.title, k.titleKm || '', Number(k.weight), k.target ?? '', k.unit || '', DIR[k.higherIsBetter === false ? 'down' : 'up'],
  k.monthly === false ? 'No' : 'Yes', k.monthlyTarget || '', AGG[defaultAgg(k)]];

function instructions(lv, kpiOnly) {
  const kpiPart = [['Sheet "KPIs" – one row per KPI of a position' + (kpiOnly ? '' : ' (optional)')], ['Column', 'Required', 'What to write'],
    ['Position', 'Yes', kpiOnly ? 'Exactly the position of a job description, e.g. "Teacher" (see the Lists sheet).' : 'The position the KPI belongs to (same name as in the Job descriptions sheet).'],
    ['Indicator', 'Yes', 'The KPI, e.g. "Lesson plans submitted on time".'],
    ['Indicator (Khmer)', 'No', 'Khmer name of the indicator.'],
    ['Weight %', 'Yes', 'The weights of one position must add up to 100.'],
    ['Yearly target', 'Yes', 'e.g. 90'],
    ['Unit', 'No', 'e.g. %, hours, cases'],
    ['Direction', 'No', `${Object.values(DIR).join(' | ')} (default: Higher is better)`],
    ['Report monthly', 'No', 'Yes | No (default: Yes)'],
    ['Monthly target', 'No', 'Optional target for one month.'],
    ['Yearly total from months', 'No', `${Object.values(AGG).join(' | ')}`]];
  if (kpiOnly) return [['How to fill in the KPIs of job descriptions'], [], ...kpiPart, [],
    ['Import: the KPI list of each position in the file is replaced; positions not in the file keep their KPIs.'],
    ['Evaluation forms already generated keep their own copy.']];
  return [['How to fill in the job description file'], [],
    ['Sheet "Job descriptions" – one row per position'], ['Column', 'Required', 'What to write'],
    ['Position', 'Yes', 'Exactly as in the staff profiles, e.g. "Teacher". A position that already has a job description is updated.'],
    ['Position (Khmer)', 'No', 'Khmer name of the position.'],
    ['Department', 'No', 'A department from the Departments list (see the Lists sheet).'],
    ['Reports to', 'No', 'e.g. School Director'],
    ['Level', 'No', `Position level number: ${[...lv.levels].sort((a, b) => a.n - b.n).map(l => `${l.n} = ${l.name}`).join(', ')}.`],
    ['Purpose', 'No', 'Purpose of the job (English / Khmer).'],
    ['Main responsibilities', 'No', 'One responsibility per line inside the cell (press Alt+Enter for a new line).'],
    ['Qualifications and skills', 'No', 'One per line inside the cell (Alt+Enter).'],
    [], ...kpiPart,
    [], ['Import: positions in the file are added or updated; other job descriptions are kept.'],
    ['A position with no rows in the KPIs sheet keeps its current KPIs. Evaluation forms already generated keep their own copy.']];
}
function lists(depts, lv, positions = null) {
  if (positions) return [['Positions (job descriptions)'], ...positions.map(p => [p])];
  const L = [...lv.levels].sort((a, b) => a.n - b.n), n = Math.max(depts.length, L.length);
  return [['Departments', '', 'Level', 'Level name'], ...Array.from({ length: n }, (_, i) => [depts[i] || '', '', L[i]?.n ?? '', L[i]?.name || ''])];
}
// kpiOnly: just the KPIs sheet (Evaluation Setup); allTitles: positions listed on the Lists sheet
function book(XLSX, jds, lv, depts, { kpiOnly = false, allTitles = null } = {}) {
  const wb = XLSX.utils.book_new();
  if (!kpiOnly) XLSX.utils.book_append_sheet(wb, sheet(XLSX, [JD_HEAD, ...jds.map(j => jdRow(j, lv))], JD_W), 'Job descriptions');
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, [KPI_HEAD, ...jds.flatMap(j => (j.kpis || []).map(k => kpiRow(j, k)))], KPI_W), 'KPIs');
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, instructions(lv, kpiOnly), [26, 10, 100]), 'Instructions');
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, lists(depts, lv, kpiOnly ? (allTitles || jds.map(j => j.title)) : null), kpiOnly ? [36] : [30, 4, 8, 34]), 'Lists');
  return wb;
}

export async function jdTemplateFile(lv, depts, opts = {}) {
  const XLSX = await loadXLSX();
  const ex = [{ title: 'Teacher', titleKm: 'គ្រូបង្រៀន', department: depts[0] || '', reportsTo: 'Head of Department',
    purpose: 'Plan and deliver lessons so that every student learns.', purposeKm: 'រៀបចំ និងបង្រៀនមេរៀន ដើម្បីឱ្យសិស្សគ្រប់រូបរៀនបាន។',
    responsibilities: 'Plan and deliver lessons\nAssess student progress\nCommunicate with parents', responsibilitiesKm: 'រៀបចំ និងបង្រៀនមេរៀន\nវាយតម្លៃការរីកចម្រើនរបស់សិស្ស\nទំនាក់ទំនងជាមួយមាតាបិតា',
    qualifications: 'Bachelor degree in education\nGood English', qualificationsKm: 'បរិញ្ញាបត្រអប់រំ\nភាសាអង់គ្លេសល្អ',
    kpis: [{ title: 'Student pass rate', titleKm: 'អត្រាជាប់របស់សិស្ស', weight: 50, target: 90, unit: '%' },
      { title: 'Lesson plans submitted on time', titleKm: 'ផែនការបង្រៀនដាក់ទាន់ពេល', weight: 30, target: 100, unit: '%' },
      { title: 'Parent complaints', titleKm: 'ពាក្យបណ្តឹងពីមាតាបិតា', weight: 20, target: 2, unit: 'cases', higherIsBetter: false }] }];
  XLSX.writeFile(book(XLSX, ex, lv, depts, opts), opts.kpiOnly ? 'KPIs of job descriptions - Excel template.xlsx' : 'Job descriptions - Excel template.xlsx');
}
export async function exportJDs(jds, lv, depts, opts = {}) {
  const XLSX = await loadXLSX();
  const list = [...jds].sort((a, b) => levelOf(lv, a.title) - levelOf(lv, b.title) || a.title.localeCompare(b.title));
  XLSX.writeFile(book(XLSX, list, lv, depts, { ...opts, allTitles: list.map(j => j.title) }),
    `${opts.kpiOnly ? 'KPIs of job descriptions' : 'Job descriptions'} ${new Date().toISOString().slice(0, 10)}.xlsx`);
}

function rowsOf(XLSX, wb, want, must) {
  const name = wb.SheetNames.find(n => n.toLowerCase() === want.toLowerCase());
  if (!name) return null;
  const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' });
  const hi = aoa.findIndex(r => r.some(c => must.test(String(c))));
  if (hi < 0) return [];
  const head = aoa[hi].map(h => low(h).replace(/\s*\*$/, ''));
  return aoa.slice(hi + 1).filter(r => !r.every(c => norm(c) === ''))
    .map((r, i) => ({ line: hi + i + 2, get: col => { const j = head.indexOf(col); return j < 0 ? '' : r[j]; } }));
}

// Returns [{ title, data, kpis|null, level|null, existing, errors[], warnings[] }]
export function parseJDs(XLSX, wb, jds, lv, depts, kpiOnly = false) {
  const jdRows = kpiOnly ? [] : rowsOf(XLSX, wb, 'Job descriptions', /^position\s*\*?$/i);
  const kpiRows = rowsOf(XLSX, wb, 'KPIs', /^indicator\s*\*?$/i);
  if (kpiOnly && kpiRows === null) throw new Error('The sheet "KPIs" was not found. Please use the Excel template from this page.');
  if (jdRows === null && kpiRows === null) throw new Error('The sheet "Job descriptions" was not found. Please use the Excel template from this page.');
  const out = new Map(), levels = lv.levels.map(l => l.n);
  const item = title => {
    const k = key(title);
    const ex = jds.find(j => key(j.title) === k);
    if (!out.has(k)) out.set(k, { title: ex && kpiOnly ? ex.title : title, data: null, kpis: null, level: null, existing: jds.find(j => key(j.title) === k), errors: [], warnings: [] });
    return out.get(k);
  };
  for (const r of jdRows || []) {
    const title = norm(r.get('position'));
    if (!title) { item('').errors.push(`Row ${r.line}: position is empty`); continue; }
    const it = item(title);
    if (it.data) { it.errors.push(`Row ${r.line}: "${title}" appears twice in the Job descriptions sheet`); continue; }
    const d = { title, titleKm: norm(r.get('position (khmer)')), department: norm(r.get('department')), reportsTo: norm(r.get('reports to')) };
    for (const [f, col] of TEXT) d[f] = cellLines(r.get(col));
    const dm = depts.find(x => key(x) === key(d.department));
    if (d.department && !dm) it.warnings.push(`Department "${d.department}" is not in the Departments list`); else if (dm) d.department = dm;
    const lvRaw = norm(r.get('level'));
    if (lvRaw) {
      const n = Number(lvRaw) || lv.levels.find(l => key(l.name) === key(lvRaw) || key(`${l.n}. ${l.name}`) === key(lvRaw))?.n;
      if (!levels.includes(n)) it.errors.push(`Row ${r.line}: level "${lvRaw}" must be one of ${levels.join(', ')}`); else it.level = n;
    }
    it.data = d;
  }
  for (const r of kpiRows || []) {
    const title = norm(r.get('position')), ind = norm(r.get('indicator'));
    if (!title) { if (ind) item('').errors.push(`KPIs row ${r.line}: position is empty`); continue; }
    const it = item(title), e = m => it.errors.push(`KPIs row ${r.line}: ${m}`);
    if (!ind) { e('indicator is empty'); continue; }
    const weight = Number(norm(r.get('weight %')).replace('%', ''));
    if (!(weight >= 0) || norm(r.get('weight %')) === '') e(`weight of "${ind}" is not a number`);
    const target = norm(r.get('yearly target')); if (!target) e(`yearly target of "${ind}" is empty`);
    const dir = fromLabel(DIR, r.get('direction'), { higher: 'up', lower: 'down' });
    if (dir === null) e(`direction of "${ind}" must be "Higher is better" or "Lower is better"`);
    const monthly = yes(r.get('report monthly')); if (monthly === undefined) e(`"Report monthly" of "${ind}" must be Yes or No`);
    const agg = fromLabel(AGG, r.get('yearly total from months'), { average: 'avg', total: 'sum', sum: 'sum', latest: 'last', last: 'last' });
    if (agg === null) e(`"Yearly total from months" of "${ind}" must be one of: ${Object.values(AGG).join(', ')}`);
    const k = { title: ind, weight, target, unit: norm(r.get('unit')), higherIsBetter: dir !== 'down', monthly: monthly !== false };
    if (norm(r.get('indicator (khmer)'))) k.titleKm = norm(r.get('indicator (khmer)'));
    if (norm(r.get('monthly target'))) k.monthlyTarget = norm(r.get('monthly target'));
    k.agg = agg || defaultAgg(k);
    (it.kpis ||= []).push(k);
  }
  const list = [...out.values()];
  for (const it of list) {
    if (!it.title) continue;
    if (!it.data && !it.existing) it.errors.push(kpiOnly ? `"${it.title}" has no job description – create it first on the Job descriptions page` : `KPIs for "${it.title}", but this position has no job description (add it to the Job descriptions sheet)`);
    if (it.kpis) {
      const sum = it.kpis.reduce((s, k) => s + (Number(k.weight) || 0), 0);
      if (Math.round(sum * 100) / 100 !== 100) it.errors.push(`KPI weights add up to ${sum}%, not 100%`);
      // keep KPI ids when the indicator name is unchanged (monthly reports are linked by id)
      const old = it.existing?.kpis || [], used = new Set(); let n = 1;
      it.kpis.forEach(k => {
        let id = old.find(x => key(x.title) === key(k.title))?.id;
        if (!id || used.has(id)) { while (used.has('k' + n) || old.some(x => x.id === 'k' + n && key(x.title) !== key(k.title))) n++; id = 'k' + n; }
        used.add(id); k.id = id;
      });
    }
  }
  return list;
}

export function importJDsDialog(jds, lv, depts, done, { kpiOnly = false } = {}) {
  let parsed = [];
  const m = openModal(kpiOnly ? 'Import KPIs of job descriptions' : 'Import job descriptions', `
    <p class="muted small">${kpiOnly ? 'Use the Excel template from this page (⬇ Excel template or ⬇ Export). Sheet "KPIs": one row per KPI, with the position name. The KPI list of each position in the file is replaced.'
      : 'Use the Excel template from this page (⬇ Excel template or ⬇ Export). Sheet "Job descriptions": one row per position. Sheet "KPIs": the KPIs of each position (optional).'}</p>
    <label>Excel file<input type="file" name="file" accept=".xlsx,.xls" required></label>
    <div class="stack" ${kpiOnly ? 'hidden' : ''}>
      <label class="check"><input type="radio" name="mode" value="merge" checked> Add new positions and update the positions that already have a job description</label>
      <label class="check"><input type="radio" name="mode" value="add"> Only add new positions – do not change existing job descriptions</label>
    </div>
    <div id="jd-imp-preview"></div>`, {
    wide: true, submitLabel: 'Import',
    onSubmit: async f => {
      const add = f.get('mode') === 'add', ok = parsed.filter(it => it.title && !it.errors.length && (!add || !it.existing));
      if (!ok.length) { toast('Nothing to import – please fix the errors in the file.', 'err'); return false; }
      const positions = { ...lv.positions }, auto = { ...(lv.auto || {}) };
      let n = 0;
      try {
        for (const it of ok) {
          const base = it.existing ? (({ id, ...x }) => x)(it.existing) : {};
          const data = { ...base, ...(it.data || {}), ...(it.kpis ? { kpis: it.kpis } : {}), updatedAt: serverTimestamp() };
          if (it.existing) await setDoc(doc(db, 'jobDescriptions', it.existing.id), data);
          else await addDoc(collection(db, 'jobDescriptions'), { kpis: [], ...data });
          if (it.level != null) { positions[key(it.title)] = it.level; delete auto[key(it.title)]; }
          n++;
        }
        if (ok.some(it => it.level != null)) await setDoc(doc(db, 'settings', 'positionLevels'), { levels: lv.levels, positions, auto, updatedAt: serverTimestamp() });
      } catch (e) { toast((n ? `${n} job description(s) imported. ` : '') + errMsg(e), 'err'); done(); return; }
      toast(kpiOnly ? `KPIs of ${n} job description(s) imported.` : `${n} job description(s) imported.`); done();
    }
  });
  const sub = $('[type=submit]', m.form); sub.disabled = true;
  const show = () => {
    const box = $('#jd-imp-preview', m.form), add = m.form.mode.value === 'add';
    const general = parsed.filter(it => !it.title).flatMap(it => it.errors), L = parsed.filter(it => it.title);
    const action = it => it.errors.length ? '<span class="badge b-red">Error</span>' : it.existing ? (add ? '<span class="badge b-gray">Skip</span>' : '<span class="badge b-amber">Update</span>') : '<span class="badge b-green">New</span>';
    const ok = L.filter(it => !it.errors.length && (!add || !it.existing)).length;
    box.innerHTML = (general.length ? `<div class="note err-note small" data-no-i18n>${general.map(esc).join('<br>')}</div>` : '') + (L.length ? `
      <div class="table-wrap preview-table"><table class="table"><thead><tr><th>Position</th><th>Department</th><th class="num">Level</th><th class="num">Responsibilities</th><th class="num">KPIs</th><th>Action</th></tr></thead><tbody>
      ${L.map(it => `<tr class="${it.errors.length ? 'row-err' : ''}"><td data-no-i18n><b>${esc(it.title)}</b>${it.data?.titleKm ? `<div class="muted small">${esc(it.data.titleKm)}</div>` : ''}</td>
        <td data-no-i18n>${esc(it.data?.department ?? it.existing?.department ?? '')}</td>
        <td class="num">${it.level ?? '–'}</td>
        <td class="num">${it.data ? it.data.responsibilities.split('\n').filter(Boolean).length : '–'}</td>
        <td class="num">${it.kpis ? it.kpis.length : `<span class="muted" title="Keeps the current KPIs">${it.existing?.kpis?.length || 0}</span>`}</td>
        <td>${action(it)}${it.errors.length ? `<div class="small err-text" data-no-i18n>${it.errors.map(esc).join('<br>')}</div>` : ''}${it.warnings.length ? `<div class="small muted" data-no-i18n>⚠️ ${it.warnings.map(esc).join('<br>⚠️ ')}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="small"><b>${ok}</b> <span>job description(s) ready to import.</span>${L.filter(it => it.errors.length).length ? ` <span class="err-text">${L.filter(it => it.errors.length).length} <span>with errors will be skipped.</span></span>` : ''}</p>`
      : general.length ? '' : '<p class="note err-note">No rows found in the file.</p>');
    sub.disabled = !ok;
  };
  m.form.file.onchange = async () => {
    try { const { XLSX, wb } = await readFile(m.form.file.files[0]); parsed = parseJDs(XLSX, wb, jds, lv, depts, kpiOnly); }
    catch (e) { parsed = [{ title: '', errors: [e.message], warnings: [] }]; }
    show();
  };
  m.form.querySelectorAll('[name=mode]').forEach(r => r.onchange = () => parsed.length && show());
}
