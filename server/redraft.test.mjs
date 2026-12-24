// Testes do redraft entre a fase de grupos e o mata-mata. Rodar com: node --test server/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from './app.js';
import * as RD from './redraft.js';
import * as C from './chave.js';

const SLUG = 'galaaxy-ndc-6a5r';
const COACHES = ['Penna', 'Civicvictor', 'Yuji', 'Breno', 'Galaaxy', 'Liipe', 'Skyver', 'Pablo', 'Edmario', 'Katana', 'Jeff', 'iTz', 'MetalGraymon', 'Sandro', 'Edumito', 'Xyasu', 'Goias', 'Leodog', 'Nanoluck', 'Promelix', 'Ennd', 'Leo1019', 'Gralak', 'PVS'];
// Board: 400 Pokémon fictícios de 5 a 14 pts (sem dex, então sem conflito de número). Cada coach sai do draft com 10 de ~10 pts.
const ITEMS = Array.from({ length: 400 }, (_, i) => ({ name: 'Mon' + String(i).padStart(3, '0'), pts: 5 + (i % 10) }));

function memDb() {
  const leagues = [], queues = {}, users = [], sessions = {}, links = {}, hosts = [];
  const clone = (x) => (x == null ? x : structuredClone(x));
  return {
    leagues, links, queues,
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
    async coachByUser(id, uid) { if (id !== 'L0') return null; const e = Object.entries(links).find(([, u]) => u === uid); return e ? e[0] : null; },
    async isLeagueHost(id, uid) { return hosts.includes(id + ':' + uid); },
    async addLeagueHost(id, uid) { hosts.push(id + ':' + uid); },
    async coachLinks() { return {}; },
    async leagueHosts() { return []; },
    async leagueVisitors() { return []; },
    async touchVisitor() {},
    async claimByUser() { return null; },
    async leagueAccounts() { return {}; },
    // Igual ao server/index.ts: vez vencida no draft rodando, ou prazo das devoluções vencido com "travar no prazo".
    async dueLeagues(now) {
      return leagues.filter((l) => (l.state.status === 'running' && l.state.deadline && l.state.deadline <= now) ||
        (l.state.chave && l.state.chave.redraft && l.state.chave.redraft.status === 'release' && l.state.chave.redraft.cfg.autoLock && l.state.chave.redraft.cfg.releaseUntil <= now)).map((l) => l.slug);
    },
  };
}

// Picks de cada coach: 10 Pokémon, cada um num bloco de 16 do board (o coach i pega Mon[i*16 .. i*16+9]).
const rosterOf = (i) => Array.from({ length: 10 }, (_, k) => ITEMS[i * 16 + k].name);
async function setup(o = {}) {
  const db = memDb();
  let t = 1700000000000;
  const ctx = () => ({ now: (t += 1000), allowAnonCreate: true, random: o.random });
  const rosters = Object.fromEntries(COACHES.map((c, i) => [c, rosterOf(i)]));
  const r = await handle(db, { action: 'create', name: 'Liga', coaches: COACHES, items: ITEMS, rosters, cfg: { cap: 110, min: 8, max: 12, timerMin: 0, ...(o.cfg || {}) } }, ctx());
  db.leagues[0].slug = SLUG;
  // Como na liga de verdade: o draft terminou (todos fecharam o time com 10).
  Object.assign(db.leagues[0].state, { status: 'finished', deadline: null, finished: COACHES.slice() });
  const sess = {};
  for (const u of ['skyver', 'breno', 'fulano', 'chefe']) sess[u] = (await handle(db, { action: 'signup', username: u, password: 'teste123' }, ctx())).session;
  db.links.Skyver = 'U0'; db.links.Breno = 'U1';
  await db.addLeagueHost('L0', 'U3');
  const call = (who, o2) => handle(db, { slug: SLUG, ...(who === 'host' ? { hostKey: r.hostKey } : who ? { session: sess[who] } : {}), ...o2 }, ctx());
  const view = (who) => call(who, { action: 'view' });
  const rd = (op, args, who = 'chefe') => call(who, { action: 'chaveRedraft', op, args });
  await view(); // grava state.chave
  return { db, r, sess, call, view, rd, ctx, st: () => db.leagues[0].state, now: () => t, jump: (ms) => { t += ms; } };
}
// Resultados: em cada grupo o seed menor vence (Skyver é 1º do D; Breno, 6º, fica de fora).
function fillGroups(db, upTo = 60) {
  const ch = db.leagues[0].state.chave, seedIdx = {};
  ch.groups.forEach((g) => g.players.forEach((p, i) => { seedIdx[p] = i; }));
  ch.matches.slice(0, upTo).forEach((m) => { const w = seedIdx[m.a] < seedIdx[m.b] ? m.a : m.b; m.winner = w; m.games = [{ w }]; });
  db.leagues[0].version++;
}
const ELIM = ['Liipe', 'Promelix', 'Jeff', 'iTz', 'Leodog', 'Ennd', 'Leo1019', 'Breno'];
const stripOut = (ps) => ps.map((p) => { const { out, ...rest } = p; return rest; });
// Termina os picks do redraft pelo admin: na vez de cada um, o Pokémon livre mais barato que couber.
async function finishPicks(T, prefer) {
  for (let i = 0; i < 300; i++) {
    const v = await T.view('chefe');
    if (v.status !== 'running') return v;
    const c = v.current, me = v.coaches.find((x) => x.name === c);
    const board = T.db.leagues[0].board.filter((b) => !v.picks.some((p) => p.mon === b.name)).sort((a, b) => a.pts - b.pts);
    let ok = false;
    for (const b of (prefer && prefer[c]) ? [{ name: prefer[c] }].concat(board) : board) {
      try { await T.call('chefe', { action: 'host', op: 'force', args: { coach: c, mon: b.name } }); ok = true; break; } catch (e) { if (b.pts > me.remaining) break; }
    }
    if (!ok) await T.call('chefe', { action: 'host', op: 'finishCoach', args: { coach: c } });
  }
  throw new Error('não terminou');
}

