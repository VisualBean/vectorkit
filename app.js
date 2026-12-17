import { potrace, init as potraceInit } from './vendor/potrace.js';

/* ---------------- shared helpers ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const tick = () => new Promise(r => setTimeout(r, 0));
let svgoMod = null;
const getSvgo = async () => (svgoMod ??= await import('./vendor/svgo.js'));
let fflateMod = null;
const getFflate = async () => (fflateMod ??= await import('./vendor/fflate.js'));
const potraceReady = potraceInit();

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 1800);
}
function setStatus(el, msg, state = '') { el.textContent = msg; el.className = 'status' + (state ? ' ' + state : ''); }
const fmtBytes = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
const hex = (r, g, b) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const byteLen = s => new Blob([s]).size;
const svgDataUrl = s => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);

function download(blobOrString, name, type = 'image/svg+xml') {
  const blob = blobOrString instanceof Blob ? blobOrString : new Blob([blobOrString], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function copyText(s) {
  try { await navigator.clipboard.writeText(s); }
  catch {
    const ta = document.createElement('textarea'); ta.value = s; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast('Copied to clipboard');
}
function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => rej(new Error('Could not load image')); i.src = src; });
}
function svgAspect(svg) {
  const m = svg.match(/viewBox\s*=\s*["']\s*([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([-\d.e]+)/i);
  if (m) return { w: +m[3], h: +m[4] };
  const w = svg.match(/<svg[^>]*\swidth\s*=\s*["']([\d.]+)/i), h = svg.match(/<svg[^>]*\sheight\s*=\s*["']([\d.]+)/i);
  return w && h ? { w: +w[1], h: +h[1] } : { w: 1, h: 1 };
}
// draw an svg string into a new canvas of given width (height from aspect)
async function svgToCanvas(svg, width) {
  const { w, h } = svgAspect(svg);
  const W = Math.round(width), H = Math.max(1, Math.round(width * h / w));
  const img = await loadImg(svgDataUrl(svg));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  c.getContext('2d').drawImage(img, 0, 0, W, H);
  return c;
}
const canvasBlob = c => new Promise(r => c.toBlob(r, 'image/png'));

/* ---------------- theme + tabs ---------------- */
const root = document.documentElement;
root.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
$('#themeBtn').onclick = () => { root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'; };

let activeTab = 'vec';
function showTab(id) {
  activeTab = id;
  $$('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === id));
  ['vec', 'clean', 'recolor', 'icons'].forEach(t => $('#tab-' + t).hidden = t !== id);
}
$$('.tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));

// range outputs
const outFmt = { smooth: v => (v / 10).toFixed(1), simplify: v => (v / 10).toFixed(1), pad: v => v + '%', iPad: v => v + '%', iRadius: v => v + '%', rcHue: v => v + '°', rcSat: v => v + '%', olWidth: v => (v / 10).toFixed(1) + '%' };
$$('input[type=range]').forEach(r => {
  const o = $(`output[for=${r.id}]`);
  const upd = () => o && (o.textContent = (outFmt[r.id] || (v => v))(+r.value));
  r.addEventListener('input', upd); upd();
});

function wireDrop(label, input, onFile) {
  input.addEventListener('change', () => input.files[0] && onFile(input.files[0]));
  ['dragenter', 'dragover'].forEach(e => label.addEventListener(e, ev => { ev.preventDefault(); label.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(e => label.addEventListener(e, ev => { ev.preventDefault(); label.classList.remove('over'); }));
  label.addEventListener('drop', ev => { const f = ev.dataTransfer.files[0]; f && onFile(f); });
}

/* ---------------- colour math ---------------- */
const lin = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; lin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
const fLab = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
function rgb2lab(r, g, b, out, o) {
  const R = lin[r], G = lin[g], B = lin[b];
  const x = fLab((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047);
  const y = fLab(R * 0.2126 + G * 0.7152 + B * 0.0722);
  const z = fLab((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  out[o] = 116 * y - 16; out[o + 1] = 500 * (x - y); out[o + 2] = 200 * (y - z);
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// k-means on Lab samples (Float32Array, n*3). returns {centers, mse}
function kmeans(S, n, k, seed = 7) {
  const rnd = mulberry(seed), C = new Float32Array(k * 3), d2 = new Float32Array(n).fill(Infinity);
  let first = Math.floor(rnd() * n); C.set(S.subarray(first * 3, first * 3 + 3), 0);
  for (let c = 1; c < k; c++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const a = S[i * 3] - C[(c - 1) * 3], b = S[i * 3 + 1] - C[(c - 1) * 3 + 1], e = S[i * 3 + 2] - C[(c - 1) * 3 + 2];
      const d = a * a + b * b + e * e; if (d < d2[i]) d2[i] = d; sum += d2[i];
    }
    let r = rnd() * sum, pick = n - 1;
    for (let i = 0; i < n; i++) { r -= d2[i]; if (r <= 0) { pick = i; break; } }
    C.set(S.subarray(pick * 3, pick * 3 + 3), c * 3);
  }
  const lab = new Int32Array(n), acc = new Float64Array(k * 4);
  let mse = 0;
  for (let it = 0; it < 24; it++) {
    acc.fill(0); mse = 0; let moved = 0;
    for (let i = 0; i < n; i++) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < k; c++) {
        const a = S[i * 3] - C[c * 3], b = S[i * 3 + 1] - C[c * 3 + 1], e = S[i * 3 + 2] - C[c * 3 + 2];
        const d = a * a + b * b + e * e; if (d < bd) { bd = d; best = c; }
      }
      if (lab[i] !== best) { moved++; lab[i] = best; }
      mse += bd; acc[best * 4] += S[i * 3]; acc[best * 4 + 1] += S[i * 3 + 1]; acc[best * 4 + 2] += S[i * 3 + 2]; acc[best * 4 + 3]++;
    }
    for (let c = 0; c < k; c++) if (acc[c * 4 + 3]) { C[c * 3] = acc[c * 4] / acc[c * 4 + 3]; C[c * 3 + 1] = acc[c * 4 + 1] / acc[c * 4 + 3]; C[c * 3 + 2] = acc[c * 4 + 2] / acc[c * 4 + 3]; }
    if (it > 0 && moved === 0) break;
  }
  return { centers: C, mse: mse / n, labels: lab };
}

/* ======================================================
   VECTORIZE
   ====================================================== */
const V = {
  src: null,          // {canvas, W, H, name}
  analysis: null,     // palette / labels
  layers: [],         // {key, color, rgb, d, transform, count, hidden}
  overrides: {},      // key -> hex
  excluded: new Set(),// keys removed by user
  svg: '', bbox: null, bg: null, running: 0,
};
const vStatus = $('#vecStatus');

wireDrop($('#vecDrop'), $('#vecFile'), f => loadVecFile(f));

async function loadVecFile(file) {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    if (file.type === 'image/svg+xml') { showTab('clean'); return loadCleanText(await file.text()); }
    return toast('Please choose a PNG, JPG or WebP image');
  }
  try {
    const bmp = await createImageBitmap(file);
    const MAX = 1200, sc = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
    const W = Math.max(1, Math.round(bmp.width * sc)), H = Math.max(1, Math.round(bmp.height * sc));
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bmp, 0, 0, W, H);
    V.src = { canvas: c, W, H, name: file.name.replace(/\.[^.]+$/, '') || 'image', ow: bmp.width, oh: bmp.height };
    V.overrides = {}; V.excluded = new Set(); V.analysis = null;
    const wrap = $('#srcWrap'); wrap.innerHTML = '';
    const im = new Image(); im.alt = 'Original image'; im.src = c.toDataURL(); wrap.appendChild(im);
    runVectorize();
  } catch (e) { console.error(e); toast('Could not read that image'); }
}

// ---- step 1: analyse (background + palette + labels)
function analyse() {
  const { canvas, W, H } = V.src, N = W * H;
  const px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const LAB = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) rgb2lab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2], LAB, i * 3);

  // border pixels -> background
  const border = [];
  for (let x = 0; x < W; x++) { border.push(x, (H - 1) * W + x); }
  for (let y = 0; y < H; y++) { border.push(y * W, y * W + W - 1); }
  const transpBorder = border.filter(i => px[i * 4 + 3] < 250).length / border.length;
  const alphaMode = transpBorder > 0.2;
  let bg = null;
  if (!alphaMode) {
    const ch = [[], [], []]; border.forEach(i => { ch[0].push(px[i * 4]); ch[1].push(px[i * 4 + 1]); ch[2].push(px[i * 4 + 2]); });
    const med = a => a.sort((p, q) => p - q)[a.length >> 1];
    const rgb = ch.map(med), lab = new Float32Array(3); rgb2lab(rgb[0], rgb[1], rgb[2], lab, 0);
    // share of border close to median: if low, background is not uniform
    let close = 0; border.forEach(i => { const a = LAB[i * 3] - lab[0], b = LAB[i * 3 + 1] - lab[1], c = LAB[i * 3 + 2] - lab[2]; if (a * a + b * b + c * c < 100) close++; });
    bg = { rgb, lab, uniform: close / border.length };
  }
  return { px, LAB, alphaMode, bg, W, H, N };
}

function paletteFor(A, opts) {
  const { px, LAB, alphaMode, bg, W, H, N } = A;
  const tol2 = opts.bgTol * opts.bgTol;
  const isBg = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (alphaMode) isBg[i] = px[i * 4 + 3] < 128 ? 1 : 0;
    else if (opts.rmBg) { const a = LAB[i * 3] - bg.lab[0], b = LAB[i * 3 + 1] - bg.lab[1], c = LAB[i * 3 + 2] - bg.lab[2]; isBg[i] = a * a + b * b + c * c < tol2 ? 1 : 0; }
  }
  // samples: "solid" pixels (similar to 4 neighbours) to avoid anti-alias blends
  const step = Math.max(1, Math.floor(Math.sqrt(N / 60000)));
  const samp = [];
  const near = (i, j) => { const a = LAB[i * 3] - LAB[j * 3], b = LAB[i * 3 + 1] - LAB[j * 3 + 1], c = LAB[i * 3 + 2] - LAB[j * 3 + 2]; return a * a + b * b + c * c < 36; };
  for (let y = 1; y < H - 1; y += step) for (let x = 1; x < W - 1; x += step) {
    const i = y * W + x; if (isBg[i] || px[i * 4 + 3] < 200) continue;
    if (near(i, i - 1) && near(i, i + 1) && near(i, i - W) && near(i, i + W)) samp.push(i);
  }
  if (samp.length < 50) for (let i = 0; i < N; i += step) if (!isBg[i] && px[i * 4 + 3] >= 128) samp.push(i);
  if (!samp.length) return { isBg, centers: [], labels: null };
  const n = samp.length, S = new Float32Array(n * 3);
  samp.forEach((i, j) => { S[j * 3] = LAB[i * 3]; S[j * 3 + 1] = LAB[i * 3 + 1]; S[j * 3 + 2] = LAB[i * 3 + 2]; });

  let res;
  if (opts.k === 'auto') {
    let prev = null, first = null;
    for (let k = 1; k <= 8 && k <= n; k++) {
      const r = kmeans(S, n, k);
      if (k === 1) first = r.mse;
      if (r.mse < 30) { res = r; break; }
      if (prev && prev.mse - r.mse < 0.03 * first) { res = prev; break; }
      prev = r; res = r;
    }
  } else res = kmeans(S, n, Math.min(+opts.k, n));

  // merge near-identical centres and compute display colours as mean RGB of members
  let centers = [];
  for (let c = 0; c < res.centers.length / 3; c++) {
    const L = [res.centers[c * 3], res.centers[c * 3 + 1], res.centers[c * 3 + 2]];
    if (centers.some(o => (o.lab[0] - L[0]) ** 2 + (o.lab[1] - L[1]) ** 2 + (o.lab[2] - L[2]) ** 2 < 25)) continue;
    centers.push({ lab: L, sum: [0, 0, 0], cnt: 0 });
  }
  samp.forEach((i, j) => {
    let best = 0, bd = Infinity;
    centers.forEach((c, ci) => { const d = (S[j * 3] - c.lab[0]) ** 2 + (S[j * 3 + 1] - c.lab[1]) ** 2 + (S[j * 3 + 2] - c.lab[2]) ** 2; if (d < bd) { bd = d; best = ci; } });
    const c = centers[best]; c.sum[0] += px[i * 4]; c.sum[1] += px[i * 4 + 1]; c.sum[2] += px[i * 4 + 2]; c.cnt++;
  });
  centers = centers.filter(c => c.cnt).map(c => {
    const rgb = c.sum.map(v => v / c.cnt), h = hex(...rgb);
    return { lab: c.lab, rgb: rgb.map(Math.round), hex: h, key: h };
  });
  return { isBg, centers };
}

function assign(A, P) {
  const { LAB, N } = A, labels = new Int16Array(N).fill(-1), counts = new Array(P.centers.length).fill(0);
  const C = P.centers;
  for (let i = 0; i < N; i++) {
    if (P.isBg[i]) continue;
    let best = -1, bd = Infinity;
    for (let c = 0; c < C.length; c++) {
      const a = LAB[i * 3] - C[c].lab[0], b = LAB[i * 3 + 1] - C[c].lab[1], e = LAB[i * 3 + 2] - C[c].lab[2];
      const d = a * a + b * b + e * e; if (d < bd) { bd = d; best = c; }
    }
    labels[i] = best; if (best >= 0) counts[best]++;
  }
  return { labels, counts };
}

// coverage mask for a set of palette indices, with sub-pixel edge estimate against the background
function coverage(A, P, labels, set) {
  const { px, N, alphaMode, bg } = A, cov = new Float32Array(N);
  const C = P.centers;
  for (let i = 0; i < N; i++) {
    const l = labels[i];
    if (alphaMode) {
      if (l >= 0 && set.has(l)) cov[i] = px[i * 4 + 3] / 255;
      continue;
    }
    // nearest colour for bg pixels too (for edge alpha)
    let ci = l;
    if (ci < 0) {
      let bd = Infinity;
      for (let c = 0; c < C.length; c++) { const a = A.LAB[i * 3] - C[c].lab[0], b = A.LAB[i * 3 + 1] - C[c].lab[1], e = A.LAB[i * 3 + 2] - C[c].lab[2]; const d = a * a + b * b + e * e; if (d < bd) { bd = d; ci = c; } }
    }
    if (ci < 0 || !set.has(ci)) continue;
    const c = C[ci].rgb, b = bg.rgb;
    const dr = c[0] - b[0], dg = c[1] - b[1], db = c[2] - b[2], den = dr * dr + dg * dg + db * db;
    let t = den > 0 ? ((px[i * 4] - b[0]) * dr + (px[i * 4 + 1] - b[1]) * dg + (px[i * 4 + 2] - b[2]) * db) / den : 1;
    t = Math.max(0, Math.min(1, t));
    cov[i] = l >= 0 ? Math.max(0.5, t) : Math.min(0.49, t);
  }
  return cov;
}

function erode(c, W, H) {
  const o = new Float32Array(c.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let m = 1;
    for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= H) { m = 0; break; } for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; const v = xx < 0 || xx >= W ? 0 : c[yy * W + xx]; if (v < m) m = v; } }
    o[y * W + x] = m;
  }
  return o;
}
async function traceMask(cov, W, H, s, opts) {
  const small = document.createElement('canvas'); small.width = W; small.height = H;
  const sctx = small.getContext('2d'), id = sctx.createImageData(W, H);
  for (let i = 0; i < W * H; i++) { const v = 255 - Math.round(cov[i] * 255); id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
  sctx.putImageData(id, 0, 0);
  const BW = Math.round(W * s), BH = Math.round(H * s);
  const big = document.createElement('canvas'); big.width = BW; big.height = BH;
  const bctx = big.getContext('2d', { willReadFrequently: true });
  bctx.imageSmoothingEnabled = true; bctx.imageSmoothingQuality = 'high';
  bctx.filter = `blur(${(s * 0.45).toFixed(2)}px)`;
  bctx.fillStyle = '#fff'; bctx.fillRect(0, 0, BW, BH);
  bctx.drawImage(small, 0, 0, BW, BH);
  bctx.filter = 'none';
  const bd = bctx.getImageData(0, 0, BW, BH), d = bd.data;
  for (let i = 0; i < d.length; i += 4) { const v = d[i] < 128 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
  bctx.putImageData(bd, 0, 0);
  const paths = await potrace(big, {
    turdsize: Math.round(opts.speckle * s * s), turnpolicy: 4, alphamax: opts.smooth, opticurve: opts.simplify > 0 ? 1 : 0,
    opttolerance: Math.max(0.05, opts.simplify), pathonly: true, extractcolors: false, posterizelevel: 1, posterizationalgorithm: 0,
  });
  return { d: paths.join(' ').trim(), BH };
}

function readOpts() {
  return {
    k: $('#kSel').value, rmBg: $('#rmBg').checked, bgTol: +$('#bgTol').value,
    smooth: +$('#smooth').value / 10, speckle: +$('#speckle').value, simplify: +$('#simplify').value / 10,
    quality: +$('#quality').value, crop: $('#crop').checked, pad: +$('#pad').value / 100, optimize: $('#optimize').checked,
  };
}

async function optimizeLayer(d, transform, W, H, prec) {
  const { optimize } = await getSvgo();
  const src = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><path transform="${transform}" d="${d}"/></svg>`;
  const out = optimize(src, { multipass: true, floatPrecision: prec, plugins: [{ name: 'preset-default', params: { overrides: { mergePaths: false } } }] }).data;
  const m = out.match(/<path([^>]*)\/>/);
  if (!m) return { d, transform };
  const dd = m[1].match(/\sd="([^"]*)"/), tt = m[1].match(/\stransform="([^"]*)"/);
  return { d: dd ? dd[1] : d, transform: tt ? tt[1] : '' };
}

async function runVectorize() {
  if (!V.src) return;
  const run = ++V.running;
  const opts = readOpts();
  const t0 = performance.now();
  setStatus(vStatus, 'Analysing colours…', 'busy');
  await tick(); await potraceReady;
  if (!V.analysis) V.analysis = analyse();
  const A = V.analysis, { W, H } = A;

  // background info
  const info = $('#bgInfo');
  if (A.alphaMode) info.textContent = 'Image already has transparency';
  else info.innerHTML = `Detected <span style="display:inline-block;width:10px;height:10px;border:1px solid var(--line-strong);vertical-align:-1px;background:${hex(...A.bg.rgb)}"></span> ${hex(...A.bg.rgb)}${A.bg.uniform < 0.6 ? ' · uneven edges' : ''}`;
  $('#bgTol').disabled = A.alphaMode || !opts.rmBg;

  const P = paletteFor(A, opts);
  // user-removed colours become background
  const keep = P.centers.map((c, i) => !V.excluded.has(c.key));
  const live = { isBg: P.isBg, centers: P.centers };
  const { labels, counts } = assign(A, live);
  if (run !== V.running) return;
  // treat excluded colours as background
  if (V.excluded.size) for (let i = 0; i < labels.length; i++) if (labels[i] >= 0 && !keep[labels[i]]) labels[i] = -1;

  const order = P.centers.map((c, i) => i).filter(i => keep[i] && counts[i] > 0).sort((a, b) => counts[b] - counts[a]);
  const s = Math.min(Math.max(opts.quality, Math.ceil(1600 / Math.max(W, H))), Math.sqrt(9e6 / (W * H)));
  const layers = [];
  for (let li = 0; li < order.length; li++) {
    if (run !== V.running) return;
    setStatus(vStatus, `Tracing colour ${li + 1} of ${order.length}…`, 'busy'); await tick();
    // stacked: each layer also fills (an eroded copy of) the colours above it -> no gaps, and no dark fringe at outer edges
    const cov = coverage(A, live, labels, new Set([order[li]]));
    if (li < order.length - 1) {
      const above = erode(coverage(A, live, labels, new Set(order.slice(li + 1))), W, H);
      for (let i = 0; i < cov.length; i++) if (above[i] > cov[i]) cov[i] = above[i];
    }
    const { d, BH } = await traceMask(cov, W, H, s, opts);
    if (!d) continue;
    const k = 0.1 / s;
    let layer = { key: P.centers[order[li]].key, rgb: P.centers[order[li]].rgb, count: counts[order[li]], d, transform: `matrix(${k} 0 0 ${-k} 0 ${BH / s})` };
    if (opts.optimize) {
      setStatus(vStatus, `Optimising colour ${li + 1}…`, 'busy'); await tick();
      try { Object.assign(layer, await optimizeLayer(d, layer.transform, W, H, Math.max(W, H) > 600 ? 1 : 2)); } catch (e) { console.warn('svgo', e); }
    }
    layers.push(layer);
  }
  if (run !== V.running) return;

  // bounding box of artwork
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (labels[y * W + x] >= 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  let bbox = [0, 0, W, H];
  if (opts.crop && x1 >= 0) {
    const p = Math.round(Math.max(x1 - x0, y1 - y0) * opts.pad);
    bbox = [x0 - p, y0 - p, x1 - x0 + 1 + 2 * p, y1 - y0 + 1 + 2 * p];
  }
  V.layers = layers; V.bbox = bbox; V.bg = (!opts.rmBg && !A.alphaMode) ? hex(...A.bg.rgb) : null;
  V.allCenters = P.centers.map((c, i) => ({ ...c, count: counts[i] }));
  renderPalette();
  assemble();
  const ms = Math.round(performance.now() - t0);
  setStatus(vStatus, `Done in ${ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s'}`, 'ok');
}

function assemble() {
  const [x, y, w, h] = V.bbox, r = v => +v.toFixed(2);
  let body = '';
  if (V.bg) body += `<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" fill="${V.overrides.__bg || V.bg}"/>`;
  for (const L of V.layers) {
    const fill = V.overrides[L.key] || hex(...L.rgb);
    body += `<path fill="${fill}"${L.transform ? ` transform="${L.transform}"` : ''} d="${L.d}"/>`;
  }
  V.svg = `<svg xmlns="http://www.w3.org/2000/svg" data-vk-stacked="1" viewBox="${r(x)} ${r(y)} ${r(w)} ${r(h)}" width="${Math.round(w)}" height="${Math.round(h)}">${body}</svg>`;
  const wrap = $('#outWrap'); wrap.innerHTML = '';
  if (!V.layers.length && !V.bg) { wrap.innerHTML = '<div class="empty">Nothing left to trace — try a lower tolerance or restore a colour</div>'; }
  else { const im = new Image(); im.alt = 'Vectorized result'; im.src = svgDataUrl(V.svg); wrap.appendChild(im); }
  $('#vecStats').textContent = `${V.layers.length} layer${V.layers.length === 1 ? '' : 's'} · ${fmtBytes(byteLen(V.svg))}`;
  ['dlSvg', 'copySvg', 'dlPng', 'toIcons', 'toClean', 'toRecolor'].forEach(id => $('#' + id).disabled = !V.layers.length);
}

function renderPalette() {
  const el = $('#palette'); el.innerHTML = '';
  const total = V.allCenters.reduce((a, c) => a + (V.excluded.has(c.key) ? 0 : c.count), 0) || 1;
  for (const c of V.allCenters.sort((a, b) => b.count - a.count)) {
    const off = V.excluded.has(c.key);
    const sw = document.createElement('div'); sw.className = 'swatch' + (off ? ' off' : '');
    const val = V.overrides[c.key] || c.hex;
    sw.innerHTML = `<input type="color" value="${val}" aria-label="Colour ${val}" ${off ? 'disabled' : ''}><span class="hx">${val}</span>${off ? '' : `<span class="pct">${Math.round(c.count / total * 100)}%</span>`}<button title="${off ? 'Restore colour' : 'Remove this colour (treat as background)'}" aria-label="${off ? 'Restore' : 'Remove'} colour">${off ? '↺' : '×'}</button>`;
    const inp = sw.querySelector('input');
    inp.addEventListener('input', () => { V.overrides[c.key] = inp.value; sw.querySelector('.hx').textContent = inp.value; assemble(); });
    sw.querySelector('button').onclick = () => { off ? V.excluded.delete(c.key) : V.excluded.add(c.key); runVectorize(); };
    el.appendChild(sw);
  }
  if (V.bg) {
    const sw = document.createElement('div'); sw.className = 'swatch';
    const val = V.overrides.__bg || V.bg;
    sw.innerHTML = `<input type="color" value="${val}" aria-label="Background colour"><span class="hx">${val}</span><span class="pct">bg</span>`;
    const inp = sw.querySelector('input');
    inp.addEventListener('input', () => { V.overrides.__bg = inp.value; sw.querySelector('.hx').textContent = inp.value; assemble(); });
    el.appendChild(sw);
  }
}

let debounce;
['kSel', 'rmBg', 'bgTol', 'smooth', 'speckle', 'simplify', 'quality', 'crop', 'pad', 'optimize'].forEach(id => {
  const el = $('#' + id);
  el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
    if (id === 'kSel' || id === 'rmBg' || id === 'bgTol') { V.excluded = new Set(); }
    clearTimeout(debounce); debounce = setTimeout(runVectorize, el.type === 'range' ? 300 : 0);
  });
});

$$('[data-bg]').forEach(b => b.onclick = () => {
  $$('[data-bg]').forEach(x => x.setAttribute('aria-pressed', x === b));
  ['#srcWrap', '#outWrap'].forEach(s => $(s).className = 'canvas-wrap bg-' + b.dataset.bg);
});
$$('[data-view]').forEach(b => b.onclick = () => {
  $$('[data-view]').forEach(x => x.setAttribute('aria-pressed', x === b));
  $('#vecStage').dataset.view = b.dataset.view;
});

$('#dlSvg').onclick = () => download(V.svg, V.src.name + '.svg');
$('#copySvg').onclick = () => copyText(V.svg);
$('#dlPng').onclick = async () => { const c = await svgToCanvas(V.svg, +$('#pngSize').value); download(await canvasBlob(c), `${V.src.name}-${c.width}.png`, 'image/png'); };
$('#toIcons').onclick = () => { showTab('icons'); setIconSource({ svg: V.svg, name: V.src.name }); };
$('#toRecolor').onclick = () => { showTab('recolor'); setRecolorSource(V.svg, V.src.name); };
$('#toClean').onclick = () => { showTab('clean'); loadCleanText(V.svg); };

/* ======================================================
   CLEAN SVG
   ====================================================== */
const cIn = $('#cIn'), cOut = $('#cOut'), cStatus = $('#cleanStatus');
let cleanResult = '';
wireDrop($('#cleanDrop'), $('#cleanFile'), async f => loadCleanText(await f.text()));
function loadCleanText(t) { cIn.value = t; runClean(); }
let cDeb;
cIn.addEventListener('input', () => { clearTimeout(cDeb); cDeb = setTimeout(runClean, 350); });
['cOpt', 'cSafe', 'cIds', 'cCrop', 'cDims', 'cPrec'].forEach(id => $('#' + id).addEventListener(id === 'cPrec' ? 'input' : 'change', () => { clearTimeout(cDeb); cDeb = setTimeout(runClean, 150); }));

async function runClean() {
  const src = cIn.value.trim();
  $('#cInSize').textContent = src ? fmtBytes(byteLen(src)) : '';
  if (!src) { cOut.value = ''; $('#cPrev').innerHTML = '<div class="empty">Preview</div>'; $('#cleanReport').innerHTML = ''; setStatus(cStatus, 'Paste or drop an SVG'); return toggleClean(false); }
  setStatus(cStatus, 'Cleaning…', 'busy');
  const rep = [];
  try {
    const doc = new DOMParser().parseFromString(src, 'image/svg+xml');
    if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') throw new Error('Not valid SVG markup');
    const svg = doc.documentElement;

    if ($('#cSafe').checked) {
      let n = 0;
      doc.querySelectorAll('script,foreignObject,iframe,embed,object').forEach(e => { e.remove(); n++; });
      doc.querySelectorAll('*').forEach(e => {
        for (const a of [...e.attributes]) {
          const name = a.name.toLowerCase(), v = a.value.trim().toLowerCase();
          if (name.startsWith('on')) { e.removeAttribute(a.name); n++; continue; }
          if ((name === 'href' || name === 'xlink:href') && !(v.startsWith('#') || v.startsWith('data:image/png') || v.startsWith('data:image/jpeg') || v.startsWith('data:image/webp') || v.startsWith('data:image/gif'))) { e.removeAttribute(a.name); n++; continue; }
          if (v.includes('javascript:')) { e.removeAttribute(a.name); n++; continue; }
          if (name === 'style' && /url\(\s*['"]?(?!#)/i.test(a.value)) { e.setAttribute('style', a.value.replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, 'none')); n++; }
        }
      });
      doc.querySelectorAll('style').forEach(s => {
        const t = s.textContent, c2 = t.replace(/@import[^;]*;?/gi, '').replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, 'none');
        if (c2 !== t) { s.textContent = c2; n++; }
      });
      rep.push(['Unsafe items removed', n]);
    }
    if ($('#cIds').checked) {
      const seen = new Map(); let n = 0;
      doc.querySelectorAll('[id]').forEach(e => {
        const id = e.id; if (!seen.has(id)) { seen.set(id, 1); return; }
        let k = seen.get(id) + 1; while (seen.has(`${id}-${k}`)) k++;
        seen.set(id, k); e.id = `${id}-${k}`; seen.set(e.id, 1); n++;
      });
      rep.push(['Duplicate IDs renamed', n]);
    }
    // ensure viewBox
    if (!svg.getAttribute('viewBox')) {
      const w = parseFloat(svg.getAttribute('width')), h = parseFloat(svg.getAttribute('height'));
      if (w && h) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    }
    if ($('#cCrop').checked) {
      const host = document.createElement('div'); host.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden;width:1000px;height:1000px';
      document.body.appendChild(host);
      const live = document.importNode(svg, true); live.querySelectorAll('script').forEach(s => s.remove());
      for (const a of [...live.querySelectorAll('*'), live]) for (const at of [...a.attributes]) if (at.name.toLowerCase().startsWith('on')) a.removeAttribute(at.name);
      live.setAttribute('width', '1000'); live.setAttribute('height', '1000');
      host.appendChild(live);
      try {
        const b = live.getBBox();
        if (b.width > 0 && b.height > 0) {
          const r = v => +v.toFixed(3);
          const before = svg.getAttribute('viewBox');
          svg.setAttribute('viewBox', `${r(b.x)} ${r(b.y)} ${r(b.width)} ${r(b.height)}`);
          if (svg.hasAttribute('width') && svg.hasAttribute('height')) { svg.setAttribute('width', r(b.width)); svg.setAttribute('height', r(b.height)); }
          rep.push(['viewBox', before === svg.getAttribute('viewBox') ? 'already tight' : svg.getAttribute('viewBox')]);
        }
      } catch { rep.push(['viewBox', 'could not measure']); }
      host.remove();
    }
    if ($('#cDims').checked) { svg.removeAttribute('width'); svg.removeAttribute('height'); }
    let out = new XMLSerializer().serializeToString(doc);
    if ($('#cOpt').checked) {
      const { optimize } = await getSvgo();
      const p = +$('#cPrec').value;
      out = optimize(out, { multipass: true, floatPrecision: p, plugins: [{ name: 'preset-default', params: { overrides: { cleanupIds: { minify: false } } } }] }).data;
    }
    cleanResult = out; cOut.value = out;
    const a = byteLen(src), b = byteLen(out);
    $('#cOutSize').textContent = `${fmtBytes(b)} · ${a ? Math.round((1 - b / a) * 100) : 0}% smaller`;
    // preview via <img> so nothing inside the SVG can execute
    const im = new Image(); im.alt = 'Cleaned SVG preview'; im.src = svgDataUrl(out);
    $('#cPrev').innerHTML = ''; $('#cPrev').appendChild(im);
    $('#cleanReport').innerHTML = rep.map(([k, v]) => `<div>${k}: <b>${v}</b></div>`).join('');
    setStatus(cStatus, 'Clean', 'ok'); toggleClean(true);
  } catch (e) {
    cleanResult = ''; cOut.value = ''; setStatus(cStatus, e.message || 'Could not process SVG'); toggleClean(false);
  }
}
function toggleClean(on) { ['cDl', 'cCopy', 'cToIcons', 'cToRecolor'].forEach(id => $('#' + id).disabled = !on); }
$('#cDl').onclick = () => download(cleanResult, 'clean.svg');
$('#cCopy').onclick = () => copyText(cleanResult);
$('#cToRecolor').onclick = () => { showTab('recolor'); setRecolorSource(cleanResult, 'clean'); };
$('#cToIcons').onclick = () => { showTab('icons'); setIconSource({ svg: cleanResult, name: 'icon' }); };

/* ======================================================
   ICON SET
   ====================================================== */
const I = { src: null, files: null };
const iStatus = $('#icoStatus');
wireDrop($('#icoDrop'), $('#icoFile'), async f => {
  if (f.type === 'image/svg+xml' || f.name.endsWith('.svg')) setIconSource({ svg: await f.text(), name: f.name.replace(/\.svg$/, '') });
  else { const bmp = await createImageBitmap(f); setIconSource({ bmp, name: f.name.replace(/\.[^.]+$/, '') }); }
});
async function setIconSource(s) {
  I.src = s;
  if (s.svg) { I.src.img = await loadImg(svgDataUrl(s.svg)); I.src.aspect = svgAspect(s.svg); }
  else { I.src.img = s.bmp; I.src.aspect = { w: s.bmp.width, h: s.bmp.height }; }
  runIcons();
}
['iPad', 'iBg', 'iBgFav', 'iRadius', 'iName', 'iTheme'].forEach(id => $('#' + id).addEventListener('input', () => { clearTimeout(runIcons._t); runIcons._t = setTimeout(runIcons, 120); }));

function drawIcon(size, { pad, tile, radius, bg }) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  if (tile) {
    const r = size * radius;
    x.fillStyle = bg; x.beginPath(); x.roundRect ? x.roundRect(0, 0, size, size, r) : x.rect(0, 0, size, size); x.fill();
  }
  const inner = size * (1 - 2 * pad), { w, h } = I.src.aspect, k = inner / Math.max(w, h);
  const dw = w * k, dh = h * k;
  x.drawImage(I.src.img, (size - dw) / 2, (size - dh) / 2, dw, dh);
  return c;
}
function buildIco(pngs) { // pngs: [{size, bytes:Uint8Array}]
  const head = 6 + 16 * pngs.length, total = head + pngs.reduce((a, p) => a + p.bytes.length, 0);
  const buf = new Uint8Array(total), dv = new DataView(buf.buffer);
  dv.setUint16(0, 0, true); dv.setUint16(2, 1, true); dv.setUint16(4, pngs.length, true);
  let off = head;
  pngs.forEach((p, i) => {
    const e = 6 + i * 16;
    buf[e] = p.size >= 256 ? 0 : p.size; buf[e + 1] = p.size >= 256 ? 0 : p.size;
    dv.setUint16(e + 4, 1, true); dv.setUint16(e + 6, 32, true);
    dv.setUint32(e + 8, p.bytes.length, true); dv.setUint32(e + 12, off, true);
    buf.set(p.bytes, off); off += p.bytes.length;
  });
  return buf;
}
const blobBytes = async b => new Uint8Array(await b.arrayBuffer());

async function runIcons() {
  if (!I.src) return;
  setStatus(iStatus, 'Rendering icons…', 'busy');
  const pad = +$('#iPad').value / 100, bg = $('#iBg').value, radius = +$('#iRadius').value / 100, favTile = $('#iBgFav').checked;
  const name = $('#iName').value.trim() || 'My App', theme = $('#iTheme').value;
  const specs = [
    { file: 'favicon-16.png', size: 16, label: 'Favicon 16', o: { pad: Math.min(pad, .06), tile: favTile, radius, bg }, ico: true, hide: true },
    { file: 'favicon-32.png', size: 32, label: 'Favicon 32', o: { pad: Math.min(pad, .06), tile: favTile, radius, bg }, ico: true },
    { file: 'favicon-48.png', size: 48, label: 'Favicon 48', o: { pad: Math.min(pad, .06), tile: favTile, radius, bg }, ico: true, hide: true },
    { file: 'apple-touch-icon.png', size: 180, label: 'Apple touch', o: { pad, tile: true, radius: 0, bg } },
    { file: 'icon-192.png', size: 192, label: 'Android 192', o: { pad, tile: true, radius, bg } },
    { file: 'icon-512.png', size: 512, label: 'Android 512', o: { pad, tile: true, radius, bg } },
    { file: 'icon-maskable-512.png', size: 512, label: 'Maskable 512', o: { pad: Math.max(pad, .2), tile: true, radius: 0, bg } },
  ];
  const files = {}, grid = $('#icoGrid'); grid.innerHTML = '';
  const icoParts = [];
  for (const sp of specs) {
    const c = drawIcon(sp.size, sp.o), blob = await canvasBlob(c), bytes = await blobBytes(blob);
    if (sp.ico) icoParts.push({ size: sp.size, bytes });
    if (!sp.ico) files[sp.file] = bytes;
    if (sp.hide) continue;
    const card = document.createElement('div'); card.className = 'icon-card';
    const show = Math.min(96, Math.max(sp.size, 32));
    card.innerHTML = `<div class="box bg-checker"><img alt="${sp.label}" width="${show}" height="${show}" src="${c.toDataURL()}" style="${sp.size < 64 ? 'image-rendering:pixelated' : ''}${sp.file.includes('maskable') ? ';border-radius:50%' : ''}"></div><div class="lbl"><b>${sp.label}</b>${sp.size}×${sp.size}</div>`;
    grid.appendChild(card);
  }
  files['favicon.ico'] = buildIco(icoParts);
  if (I.src.svg) files['favicon.svg'] = new TextEncoder().encode(I.src.svg);
  const manifest = {
    name, short_name: name.slice(0, 12), theme_color: theme, background_color: bg, display: 'standalone', start_url: '/',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
  files['site.webmanifest'] = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  const snippet = [
    `<link rel="icon" href="/favicon.ico" sizes="32x32">`,
    I.src.svg ? `<link rel="icon" href="/favicon.svg" type="image/svg+xml">` : null,
    `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`,
    `<link rel="manifest" href="/site.webmanifest">`,
    `<meta name="theme-color" content="${theme}">`,
  ].filter(Boolean).join('\n');
  files['head-snippet.html'] = new TextEncoder().encode(snippet + '\n');
  $('#icoSnippet').textContent = snippet;
  I.files = files; I.snippet = snippet;
  $('#icoZip').disabled = $('#icoCopy').disabled = false;
  setStatus(iStatus, `${Object.keys(files).length} files ready`, 'ok');
}
$('#icoZip').onclick = async () => {
  const { zipSync } = await getFflate();
  download(new Blob([zipSync(I.files, { level: 6 })], { type: 'application/zip' }), `${(I.src.name || 'icons').replace(/[^\w-]+/g, '-')}-icons.zip`, 'application/zip');
};
$('#icoCopy').onclick = () => copyText(I.snippet);

/* ---------------- paste anywhere ---------------- */
window.addEventListener('paste', async e => {
  if (e.target.closest && e.target.closest('textarea,input')) return;
  const items = [...(e.clipboardData?.items || [])];
  const img = items.find(i => i.type.startsWith('image/'));
  const txt = e.clipboardData?.getData('text/plain') || '';
  if (img) {
    const f = img.getAsFile();
    if (activeTab === 'icons') setIconSource({ bmp: await createImageBitmap(f), name: 'pasted' });
    else { showTab('vec'); loadVecFile(f); }
  } else if (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(txt)) {
    if (activeTab === 'icons') setIconSource({ svg: txt, name: 'pasted' });
    else if (activeTab === 'recolor') setRecolorSource(txt, 'pasted');
    else { showTab('clean'); loadCleanText(txt); }
  }
});

/* ======================================================
   RECOLOR + OUTLINE
   ====================================================== */
const SVGNS = 'http://www.w3.org/2000/svg';
const COLOR_PROPS = ['fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color', 'color'];
const SHAPES = 'path,rect,circle,ellipse,polygon,polyline,line,text,use';
const NON_RENDER = new Set(['defs', 'style', 'title', 'desc', 'metadata', 'clipPath', 'mask', 'symbol', 'linearGradient', 'radialGradient', 'pattern', 'filter', 'script']);
const R = { base: '', name: 'recolor', colors: [], overrides: {}, out: '' };
const rcStatus = $('#rcStatus');
const nctx = document.createElement('canvas').getContext('2d');

function parseColor(v) {
  const t = (v || '').trim().toLowerCase();
  if (!t || t === 'none' || t === 'transparent' || t.startsWith('url(') || t === 'currentcolor' || t === 'inherit' || t.startsWith('var(')) return null;
  nctx.fillStyle = '#010203'; nctx.fillStyle = t;
  const r = nctx.fillStyle;
  if (r === '#010203' && t !== '#010203' && t !== 'rgb(1,2,3)') return null;
  if (r.startsWith('#')) return { hex: r, a: 1 };
  const m = r.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
  return m ? { hex: hex(+m[1], +m[2], +m[3]), a: m[4] == null ? 1 : +m[4] } : null;
}
const fmtColor = (h, a) => a >= 1 ? h : `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})`;

// OKLab
const toLin = c => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const toSrgb = c => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(0, c) ** (1 / 2.4) - 0.055);
function hex2ok(h) {
  const r = toLin(parseInt(h.slice(1, 3), 16)), g = toLin(parseInt(h.slice(3, 5), 16)), b = toLin(parseInt(h.slice(5, 7), 16));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
function ok2hex([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return hex(toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s));
}
function adjust(h, st) {
  if (!st.hue && st.sat === 100 && !st.light && !st.invert) return h;
  let [L, a, b] = hex2ok(h);
  let C = Math.hypot(a, b), H = Math.atan2(b, a);
  H += st.hue * Math.PI / 180; C *= st.sat / 100;
  if (st.invert) L = 1 - L;
  L = Math.max(0, Math.min(1, L + st.light / 100));
  // pull chroma in until in gamut
  for (let i = 0; i < 12; i++) {
    const t = [L, C * Math.cos(H), C * Math.sin(H)];
    const l = (t[0] + 0.3963377774 * t[1] + 0.2158037573 * t[2]) ** 3, m = (t[0] - 0.1055613458 * t[1] - 0.0638541728 * t[2]) ** 3, s = (t[0] - 0.0894841775 * t[1] - 1.2914855480 * t[2]) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
    if (rgb.every(v => v >= -0.001 && v <= 1.001)) break;
    C *= 0.85;
  }
  return ok2hex([L, C * Math.cos(H), C * Math.sin(H)]);
}

const styleGet = (el, p) => { const m = (el.getAttribute('style') || '').match(new RegExp(`(?:^|;)\\s*${p}\\s*:\\s*([^;]+)`, 'i')); return m ? m[1].trim() : null; };
function styleStrip(el, props) {
  const st = el.getAttribute('style'); if (!st) return;
  const out = st.split(';').filter(d => { const k = d.split(':')[0].trim().toLowerCase(); return d.trim() && !props.includes(k); }).join(';');
  out ? el.setAttribute('style', out) : el.removeAttribute('style');
}
// map every colour in a document through fn(hex)->hex
function mapColors(doc, fn) {
  const rep = v => { const c = parseColor(v); return c ? fmtColor(fn(c.hex), c.a) : v; };
  doc.querySelectorAll('*').forEach(el => {
    for (const p of COLOR_PROPS) if (el.hasAttribute(p)) el.setAttribute(p, rep(el.getAttribute(p)));
    const st = el.getAttribute('style');
    if (st) el.setAttribute('style', st.replace(/(^|;)(\s*)(fill|stroke|stop-color|flood-color|lighting-color|color)(\s*:\s*)([^;]+)/gi, (m, a, b, p, c, v) => a + b + p + c + rep(v)));
  });
  doc.querySelectorAll('style').forEach(s => {
    s.textContent = s.textContent.replace(/(fill|stroke|stop-color|flood-color|lighting-color|color)(\s*:\s*)([^;}"]+)/gi, (m, p, c, v) => p + c + rep(v));
  });
}
function parseSvg(src) {
  const doc = new DOMParser().parseFromString(src, 'image/svg+xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') throw new Error('Not valid SVG markup');
  return doc;
}
function hasFill(el) {
  for (let e = el; e && e.nodeType === 1; e = e.parentNode) if (e.hasAttribute('fill') || styleGet(e, 'fill')) return true;
  return false;
}

function setRecolorSource(src, name = 'recolor') {
  try {
    const doc = parseSvg(src), root = doc.documentElement;
    // make the default black fill explicit so it can be recoloured
    if (!doc.querySelector('style') && [...doc.querySelectorAll(SHAPES)].some(e => !hasFill(e))) root.setAttribute('fill', '#000000');
    if (!root.getAttribute('viewBox')) { const w = parseFloat(root.getAttribute('width')), h = parseFloat(root.getAttribute('height')); if (w && h) root.setAttribute('viewBox', `0 0 ${w} ${h}`); }
    R.base = new XMLSerializer().serializeToString(doc); R.name = name;
    const counts = new Map();
    mapColors(parseSvg(R.base), h => { counts.set(h, (counts.get(h) || 0) + 1); return h; });
    R.colors = [...counts].map(([h, n]) => ({ hex: h, uses: n, L: hex2ok(h)[0] })).sort((a, b) => b.uses - a.uses);
    R.overrides = {};
    const before = $('#rcBefore'); before.innerHTML = '';
    const im = new Image(); im.alt = 'Original SVG'; im.src = svgDataUrl(R.base); before.appendChild(im);
    renderSwatches(); renderRecolor(); renderVariants();
  } catch (e) { setStatus(rcStatus, e.message || 'Could not read SVG'); }
}

function readRc() {
  return {
    hue: +$('#rcHue').value, sat: +$('#rcSat').value, light: +$('#rcLight').value, invert: $('#rcInvert').checked,
    mono: $('#rcMono').checked, monoColor: $('#rcMonoColor').value, overrides: R.overrides,
    olMode: $('#olMode').value, olWidth: +$('#olWidth').value / 10, olKeep: $('#olKeep').checked, olColor: $('#olColor').value,
  };
}
function writeRc(st) {
  $('#rcHue').value = st.hue; $('#rcSat').value = st.sat; $('#rcLight').value = st.light; $('#rcInvert').checked = st.invert;
  $('#rcMono').checked = st.mono; $('#rcMonoColor').value = st.monoColor;
  $('#olMode').value = st.olMode; $('#olWidth').value = Math.round(st.olWidth * 10); $('#olKeep').checked = st.olKeep; $('#olColor').value = st.olColor;
  R.overrides = { ...st.overrides };
  $$('#tab-recolor input[type=range]').forEach(r => r.dispatchEvent(new Event('input')));
}
const finalColor = (h, st) => st.mono ? st.monoColor : (st.overrides[h] || adjust(h, st));

function buildSvg(st) {
  const doc = parseSvg(R.base), root = doc.documentElement;
  mapColors(doc, h => finalColor(h, st));
  if (st.olMode !== 'none') {
    const vb = (root.getAttribute('viewBox') || '0 0 100 100').trim().split(/[\s,]+/).map(Number);
    const w = Math.max(vb[2], vb[3]) * st.olWidth / 100;
    if (st.olMode === 'only') {
      doc.querySelectorAll(SHAPES).forEach(el => {
        let f = null;
        for (let e = el; e && e.nodeType === 1; e = e.parentNode) { f = styleGet(e, 'fill') || e.getAttribute('fill'); if (f) break; }
        if (!f) f = '#000000';
        if (f === 'none') return;
        styleStrip(el, ['fill', 'stroke', 'stroke-width']);
        el.setAttribute('fill', 'none');
        el.setAttribute('stroke', st.olKeep ? f : st.olColor);
        el.setAttribute('stroke-width', +w.toFixed(3));
        el.setAttribute('stroke-linejoin', 'round'); el.setAttribute('stroke-linecap', 'round');
      });
      // Vectorkit output stacks colour layers (each covers the ones above it). For line art, hide each
      // lower layer's stroke wherever a higher layer sits, so only real colour boundaries are drawn.
      if (root.getAttribute('data-vk-stacked') === '1') {
        const paths = [...root.children].filter(e => e.localName === 'path');
        let defs = root.querySelector('defs');
        if (!defs) { defs = doc.createElementNS(SVGNS, 'defs'); root.insertBefore(defs, root.firstChild); }
        paths.forEach((p, i) => {
          if (i === paths.length - 1) return;
          const m = doc.createElementNS(SVGNS, 'mask'); m.setAttribute('id', `vk-m${i}`); m.setAttribute('maskUnits', 'userSpaceOnUse');
          m.setAttribute('x', vb[0] - w); m.setAttribute('y', vb[1] - w); m.setAttribute('width', vb[2] + 2 * w); m.setAttribute('height', vb[3] + 2 * w);
          const bg = doc.createElementNS(SVGNS, 'rect');
          ['x', 'y', 'width', 'height'].forEach(a => bg.setAttribute(a, m.getAttribute(a))); bg.setAttribute('fill', '#fff'); m.appendChild(bg);
          for (const q of paths.slice(i + 1)) { const c = doc.createElementNS(SVGNS, 'path'); c.setAttribute('d', q.getAttribute('d')); if (q.getAttribute('transform')) c.setAttribute('transform', q.getAttribute('transform')); c.setAttribute('fill', '#000'); m.appendChild(c); }
          defs.appendChild(m); p.setAttribute('mask', `url(#vk-m${i})`);
        });
      }
    } else {
      const g = doc.createElementNS(SVGNS, 'g');
      g.setAttribute('fill', st.olColor); g.setAttribute('stroke', st.olColor);
      g.setAttribute('stroke-width', +(2 * w).toFixed(3)); g.setAttribute('stroke-linejoin', 'round'); g.setAttribute('stroke-linecap', 'round');
      let firstRender = null;
      for (const ch of [...root.children]) {
        if (NON_RENDER.has(ch.localName)) continue;
        firstRender ??= ch;
        const c = ch.cloneNode(true);
        for (const e of [c, ...c.querySelectorAll('*')]) {
          ['id', 'fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'opacity', 'filter'].forEach(a => e.removeAttribute(a));
          styleStrip(e, ['fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'opacity', 'filter']);
        }
        g.appendChild(c);
      }
      if (firstRender) root.insertBefore(g, firstRender);
    }
    const pad = st.olMode === 'add' ? w : w / 2, r = v => +v.toFixed(3);
    const nvb = [vb[0] - pad, vb[1] - pad, vb[2] + 2 * pad, vb[3] + 2 * pad];
    root.setAttribute('viewBox', nvb.map(r).join(' '));
    const W = parseFloat(root.getAttribute('width')), H = parseFloat(root.getAttribute('height'));
    if (W && H) { root.setAttribute('width', r(W * nvb[2] / vb[2])); root.setAttribute('height', r(H * nvb[3] / vb[3])); }
  }
  return new XMLSerializer().serializeToString(doc);
}

function renderSwatches() {
  const el = $('#rcColors'); el.innerHTML = '';
  if (!R.colors.length) { el.innerHTML = '<div class="row hint">No editable colours found</div>'; return; }
  const st = readRc();
  for (const c of R.colors) {
    const sw = document.createElement('div'); sw.className = 'swatch' + (R.overrides[c.hex] ? ' edited' : '');
    const fin = finalColor(c.hex, st);
    sw.innerHTML = `<span style="width:14px;height:14px;border-radius:3px;border:1px solid rgba(0,0,0,.15);background:${c.hex}" title="Original ${c.hex}"></span><span class="arrow">→</span><input type="color" value="${fin}" aria-label="New colour for ${c.hex}"><span class="hx">${fin}</span><span class="uses">${c.uses}×</span>`;
    const inp = sw.querySelector('input');
    inp.dataset.orig = c.hex;
    inp.addEventListener('input', () => { R.overrides[c.hex] = inp.value; sw.querySelector('.hx').textContent = inp.value; sw.classList.add('edited'); if ($('#rcMono').checked) { $('#rcMono').checked = false; } renderRecolor(); });
    el.appendChild(sw);
  }
}
function refreshSwatchValues() {
  const st = readRc();
  $$('#rcColors input[type=color]').forEach(inp => { const f = finalColor(inp.dataset.orig, st); inp.value = f; inp.nextElementSibling.textContent = f; });
}
function renderRecolor() {
  if (!R.base) return;
  const st = readRc();
  $$('#tab-recolor .ol').forEach(e => e.hidden = st.olMode === 'none');
  $('#olKeepWrap').hidden = st.olMode !== 'only';
  $('#olColor').closest('.row').hidden = st.olMode === 'none' || (st.olMode === 'only' && st.olKeep);
  $('#rcMonoRow').hidden = !st.mono;
  try {
    R.out = buildSvg(st);
    const after = $('#rcAfter'); after.innerHTML = '';
    const im = new Image(); im.alt = 'Recoloured SVG'; im.src = svgDataUrl(R.out); after.appendChild(im);
    $('#rcStats').textContent = `${R.colors.length} colour${R.colors.length === 1 ? '' : 's'} · ${fmtBytes(byteLen(R.out))}`;
    setStatus(rcStatus, 'Ready', 'ok');
    ['rcDl', 'rcCopy', 'rcPng', 'rcToIcons'].forEach(id => $('#' + id).disabled = false);
  } catch (e) { console.error(e); setStatus(rcStatus, 'Could not render: ' + e.message); }
}
const RC_DEFAULT = { hue: 0, sat: 100, light: 0, invert: false, mono: false, monoColor: '#16161a', overrides: {}, olMode: 'none', olWidth: 1, olKeep: true, olColor: '#ffffff' };
const VARIANTS = [
  { label: 'Original', bg: 'checker', st: {} },
  { label: 'Black', bg: 'light', st: { mono: true, monoColor: '#000000' } },
  { label: 'White', bg: 'dark', st: { mono: true, monoColor: '#ffffff' } },
  { label: 'Grayscale', bg: 'light', st: { sat: 0 } },
  { label: 'Dark mode', bg: 'dark', st: { invert: true } },
  { label: 'Line art', bg: 'light', st: { olMode: 'only', olWidth: 0.8 } },
  { label: 'Sticker', bg: 'dark', st: { olMode: 'add', olWidth: 2.5, olColor: '#ffffff' } },
];
function renderVariants() {
  const el = $('#rcVariants'); el.innerHTML = '';
  for (const v of VARIANTS) {
    const st = { ...RC_DEFAULT, ...v.st };
    const b = document.createElement('button'); b.className = 'variant'; b.type = 'button';
    b.innerHTML = `<div class="box bg-${v.bg}"><img alt="${v.label} variant" src="${svgDataUrl(buildSvg(st))}"></div><span>${v.label}</span>`;
    b.onclick = () => { writeRc(st); renderSwatches(); renderRecolor(); };
    el.appendChild(b);
  }
}

wireDrop($('#rcDrop'), $('#rcFile'), async f => setRecolorSource(await f.text(), f.name.replace(/\.svg$/i, '')));
let rcDeb;
['rcHue', 'rcSat', 'rcLight', 'rcInvert', 'rcMono', 'rcMonoColor', 'olMode', 'olWidth', 'olKeep', 'olColor'].forEach(id => {
  const el = $('#' + id);
  el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => {
    clearTimeout(rcDeb); rcDeb = setTimeout(() => { refreshSwatchValues(); renderRecolor(); }, 60);
  });
});
$('#rcLight').addEventListener('input', () => { const o = $('output[for=rcLight]'); o.textContent = (+$('#rcLight').value > 0 ? '+' : '') + $('#rcLight').value; });
$('#rcMap').onclick = () => {
  const pal = ($('#rcPalette').value.match(/#?(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi) || []).map(t => parseColor(t.startsWith('#') ? t : '#' + t)).filter(Boolean).map(c => c.hex);
  if (!pal.length) return toast('Enter one or more hex colours, e.g. #0b2155 #0a66e8');
  if (!R.colors.length) return toast('Load an SVG first');
  const src = [...R.colors].sort((a, b) => a.L - b.L), dst = pal.map(h => ({ h, L: hex2ok(h)[0] })).sort((a, b) => a.L - b.L);
  src.forEach((c, i) => { R.overrides[c.hex] = dst[src.length === 1 ? 0 : Math.round(i * (dst.length - 1) / (src.length - 1))].h; });
  $('#rcMono').checked = false;
  renderSwatches(); renderRecolor(); toast(`Mapped ${src.length} colour${src.length === 1 ? '' : 's'} to your palette`);
};
$('#rcReset').onclick = () => { writeRc(RC_DEFAULT); renderSwatches(); renderRecolor(); };
$$('[data-rbg]').forEach(b => b.onclick = () => {
  $$('[data-rbg]').forEach(x => x.setAttribute('aria-pressed', x === b));
  ['#rcBefore', '#rcAfter'].forEach(s => $(s).className = 'canvas-wrap bg-' + b.dataset.rbg);
});
$('#rcDl').onclick = () => download(R.out, `${R.name}-recolored.svg`);
$('#rcCopy').onclick = () => copyText(R.out);
$('#rcPng').onclick = async () => { const c = await svgToCanvas(R.out, +$('#rcPngSize').value); download(await canvasBlob(c), `${R.name}-recolored-${c.width}.png`, 'image/png'); };
$('#rcToIcons').onclick = () => { showTab('icons'); setIconSource({ svg: R.out, name: R.name }); };

// expose for testing
window.__vk = { V, I, R, loadVecFile, setIconSource, loadCleanText, setRecolorSource };
