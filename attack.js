// Bewertet, wie angriffslustig ein Zug ist. Die Stärke prüft weiterhin Stockfish.
import { Chess } from './chess.js';

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const file = s => s.charCodeAt(0) - 97, rank = s => +s[1];
const dist = (a, b) => Math.max(Math.abs(file(a) - file(b)), Math.abs(rank(a) - rank(b)));

function look(g, me) { // Material und Druck auf die Felder um den gegnerischen König
  let mat = 0, king = '', queens = 0, force = 0;
  for (const row of g.board()) for (const p of row) if (p) {
    mat += p.color === me ? VAL[p.type] : -VAL[p.type];
    if (p.color === me && p.type !== 'p') force += VAL[p.type];
    if (p.type === 'k' && p.color !== me) king = p.square;
    if (p.type === 'q' && p.color === me) queens++;
  }
  const hit = new Set(); let press = 0;
  for (let f = -1; f <= 1; f++) for (let r = -1; r <= 1; r++) {
    const x = file(king) + f, y = rank(king) + r; if (x < 0 || x > 7 || y < 1 || y > 8) continue;
    for (const s of g.attackers('abcdefgh'[x] + y, me)) { hit.add(s); press += g.get(s).type === 'p' ? .5 : 1; }
  }
  return { mat, king, queens, force, press: press * .5 + hit.size };
}

const memo = new Map();
// Liefert { score, why: [Gründe] }
export function attack(fen, pv) {
  const key = fen + pv.slice(0, 9).join(''); if (memo.has(key)) return memo.get(key);
  const g = new Chess(fen), me = g.turn(), opp = me === 'w' ? 'b' : 'w', a = look(g, me), why = []; let s = 0;
  const mv = u => g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  const m = mv(pv[0]), up = r => me === 'w' ? r : 9 - r;
  if (g.isCheckmate()) { s += 50; why.push('setzt matt'); }
  else if (g.inCheck()) { s += 2.5; why.push('gibt Schach'); }
  const b = look(g, me), end = a.force <= 9, dp = (b.press - a.press) * (end ? .3 : 1); // im Endspiel zählt Königsdruck wenig
  if (m.piece !== 'k') s += Math.max(-1.5, Math.min(3, dp * .8));
  if (dp >= 1.5 && m.piece !== 'k') why.push('erhöht den Druck auf den König');
  if (!end && m.piece === 'p' && Math.abs(file(m.to) - file(a.king)) <= 2 && up(rank(m.to)) >= 4 && Math.abs(file(m.to) - 3.5) > 1) { s += 1.6; why.push('Bauernsturm gegen den König'); }
  if ('nbrq'.includes(m.piece)) {
    const d = dist(m.from, a.king) - dist(m.to, a.king); s += Math.max(-1.2, Math.min(1, d * .35));
    if (up(rank(m.to)) < up(rank(m.from)) && !m.captured) s -= 1;
  }
  if (/^O-O/.test(m.san)) { const side = m.san.startsWith('O-O-O') ? 0 : 1; s += (file(a.king) >= 5 && !side) || (file(a.king) <= 2 && side) ? 1.8 : -.3; }
  // Angebot: die Figur steht dort zum Schlagen
  const at = g.attackers(m.to, opp).map(x => VAL[g.get(x).type]), own = VAL[m.piece] - (m.captured ? VAL[m.captured] : 0);
  const offer = at.length && own >= 1 && m.piece !== 'p' && (Math.min(...at) < VAL[m.piece] || !g.attackers(m.to, me).length);
  // Wie geht es in der Hauptvariante weiter?
  let calm = 0; const own_ = [];
  for (let i = 1; i < Math.min(9, pv.length); i++) {
    let x; try { x = mv(pv[i]); } catch { break; }
    if (i % 2 === 0) { if (g.isCheckmate()) s += 6; else if (g.inCheck()) s += .7; }
    const l = look(g, me); if (i % 2 === 0) own_.push(l.mat - a.mat); if (i < 7) calm = l;
    if (i === 1 && x.to === m.to && m.captured && Math.abs(own) < 1) s -= .8; // bloßer Abtausch
    if (l.queens < a.queens && x.captured === 'q') s -= 1.5;
  }
  // Echtes Opfer: über zwei eigene Züge hinweg bleibt weniger Material auf dem Brett
  const low = Math.min(0, Math.max(own_[0] ?? 0, own_[1] ?? 0), Math.max(own_[1] ?? 0, own_[2] ?? 0));
  if (calm && !end) s += Math.max(-1, Math.min(2, (calm.press - b.press) * .3));
  if (low <= -1) { s += 1.5 + Math.min(3, -low * .7); why.unshift(low <= -2 ? 'opfert Material für Angriff' : 'gibt einen Bauern für Initiative'); }
  else if (offer) { s += 1.5; why.push('bietet eine Figur an'); }
  if (m.captured && !why.length) { s += .5; why.push('schlägt und öffnet das Spiel'); }
  const out = { score: s, why: why.slice(0, 2) }; if (memo.size > 3000) memo.clear(); memo.set(key, out); return out;
}

// Erlaubter Preis in Prozentpunkten Gewinnchance
export const RISK = { s: 3, m: 7, w: 14 }, FEAR = { s: .4, m: .18, w: .04 };
// lines: Engine-Varianten, win(l): Gewinnchance für Weiß. Liefert sortierte Kandidaten.
export function rank_(fen, lines, win, risk) {
  const sg = fen.split(' ')[1] === 'w' ? 1 : -1, seen = new Set();
  const L = lines.filter(l => l && !seen.has(l.pv[0]) && seen.add(l.pv[0]));
  const best = L[0], mateNow = best.mate !== null && best.mate * sg > 0, my = l => sg > 0 ? win(l) : 100 - win(l);
  const all = L.map(l => { const loss = Math.max(0, my(best) - my(l)), a = attack(fen, l.pv); return { l, loss, ...a, value: a.score - loss * FEAR[risk] }; });
  const out = all.filter(c => c.l === best || (!mateNow && c.loss <= RISK[risk] && !(my(best) >= 42 && my(c.l) < 36)));
  out.sort((x, y) => y.value - x.value);
  const rest = all.filter(c => !out.includes(c)).sort((x, y) => x.loss - y.loss); // zu teuer fürs gewählte Risiko
  return { list: out, rest, best: out.find(c => c.l === best), quiet: out[0].score < 1.2 };
}