test('Mata-Mata só destrava com a fase de grupos 100% completa', async () => {
  const T = await setup();
  let mm = (await T.view('chefe')).chave.mm;
  assert.deepEqual([mm.complete, mm.progress.done, mm.progress.total, mm.redraft], [false, 0, 60, null]);
  fillGroups(T.db, 59);
  mm = (await T.view('chefe')).chave.mm;
  assert.deepEqual([mm.complete, mm.progress.done], [false, 59]);
  assert.match(mm.drawBlock, /59\/60/);
  await assert.rejects(T.rd('save', { cfg: {} }), /quando a fase de grupos terminar/);
  fillGroups(T.db);
  mm = (await T.view('chefe')).chave.mm;
  assert.equal(mm.complete, true);
  assert.equal(mm.drawBlock, null);
  assert.equal(mm.ranking.qualified.length, 16);
  assert.deepEqual(mm.ranking.eliminated.slice().sort(), ELIM.slice().sort());
  assert.equal((await T.rd('save', { cfg: {} })).message.includes('salva'), true);
});

test('configuração: padrões da liga, edição antes de liberar, só admin, jogadores não veem', async () => {
  const T = await setup();
  fillGroups(T.db);
  await assert.rejects(T.rd('save', { cfg: {} }, 'skyver'), (e) => e.status === 403);
  await assert.rejects(T.call(null, { action: 'chaveRedraft', op: 'save', args: { cfg: {} } }), (e) => e.status === 403);
  await T.rd('save', { cfg: {} });
  let cfg = T.st().chave.redraft.cfg;
  assert.deepEqual(cfg, { bonus: 20, refundPct: 100, maxRelease: null, carry: false, min: 8, max: 12, order: 'worst', repick: false, releaseUntil: null, autoLock: false });
  await T.rd('save', { cfg: { refundPct: 50, maxRelease: 3, order: 'random', carry: true, timerMin: 60 } });
  assert.ok(!('timerMin' in T.st().chave.redraft.cfg), 'redraft não tem timer próprio');
  cfg = T.st().chave.redraft.cfg;
  assert.deepEqual([cfg.bonus, cfg.refundPct, cfg.maxRelease, cfg.order, cfg.carry], [20, 50, 3, 'random', true]);
  await T.rd('save', { cfg: { maxRelease: '' } });
  assert.equal(T.st().chave.redraft.cfg.maxRelease, null);
  await assert.rejects(T.rd('save', { cfg: { min: 13, max: 12 } }), /mínimo do time não pode passar do máximo/);
  await assert.rejects(T.rd('save', { cfg: { order: 'xyz' } }), /Ordem dos picks inválida/);
  assert.equal(T.st().chave.redraft.status, 'config');
  // Nada muda para os jogadores: não veem a configuração, times intactos, sorteio bloqueado para o admin.
  const vs = await T.view('skyver');
  assert.equal(vs.chave.mm.redraft, null);
  assert.equal(vs.picks.length, 240);
  assert.match((await T.view('chefe')).chave.mm.drawBlock, /redraft configurado/);
  await T.rd('discard');
  assert.equal(T.st().chave.redraft, undefined);
});

