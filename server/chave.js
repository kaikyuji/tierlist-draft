// Chaveamento (fase de grupos) sem configuração: grupos fixos por liga, resultados no estado (state.chave).
// Shared by the server (app.js) and the tests. No I/O here.

// Pontos por partida, igual ao padrão do Challonge.
export const POINTS = { win: 1, tie: 0.5, loss: 0 };
export const ADVANCE = 4; // passam os 4 primeiros de cada grupo

// Grupos fixos por liga. Jogadores em ordem de seed; rodadas com os jogos na ordem do Challonge (#1, #2, ...).
export const SEEDS = {
  'galaaxy-ndc-6a5r': {
    groups: [
      { name: 'A', players: ['PVS', 'Civicvictor', 'Edmario', 'Penna', 'Liipe', 'Promelix'], rounds: [
        [['Promelix', 'PVS'], ['Edmario', 'Liipe'], ['Civicvictor', 'Penna']],
        [['Liipe', 'Civicvictor'], ['Penna', 'Promelix'], ['PVS', 'Edmario']],
        [['Penna', 'Liipe'], ['Civicvictor', 'PVS'], ['Promelix', 'Edmario']],
        [['Edmario', 'Civicvictor'], ['PVS', 'Penna'], ['Liipe', 'Promelix']],
        [['Penna', 'Edmario'], ['Promelix', 'Civicvictor'], ['Liipe', 'PVS']],
      ] },
      { name: 'B', players: ['Gralak', 'Edumito', 'Sandro', 'Galaaxy', 'Jeff', 'iTz'], rounds: [
        [['iTz', 'Gralak'], ['Edumito', 'Jeff'], ['Sandro', 'Galaaxy']],
        [['Jeff', 'Sandro'], ['Galaaxy', 'iTz'], ['Gralak', 'Edumito']],
        [['Galaaxy', 'Jeff'], ['Sandro', 'Gralak'], ['iTz', 'Edumito']],
        [['Edumito', 'Sandro'], ['Gralak', 'Galaaxy'], ['Jeff', 'iTz']],
        [['Galaaxy', 'Edumito'], ['iTz', 'Sandro'], ['Jeff', 'Gralak']],
      ] },
      { name: 'C', players: ['Goias', 'Pablo', 'Katana', 'Xyasu', 'Leodog', 'Ennd'], rounds: [
        [['Ennd', 'Goias'], ['Pablo', 'Leodog'], ['Katana', 'Xyasu']],
        [['Leodog', 'Katana'], ['Xyasu', 'Ennd'], ['Goias', 'Pablo']],
        [['Xyasu', 'Leodog'], ['Katana', 'Goias'], ['Ennd', 'Pablo']],
        [['Pablo', 'Katana'], ['Goias', 'Xyasu'], ['Leodog', 'Ennd']],
        [['Xyasu', 'Pablo'], ['Ennd', 'Katana'], ['Leodog', 'Goias']],
      ] },
      { name: 'D', players: ['Skyver', 'Yuji', 'Nanoluck', 'MetalGraymon', 'Leo1019', 'Breno'], rounds: [
        [['Breno', 'Skyver'], ['Yuji', 'Leo1019'], ['Nanoluck', 'MetalGraymon']],
        [['Leo1019', 'Nanoluck'], ['MetalGraymon', 'Breno'], ['Skyver', 'Yuji']],
        [['MetalGraymon', 'Leo1019'], ['Nanoluck', 'Skyver'], ['Breno', 'Yuji']],
        [['Yuji', 'Nanoluck'], ['Skyver', 'MetalGraymon'], ['Leo1019', 'Breno']],
        [['MetalGraymon', 'Yuji'], ['Breno', 'Nanoluck'], ['Leo1019', 'Skyver']],
      ] },
    ],
  },
};

export function seedFor(slug) { return SEEDS[slug] || null; }

// Estado inicial da chave a partir do seed: { v, groups: [{ name, players }], matches: [...] }.
// Match: { id: 'A1', group, round, n, a, b, bo, winner, games: [], at, by }.
export function buildChave(seed) {
  const groups = [], matches = [];
  for (const g of seed.groups) {
    groups.push({ name: g.name, players: g.players.slice() });
    let n = 0;
    g.rounds.forEach((ms, ri) => ms.forEach(([a, b]) => {
      n++;
      matches.push({ id: g.name + n, group: g.name, round: ri + 1, n, a, b, bo: 1, winner: null, games: [], at: null, by: null });
    }));
  }
  return { v: 1, groups, matches };
}

// state.chave se já existe; senão monta do seed (sem gravar). null = liga sem chaveamento.
export function chaveOf(slug, state) {
  if (state && state.chave) return state.chave;
  const s = seedFor(slug);
  return s ? buildChave(s) : null;
}

export function needWins(bo) { return Math.floor((bo || 1) / 2) + 1; }
// Vitórias em jogos (sets) de cada lado: { a, b }.
export function gameWins(m) {
  const w = { a: 0, b: 0 };
  (m.games || []).forEach((g) => { if (g.w === m.a) w.a++; else if (g.w === m.b) w.b++; });
  return w;
}

