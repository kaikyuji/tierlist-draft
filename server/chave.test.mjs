// Testes do chaveamento (fase de grupos): seed, classificação/desempate, permissões do envio de resultado.
// Rodar com: node --test server/
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, clearAnaliseCache } from './app.js';
import * as C from './chave.js';

const SLUG = 'galaaxy-ndc-6a5r';
const COACHES = ['Penna', 'Civicvictor', 'Yuji', 'Breno', 'Galaaxy', 'Liipe', 'Skyver', 'Pablo', 'Edmario', 'Katana', 'Jeff', 'iTz', 'MetalGraymon', 'Sandro', 'Edumito', 'Xyasu', 'Goias', 'Leodog', 'Nanoluck', 'Promelix', 'Ennd', 'Leo1019', 'Gralak', 'PVS'];

test('seed usa exatamente os 24 coaches da liga, 4 grupos de 6, cada par uma vez', () => {
  const ch = C.buildChave(C.seedFor(SLUG));
  const all = ch.groups.flatMap((g) => g.players);
  assert.deepEqual([...all].sort(), [...COACHES].sort());
  assert.deepEqual(ch.groups.map((g) => g.name), ['A', 'B', 'C', 'D']);
  assert.equal(ch.matches.length, 60);
  for (const g of ch.groups) {
    const ms = ch.matches.filter((m) => m.group === g.name);
    assert.equal(ms.length, 15);
    const pairs = new Set(ms.map((m) => [m.a, m.b].sort().join('|')));
    assert.equal(pairs.size, 15, 'grupo ' + g.name + ' repete confronto');
    for (const p of g.players) assert.equal(ms.filter((m) => m.a === p || m.b === p).length, 5);
    for (let r = 1; r <= 5; r++) {
      const inR = ms.filter((m) => m.round === r).flatMap((m) => [m.a, m.b]);
      assert.equal(new Set(inR).size, 6, 'rodada ' + r + ' do grupo ' + g.name);
    }
    assert.ok(ms.every((m) => m.bo === 1 && m.winner === null));
  }
  assert.deepEqual(ch.matches.find((m) => m.id === 'D1'), { id: 'D1', group: 'D', round: 1, n: 1, a: 'Breno', b: 'Skyver', bo: 1, winner: null, games: [], at: null, by: null });
  assert.equal(C.chaveOf('outra-liga', {}), null);
});

const win = (ch, id, w) => { const m = ch.matches.find((x) => x.id === id); m.winner = w; m.games = [{ w }]; };

test('classificação: sem jogos fica na ordem do seed', () => {
  const ch = C.buildChave(C.seedFor(SLUG));
  const t = C.standings(ch, 'A');
  assert.deepEqual(t.map((r) => r.coach), ['PVS', 'Civicvictor', 'Edmario', 'Penna', 'Liipe', 'Promelix']);
  assert.ok(t.every((r) => r.pts === 0 && r.tb === 0 && r.hist.length === 0));
});

test('classificação: pontos, depois confronto direto (TB), depois seed', () => {
  const ch = C.buildChave(C.seedFor(SLUG));
  // Grupo A. Promelix bate PVS (A1); Liipe bate Edmario (A2); Penna bate Civicvictor (A3).
  win(ch, 'A1', 'Promelix'); win(ch, 'A2', 'Liipe'); win(ch, 'A3', 'Penna');
  let t = C.standings(ch, 'A');
  // Três com 1 ponto, sem jogos entre eles: TB 0, vale o seed (Penna 4, Liipe 5, Promelix 6).
  assert.deepEqual(t.slice(0, 3).map((r) => [r.coach, r.pts, r.tb]), [['Penna', 1, 0], ['Liipe', 1, 0], ['Promelix', 1, 0]]);
  // Penna × Promelix (A5): Promelix vence. Promelix 2, Penna 1, Liipe 1 (Penna e Liipe ainda não jogaram).
  win(ch, 'A5', 'Promelix');
  t = C.standings(ch, 'A');
  assert.deepEqual(t.slice(0, 3).map((r) => r.coach), ['Promelix', 'Penna', 'Liipe']);
  // Penna × Liipe (A7): Liipe vence -> Liipe 2, Promelix 2. Liipe × Promelix ainda não jogaram: TB 0 para os dois, seed: Liipe.
  win(ch, 'A7', 'Liipe');
  t = C.standings(ch, 'A');
  assert.deepEqual(t.slice(0, 2).map((r) => [r.coach, r.pts, r.tb]), [['Liipe', 2, 0], ['Promelix', 2, 0]]);
  // Liipe × Promelix (A12): Promelix vence -> Promelix 3, Liipe 2. Tira o Promelix do empate.
  win(ch, 'A12', 'Promelix');
  // Mais: PVS bate Edmario (A6) e Civicvictor (A8) -> PVS 2, empata com Liipe; PVS e Liipe não jogaram. Seed: PVS.
  win(ch, 'A6', 'PVS'); win(ch, 'A8', 'PVS');
  t = C.standings(ch, 'A');
  assert.deepEqual(t.slice(0, 3).map((r) => [r.coach, r.pts]), [['Promelix', 3], ['PVS', 2], ['Liipe', 2]]);
  // Liipe bate PVS (A15): Liipe 3 empata com Promelix 3; no confronto direto Promelix venceu (A12) -> TB 1 × 0.
  win(ch, 'A15', 'Liipe');
  t = C.standings(ch, 'A');
  assert.deepEqual(t.slice(0, 2).map((r) => [r.coach, r.pts, r.tb]), [['Promelix', 3, 1], ['Liipe', 3, 0]]);
  const pro = t[0];
  assert.deepEqual([pro.w, pro.l, pro.t, pro.gw, pro.gt], [3, 0, 0, 3, 0]);
  assert.deepEqual(pro.hist, ['W', 'W', 'W']); // em ordem de rodada: A1, A5, A12
  assert.deepEqual(t.find((r) => r.coach === 'PVS').hist, ['L', 'W', 'W', 'L']);
});

