import { Chess, validateFen } from './chess.js';
import { PIECES } from './pieces.js';
import { rank_ } from './attack.js';
import { findBoard, readBoard } from './vision.js';

const $ = id => document.getElementById(id);
const NAME = { p: 'Bauer', n: 'Springer', b: 'Läufer', r: 'Turm', q: 'Dame', k: 'König' };
const AKK = { p: 'den Bauern', n: 'den Springer', b: 'den Läufer', r: 'den Turm', q: 'die Dame' };
const SAN = { N: 'S', B: 'L', R: 'T', Q: 'D', K: 'K' };
const de = s => s.replace(/[NBRQK]/g, c => SAN[c]).replace(/O/g, '0');
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const SAMPLE = 'r1bqkb1r/ppp2ppp/2n5/3np1N1/2B5/8/PPPP1PPP/RNBQK2R w KQkq - 0 6';
const KEY = 'schachtrainer-1';

// ---------- Zustand ----------
let S = { fens: [SAMPLE], moves: [], at: 0, me: 'w', guess: false, sample: true, style: 'n', risk: 'm', opp: false, elo: 1500 };
let sel = null, ed = null, uns = [], shot = null, fbData = null;
const cache = new Map();
// Im Angriffsstil rechnet die Engine 16 statt 5 Kandidaten, aber nur für meine Farbe.
const att = f => S.style === 'a' && f.split(' ')[1] === S.me;
const K = f => (att(f) ? 'a' : 'n') + f, C = f => cache.get(K(f));
const deep = f => { const n = cache.get('n' + f), a = cache.get('a' + f), c = C(f); return c && c.depth >= 10 ? c : [n, a].find(x => x && x.depth >= 10) || c; };
const fen = () => S.fens[S.at];
// Ist Stockfish als Gegner dran? Nur in der neuesten Stellung, nicht beim Zurückblättern.
const oppDue = () => S.opp && ready && !ed && S.at === S.moves.length && fen().split(' ')[1] !== S.me && !new Chess(fen()).isGameOver();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };

// ---------- Engine ----------
let W = null, ready = false, job = null, waiting = null, dead = false;
function startEngine() {
  try {
    W = new Worker('engine-worker.js#' + encodeURIComponent(new URL('stockfish.wasm', location.href).href));
  } catch (e) { return engineFail(); }
  W.onerror = engineFail;
  W.onmessage = ({ data }) => {
    if (data.bytes) { if (!ready) $('why').textContent = `Stockfish wird geladen: ${(data.bytes / 1e6).toFixed(1).replace('.', ',')} von 7,3 MB`; return; }
    if (typeof data !== 'string') return;
    for (const l of data.split('\n')) onLine(l);
  };
  W.postMessage('uci');
}
function engineFail() { if (ready) return; dead = true; $('mv').textContent = 'Engine nicht geladen'; $('why').textContent = 'Prüfe die Internetverbindung und lade die Seite neu.'; }
function onLine(l) {
  if (l === 'uciok') { ['setoption name MultiPV value 3', 'setoption name Hash value 32', 'isready'].forEach(x => W.postMessage(x)); }
  else if (l === 'readyok') { ready = true; analyse(); }
  else if (l.startsWith('bestmove')) {
    const j = job; job = null; if (j) j.res.done = !j.stopped || j.res.done;
    if (waiting) { const w = waiting; waiting = null; go(...w); }
    else if (j && j.opp) { if (!j.stopped && j.f === fen() && oppDue()) reply(l.split(' ')[1]); else analyse(); }
    else if (j) { if (j.k !== K(fen()) || oppDue()) analyse(); else show(); }
  } else if (l.startsWith('info') && job && !job.opp && l.includes(' pv ') && !/(lower|upper)bound/.test(l)) {
    const g = k => { const m = l.match(new RegExp(` ${k} (-?\\d+)`)); return m ? +m[1] : null; };
    const s = job.white ? 1 : -1, mate = g('mate'), n = g('multipv') || 1, d = g('depth');
    if (n === 1) job.res.depth = d;
    job.res.lines[n - 1] = { cp: mate === null ? g('cp') * s : null, mate: mate === null ? null : mate * s, pv: l.split(' pv ')[1].trim().split(' '), d };
    clearTimeout(tick); tick = setTimeout(show, 60);
  }
}
let tick;
function go(f, ms, opp = false) {
  if (job) { waiting = [f, ms, opp]; if (!job.stopped) { job.stopped = true; W.postMessage('stop'); } return; }
  const res = { depth: 0, lines: [], done: false }, old = C(f);
  job = { f, k: K(f), ms, opp, white: f.split(' ')[1] === 'w', res: old && old.depth ? { ...old, lines: old.lines.slice(), done: false } : res };
  if (!opp) { cache.set(K(f), job.res); job.res.quick = ms < 3000; }
  W.postMessage('setoption name UCI_LimitStrength value ' + (opp && S.elo < 3190)); W.postMessage('setoption name UCI_Elo value ' + S.elo);
  W.postMessage(`setoption name MultiPV value ${opp ? 1 : att(f) ? 16 : 5}`); W.postMessage('position fen ' + f); W.postMessage('go movetime ' + ms);
}
// Nach einem eigenen Zug braucht die Rückmeldung auch die Bewertung der Stellung davor.
function analyse(ms = att(fen()) ? 9000 : 6000) {
  if (!ready || ed) return show();
  const f = fen(), c = C(f), g = new Chess(f);
  if (g.isGameOver()) { if (job && !job.stopped) { job.stopped = true; waiting = null; W.postMessage('stop'); } return show(); }
  if (fbData && fbData.after === f) { const b = C(fbData.before); if ((!b || b.depth < 12) && !(deep(fbData.before)?.depth >= 12)) { go(fbData.before, 1500); return show(); } }
  if (oppDue()) { // erst kurz meinen Zug bewerten, dann antwortet der Gegner
    if (job && !job.stopped && job.f === f && (job.opp || job.ms < 3000)) return show();
    if (c && c.depth) go(f, 900, true); else go(f, 1500);
    return show();
  }
  if (!c || !c.done || c.quick || ms > 10000) { if (!(job && job.k === K(f) && !job.stopped && ms <= 10000)) go(f, ms); }
  else if (job && !job.stopped) { job.stopped = true; waiting = null; W.postMessage('stop'); }
  show();
}

