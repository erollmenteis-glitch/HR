import { lang } from './i18n.js';

const KM_MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function toast(msg, type = 'ok') {
  const t = document.createElement('div');
  t.className = `toast toast-${type}`;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 3500);
}

export function fmtDate(v) {
  if (!v) return '-';
  const d = v.toDate ? v.toDate() : new Date(v);
  if (isNaN(d)) return '-';
  if (lang() === 'km') { // e.g. ៣០ វិច្ឆិកា ២០២៦ (formatted here because not every browser has Khmer date data)
    const kd = n => String(n).replace(/[0-9]/g, x => '០១២៣៤៥៦៧៨៩'[x]);
    return `${kd(d.getDate())} ${KM_MONTHS[d.getMonth()]} ${kd(d.getFullYear())}`;
  }
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

export function errMsg(e) {
  const code = e?.code || '';
  const map = {
    'auth/invalid-credential': 'Incorrect email or password.',
    'auth/wrong-password': 'Incorrect email or password.',
    'auth/user-not-found': 'Incorrect email or password.',
    'auth/email-already-in-use': 'This email already has an account.',
    'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/invalid-email': 'Invalid email address.',
    'permission-denied': 'You do not have permission for this action.'
  };
  return map[code] || e?.message || String(e);
}

// Opens a modal containing a <form>. onSubmit(formData, form) may return false to keep it open.
export function openModal(title, bodyHtml, { onSubmit, submitLabel = 'Save', wide = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <form class="modal ${wide ? 'modal-wide' : ''}" novalidate>
      <div class="modal-head"><h3>${esc(title)}</h3><button type="button" class="icon-btn" data-close aria-label="Close">✕</button></div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-foot">
        <button type="button" class="btn btn-ghost" data-close>Cancel</button>
        ${onSubmit ? `<button type="submit" class="btn btn-primary">${esc(submitLabel)}</button>` : ''}
      </div>
    </form>`;
  const close = () => wrap.remove();
  wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  const form = wrap.querySelector('form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const keep = await onSubmit(new FormData(form), form);
      if (keep !== false) close();
    } catch (err) {
      console.error(err);
      toast(errMsg(err), 'err');
    } finally { btn.disabled = false; }
  });
  document.body.appendChild(wrap);
  form.querySelector('input,select,textarea')?.focus();
  return { el: wrap, form, close };
}

export function confirmBox(message) {
  return new Promise(resolve => {
    openModal('Please confirm', `<p>${esc(message)}</p>`, {
      submitLabel: 'Confirm', onSubmit: () => resolve(true)
    }).el.addEventListener('click', e => {
      if (e.target === e.currentTarget || e.target.closest('[data-close]')) resolve(false); // Cancel, ✕ or click outside
    });
  });
}

export function options(map, selected) {
  return Object.entries(map).map(([v, l]) =>
    `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(l)}</option>`).join('');
}

export function downloadText(filename, text, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob(['﻿' + text], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