test('classificação: vitórias em sets desempatam antes do seed (série MD3)', () => {
  const ch = C.buildChave(C.seedFor(SLUG));
  const set = (id, w, games) => { const m = ch.matches.find((x) => x.id === id); m.bo = 3; m.winner = w; m.games = games.map((g) => ({ w: g })); };
  // Grupo B: iTz bate Gralak 2×1 (B1), Edumito bate Jeff 2×0 (B2). Ambos 1 ponto, TB 0; sets: Edumito 2, iTz 2 -> empate, seed Edumito (2) antes de iTz (6).
  set('B1', 'iTz', ['iTz', 'Gralak', 'iTz']); set('B2', 'Edumito', ['Edumito', 'Edumito']);
  let t = C.standings(ch, 'B');
  assert.deepEqual(t.slice(0, 2).map((r) => [r.coach, r.gw]), [['Edumito', 2], ['iTz', 2]]);
  // Sandro bate Galaaxy 2×0 (B3) -> 3 com 1 ponto e 2 sets: seed Edumito, Sandro, iTz. Gralak (0 pts, 1 set) à frente de Galaaxy e Jeff (0 sets).
  set('B3', 'Sandro', ['Sandro', 'Sandro']);
  t = C.standings(ch, 'B');
  assert.deepEqual(t.map((r) => r.coach), ['Edumito', 'Sandro', 'iTz', 'Gralak', 'Galaaxy', 'Jeff']);
  assert.equal(t.find((r) => r.coach === 'Gralak').gw, 1);
});

test('lados do replay: pelas contas, pelo nome, ou pelo vencedor escolhido', () => {
  const m = { a: 'Breno', b: 'Skyver' };
  const rep = { players: ['brenosd', 'skyversd'], winner: 'skyversd' };
  assert.deepEqual(C.sidesOf(rep, m, 'Skyver', ['BrenoSD'], ['skyversd']), { aSide: 'p1', by: 'contas', warn: null });
  const w = C.sidesOf(rep, m, 'Breno', ['brenosd'], ['skyversd']);
  assert.equal(w.aSide, 'p1'); assert.match(w.warn, /No replay quem venceu foi Skyver/);
  assert.equal(C.sidesOf({ players: ['Skyver', 'xx'], winner: 'xx' }, m, 'Breno', [], []).aSide, 'p2');
  const v = C.sidesOf({ players: ['foo', 'bar'], winner: 'bar' }, m, 'Breno', [], []);
  assert.equal(v.aSide, 'p2'); assert.equal(v.by, 'vencedor');
  assert.equal(v.warn, 'Os nicks do replay (foo × bar) não são as contas do Showdown cadastradas no perfil de Breno e Skyver. Liguei os lados pelo vencedor escolhido: bar = Breno, foo = Skyver. Confira se o replay é desta partida.');
  const n = C.sidesOf({ players: ['foo', 'bar'], winner: null }, m, 'Breno', [], []);
  assert.equal(n.aSide, null); assert.match(n.warn, /não tem vencedor.*Não deu para saber qual lado/);
});