// ---------- Texte ----------
const win = l => l.mate !== null ? (l.mate > 0 ? 100 : 0) : 100 / (1 + Math.exp(-.00368208 * l.cp));
const num = l => l.mate !== null ? '#' + Math.abs(l.mate) : (l.cp >= 5 ? '+' : l.cp <= -5 ? '−' : '') + (Math.abs(l.cp) / 100).toFixed(1).replace('.', ',');
function verdict(l) {
  if (l.mate !== null) return `${l.mate > 0 ? 'Weiß' : 'Schwarz'} setzt in ${Math.abs(l.mate)} ${Math.abs(l.mate) === 1 ? 'Zug' : 'Zügen'} matt`;
  const a = Math.abs(l.cp), who = l.cp > 0 ? 'Weiß' : 'Schwarz';
  return a < 35 ? 'Die Stellung ist ausgeglichen' : `${who} steht ${a < 90 ? 'etwas besser' : a < 200 ? 'klar besser' : a < 500 ? 'auf Gewinn' : 'völlig auf Gewinn'}`;
}
function sans(f, pv, n) {
  const g = new Chess(f), out = [];
  for (const u of pv.slice(0, n)) { try { out.push(g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })); } catch { break; } }
  return out;
}
function words(m) {
  if (m.san.startsWith('O-O-O')) return 'Lange Rochade';
  if (m.san.startsWith('O-O')) return 'Kurze Rochade';
  let t = `${NAME[m.piece]} von ${m.from} nach ${m.to}`;
  if (m.captured) t += `, schlägt ${AKK[m.captured]}`;
  if (m.promotion) t += `, wird zu ${NAME[m.promotion]}`;
  return t + (m.san.endsWith('#') ? ', Matt' : m.san.endsWith('+') ? ', Schach' : '');
}

