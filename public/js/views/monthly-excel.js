// Monthly KPI ↔ Excel.
// Export: one row per staff × month × KPI (empty "Value" where nothing is reported yet), so the same file
// is both a report and a fill-in template. Import (HR / head of department): reads the values back and
// saves them as monthly reports (Approved, or Submitted for approval).
import { db, doc, setDoc, updateDoc, serverTimestamp, normalizeEmployeeId } from '../firebase.js';
import { state, academicMonths } from '../state.js';
import { $, esc, toast, openModal, errMsg } from '../ui.js';
import { defaultAgg } from '../scoring.js';
import { loadXLSX, autoWidth } from './staff-import.js';
import { monthlyId, MSTATUS, monthlyKpis } from './monthly.js';

const HEAD = ['Employee ID', 'Name', 'Email', 'Department', 'Month', 'Month code (YYYY-MM)', 'KPI ID', 'KPI', 'Unit',
  'Monthly target', 'Yearly target', 'Value (this month)', 'Note', 'Status'];
const ym = mo => `${mo.calYear}-${String(mo.month).padStart(2, '0')}`;
const norm = s => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

// forms: yearly evaluation forms in scope; reports: monthly docs in scope; users: for email / employee ID.
export function openExportDialog({ forms, reports, users, cycle, year, depts = [], title = 'Export monthly KPI to Excel' }) {
  const months = academicMonths(year, cycle?.startMonth || 1);
  const deptNames = [...new Set(forms.map(f => f.department).filter(Boolean))].sort();
  openModal(title, `
    <label>Month<select name="month"><option value="">All 12 months</option>
      ${months.map(mo => `<option value="${mo.key}">${esc(mo.label)}</option>`).join('')}</select></label>
    ${deptNames.length > 1 ? `<label>Department<select name="dept"><option value="">All departments</option>
      ${deptNames.map(d => `<option>${esc(d)}</option>`).join('')}</select></label>` : ''}
    <label class="check"><input type="checkbox" name="blank" checked> Include empty rows for months not reported yet (to use the file as a fill-in template)</label>
    <p class="muted small">One row per staff member, month and KPI. Fill in the "Value (this month)" column and import the file again on the Monthly KPI page.</p>`, {
    submitLabel: 'Download Excel',
    onSubmit: async f => {
      const XLSX = await loadXLSX();
      const key = f.get('month'), dept = f.get('dept') || '', blank = f.get('blank') === 'on';
      const userById = Object.fromEntries(users.map(u => [u.id, u]));
      const rows = [HEAD];
      for (const fm of forms.filter(x => !dept || x.department === dept).sort((a, b) => a.staffName.localeCompare(b.staffName))) {
        const u = userById[fm.uid] || {};
        for (const mo of months.filter(m => !key || m.key === key)) {
          const r = reports.find(x => x.uid === fm.uid && x.key === mo.key);
          if (!r && !blank) continue;
          for (const k of (r?.kpis || fm.kpis || []).filter(x => x.monthly !== false)) {
            rows.push([fm.employeeId || u.employeeId || '', fm.staffName, u.email || '', fm.department || '', mo.label, ym(mo),
              k.id, k.titleKm ? `${k.title} / ${k.titleKm}` : k.title, k.unit || '', k.monthlyTarget || '', `${k.higherIsBetter === false ? '≤ ' : ''}${k.target}`,
              r?.actuals?.[k.id] ?? '', r?.note || '', MSTATUS[r?.status || 'none'].label]);
          }
        }
      }
      if (rows.length === 1) { toast('Nothing to export.', 'err'); return false; }
      const ws = XLSX.utils.aoa_to_sheet(rows);
      autoWidth(ws, [12, 24, 26, 16, 16, 12, 7, 46, 10, 12, 12, 14, 26, 26]);
      ws['!autofilter'] = { ref: `A1:N${rows.length}` };
      const help = XLSX.utils.aoa_to_sheet([
        ['How to fill in monthly KPI results'], [''],
        ['1. Type each staff member\'s result for the month in "Value (this month)" – only that month, not the year total.'],
        ['2. Do not change the columns Employee ID / Email, Month code and KPI ID – they are used to match the rows.'],
        ['3. Rows with an empty value are skipped. You can delete rows you do not need.'],
        ['4. Import the file on the Monthly KPI page (⬆ Import Excel). You will see a preview before anything is saved.'],
        [''], ['Status after import: "Approved" (checked by HR / head) or "Submitted" (the evaluator still approves it).']
      ]);
      autoWidth(help, [110]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Monthly KPI');
      XLSX.utils.book_append_sheet(wb, help, 'Instructions');
      const label = key ? ym(months.find(m => m.key === key)) : year;
      XLSX.writeFile(wb, `monthly-kpi-${label}${dept ? '-' + dept.replace(/\W+/g, '-') : ''}.xlsx`);
    }
  });
}

// ---------------------------------------------------------------- import
export function openImportDialog({ forms, reports, users, cycle, year, done }) {
  const months = academicMonths(year, cycle?.startMonth || 1);
  let groups = null;
  const m = openModal('Import monthly KPI from Excel', `
    <p class="muted small">Use a file exported from this page (⬇ Export Excel). Staff are matched by Employee ID or email; KPIs by KPI ID.</p>
    <label>Excel file<input type="file" name="file" accept=".xlsx,.xls,.csv" required></label>
    <label>Save the imported months as<select name="status">
      <option value="approved">Approved (results checked by HR / head of department)</option>
      <option value="submitted">Submitted – the evaluator still approves them</option>
    </select></label>
    <div id="mi-preview"></div>
    <div class="progress" hidden><div></div></div>`, {
    wide: true, submitLabel: 'Import',
    onSubmit: async (f, form) => {
      const ok = (groups || []).filter(g => !g.errors.length);
      if (!ok.length) { toast('No valid rows to import.', 'err'); return false; }
      await save(ok, f.get('status'), form);
      done();
      return false;
    }
  });
  const submit = $('[type=submit]', m.form); submit.disabled = true;

  $('[name=file]', m.form).onchange = async e => {
    const file = e.target.files[0];
    groups = null; submit.disabled = true;
    const box = $('#mi-preview', m.form);
    if (!file) { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="muted">Reading file…</p>';
    try {
      groups = await parse(file);
      const good = groups.filter(g => !g.errors.length);
      box.innerHTML = `
        <div class="btn-row"><span class="badge b-green">${good.filter(g => !g.existing).length} new</span>
          <span class="badge b-blue">${good.filter(g => g.existing).length} update</span>
          ${groups.length - good.length ? `<span class="badge b-red">${groups.length - good.length} with errors – will be skipped</span>` : ''}</div>
        <div class="table-wrap preview-table"><table class="table table-compact">
          <thead><tr><th>Staff</th><th>Month</th><th class="num">Values</th><th>Result</th></tr></thead>
          <tbody>${groups.map(g => `<tr class="${g.errors.length ? 'row-err' : ''}"><td>${esc(g.name)}</td><td>${esc(g.label)}</td>
            <td class="num">${Object.keys(g.actuals).length}</td>
            <td class="small">${g.errors.length ? `<span class="err-text">${g.errors.map(esc).join('<br>')}</span>`
              : `<span class="badge ${g.existing ? 'b-blue' : 'b-green'}">${g.existing ? 'Update' : 'New'}</span>
                 ${g.warnings.length ? `<div class="muted">${g.warnings.map(esc).join('<br>')}</div>` : ''}`}</td></tr>`).join('')}</tbody>
        </table></div>`;
      submit.disabled = !good.length;
      submit.textContent = good.length ? `Import ${good.length} monthly report(s)` : 'Import';
    } catch (err) { box.innerHTML = `<p class="note err-note">${esc(err.message)}</p>`; }
  };

  async function parse(file) {
    const XLSX = await loadXLSX();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const sheet = wb.Sheets['Monthly KPI'] || wb.Sheets[wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false, blankrows: false });
    const hi = raw.findIndex(r => r.some(c => norm(c) === 'kpiid' || norm(c) === 'kpi'));
    if (hi < 0) throw new Error('Could not find the header row. Please use a file exported from the Monthly KPI page.');
    const col = name => raw[hi].findIndex(c => norm(c) === norm(name));
    const c = { id: col('Employee ID'), email: col('Email'), month: col('Month code (YYYY-MM)'), monthLabel: col('Month'),
      kpiId: col('KPI ID'), kpi: col('KPI'), value: col('Value (this month)'), note: col('Note') };
    if (c.value < 0) c.value = raw[hi].findIndex(x => norm(x).startsWith('value'));
    if (c.value < 0 || (c.month < 0 && c.monthLabel < 0) || (c.id < 0 && c.email < 0)) throw new Error('The file needs the columns Employee ID or Email, Month code and Value.');

    const formByUid = Object.fromEntries(forms.map(f => [f.uid, f]));
    const userBy = {};
    users.forEach(u => { if (u.email) userBy[u.email.toLowerCase()] = u; if (u.employeeId) userBy['id:' + normalizeEmployeeId(u.employeeId)] = u; });
    const map = new Map();
    raw.slice(hi + 1).forEach((r, i) => {
      const value = String(r[c.value] ?? '').trim();
      if (value === '') return; // empty rows are skipped
      const line = hi + i + 2;
      const email = c.email >= 0 ? String(r[c.email] || '').trim().toLowerCase() : '';
      const eid = c.id >= 0 ? String(r[c.id] || '').trim() : '';
      const u = (email && userBy[email]) || (eid && userBy['id:' + normalizeEmployeeId(eid)]);
      const code = c.month >= 0 ? String(r[c.month] || '').trim() : '';
      const mo = months.find(x => ym(x) === code.slice(0, 7)) || months.find(x => c.monthLabel >= 0 && norm(x.label) === norm(r[c.monthLabel]));
      const gk = `${u?.id || email || eid}|${mo?.key || code}`;
      if (!map.has(gk)) {
        const form = u && formByUid[u.id];
        const g = { uid: u?.id, name: u?.name || email || eid || `Row ${line}`, label: mo?.label || code, mo, form, actuals: {}, note: '',
          errors: [], warnings: [], existing: u && mo ? reports.find(x => x.uid === u.id && x.key === mo.key) : null };
        if (!u) g.errors.push(`Staff not found (row ${line})`);
        else if (!form) g.errors.push('No yearly evaluation form for this year (or not in your department)');
        if (!mo) g.errors.push(`Month "${code}" is not in academic year ${year}`);
        map.set(gk, g);
      }
      const g = map.get(gk);
      if (!g.form) return;
      const kid = c.kpiId >= 0 ? String(r[c.kpiId] || '').trim() : '';
      const k = g.form.kpis.find(x => x.id === kid) || g.form.kpis.find(x => c.kpi >= 0 && norm(x.title) === norm(r[c.kpi]));
      if (!k) { g.errors.push(`Unknown KPI "${kid || r[c.kpi]}" (row ${line})`); return; }
      if (k.monthly === false) { g.warnings.push(`"${k.title}" is not reported monthly – skipped`); return; }
      const n = parseFloat(value.replace(',', '.'));
      if (isNaN(n)) { g.errors.push(`"${value}" is not a number (row ${line})`); return; }
      g.actuals[k.id] = String(n);
      const note = c.note >= 0 ? String(r[c.note] || '').trim() : '';
      if (note) g.note = note;
    });
    const list = [...map.values()];
    list.forEach(g => {
      if (!g.form || !g.mo) return;
      const missing = g.form.kpis.filter(k => k.monthly !== false && g.actuals[k.id] === undefined && g.existing?.actuals?.[k.id] === undefined);
      if (missing.length) g.warnings.push(`${missing.length} KPI(s) without a value`);
      if (g.existing?.status === 'approved') g.warnings.push('Already approved – values will be replaced');
    });
    return list.sort((a, b) => a.name.localeCompare(b.name) || (a.mo?.period || 0) - (b.mo?.period || 0));
  }

  async function save(list, status, form) {
    const bar = $('.progress', form); bar.hidden = false;
    $('[type=submit]', form).disabled = true;
    let okN = 0; const failed = [];
    for (const [i, g] of list.entries()) {
      const ref = doc(db, 'monthlyKpis', monthlyId(year, g.uid, g.mo.key));
      const review = status === 'approved' ? { reviewerComment: 'Imported from Excel', reviewedAt: serverTimestamp(),
        reviewedBy: state.profile.id, reviewedByName: state.profile.name } : {};
      try {
        if (g.existing) {
          await updateDoc(ref, { actuals: { ...(g.existing.actuals || {}), ...g.actuals }, note: g.note || g.existing.note || '', status,
            submittedAt: g.existing.submittedAt || serverTimestamp(), updatedAt: serverTimestamp(), ...review });
        } else {
          const f = g.form;
          await setDoc(ref, {
            year, uid: g.uid, key: g.mo.key, period: g.mo.period, month: g.mo.month, calYear: g.mo.calYear, label: g.mo.label,
            staffName: f.staffName, department: f.department || '', branch: f.branch || '',
            evaluatorUid: f.evaluatorUid || '', evaluatorName: f.evaluatorName || '', deptHeadUid: f.deptHeadUid || '',
            kpis: monthlyKpis(f.kpis),
            actuals: g.actuals, note: g.note, status, submittedAt: serverTimestamp(),
            createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...review
          });
        }
        okN++;
      } catch (e) { failed.push(`${g.name} ${g.label}: ${errMsg(e)}`); }
      bar.firstElementChild.style.width = `${((i + 1) / list.length) * 100}%`;
    }
    toast(`Import finished: ${okN} saved${failed.length ? `, ${failed.length} failed` : ''}.`, failed.length ? 'err' : 'ok');
    if (failed.length) console.warn(failed);
  }
}
