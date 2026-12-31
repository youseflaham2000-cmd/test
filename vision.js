// Erkennt ein Schachbrett samt Figuren auf einem Screenshot. Läuft komplett im Browser.
import { WEIGHTS } from './weights.js';

const CLASSES = ['', 'wP', 'wN', 'wB', 'wR', 'wQ', 'wK', 'bP', 'bN', 'bB', 'bR', 'bQ', 'bK'];

// ---------- kleines neuronales Netz: 32x32 RGB -> 13 Klassen ----------
let net = null;
function loadNet() {
  if (net) return net;
  const raw = Uint8Array.from(atob(WEIGHTS.data), c => c.charCodeAt(0));
  const f = new Float32Array(raw.buffer);
  net = {};
  let o = 0;
  for (const [name, shape] of WEIGHTS.layout) {
    const n = shape.reduce((a, b) => a * b, 1);
    net[name] = f.subarray(o, o += n);
  }
  return net;
}
function conv(x, n, cin, cout, w, b) {
  const out = new Float32Array(n * n * cout);
  for (let y = 0; y < n; y++) for (let xx = 0; xx < n; xx++) {
    const oi = (y * n + xx) * cout;
    for (let k = 0; k < cout; k++) out[oi + k] = b[k];
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= n) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xk = xx + dx; if (xk < 0 || xk >= n) continue;
        const wi0 = ((dy + 1) * 3 + dx + 1) * cin * cout, ii = (yy * n + xk) * cin;
        for (let c = 0; c < cin; c++) {
          const v = x[ii + c]; if (v === 0) continue;
          const wi = wi0 + c * cout;
          for (let k = 0; k < cout; k++) out[oi + k] += v * w[wi + k];
        }
      }
    }
  }
  const m = n >> 1, p = new Float32Array(m * m * cout); // relu + maxpool 2x2
  for (let y = 0; y < m; y++) for (let xx = 0; xx < m; xx++) for (let k = 0; k < cout; k++) {
    const a = (2 * y * n + 2 * xx) * cout + k, c = a + n * cout;
    p[(y * m + xx) * cout + k] = Math.max(0, out[a], out[a + cout], out[c], out[c + cout]);
  }
  return p;
}
function dense(x, nout, w, b) {
  const out = Float32Array.from(b);
  for (let i = 0; i < x.length; i++) { const v = x[i]; if (v) for (let k = 0; k < nout; k++) out[k] += v * w[i * nout + k]; }
  return out;
}
export function classify(cell) { // Float32Array 32*32*3, Werte 0..255
  const N = loadNet();
  let x = cell.map(v => v / 127.5 - 1);
  x = conv(x, 32, 3, 16, N.c0w, N.c0b);
  x = conv(x, 16, 16, 32, N.c1w, N.c1b);
  x = conv(x, 8, 32, 48, N.c2w, N.c2b);
  x = dense(x, 64, N.d0w, N.d0b).map(v => Math.max(0, v));
  const l = dense(x, 13, N.d1w, N.d1b), m = Math.max(...l);
  const e = Array.from(l, v => Math.exp(v - m)), s = e.reduce((a, b) => a + b);
  return e.map(v => v / s);
}

// Flächenmittel eines Rechtecks auf ow x oh Pixel
function resample(img, x0, y0, w, h, ow, oh) {
  const { width: W, height: H, data: d } = img, out = new Float32Array(ow * oh * 3);
  for (let y = 0; y < oh; y++) {
    const ya = Math.round(y0 + y * h / oh), yb = Math.max(ya + 1, Math.round(y0 + (y + 1) * h / oh));
    for (let x = 0; x < ow; x++) {
      const xa = Math.round(x0 + x * w / ow), xb = Math.max(xa + 1, Math.round(x0 + (x + 1) * w / ow));
      let r = 0, g = 0, b = 0, n = 0;
      for (let j = ya; j < yb; j++) {
        const jj = Math.min(H - 1, Math.max(0, j)) * W;
        for (let i = xa; i < xb; i++) { const p = (jj + Math.min(W - 1, Math.max(0, i))) * 4; r += d[p]; g += d[p + 1]; b += d[p + 2]; n++; }
      }
      const o = (y * ow + x) * 3; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
    }
  }
  return out;
}

// ---------- Brett finden: sucht das Quadrat mit dem deutlichsten 8x8-Karomuster ----------
const median = a => { const s = a.slice().sort((p, q) => p - q); return s[s.length >> 1]; };
const CORNERS = [[.1, .1], [.9, .1], [.1, .9], [.9, .9]];

