// School-wide settings for letter requests (settings/requests) and the evaluation report (settings/report).
// Both are read by every signed-in person; HR edits them in School Settings (firestore.rules).
import { db, doc, getDoc, setDoc, serverTimestamp } from '../firebase.js';
import { can } from '../state.js';
import { $, $$, esc, toast, errMsg } from '../ui.js';

// ---------------------------------------------------------------- letter requests
export const DEFAULT_PURPOSES = ['Bank loan', 'Visa application', 'New job application', 'Further study', 'Rental / housing', 'Government document', 'Other'];
export const DEFAULT_REQ = { types: { recommendation: true, employment: true, salary: true }, purposeRequired: true, purposes: DEFAULT_PURPOSES,
  responseDays: 3, note: '', allowAddressedTo: true };
export async function loadRequestSettings() {
  try { const s = await getDoc(doc(db, 'settings', 'requests')); if (s.exists()) { const d = s.data(); return { ...DEFAULT_REQ, ...d, types: { ...DEFAULT_REQ.types, ...(d.types || {}) }, purposes: d.purposes?.length ? d.purposes : DEFAULT_PURPOSES }; } }
  catch { /* defaults */ }
  return { ...DEFAULT_REQ, types: { ...DEFAULT_REQ.types } };
}
export const canEditRequestSettings = () => can('manageSettings') || can('manageRequests');
// days since a request was sent; overdue when still waiting after the response time
export const isOverdue = (r, cfg) => r.status === 'pending' && cfg.responseDays > 0 && r.createdAt?.toMillis
  && Date.now() - r.createdAt.toMillis() > cfg.responseDays * 864e5;

export async function renderRequestSettings(el, done = () => {}) {
  const { REQ_TYPES } = await import('./requests.js');
  const c = await loadRequestSettings();
  el.innerHTML = `
    <form class="card stack" id="rq-set">
      <div class="card-head"><h2>📨 Letter requests</h2><span class="muted small">What staff can ask HR for</span></div>
      <fieldset class="cols"><legend>Letters staff can request</legend>
        ${Object.entries(REQ_TYPES).map(([k, t]) => `<label class="check"><input type="checkbox" name="type" value="${k}" ${c.types[k] !== false ? 'checked' : ''}> ${t.icon} ${esc(t.label)}</label>`).join('')}</fieldset>
      <div class="row">
        <label>HR answers within (days)<input type="number" name="responseDays" min="0" max="60" value="${esc(c.responseDays)}" class="w-num">
          <small class="muted">Requests waiting longer are marked "Overdue". 0 = no limit.</small></label>
        <div class="stack">
          <label class="check"><input type="checkbox" name="purposeRequired" ${c.purposeRequired ? 'checked' : ''}> Staff must write the purpose</label>
          <label class="check"><input type="checkbox" name="allowAddressedTo" ${c.allowAddressedTo ? 'checked' : ''}> Ask who a recommendation letter is addressed to</label>
        </div>
      </div>
      <label>Purposes to choose from <small class="muted">(one per line – staff can still type another)</small><textarea name="purposes" rows="5" data-no-i18n>${esc(c.purposes.join('\n'))}</textarea></label>
      <label>Message to staff on the Requests page <small class="muted">(optional)</small><textarea name="note" rows="2" data-no-i18n placeholder="e.g. Letters are ready within 3 working days. Collect the stamped copy at the HR office.">${esc(c.note || '')}</textarea></label>
      <div class="btn-row"><button type="button" class="btn btn-sm" id="rq-def">Reset to default</button><button class="btn btn-primary">Save request settings</button></div>
    </form>`;
  $('#rq-def', el).onclick = async () => { await save(DEFAULT_REQ); renderRequestSettings(el, done); };
  const save = async d => {
    try { await setDoc(doc(db, 'settings', 'requests'), { ...d, updatedAt: serverTimestamp() }); toast('Request settings saved.'); done(); return true; }
    catch (e) { toast(errMsg(e), 'err'); return false; }
  };
  $('#rq-set', el).onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), on = f.getAll('type');
    await save({ types: Object.fromEntries(Object.keys(REQ_TYPES).map(k => [k, on.includes(k)])), responseDays: Math.max(0, Number(f.get('responseDays')) || 0),
      purposeRequired: f.get('purposeRequired') === 'on', allowAddressedTo: f.get('allowAddressedTo') === 'on',
      purposes: f.get('purposes').split('\n').map(x => x.trim()).filter(Boolean).slice(0, 30), note: f.get('note').trim() });
  };
}

// ---------------------------------------------------------------- evaluation report
export const DEFAULT_REPORT = { title: '', cols: ['staffName', 'department', 'position', 'status', 'kpi', 'competency', 'total', 'grade'],
  group: 'department', sort: 'name', charts: true, lock: false, signatures: false };
export async function loadReportSettings() {
  try { const s = await getDoc(doc(db, 'settings', 'report')); if (s.exists()) return { ...DEFAULT_REPORT, ...s.data() }; } catch { /* defaults */ }
  return { ...DEFAULT_REPORT };
}
export async function renderReportSettings(el) {
  const { COLUMNS, GROUPS, SORTS } = await import('./reports.js');
  const c = await loadReportSettings();
  el.innerHTML = `
    <form class="card stack" id="rp-set">
      <div class="card-head"><h2>📊 Evaluation report</h2><span class="muted small">The default layout of Reports and the printed report</span></div>
      <label>Report title <small class="muted">(empty = "Evaluation results – year")</small><input name="title" value="${esc(c.title)}" data-no-i18n></label>
      <div class="row">
        <label>Group summary by<select name="group">${Object.entries(GROUPS).map(([k, v]) => `<option value="${k}" ${k === c.group ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <label>Sort by<select name="sort">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${k === c.sort ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      </div>
      <fieldset class="cols"><legend>Columns</legend>
        ${COLUMNS.map(([k, l]) => `<label class="check"><input type="checkbox" name="col" value="${k}" ${c.cols.includes(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</fieldset>
      <label class="check"><input type="checkbox" name="charts" ${c.charts ? 'checked' : ''}> Show the summary (grade distribution and groups)</label>
      <label class="check"><input type="checkbox" name="signatures" ${c.signatures ? 'checked' : ''}> Print signature lines at the end of the report <small class="muted">(the signature titles above)</small></label>
      <label class="check"><input type="checkbox" name="lock" ${c.lock ? 'checked' : ''}> Everyone uses this layout <small class="muted">(people can still filter, but cannot change the columns, grouping or title)</small></label>
      <div class="btn-row"><button type="button" class="btn btn-sm" id="rp-def">Reset to default</button><button class="btn btn-primary">Save report settings</button></div>
    </form>`;
  const save = async d => {
    try { await setDoc(doc(db, 'settings', 'report'), { ...d, updatedAt: serverTimestamp() }); toast('Report settings saved.'); return true; }
    catch (e) { toast(errMsg(e), 'err'); return false; }
  };
  $('#rp-def', el).onclick = async () => { if (await save(DEFAULT_REPORT)) renderReportSettings(el); };
  $('#rp-set', el).onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), cols = f.getAll('col');
    if (!cols.length) return toast('Choose at least one column.', 'err');
    await save({ title: f.get('title').trim(), cols, group: f.get('group'), sort: f.get('sort'), charts: f.get('charts') === 'on',
      signatures: f.get('signatures') === 'on', lock: f.get('lock') === 'on' });
  };
}
