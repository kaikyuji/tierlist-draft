// Redraft entre a fase de grupos e o mata-mata (state.chave.redraft). Shared by the server (app.js) and the tests. No I/O here.
//
// Etapas (rd.status):
//   'config'  : o admin salvou as regras; nada muda para os jogadores.
//   'release' : liberado. Os eliminados perderam o time (picks marcados com out, voltam ao board); os classificados escolhem o que devolver.
//   'picks'   : devoluções travadas. O motor do draft volta a rodar só para os classificados, com limites por coach (state.limits).
//   'done'    : todos os classificados fecharam o time; o mata-mata pode ser sorteado.
// O histórico do draft original não é reescrito: um pick que sai do time ganha só o campo out { at, why }, e os picks novos
// entram no fim de state.picks com phase: 'redraft'.
import * as C from './chave.js';
import { normName } from './logic.js';

export const ORDERS = { worst: 'Pior colocado primeiro', best: 'Melhor colocado primeiro', draft: 'Ordem original do draft', random: 'Aleatória' };
export const REFUNDS = [100, 75, 50, 25, 0];

// Regras padrão a partir da configuração da liga.
export function defaultCfg(leagueCfg) {
  const L = leagueCfg || {};
  return {
    bonus: 20, refundPct: 100, maxRelease: null, carry: false,
    min: L.min != null ? L.min : 8, max: L.max != null ? L.max : 12,
    order: 'worst', repick: false,
    releaseUntil: null, autoLock: false,
  };
}

const int = (v, lo, hi, what) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(what + ': use um número inteiro de ' + lo + ' a ' + hi + '.');
  return n;
};
const blank = (v) => v === undefined || v === null || v === '';
// Valida e normaliza o que veio do modal; campos ausentes ficam com o valor anterior (ou o padrão).
export function cleanCfg(src, prev, leagueCfg) {
  const base = { ...defaultCfg(leagueCfg), ...(prev || {}) }, o = src || {}, c = { ...base };
  if (!blank(o.bonus)) c.bonus = int(o.bonus, 0, 999, 'Pontos extras');
  if (!blank(o.refundPct)) c.refundPct = int(o.refundPct, 0, 100, 'Devolução (%)');
  if ('maxRelease' in o) c.maxRelease = blank(o.maxRelease) ? null : int(o.maxRelease, 0, 30, 'Máximo de devoluções');
  if ('carry' in o) c.carry = !!o.carry;
  if ('repick' in o) c.repick = !!o.repick;
  if (!blank(o.min)) c.min = int(o.min, 0, 30, 'Tamanho mínimo do time');
  if (!blank(o.max)) c.max = int(o.max, 1, 30, 'Tamanho máximo do time');
  if (c.min > c.max) throw new Error('O tamanho mínimo do time não pode passar do máximo.');
  if (!blank(o.order)) { if (!ORDERS[o.order]) throw new Error('Ordem dos picks inválida.'); c.order = o.order; }
  // O timer do redraft é o da liga (aba Admin); nada de timer próprio.
  delete c.timerMin; delete c.winFrom; delete c.winTo;
  if ('releaseUntil' in o) {
    if (blank(o.releaseUntil)) c.releaseUntil = null;
    else { const t = Number(o.releaseUntil); if (!(t > 0)) throw new Error('Prazo das devoluções inválido.'); c.releaseUntil = Math.floor(t); }
  }
  if ('autoLock' in o) c.autoLock = !!o.autoLock;
  if (!c.releaseUntil) c.autoLock = false; // travar no prazo só existe com prazo
  return c;
}

