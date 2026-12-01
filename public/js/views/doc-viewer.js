// In-app document viewer for HR documents: PDF, images, Excel/CSV, Word (.docx) and text are shown inside
// the system; other types offer a download. Files are read from Firestore chunks (see documents.js).
import { db, getDocs, collection } from '../firebase.js';
import { $, esc, toast, fmtDate, fmtSize, errMsg } from '../ui.js';
import { DOC_CATEGORIES } from '../defaults.js';
import { loadXLSX } from './staff-import.js';

const MAX_ROWS = 1000;

export async function fetchBlob(d) {
  const s = await getDocs(collection(db, 'documents', d.id, 'chunks'));
  const parts = s.docs.map(x => x.data()).sort((a, b) => a.i - b.i).map(x => x.data.toUint8Array());
  if (parts.length !== d.chunkCount) throw new Error('File is incomplete (upload may have failed).');
  return new Blob(parts, { type: mimeOf(d) });
}

const ext = d => (d.fileName || '').toLowerCase().split('.').pop();
function mimeOf(d) {
  const e = ext(d);
  const map = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    bmp: 'image/bmp', svg: 'image/svg+xml', txt: 'text/plain', csv: 'text/csv' };
  return map[e] || d.mimeType || 'application/octet-stream';
}
export function kindOf(d) {
  const e = ext(d), m = (d.mimeType || '').toLowerCase();
  if (e === 'pdf' || m === 'application/pdf') return 'pdf';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(e) || m.startsWith('image/')) return 'image';
  if (['xlsx', 'xls', 'xlsm', 'csv', 'ods'].includes(e) || m.includes('spreadsheet') || m.includes('excel')) return 'sheet';
  if (e === 'docx' || m.includes('wordprocessingml')) return 'word';
  if (['txt', 'md', 'log', 'json'].includes(e) || m.startsWith('text/')) return 'text';
  return 'other';
}
export const viewable = d => kindOf(d) !== 'other';

export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// PDF.js (Mozilla) renders PDFs on canvases, so they show on every device – including phones,
// where browsers cannot display a PDF inside a page.
let pdfjsPromise;
const loadPdfjs = () => pdfjsPromise ??= import('/vendor/pdfjs/pdf.min.mjs').then(m => {
  m.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs'; return m;
}).catch(e => { pdfjsPromise = null; throw e; });
const MAX_PAGES = 60;

async function showPdf(body, blob, isCurrent) {
  const pdfjs = await loadPdfjs();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
  let zoom = 1;
  body.classList.add('viewer-pdfjs');
  body.innerHTML = `<div class="pdf-bar"><button class="btn btn-sm" data-z="-1" title="Zoom out">−</button>
    <span class="pdf-zoom">100%</span><button class="btn btn-sm" data-z="1" title="Zoom in">+</button>
    <span class="muted small">${pdf.numPages} <span>pages</span></span></div><div class="pdf-pages"></div>`;
  const pages = body.querySelector('.pdf-pages');
  const draw = async () => {
    pages.innerHTML = '';
    body.querySelector('.pdf-zoom').textContent = Math.round(zoom * 100) + '%';
    const width = Math.max(320, pages.clientWidth - 32);
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
      if (!isCurrent()) return;
      const page = await pdf.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(width / base.width, 2) * zoom, dpr = window.devicePixelRatio || 1;
      const vp = page.getViewport({ scale: scale * dpr });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      c.style.width = vp.width / dpr + 'px'; c.style.height = vp.height / dpr + 'px';
      c.className = 'pdf-page';
      pages.appendChild(c);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    }
    if (pdf.numPages > MAX_PAGES) pages.insertAdjacentHTML('beforeend', `<p class="muted"><span>Only the first pages are shown – download the file to see all</span> (${pdf.numPages}).</p>`);
  };
  body.querySelector('.pdf-bar').onclick = e => {
    const z = e.target.closest('[data-z]'); if (!z) return;
    zoom = Math.min(3, Math.max(0.5, zoom + Number(z.dataset.z) * 0.25)); draw();
  };
  await draw();
}

