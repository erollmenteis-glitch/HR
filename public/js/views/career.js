// Promotions and salary changes.
// careerChanges/{id}: one record per change (position / department and/or salary), with reason, effective date
// and an optional letter. compensation/{uid}: the current salary. Both are private: only the staff member and
// people with the manageSalary permission can read them (firestore.rules).
import { db, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, collection, query, where, runTransaction, serverTimestamp } from '../firebase.js';
import { state, can, school } from '../state.js';
import { $, $$, esc, toast, openModal, fmtDate, errMsg } from '../ui.js';
import { POSITIONS } from '../defaults.js';
import { notifyTelegram } from '../telegram.js';
import { brWhereFor } from '../scope.js';
import { positionSelect, positionHint, deptSelect, linkPositionToDept } from './lookups.js';

export const CHANGE_REASONS = ['Promotion', 'Annual salary increase', 'Performance-based increase', 'Transfer / change of duties', 'Salary adjustment', 'Starting salary', 'End of probation', 'Other'];
const KM_MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
const kmNum = v => String(v).replace(/\d/g, x => '០១២៣៤៥៦៧៨៩'[x]);
const dEn = v => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '…'; };
const dKm = v => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? `${kmNum(d.getDate())} ${KM_MONTHS[d.getMonth()]} ${kmNum(d.getFullYear())}` : '…'; };
export const money = (n, cur = 'USD') => n === '' || n == null || isNaN(Number(n)) ? '-'
  : cur === 'KHR' ? `${Number(n).toLocaleString('en-US')} KHR` : `USD ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ms = t => t?.toMillis?.() ?? 0;

export async function loadSalary(uid) {
  try { const s = await getDoc(doc(db, 'compensation', uid)); return s.exists() ? s.data() : null; } catch { return null; }
}
export async function loadCareer(uid) {
  try {
    const s = await getDocs(query(collection(db, 'careerChanges'), where('uid', '==', uid), ...brWhereFor(uid)));
    return s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.effectiveDate || '').localeCompare(a.effectiveDate || '') || ms(b.createdAt) - ms(a.createdAt));
  } catch { return []; }
}

const changeText = c => [
  c.toPosition && c.toPosition !== c.fromPosition ? `${esc(c.fromPosition || '-')} → <b>${esc(c.toPosition)}</b>` : '',
  c.toDepartment && c.toDepartment !== c.fromDepartment ? `🏢 ${esc(c.fromDepartment || '-')} → <b>${esc(c.toDepartment)}</b>` : '',
  c.newSalary != null && c.newSalary !== '' ? `💵 ${c.oldSalary != null && c.oldSalary !== '' ? `${money(c.oldSalary, c.oldCurrency || c.currency)} → ` : ''}<b>${money(c.newSalary, c.currency)}</b>` : ''
].filter(Boolean).join('<br>');

export function historyTable(list, { letters = true } = {}) {
  return list.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Effective</th><th>Change</th><th>Reason</th><th></th></tr></thead><tbody>
    ${list.map(c => `<tr><td class="nowrap">${fmtDate(c.effectiveDate)}</td><td data-no-i18n>${changeText(c)}</td>
      <td>${esc(c.reason || '')}${c.note ? `<div class="muted small" data-no-i18n>${esc(c.note)}</div>` : ''}</td>
      <td>${letters && c.letter ? `<button class="btn btn-sm" data-letter="${c.id}">📄 <span data-no-i18n>${esc(c.letter.refNo)}</span></button>` : ''}</td></tr>`).join('')}
  </tbody></table></div>` : '<p class="empty">No changes recorded yet.</p>';
}
export function bindLetters(root, list) {
  $$('[data-letter]', root).forEach(b => b.onclick = async () => {
    const c = list.find(x => x.id === b.dataset.letter);
    const { printLetter } = await import('./requests.js');
    printLetter({ staffName: c.staffName, branch: c.branch, letter: c.letter, letterTitle: letterTitle(c) }, can('manageSalary') ? { onSave: async patch => {
      c.letter = { ...c.letter, ...patch }; await updateDoc(doc(db, 'careerChanges', c.id), { letter: c.letter }); } } : {});
  });
}
const isPromo = c => c.toPosition && c.toPosition !== c.fromPosition;
const letterTitle = c => isPromo(c) ? { label: 'Promotion letter', km: 'លិខិតដំឡើងតួនាទី' } : { label: 'Salary adjustment letter', km: 'លិខិតកែសម្រួលប្រាក់បៀវត្ស' };

