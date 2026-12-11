import { auth, db, doc, updateDoc, updatePassword, serverTimestamp } from '../firebase.js';
import { state, roleName, STAFF_TYPES } from '../state.js';
import { $, esc, toast, fmtDate, errMsg } from '../ui.js';
import { lang, setLang } from '../i18n.js';
import { avatar, photoDialog } from '../photos.js';

export async function render(el) {
  const p = state.profile;
  const { profileTermsLine, showTerms } = await import('../terms.js');
  const termsLine = await profileTermsLine(p);
  const { serviceLength, fmtLen } = await import('./service.js');
  const svcLen = p.startDate ? fmtLen(serviceLength(new Date(p.startDate + 'T00:00:00'), new Date())) : '';
  const career = await import('./career.js');
  const careerHtml = await career.profileCareerCard(p.id);
  const att = await import('./attendance.js'), attHtml = await att.myAttendanceCard(p).catch(() => '');
  el.innerHTML = `
    <div class="profile-hero card"><button type="button" class="av-btn" id="my-photo" title="Change photo">${avatar(p.id, p.name, 'avatar-xl')}<span class="av-edit">📷</span></button>
      <div><h2 data-no-i18n>${esc(p.name)}</h2><div class="muted" data-no-i18n>${esc([p.position, p.department, p.branch].filter(Boolean).join(' · '))}</div>
        <button type="button" class="link small" id="my-photo2">📷 <span>Change photo</span></button></div></div>
    <div class="page-head"><h1>My Profile</h1><div class="btn-row"><button class="btn" id="my-jd">📄 My job description</button><a class="btn" href="#/history/${p.id}">🕘 My history</a></div></div>
    <div id="personal-wrap"></div>
    ${attHtml}
    <div class="grid-2">
      <div class="card"><dl class="info-grid one-col">
        <div><dt>Name</dt><dd>${esc(p.name)}</dd></div>
        <div><dt>Email</dt><dd>${esc(p.email || '-')}</dd></div>
        ${p.email ? '' : `<div><dt>Sign in with</dt><dd><span>Employee ID</span> ${esc(p.loginId || p.employeeId || '')}</dd></div>`}
        <div><dt>Employee ID</dt><dd>${esc(p.employeeId || '-')}</dd></div>
        <div><dt>Nationality</dt><dd>${esc(p.nationality || '-')}</dd></div>
        <div><dt>Position</dt><dd>${esc(p.position || '-')}</dd></div>
        <div><dt>Department</dt><dd>${esc(p.department || '-')}</dd></div>
        <div><dt>Staff type</dt><dd>${esc(STAFF_TYPES[p.staffType] || '-')}</dd></div>
        <div><dt>System role</dt><dd>${esc(roleName(p.role))}</dd></div>
        <div><dt>Start date</dt><dd>${fmtDate(p.startDate)}</dd></div>
        ${p.startDate ? `<div><dt>Length of service</dt><dd>${svcLen}</dd></div>` : ''}
        <div><dt>Employment status</dt><dd>${p.employmentStatus === 'probation' ? `<span>On probation until</span> ${fmtDate(p.probationEnd)}`
          : p.employmentStatus === 'probation_failed' ? '<span>Not passed</span>'
          : p.employmentStatus === 'suspended' ? `<span>Suspended</span>${p.suspension?.until ? ` – <span>until</span> ${fmtDate(p.suspension.until)}` : ''}`
          : p.employmentStatus === 'resigned' ? `<span>Resigned</span> – <span>last working day</span> ${fmtDate(p.lastWorkingDay)}` : `<span>Full-time staff</span>${p.confirmedDate ? ` (<span>since</span> ${fmtDate(p.confirmedDate)})` : ''}`}</dd></div>
        ${termsLine}
      </dl><p class="muted small">To change other details, please contact HR.</p></div>
      <div class="stack">
        ${careerHtml}
        <div class="card stack"><h2>Language</h2>
          <label>Language of the HR system<select id="my-lang" data-no-i18n>
            <option value="en" ${lang() === 'en' ? 'selected' : ''}>English</option><option value="km" ${lang() === 'km' ? 'selected' : ''}>ខ្មែរ (Khmer)</option></select></label>
          <p class="muted small">Saved to your account – used on every computer and phone you sign in on.</p></div>
        <form class="card stack" id="phone-form"><h2>Contact</h2>
          <label>Phone<input name="phone" value="${esc(p.phone)}"></label>
          <button class="btn btn-primary">Save</button></form>
        <form class="card stack" id="pw-form"><h2>Change password</h2>
          <label>New password<input type="password" name="pw" minlength="6" required autocomplete="new-password"></label>
          <button class="btn btn-primary">Update password</button></form>
      </div>
    </div>`;
  $('#view-terms')?.addEventListener('click', showTerms);
  att.bindMyAttendance(el, p);
  $('#my-photo').onclick = $('#my-photo2').onclick = () => photoDialog(p);
  import('./personal.js').then(m => m.profileCard($('#personal-wrap'))).catch(e => console.warn(e));
  $('#my-jd').onclick = async () => { const o = await import('./orgchart.js'); o.showJD(p.position || '', await o.loadJDs(), await o.loadSnapshot()); };
  if ($('#my-career')) career.bindLetters($('#my-career'), await career.loadCareer(p.id));
  $('#my-lang').onchange = e => setLang(e.target.value, l => updateDoc(doc(db, 'users', p.id), { lang: l }));
  $('#phone-form').onsubmit = async e => {
    e.preventDefault();
    const phone = new FormData(e.target).get('phone').trim();
    await updateDoc(doc(db, 'users', p.id), { phone, updatedAt: serverTimestamp() });
    p.phone = phone; toast('Saved.');
  };
  $('#pw-form').onsubmit = async e => {
    e.preventDefault();
    try { await updatePassword(auth.currentUser, new FormData(e.target).get('pw')); toast('Password updated.'); e.target.reset(); }
    catch (err) { toast(err.code === 'auth/requires-recent-login' ? 'Please sign out and sign in again, then retry.' : errMsg(err), 'err'); }
  };
}