test('liberar: eliminados devolvem tudo ao board, estatísticas e picks antigos intactos; cancelar desfaz', async () => {
  const T = await setup();
  fillGroups(T.db);
  const before = structuredClone(T.st().picks), matches = structuredClone(T.st().chave.matches);
  await assert.rejects(T.rd('open'), /Configure o redraft/);
  await T.rd('save', { cfg: {} });
  const res = await T.rd('open');
  assert.match(res.message, /8 times eliminados voltaram ao board/);
  const s = T.st();
  assert.equal(s.chave.redraft.status, 'release');
  assert.equal(s.picks.length, 240, 'nenhum pick apagado');
  assert.deepEqual(stripOut(s.picks), before, 'picks antigos iguais (só ganham out)');
  assert.deepEqual(s.chave.matches, matches, 'partidas e estatísticas intactas');
  for (const p of s.picks) assert.equal(!!p.out, ELIM.includes(p.coach), p.coach);
  assert.ok(s.picks.filter((p) => p.out).every((p) => p.out.why === 'elim'));
  assert.equal(s.chave.rosters.groups.Breno.length, 10, 'time da fase de grupos guardado');
  assert.equal(s.chave.rosters.groups.Skyver.length, 10);
  const v = await T.view('breno');
  assert.equal(v.picks.filter((p) => p.coach === 'Breno').length, 0);
  assert.equal(v.gone.filter((p) => p.coach === 'Breno').length, 10);
  assert.equal(v.coaches.find((c) => c.name === 'Breno').count, 0);
  const brenoMon = rosterOf(COACHES.indexOf('Breno'))[0];
  assert.equal((await T.view(null)).board.find((b) => b.name === brenoMon).owner, null, 'Pokémon do eliminado livre no board');
  assert.equal(v.chave.mm.redraft.status, 'release');
  assert.ok(v.chave.mm.redraft.eliminated.includes('Breno'));
  // Admin não mexe no draft original nem nos resultados que decidem quem passou.
  await assert.rejects(T.call('chefe', { action: 'host', op: 'undo' }), /etapa de devoluções/);
  await assert.rejects(T.call('chefe', { action: 'host', op: 'removePick', args: { n: 1 } }), /draft original/);
  await assert.rejects(T.call('chefe', { action: 'chaveClear', match: 'D1' }), /cancele o redraft/);
  // Cancelar: volta tudo como antes, as regras ficam.
  await T.rd('cancel');
  assert.deepEqual(T.st().picks, before);
  assert.equal(T.st().chave.redraft.status, 'config');
  assert.equal(T.st().chave.rosters.groups, undefined);
});