// ---------- Anzeige ----------
function board() {
  const flip = S.me === 'b', g = ed ? null : new Chess(fen()), el = $('board');
  const cells = ed ? ed.cells : g.board().flat().map(p => p ? p.color + p.type.toUpperCase() : '');
  const last = !ed && S.at ? S.moves[S.at - 1] : null;
  const dots = sel && g ? new Set(g.moves({ square: sel, verbose: true }).map(m => m.to)) : new Set();
  let h = '';
  for (let k = 0; k < 64; k++) {
    const i = flip ? 63 - k : k, r = i >> 3, c = i & 7, n = 'abcdefgh'[c] + (8 - r), p = cells[i];
    const cl = ['sq', (r + c) & 1 && 'dk', last && (last.from === n || last.to === n) && 'last', sel === n && 'sel', dots.has(n) && 'dot', p && 'has', uns.includes(i) && 'uns'].filter(Boolean).join(' ');
    h += `<div class="${cl}" data-n="${n}">${p ? PIECES[p] : ''}${k > 55 ? `<b class="f">${n[0]}</b>` : ''}${k % 8 === 0 ? `<b class="r">${n[1]}</b>` : ''}</div>`;
  }
  el.innerHTML = h + '<svg id="arrows" viewBox="0 0 8 8"></svg>';
}
const xy = n => { const x = n.charCodeAt(0) - 97, y = 8 - n[1]; return S.me === 'b' ? [7.5 - x, 7.5 - y] : [x + .5, y + .5]; };
function arrows(list) {
  const a = $('arrows'); if (!a) return;
  a.innerHTML = list.map(([u, w, o]) => {
    const [x1, y1] = xy(u.slice(0, 2)), [x2, y2] = xy(u.slice(2, 4)), L = Math.hypot(x2 - x1, y2 - y1), dx = (x2 - x1) / L, dy = (y2 - y1) / L, h = w * 2.4;
    const ex = x2 - dx * h, ey = y2 - dy * h;
    return `<g opacity="${o}" fill="#1b55cf" stroke="#1b55cf"><path d="M${x1 + dx * .25} ${y1 + dy * .25}L${ex} ${ey}" stroke-width="${w}"/><path stroke="none" d="M${x2} ${y2}L${ex - dy * h * .62} ${ey + dx * h * .62}L${ex + dy * h * .62} ${ey - dx * h * .62}Z"/></g>`;
  }).join('');
}
function seg(id, v) { $(id).querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v)); }

const level = e => e < 1500 ? 'Anfänger bis Hobbyspieler' : e < 1800 ? 'solider Vereinsspieler' : e < 2100 ? 'starker Vereinsspieler' : e < 2400 ? 'Meisterniveau' : e < 2700 ? 'Großmeister' : e < 2850 ? 'Weltspitze' : 'stärker als jeder Mensch';
function eloText() { $('elo').value = S.elo; $('elov').textContent = `Spielstärke: ${S.elo >= 3190 ? 'volle Stärke' : 'etwa ' + S.elo + ' Elo'}, ${level(S.elo)}`; }
function show() {
  $('opp').checked = S.opp; $('elobox').hidden = !S.opp; $('oppbox').hidden = !!ed; eloText();
  seg('style', S.style); seg('risk', S.risk); $('riskbox').hidden = S.style !== 'a'; $('stylebox').hidden = !!ed;
  seg('me', S.me); seg('turn', ed ? ed.turn : fen().split(' ')[1]);
  $('edit').hidden = !ed; for (const i of ['best', 'lines', 'nav', 'more']) $(i).hidden = !!ed;
  $('guess').parentElement.hidden = !!ed; $('guess').checked = S.guess;
  $('bar').classList.toggle('flip', S.me === 'b');
  if (ed) { $('fb').hidden = true; return arrows([]); }
  $('back').disabled = !S.at; $('fwd').disabled = S.at >= S.moves.length;
  if (document.activeElement !== $('fen')) $('fen').value = fen();
  const f = fen(), g = new Chess(f), c = C(f), over = g.isGameOver();
  feedback();
  if (over) {
    const w = g.turn() === 'w' ? 'Schwarz' : 'Weiß';
    $('mv').textContent = g.isCheckmate() ? 'Schachmatt' : 'Remis'; $('why').textContent = g.isCheckmate() ? `${w} hat gewonnen.` : g.isStalemate() ? 'Patt: kein legaler Zug, aber kein Schach.' : 'Die Partie endet unentschieden.';
    $('meta').textContent = ''; $('lines').innerHTML = ''; arrows([]);
    $('bar').firstChild.style.height = (g.isCheckmate() ? (w === 'Weiß' ? 100 : 0) : 50) + '%'; $('deep').disabled = true; return;
  }
  $('deep').disabled = !ready;
  if (!ready) return;
  if (oppDue()) { $('mv').textContent = 'Gegner überlegt'; $('why').textContent = `Stockfish antwortet mit etwa ${S.elo} Elo.`; $('meta').textContent = ''; $('lines').innerHTML = ''; return arrows([]); }
  const lines = c ? c.lines.filter(Boolean) : [], hide = S.guess && !(fbData && fbData.after === f);
  if (!lines.length) { $('mv').textContent = 'Rechnet'; $('why').textContent = ''; $('meta').textContent = ''; $('lines').innerHTML = ''; arrows([]); return; }
  const top = lines[0], who = g.turn() === 'w' ? 'Weiß' : 'Schwarz';
  if (hide) {
    $('mv').textContent = `${who} am Zug`; $('why').textContent = 'Was würdest du spielen? Zieh die Figur auf dem Brett, danach siehst du die Auswertung.';
    $('meta').textContent = ''; $('lines').innerHTML = ''; arrows([]); $('bar').firstChild.style.height = '50%'; return;
  }
  $('bar').firstChild.style.height = Math.max(3, Math.min(97, win(top))) + '%';
  $('bar').setAttribute('aria-label', 'Bewertung ' + num(top));
  if (att(f)) return showAttack(f, lines, c);
  const m = sans(f, top.pv, 2);
  $('mv').textContent = `${who}: ${de(m[0].san)}`;
  $('why').textContent = words(m[0]) + '.' + (m[1] ? ` Erwartete Antwort: ${de(m[1].san)}.` : '');
  $('meta').textContent = `${S.sample && !S.at ? 'Beispielstellung. ' : ''}${verdict(top)} (${num(top)}), Tiefe ${c.depth}${c.done ? '' : ', rechnet noch'}`;
  $('lines').innerHTML = lines.slice(0, 5).map(l => line(f, l)).join('');
  arrows(lines.slice(0, 5).map((l, i) => [l.pv[0], THICK[i], FADE[i]]).reverse());
}