// ---------- fase de grupos ----------
export function groupMatches(ch) { return ((ch && ch.matches) || []).filter((m) => m.group); }
export function progress(ch) { const ms = groupMatches(ch); return { done: ms.filter((m) => m.winner).length, total: ms.length }; }
export function groupsComplete(ch) { const p = progress(ch); return p.total > 0 && p.done === p.total; }
// Classificados em ordem de colocação geral (1º = melhor): posição no grupo, depois pontos, vitórias em sets, saldo de sets, grupo.
export function ranking(ch) {
  const rows = [];
  for (const g of ch.groups || []) for (const r of C.standings(ch, g.name)) rows.push({ ...r, group: g.name });
  const q = rows.filter((r) => r.pos <= C.ADVANCE)
    .sort((a, b) => a.pos - b.pos || b.pts - a.pts || b.gw - a.gw || (b.gw - b.gl) - (a.gw - a.gl) || a.group.localeCompare(b.group));
  const e = rows.filter((r) => r.pos > C.ADVANCE).sort((a, b) => a.group.localeCompare(b.group) || a.pos - b.pos);
  return { qualified: q.map((r) => r.coach), eliminated: e.map((r) => r.coach), rows: q.concat(e).map((r) => ({ coach: r.coach, group: r.group, pos: r.pos, pts: r.pts })) };
}

