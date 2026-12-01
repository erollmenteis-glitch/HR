import { auth, db, doc, updateDoc, updatePassword, serverTimestamp } from '../firebase.js';
import { state, roleName, STAFF_TYPES } from '../state.js';
import { $, esc, toast, fmtDate, errMsg } from '../ui.js';

export async function render(el) {
  const p = state.profile;
  const { profileTermsLine, showTerms } = await import('../terms.js');
  const termsLine = await profileTermsLine(p);
  el.innerHTML = `
    <h1>My Profile</h1>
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
        <div><dt>Employment status</dt><dd>${p.employmentStatus === 'probation' ? `<span>On probation until</span> ${fmtDate(p.probationEnd)}`
          : p.employmentStatus === 'probation_failed' ? '<span>Not passed</span>'
          : p.employmentStatus === 'resigned' ? `<span>Resigned</span> – <span>last working day</span> ${fmtDate(p.lastWorkingDay)}` : `<span>Full-time staff</span>${p.confirmedDate ? ` (<span>since</span> ${fmtDate(p.confirmedDate)})` : ''}`}</dd></div>
        ${termsLine}
      </dl><p class="muted small">To change other details, please contact HR.</p></div>
      <div class="stack">
        <form class="card stack" id="phone-form"><h2>Contact</h2>
          <label>Phone<input name="phone" value="${esc(p.phone)}"></label>
          <button class="btn btn-primary">Save</button></form>
        <form class="card stack" id="pw-form"><h2>Change password</h2>
          <label>New password<input type="password" name="pw" minlength="6" required autocomplete="new-password"></label>
          <button class="btn btn-primary">Update password</button></form>
      </div>
    </div>`;
  $('#view-terms')?.addEventListener('click', showTerms);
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