function line(f, l, tag) {
  let n = +f.split(' ')[5], t = '';
  sans(f, l.pv, 8).forEach((x, k) => { if (x.color === 'w') t += `${n}. `; else { if (!k) t += `${n}… `; n++; } t += de(x.san) + ' '; });
  return `<button class="ln" data-u="${l.pv[0]}"><strong>${num(l)}</strong><span>${tag ? `<em>${tag}</em>` : ''}${t}</span></button>`;
}
const cap = s => s[0].toUpperCase() + s.slice(1);
function showAttack(f, lines, c) {
  const r = rank_(f, lines, win, S.risk), a = r.list[0], m = sans(f, a.l.pv, 2), who = f.split(' ')[1] === 'w' ? 'Weiß' : 'Schwarz';
  const isBest = a === r.best, bm = sans(f, r.best.l.pv, 1)[0];
  $('mv').textContent = `${who}: ${de(m[0].san)}`;
  $('why').textContent = `${words(m[0])}. ` + (r.quiet ? 'Hier gibt es keinen guten Angriff, das ist der aktivste vernünftige Zug.' : a.why.length ? cap(a.why.join(', ')) + '.' : 'Aktivster Zug in dieser Stellung.') + (m[1] ? ` Erwartete Antwort: ${de(m[1].san)}.` : '');
  $('meta').textContent = (isBest ? 'Auch objektiv der beste Zug' : (a.loss < 1.5 ? `Kostet fast nichts gegenüber ${de(bm.san)}` : `Preis: ${num(a.l)} statt ${num(r.best.l)} mit ${de(bm.san)}`)) + `. ${verdict(a.l)}, Tiefe ${c.depth}${c.done ? '' : ', rechnet noch'}`;
  const top5 = r.list.slice(0, 5); if (!top5.includes(r.best)) top5[4] = r.best;
  const rest = r.rest.slice(0, 5 - top5.length);
  $('lines').innerHTML = top5.map(x => line(f, x.l, [x === r.best && 'Objektiv bester Zug', ...x.why.map(cap)].filter(Boolean).join(' · '))).join('') + rest.map(x => line(f, x.l, 'Kostet mehr als dein Risiko')).join('');
  arrows(top5.map((x, i) => [x.l.pv[0], THICK[i], FADE[i]]).reverse());
}

const THICK = [.2, .11, .08, .06, .06], FADE = [.85, .5, .38, .3, .3];
function feedback() {
  const el = $('fb'); if (!fbData || ![fbData.after, fbData.reply].includes(fen())) { el.hidden = true; return; }
  el.hidden = false;
  const b = deep(fbData.before), a = deep(fbData.after), mv = fbData.m, s = mv.color === 'w' ? 1 : -1, best = b && b.lines[0];
  const g = new Chess(fbData.after);
  let now = a && a.depth >= 10 ? a.lines[0] : null;
  if (g.isCheckmate()) now = { mate: s, cp: null }; else if (g.isGameOver()) now = { mate: null, cp: 0 };
  if (!best || b.depth < 10 || !now) { el.innerHTML = `<strong>${de(mv.san)}</strong><br>Dein Zug wird bewertet`; return; }
  const same = best.pv[0].slice(0, 4) === mv.from + mv.to, loss = same ? 0 : Math.max(0, (win(best) - win(now)) * s);
  const [t, x] = same ? ['Bester Zug', 'Genau das spielt auch die Engine.'] : loss < 2 ? ['Sehr guter Zug', 'Praktisch genauso stark wie der beste.'] : loss < 5 ? ['Guter Zug', 'Es gab nur eine etwas genauere Wahl.'] : loss < 10 ? ['Ungenau', 'Du gibst etwas Vorteil ab.'] : loss < 20 ? ['Fehler', 'Deine Stellung wird spürbar schlechter.'] : ['Grober Fehler', 'Damit verschenkst du sehr viel.'];
  const bm = sans(fbData.before, best.pv, 1)[0], r = a && a.lines[0] && !same && loss >= 5 ? sans(fbData.after, a.lines[0].pv, 1)[0] : null;
  let bold = '';
  if (att(fbData.before)) {
    const r = rank_(fbData.before, b.lines.filter(Boolean), win, S.risk), i = r.list.findIndex(c => c.l.pv[0].slice(0, 4) === mv.from + mv.to), w = sans(fbData.before, r.list[0].l.pv, 1)[0];
    bold = r.quiet || (i !== 0 && r.list[0] === r.best) ? '' : i === 0 ? ' Und genau der gesuchte Angriffszug!' : ` Aggressiver wäre ${de(w.san)}.`;
  }
  el.innerHTML = `<strong>${de(mv.san)}: ${t}</strong><br>${x}${bold}${same ? '' : ` Besser: ${de(bm.san)} (${num(best)} statt ${num(now)}).`}${fbData.said ? ` Gegner spielte ${de(fbData.said)}.` : r ? ` Stärkste Antwort: ${de(r.san)}.` : ''}`;
}