test('devoluções: 100% do custo + 20, limite de devoluções, prazo, só classificados', async () => {
  const T = await setup();
  fillGroups(T.db);
  await T.rd('save', { cfg: { maxRelease: 2 } });
  await T.rd('open');
  const sky = T.st().picks.filter((p) => p.coach === 'Skyver');
  const two = [sky[0].mon, sky[3].mon], refund = sky[0].pts + sky[3].pts;
  await assert.rejects(T.call('skyver', { action: 'redraftRelease', mons: [sky[0].mon, sky[1].mon, sky[2].mon] }), /no máximo 2/);
  await assert.rejects(T.call('skyver', { action: 'redraftRelease', mons: ['Mon399'] }), /não está no seu time/);
  await assert.rejects(T.call('breno', { action: 'redraftRelease', mons: [] }), /não passou da fase de grupos/);
  await assert.rejects(T.call(null, { action: 'redraftRelease', mons: [] }), (e) => e.status === 401);
  const r = await T.call('skyver', { action: 'redraftRelease', mons: two });
  assert.match(r.message, new RegExp((20 + refund) + ' pts para o redraft'));
  let v = await T.view('skyver');
  assert.deepEqual(v.chave.mm.redraft.mine, two);
  assert.equal(v.chave.mm.redraft.myBudget.spend, 20 + refund);
  assert.equal(v.chave.mm.redraft.myBudget.cap, sky.reduce((a, p) => a + p.pts, 0) + 20, '100%: teto = gasto do draft + 20');
  assert.ok(v.chave.mm.redraft.ready.Skyver);
  assert.equal(v.chave.mm.redraft.releases, undefined, 'jogador não vê as escolhas dos outros');
  assert.deepEqual((await T.view('chefe')).chave.mm.redraft.releases.Skyver, two);
  // Ainda dá para mudar; o time só muda no travamento.
  await T.call('skyver', { action: 'redraftRelease', mons: [sky[1].mon] });
  assert.equal(T.st().picks.filter((p) => p.coach === 'Skyver' && p.out).length, 0);
  await T.call('skyver', { action: 'redraftRelease', mons: two });
  // Prazo vencido: o jogador não muda mais; o admin ainda pode por ele.
  await T.rd('save', { cfg: { releaseUntil: 1 } });
  await assert.rejects(T.call('skyver', { action: 'redraftRelease', mons: [] }), /prazo das devoluções acabou/);
  assert.equal((await T.view('skyver')).chave.mm.redraft.releaseOpen, false);
  await T.rd('release', { coach: 'Yuji', mons: [T.st().picks.find((p) => p.coach === 'Yuji').mon] });
  // Orçamento com 50% e sobra do draft.
  const b = RD.budgetOf({ bonus: 20, refundPct: 50, carry: true, max: 12, min: 8 }, 110, [{ mon: 'A', pts: 9 }, { mon: 'B', pts: 7 }, { mon: 'C', pts: 80 }], ['A', 'B']);
  assert.deepEqual([b.relPts, b.refund, b.carry, b.spend, b.cap], [16, 8, 14, 42, 122]);
});

test('ordem dos picks: pior primeiro, melhor primeiro, ordem do draft, aleatória', () => {
  const ch = C.buildChave(C.seedFor(SLUG)), seedIdx = {};
  ch.groups.forEach((g) => g.players.forEach((p, i) => { seedIdx[p] = i; }));
  ch.matches.forEach((m) => { m.winner = seedIdx[m.a] < seedIdx[m.b] ? m.a : m.b; m.games = [{ w: m.winner }]; });
  const rk = RD.ranking(ch).qualified;
  // 1ºs dos grupos (A, B, C, D pela ordem do grupo, todos com 5 pts), depois os 2ºs etc.
  assert.deepEqual(rk.slice(0, 5), ['PVS', 'Gralak', 'Goias', 'Skyver', 'Civicvictor']);
  assert.equal(rk.length, 16);
  assert.deepEqual(RD.pickOrder('worst', rk, COACHES), rk.slice().reverse());
  assert.deepEqual(RD.pickOrder('best', rk, COACHES), rk);
  assert.deepEqual(RD.pickOrder('draft', rk, COACHES), COACHES.filter((c) => rk.includes(c)));
  let i = 0; const rnd = () => [0.1, 0.9, 0.5, 0.3][i++ % 4];
  const ra = RD.pickOrder('random', rk, COACHES, rnd);
  assert.deepEqual(ra.slice().sort(), rk.slice().sort());
  assert.notDeepEqual(ra, rk);
});

