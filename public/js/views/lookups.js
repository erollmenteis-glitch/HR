// Look-up lists: positions come from the Job descriptions, departments from the Departments list.
import { esc } from '../ui.js';
import { lang } from '../i18n.js';

const k = v => String(v || '').trim().toLowerCase();
const label = j => (lang() === 'km' && j.titleKm ? `${j.title} – ${j.titleKm}` : j.title);

// <select> of positions (job description titles), grouped by the job description's department.
// A current value that has no job description is kept as an extra option so nothing is lost.
export function positionSelect(name, jds, current = '', { empty = '— Choose a position —', required = false } = {}) {
  const list = jds.filter(j => j.title).sort((a, b) => a.title.localeCompare(b.title));
  const groups = [...new Set(list.map(j => j.department || ''))].sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b));
  const opt = j => `<option data-no-i18n value="${esc(j.title)}" data-dept="${esc(j.department || '')}" ${k(j.title) === k(current) ? 'selected' : ''}>${esc(label(j))}</option>`;
  const known = list.some(j => k(j.title) === k(current));
  return `<select name="${name}" ${required ? 'required' : ''} data-lookup="position">
    <option value="">${esc(empty)}</option>
    ${current && !known ? `<option value="${esc(current)}" selected data-no-i18n>${esc(current)} ⚠️</option>` : ''}
    ${groups.length > 1 || groups[0] ? groups.map(g => `<optgroup label="${esc(g || 'Other')}">${list.filter(j => (j.department || '') === g).map(opt).join('')}</optgroup>`).join('')
      : list.map(opt).join('')}</select>`;
}
// Hint under the position field.
export const positionHint = (canEdit, n) => n
  ? `<small class="muted">From the job descriptions${canEdit ? ' – add a new position in <a href="#/jobs">Job descriptions</a>' : ''}.</small>`
  : `<small class="muted">No job descriptions yet${canEdit ? ' – write them in <a href="#/jobs">Job descriptions</a>' : ''}.</small>`;

// <select> of departments from the Departments list (plus the current value if it is not in the list).
export function deptSelect(name, deptNames, current = '', empty = '— None —') {
  const names = [...new Set(deptNames.filter(Boolean))].sort();
  const known = names.some(n => k(n) === k(current));
  return `<select name="${name}" data-lookup="department"><option value="">${esc(empty)}</option>
    ${current && !known ? `<option value="${esc(current)}" selected data-no-i18n>${esc(current)}</option>` : ''}
    ${names.map(n => `<option data-no-i18n value="${esc(n)}" ${k(n) === k(current) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
}
// Choosing a position fills in the department of its job description.
export function linkPositionToDept(form, posName, deptName) {
  const pos = form.querySelector(`[name=${posName}]`), dep = form.querySelector(`[name=${deptName}]`);
  if (!pos || !dep) return;
  pos.addEventListener('change', () => {
    const d = pos.selectedOptions[0]?.dataset.dept;
    if (d && [...dep.options].some(o => o.value === d)) dep.value = d;
  });
}