const redraw = () => { board(); analyse(); save(); };

// ---------- Ziehen ----------
function play(from, to, promotion) {
  const g = new Chess(fen()), opts = g.moves({ square: from, verbose: true }).filter(m => m.to === to);
  if (!opts.length) return false;
  if (opts[0].promotion && !promotion) {
    const box = $('promo').firstElementChild;
    box.innerHTML = ['q', 'r', 'b', 'n'].map(p => `<button data-p="${p}" aria-label="${NAME[p]}">${PIECES[g.turn() + p.toUpperCase()]}</button>`).join('');
    $('promo').hidden = false; box.onclick = e => { const b = e.target.closest('button'); if (b) { $('promo').hidden = true; play(from, to, b.dataset.p); } };
    return true;
  }
  const before = fen(), m = g.move({ from, to, promotion });
  S.fens = S.fens.slice(0, S.at + 1); S.moves = S.moves.slice(0, S.at);
  S.fens.push(g.fen()); S.moves.push({ from: m.from, to: m.to, san: m.san }); S.at++;
  fbData = { before, after: g.fen(), m }; sel = null; uns = []; $('note').hidden = true; redraw(); return true;
}
function reply(u) {
  const g = new Chess(fen()), before = fen(); let m; try { m = g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { return; }
  S.fens.push(g.fen()); S.moves.push({ from: m.from, to: m.to, san: m.san }); S.at++;
  if (fbData && fbData.after === before) { fbData.reply = g.fen(); fbData.said = m.san; }
  sel = null; redraw();
}
let drag = null;
const at = e => document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.sq')?.dataset.n;
$('board').addEventListener('pointerdown', e => {
  const n = at(e); if (!n) return; e.preventDefault();
  if (ed) { const i = (8 - n[1]) * 8 + n.charCodeAt(0) - 97; ed.cells[i] = ed.cells[i] === ed.tool ? '' : ed.tool; uns = uns.filter(k => k !== i); board(); castles(); return; }
  if (sel && sel !== n && play(sel, n)) return;
  const g = new Chess(fen()), p = g.get(n), again = sel === n;
  sel = p && p.color === g.turn() ? n : null; board(); show();
  if (sel) { const el = $('board').querySelector(`[data-n="${n}"]`); drag = { n, el, svg: el.querySelector('svg'), x: e.clientX, y: e.clientY, again }; try { $('board').setPointerCapture(e.pointerId); } catch {} }
});
$('board').addEventListener('pointermove', e => {
  if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.on && Math.hypot(dx, dy) < 6) return;
  if (!drag.on) { drag.on = true; drag.svg = $('board').querySelector(`[data-n="${drag.n}"] svg`); drag.svg.parentElement.classList.add('drag'); }
  $('board').querySelector(`[data-n="${drag.n}"] svg`).style.transform = `translate(${dx}px,${dy}px) scale(1.25)`;
});
const drop = e => {
  if (!drag) return; const d = drag; drag = null;
  if (d.on) { const n = e.type === 'pointerup' && at(e); if (!(n && n !== d.n && play(d.n, n))) { board(); show(); } }
  else if (d.again) { sel = null; board(); show(); }
};
$('board').addEventListener('pointerup', drop); $('board').addEventListener('pointercancel', drop);