test('picks do redraft: só classificados, orçamento, não repega, histórico marcado, fecha sozinho e libera o sorteio', async () => {
  const T = await setup();
  fillGroups(T.db);
  assert.match((await T.call('chefe', { action: 'chaveDraw' })).message, /próxima etapa/, 'sem redraft o sorteio já pode');
  await assert.rejects(T.call('skyver', { action: 'chaveDraw' }), (e) => e.status === 403);
  await T.rd('save', { cfg: { order: 'best' } });
  await assert.rejects(T.call('chefe', { action: 'chaveDraw' }), /redraft configurado/);
  await T.rd('open');
  await assert.rejects(T.call('chefe', { action: 'chaveDraw' }), /etapa de devoluções/);
  const original = structuredClone(T.st().picks);
  const sky = original.filter((p) => p.coach === 'Skyver'), two = [sky[0].mon, sky[1].mon];
  await T.call('skyver', { action: 'redraftRelease', mons: two });
  await assert.rejects(T.call('skyver', { action: 'chaveRedraft', op: 'lock' }), (e) => e.status === 403);
  const lk = await T.rd('lock');
  assert.match(lk.message, /começaram: primeiro PVS/);
  await assert.rejects(T.rd('cancel'), /não volta atrás/);
  await assert.rejects(T.call('chefe', { action: 'chaveDraw' }), /ainda estão rolando/);
  const s = T.st();
  assert.equal(s.chave.redraft.status, 'picks');
  assert.deepEqual(s.chave.redraft.order, RD.ranking(s.chave).qualified);
  assert.equal(s.phase, 'redraft');
  assert.deepEqual(s.picks.filter((p) => p.out && p.out.why === 'devolvido').map((p) => p.mon), two);
  assert.equal(s.limits.Skyver.cap, sky.reduce((a, p) => a + p.pts, 0) + 20);
  assert.deepEqual(s.limits.Breno, { cap: 0, max: 0, min: 0, block: [] });
  const v = await T.view('skyver');
  assert.equal(v.me.remaining, 20 + sky[0].pts + sky[1].pts);
  assert.ok(v.upcoming.every((u) => !ELIM.includes(u.coach)), 'eliminados não entram na vez');
  // O Pokémon devolvido volta ao board, mas não para quem devolveu.
  await finishUntil(T, 'Skyver');
  await assert.rejects(T.call('skyver', { action: 'pick', mon: two[0] }), /devolveu .* não pode pegá-lo de volta/);
  const brenoMon = rosterOf(COACHES.indexOf('Breno'))[0];
  const pk = await T.call('skyver', { action: 'pick', mon: brenoMon });
  assert.match(pk.message, /é seu/);
  const np = T.st().picks.at(-1);
  assert.deepEqual([np.coach, np.mon, np.phase, np.round], ['Skyver', brenoMon, 'redraft', 1]);
  // Outro classificado pode pegar o que Skyver devolveu.
  const end = await finishPicks(T, { Yuji: two[0] });
  assert.equal(end.status, 'finished');
  const f = T.st();
  assert.equal(f.chave.redraft.status, 'done');
  assert.equal(f.chave.redraft.endedBy, 'sistema');
  assert.equal(f.chave.redraft.log.at(-1).what, 'done');
  assert.equal(f.phase, undefined);
  assert.ok(f.picks.some((p) => p.coach === 'Yuji' && p.mon === two[0] && p.phase === 'redraft'));
  assert.deepEqual(stripOut(f.picks.slice(0, 240)), stripOut(original), 'picks do draft original intactos');
  assert.ok(f.picks.slice(240).every((p) => p.phase === 'redraft' && !ELIM.includes(p.coach)));
  assert.equal(Object.keys(f.chave.rosters.ko).length, 16);
  assert.ok(f.chave.rosters.ko.Skyver.some((p) => p.mon === brenoMon) && !f.chave.rosters.ko.Skyver.some((p) => two.includes(p.mon)));
  assert.equal(f.chave.rosters.groups.Skyver.length, 10);
  for (const c of RD.ranking(f.chave).qualified) { const n = f.picks.filter((p) => p.coach === c && !p.out).length; assert.ok(n >= 8 && n <= 12, c + ' ' + n); }
  assert.match((await T.call('chefe', { action: 'chaveDraw' })).message, /próxima etapa/);
  await assert.rejects(T.call('chefe', { action: 'host', op: 'undo' }), /times do mata-mata estão fechados/);
  await assert.rejects(T.call('chefe', { action: 'chaveClear', match: 'A1' }), /mata-mata/);
});
// Avança com o admin (pick mais barato) até a vez de quem.
async function finishUntil(T, who) {
  for (let i = 0; i < 40; i++) {
    const v = await T.view('chefe');
    if (v.current === who) return;
    const c = v.current, b = T.db.leagues[0].board.filter((x) => !v.picks.some((p) => p.mon === x.name)).sort((a, b2) => a.pts - b2.pts);
    let ok = false;
    for (const m of b) { try { await T.call('chefe', { action: 'host', op: 'force', args: { coach: c, mon: m.name } }); ok = true; break; } catch (e) { /* próximo */ } }
    if (!ok) await T.call('chefe', { action: 'host', op: 'finishCoach', args: { coach: c } });
  }
  throw new Error('não chegou a vez de ' + who);
}

