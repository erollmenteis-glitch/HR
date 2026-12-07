// Settings → Job descriptions (people who manage staff). One job description per position title.
import { db, doc, addDoc, setDoc, deleteDoc, collection, serverTimestamp } from '../firebase.js';
import { state, can } from '../state.js';
import { $, $$, esc, toast, confirmBox, errMsg, openModal } from '../ui.js';
import { tl } from '../i18n.js';
import { POSITIONS } from '../defaults.js';
import { loadJDs, loadSnapshot, jdHtml, printJD, printJDs, loadLevels, levelOf, guessLevel, fillSuggestedLevels } from './orgchart.js';
import { deptSelect } from './lookups.js';
import { loadDepartments } from './departments.js';
import { openIndicatorEditor, equalWeights, loadTemplates } from './setup.js';

const key = s => (s || '').trim().toLowerCase();
const lines = s => (s || '').split('\n').map(x => x.replace(/^[\s•\-*\d.)]+/, '').trim()).filter(Boolean);

// One KPI per responsibility line, weights split equally (Khmer titles from the Khmer lines, same order).
function kpisFromResponsibilities(d) {
  const en = lines(d.responsibilities), km = lines(d.responsibilitiesKm), n = Math.max(en.length, km.length);
  if (!n) { toast('Write the main responsibilities first.', 'err'); return null; }
  const list = Array.from({ length: Math.min(n, 10) }, (_, i) => ({ title: en[i] || km[i], ...(km[i] ? { titleKm: km[i] } : {}), target: '100', unit: '%', higherIsBetter: true, monthly: true, agg: 'avg' }));
  const w = equalWeights(list.length);
  if (n > 10) toast('Only the first 10 responsibilities were used.');
  return list.map((k, i) => ({ ...k, weight: w[i] }));
}

async function pickTemplateKpis() {
  const tpls = await loadTemplates(state.year || String(new Date().getFullYear()));
  if (!tpls.length) { toast('No KPI templates for this year.', 'err'); return null; }
  return new Promise(res => {
    let picked = null;
    const m = openModal('Copy a KPI template', `<label>KPI template<select name="t">${tpls.map(t => `<option value="${t.id}">${esc(tl({ title: t.name, titleKm: t.nameKm }))} (${t.indicators?.length || 0})</option>`).join('')}</select></label>`, {
      submitLabel: 'Copy',
      onSubmit: f => { picked = tpls.find(t => t.id === f.get('t'))?.indicators || null; }
    });
    const obs = new MutationObserver(() => { if (!m.el.isConnected) { obs.disconnect(); res(picked); } });
    obs.observe(document.body, { childList: true });
  });
}