// ---------- Stellung setzen und prüfen ----------
const king = (cells, c) => cells.indexOf(c + 'K');
function rights(cells) {
  const k = (i, p) => cells[i] === p;
  return { K: k(60, 'wK') && k(63, 'wR'), Q: k(60, 'wK') && k(56, 'wR'), k: k(4, 'bK') && k(7, 'bR'), q: k(4, 'bK') && k(0, 'bR') };
}
function toFen(cells, turn, cast) {
  let s = '';
  for (let r = 0; r < 8; r++) { let n = 0; for (let c = 0; c < 8; c++) { const p = cells[r * 8 + c]; if (!p) { n++; continue; } if (n) s += n; n = 0; s += p[0] === 'w' ? p[1] : p[1].toLowerCase(); } if (n) s += n; if (r < 7) s += '/'; }
  const R = rights(cells), cr = ['K', 'Q', 'k', 'q'].filter(x => R[x] && (!cast || cast[x] !== false)).join('') || '-';
  return `${s} ${turn} ${cr} - 0 1`;
}
const inCheck = (f, c) => { const p = f.split(' '); p[1] = c; p[3] = '-'; return new Chess(p.join(' ')).inCheck(); };
// Liefert {fen, info} oder {err}
function check(cells, turn, cast) {
  for (const c of ['w', 'b']) {
    const who = c === 'w' ? 'Weiß' : 'Schwarz', n = cells.filter(x => x === c + 'K').length, own = cells.filter(x => x[0] === c);
    if (n !== 1) return { err: n ? `${who} hat mehr als einen König.` : `Der König von ${who} fehlt.` };
    if (own.length > 16 || own.filter(x => x[1] === 'P').length > 8) return { err: `${who} hat zu viele Figuren.` };
  }
  if (cells.some((x, i) => x[1] === 'P' && (i < 8 || i > 55))) return { err: 'Bauern können nicht auf der ersten oder letzten Reihe stehen.' };
  let f = toFen(cells, turn, cast), v = validateFen(f); if (!v.ok) return { err: 'Diese Stellung ist nicht möglich.' };
  const opp = turn === 'w' ? 'b' : 'w';
  try {
    if (inCheck(f, opp)) {
      if (inCheck(f, turn)) return { err: 'Beide Könige stehen im Schach. Eine Figur stimmt nicht.' };
      return { fen: toFen(cells, opp, cast), info: `${opp === 'w' ? 'Weiß' : 'Schwarz'} steht im Schach und muss deshalb am Zug sein.` };
    }
  } catch { return { err: 'Diese Stellung ist nicht möglich.' }; }
  return { fen: f };
}
const cellsOf = f => new Chess(f).board().flat().map(p => p ? p.color + p.type.toUpperCase() : '');
function setPos(f, sample = false) { S.fens = [f]; S.moves = []; S.at = 0; S.sample = sample; fbData = null; sel = null; ed = null; redraw(); }
function note(text, buttons = [], pic) {
  const el = $('note'); el.hidden = false; el.replaceChildren();
  const p = document.createElement('p'); p.textContent = text;
  if (pic) { const d = document.createElement('div'); d.className = 'pic'; d.append(pic, p); el.append(d); } else el.append(p);
  if (buttons.length) { const r = document.createElement('div'); r.className = 'row'; for (const [t, fn] of buttons) { const b = document.createElement('button'); b.textContent = t; b.onclick = fn; r.append(b); } el.append(r); }
}

// ---------- Korrigieren ----------
function edit(cells, turn) {
  ed = { cells: cells.slice(), turn, tool: '', cast: {} }; sel = null; if (job && !job.stopped) { job.stopped = true; waiting = null; W.postMessage('stop'); }
  palette(); castles(); board(); show();
}
function palette() {
  $('pal').innerHTML = ['wP', 'wN', 'wB', 'wR', 'wQ', 'wK', '', 'bP', 'bN', 'bB', 'bR', 'bQ', 'bK'].map(p => `<button data-p="${p}" aria-pressed="${ed.tool === p}" aria-label="${p ? NAME[p[1].toLowerCase()] + (p[0] === 'w' ? ' weiß' : ' schwarz') : 'Feld leeren'}">${p ? PIECES[p] : '<svg viewBox="0 0 45 45"><path d="M13 13L32 32M32 13L13 32" stroke="#fff" stroke-width="5" stroke-linecap="round"/></svg>'}</button>`).join('');
}
function castles() {
  const R = rights(ed.cells), T = { K: 'Weiß kurz', Q: 'Weiß lang', k: 'Schwarz kurz', q: 'Schwarz lang' }, on = Object.keys(T).filter(k => R[k]);
  $('cast').innerHTML = on.length ? '<span class="small" style="width:100%">Rochade noch erlaubt</span>' + on.map(k => `<label class="ck"><input type="checkbox" id="c-${k}" data-c="${k}" ${ed.cast[k] === false ? '' : 'checked'}>${T[k]}</label>`).join('') : '';
}
$('pal').onclick = e => { const b = e.target.closest('button'); if (b) { ed.tool = b.dataset.p; palette(); } };
$('cast').onchange = e => { ed.cast[e.target.dataset.c] = e.target.checked; };
$('done').onclick = () => {
  const r = check(ed.cells, ed.turn, ed.cast); if (r.err) return note(r.err);
  uns = []; $('note').hidden = true; setPos(r.fen); if (r.info) note(r.info);
};
$('rot').onclick = () => { ed.cells.reverse(); uns = uns.map(i => 63 - i); S.me = S.me === 'w' ? 'b' : 'w'; board(); castles(); show(); };
$('clear').onclick = () => { ed.cells.fill(''); uns = []; board(); castles(); };