// Classificação de um grupo. Linhas: { coach, pos, seed, w, l, t, tb, gw, gl, gt, pts, hist: ['W'|'L'|'T'] }.
// Ordem: pontos, confronto direto entre os empatados (TB), vitórias em sets, seed.
export function standings(chave, gname) {
  const g = (chave.groups || []).find((x) => x.name === gname);
  if (!g) return [];
  const row = {};
  g.players.forEach((c, i) => { row[c] = { coach: c, pos: 0, seed: i + 1, w: 0, l: 0, t: 0, tb: 0, gw: 0, gl: 0, gt: 0, pts: 0, hist: [] }; });
  const done = (chave.matches || []).filter((m) => m.group === gname && m.winner && row[m.a] && row[m.b])
    .sort((x, y) => x.round - y.round || x.n - y.n);
  for (const m of done) {
    const W = m.winner === m.a ? m.a : m.b, L = W === m.a ? m.b : m.a;
    row[W].w++; row[L].l++;
    row[W].pts += POINTS.win; row[L].pts += POINTS.loss;
    row[W].hist.push('W'); row[L].hist.push('L');
    const gw = gameWins(m);
    // Resultado lançado sem jogos (não deveria acontecer, mas não deixa o set sumir): conta 1 jogo para o vencedor.
    if (!gw.a && !gw.b) { if (W === m.a) gw.a = 1; else gw.b = 1; }
    row[m.a].gw += gw.a; row[m.a].gl += gw.b; row[m.b].gw += gw.b; row[m.b].gl += gw.a;
  }
  // TB: pontos só nos jogos entre os que estão empatados em pontos (0 se ninguém empata com ele).
  const byPts = {};
  g.players.forEach((c) => { (byPts[row[c].pts] = byPts[row[c].pts] || []).push(c); });
  Object.values(byPts).forEach((tied) => {
    if (tied.length < 2) return;
    const set = new Set(tied);
    for (const m of done) if (set.has(m.a) && set.has(m.b)) row[m.winner].tb += POINTS.win;
  });
  return g.players.slice()
    .sort((x, y) => (row[y].pts - row[x].pts) || (row[y].tb - row[x].tb) || (row[y].gw - row[x].gw) || (row[x].seed - row[y].seed))
    .map((c, i) => Object.assign(row[c], { pos: i + 1 }));
}

// ---------- replays do Showdown ----------
export function toID(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
// O replay em si é lido por replay.js (parseReplay/fetchReplay). Aqui só ligamos os lados aos coaches
// e guardamos o mínimo para as estatísticas (KDR) depois.
export function slimReplay(r) {
  const side = (x) => x && { player: x.player, brought: x.brought || [], fainted: x.fainted || [], kills: x.kills || {},
    mons: (x.mons || []).map((m) => ({ species: m.species, base: m.base, kills: m.kills, fainted: !!m.fainted })) };
  return { id: r.id || null, formatid: r.formatid || null, players: r.players || [], winner: r.winner || null, tie: !!r.tie, forfeit: !!r.forfeit, turns: r.turns || 0,
    sides: { p1: side(r.sides && r.sides.p1), p2: side(r.sides && r.sides.p2) } };
}
// rep: saída de parseReplay ({ players: [p1, p2], winner: nome|null, ... }).
export function winSideOf(rep) {
  const w = toID(rep && rep.winner), ids = ((rep && rep.players) || []).map(toID);
  return !w ? null : w === ids[0] ? 'p1' : w === ids[1] ? 'p2' : null;
}
// Qual lado do replay é o coach A. accA/accB: nicks do Showdown de cada coach (perfil).
// Pelas contas; senão pelo nome do coach; senão pelo vencedor escolhido (quem venceu é o lado que venceu o replay).
// Devolve { aSide: 'p1'|'p2'|null, by: 'contas'|'nome'|'vencedor'|null, warn }.
export function sidesOf(rep, m, winner, accA, accB) {
  const ids = (rep.players || []).map(toID), winSide = winSideOf(rep);
  const A = new Set((accA || []).map(toID).filter(Boolean)), B = new Set((accB || []).map(toID).filter(Boolean));
  let aSide = null, by = null;
  if (A.has(ids[0]) && B.has(ids[1])) { aSide = 'p1'; by = 'contas'; }
  else if (A.has(ids[1]) && B.has(ids[0])) { aSide = 'p2'; by = 'contas'; }
  else if (toID(m.a) === ids[0] || toID(m.b) === ids[1]) { aSide = 'p1'; by = 'nome'; }
  else if (toID(m.a) === ids[1] || toID(m.b) === ids[0]) { aSide = 'p2'; by = 'nome'; }
  else if (winSide) { aSide = winner === m.a ? winSide : winSide === 'p1' ? 'p2' : 'p1'; by = 'vencedor'; }
  let warn = null;
  if (aSide && by !== 'vencedor' && winSide) {
    const repWinner = winSide === aSide ? m.a : m.b;
    if (repWinner !== winner) warn = 'No replay quem venceu foi ' + repWinner + ', mas o resultado salvo diz ' + winner + '.';
  }
  if (!winSide) warn = 'O replay não tem vencedor (empate ou batalha incompleta).';
  if (by === 'vencedor') warn = (warn ? warn + ' ' : '') + 'Os nicks do replay (' + rep.players.join(' × ') + ') não batem com as contas do Showdown dos coaches: lados ligados pelo vencedor escolhido.';
  return { aSide, by, warn };
}