test('saídas do admin nos picks: pausar, desfazer só o redraft, encerrar um time e encerrar tudo', async () => {
  const T = await setup();
  fillGroups(T.db);
  await T.rd('save', { cfg: { repick: true } });
  await T.rd('open');
  const sky = T.st().picks.filter((p) => p.coach === 'Skyver');
  await T.call('skyver', { action: 'redraftRelease', mons: sky.map((p) => p.mon).slice(0, 4) });
  await T.rd('lock');
  await assert.rejects(T.call('chefe', { action: 'host', op: 'undo' }), /Não há pick do redraft para desfazer/);
  await T.call('chefe', { action: 'host', op: 'pause' });
  assert.equal(T.st().status, 'paused');
  await T.call('chefe', { action: 'host', op: 'resume' });
  await finishUntil(T, 'Skyver');
  // repick ligado: Skyver pode pegar de volta o que devolveu.
  await T.call('skyver', { action: 'pick', mon: sky[0].mon });
  await T.call('chefe', { action: 'host', op: 'undo' });
  assert.ok(!T.st().picks.some((p) => p.phase === 'redraft' && p.coach === 'Skyver'), 'desfez o pick do redraft');
  assert.equal((await T.view('chefe')).current, 'Skyver');
  // Skyver tem 6 de 8: encerrar mesmo abaixo do mínimo.
  await T.rd('endCoach', { coach: 'Skyver' });
  assert.equal(T.st().limits.Skyver.min, 6);
  assert.notEqual((await T.view('chefe')).current, 'Skyver');
  const e = await T.rd('endAll');
  assert.match(e.message, /Redraft encerrado pelo admin/);
  assert.match(e.message, /Redraft concluído/);
  assert.equal(T.st().chave.redraft.status, 'done');
});

test('outra liga: nada de redraft, motor do draft igual', async () => {
  const T = await setup();
  const o = await handle(T.db, { action: 'create', name: 'Outra', coaches: ['X', 'Y'], items: ITEMS.slice(0, 30), cfg: { cap: 50, min: 1, max: 2, timerMin: 0 } }, { now: 5, allowAnonCreate: true });
  const v = await handle(T.db, { action: 'view', slug: o.slug }, { now: 6 });
  assert.equal(v.chave, null);
  assert.equal(v.phase, undefined); assert.equal(v.gone, undefined);
  assert.ok(v.coaches.every((c) => c.lim === undefined));
  await assert.rejects(handle(T.db, { action: 'chaveRedraft', slug: o.slug, hostKey: o.hostKey, op: 'save', args: {} }, { now: 7 }), /não tem chaveamento/);
  await assert.rejects(handle(T.db, { action: 'chaveDraw', slug: o.slug, hostKey: o.hostKey }, { now: 7 }), /não tem chaveamento/);
  await handle(T.db, { action: 'host', slug: o.slug, hostKey: o.hostKey, op: 'force', args: { coach: 'X', mon: 'Mon000' } }, { now: 8 });
  const L = T.db.leagues.find((l) => l.slug === o.slug);
  assert.deepEqual(Object.keys(L.state.picks[0]).sort(), ['at', 'coach', 'dex', 'how', 'makeup', 'mon', 'n', 'pts', 'round', 'turn']);
  await handle(T.db, { action: 'host', slug: o.slug, hostKey: o.hostKey, op: 'undo' }, { now: 9 });
  assert.equal(L.state.picks.length, 0);
  assert.equal(L.state.chave, undefined); assert.equal(L.state.limits, undefined);
});

