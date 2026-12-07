// "Generate forms" dialog: HR can generate for the whole school or one department;
// a Head of Department can generate for the department(s) they lead.
import { db, doc, getDoc, setDoc, serverTimestamp } from '../firebase.js';
import { state, can, STAFF_TYPES } from '../state.js';
import { $, esc, toast, openModal, errMsg } from '../ui.js';
import { loadTemplates } from './setup.js';
import { loadUsers } from './staff.js';
import { loadDepartments } from './departments.js';
import { loadBranches } from './branches.js';
import { competenciesFor } from '../defaults.js';
import { notifyTelegram } from '../telegram.js';
import { allBranches } from '../scope.js';
import { loadJDs, jdFor } from './orgchart.js';

export const evalId = (year, uid) => `${year}_${uid}`;
const same = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();

// Departments this person may generate forms for ('*' = whole school).
export async function generatableDepartments() {
  const depts = await loadDepartments();
  if (can('manageEvaluations')) return { all: true, depts };
  if (can('manageDeptEvaluations')) return { all: false, depts: depts.filter(d => d.headUid === state.profile.id) };
  return { all: false, depts: [] };
}

export async function openGenerateDialog(year, cycle, existing, done) {
  const [{ all, depts }, users, templates, branches, jds] = await Promise.all([generatableDepartments(), loadUsers(), loadTemplates(year), loadBranches(), loadJDs()]);
  const branchNames = !allBranches() ? [] : [...new Set([...branches.map(b => b.name), ...users.map(u => u.branch).filter(Boolean)])].sort();
  if (!all && !depts.length) return toast('You are not set as head of any department. Ask HR to set you as head in Departments.', 'err');
  const have = new Set(existing.map(e => e.uid));
  const deptOf = u => depts.find(d => same(d.name, u.department));

  const m = openModal('Generate evaluation forms', `
    <label>Department<select name="dept">
      ${all ? '<option value="*">All departments (whole school)</option>' : ''}
      ${depts.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}
    </select></label>
    ${branchNames.length ? `<label>Branch<select name="branch"><option value="">All branches</option>
      ${branchNames.map(b => `<option>${esc(b)}</option>`).join('')}</select></label>` : ''}
    <label>Staff type<select name="type"><option value="">All staff types</option>
      ${Object.entries(STAFF_TYPES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
    <label>Who evaluates<select name="evalMode">
      <option value="keep">Each person's own evaluator – if none, the head of department</option>
      <option value="head">The head of department evaluates everyone in the department</option>
    </select></label>
    <label>KPIs from<select name="kpiFrom">
      <option value="jd">The job description of the position – if it has no KPIs, the KPI template</option>
      <option value="tpl">The KPI template of the staff type only</option>
    </select></label>
    <div id="gen-preview" class="note"></div>`, {
    submitLabel: 'Generate forms',
    onSubmit: async f => {
      const list = targets(f);
      if (!list.length) { toast('Nobody to generate for – everyone selected already has a form.', 'err'); return false; }
      await create(list, f.get('evalMode'), f.get('kpiFrom'));
      done();
    }
  });

  function targets(f) {
    const dept = f.get('dept'), type = f.get('type'), branch = f.get('branch') || '';
    return users.filter(u => u.active && u.employmentStatus !== 'resigned' && !have.has(u.id) && u.id !== (all ? '' : state.profile.id)
      && (dept === '*' ? true : same(u.department, depts.find(d => d.id === dept)?.name))
      && (!type || u.staffType === type) && (!branch || same(u.branch, branch)));
  }
  const preview = () => {
    const fd = new FormData(m.form), list = targets(fd), from = fd.get('kpiFrom');
    const src = list.map(u => pickTemplate(u, from)), noTpl = src.filter(t => !t).length, fromJd = src.filter(t => t?.source === 'jd').length;
    $('#gen-preview', m.form).innerHTML = `<b>${list.length}</b> <span>staff without a form will get one.</span>` +
      (list.length ? `<br><span class="muted small">KPIs: ${fromJd} <span>from the job description</span> · ${list.length - fromJd - noTpl} <span>from a KPI template</span></span>` : '') +
      (noTpl ? `<br><span class="err-text">${noTpl} <span>have no matching KPI template and will be skipped.</span></span>` : '') +
      (list.length ? `<div class="muted small gen-names">${list.slice(0, 12).map(u => esc(u.name)).join(', ')}${list.length > 12 ? ' …' : ''}</div>` : '');
  };
  const pickTemplate = (u, from = 'jd') => {
    const jd = from === 'jd' ? jdFor(jds, u.position) : null;
    if (jd?.kpis?.length) return { name: jd.title, nameKm: jd.titleKm || '', indicators: jd.kpis, source: 'jd' };
    const t = templates.find(t => t.staffType === u.staffType) || templates.find(t => t.staffType === 'all');
    return t && { ...t, source: 'template' };
  };
  m.form.addEventListener('input', preview); preview();

  async function create(list, evalMode, kpiFrom) {
    let created = 0; const skipped = [], failed = [];
    for (const u of list) {
      const tpl = pickTemplate(u, kpiFrom);
      if (!tpl) { skipped.push(u.name); continue; }
      const d = deptOf(u);
      const head = d?.headUid ? users.find(x => x.id === d.headUid) : null;
      let evaluator = evalMode === 'head' ? head : (users.find(x => x.id === u.evaluatorUid) || head);
      if (evaluator?.id === u.id) evaluator = null; // nobody evaluates themselves
      try {
        const ref = doc(db, 'evaluations', evalId(year, u.id));
        if (all && (await getDoc(ref)).exists()) continue;
        await setDoc(ref, {
          year, uid: u.id, staffName: u.name, employeeId: u.employeeId || '', position: u.position || '',
          department: u.department || '', branch: u.branch || '', departmentId: d?.id || '', deptHeadUid: d?.headUid || '', staffType: u.staffType || '',
          evaluatorUid: evaluator?.id || '', evaluatorName: evaluator?.name || '',
          kpiTemplateName: tpl.name, kpiTemplateNameKm: tpl.nameKm || '', kpiSource: tpl.source, kpis: tpl.indicators, competencies: competenciesFor(cycle.competencies, u.staffType),
          kpiWeight: cycle.kpiWeight, competencyWeight: cycle.competencyWeight,
          status: 'draft', self: {}, review: {}, scores: null,
          createdBy: state.profile.id, createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        });
        created++;
      } catch (e) { failed.push(`${u.name} (${errMsg(e)})`); }
    }
    if (created) {
      const dn = new FormData(m.form).get('dept'); notifyTelegram('evaluation', 'evalGenerated', { count: created, year,
        scope: dn === '*' ? 'Whole school' : (depts.find(x => x.id === dn)?.name || '') }, '#/evaluations');
    }
    toast(`${created} form(s) created.` + (skipped.length ? ` No KPIs (job description or template) for: ${skipped.join(', ')}.` : '')
      + (failed.length ? ` Not created: ${failed.join(', ')}` : ''), skipped.length || failed.length ? 'err' : 'ok');
  }
}