function robust(sm, W, H, x0, y0, S) {
  const q = S / 8, v = [[[], [], []], [[], [], []]];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) for (const [fx, fy] of CORNERS) {
    const x = Math.min(W - 1, Math.max(0, Math.floor(x0 + (c + fx) * q))), y = Math.min(H - 1, Math.max(0, Math.floor(y0 + (r + fy) * q)));
    for (let k = 0; k < 3; k++) v[(r + c) & 1][k].push(sm[(y * W + x) * 3 + k]);
  }
  let sep = 0, dev = 0; const med = [[], []];
  for (let k = 0; k < 3; k++) {
    med[0][k] = median(v[0][k]); med[1][k] = median(v[1][k]);
    sep += (med[0][k] - med[1][k]) ** 2;
  }
  sep = Math.sqrt(sep);
  let ok = 0;
  for (let p = 0; p < 2; p++) for (let i = 0; i < 128; i++) {
    let e = 0; for (let k = 0; k < 3; k++) e += (v[p][k][i] - med[p][k]) ** 2;
    e = Math.sqrt(e); dev += Math.min(1, e / (sep + 1)); if (e < sep * .4) ok++;
  }
  return { inl: ok / 256, sep, score: sep < 12 ? 0 : (1 - dev / 256) * Math.min(1, sep / 40), med };
}

export function findBoard(img) {
  const { width: FW, height: FH, data } = img;
  const f = Math.min(FW, FH) / 240, W = Math.round(FW / f), H = Math.round(FH / f);
  const sm = resample(img, 0, 0, FW, FH, W, H);
  const L = Math.min(W, H); let best = [];
  for (let S = L; S >= Math.max(88, L * .36); S -= 1.5) {
    const q = S / 8, step = Math.max(1.5, q * .1), list = [];
    const xs = [], cx = (W - S) / 2;
    for (let x = 0; x <= W - S + .01; x += step) xs.push(x);
    xs.push(cx, W - S);
    for (const x0 of xs) for (let y0 = 0; y0 <= H - S + .01; y0 += step) {
      let n = [0, 0], s = [0, 0, 0, 0, 0, 0], t = 0;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const [fx, fy] = CORNERS[(r * 3 + c + (c >> 1)) & 3], p = (r + c) & 1;
          const o = (Math.min(H - 1, Math.floor(y0 + (r + fy) * q)) * W + Math.min(W - 1, Math.floor(x0 + (c + fx) * q))) * 3;
          const a = sm[o], b = sm[o + 1], d = sm[o + 2], z = p * 3;
          n[p]++; s[z] += a; s[z + 1] += b; s[z + 2] += d; t += a * a + b * b + d * d;
        }
        if (r === 3) { const e = (s[0] - s[3]) ** 2 + (s[1] - s[4]) ** 2 + (s[2] - s[5]) ** 2; if (e < 256 * 36) { t = -1; break; } }
      }
      if (t < 0) continue;
      const sep = ((s[0] - s[3]) ** 2 + (s[1] - s[4]) ** 2 + (s[2] - s[5]) ** 2) / 1024;
      let within = t; for (let k = 0; k < 6; k++) within -= s[k] * s[k] / 32;
      list.push([sep / (within / 64 + 60), x0, y0, S]);
    }
    list.sort((a, b) => b[0] - a[0]); best.push(...list.slice(0, 6));
  }
  best.sort((a, b) => b[0] - a[0]);
  let top = null;
  for (const [, x0, y0, S] of best.slice(0, 160)) {
    const r = robust(sm, W, H, x0, y0, S), v = r.score * (1 + .15 * S / L);
    if (!top || v > top.v) top = { v, x0, y0, S, ...r };
  }
  if (!top || top.score < .3) return null;
  const box = refine(data, FW, FH, top.x0 * f, top.y0 * f, top.S * f, top.med, f);
  const chk = robust(sm, W, H, box.x / f, box.y / f, box.size / f);
  return { ...box, quality: Math.max(chk.inl, 0) };
}