export async function render(el, id, prefill) {
  if (!can('manageStaff')) { el.innerHTML = '<div class="card empty">Only HR can edit job descriptions.</div>'; return; }
  const [jds, s, lv] = await Promise.all([loadJDs(), loadSnapshot(), loadLevels()]);
  if (id === 'levels') {
    const people = s ? [...s.leaders, ...s.departments.flatMap(d => [d.head, ...d.members]).filter(Boolean)] : [];
    return levelsEditor(el, jds, s, await fillSuggestedLevels([...people.map(p => p.position), ...jds.map(j => j.title)].filter(Boolean), lv));
  }
  if (id) return editor(el, id === 'new' ? null : jds.find(j => j.id === id), jds, s, decodeURIComponent(prefill || ''), lv, (await loadDepartments()).map(d => d.name));
  const people = s ? [...s.leaders, ...s.departments.flatMap(d => [d.head, ...d.members]).filter(Boolean)] : [];
  const inUse = [...new Set(people.map(p => p.position).filter(Boolean))];
  const missing = inUse.filter(p => !jds.some(j => key(j.title) === key(p))).sort();
  const count = pos => people.filter(p => key(p.position) === key(pos)).length;
  // department of a position: the job description's own department, else where most holders work
  const deptOfPos = pos => { const j = jds.find(x => key(x.title) === key(pos)); if (j?.department) return j.department;
    const c = {}; people.filter(p => key(p.position) === key(pos)).forEach(p => { c[p.department || ''] = (c[p.department || ''] || 0) + 1; });
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || ''; };
  const depts = [...new Set([...jds.map(j => deptOfPos(j.title)), ...missing.map(deptOfPos)])].sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b));
  let fdep = ''; try { fdep = localStorage.getItem('hr.jddept') || ''; } catch { /* ignore */ }
  if (!depts.includes(fdep)) fdep = '';
  const shown = depts.filter(d => !fdep || d === fdep);
  el.innerHTML = `
    <div class="page-head"><h1>Job descriptions</h1><div class="btn-row"><a class="btn" href="#/orgchart">🏢 Organisation chart</a><a class="btn" href="#/jobs/levels">📶 Position levels</a><a class="btn btn-primary" href="#/jobs/new">+ New job description</a></div></div>
    <p class="muted">Write one job description per position. Staff see it on the organisation chart and on their profile, in English or Khmer.</p>
    <div class="card no-print"><div class="row jd-filter-row"><label>Department<select id="jd-dep"><option value="">All departments</option>${depts.map(d => `<option value="${esc(d)}" ${d === fdep ? 'selected' : ''}>${d ? esc(d) : '— No department —'}</option>`).join('')}</select></label>
      <div class="btn-row xl-row"><button class="btn btn-sm" id="jd-xl-tpl" title="Empty Excel file with an example and instructions">⬇ Excel template</button>
        <button class="btn btn-sm" id="jd-xl-exp">⬇ Export</button><button class="btn btn-sm" id="jd-xl-imp">⬆ Import</button></div></div></div>
    ${shown.map(d => { const list = jds.filter(j => deptOfPos(j.title) === d).sort((a, b) => levelOf(lv, a.title) - levelOf(lv, b.title) || a.title.localeCompare(b.title));
      const miss = missing.filter(p => deptOfPos(p) === d);
      return `<div class="card jd-dept"><div class="card-head"><h2>🏢 ${d ? `<span data-no-i18n>${esc(d)}</span>` : '<span>No department</span>'} <span class="muted small">(${list.length})</span></h2>
          ${list.length ? `<button class="btn btn-sm" data-print-dept="${esc(d)}">🖨 Print department</button>` : ''}</div>
        ${miss.length ? `<p class="small"><b>Positions without a job description</b>: ${miss.map(p => `<a class="chip" href="#/jobs/new/${encodeURIComponent(p)}" data-no-i18n>+ ${esc(p)} <span class="muted">(${count(p)})</span></a>`).join(' ')}</p>` : ''}
        ${list.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Position</th><th>Level</th><th>Reports to</th><th class="num">KPIs</th><th class="num">Staff</th><th></th></tr></thead><tbody>
          ${list.map(j => `<tr><td data-no-i18n><b>${esc(j.title)}</b>${j.titleKm ? `<div class="muted small">${esc(j.titleKm)}</div>` : ''}</td>
            <td class="nowrap"><span class="lvl-n">${levelOf(lv, j.title)}</span></td><td data-no-i18n>${esc(j.reportsTo || '-')}</td><td class="num">${j.kpis?.length || '<span class="muted">–</span>'}</td><td class="num">${count(j.title)}</td>
            <td class="nowrap"><a class="btn btn-sm" href="#/jobs/${j.id}">Edit</a> <button class="btn btn-sm" data-print="${j.id}">🖨</button>
              <button class="btn btn-sm btn-danger-ghost" data-del="${j.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>` : ''}
      </div>`; }).join('') || '<div class="card empty">No job descriptions yet.</div>'}`;
  const X = () => import('./jobs-excel.js'), fail = e => toast(errMsg(e), 'err');
  const deptNames = async () => (await loadDepartments()).map(d => d.name);
  $('#jd-xl-tpl').onclick = async () => X().then(async m => m.jdTemplateFile(lv, await deptNames())).catch(fail);
  $('#jd-xl-exp').onclick = async () => X().then(async m => m.exportJDs(jds, lv, await deptNames())).catch(fail);
  $('#jd-xl-imp').onclick = async () => X().then(async m => m.importJDsDialog(jds, lv, await deptNames(), () => render(el))).catch(fail);
  $('#jd-dep').onchange = e => { try { localStorage.setItem('hr.jddept', e.target.value); } catch { /* ignore */ } render(el); };
  $$('[data-print-dept]', el).forEach(b => b.onclick = () => printJDs(jds.filter(j => deptOfPos(j.title) === b.dataset.printDept)
    .sort((a, c) => levelOf(lv, a.title) - levelOf(lv, c.title) || a.title.localeCompare(c.title)), b.dataset.printDept));
  $$('[data-print]', el).forEach(b => b.onclick = () => printJD(jds.find(j => j.id === b.dataset.print)));
  $$('[data-del]', el).forEach(b => b.onclick = async () => {
    if (!await confirmBox('Delete this job description?')) return;
    await deleteDoc(doc(db, 'jobDescriptions', b.dataset.del)); toast('Job description deleted.'); render(el);
  });
}

function editor(el, j, jds, s, prefill, lv, depts = []) {
  const v = n => esc(j?.[n] ?? '');
  const pair = (n, label, rows, hint = '') => `<div class="grid-2">
      <label>${label} <small class="muted">(English${hint})</small><textarea name="${n}" rows="${rows}" data-no-i18n>${v(n)}</textarea></label>
      <label>${label} <small class="muted">(ខ្មែរ${hint})</small><textarea name="${n}Km" rows="${rows}" class="km-input" data-no-i18n>${v(n + 'Km')}</textarea></label></div>`;
  el.innerHTML = `
    <div class="page-head"><a href="#/jobs" class="link">← Job descriptions</a></div>
    <form class="card stack" id="jd-form">
      <h2>${j ? 'Edit job description' : 'New job description'}</h2>
      <div class="row">
        <label>Position <small class="muted">(exactly as in the staff profiles)</small><input name="title" list="dl-pos" required value="${esc(j?.title || prefill)}" data-no-i18n>
          <datalist id="dl-pos">${[...new Set([...POSITIONS, ...(s ? [...s.leaders, ...s.departments.flatMap(d => [d.head, ...d.members]).filter(Boolean)].map(p => p.position) : [])].filter(Boolean))].sort().map(p => `<option value="${esc(p)}">`).join('')}</datalist></label>
        <label>Position (Khmer)<input name="titleKm" value="${v('titleKm')}" class="km-input" data-no-i18n></label>
      </div>
      <div class="row">
        <label>Department${deptSelect('department', depts, j?.department || '')}<small class="muted">From the <a href="#/departments">Departments</a> list.</small></label>
        <label>Reports to<input name="reportsTo" value="${v('reportsTo')}" placeholder="e.g. School Director" data-no-i18n></label>
        <label>Position level<select name="level">${[...lv.levels].sort((a, b) => a.n - b.n).map(l => `<option value="${l.n}" ${levelOf(lv, j?.title || prefill) === l.n ? 'selected' : ''}>${l.n}. ${esc(l.name)}</option>`).join('')}</select></label>
      </div>
      ${pair('purpose', 'Purpose of the job', 3)}
      ${pair('responsibilities', 'Main responsibilities', 8, ', one per line')}
      ${pair('qualifications', 'Qualifications and skills', 5, ', one per line')}
      <div class="jd-kpis"><div class="card-head"><h3>KPIs for the yearly evaluation</h3><button type="button" class="btn btn-sm" id="jd-kpi-edit">✏️ Edit KPIs</button></div>
        <p class="muted small">Evaluation forms for this position are generated with these KPIs. Without KPIs, the staff type's KPI template is used.</p>
        <div id="jd-kpi-list"></div></div>
      <div class="btn-row"><button type="button" class="btn" id="jd-preview">Preview</button><button class="btn btn-primary">Save</button></div>
    </form><div class="card" id="jd-pv" hidden></div>`;
  const f = $('#jd-form');
  const read = () => Object.fromEntries(['title', 'titleKm', 'department', 'reportsTo', 'purpose', 'purposeKm', 'responsibilities', 'responsibilitiesKm', 'qualifications', 'qualificationsKm']
    .map(n => [n, f[n].value.trim()]));
  $('#jd-preview').onclick = () => { $('#jd-pv').hidden = false; $('#jd-pv').innerHTML = jdHtml(read()); };
  let kpis = [...(j?.kpis || [])];
  const showKpis = () => { $('#jd-kpi-list').innerHTML = kpis.length
    ? `<ol class="jd-kpi-ol">${kpis.map(k => `<li><span data-no-i18n>${esc(tl(k))}</span> <span class="muted small">· ${k.weight}%${k.target ? ` · <span>target</span> ${esc(k.target)}${k.unit ? ' ' + esc(k.unit) : ''}` : ''}</span></li>`).join('')}</ol>`
    : '<p class="muted small">No KPIs yet.</p>'; };
  showKpis();
  $('#jd-kpi-edit').onclick = () => openIndicatorEditor({
    title: `KPIs – ${read().title || 'job description'}`,
    indicators: kpis,
    note: 'Saved with the job description. Forms already generated keep their own copy.',
    loaders: [
      { label: '💡 Suggest from responsibilities', get: () => kpisFromResponsibilities(read()) },
      { label: '📋 Copy a KPI template', get: pickTemplateKpis }
    ],
    onSave: list => { kpis = list; showKpis(); toast('KPIs updated – press Save to keep them.'); }
  });
  f.onsubmit = async e => {
    e.preventDefault();
    const d = read();
    if (!d.title) return toast('Please enter the position.', 'err');
    if (jds.some(x => x.id !== j?.id && key(x.title) === key(d.title))) return toast('There is already a job description for this position.', 'err');
    try {
      const lvl = Number(f.level.value), positions = { ...lv.positions };
      if (j && key(j.title) !== key(d.title)) delete positions[key(j.title)];
      positions[key(d.title)] = lvl;
      const auto = { ...(lv.auto || {}) }; delete auto[key(d.title)];
      await setDoc(doc(db, 'settings', 'positionLevels'), { levels: lv.levels, positions, auto, updatedAt: serverTimestamp() });
      if (j) await setDoc(doc(db, 'jobDescriptions', j.id), { ...d, kpis, updatedAt: serverTimestamp() });
      else await addDoc(collection(db, 'jobDescriptions'), { ...d, kpis, updatedAt: serverTimestamp() });
    } catch (err) { return toast(errMsg(err), 'err'); }
    toast('Job description saved.'); location.hash = '#/jobs';
  };
}

// ---- Position levels: names of the levels + the level of every position
function levelsEditor(el, jds, snap, lv) {
  const people = snap ? [...snap.leaders, ...snap.departments.flatMap(d => [d.head, ...d.members]).filter(Boolean)] : [];
  const positions = [...new Set([...people.map(p => p.position), ...jds.map(j => j.title), ...Object.keys(lv.positions)].filter(Boolean).map(p => p.trim()))]
    .filter((p, i, a) => a.findIndex(x => key(x) === key(p)) === i).sort((a, b) => levelOf(lv, a) - levelOf(lv, b) || a.localeCompare(b));
  const count = pos => people.filter(p => key(p.position) === key(pos)).length;
  let levels = [...lv.levels].sort((a, b) => a.n - b.n);
  const levelRows = () => levels.map((l, i) => `<tr data-i="${i}"><td><span class="lvl-n">${l.n}</span></td>
    <td><input name="name" value="${esc(l.name)}" required data-no-i18n></td><td><input name="nameKm" value="${esc(l.nameKm || '')}" class="km-input" data-no-i18n></td>
    <td>${i === levels.length - 1 && levels.length > 1 ? '<button type="button" class="icon-btn" data-rm-level title="Remove the last level">✕</button>' : ''}</td></tr>`).join('');
  const opts = (pos) => levels.map(l => `<option value="${l.n}" ${levelOf({ ...lv, levels }, pos) === l.n ? 'selected' : ''}>${l.n}. ${esc(l.name)}</option>`).join('');
  el.innerHTML = `
    <div class="page-head"><a href="#/jobs" class="link">← Job descriptions</a><a class="btn" href="#/orgchart">🏢 Organisation chart</a></div>
    <form id="lv-form" class="stack">
      <div class="card"><div class="card-head"><h2>📶 Position levels</h2><button type="button" class="btn btn-sm" id="add-level">+ Add level</button></div>
        <p class="muted small">Level 1 is the top of the organisation chart. Name each level in English and Khmer.</p>
        <div class="table-wrap"><table class="table table-edit"><thead><tr><th>Level</th><th>Name</th><th>Name (Khmer)</th><th></th></tr></thead><tbody id="lv-rows">${levelRows()}</tbody></table></div></div>
      <div class="card"><h2>Level of each position</h2>
        <p class="muted small">Every position has been given a level suggested from its name (marked “suggested”). Change any level that is wrong and click Save – the levels are then marked ✓ checked.</p>
        <div class="btn-row"><button type="button" class="btn btn-sm" id="re-suggest" title="Set every position back to the level suggested from its name">↺ Use suggested levels for all</button></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Position</th><th class="num">Staff</th><th>Level</th><th></th></tr></thead><tbody>
          ${positions.map(p => `<tr><td data-no-i18n><b>${esc(p)}</b></td><td class="num">${count(p)}</td><td><select data-pos="${esc(p)}">${opts(p)}</select></td>
            <td>${lv.auto?.[key(p)] || lv.positions[key(p)] == null ? '<span class="badge b-amber" title="Filled in automatically from the position name – check it">suggested</span>' : '<span class="badge b-green">✓</span>'}</td></tr>`).join('')}
        </tbody></table></div></div>
      <div class="action-bar"><button class="btn btn-primary">Save levels</button></div>
    </form>`;
  const f = $('#lv-form');
  const readLevels = () => $$('#lv-rows tr', f).map((tr, i) => ({ n: i + 1, name: $('[name=name]', tr).value.trim() || `Level ${i + 1}`, nameKm: $('[name=nameKm]', tr).value.trim() }));
  const redraw = () => { $('#lv-rows', f).innerHTML = levelRows(); $$('select[data-pos]', f).forEach(sel => { const v = sel.value; sel.innerHTML = opts(sel.dataset.pos); if (levels.some(l => String(l.n) === v)) sel.value = v; }); bindRm(); };
  const bindRm = () => $('[data-rm-level]', f)?.addEventListener('click', () => { levels = readLevels().slice(0, -1); redraw(); });
  bindRm();
  $('#re-suggest').onclick = () => $$('select[data-pos]', f).forEach(sel => { sel.value = String(guessLevel(sel.dataset.pos, levels.length)); });
  $('#add-level').onclick = () => { levels = [...readLevels(), { n: levels.length + 1, name: `Level ${levels.length + 1}`, nameKm: '' }]; redraw(); };
  f.onsubmit = async e => {
    e.preventDefault();
    const lvls = readLevels(), max = lvls.length;
    const pos = { ...lv.positions };
    $$('select[data-pos]', f).forEach(sel => { pos[key(sel.dataset.pos)] = Math.min(Number(sel.value), max); });
    try { await setDoc(doc(db, 'settings', 'positionLevels'), { levels: lvls, positions: pos, auto: {}, updatedAt: serverTimestamp() }); }
    catch (err) { return toast(errMsg(err), 'err'); }
    toast('Position levels saved.'); render(el, 'levels');
  };
}