// Ordem dos picks do redraft (snake, como o draft). rank: classificados do melhor para o pior. draftOrder: ordem original.
export function pickOrder(mode, rank, draftOrder, rnd) {
  if (mode === 'best') return rank.slice();
  if (mode === 'draft') { const set = new Set(rank); return (draftOrder || []).filter((c) => set.has(c)); }
  if (mode === 'random') {
    const a = rank.slice(), r = rnd || Math.random;
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  return rank.slice().reverse(); // worst (padrão)
}

export const refundOf = (pts, pct) => Math.floor((pts * pct) / 100);
// Orçamento de um classificado. roster: picks atuais (antes de devolver), names: nomes escolhidos para devolver.
export function budgetOf(cfg, leagueCap, roster, names) {
  const want = new Set((names || []).map(normName));
  const rel = roster.filter((p) => want.has(normName(p.mon))), keep = roster.filter((p) => !want.has(normName(p.mon)));
  const sum = (l) => l.reduce((a, p) => a + p.pts, 0);
  const keptPts = sum(keep), relPts = sum(rel), refund = refundOf(relPts, cfg.refundPct);
  const carry = cfg.carry ? Math.max(0, (leagueCap || 0) - keptPts - relPts) : 0;
  const spend = cfg.bonus + refund + carry;
  return { kept: keep.length, keptPts, released: rel.map((p) => p.mon), relPts, refund, bonus: cfg.bonus, carry, spend, cap: keptPts + spend, max: cfg.max, min: cfg.min };
}
// Confere uma escolha de devolução; devolve os nomes como estão no time.
export function checkRelease(cfg, roster, names) {
  const want = [...new Set((Array.isArray(names) ? names : []).map(String).map(normName).filter(Boolean))], out = [];
  for (const k of want) {
    const p = roster.find((x) => normName(x.mon) === k);
    if (!p) throw new Error('Esse Pokémon não está no seu time.');
    out.push(p.mon);
  }
  if (cfg.maxRelease != null && out.length > cfg.maxRelease) throw new Error('Dá para devolver no máximo ' + cfg.maxRelease + ' Pokémon.');
  const left = roster.length - out.length;
  if (left > cfg.max) throw new Error('O time do mata-mata vai até ' + cfg.max + ' Pokémon: devolva pelo menos ' + (left - cfg.max) + '.');
  return out;
}

const snap = (roster) => roster.map((p) => ({ n: p.n, mon: p.mon, pts: p.pts }));
function log(rd, by, what, extra, now) { (rd.log = rd.log || []).push({ at: now, by, what, ...(extra || {}) }); if (rd.log.length > 200) rd.log.splice(0, rd.log.length - 200); }

// ---------- etapas (d: Draft da liga; mudam d.s) ----------
export function saveCfg(d, src, by, now) {
  const ch = d.s.chave, rd = ch.redraft;
  if (!groupsComplete(ch)) throw new Error('O redraft só abre quando a fase de grupos terminar.');
  if (rd && rd.status !== 'config' && rd.status !== 'release') throw new Error('As regras não mudam mais: os picks do redraft já começaram.');
  const cfg = cleanCfg(src, rd && rd.cfg, d.cfg);
  if (rd) { rd.cfg = cfg; rd.savedAt = now; rd.savedBy = by; log(rd, by, 'cfg', null, now); return rd.status === 'release' ? 'Regras do redraft atualizadas.' : 'Configuração do redraft salva. Nada muda para os jogadores até você liberar.'; }
  ch.redraft = { v: 1, status: 'config', cfg, savedAt: now, savedBy: by, log: [] };
  log(ch.redraft, by, 'cfg', null, now);
  return 'Configuração do redraft salva. Nada muda para os jogadores até você liberar.';
}
export function discard(d) {
  const rd = d.s.chave.redraft;
  if (!rd) throw new Error('Não há redraft configurado.');
  if (rd.status !== 'config') throw new Error('O redraft já foi liberado. Use "Cancelar redraft".');
  delete d.s.chave.redraft;
  return 'Configuração do redraft descartada.';
}
// "Liberar redraft": os eliminados devolvem tudo ao board e os classificados passam a escolher o que devolver.
export function open(d, by, now) {
  const s = d.s, ch = s.chave, rd = ch.redraft;
  if (!rd || rd.status !== 'config') throw new Error('Configure o redraft antes de liberar.');
  if (!groupsComplete(ch)) throw new Error('A fase de grupos ainda não terminou.');
  if (s.status === 'running' || s.status === 'paused') throw new Error('O draft da liga ainda está rolando.');
  const rk = ranking(ch), groups = {};
  for (const c of s.order) groups[c] = snap(d.roster(c));
  for (const c of rk.eliminated) for (const p of d.roster(c)) p.out = { at: now, why: 'elim' };
  d._taken = null;
  ch.rosters = Object.assign(ch.rosters || {}, { groups });
  Object.assign(rd, { status: 'release', releasedAt: now, releasedBy: by, qualified: rk.qualified, eliminated: rk.eliminated, releases: {} });
  log(rd, by, 'open', { qualified: rk.qualified.length, eliminated: rk.eliminated.length }, now);
  return '🔁 Redraft liberado. ' + rk.eliminated.length + ' times eliminados voltaram ao board; os ' + rk.qualified.length + ' classificados já podem escolher o que devolver.';
}
// Desfaz o "Liberar" (só antes dos picks): os eliminados recebem o time de volta e as escolhas somem. As regras ficam salvas.
export function cancel(d, by, now) {
  const s = d.s, ch = s.chave, rd = ch.redraft;
  if (!rd || rd.status !== 'release') throw new Error(rd && rd.status === 'config' ? 'O redraft ainda não foi liberado.' : 'Depois que os picks começam, o redraft não volta atrás.');
  const elim = new Set(rd.eliminated || []);
  for (const p of s.picks) if (p.out && p.out.why === 'elim' && elim.has(p.coach)) delete p.out;
  d._taken = null;
  if (ch.rosters) delete ch.rosters.groups;
  for (const k of ['releasedAt', 'releasedBy', 'qualified', 'eliminated', 'releases']) delete rd[k];
  rd.status = 'config';
  log(rd, by, 'cancel', null, now);
  return 'Redraft cancelado. Os times voltaram como estavam no fim da fase de grupos; as regras continuam salvas.';
}
export function releaseOpen(rd, now) { return rd && rd.status === 'release' && !(rd.cfg.releaseUntil && now > rd.cfg.releaseUntil); }
// Escolha de um classificado (ele mesmo ou o admin por ele).
export function setRelease(d, coach, names, by, now, isHost) {
  const rd = d.s.chave.redraft;
  if (!rd || rd.status !== 'release') throw new Error(rd && rd.status === 'picks' ? 'As devoluções já foram travadas.' : 'O redraft não está na etapa de devoluções.');
  if (!isHost && rd.cfg.releaseUntil && now > rd.cfg.releaseUntil) throw new Error('O prazo das devoluções acabou. Fale com o admin.');
  if ((rd.qualified || []).indexOf(coach) < 0) throw new Error((rd.eliminated || []).indexOf(coach) >= 0 ? coach + ' não passou da fase de grupos.' : coach + ' não está no redraft.');
  const mons = checkRelease(rd.cfg, d.roster(coach), names);
  rd.releases[coach] = { mons, at: now, by };
  log(rd, by, 'release', { coach, n: mons.length }, now);
  const b = budgetOf(rd.cfg, d.cfg.cap, d.roster(coach), mons);
  return (mons.length ? 'Devoluções salvas (' + mons.length + '): ' : 'Pronto, você não vai devolver nada: ') + b.spend + ' pts para o redraft. Dá para mudar até o admin travar.';
}
// "Travar devoluções e começar os picks": aplica as devoluções, monta os limites e liga o motor do draft só para os classificados.
export function lock(d, queues, touched, by, now, rnd) {
  const s = d.s, ch = s.chave, rd = ch.redraft, R = rd && rd.cfg;
  if (!rd || rd.status !== 'release') throw new Error('O redraft não está na etapa de devoluções.');
  const qual = rd.qualified.filter((c) => s.order.indexOf(c) >= 0), others = s.order.filter((c) => qual.indexOf(c) < 0);
  const limits = {}, budget = {}, problems = [];
  for (const c of qual) {
    const mine = d.roster(c), want = (rd.releases[c] && rd.releases[c].mons) || [];
    let names;
    try { names = checkRelease(R, mine, want); } catch (e) { problems.push(c + ': ' + e.message); continue; }
    const b = budgetOf(R, d.cfg.cap, mine, names);
    budget[c] = b;
    limits[c] = { cap: b.cap, max: R.max, min: R.min, block: R.repick ? [] : names.map(normName) };
  }
  if (problems.length) throw new Error('Corrija antes de travar: ' + problems.join(' '));
  for (const c of qual) { const want = new Set(budget[c].released.map(normName)); for (const p of d.roster(c)) if (want.has(normName(p.mon))) p.out = { at: now, why: 'devolvido' }; }
  for (const c of others) limits[c] = { cap: 0, max: 0, min: 0, block: [] };
  const order = pickOrder(R.order, qual, rd.draftOrder || s.order, rnd);
  rd.prev = { order: s.order.slice(), turn: s.turn, status: s.status, skipped: (s.skipped || []).slice(), finished: (s.finished || []).slice() };
  rd.draftOrder = rd.draftOrder || s.order.slice();
  s.order = order.concat(others);
  s.limits = limits; s.rounds = R.max; s.phase = 'redraft';
  s.skipped = []; s.finished = [];
  delete s.pausedLeft;
  d._taken = null; d._cheap = {};
  for (const c of s.order) { queues[c] = { rounds: {} }; touched.add(c); }
  s.status = 'running'; s.turn = -1;
  d.advance(now);
  Object.assign(rd, { status: 'picks', lockedAt: now, lockedBy: by, order, budget });
  log(rd, by, 'lock', { order }, now);
  return '🔁 Devoluções travadas. Picks do redraft' + (s.status === 'finished' ? ': ninguém tinha o que pickar.' : ' começaram: primeiro ' + d.current() + '.');
}
// Saída de emergência: encerra o time de um classificado mesmo abaixo do mínimo (o mínimo dele passa a ser o que já tem).
export function endCoach(d, coach, now) {
  const s = d.s, rd = s.chave && s.chave.redraft;
  if (!rd || rd.status !== 'picks') throw new Error('Os picks do redraft não estão rolando.');
  const lim = d.limOf(coach);
  if (!lim || (rd.qualified || []).indexOf(coach) < 0) throw new Error(coach + ' não está no redraft.');
  lim.min = Math.min(lim.min, d.roster(coach).length);
  if (s.finished.indexOf(coach) < 0) s.finished.push(coach);
  d.clearOwed(coach);
  if (d.current() === coach) d.advance(now);
  else if (s.order.every((c) => d.isDone(c))) { s.status = 'finished'; s.deadline = null; }
}
// Fecha o redraft (chamado por mutate quando o draft termina): guarda o time de cada classificado para o mata-mata.
export function close(d, by, now) {
  const s = d.s, ch = s.chave, rd = ch.redraft;
  const ko = {};
  for (const c of rd.qualified || []) ko[c] = snap(d.roster(c));
  ch.rosters = Object.assign(ch.rosters || {}, { ko });
  rd.status = 'done'; rd.endedAt = now; rd.endedBy = by;
  delete s.phase;
  log(rd, by, 'done', { picks: s.picks.filter((p) => p.phase === 'redraft').length }, now);
}
// "Travar automaticamente no prazo": chamado pelo view e pelo tick (cron). Idempotente: só age uma vez, na etapa de devoluções.
export function lockDue(rd, now) { return !!(rd && rd.status === 'release' && rd.cfg && rd.cfg.autoLock && rd.cfg.releaseUntil && now >= rd.cfg.releaseUntil); }
export function autoLock(d, queues, touched, now, rnd) {
  const rd = d.s.chave && d.s.chave.redraft;
  if (!lockDue(rd, now)) return null;
  return lock(d, queues, touched, 'sistema', now, rnd);
}
export function autoClose(d, now) {
  const rd = d.s.chave && d.s.chave.redraft;
  if (!rd || rd.status !== 'picks' || d.s.status !== 'finished') return false;
  close(d, 'sistema', now);
  return true;
}
// "Sortear Chaves": liberado sem redraft, ou com o redraft concluído. Devolve o motivo quando não dá (null = pode).
export function drawBlock(ch) {
  if (!ch) return 'Esta liga não tem chaveamento.';
  if (!groupsComplete(ch)) { const p = progress(ch); return 'A fase de grupos ainda não terminou (' + p.done + '/' + p.total + ').'; }
  const rd = ch.redraft;
  if (!rd || rd.status === 'done') return null;
  if (rd.status === 'config') return 'Há um redraft configurado. Libere o redraft e espere ele terminar, ou descarte a configuração.';
  if (rd.status === 'release') return 'O redraft está na etapa de devoluções.';
  return 'Os picks do redraft ainda estão rolando.';
}

// ---------- o que a página recebe ----------
export function view(ch, d, me, isHost, now) {
  const rd = ch.redraft, p = progress(ch), out = { progress: p, complete: p.total > 0 && p.done === p.total, drawBlock: drawBlock(ch), rosters: ch.rosters || null };
  if (out.complete) out.ranking = ranking(ch);
  if (!rd || (rd.status === 'config' && !isHost)) { out.redraft = null; if (!isHost && out.drawBlock && rd) out.drawBlock = 'Aguardando o admin.'; return out; }
  const v = { status: rd.status, cfg: rd.cfg, savedAt: rd.savedAt, releasedAt: rd.releasedAt || null, lockedAt: rd.lockedAt || null, endedAt: rd.endedAt || null,
    qualified: rd.qualified || null, eliminated: rd.eliminated || null, order: rd.order || null, budget: rd.budget || null, draftOrder: rd.draftOrder || null,
    releaseOpen: releaseOpen(rd, now), log: (rd.log || []).slice(-30) };
  if (rd.status === 'release') {
    const rel = rd.releases || {};
    v.ready = Object.fromEntries(Object.keys(rel).map((c) => [c, rel[c].at]));
    if (isHost) v.releases = Object.fromEntries(Object.keys(rel).map((c) => [c, rel[c].mons]));
    if (me && rel[me]) v.mine = rel[me].mons;
    if (me && (rd.qualified || []).indexOf(me) >= 0) v.myBudget = budgetOf(rd.cfg, d.cfg.cap, d.roster(me), (rel[me] && rel[me].mons) || []);
  }
  if (rd.status === 'picks' || rd.status === 'done') v.done = Object.fromEntries((rd.qualified || []).map((c) => [c, d.isDone(c)]));
  out.redraft = v;
  return out;
}