export function draftCareerLetter(lang, u, c) {
  const s = school().name, promo = isPromo(c), sal = c.newSalary !== '' && c.newSalary != null;
  const dept = c.toDepartment && c.toDepartment !== c.fromDepartment ? c.toDepartment : '';
  if (lang === 'km') {
    const lines = [`ជូនចំពោះ ${u.name}`, ''];
    if (promo) lines.push(`យើងខ្ញុំមានសេចក្តីសោមនស្សរីករាយសូមជម្រាបជូនថា ដោយផ្អែកលើលទ្ធផលការងារ និងការចូលរួមចំណែករបស់អ្នកចំពោះ ${s} អ្នកត្រូវបានដំឡើងតួនាទីពី ${c.fromPosition || '…'} ទៅជា ${c.toPosition}${dept ? ` នៅផ្នែក ${dept}` : ''} ចាប់ពីថ្ងៃទី ${dKm(c.effectiveDate)} តទៅ។`);
    if (sal) lines.push((promo ? '' : `យើងខ្ញុំសូមជម្រាបជូនថា `) + `ប្រាក់បៀវត្សសរុបប្រចាំខែរបស់អ្នកត្រូវបានកែសម្រួល${c.oldSalary ? `ពី ${money(c.oldSalary, c.oldCurrency || c.currency)}` : ''} មកជា ${money(c.newSalary, c.currency)} ចាប់ពីថ្ងៃទី ${dKm(c.effectiveDate)} តទៅ។`);
    lines.push('', 'យើងខ្ញុំសូមអបអរសាទរ និងសង្ឃឹមថាអ្នកនឹងបន្តទទួលបានជោគជ័យក្នុងការងារ។');
    return lines.join('\n');
  }
  const lines = [`Dear ${u.name},`, ''];
  if (promo) lines.push(`We are pleased to inform you that, in recognition of your performance and contribution to ${s}, you have been promoted from ${c.fromPosition || '…'} to ${c.toPosition}${dept ? ` in the ${dept} department` : ''}, effective ${dEn(c.effectiveDate)}.`, '');
  if (sal) lines.push(`${promo ? 'Your' : 'We are pleased to inform you that your'} gross monthly salary will be ${c.oldSalary ? `adjusted from ${money(c.oldSalary, c.oldCurrency || c.currency)} to` : 'set at'} ${money(c.newSalary, c.currency)} with effect from ${dEn(c.effectiveDate)}.`, '');
  lines.push('Congratulations. We look forward to your continued success with us.');
  return lines.join('\n');
}

