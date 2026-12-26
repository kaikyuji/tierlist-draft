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
// O que fica gravado por jogo (estado da liga): o necessário para KDR e estatísticas por Pokémon, sem o log nem a linha do tempo.
// Um jogo fica em ~4-6 KB (o resultado completo do parseReplay passa de 15 KB).
const MON_KEYS = ['species', 'base', 'kills', 'passiveKills', 'deaths', 'koTurn', 'killedBy', 'victims', 'lead', 'switchesIn', 'turnsActive', 'pivots', 'hazardsSet', 'hazardsRemoved',
  'damageDealt', 'indirectDamage', 'healing', 'crits', 'megaEvolved', 'tera', 'item', 'ability', 'hpLeft', 'score', 'mvp'];
export function slimReplay(r) {
  const mon = (m) => {
    const o = {};
    for (const k of MON_KEYS) if (m[k] !== undefined && m[k] !== null && !(Array.isArray(m[k]) && !m[k].length) && !(typeof m[k] === 'object' && !Array.isArray(m[k]) && !Object.keys(m[k]).length)) o[k] = m[k];
    o.fainted = !!m.fainted; o.kills = m.kills || 0;
    if (m.damageTaken != null) o.damageTaken = typeof m.damageTaken === 'number' ? m.damageTaken : m.damageTaken.total || 0;
    if (m.damageTaken && m.damageTaken.hazards) o.hazDmg = m.damageTaken.hazards;
    if (m.statusInflicted && m.statusInflicted.length) o.statusN = m.statusInflicted.length;
    return o;
  };
  const side = (x) => x && { player: x.player, brought: x.brought || [], fainted: x.fainted || [], kills: x.kills || {}, totals: x.totals || null, mons: (x.mons || []).map(mon),
    preview: x.preview || [], unused: unusedOf(x.preview, x.mons) };
  return { id: r.id || null, formatid: r.formatid || null, players: r.players || [], winner: r.winner || null, tie: !!r.tie, forfeit: !!r.forfeit, turns: r.turns || 0,
    score: r.score || null, mvp: r.mvp || null, firstBlood: r.firstBlood || null, biggestHit: r.biggestHit || null, highlights: (r.highlights || []).slice(0, 8),
    sides: { p1: side(r.sides && r.sides.p1), p2: side(r.sides && r.sides.p2) } };
}
// Pokémon da prévia (|poke|) que não entraram na batalha. A prévia pode ser genérica ("Sneasel" para Sneasel-Hisui, "Urshifu" para
// Urshifu-*) e não mostra a Mega: primeiro casa pelo nome exato, depois pela espécie base (parte antes do primeiro "-").
export function unusedOf(preview, mons) {
  const left = (mons || []).map((m) => ({ s: toID(m.species), b: toID(m.base), root: toID(String(m.species || '').split('-')[0]) })), out = [], rest = [];
  for (const p of preview || []) {
    const i = left.findIndex((m) => m.s === toID(p) || m.b === toID(p));
    if (i >= 0) left.splice(i, 1); else rest.push(p);
  }
  for (const p of rest) {
    const i = left.findIndex((m) => m.root === toID(String(p).split('-')[0]));
    if (i >= 0) left.splice(i, 1); else out.push(p);
  }
  return out;
}
// O que a página recebe em cada poll: só o que a tela usa (portraits, K/D, destaques).
export function viewStats(st) {
  if (!st) return null;
  const side = (x) => x && { player: x.player, mons: (x.mons || []).map((m) => ({ species: m.species, base: m.base, kills: m.kills || 0, fainted: !!m.fainted })), unused: x.unused || [], totals: x.totals ? { pivots: x.totals.pivots, switches: x.totals.switches, hazardsSet: x.totals.hazardsSet } : null };
  return { players: st.players, winner: st.winner, turns: st.turns, score: st.score || null, mvp: st.mvp || null, highlights: (st.highlights || []).slice(0, 5), sides: { p1: side(st.sides && st.sides.p1), p2: side(st.sides && st.sides.p2) } };
}
// ---------- estatísticas do chaveamento (aba Estatísticas) ----------
// Soma os jogos da fase de grupos que têm replay lido e lado ligado ao coach. A página recebe:
//  n: jogos contados;
//  mons: uma linha por coach + espécie base (a Mega soma no base), com totais e o log [partida, KOs, desmaiou, venceu, não entrou,
//    dano direto, dano indireto] (os dois últimos só quando entrou);
//  games: um resumo curto por jogo, para a página montar Jogadores e Recordes com o filtro de grupo/time.
//    pk: 1 quando o jogo separa KOs diretos e passivos (gravado depois do campo passiveKills; antes disso, só reprocessando).
// ind (dano indireto), pk (KOs passivos), dt/it (dano direto/indireto do time) e as duas casas novas do log vieram depois:
// a página trata a falta deles como dado ausente.
// Os nomes do draft (portraits, "Sneasel" -> Hisuian Sneasel) a página resolve com os picks, como nos portraits da partida.
const HZ = { 'Stealth Rock': 'sr', Spikes: 'spk', 'Sticky Web': 'web', 'Toxic Spikes': 'tsp' };
export function chaveStats(chave) {
  const rows = new Map(), games = [];
  const sum = (o) => Object.values(o || {}).reduce((a, x) => a + (Number(x) || 0), 0);
  const row = (coach, key, sp, base) => {
    const k = coach + '|' + key;
    if (!rows.has(k)) rows.set(k, { coach, sp, base, g: 0, w: 0, k: 0, d: 0, dmg: 0, ind: 0, pk: 0, mvp: 0, pv: 0, sr: 0, spk: 0, web: 0, tsp: 0, rm: 0, st: 0, ne: 0, log: [] });
    return rows.get(k);
  };
  const top = (ms, f) => { let b = null; for (const x of ms) if ((Number(f(x)) || 0) > 0 && (!b || f(x) > f(b))) b = x; return b; };
  const ref = (x) => (x ? [x.species, x.base || x.species] : null);
  const r1 = (x) => Math.round((Number(x) || 0) * 10) / 10;
  for (const m of (chave && chave.matches) || []) {
    if (!m.group) continue;
    for (const g of m.games || []) {
      const st = g.stats;
      if (!st || !st.sides || !g.aSide || !st.sides.p1 || !st.sides.p2) continue;
      const sA = g.aSide, sB = sA === 'p1' ? 'p2' : 'p1', sides = [];
      const split = [sA, sB].every((s) => (st.sides[s].mons || []).every((x) => typeof x.passiveKills === 'number'));
      for (const [coach, s] of [[m.a, sA], [m.b, sB]]) {
        const sd = st.sides[s], ms = sd.mons || [], won = g.w === coach ? 1 : 0;
        for (const x of ms) {
          const r = row(coach, toID(x.base || x.species), x.species, x.base || x.species);
          if (/-Mega|-Primal/.test(x.species || '')) r.sp = x.species;
          const hs = x.hazardsSet || {};
          r.g++; r.w += won; r.k += x.kills || 0; r.d += x.fainted ? 1 : 0; r.dmg += x.damageDealt || 0; r.ind += x.indirectDamage || 0; r.pk += x.passiveKills || 0; r.mvp += x.mvp ? 1 : 0; r.pv += x.pivots || 0;
          for (const h in HZ) r[HZ[h]] += hs[h] || 0;
          r.rm += sum(x.hazardsRemoved); r.st += x.statusN || 0;
          r.log.push([m.id, x.kills || 0, x.fainted ? 1 : 0, won, 0, r1(x.damageDealt), r1(x.indirectDamage)]);
        }
        for (const p of sd.unused || []) {
          const sp = String(p).replace(/-\*$/, ''), r = row(coach, toID(sp), sp, sp);
          r.ne++; r.log.push([m.id, 0, 0, won, 1]);
        }
        const tk = top(ms, (x) => x.kills), td = top(ms, (x) => x.damageDealt), th = top(ms, (x) => x.hazDmg), tp = top(ms, (x) => x.pivots);
        sides.push({ c: coach, w: won, kf: ms.reduce((a, x) => a + (x.kills || 0), 0), ks: ms.filter((x) => x.fainted).length, n: ms.length + (sd.unused || []).length,
          k: tk ? tk.kills : 0, kM: ref(tk), dmg: td ? td.damageDealt : 0, dM: ref(td),
          dt: r1(ms.reduce((a, x) => a + (x.damageDealt || 0), 0)), it: r1(ms.reduce((a, x) => a + (x.indirectDamage || 0), 0)),
          haz: (sd.totals && sd.totals.hazardDamageTaken) || 0, hM: ref(th), pv: (sd.totals && sd.totals.pivots) || 0, pM: ref(tp) });
      }
      const bh = st.biggestHit, coachOf = (side) => (side === sA ? m.a : side === sB ? m.b : null);
      const mv = st.mvp && coachOf(st.mvp.side) ? { c: coachOf(st.mvp.side), M: [st.mvp.species, st.mvp.species] } : null;
      games.push({ m: m.id, grp: m.group, t: st.turns || 0, mvp: mv, s: sides, ...(split ? { pk: 1 } : {}),
        hit: bh && coachOf(bh.side) ? { c: coachOf(bh.side), M: [bh.attacker, bh.attacker], n: bh.damage || 0, mv: bh.move || '', v: bh.victim || '', ko: !!bh.ko } : null });
    }
  }
  // Campos zerados saem (a página lê como 0): a aba inteira fica em poucos KB mesmo com a fase de grupos completa.
  const mons = [...rows.values()].map((r) => { const o = {}; for (const k in r) if (r[k] !== 0 && !(k === 'base' && r.base === r.sp)) o[k] = k === 'dmg' || k === 'ind' ? r1(r[k]) : r[k]; return o; });
  return { n: games.length, mons, games };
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
  if (by === 'vencedor') {
    const nick = (side) => rep.players[side === 'p1' ? 0 : 1] || side, bSide = aSide === 'p1' ? 'p2' : 'p1';
    warn = (warn ? warn + ' ' : '') + 'Os nicks do replay (' + rep.players.join(' × ') + ') não são as contas do Showdown cadastradas no perfil de ' + m.a + ' e ' + m.b +
      '. Liguei os lados pelo vencedor escolhido: ' + nick(aSide) + ' = ' + m.a + ', ' + nick(bSide) + ' = ' + m.b + '. Confira se o replay é desta partida.';
  }
  if (!aSide) warn = (warn ? warn + ' ' : '') + 'Não deu para saber qual lado do replay é cada coach, então os Pokémon e KOs não aparecem por time.';
  return { aSide, by, warn };
}
