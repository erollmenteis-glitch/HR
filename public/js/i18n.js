// Khmer / English language switch.
// The app is written in English; when Khmer is chosen, a MutationObserver translates every piece of UI text
// as it appears (pages, pop-ups, toasts, placeholders, tooltips) using the dictionary in i18n-km.js.
// Data people type (names, comments, departments they create) is not translated.
import { KM, KM_PATTERNS } from './i18n-km.js';

const KEY = 'hr.lang';
let current = 'en';
try { current = localStorage.getItem(KEY) === 'km' ? 'km' : 'en'; } catch { /* private mode */ }

export const lang = () => current;

// Switch language. beforeReload (optional) saves the choice to the signed-in person's profile.
export async function setLang(l, beforeReload) {
  l = l === 'km' ? 'km' : 'en';
  try { await beforeReload?.(l); } catch (e) { console.warn(e); }
  try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
  if (l !== current) location.reload(); // simplest way to show every screen in the new language
}
export const toggleLang = beforeReload => setLang(current === 'km' ? 'en' : 'km', beforeReload);

// Data typed in two languages (KPI / indicator / criterion names, announcements): field + fieldKm.
export const tl = (o, f = 'title') => (current === 'km' && o?.[f + 'Km']) || o?.[f] || o?.[f + 'Km'] || '';
// Same as tl, as HTML: the Khmer text is marked so the translator leaves it alone; English text can still be
// translated by the dictionary (e.g. the built-in competency names).
const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const tlh = (o, f = 'title') => current === 'km' && o?.[f + 'Km'] ? `<span data-no-i18n>${escH(o[f + 'Km'])}</span>` : escH(o?.[f] || o?.[f + 'Km'] || '');

const missing = new Set();
if (typeof window !== 'undefined') window.__i18nMissing = missing; // used by tests to find untranslated text

// Translate one string. Keeps leading icons/symbols and trailing punctuation around the translated core.
export function t(text) {
  if (current !== 'km' || !text) return text;
  const m = text.match(/^([\s\p{Extended_Pictographic}←-⇿☀-➿️‍+•·–—.]*)([\s\S]*?)([\s:*?….,!\p{Extended_Pictographic}️]*)$/u);
  if (!m) return text;
  const [, pre] = m, post = m[3], core = m[2].replace(/\s+/g, ' ');
  if (!core || !/[A-Za-z]/.test(core)) return text;
  if (KM[core] !== undefined) return pre + KM[core] + post;
  if (KM[core + post.trim()] !== undefined) return pre + KM[core + post.trim()] + (post.match(/\s*$/)?.[0] || '');
  for (const [re, fn] of KM_PATTERNS) {
    const r = (core + post.trim()).match(re) || core.match(re);
    if (r) {
      const out = fn(...r.slice(1).map(x => x ?? ''));
      if (out != null) return pre + out + (r.input === core ? post : (post.match(/\s*$/)?.[0] || ''));
    }
  }
  missing.add(core);
  return text;
}

const ATTRS = ['placeholder', 'title', 'aria-label'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE']); // text inside these is never translated (typed content)
const NO_ATTR = new Set(['SCRIPT', 'STYLE']);                     // placeholders/tooltips of text boxes still are

function translateNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const p = node.parentElement;
    if (!p || SKIP.has(p.tagName) || p.closest('[data-no-i18n]')) return;
    const v = node.nodeValue;
    if (!/[A-Za-z]/.test(v)) return;
    // an <option> without value="" submits its text – keep the original (English) value before translating the label
    if (p.tagName === 'OPTION' && !p.hasAttribute('value')) p.setAttribute('value', p.textContent);
    const out = t(v.trim());
    if (out !== v.trim()) node.nodeValue = v.replace(v.trim(), out);
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE || NO_ATTR.has(node.tagName) || node.closest('[data-no-i18n]')) return;
  for (const a of ATTRS) {
    const v = node.getAttribute(a);
    if (v && /[A-Za-z]/.test(v)) { const out = t(v); if (out !== v) node.setAttribute(a, out); }
  }
  if (node.tagName === 'INPUT' && ['submit', 'button'].includes(node.type) && node.value) node.value = t(node.value);
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = walker.nextNode();
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) translateNode(n);
    else if (!NO_ATTR.has(n.tagName)) for (const a of ATTRS) {
      const v = n.getAttribute(a);
      if (v && /[A-Za-z]/.test(v)) { const out = t(v); if (out !== v) n.setAttribute(a, out); }
    }
    n = walker.nextNode();
  }
}

export function startTranslator() {
  document.documentElement.lang = current;
  if (current !== 'km') return;
  document.documentElement.classList.add('lang-km');
  document.title = t(document.title);
  translateNode(document.body);
  new MutationObserver(muts => {
    for (const m of muts) {
      if (m.type === 'characterData') translateNode(m.target);
      else if (m.type === 'attributes') translateNode(m.target);
      else m.addedNodes.forEach(translateNode);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