// HR dialog: history + new change. u = users/{uid} row (with id).
export async function careerDialog(u, depts = [], done = () => {}) {
  const [cur, list] = await Promise.all([loadSalary(u.id), loadCareer(u.id)]);
  let score = '', grade = '';
  const { loadRanges, rangeFor, rangeStatus, statusBadge, suggestSalary } = await import('./salary-ranges.js');
  const cfg = await loadRanges();
  try {
    const y = state.year, e = (await getDoc(doc(db, 'evaluations', `${y}_${u.id}`))).data() || (await getDoc(doc(db, 'evaluations', `${y - 1}_${u.id}`))).data();
    if (e?.scores?.total != null) { score = `${e.year}: ${e.scores.total}% · ${e.scores.grade || ''}`; grade = e.scores.grade || ''; }
  } catch { /* no access */ }
  const deptNames = [...new Set([...depts.map(d => d.name), u.department].filter(Boolean))].sort();
  const jds = await import('./orgchart.js').then(o => o.loadJDs()).catch(() => []);
  const m = openModal(`Career & salary – ${u.name}`, `
    <dl class="info-grid">
      <div><dt>Position</dt><dd data-no-i18n>${esc(u.position || '-')}</dd></div><div><dt>Department</dt><dd data-no-i18n>${esc(u.department || '-')}</dd></div>
      <div><dt>Current salary</dt><dd>${cur ? `${money(cur.salary, cur.currency)} <span class="muted small">(<span>since</span> ${fmtDate(cur.effectiveDate)})</span>` : '<span class="muted">Not recorded</span>'}</dd></div>
      <div><dt>Start date</dt><dd>${fmtDate(u.startDate)}</dd></div>
      ${score ? `<div><dt>Last evaluation</dt><dd data-no-i18n>${esc(score)}</dd></div>` : ''}
    </dl>
    <h3>History</h3><div id="car-hist">${historyTable(list)}</div>
    <h3>New change</h3>
    <div class="row">
      <label>Reason<select name="reason">${CHANGE_REASONS.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}</select></label>
      <label>Effective date<input type="date" name="effectiveDate" value="${new Date().toISOString().slice(0, 10)}" required></label>
    </div>
    <div class="row">
      <label>New position${jds.length ? positionSelect('toPosition', jds.filter(j => j.title !== u.position), '', { empty: '— no change —' })
        : `<input name="toPosition" list="dl-pos2" placeholder="${esc(u.position || '')}" data-no-i18n><datalist id="dl-pos2">${POSITIONS.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`}
        ${positionHint(can('manageStaff'), jds.length)}</label>
      <label>Department${deptSelect('toDepartment', deptNames.filter(n => n !== u.department), '', '— no change —')}</label>
    </div>
    <div class="row">
      <label>New monthly salary <small class="muted">(empty = no change)</small><input type="number" name="newSalary" min="0" step="0.01"></label>
      <label>Currency<select name="currency"><option ${cur?.currency === 'KHR' ? '' : 'selected'}>USD</option><option ${cur?.currency === 'KHR' ? 'selected' : ''}>KHR</option></select></label>
      <label>Change <small class="muted">(auto)</small><input id="pct" readonly class="w-num"></label>
    </div>
    <div id="sal-sug" class="sal-sug"></div>
    <label>Note <small class="muted">(optional)</small><input name="note" data-no-i18n></label>
    <label class="check"><input type="checkbox" name="mkLetter" checked> Issue a letter (promotion / salary adjustment) with a reference number</label>
    <div id="letter-box"><label>Letter language<select name="letterLang"><option value="en">English</option><option value="km">ខ្មែរ</option><option value="both">English + ខ្មែរ</option></select></label>
      <div id="letter-texts"></div></div>
    <label class="check"><input type="checkbox" name="notifyStaff" checked> Notify the staff member in the HR system</label>
    <label class="check"><input type="checkbox" name="tg"> Announce the new position in the Telegram group (the salary is never sent)</label>`, {
    wide: true, submitLabel: 'Save change',
    onSubmit: async f => {
      const c = read(f);
      const posChange = c.toPosition && c.toPosition !== (u.position || ''), deptChange = c.toDepartment && c.toDepartment !== (u.department || '');
      const salChange = c.newSalary !== '';
      if (!posChange && !deptChange && !salChange) { toast('Enter a new position, department or salary.', 'err'); return false; }
      if (salChange && !(Number(c.newSalary) >= 0)) { toast('The salary is not a valid number.', 'err'); return false; }
      const rec = { uid: u.id, staffName: u.name, branch: u.branch || '', reason: c.reason, effectiveDate: c.effectiveDate, note: c.note,
        fromPosition: u.position || '', toPosition: posChange ? c.toPosition : '', fromDepartment: u.department || '', toDepartment: deptChange ? c.toDepartment : '',
        ...(salChange ? { newSalary: Number(c.newSalary), currency: c.currency, oldSalary: cur?.salary ?? '', oldCurrency: cur?.currency || '' } : {}),
        createdBy: state.profile.id, createdByName: state.profile.name, createdAt: serverTimestamp() };
      try {
        if (f.get('mkLetter') === 'on') {
          const bodies = Object.fromEntries($$('[data-lt]', m.form).map(t => [t.dataset.lt, t.value.trim()]));
          if (Object.values(bodies).some(b => !b || b.includes('…'))) { toast('Please complete the letter text (replace every "…").', 'err'); return false; }
          const year = c.effectiveDate.slice(0, 4);
          const seq = await runTransaction(db, async t => { const r = doc(db, 'counters', 'letters-' + year), x = await t.get(r); const n = (x.exists() ? x.data().n : 0) + 1; t.set(r, { n }); return n; });
          rec.letter = { refNo: `${(school().letterPrefix || 'HR').toUpperCase()}/${year}/${String(seq).padStart(4, '0')}`, issueDate: new Date().toISOString().slice(0, 10),
            signerName: school(u.branch).signerName, signerTitle: school(u.branch).signerTitle || 'School Director', bodies };
        }
        const ref = await addDoc(collection(db, 'careerChanges'), rec);
        if (posChange || deptChange) await updateDoc(doc(db, 'users', u.id), { ...(posChange ? { position: rec.toPosition } : {}), ...(deptChange ? { department: rec.toDepartment } : {}), updatedAt: serverTimestamp() });
        if (salChange) await setDoc(doc(db, 'compensation', u.id), { uid: u.id, salary: rec.newSalary, currency: rec.currency, effectiveDate: rec.effectiveDate, updatedAt: serverTimestamp(), updatedBy: state.profile.name });
        if (f.get('notifyStaff') === 'on') {
          await addDoc(collection(db, 'notifications'), { uid: u.id, title: posChange ? 'Congratulations on your promotion 🎉' : 'Your salary has been updated',
            body: posChange ? `You are now ${rec.toPosition}, effective ${fmtDate(rec.effectiveDate)}.` : `Your new salary is effective ${fmtDate(rec.effectiveDate)}. See My Profile.`,
            link: '#/profile', read: false, fromUid: state.profile.id, fromName: state.profile.name, createdAt: serverTimestamp() }).catch(e => console.warn(e));
        }
        if (f.get('tg') === 'on' && posChange) notifyTelegram('promotion', 'promotion', { name: u.name, from: rec.fromPosition, to: rec.toPosition, department: rec.toDepartment || u.department || '', date: rec.effectiveDate }, '');
        if (rec.letter) { const { printLetter } = await import('./requests.js'); printLetter({ staffName: u.name, branch: u.branch || '', letter: rec.letter, letterTitle: letterTitle(rec) },
          { onSave: async patch => { rec.letter = { ...rec.letter, ...patch }; await updateDoc(doc(db, 'careerChanges', ref.id), { letter: rec.letter }); } }); }
        toast(posChange ? `${u.name} is now ${rec.toPosition}.` : 'Salary updated.'); done(ref.id);
      } catch (e) { toast(errMsg(e), 'err'); return false; }
    }
  });
  bindLetters($('#car-hist', m.form), list);
  // live: % change and letter text (until HR edits it)
  const edited = {};
  const read = f => ({ reason: f.get('reason'), effectiveDate: f.get('effectiveDate'), toPosition: (f.get('toPosition') || '').trim(), toDepartment: f.get('toDepartment') || '',
    newSalary: (f.get('newSalary') || '').trim(), currency: f.get('currency'), note: (f.get('note') || '').trim() });
  const refresh = () => {
    const f = new FormData(m.form), c = read(f);
    const ns = Number(c.newSalary), os = Number(cur?.salary);
    sugBox(c);
    $('#pct', m.form).value = c.newSalary && os && (cur?.currency || 'USD') === c.currency ? `${ns >= os ? '+' : ''}${((ns - os) / os * 100).toFixed(1)}%` : '';
    $('#letter-box', m.form).hidden = f.get('mkLetter') !== 'on';
    const langs = f.get('letterLang') === 'both' ? ['en', 'km'] : [f.get('letterLang')];
    const rec = { ...c, fromPosition: u.position || '', fromDepartment: u.department || '', oldSalary: cur?.salary ?? '', oldCurrency: cur?.currency || '',
      toPosition: c.toPosition || u.position || '', newSalary: c.newSalary === '' ? '' : Number(c.newSalary) };
    const box = $('#letter-texts', m.form);
    const keep = Object.fromEntries($$('[data-lt]', box).map(t => [t.dataset.lt, t.value]));
    box.innerHTML = langs.map(l => `<label>${l === 'km' ? 'Letter text (Khmer)' : 'Letter text (English)'}<textarea data-lt="${l}" rows="8" data-no-i18n class="${l === 'km' ? 'km-input' : ''}"></textarea></label>`).join('');
    $$('[data-lt]', box).forEach(t => { t.value = edited[t.dataset.lt] ? keep[t.dataset.lt] ?? '' : draftCareerLetter(t.dataset.lt, u, rec); t.oninput = () => { edited[t.dataset.lt] = true; }; });
  };
  // salary range of the (new) position + suggested salary
  const sugBox = c => {
    const pos = c.toPosition || u.position || '', promotion = !!c.toPosition && c.toPosition !== (u.position || '');
    const range = rangeFor(cfg, pos), sg = suggestSalary(cfg, { current: Number(cur?.salary) || 0, currency: c.currency, range, grade, promotion, probation: u.employmentStatus === 'probation', passed: !!u.confirmedDate });
    const st = c.newSalary !== '' && rangeStatus(Number(c.newSalary), c.currency, range, u.employmentStatus === 'probation' && !promotion);
    const box = $('#sal-sug', m.form);
    box.innerHTML = `${range ? `<div><span>Salary range for</span> <b data-no-i18n>${esc(pos)}</b>: <b data-no-i18n>${money(range.min, range.currency)} – ${money(range.max, range.currency)}</b>
        <span class="muted small">(<span>midpoint</span> <span data-no-i18n>${money(range.mid, range.currency)}</span>)</span>${range.currency !== c.currency ? ' <span class="muted small">Range is in another currency.</span>' : ''}</div>`
      : `<div class="muted small"><span>No salary range set for</span> <span data-no-i18n>${esc(pos || '-')}</span>. ${can('manageSalary') ? '<a href="#/finance/ranges">Set salary ranges</a>' : ''}</div>`}
      ${sg ? `<div><span>Suggested salary</span>: <b data-no-i18n>${money(sg.amount, sg.currency)}</b> <span class="muted small" data-no-i18n>(${esc(sg.why)})</span>
        <button type="button" class="btn btn-sm" id="sal-use">Use</button></div>` : ''}
      ${st ? `<div><span>New salary</span>: ${statusBadge(st)}</div>` : ''}`;
    box.hidden = !range && !sg;
    const b = $('#sal-use', box); if (b) b.onclick = () => { m.form.newSalary.value = sg.amount; m.form.currency.value = sg.currency; refresh(); };
  };
  m.form.addEventListener('change', e => { if (!e.target.matches('[data-lt]')) refresh(); });
  m.form.addEventListener('input', e => { if (e.target.matches('[name=newSalary],[name=toPosition]')) refresh(); });
  linkPositionToDept(m.form, 'toPosition', 'toDepartment');
  m.form.querySelector('[name=toPosition]')?.addEventListener('change', () => refresh());
  refresh();
}

// My Profile card (the staff member's own career and salary)
export async function profileCareerCard(uid) {
  const [cur, list] = await Promise.all([loadSalary(uid), loadCareer(uid)]);
  if (!cur && !list.length) return '';
  return `<div class="card" id="my-career"><h2>💼 Career &amp; salary</h2>
    ${cur ? `<p><span>Current salary</span>: <b data-no-i18n>${money(cur.salary, cur.currency)}</b> <span class="muted small">(<span>since</span> ${fmtDate(cur.effectiveDate)})</span></p>` : ''}
    ${historyTable(list)}<p class="muted small">Only you and HR can see this.</p></div>`;
}