// Kanten der Felder in voller Auflösung exakt treffen
function refine(d, W, H, x0, y0, S, med, f) {
  const q = S / 8, dir = [0, 1, 2].map(k => med[0][k] - med[1][k]);
  const edge = (horizontal) => {
    const n = horizontal ? H : W, E = new Float32Array(n), a0 = horizontal ? x0 : y0;
    for (let r = 0; r < 8; r++) for (const t of [.05, .09, .91, .95]) {
      const u = Math.round(a0 + (r + t) * q); if (u < 0 || u >= (horizontal ? W : H)) continue;
      const sg = r & 1 ? -1 : 1;
      for (let i = 2; i < n - 2; i++) {
        const p = (horizontal ? (i + 1) * W + u : u * W + i + 1) * 4, m = (horizontal ? (i - 2) * W + u : u * W + i - 2) * 4;
        let e = 0; for (let k = 0; k < 3; k++) e += (d[p + k] - d[m + k]) * dir[k];
        E[i] += sg * e;
      }
    }
    return E;
  };
  const V = edge(false), Hh = edge(true), R = Math.ceil(q * .16);
  const line = (E, s, qq) => { let t = 0; for (let i = 1; i < 8; i++) { const p = Math.round(s + i * qq); t += (i & 1 ? -1 : 1) * (E[p] || 0); } return t; };
  let b = { v: -1, x: x0, y: y0, size: S };
  for (let ds = -R * 1.5; ds <= R * 1.5; ds += 1) {
    const qq = (S + ds) / 8; let bx = [-1e18, x0], by = [-1e18, y0];
    for (let o = -R; o <= R; o++) {
      const vx = line(V, x0 - ds / 2 + o, qq), vy = line(Hh, y0 - ds / 2 + o, qq);
      if (vx > bx[0]) bx = [vx, x0 - ds / 2 + o]; if (vy > by[0]) by = [vy, y0 - ds / 2 + o];
    }
    if (bx[0] + by[0] > b.v) b = { v: bx[0] + by[0], x: bx[1], y: by[1], size: S + ds };
  }
  return b;
}

// ---------- alle 64 Felder lesen und offensichtliche Fehler reparieren ----------
export function readBoard(img, box) {
  const q = box.size / 8, P = [], bg = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const cell = resample(img, box.x + c * q, box.y + r * q, q, q, 32, 32);
    P.push(classify(cell));
    const s = [0, 0, 0]; for (const [x, y] of [[3, 3], [28, 3], [3, 28], [28, 28]]) for (let k = 0; k < 3; k++) s[k] += cell[(y * 32 + x) * 3 + k] / 4;
    bg.push(s);
  }
  const pick = P.map(p => p.indexOf(Math.max(...p)));
  const second = (i, ban) => { let b = 0; for (let k = 1; k < 13; k++) if (!ban.includes(k) && P[i][k] > P[i][b]) b = k; return b; };
  for (let i = 0; i < 64; i++) if ((i < 8 || i > 55) && (pick[i] === 1 || pick[i] === 7)) pick[i] = second(i, [1, 7]);
  for (const K of [6, 12]) {
    const at = pick.map((v, i) => v === K ? i : -1).filter(i => i >= 0).sort((a, b) => P[b][K] - P[a][K]);
    at.slice(1).forEach(i => { pick[i] = second(i, [K]); });
    if (!at.length) { let b = 0; for (let i = 1; i < 64; i++) if (P[i][K] > P[b][K]) b = i; if (P[b][K] > .02) pick[b] = K; }
  }
  // Welche Farbe steht unten?
  let vote = 0;
  pick.forEach((k, i) => { const r = Math.floor(i / 8) - 3.5; if (k === 1) vote += r; else if (k === 7) vote -= r; else if (k > 7) vote -= r * .35; else if (k) vote += r * .35; });
  // Zuletzt markierter Zug: genau ein besetztes, eingefärbtes Feld verrät, wer gezogen hat
  let mover = null;
  const med = [0, 1].map(p => [0, 1, 2].map(k => median(bg.filter((_, i) => ((i >> 3) + i & 1) === p).map(b => b[k]))));
  const sep = Math.hypot(...[0, 1, 2].map(k => med[0][k] - med[1][k]));
  const lit = bg.map((b, i) => Math.hypot(...[0, 1, 2].map(k => b[k] - med[(i >> 3) + i & 1][k])) > Math.max(22, sep * .28) ? i : -1).filter(i => i >= 0);
  if (lit.length === 2) { const occ = lit.filter(i => pick[i]); if (occ.length === 1) mover = pick[occ[0]] < 7 ? 'w' : 'b'; }
  return {
    cells: pick.map(k => CLASSES[k]),
    unsure: pick.map((k, i) => P[i][k] < .7 ? i : -1).filter(i => i >= 0),
    whiteBottom: vote >= 0, mover
  };
}