let mammothPromise;
function loadMammoth() {
  if (window.mammoth) return Promise.resolve(window.mammoth);
  return mammothPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vendor/mammoth-1.13.0.browser.min.js';
    s.onload = () => resolve(window.mammoth);
    s.onerror = () => { mammothPromise = null; reject(new Error('Could not load the Word viewer.')); };
    document.head.appendChild(s);
  });
}

// Shows untrusted HTML (from a Word file) in a sandboxed frame: no scripts, no access to the app.
const sandboxed = (html, css = '') => `<iframe class="viewer-doc" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc="${esc(`<!doctype html><html><head><meta charset="utf-8">
  <base target="_blank"><style>body{font-family:system-ui,"Noto Sans Khmer",sans-serif;max-width:820px;margin:24px auto;padding:0 24px;line-height:1.55;color:#1d2433}
  table{border-collapse:collapse}td,th{border:1px solid #ccd;padding:4px 8px}img{max-width:100%}${css}</style></head><body>${html}</body></html>`)}"></iframe>`;

/**
 * Opens the viewer. list = documents shown on the page (for ◀ ▶), d = the one to open.
 */
export function openViewer(d, list = [d]) {
  let idx = Math.max(0, list.findIndex(x => x.id === d.id));
  let url = null, blob = null;
  const wrap = document.createElement('div');
  wrap.className = 'viewer-backdrop';
  wrap.innerHTML = `<div class="viewer" role="dialog" aria-modal="true">
    <div class="viewer-head">
      <div class="viewer-title"><b id="v-title"></b><div class="muted small" id="v-meta"></div></div>
      <div class="btn-row">
        ${list.length > 1 ? '<button class="btn btn-sm" id="v-prev" title="Previous">◀</button><button class="btn btn-sm" id="v-next" title="Next">▶</button>' : ''}
        <button class="btn btn-sm" id="v-tab" hidden>↗ Open in new tab</button>
        <button class="btn btn-sm" id="v-print" hidden>🖨 Print</button>
        <button class="btn btn-sm btn-primary" id="v-dl">⬇ Download</button>
        <button class="icon-btn" id="v-close" aria-label="Close">✕</button>
      </div>
    </div>
    <div class="viewer-body" id="v-body"></div>
  </div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('no-scroll');

  const close = () => { if (url) URL.revokeObjectURL(url); wrap.remove(); document.body.classList.remove('no-scroll'); document.removeEventListener('keydown', onKey); };
  const onKey = e => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight' && list.length > 1 && !e.target.closest('input,textarea')) show(idx + 1);
    if (e.key === 'ArrowLeft' && list.length > 1 && !e.target.closest('input,textarea')) show(idx - 1);
  };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
  $('#v-close', wrap).onclick = close;
  $('#v-prev', wrap)?.addEventListener('click', () => show(idx - 1));
  $('#v-next', wrap)?.addEventListener('click', () => show(idx + 1));
  $('#v-dl', wrap).onclick = () => blob && downloadBlob(blob, list[idx].fileName);
  $('#v-tab', wrap).onclick = () => url && window.open(url, '_blank', 'noopener');
  $('#v-print', wrap).onclick = () => {
    const f = $('iframe', wrap);
    if (kindOf(list[idx]) === 'image') {
      const w = window.open('', '_blank'); if (!w) return;
      w.document.write(`<img src="${url}" style="max-width:100%" onload="print()">`); w.document.close();
    } else if (kindOf(list[idx]) === 'pdf') window.open(url, '_blank', 'noopener'); // print from the browser's PDF viewer
    else if (f) { try { f.contentWindow.focus(); f.contentWindow.print(); } catch { window.open(url, '_blank'); } }
  };

  async function show(i) {
    idx = (i + list.length) % list.length;
    const doc = list[idx], kind = kindOf(doc), body = $('#v-body', wrap);
    if (url) { URL.revokeObjectURL(url); url = null; } blob = null;
    $('#v-title', wrap).textContent = doc.title;
    $('#v-meta', wrap).innerHTML = `${esc(doc.fileName)} · ${fmtSize(doc.size || 0)} · <span>${esc(DOC_CATEGORIES[doc.category] || doc.category || '')}</span>`
      + (doc.expiryDate ? ` · <span>Expiry</span> ${fmtDate(doc.expiryDate)}` : '') + (list.length > 1 ? ` · ${idx + 1}/${list.length}` : '');
    $('#v-tab', wrap).hidden = $('#v-print', wrap).hidden = true;
    body.className = 'viewer-body'; body.innerHTML = '<div class="loading">Loading file…</div>';
    body.scrollTop = 0;
    try {
      blob = await fetchBlob(doc);
      if (list[idx] !== doc) return; // user moved on
      url = URL.createObjectURL(blob);
      if (kind === 'pdf') {
        $('#v-tab', wrap).hidden = $('#v-print', wrap).hidden = false;
        try { await showPdf(body, blob, () => list[idx] === doc); }
        catch (e) { // fall back to the browser's own PDF viewer
          console.warn(e);
          body.innerHTML = `<iframe class="viewer-pdf" src="${url}#view=FitH" title="${esc(doc.title)}"></iframe>`;
        }
      } else if (kind === 'image') {
        body.classList.add('viewer-img');
        body.innerHTML = `<img src="${url}" alt="${esc(doc.title)}" title="Click to zoom">`;
        $('img', body).onclick = e => e.target.classList.toggle('zoom');
        $('#v-tab', wrap).hidden = $('#v-print', wrap).hidden = false;
      } else if (kind === 'sheet') {
        await showSheet(body, blob);
      } else if (kind === 'word') {
        const mammoth = await loadMammoth();
        const res = await mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
        body.innerHTML = sandboxed(res.value || '<p><i>(empty document)</i></p>');
      } else if (kind === 'text') {
        const text = await blob.text();
        body.innerHTML = `<pre class="viewer-text">${esc(text.slice(0, 2_000_000))}</pre>`;
      } else {
        body.innerHTML = `<div class="empty viewer-none"><div style="font-size:3rem">📄</div>
          <p><b>Preview is not available for this file type</b> (.${esc(ext(doc))}).</p>
          <p class="muted">Download it to open it on your computer.</p>
          <button class="btn btn-primary" id="v-dl2">⬇ Download</button></div>`;
        $('#v-dl2', body).onclick = () => downloadBlob(blob, doc.fileName);
      }
    } catch (e) {
      body.innerHTML = `<div class="empty"><p class="err-text">Could not show this file: ${esc(errMsg(e))}</p></div>`;
    }
  }

  async function showSheet(body, b) {
    const XLSX = await loadXLSX();
    const wb = XLSX.read(await b.arrayBuffer(), { type: 'array', cellDates: true });
    const tabs = wb.SheetNames;
    body.innerHTML = `${tabs.length > 1 ? `<div class="sheet-tabs">${tabs.map((n, i) => `<button class="btn btn-sm ${i ? '' : 'btn-primary'}" data-sheet="${i}">${esc(n)}</button>`).join('')}</div>` : ''}
      <div class="sheet-wrap" id="sheet"></div>`;
    const draw = i => {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[tabs[i]], { header: 1, defval: '', raw: false, blankrows: false });
      const width = Math.max(1, ...rows.slice(0, MAX_ROWS).map(r => r.length));
      const colName = n => { let s = ''; n++; while (n) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; };
      $('#sheet', body).innerHTML = rows.length ? `<table class="sheet-table"><thead><tr><th></th>${Array.from({ length: width }, (_, c) => `<th>${colName(c)}</th>`).join('')}</tr></thead>
        <tbody>${rows.slice(0, MAX_ROWS).map((r, ri) => `<tr><th>${ri + 1}</th>${Array.from({ length: width }, (_, c) => `<td>${esc(r[c] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>
        ${rows.length > MAX_ROWS ? `<p class="muted small"><span>Showing first 1000 rows</span> (${rows.length})</p>` : ''}` : '<p class="empty">This sheet is empty.</p>';
      body.querySelectorAll('[data-sheet]').forEach(btn => btn.classList.toggle('btn-primary', Number(btn.dataset.sheet) === i));
    };
    body.querySelectorAll('[data-sheet]').forEach(btn => btn.onclick = () => draw(Number(btn.dataset.sheet)));
    draw(0);
  }

  show(idx);
}