// ---------- envio de resultado pelo handle() de verdade ----------
function memDb() {
  const leagues = [], queues = {}, users = [], sessions = {}, links = {}, hosts = [];
  const clone = (x) => (x == null ? x : structuredClone(x));
  return {
    leagues, links, accounts: {},
    async getLeague(slug) { return clone(leagues.find((l) => l.slug === slug) || null); },
    async createLeague(L) { const row = { id: 'L' + leagues.length, version: 0, ...clone(L) }; leagues.push(row); return row.id; },
    async saveState(id, state, version, cfg, board) {
      const r = leagues.find((l) => l.id === id);
      if (!r || r.version !== version) return false;
      Object.assign(r, { state: clone(state), cfg: clone(cfg), version: version + 1 });
      if (board) r.board = clone(board);
      return true;
    },
    async getQueues(id) { return clone(queues[id] || {}); },
    async getQueue(id, coach) { return clone((queues[id] || {})[coach] || { rounds: {} }); },
    async setQueue(id, coach, q) { (queues[id] = queues[id] || {})[coach] = clone(q); },
    async userByName(un) { return clone(users.find((u) => u.uname === un) || null); },
    async createUser(u) { const row = { id: 'U' + users.length, ...u }; users.push(row); return clone(row); },
    async createSession(tok, uid) { sessions[tok] = uid; },
    async userBySession(tok) { return clone(users.find((u) => u.id === sessions[tok]) || null); },
    async coachByUser(id, uid) { const e = Object.entries(links).find(([, u]) => u === uid); return e ? e[0] : null; },
    async isLeagueHost(id, uid) { return hosts.includes(uid); },
    async addLeagueHost(id, uid) { hosts.push(uid); },
    async coachLinks() { return {}; },
    async leagueHosts() { return []; },
    async leagueVisitors() { return []; },
    async touchVisitor() {},
    async claimByUser() { return null; },
    async leagueAccounts() { return this.accounts; },
  };
}
const fixture = (p1, p2, winner) => ({
  id: 'gen9nationaldexdraft-1', formatid: 'gen9nationaldexdraft', players: [p1, p2],
  log: ['|player|p1|' + p1 + '|1', '|player|p2|' + p2 + '|2', '|poke|p1|Garchomp, L50, M|', '|poke|p1|Rotom-Wash, L50|', '|poke|p2|Pikachu, L50, F|', '|poke|p2|Dragonite, L50, M|', '|poke|p2|Urshifu-*, L50, M|',
    '|start', '|switch|p1a: Chomp|Garchomp, L50, M|100/100', '|switch|p2a: Pika|Pikachu, L50, F|100/100', '|turn|1',
    '|move|p1a: Chomp|Earthquake|p2a: Pika', '|-damage|p2a: Pika|0 fnt', '|faint|p2a: Pika', '|switch|p2a: Nite|Dragonite, L50, M|100/100', '|turn|2',
    '|move|p2a: Nite|Extreme Speed|p1a: Chomp', '|-damage|p1a: Chomp|0 fnt', '|faint|p1a: Chomp', '|switch|p1a: Rotom|Rotom-Wash, L50|100/100', '|turn|3',
    '|move|p2a: Nite|Extreme Speed|p1a: Rotom', '|-damage|p1a: Rotom|0 fnt', '|faint|p1a: Rotom', '|win|' + winner].join('\n'),
});
// fetch falso: devolve o JSON do replay para o id pedido (ou 404).
const fakeFetch = (store) => async (u) => {
  const id = String(u).replace(/^https:\/\/replay\.pokemonshowdown\.com\//, '').replace(/\.json.*$/, '');
  const j = store[id];
  return { ok: !!j, status: j ? 200 : 404, json: async () => structuredClone(j), text: async () => JSON.stringify(j) };
};

async function setup() {
  const db = memDb();
  const store = {};
  const ctx = () => ({ now: 1700000000000, fetchImpl: fakeFetch(store), allowAnonCreate: true });
  const r = await handle(db, { action: 'create', name: 'Liga', coaches: COACHES, items: [{ name: 'Pikachu', pts: 1 }, { name: 'Garchomp', pts: 1 }] }, ctx());
  db.leagues[0].slug = SLUG;
  const sess = {};
  for (const u of ['skyver', 'breno', 'fulano', 'chefe']) {
    const x = await handle(db, { action: 'signup', username: u, password: 'teste123' }, ctx());
    sess[u] = x.session;
  }
  db.links.Skyver = 'U0'; db.links.Breno = 'U1';
  await db.addLeagueHost('L0', 'U3');
  const send = (who, o) => handle(db, { action: 'chaveResult', slug: SLUG, ...(who === 'hostKey' ? { hostKey: r.hostKey } : who ? { session: sess[who] } : {}), ...o }, ctx());
  const view = async (who) => (await handle(db, { action: 'view', slug: SLUG, ...(who ? { session: sess[who] } : {}) }, ctx())).chave;
  return { db, store, r, sess, send, view, ctx };
}
const URL1 = 'https://replay.pokemonshowdown.com/gen9nationaldexdraft-1';

test('view: liga com seed mostra os grupos; outra liga recebe chave null', async () => {
  const { db, view, ctx } = await setup();
  const c = await view();
  assert.equal(c.groups.length, 4); assert.equal(c.matches.length, 60); assert.equal(c.advance, 4);
  assert.equal(c.groups[3].table[0].coach, 'Skyver');
  // Primeira visita grava os grupos do seed no estado (sem resultados); a segunda não grava de novo.
  const st = db.leagues[0].state.chave, v1 = db.leagues[0].version;
  assert.ok(st && st.matches.length === 60 && st.matches.every((m) => m.winner === null && m.games.length === 0));
  await view(); assert.equal(db.leagues[0].version, v1, 'segunda visita não grava');
  const o = await handle(db, { action: 'create', name: 'Outra', coaches: ['X', 'Y'], items: [{ name: 'Pikachu', pts: 1 }] }, ctx());
  assert.equal((await handle(db, { action: 'view', slug: o.slug }, ctx())).chave, null);
});

test('permissões: só admin ou um dos dois coaches envia; o servidor confere', async () => {
  const { send, store, db } = await setup();
  store['gen9nationaldexdraft-1'] = fixture('BrenoSD', 'skyver_sd', 'skyver_sd');
  db.accounts = { Breno: { showdown: ['brenosd'] }, Skyver: { showdown: ['skyversd'] } };
  await assert.rejects(send(null, { match: 'D1', url: URL1, winner: 'Skyver' }), (e) => e.status === 401);
  await assert.rejects(send('fulano', { match: 'D1', url: URL1, winner: 'Skyver' }), (e) => e.status === 403);
  await assert.rejects(send('skyver', { match: 'A1', url: URL1, winner: 'PVS' }), (e) => e.status === 403);
  await assert.rejects(send('skyver', { match: 'D1', url: URL1, winner: 'Yuji' }), (e) => e.status === 400);
  await assert.rejects(send('skyver', { match: 'D1', url: 'https://evil.com/gen9x-1', winner: 'Skyver' }), (e) => e.status === 400 && /replay\.pokemonshowdown\.com/.test(e.message));
  await assert.rejects(send('skyver', { match: 'ZZ', url: URL1, winner: 'Skyver' }), (e) => e.status === 400);
  const ok = await send('skyver', { match: 'D1', url: URL1 + '?p2', winner: 'Skyver' });
  assert.match(ok.message, /Skyver venceu/);
  const st = db.leagues[0].state.chave, m = st.matches.find((x) => x.id === 'D1');
  assert.equal(m.winner, 'Skyver'); assert.equal(m.by, 'skyver'); assert.equal(m.games.length, 1);
  const g = m.games[0];
  assert.equal(g.url, URL1); assert.equal(g.aSide, 'p1'); assert.equal(g.sideBy, 'contas'); assert.equal(g.warn, null); assert.equal(g.statsErr, null);
  assert.ok(g.stats && g.stats.sides && g.stats.sides.p1 && g.stats.sides.p2, 'estatísticas do replay guardadas');
  assert.equal(g.stats.ok, undefined); assert.equal(g.stats.events, undefined);
  assert.deepEqual(g.stats.sides.p1.fainted.length, 2); assert.equal(g.stats.sides.p2.kills.Dragonite, 2); assert.equal(g.stats.sides.p1.kills.Garchomp, 1);
  assert.deepEqual(g.stats.players, ['BrenoSD', 'skyver_sd']); assert.equal(g.stats.winner, 'skyver_sd');
  assert.equal(g.stats.timeline, undefined); assert.equal(g.stats.momentum, undefined); assert.ok('totals' in g.stats.sides.p1);
  assert.ok(g.stats.sides.p2.mons.every((x) => x.nick === undefined && typeof x.kills === 'number' && typeof x.fainted === 'boolean'));
  assert.deepEqual(g.stats.sides.p2.unused, ['Urshifu']); assert.deepEqual(g.stats.sides.p1.unused, []);
  // A página recebe a versão enxuta: portraits e K/D, sem as listas brutas.
  const vs = (await handle(db, { action: 'view', slug: SLUG }, {})).chave.matches.find((x) => x.id === 'D1').games[0].stats;
  assert.equal(vs.sides.p1.brought, undefined); assert.deepEqual(vs.sides.p2.unused, ['Urshifu']); assert.deepEqual(vs.sides.p2.mons.find((x) => x.species === 'Dragonite'), { species: 'Dragonite', base: 'Dragonite', kills: 2, fainted: false });
  // Com resultado, o jogador não muda mais (nem o outro jogador).
  await assert.rejects(send('skyver', { match: 'D1', url: URL1, winner: 'Breno' }), (e) => e.status === 403);
  await assert.rejects(send('breno', { match: 'D1', url: URL1, winner: 'Breno' }), (e) => e.status === 403);
  // Mesmo replay em outra partida: recusado.
  await assert.rejects(send('breno', { match: 'D5', url: URL1, winner: 'Breno' }), /já foi usado/);
  // Admin (pela conta de host ou pela chave) sobrescreve e apaga.
  const ov = await send('chefe', { match: 'D1', url: URL1, winner: 'Breno' });
  assert.match(ov.message, /Breno venceu/); assert.match(ov.message, /No replay quem venceu foi Skyver/);
  assert.equal(db.leagues[0].state.chave.matches.find((x) => x.id === 'D1').winner, 'Breno');
  await assert.rejects(handle(db, { action: 'chaveClear', slug: SLUG, session: (await setupSess(db, 'skyver')), match: 'D1' }, {}), (e) => e.status === 403);
});
async function setupSess(db, u) { return (await handle(db, { action: 'signin', username: u, password: 'teste123' }, { now: 1 })).session; }

test('admin apaga resultado; jogador volta a poder enviar; replay que não abre salva sem estatísticas', async () => {
  const { send, view, r, db } = await setup();
  const res = await send('breno', { match: 'D1', url: 'https://replay.pokemonshowdown.com/gen9nationaldexdraft-404', winner: 'Breno' });
  assert.match(res.message, /O resultado ficou salvo, só as estatísticas dele ficam faltando/);
  let m = (await view()).matches.find((x) => x.id === 'D1');
  assert.equal(m.winner, 'Breno'); assert.equal(m.games[0].stats, null); assert.ok(m.games[0].statsErr);
  let t = (await view()).groups[3].table;
  assert.deepEqual([t[0].coach, t[0].pts, t[0].hist], ['Breno', 1, ['W']]);
  assert.deepEqual(t.find((x) => x.coach === 'Skyver').hist, ['L']);
  const c = await handle(db, { action: 'chaveClear', slug: SLUG, hostKey: r.hostKey, match: 'D1' }, { now: 2 });
  assert.match(c.message, /apagado/);
  m = (await view()).matches.find((x) => x.id === 'D1');
  assert.equal(m.winner, null); assert.deepEqual(m.games, []);
  t = (await view()).groups[3].table;
  assert.equal(t[0].coach, 'Skyver');
  await send('skyver', { match: 'D1', url: 'https://replay.pokemonshowdown.com/gen9nationaldexdraft-404', winner: 'Skyver' });
  assert.equal((await view()).matches.find((x) => x.id === 'D1').winner, 'Skyver');
});

test('sem contas do Showdown: lados ligados pelo vencedor escolhido, com aviso', async () => {
  const { send, store, db } = await setup();
  store['gen9nationaldexdraft-1'] = fixture('foo', 'bar', 'bar');
  const r = await send('breno', { match: 'D1', url: URL1, winner: 'Breno' });
  assert.match(r.message, /Liguei os lados pelo vencedor escolhido: bar = Breno, foo = Skyver/);
  const g = db.leagues[0].state.chave.matches.find((x) => x.id === 'D1').games[0];
  assert.equal(g.aSide, 'p2'); assert.equal(g.sideBy, 'vencedor');
});

test('prévia: quem não entrou na batalha, sem duplicar Mega nem forma revelada depois', () => {
  const mons = [{ species: 'Dragalge-Mega', base: 'Dragalge' }, { species: 'Mewtwo', base: 'Mewtwo' }, { species: 'Sneasel-Hisui', base: 'Sneasel-Hisui' }, { species: 'Urshifu-Rapid-Strike', base: 'Urshifu-Rapid-Strike' }];
  assert.deepEqual(C.unusedOf(['Dragalge', 'Mew', 'Mewtwo', 'Sneasel', 'Urshifu', 'Kingambit'], mons), ['Mew', 'Kingambit']);
  assert.deepEqual(C.unusedOf(undefined, mons), []);
  assert.deepEqual(C.unusedOf(['Rotom-Wash', 'Rotom-Heat'], [{ species: 'Rotom-Heat', base: 'Rotom-Heat' }]), ['Rotom-Wash']);
});

test('estatísticas: soma por Pokémon e por jogo, conta quem não entrou à parte', async () => {
  const { send, store, db } = await setup();
  let s = (await handle(db, { action: 'chaveStats', slug: SLUG }, {})).stats;
  assert.deepEqual([s.n, s.mons.length, s.games.length], [0, 0, 0]);
  store['gen9nationaldexdraft-1'] = fixture('BrenoSD', 'skyver_sd', 'skyver_sd');
  db.accounts = { Breno: { showdown: ['brenosd'] }, Skyver: { showdown: ['skyversd'] } };
  await send('skyver', { match: 'D1', url: URL1, winner: 'Skyver' });
  s = (await handle(db, { action: 'chaveStats', slug: SLUG }, {})).stats;
  assert.equal(s.n, 1);
  // Campos zerados não vêm no JSON.
  const mon = (c, sp) => { const r = s.mons.find((x) => x.coach === c && x.sp === sp); return r && { g: 0, w: 0, k: 0, d: 0, ne: 0, ...r }; };
  assert.deepEqual([mon('Skyver', 'Dragonite').g, mon('Skyver', 'Dragonite').k, mon('Skyver', 'Dragonite').d, mon('Skyver', 'Dragonite').w], [1, 2, 0, 1]);
  assert.deepEqual([mon('Skyver', 'Pikachu').k, mon('Skyver', 'Pikachu').d], [0, 1]);
  assert.deepEqual([mon('Breno', 'Garchomp').k, mon('Breno', 'Garchomp').d, mon('Breno', 'Garchomp').w], [1, 1, 0]);
  const u = mon('Skyver', 'Urshifu');
  assert.deepEqual([u.g, u.ne, u.log], [0, 1, [['D1', 0, 0, 1, 1]]]);
  const g = s.games[0], sk = g.s.find((x) => x.c === 'Skyver'), br = g.s.find((x) => x.c === 'Breno');
  assert.deepEqual([g.m, g.grp, sk.w, sk.kf, sk.ks, sk.k, sk.kM[0], br.kf, br.ks], ['D1', 'D', 1, 2, 1, 2, 'Dragonite', 1, 2]);
  // Replay lido com o parser atual: separa KOs diretos e passivos, e o log traz o dano do jogo.
  assert.equal(g.pk, 1);
  const dn = mon('Skyver', 'Dragonite');
  assert.equal(dn.log[0].length, 7); assert.deepEqual(dn.log[0].slice(0, 5), ['D1', 2, 0, 1, 0]);
  assert.equal(typeof sk.dt, 'number'); assert.equal(typeof sk.it, 'number');
  // Replay sem lado ligado (ou sem estatísticas) fica de fora.
  const d2 = db.leagues[0].state.chave.matches.find((x) => x.id === 'D2');
  await send('hostKey', { match: 'D2', url: 'https://replay.pokemonshowdown.com/gen9nationaldexdraft-404', winner: d2.a });
  assert.equal(db.leagues[0].state.chave.matches.find((x) => x.id === 'D2').winner, d2.a);
  assert.equal((await handle(db, { action: 'chaveStats', slug: SLUG }, {})).stats.n, 1);
});

test('estatísticas: Mega soma no Pokémon base', () => {
  const st = (sp, k) => ({ sides: { p1: { mons: [{ species: sp, base: 'Staraptor', kills: k, fainted: false }], unused: [] }, p2: { mons: [{ species: 'Pikachu', base: 'Pikachu', kills: 0, fainted: true }], unused: [] } }, turns: 9 });
  const ch = { matches: [{ id: 'A1', group: 'A', a: 'X', b: 'Y', games: [{ w: 'X', aSide: 'p1', stats: st('Staraptor-Mega', 2) }] }, { id: 'A2', group: 'A', a: 'X', b: 'Z', games: [{ w: 'X', aSide: 'p1', stats: st('Staraptor', 1) }] }] };
  const r = C.chaveStats(ch).mons.filter((x) => x.coach === 'X');
  assert.equal(r.length, 1); assert.deepEqual([r[0].sp, r[0].base, r[0].g, r[0].k], ['Staraptor-Mega', 'Staraptor', 2, 3]);
});

test('estatísticas: dano indireto, KOs passivos e dano por jogo; jogo antigo sem passiveKills não marca pk', () => {
  const mon = (sp, k, o) => ({ species: sp, base: sp, kills: k, fainted: false, damageDealt: 50.25, indirectDamage: 12.5, ...o });
  const st = (o) => ({ sides: { p1: { mons: [mon('Glimmora', 2, o)], unused: [] }, p2: { mons: [{ species: 'Pikachu', base: 'Pikachu', kills: 0, fainted: true }], unused: [] } }, turns: 9 });
  const ch = { matches: [
    { id: 'A1', group: 'A', a: 'X', b: 'Y', games: [{ w: 'X', aSide: 'p1', stats: st({ passiveKills: 1 }) }] },
    { id: 'A2', group: 'A', a: 'X', b: 'Z', games: [{ w: 'Z', aSide: 'p1', stats: st({ damageDealt: 80 }) }] },
  ] };
  const S = C.chaveStats(ch), r = S.mons.find((x) => x.coach === 'X');
  assert.deepEqual([r.g, r.k, r.pk, r.dmg, r.ind], [2, 4, 1, 130.3, 25]);
  assert.deepEqual(r.log, [['A1', 2, 0, 1, 0, 50.3, 12.5], ['A2', 2, 0, 0, 0, 80, 12.5]]);
  // pk só quando todos os Pokémon dos dois lados têm passiveKills (o Pikachu não tem: jogo antigo).
  assert.deepEqual(S.games.map((g) => g.pk), [undefined, undefined]);
  ch.matches[0].games[0].stats.sides.p2.mons[0].passiveKills = 0;
  assert.deepEqual(C.chaveStats(ch).games.map((g) => g.pk), [1, undefined]);
  const sx = S.games[0].s[0];
  assert.deepEqual([sx.c, sx.dt, sx.it], ['X', 50.3, 12.5]);
});

test('análise completa: usa só o link salvo, não grava nada, trata partida sem replay e guarda em cache', async () => {
  clearAnaliseCache();
  const { send, store, db, ctx } = await setup();
  store['gen9nationaldexdraft-1'] = fixture('BrenoSD', 'skyver_sd', 'skyver_sd');
  db.accounts = { Breno: { showdown: ['brenosd'] }, Skyver: { showdown: ['skyversd'] } };
  await send('skyver', { match: 'D1', url: URL1, winner: 'Skyver' });
  const calls = [], base = ctx(), fetchImpl = async (u) => { calls.push(String(u)); return base.fetchImpl(u); };
  const ana = (o, c = {}) => handle(db, { action: 'chaveAnalise', slug: SLUG, ...o }, { ...base, fetchImpl, ...c });
  const v0 = db.leagues[0].version, st0 = JSON.stringify(db.leagues[0].state);
  // Partida sem replay e partida inexistente.
  await assert.rejects(ana({ match: 'D2' }), (e) => e.status === 400 && /ainda não tem replay/.test(e.message));
  await assert.rejects(ana({ match: 'ZZ' }), (e) => e.status === 400);
  await assert.rejects(ana({ match: 'D1', game: 1 }), (e) => e.status === 400);
  // Um link mandado pelo cliente é ignorado: vale o que está salvo na partida.
  const r = await ana({ match: 'D1', url: 'https://replay.pokemonshowdown.com/gen9nationaldexdraft-999' });
  assert.equal(calls.length, 1); assert.match(calls[0], /gen9nationaldexdraft-1\.json/);
  assert.equal(r.cached, false); assert.equal(r.aSide, 'p1'); assert.deepEqual([r.a, r.b, r.w], ['Breno', 'Skyver', 'Skyver']);
  assert.ok(r.result.ok && r.result.timeline && r.result.momentum && r.result.events, 'resultado completo do parseReplay');
  assert.deepEqual(r.result.players, ['BrenoSD', 'skyver_sd']);
  // Segunda vez vem do cache; depois de 10 min busca de novo.
  const r2 = await ana({ match: 'D1' });
  assert.equal(r2.cached, true); assert.equal(calls.length, 1);
  const r3 = await ana({ match: 'D1' }, { now: base.now + 11 * 60 * 1000 });
  assert.equal(r3.cached, false); assert.equal(calls.length, 2);
  // Nada foi gravado.
  assert.equal(db.leagues[0].version, v0); assert.equal(JSON.stringify(db.leagues[0].state), st0);
  // Replay que não abre: erro amigável.
  clearAnaliseCache(); delete store['gen9nationaldexdraft-1'];
  await assert.rejects(ana({ match: 'D1' }), (e) => e.status === 502 && /Não consegui abrir o replay no Showdown agora/.test(e.message));
  assert.equal(db.leagues[0].version, v0);
});

test('reprocessar replays: só admin, troca só as estatísticas, erro mantém as antigas, outra liga intacta', async () => {
  clearAnaliseCache();
  const { send, store, db, r, sess, ctx } = await setup();
  const o = await handle(db, { action: 'create', name: 'Outra', coaches: ['X', 'Y'], items: [{ name: 'Pikachu', pts: 1 }] }, ctx());
  const other0 = JSON.stringify(db.leagues.find((l) => l.slug === o.slug));
  store['gen9nationaldexdraft-1'] = fixture('BrenoSD', 'skyver_sd', 'skyver_sd');
  store['gen9nationaldexdraft-2'] = fixture('BrenoSD', 'skyver_sd', 'skyver_sd');
  db.accounts = { Breno: { showdown: ['brenosd'] }, Skyver: { showdown: ['skyversd'] } };
  await send('skyver', { match: 'D1', url: URL1, winner: 'Skyver' });
  const d2 = db.leagues[0].state.chave.matches.find((x) => x.id === 'D2');
  await send('hostKey', { match: 'D2', url: 'https://replay.pokemonshowdown.com/gen9nationaldexdraft-2', winner: d2.a });
  // Simula estatísticas antigas (parser velho): Garchomp com 0 KOs e um aviso velho.
  const st = db.leagues[0].state.chave, g1 = st.matches.find((x) => x.id === 'D1').games[0];
  g1.stats.sides.p1.mons.find((x) => x.species === 'Garchomp').kills = 0; g1.warn = 'velho';
  const keep = (s) => s.matches.map((m) => [m.id, m.winner, m.at, m.by, (m.games || []).map((g) => [g.w, g.url, g.rid, g.by, g.at, g.aSide])]);
  const before = JSON.stringify(keep(db.leagues[0].state.chave)), statsD2 = JSON.stringify(st.matches.find((x) => x.id === 'D2').games[0].stats);
  // O replay do D2 sumiu do Showdown: erro, estatísticas antigas ficam.
  delete store['gen9nationaldexdraft-2'];
  const rp = (who, o2 = {}) => handle(db, { action: 'chaveReprocess', slug: SLUG, ...(who === 'hostKey' ? { hostKey: r.hostKey } : who ? { session: sess[who] } : {}), ...o2 }, ctx());
  await assert.rejects(rp(null), (e) => e.status === 403);
  await assert.rejects(rp('skyver'), (e) => e.status === 403);
  await assert.rejects(rp('fulano'), (e) => e.status === 403);
  const v0 = db.leagues[0].version;
  const res = await rp('chefe');
  assert.equal(db.leagues[0].version, v0 + 1);
  assert.deepEqual([res.total, res.ok, res.failed.length, res.next], [2, 1, 1, null]);
  assert.equal(res.failed[0].match, 'D2');
  assert.deepEqual(res.changes, [{ match: 'D1', label: 'D1', a: 'Breno', b: 'Skyver', kos: [{ coach: 'Breno', species: 'Garchomp', from: 0, to: 1 }] }]);
  assert.match(res.message, /1 ok, 1 com erro/);
  const s2 = db.leagues[0].state.chave;
  assert.equal(JSON.stringify(keep(s2)), before, 'vencedor, links e lados não mudam');
  const n1 = s2.matches.find((x) => x.id === 'D1').games[0];
  assert.equal(n1.stats.sides.p1.mons.find((x) => x.species === 'Garchomp').kills, 1);
  assert.equal(n1.warn, null); assert.equal(n1.statsErr, null);
  assert.equal(JSON.stringify(s2.matches.find((x) => x.id === 'D2').games[0].stats), statsD2);
  // Pela chave de admin também; em lotes com start.
  const again = await rp('hostKey', { start: 1 });
  assert.deepEqual([again.start, again.ok, again.failed.length, again.changes.length], [1, 0, 1, 0]);
  assert.equal(JSON.stringify(db.leagues.find((l) => l.slug === o.slug)), other0, 'outra liga intacta');
  // Liga sem jogos: nada a fazer, nada gravado.
  const vo = db.leagues.find((l) => l.slug === o.slug).version;
  await assert.rejects(handle(db, { action: 'chaveReprocess', slug: o.slug, hostKey: o.hostKey }, ctx()), (e) => e.status === 400);
  assert.equal(db.leagues.find((l) => l.slug === o.slug).version, vo);
});
