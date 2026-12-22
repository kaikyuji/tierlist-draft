// Testes do timer com faixa de horário. Rodar com: node --test server/
// Usa o handle() de verdade com um banco em memória e um relógio simulado (horário de Brasília).
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from './app.js';
import { addActive, activeBetween, timerOpen } from './logic.js';

const H = 3600000;
const BR = (d, h, mi = 0) => Date.UTC(2026, 11, d, h + 3, mi); // dd/12/2026 hh:mi em Brasília
const WIN = { timerMin: 180, winFrom: 8, winTo: 24 };

// Banco em memória só com o que create, view, tick e host (pause/resume/config) usam.
function memDb() {
  const leagues = [], queues = {}, hosts = [];
  const clone = (x) => (x == null ? x : structuredClone(x));
  return {
    leagues,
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
    async coachLinks() { return {}; },
    async coachByUser() { return null; },
    async isLeagueHost(id, userId) { return hosts.some((h) => h.id === id && h.userId === userId); },
    async addLeagueHost(id, userId) { hosts.push({ id, userId }); },
    async leagueHosts() { return []; },
    async leagueVisitors() { return []; },
    async dueLeagues(now) { return leagues.filter((l) => l.state.status === 'running' && l.state.deadline && l.state.deadline <= now).map((l) => l.slug); },
  };
}

async function league(startAt, cfg) {
  const db = memDb();
  const items = ['Garchomp', 'Gholdengo', 'Kingambit', 'Great Tusk', 'Dragonite', 'Corviknight'].map((name, i) => ({ name, pts: 10 + i, banned: false, rank: '10 pts' }));
  const r = await handle(db, { action: 'create', name: 'Teste', items, coaches: ['Ana', 'Bia', 'Caio'], cfg: { cap: 110, min: 1, max: 2, ...cfg } }, { now: startAt, allowAnonCreate: true });
  const L = {
    db,
    state: () => db.leagues[0].state,
    tick: (now) => handle(db, { action: 'tick' }, { now, cronOk: true }),
    view: (now) => handle(db, { action: 'view', slug: r.slug, board: false }, { now }),
    host: (op, now, args) => handle(db, { action: 'host', slug: r.slug, hostKey: r.hostKey, op, args }, { now }),
  };
  return L;
}

test('cálculo do prazo dentro da faixa 08h-24h', () => {
  const at = (d, h, mi) => addActive(BR(d, h, mi), 180 * 60000, WIN);
  assert.equal(at(20, 14), BR(20, 17));
  assert.equal(at(20, 21), BR(21, 0));
  assert.equal(at(20, 23), BR(21, 10));
  assert.equal(at(20, 23, 59), BR(21, 10, 59));
  assert.equal(at(21, 3), BR(21, 11));
  assert.equal(at(21, 7, 59), BR(21, 11));
  assert.equal(at(21, 8), BR(21, 11));
  assert.equal(activeBetween(BR(21, 2), BR(21, 10), WIN), 2 * H);
  assert.equal(timerOpen(BR(21, 2), WIN), false);
  assert.equal(timerOpen(BR(21, 9), WIN), true);
});

test('faixa que passa da meia-noite (20h-2h)', () => {
  const ov = { winFrom: 20, winTo: 2 };
  assert.equal(addActive(BR(20, 1), 3 * H, ov), BR(20, 22));
  assert.equal(addActive(BR(20, 12), H, ov), BR(20, 21));
});

test('sem faixa o prazo é o mesmo de antes', () => {
  for (const c of [{}, { winFrom: 0, winTo: 0 }, { winFrom: 0, winTo: 24 }, { winFrom: null, winTo: 24 }]) assert.equal(addActive(1000, 5000, c), 6000);
});

test('vez às 23h: o cron de madrugada não pula, pula às 10h', async () => {
  const L = await league(BR(20, 23), WIN);
  assert.equal(L.state().deadline, BR(21, 10));
  for (let t = BR(20, 23, 30); t < BR(21, 10); t += 30 * 60000) {
    await L.tick(t);
    assert.equal(L.state().turn, 0, 'pulou às ' + new Date(t - 3 * H).toISOString());
  }
  await L.view(BR(21, 9, 59));
  assert.equal(L.state().turn, 0);
  await L.tick(BR(21, 10));
  assert.equal(L.state().turn, 1);
  assert.ok(L.state().skipped.some((o) => o.coach === 'Ana'));
  assert.equal(L.state().deadline, BR(21, 13));
});

test('vez às 2h: abrir a página de madrugada não pula, pula depois das 11h', async () => {
  const L = await league(BR(21, 2), WIN);
  assert.equal(L.state().deadline, BR(21, 11));
  for (const h of [3, 5, 7, 8, 10]) await L.view(BR(21, h));
  assert.equal(L.state().turn, 0);
  await L.view(BR(21, 11, 1));
  assert.equal(L.state().turn, 1);
});

test('vez às 21h: o prazo bate certinho com o fim da faixa (00h)', async () => {
  const L = await league(BR(20, 21), WIN);
  assert.equal(L.state().deadline, BR(21, 0));
  await L.tick(BR(20, 23, 59));
  assert.equal(L.state().turn, 0);
  await L.tick(BR(21, 0));
  assert.equal(L.state().turn, 1);
  assert.equal(L.state().deadline, BR(21, 11));
});

test('pausar e retomar guarda o tempo dentro da faixa', async () => {
  const L = await league(BR(20, 23), WIN);
  await L.host('pause', BR(20, 23, 30));
  await L.tick(BR(21, 11));
  assert.equal(L.state().turn, 0);
  await L.host('resume', BR(21, 12));
  assert.equal(L.state().deadline, BR(21, 14, 30));
});

test('admin liga e desliga a faixa no meio da vez', async () => {
  const L = await league(BR(20, 21), { timerMin: 180 });
  assert.equal(L.state().deadline, BR(21, 0));
  await L.host('config', BR(20, 22), { winFrom: 8, winTo: 24 });
  assert.equal(L.state().deadline, BR(21, 9));
  await L.tick(BR(21, 3));
  assert.equal(L.state().turn, 0);
  await L.host('config', BR(21, 3), { winFrom: 0, winTo: 0 });
  assert.equal(L.state().deadline, BR(21, 6));
});

test('sem faixa continua pulando de madrugada, como antes', async () => {
  const L = await league(BR(20, 23), { timerMin: 180 });
  await L.tick(BR(21, 2));
  assert.equal(L.state().turn, 1);
});

test('faixa inválida é recusada', async () => {
  await assert.rejects(league(BR(20, 12), { timerMin: 180, winFrom: 25, winTo: 8 }), /Faixa do timer/);
  await assert.rejects(league(BR(20, 12), { timerMin: 180, winFrom: 8.5, winTo: 20 }), /Faixa do timer/);
});