test('travar automaticamente no prazo: só com prazo, uma vez só, pelo view ou pelo tick, e o admin ainda trava antes', async () => {
  const T = await setup();
  fillGroups(T.db);
  await T.rd('save', { cfg: { autoLock: true } });
  assert.equal(T.st().chave.redraft.cfg.autoLock, false, 'sem prazo não liga');
  const due = T.now() + 3600000;
  await T.rd('save', { cfg: { releaseUntil: due, autoLock: true } });
  assert.equal(T.st().chave.redraft.cfg.autoLock, true);
  await T.rd('open');
  const sky = T.st().picks.filter((p) => p.coach === 'Skyver');
  await T.call('skyver', { action: 'redraftRelease', mons: [sky[0].mon] });
  // Antes do prazo: nada acontece.
  await T.view('fulano');
  assert.equal(T.st().chave.redraft.status, 'release');
  assert.deepEqual(await T.db.dueLeagues(T.now()), []);
  // Passou o prazo: o primeiro view trava, registrado como 'sistema'.
  T.jump(3600000);
  assert.deepEqual(await T.db.dueLeagues(T.now()), [SLUG]);
  const v = await T.view(null);
  const s = T.st();
  assert.equal(s.chave.redraft.status, 'picks');
  assert.equal(s.chave.redraft.lockedBy, 'sistema');
  assert.equal(s.chave.redraft.log.filter((x) => x.what === 'lock').length, 1);
  assert.equal(v.status, 'running');
  assert.deepEqual(s.picks.filter((p) => p.out && p.out.why === 'devolvido').map((p) => p.mon), [sky[0].mon]);
  // De novo (view e tick): não trava duas vezes.
  const ver = T.db.leagues[0].version;
  await T.view(null);
  await T.call(null, { action: 'tick' });
  assert.equal(T.st().chave.redraft.log.filter((x) => x.what === 'lock').length, 1);
  assert.equal(T.db.leagues[0].version, ver, 'nada gravado de novo');
});

test('travar no prazo pelo cron (tick); admin pode travar antes do prazo', async () => {
  const T = await setup();
  fillGroups(T.db);
  await T.rd('save', { cfg: { releaseUntil: T.now() + 60000, autoLock: true } });
  await T.rd('open');
  T.jump(120000);
  const r = await T.call(null, { action: 'tick' });
  assert.equal(r.ticked, 1);
  assert.equal(T.st().chave.redraft.status, 'picks');
  assert.equal(T.st().chave.redraft.lockedBy, 'sistema');
  // Outra liga: o admin trava antes do prazo, e o prazo depois não faz nada.
  const U = await setup();
  fillGroups(U.db);
  await U.rd('save', { cfg: { releaseUntil: U.now() + 60000, autoLock: true } });
  await U.rd('open');
  await U.rd('lock');
  assert.equal(U.st().chave.redraft.lockedBy, 'chefe');
  U.jump(120000);
  assert.deepEqual(await U.db.dueLeagues(U.now()), []);
  await U.view(null);
  assert.equal(U.st().chave.redraft.log.filter((x) => x.what === 'lock').length, 1);
});

test('timer: o redraft usa o timer da liga como está, e o admin muda pela config de sempre', async () => {
  const T = await setup({ cfg: { timerMin: 180, winFrom: 8, winTo: 24 } });
  fillGroups(T.db);
  await T.rd('save', { cfg: { timerMin: 30, winFrom: '', winTo: '' } });
  const rc = T.st().chave.redraft.cfg;
  assert.ok(!('timerMin' in rc) && !('winFrom' in rc) && !('winTo' in rc), 'campos de timer ignorados');
  await T.rd('open'); await T.rd('lock');
  const lc = () => T.db.leagues[0].cfg;
  assert.deepEqual([lc().timerMin, lc().winFrom, lc().winTo], [180, 8, 24], 'travar não mexe no timer');
  assert.ok(T.st().deadline > T.now(), 'a vez do redraft tem o prazo do timer da liga');
  // O admin muda o timer na config de sempre, no meio do redraft.
  await T.call('chefe', { action: 'host', op: 'config', args: { timerMin: 60, winFrom: 0, winTo: 0 } });
  assert.equal(lc().timerMin, 60);
  await T.rd('endAll');
  assert.equal(T.st().chave.redraft.status, 'done');
  assert.equal(lc().timerMin, 60, 'fechar o redraft não mexe no timer');
});
