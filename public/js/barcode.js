// Code 128 (set B) barcode as SVG – readable by any USB barcode scanner.
const W = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112').split(' ');

// Only printable ASCII (32–126) can be encoded in set B; other characters are dropped.
export function code128(text) {
  const chars = [...String(text ?? '')].map(c => c.charCodeAt(0) - 32).filter(v => v >= 0 && v <= 94);
  if (!chars.length) return null;
  const codes = [104, ...chars];
  codes.push(codes.reduce((s, v, i) => (s + v * (i || 1)) % 103, 0), 106);
  return codes.map(c => W[c]).join('');
}

// SVG with bars only (the text is printed separately so it can use the card's font).
export function barcodeSvg(text, { height = 30, cls = '' } = {}) {
  const pattern = code128(text);
  if (!pattern) return '';
  let x = 10, rects = ''; // 10-module quiet zone on each side
  [...pattern].forEach((w, i) => { const n = Number(w); if (i % 2 === 0) rects += `<rect x="${x}" y="0" width="${n}" height="${height}"/>`; x += n; });
  return `<svg class="${cls}" viewBox="0 0 ${x + 10} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges" fill="#000" aria-label="${String(text).replace(/[<>"&]/g, '')}">${rects}</svg>`;
}