// ---------- Screenshot ----------
async function openShot(file) {
  if (!file) return;
  note('Brett wird gesucht');
  try {
    const url = URL.createObjectURL(file), im = new Image(); im.src = url; await im.decode();
    const k = Math.min(1, 1800 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    shot = { c, img: x.getImageData(0, 0, c.width, c.height) };
  } catch { return note('Dieses Bild lässt sich nicht öffnen. Nimm einen Screenshot als PNG oder JPG.'); }
  await new Promise(r => setTimeout(r, 30));
  const b = findBoard(shot.img);
  if (!b || b.quality < .6) { shot.box = b || centre(); crop(); return; }
  shot.box = b; readShot();
}
const centre = () => { const { width: w, height: h } = shot.img, s = Math.min(w, h) * .96; return { x: (w - s) / 2, y: (h - s) / 2, size: s }; };
function readShot() {
  const r = readBoard(shot.img, shot.box);
  let { cells, unsure, whiteBottom, mover } = r;
  if (!whiteBottom) { cells = cells.slice().reverse(); unsure = unsure.map(i => 63 - i); }
  S.me = whiteBottom ? 'w' : 'b';
  const turn = mover ? (mover === 'w' ? 'b' : 'w') : S.me;
  applyShot(cells, turn, unsure, !!mover);
}
function applyShot(cells, turn, unsure, sure) {
  const pic = document.createElement('canvas'); pic.width = pic.height = 288;
  pic.getContext('2d').drawImage(shot.c, shot.box.x, shot.box.y, shot.box.size, shot.box.size, 0, 0, 288, 288);
  const r = check(cells, turn), fix = ['Korrigieren', () => { uns = unsure; edit(ed ? ed.cells : cellsOf(fen()), ed ? ed.turn : fen().split(' ')[1]); }];
  const turnaround = ['Falsch herum', () => { S.me = S.me === 'w' ? 'b' : 'w'; const t = ed ? ed.turn : fen().split(' ')[1]; applyShot((ed ? ed.cells : cellsOf(fen())).slice().reverse(), sure ? t : t === 'w' ? 'b' : 'w', unsure.map(i => 63 - i), sure); }];
  const recrop = ['Ausschnitt', crop];
  uns = unsure;
  if (r.err) { edit(cells, turn); return note(r.err + ' Bitte unten korrigieren.', [recrop], pic); }
  setPos(r.fen);
  const t = fen().split(' ')[1] === 'w' ? 'Weiß' : 'Schwarz';
  note(`Stellung gelesen, ${t} ist am Zug${sure || r.info ? '' : ' (angenommen)'}. ${unsure.length ? 'Orange umrandete Felder bitte prüfen.' : 'Vergleiche kurz mit deinem Bild.'}`, [fix, turnaround, recrop], pic);
}
let view = null;
function crop() {
  $('crop').hidden = false; $('note').hidden = true;
  const st = $('stage'), w = st.clientWidth, h = st.clientHeight, k = Math.min(w / shot.c.width, h / shot.c.height);
  st.querySelector('canvas')?.remove(); const c = document.createElement('canvas'); const cw = shot.c.width * k, ch = shot.c.height * k;
  c.width = cw * 2; c.height = ch * 2; c.style.cssText = `width:${cw}px;height:${ch}px;left:${(w - cw) / 2}px;top:${(h - ch) / 2}px`;
  c.getContext('2d').drawImage(shot.c, 0, 0, c.width, c.height); st.prepend(c);
  view = { k, ox: (w - cw) / 2, oy: (h - ch) / 2, b: { ...shot.box } }; frame();
}
function frame() { const { k, ox, oy, b } = view; $('frame').style.cssText = `left:${ox + b.x * k}px;top:${oy + b.y * k}px;width:${b.size * k}px;height:${b.size * k}px`; }
let fd = null;
$('frame').addEventListener('pointerdown', e => { e.preventDefault(); $('frame').setPointerCapture(e.pointerId); fd = { x: e.clientX, y: e.clientY, b: { ...view.b }, m: e.target.className }; });
$('frame').addEventListener('pointermove', e => {
  if (!fd) return; const dx = (e.clientX - fd.x) / view.k, dy = (e.clientY - fd.y) / view.k, b = view.b, d = (dx + dy) / 2;
  if (fd.m === 'z') b.size = Math.max(80, fd.b.size + d); else if (fd.m === 'a') { const s = Math.max(80, fd.b.size - d); b.x = fd.b.x + fd.b.size - s; b.y = fd.b.y + fd.b.size - s; b.size = s; } else { b.x = fd.b.x + dx; b.y = fd.b.y + dy; }
  frame();
});
$('frame').addEventListener('pointerup', () => { fd = null; });
$('cropok').onclick = () => { shot.box = view.b; $('crop').hidden = true; readShot(); };
$('cropno').onclick = () => { $('crop').hidden = true; };

// ---------- Bedienung ----------
$('open').onclick = () => $('shot-file').click();
$('shot-file').onchange = e => { openShot(e.target.files[0]); e.target.value = ''; };
addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/')); if (f) openShot(f); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); openShot(e.dataTransfer.files[0]); });
$('me').onclick = e => { const v = e.target.dataset.v; if (v) { S.me = v; if (ed) { board(); show(); } else redraw(); } };
for (const k of ['style', 'risk']) $(k).onclick = e => { const v = e.target.dataset.v; if (v) { S[k] = v; redraw(); } };
$('turn').onclick = e => {
  const v = e.target.dataset.v; if (!v) return;
  if (ed) { ed.turn = v; return show(); }
  const p = fen().split(' '); if (p[1] === v) return;
  if (inCheck(fen(), p[1])) return note(`${p[1] === 'w' ? 'Weiß' : 'Schwarz'} steht im Schach und muss deshalb am Zug sein.`);
  p[1] = v; p[3] = '-'; setPos(p.join(' '), S.sample && !S.at);
};
// Im Spiel gegen Stockfish springt Zurück/Vor immer zu meinem nächsten Zug.
const step = d => { do { S.at += d; } while (S.opp && S.at > 0 && S.at < S.moves.length && fen().split(' ')[1] !== S.me); sel = null; redraw(); };
$('back').onclick = () => { if (S.at) step(-1); };
$('fwd').onclick = () => { if (S.at < S.moves.length) step(1); };
$('opp').onchange = e => { S.opp = e.target.checked; redraw(); };
$('elo').oninput = e => { S.elo = +e.target.value; eloText(); };
$('elo').onchange = () => redraw();
$('deep').onclick = () => analyse(25000);
$('lines').onclick = e => { const b = e.target.closest('.ln'); if (b) { const u = b.dataset.u; play(u.slice(0, 2), u.slice(2, 4), u[4]); } };
$('guess').onchange = e => { S.guess = e.target.checked; show(); save(); };
$('ed').onclick = () => { $('note').hidden = true; edit(cellsOf(fen()), fen().split(' ')[1]); $('board').scrollIntoView({ block: 'nearest' }); };
$('start').onclick = () => { $('note').hidden = true; uns = []; setPos(START); };
$('load').onclick = () => {
  const p = $('fen').value.trim().split(/\s+/), f = [p[0], p[1] || 'w', p[2] || '-', p[3] || '-', p[4] || '0', p[5] || '1'].join(' ');
  if (!validateFen(f).ok) return note('Das ist keine gültige FEN.');
  const c = check(cellsOf(f), f.split(' ')[1]); if (c.err || c.info) return note(c.err || c.info);
  uns = []; $('note').hidden = true; $('fen').blur(); setPos(f);
};
$('copy').onclick = async e => { const b = e.currentTarget; try { await navigator.clipboard.writeText(fen()); b.textContent = 'Kopiert'; } catch { $('fen').select(); b.textContent = 'Markiert'; } setTimeout(() => { b.textContent = 'FEN kopieren'; }, 1500); };

// ---------- Start ----------
function boot(d) {
  let s = d && d.S; if (!s) { try { s = JSON.parse(localStorage.getItem(KEY)); } catch {} }
  if (s && Array.isArray(s.fens) && s.fens.every(f => validateFen(f).ok) && s.fens[s.at]) S = { ...S, ...s };
  board(); show(); startEngine();
}
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ S }));
if (hot?.ready) hot.ready(boot); else boot(hot?.data ?? {});
