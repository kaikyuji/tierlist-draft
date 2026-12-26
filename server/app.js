import { Draft, newState, normName, dexOf, setDexMap, addActive, activeBetween } from './logic.js';
import * as C from './chave.js';
import * as RD from './redraft.js';
import { fetchReplay, normalizeReplayUrl } from './replay.js';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => new HttpError(400, m);

const DEFAULT_CFG = { cap: 110, min: 8, max: 12, timerMin: 0, minPrice: null };
// Faixa de horário do timer (winFrom/winTo em horas, 0 a 24). Iguais = sem faixa.
function setWindow(cfg, src) {
  if (!src) return;
  for (const k of ['winFrom', 'winTo']) {
    if (src[k] === undefined || src[k] === '' || src[k] === null) continue;
    const n = Number(src[k]);
    if (!(Number.isInteger(n) && n >= 0 && n <= 24)) throw bad('Faixa do timer: use horas inteiras de 0 a 24.');
    cfg[k] = n;
  }
}

export function slugify(s) {
  return String(s || 'liga').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'liga';
}
export function randomToken(n = 16) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
}

export function spriteOf(name) {
  const id = (s) => normName(s);
  let s = String(name || '').trim();
  let forme = '';
  const reg = { alolan: 'alola', galarian: 'galar', hisuian: 'hisui', paldean: 'paldea' };
  let m = s.match(/^(Mega|Primal)\s+(.+?)(?:\s+([XYZ]))?$/i);
  if (m) {
    forme = m[1].toLowerCase() + (m[3] ? m[3].toLowerCase() : '');
    s = m[2];
  } else if ((m = s.match(/^(Alolan|Galarian|Hisuian|Paldean)\s+(\S+)(.*)$/i))) {
    forme = reg[m[1].toLowerCase()] + id(m[3]);
    s = m[2];
  }
  const parts = s.split('-');
  const base = id(parts[0].replace(/\s+/g, ''));
  const rest = id(parts.slice(1).join(''));
  const f = [rest, forme].filter(Boolean).join('');
  if (!base) return null;
  return 'https://play.pokemonshowdown.com/sprites/gen5/' + base + (f ? '-' + f : '') + '.png';
}

export function buildBoard(items) {
  const seen = {};
  const board = [];
  const dupes = [];
  for (const it of items || []) {
    const name = String(it.name || '').trim();
    if (!name) continue;
    const key = normName(name);
    if (!key) continue;
    if (seen[key]) { dupes.push(name); continue; }
    seen[key] = true;
    const banned = !!it.banned;
    const pts = banned ? 0 : Number(it.pts);
    if (!banned && !(pts >= 0)) throw bad('Preço inválido para ' + name);
    board.push({ name, key, pts, banned, rank: String(it.rank || (banned ? 'BANIDOS' : pts + ' pts')), dex: dexOf(name), sprite: spriteOf(name) });
  }
  if (!board.length) throw bad('O board está vazio.');
  return { board, dupes };
}

export function parseBoardText(text) {
  const items = [];
  let cur = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let m;
    if (/^(banned|banidos?|ban)\s*:?$/i.test(line)) { cur = { pts: 0, banned: true, rank: 'BANIDOS' }; continue; }
    if ((m = line.match(/^(.*?)[,;\t|]\s*(\d+)\s*(pts?|pontos)?$/i)) && m[1]) {
      items.push({ name: m[1].trim(), pts: +m[2], rank: cur && !cur.banned ? cur.rank : m[2] + ' pts' });
      continue;
    }
    if ((m = line.match(/^(?:rank|tier)?\s*.*?(\d+)\s*(pts?|pontos)?\s*:?$/i)) && /rank|tier|pts|pontos|:$|^\d+$/i.test(line)) {
      cur = { pts: +m[1], banned: false, rank: line.replace(/:$/, '') };
      continue;
    }
    if (!cur) throw bad('Não entendi a linha "' + line + '". Comece com um cabeçalho de preço (ex.: "RANK S - 18") ou use "Nome, pontos".');
    items.push({ name: line, pts: cur.pts, banned: cur.banned, rank: cur.rank });
  }
  return items;
}

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function boardFromGrid(v) {
  let hr = -1;
  for (let r = 0; r < Math.min(v.length, 15) && hr < 0; r++)
    if ((v[r] || []).some((c) => /rank|banned|tier/i.test(String(c)) )) hr = r;
  if (hr < 0) throw bad('Não achei a linha de cabeçalhos (RANK … - pontos / BANNED) na aba do board.');
  const items = [];
  const header = v[hr];
  for (let c = 0; c < header.length; c++) {
    const h = String(header[c] || '').trim();
    if (!h) continue;
    const banned = /banned|banido/i.test(h);
    const m = h.match(/(\d+)\s*$/);
    if (!banned && !m) continue;
    for (let r = hr + 1; r < v.length; r++) {
      let name = String((v[r] || [])[c + 1] || '').trim();
      if (!name || /^#/.test(name)) continue;
      items.push({ name, pts: banned ? 0 : +m[1], banned, rank: h });
    }
  }
  return items;
}

export function teamsFromGrid(v) {
  const heads = [];
  v.forEach((row, r) => (row || []).forEach((cell, c) => {
    const m = String(cell).match(/^(.+?)\s*-\s*-?\d+\s*Pts\s*$/i);
    if (m) heads.push({ coach: m[1].trim(), r, c });
  }));
  heads.sort((a, b) => a.r - b.r || a.c - b.c);
  const rosters = {};
  for (const h of heads) {
    const below = heads.filter((o) => o.c === h.c && o.r > h.r).map((o) => o.r);
    const limit = below.length ? Math.min(...below) : v.length;
    rosters[h.coach] = [];
    for (let r = h.r + 1; r < limit; r++) {
      const mon = String((v[r] || [])[h.c + 2] || '').trim();
      if (mon && !/^#/.test(mon) && !/^\d+(\s*pts)?$/i.test(mon)) rosters[h.coach].push(mon);
    }
  }
  return { coaches: heads.map((h) => h.coach), rosters };
}

export function sheetIdFrom(url) {
  const m = String(url || '').match(/\/d\/([a-zA-Z0-9_-]{20,})/) || String(url || '').match(/^([a-zA-Z0-9_-]{20,})$/);
  if (!m) throw bad('Link de planilha inválido.');
  return m[1];
}

export function cleanFormatItems(raw) {
  const out = [], seen = {};
  for (const it of Array.isArray(raw) ? raw.slice(0, 3000) : []) {
    const name = String((it && it[0]) || '').trim().slice(0, 60);
    const key = normName(name);
    if (!key || seen[key]) continue;
    seen[key] = true;
    const flag = [0, 1, 2].includes(Number(it[2])) ? Number(it[2]) : 0;
    const pts = it[1] === null || it[1] === '' || it[1] === undefined ? null : Number(it[1]);
    out.push([name, pts != null && pts >= 0 && pts <= 999 ? pts : null, flag]);
  }
  return out;
}
export function formatToItems(F) {
  return (F.items || []).filter((x) => x[2] === 1 || (x[2] === 0 && x[1] != null))
    .map((x) => ({ name: x[0], pts: x[1] || 0, banned: x[2] === 1, rank: x[2] === 1 ? 'BANIDOS' : x[1] + ' pts' }))
    .sort((a, b) => (b.banned - a.banned) || (b.pts - a.pts) || a.name.localeCompare(b.name));
}

function upcoming(d, count) {
  const out = [];
  if (d.s.status !== 'running' && d.s.status !== 'paused') return out;
  for (let t = d.s.turn; t < d.totalTurns() && out.length < count; t++) {
    const c = d.coachAt(t);
    if (t === d.s.turn || !d.isDone(c)) out.push({ coach: c, round: d.roundOf(t) });
  }
  return out;
}

function makeDraft(L) { return new Draft(L.cfg, L.board, L.state); }

export function viewOf(L, me, isHost, queue, now, opts) {
  const d = makeDraft(L);
  const s = L.state;
  const taken = d.takenMap();
  return {
    slug: L.slug, name: L.name, format: L.format, formatId: L.format_id || null, v: L.version,
    cfg: { cap: L.cfg.cap, min: L.cfg.min, max: L.cfg.max, timerMin: L.cfg.timerMin, winFrom: L.cfg.winFrom ?? null, winTo: L.cfg.winTo ?? null, winTz: L.cfg.winTz ?? null },
    status: s.status, current: d.current(), round: s.order.length ? d.roundOf(s.turn) : 0,
    deadline: s.deadline, now, skipped: s.skipped.map((o) => o.coach), owed: s.skipped.map((o) => ({ coach: o.coach, round: o.round })),
    coaches: s.order.map((c) => { const o = { name: c, remaining: d.remaining(c), count: d.roster(c).length, done: d.isDone(c) }; if (d.limOf(c)) o.lim = limView(d, c); return o; }),
    upcoming: upcoming(d, 12),
    // picks: o que está nos times agora. gone: picks que saíram do time no redraft (devolvidos ou eliminados), só para o histórico.
    picks: s.picks.filter((p) => !p.out).map(pickView),
    ...(s.picks.some((p) => p.out) ? { gone: s.picks.filter((p) => p.out).map(pickView) } : {}),
    ...(s.phase ? { phase: s.phase } : {}),
    ranks: [...new Set(L.board.map((b) => b.rank))],
    board: opts && opts.noBoard ? null : L.board.map((b) => ({ name: b.name, pts: b.pts, banned: b.banned, rank: b.rank, dex: b.dex, owner: taken[b.key] || null, sprite: b.sprite })),
    me: me ? { coach: me, queue: [], rounds: (queue && queue.rounds) || {}, nextRound: d.nextRoundOf(me), remaining: d.remaining(me), canMakeup: d.owedCount(me) > 0, owed: d.owedCount(me), owedRounds: [...new Set(d.owedOf(me).map((o) => o.round).filter((r) => r != null))], ...(d.limOf(me) ? { lim: limView(d, me), block: (d.limOf(me).block || []).slice() } : {}) } : null,
    isHost: !!isHost,
  };
}
const limView = (d, c) => ({ cap: d.capOf(c), max: d.maxOf(c), min: d.minOf(c) });
function pickView(p) {
  const o = { n: p.n, round: p.round, coach: p.coach, mon: p.mon, pts: p.pts, how: p.how, makeup: p.makeup, at: p.at };
  if (p.phase) o.phase = p.phase;
  if (p.out) o.out = p.out;
  return o;
}

async function mutate(db, slug, fn, now) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const L = await db.getLeague(slug);
    if (!L) throw new HttpError(404, 'Liga não encontrada.');
    const d = makeDraft(L);
    const queues = await db.getQueues(L.id);
    const touched = new Set();
    let msg;
    try {
      msg = await fn(d, queues, touched, L);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw bad(e.message);
    }
    const made = d.runQueues(queues, now);
    made.forEach((p) => touched.add(p.coach));
    // Redraft: fecha sozinho no mesmo salvamento em que o último classificado completa o time (pick, fila, timer ou admin).
    if (d.s.chave && RD.autoClose(d, now)) msg = (msg || 'ok') + ' Redraft concluído: os times do mata-mata estão fechados.';
    const ok = await db.saveState(L.id, d.s, L.version, L.cfg, L._boardChanged ? d.board : undefined);
    if (!ok) continue;
    for (const c of touched) await db.setQueue(L.id, c, queues[c] || { rounds: {} });
    if (made.length) msg = (msg || 'ok') + ' (+' + made.length + ' pick(s) automático(s) pela fila)';
    return { message: msg || 'ok', auto: made.length };
  }
  throw new HttpError(409, 'Muita gente mexendo ao mesmo tempo, tente de novo.');
}

export async function hashPin(salt, pin) {
  const data = new TextEncoder().encode(salt + ':' + String(pin));
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256);
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}
const unameOf = (u) => String(u || '').trim().toLowerCase();
async function userOf(db, session) {
  if (!session) return null;
  return db.userBySession(String(session));
}
async function needUser(db, session) {
  const u = await userOf(db, session);
  if (!u) throw new HttpError(401, 'Entre na sua conta.');
  return u;
}
const isStaff = (u) => !!(u && (u.site_admin || u.site_owner));
const canEditFormat = (u, F) => !!(u && F && (F.owner_id === u.id || isStaff(u)));
const PURGE_MS = 7 * 86400000;
const purgeAt = (F) => (F.deleted_at ? new Date(Date.parse(F.deleted_at) + PURGE_MS).toISOString() : null);
async function hostOk(db, L, body) {
  if (body.hostKey && body.hostKey === L.host_key) return true;
  const u = await userOf(db, body.session);
  return !!(u && (await db.isLeagueHost(L.id, u.id)));
}
const MAX_FAILS = 5, LOCK_MS = 10 * 60000;
function renameInState(s, from, to) {
  s.order = s.order.map((c) => (c === from ? to : c));
  s.skipped = (s.skipped || []).map((c) => (typeof c === 'string' ? (c === from ? to : c) : (c && c.coach === from ? { ...c, coach: to } : c)));
  s.finished = s.finished.map((c) => (c === from ? to : c));
  s.picks.forEach((p) => { if (p.coach === from) p.coach = to; });
  if (s.limits && s.limits[from]) { s.limits[to] = s.limits[from]; delete s.limits[from]; }
}

async function coachOf(db, L, body) {
  const u = await needUser(db, body.session);
  const c = await db.coachByUser(L.id, u.id);
  if (!c) throw new HttpError(403, 'Sua conta ainda não está ligada a um coach desta liga.');
  return c;
}

export async function handle(db, body, ctx = {}) {
  const now = ctx.now || Date.now();
  const a = body && body.action;
  switch (a) {
    case 'list':
      return { leagues: await db.listLeagues() };

    case 'parseSheet': {
      const id = sheetIdFrom(body.url);
      const get = async (sheet) => {
        const txt = await ctx.fetchText('https://docs.google.com/spreadsheets/d/' + id + '/gviz/tq?tqx=out:csv&headers=0&sheet=' + encodeURIComponent(sheet));
        if (/<html/i.test(txt.slice(0, 200))) throw bad('A planilha não está pública. Em Compartilhar, deixe "Qualquer pessoa com o link: leitor".');
        return parseCsv(txt);
      };
      const items = boardFromGrid(await get(body.boardSheet || 'DRAFT'));
      let teams = { coaches: [], rosters: {} };
      if (body.teamsSheet !== '') {
        try { teams = teamsFromGrid(await get(body.teamsSheet || 'TIMES')); } catch (e) { /* sem aba de times */ }
      }
      return { items, ...teams };
    }

    case 'create': {
      const creator = ctx.allowAnonCreate && !body.session ? null : await needUser(db, body.session);
      const name = String(body.name || '').trim();
      if (!name) throw bad('Dê um nome à liga.');
      const cfg = { ...DEFAULT_CFG };
      for (const k of ['cap', 'min', 'max', 'timerMin']) if (body.cfg && body.cfg[k] !== undefined && body.cfg[k] !== '') cfg[k] = Number(body.cfg[k]);
      setWindow(cfg, body.cfg);
      if (!(cfg.cap > 0 && cfg.min >= 1 && cfg.max >= cfg.min && cfg.max <= 30)) throw bad('Configuração inválida (teto, mínimo e máximo).');
      let items = body.boardText ? parseBoardText(body.boardText) : body.items;
      let formatId = null;
      if (body.formatId) {
        const F = await db.getFormat(String(body.formatId));
        if (!F || F.deleted_at) throw bad('Formato não encontrado (pode ter sido apagado).');
        items = formatToItems(F);
        formatId = F.id;
        if (!items.length) throw bad('Esse formato ainda não tem Pokémon com preço.');
      }
      if (ctx.loadDex) setDexMap(await ctx.loadDex());
      const { board, dupes } = buildBoard(items);
      let coaches = (body.coaches || []).map((c) => String(c).trim()).filter(Boolean);
      coaches = [...new Set(coaches)];
      if (coaches.length === 1) throw bad('A liga precisa de pelo menos 2 coaches (ou nenhum, para eles entrarem pelo link).');
      if (coaches.length > 64) throw bad('Máximo de 64 coaches.');
      if (body.shuffle) for (let i = coaches.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [coaches[i], coaches[j]] = [coaches[j], coaches[i]]; }
      const d = new Draft(cfg, board, newState());
      let leftovers = [];
      const rosters = body.rosters || {};
      const hasPicks = Object.values(rosters).some((r) => r && r.length);
      try {
        if (hasPicks) leftovers = d.importRosters(coaches, rosters, now);
        else if (coaches.length) d.start(coaches, now);
      } catch (e) { throw bad('Erro ao importar os picks: ' + e.message); }
      if (body.startPaused && coaches.length) { d.s.status = 'paused'; d.s.pausedLeft = null; d.s.deadline = null; }
      const slug = slugify(name) + '-' + randomToken(4);
      const hostKey = randomToken(24);
      const tokens = Object.fromEntries(coaches.map((c) => [c, randomToken(16)]));
      let host_pw_hash = null;
      if (body.hostPassword) {
        if (String(body.hostPassword).length < 6) throw bad('A senha de admin precisa ter pelo menos 6 caracteres.');
        host_pw_hash = await hashPin(slug + ':host', String(body.hostPassword));
      }
      const leagueId = await db.createLeague({ slug, name, format: String(body.format || ''), cfg, board, state: d.s, host_key: hostKey, host_pw_hash, format_id: formatId }, tokens);
      if (creator) await db.addLeagueHost(leagueId, creator.id);
      return { slug, hostKey, tokens, dupes, leftovers, picks: d.s.picks.length, current: d.current() };
    }

    case 'view': {
      let L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      if ((L.state.status === 'running' && L.state.deadline && now >= L.state.deadline) || RD.lockDue(L.state.chave && L.state.chave.redraft, now)) {
        try { await tickLeague(db, L.slug, now, ctx); } catch (e) { /* trava automática que não deu (ex.: escolha inválida): o admin trava na mão */ }
        L = await db.getLeague(body.slug);
      }
      // Chaveamento: na primeira visita depois do deploy, grava os grupos do seed em state.chave (uma vez só; mutate é versionado,
      // então duas visitas ao mesmo tempo não duplicam nada: a segunda já encontra state.chave e não grava).
      if (!L.state.chave && C.seedFor(L.slug)) {
        try { await mutate(db, L.slug, (d) => { if (!d.s.chave) d.s.chave = C.buildChave(C.seedFor(L.slug)); return 'chave'; }, now); L = await db.getLeague(body.slug); } catch (e) { /* o view continua com o seed */ }
      }
      if (body.v && body.v === L.version) return { same: true, v: L.version, now };
      const user = await userOf(db, body.session);
      const isHost = (!!body.hostKey && body.hostKey === L.host_key) || !!(user && (await db.isLeagueHost(L.id, user.id)));
      let me = null, queue = null;
      if (user) me = await db.coachByUser(L.id, user.id);
      if (me) queue = await db.getQueue(L.id, me);
      const out = viewOf(L, me, isHost, queue, now, { noBoard: body.board === false });
      out.hasHostPw = !!L.host_pw_hash;
      if (user) {
        out.user = { username: user.username };
        if (!me) { out.claim = await db.claimByUser(L.id, user.id); await db.touchVisitor(L.id, user.id); }
      }
      const links = await db.coachLinks(L.id);
      out.taken = Object.fromEntries(Object.entries(links).filter(([, x]) => x.user).map(([c]) => [c, true]));
      out.chave = chaveView(L, me, isHost, now);
      if (isHost) { out.hostKey = L.host_key; out.links = links; out.hosts = await db.leagueHosts(L.id);
        const linked = new Set(Object.values(links).map((x) => x.user).filter(Boolean));
        out.visitors = (await db.leagueVisitors(L.id)).filter((u) => !linked.has(u) && out.hosts.indexOf(u) < 0); }
      return out;
    }

    case 'signup': {
      const username = String(body.username || '').trim();
      if (!/^[\p{L}\p{N}_.\- ]{2,24}$/u.test(username)) throw bad('Nome de usuário: 2 a 24 letras, números, espaço, ponto, - ou _.');
      if (String(body.password || '').length < 6) throw bad('A senha precisa ter pelo menos 6 caracteres.');
      if (await db.userByName(unameOf(username))) throw bad('Esse nome de usuário já existe. Escolha outro ou entre na conta.');
      const salt = randomToken(16);
      const user = await db.createUser({ username, uname: unameOf(username), salt, pw_hash: await hashPassword(body.password, salt) });
      const session = randomToken(32);
      await db.createSession(session, user.id);
      return { session, user: { username } };
    }

    case 'signin': {
      const u = await db.userByName(unameOf(body.username));
      if (!u) throw new HttpError(401, 'Usuário ou senha errados.');
      if (u.locked_until && now < u.locked_until) throw new HttpError(429, 'Muitas tentativas erradas. Tente de novo em alguns minutos.');
      if ((await hashPassword(body.password || '', u.salt)) !== u.pw_hash) {
        const fails = (u.fails || 0) + 1;
        await db.setUser(u.id, fails >= MAX_FAILS ? { fails: 0, locked_until: now + LOCK_MS } : { fails });
        throw new HttpError(401, 'Usuário ou senha errados.');
      }
      if (u.fails) await db.setUser(u.id, { fails: 0, locked_until: null });
      const session = randomToken(32);
      await db.createSession(session, u.id);
      return { session, user: { username: u.username } };
    }

    case 'signout':
      if (body.session) await db.deleteSession(String(body.session));
      return { message: 'Até mais!' };

    case 'me': {
      const u = await needUser(db, body.session);
      return { user: { username: u.username }, leagues: await db.leaguesOfUser(u.id) };
    }

    case 'claim': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      const u = await needUser(db, body.session);
      const coach = String(body.coach || '');
      if (!L.state.order.includes(coach)) throw bad('Coach não encontrado nesta liga.');
      if (await db.coachByUser(L.id, u.id)) throw bad('Sua conta já está ligada a um coach desta liga.');
      const links = await db.coachLinks(L.id);
      if (links[coach] && links[coach].user) throw bad(coach + ' já está ligado a outra conta. Fale com o admin.');
      await db.clearClaims(L.id, u.id);
      if (await db.isLeagueHost(L.id, u.id)) {
        await db.setAuth(L.id, coach, { user_id: u.id, claim_user_id: null });
        return { message: 'Pronto, você é ' + coach + '.', linked: true };
      }
      await db.setAuth(L.id, coach, { claim_user_id: u.id });
      return { message: 'Pedido enviado. Assim que o admin aprovar, você já pode pickar como ' + coach + '.' };
    }

    case 'formats': {
      const u = await userOf(db, body.session);
      const all = await db.listFormats();
      const pub = (f) => ({ id: f.id, name: f.name, owner: f.owner, priced: f.priced, banned: f.banned, updated_at: f.updated_at });
      const trash = u ? all.filter((f) => f.deleted_at && (f.owner_id === u.id || isStaff(u))).map((f) => ({ ...pub(f), deleted_at: f.deleted_at, purge_at: purgeAt(f) })) : [];
      return { formats: all.filter((f) => !f.deleted_at).map(pub), trash, me: u ? u.username : null, staff: isStaff(u) };
    }

    case 'format': {
      const F = await db.getFormat(String(body.id || ''));
      if (!F) throw new HttpError(404, 'Formato não encontrado.');
      const u = await userOf(db, body.session);
      const can = canEditFormat(u, F);
      if (F.deleted_at && !can) throw new HttpError(404, 'Esse formato foi apagado.');
      return { id: F.id, name: F.name, owner: F.owner, items: F.items, ladder: F.ladder, canEdit: can && !F.deleted_at, canManage: can, isOwner: !!(u && F.owner_id === u.id), deleted_at: F.deleted_at || null, purge_at: purgeAt(F), updated_at: F.updated_at };
    }

    case 'saveFormat': {
      const u = await needUser(db, body.session);
      const name = String(body.name || '').trim().slice(0, 60);
      if (!name) throw bad('Dê um nome ao formato.');
      const items = cleanFormatItems(body.items);
      const ladder = (body.ladder || []).map(Number).filter((x) => x >= 0 && x <= 999).slice(0, 40);
      if (body.id) {
        const F = await db.getFormat(String(body.id));
        if (!F) throw new HttpError(404, 'Formato não encontrado.');
        if (!canEditFormat(u, F)) throw new HttpError(403, 'Só o dono do formato ou um admin do site pode editar. Duplique para ter o seu.');
        if (F.deleted_at) throw bad('Esse formato está na lixeira. Restaure antes de editar.');
        await db.updateFormat(F.id, { name, items, ladder, updated_at: new Date().toISOString() });
        return { id: F.id, message: 'Formato salvo.' };
      }
      const id = await db.insertFormat({ name, items, ladder, owner_id: u.id, based_on: body.basedOn || null });
      return { id, message: 'Formato criado.' };
    }

    case 'deleteFormat': {
      const u = await needUser(db, body.session);
      const F = await db.getFormat(String(body.id || ''));
      if (!F) throw new HttpError(404, 'Formato não encontrado.');
      if (!canEditFormat(u, F)) throw new HttpError(403, 'Só o dono do formato ou um admin do site pode apagar.');
      if (!F.deleted_at) await db.updateFormat(F.id, { deleted_at: new Date().toISOString() });
      return { message: 'Formato na lixeira. Ele some de vez em 7 dias, e dá pra restaurar até lá.' };
    }

    case 'restoreFormat': {
      const u = await needUser(db, body.session);
      const F = await db.getFormat(String(body.id || ''));
      if (!F) throw new HttpError(404, 'Formato não encontrado (já pode ter sido apagado de vez).');
      if (!canEditFormat(u, F)) throw new HttpError(403, 'Só o dono do formato ou um admin do site pode restaurar.');
      await db.updateFormat(F.id, { deleted_at: null });
      return { message: 'Formato restaurado.' };
    }

    case 'renameFormat': {
      const u = await needUser(db, body.session);
      const F = await db.getFormat(String(body.id || ''));
      if (!F) throw new HttpError(404, 'Formato não encontrado.');
      if (!canEditFormat(u, F)) throw new HttpError(403, 'Só o dono do formato ou um admin do site pode renomear.');
      const name = String(body.name || '').trim().slice(0, 60);
      if (!name) throw bad('Dê um nome ao formato.');
      await db.updateFormat(F.id, { name, updated_at: new Date().toISOString() });
      return { message: 'Formato renomeado.', name };
    }

    case 'renameLeague': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      if (!(await hostOk(db, L, body))) throw new HttpError(403, 'Só o admin da liga pode renomear.');
      const name = String(body.name || '').trim().slice(0, 60);
      if (!name) throw bad('Dê um nome à liga.');
      await db.renameLeague(L.id, name);
      return { message: 'Liga renomeada. O link continua o mesmo.', name };
    }

    case 'join': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      const u = await needUser(db, body.session);
      const mine = await db.coachByUser(L.id, u.id);
      if (mine) return { message: 'Você já está na liga como ' + mine + '.', coach: mine };
      if (L.state.status !== 'setup') {
        await db.touchVisitor(L.id, u.id);
        return { message: 'O draft já começou. O admin vai te colocar na sua vaga.', waiting: true };
      }
      if (L.state.order.length >= 64) throw bad('A liga está cheia.');
      let coach = u.username, k = 2;
      while (L.state.order.includes(coach)) coach = u.username + ' ' + k++;
      await mutate(db, body.slug, (d) => {
        if (d.s.status !== 'setup') throw bad('O draft acabou de começar. Peça ao admin para te colocar.');
        d.s.order.push(coach);
        return 'ok';
      }, now);
      await db.addCoach(L.id, coach, randomToken(16), u.id);
      return { message: 'Você entrou na liga como ' + coach + '!', coach };
    }

    case 'leave': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      const u = await needUser(db, body.session);
      const coach = await db.coachByUser(L.id, u.id);
      if (!coach) throw bad('Você não está nesta liga.');
      if (L.state.status !== 'setup') throw bad('O draft já começou. Fale com o admin.');
      await mutate(db, body.slug, (d) => { d.s.order = d.s.order.filter((c) => c !== coach); return 'ok'; }, now);
      await db.removeCoach(L.id, coach);
      return { message: 'Você saiu da liga.' };
    }

    case 'hostLogin': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      if (!L.host_pw_hash) throw bad('Esta liga ainda não tem senha de admin. Use o link de host e crie uma no painel.');
      if (L.host_lock && now < L.host_lock) throw new HttpError(429, 'Muitas tentativas erradas. Tente de novo em alguns minutos.');
      const h = await hashPin(L.slug + ':host', String(body.password || ''));
      if (h !== L.host_pw_hash) {
        const fails = (L.host_fails || 0) + 1;
        await db.setLeagueMeta(L.id, fails >= MAX_FAILS ? { host_fails: 0, host_lock: now + LOCK_MS } : { host_fails: fails });
        throw new HttpError(401, 'Senha errada.');
      }
      await db.setLeagueMeta(L.id, { host_fails: 0, host_lock: null });
      const u = await userOf(db, body.session);
      if (u) await db.addLeagueHost(L.id, u.id);
      return { hostKey: L.host_key };
    }

    case 'pick': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      const coach = await coachOf(db, L, body);
      return mutate(db, body.slug, (d) => {
        const makeup = d.current() !== coach && d.owedCount(coach) > 0;
        const e = d.pick(coach, String(body.mon || ''), { how: 'site', makeup, now });
        return '✅ ' + e.mon + ' é seu!';
      }, now);
    }

    case 'saveQueue': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      const coach = await coachOf(db, L, body);
      return mutate(db, body.slug, (d, queues, touched) => {
        // Fila por rodada: { "1": [...], "2": [...] }. Lista simples (site antigo) vai para a próxima rodada do coach.
        const rounds = {};
        let total = 0;
        if (body.rounds && typeof body.rounds === 'object' && !Array.isArray(body.rounds)) {
          for (const k of Object.keys(body.rounds)) {
            const r = Number(k);
            if (!Number.isInteger(r) || r < 1 || r > d.cfg.max) continue;
            const list = (Array.isArray(body.rounds[k]) ? body.rounds[k] : []).map(String).slice(0, 40);
            if (list.length) { rounds[String(r)] = list; total += list.length; }
          }
        } else {
          const items = (body.items || []).map(String).slice(0, 40);
          const r = d.nextRoundOf(coach);
          if (items.length && r) { rounds[String(r)] = items; total = items.length; }
        }
        queues[coach] = { rounds };
        touched.add(coach);
        return 'Fila salva (' + total + ').';
      }, now);
    }

    case 'finish': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      const coach = await coachOf(db, L, body);
      return mutate(db, body.slug, (d) => { d.finishEarly(coach, now); return 'Roster encerrado.'; }, now);
    }

    case 'host': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      if (!(await hostOk(db, L, body))) throw new HttpError(403, 'Só o admin da liga pode fazer isso.');
      const args = body.args || {};
      if (body.op === 'editMon' && ctx.loadDex) setDexMap(await ctx.loadDex());
      if (body.op === 'delete') { await db.deleteLeague(L.id); return { message: 'Liga apagada.' }; }
      if (body.op === 'approve' || body.op === 'reject' || body.op === 'unlink') {
        const coach = String(args.coach || '');
        const links = await db.coachLinks(L.id);
        if (!links[coach]) throw bad('Coach não encontrado.');
        if (body.op === 'approve') {
          if (!links[coach].claimId) throw bad('Não há pedido para ' + coach + '.');
          await db.clearClaims(L.id, links[coach].claimId);
          await db.setAuth(L.id, coach, { user_id: links[coach].claimId, claim_user_id: null });
          return { message: '✅ ' + links[coach].claim + ' agora é ' + coach + '.' };
        }
        if (body.op === 'reject') { await db.setAuth(L.id, coach, { claim_user_id: null }); return { message: 'Pedido recusado.' }; }
        await db.setAuth(L.id, coach, { user_id: null });
        return { message: coach + ' foi desligado da conta. Alguém pode pedir a vaga de novo.' };
      }
      if (body.op === 'link') {
        const coach = String(args.coach || '');
        const u = await db.userByName(unameOf(args.username));
        if (!u) throw bad('Usuário ' + args.username + ' não existe.');
        if (await db.coachByUser(L.id, u.id)) throw bad(u.username + ' já está ligado a outro coach.');
        await db.clearClaims(L.id, u.id);
        await db.setAuth(L.id, coach, { user_id: u.id, claim_user_id: null });
        return { message: u.username + ' agora é ' + coach + '.' };
      }
      if (body.op === 'addHost') {
        const u = await db.userByName(unameOf(args.username));
        if (!u) throw bad('Usuário ' + args.username + ' não existe.');
        await db.addLeagueHost(L.id, u.id);
        return { message: u.username + ' agora é admin da liga.' };
      }
      if (body.op === 'setHostPassword') {
        if (String(args.password || '').length < 6) throw bad('A senha de admin precisa ter pelo menos 6 caracteres.');
        await db.setLeagueMeta(L.id, { host_pw_hash: await hashPin(L.slug + ':host', String(args.password)), host_fails: 0, host_lock: null });
        return { message: 'Senha de admin salva. Agora dá para entrar como admin pelo link da liga.' };
      }
      if (body.op === 'addSlot' || body.op === 'removeCoach') {
        const name = String(args.coach || '').trim().slice(0, 40);
        if (!name) throw bad('Nome inválido.');
        if (L.state.status !== 'setup') throw bad('Só dá para ' + (body.op === 'addSlot' ? 'criar' : 'tirar') + ' vagas antes do draft começar.');
        if (body.op === 'addSlot') {
          if (L.state.order.includes(name)) throw bad('Já existe uma vaga com esse nome.');
          await mutate(db, body.slug, (d) => { d.s.order.push(name); return 'ok'; }, now);
          await db.addCoach(L.id, name, randomToken(16), null);
          return { message: 'Vaga ' + name + ' criada.' };
        }
        if (!L.state.order.includes(name)) throw bad('Coach não encontrado.');
        await mutate(db, body.slug, (d) => { d.s.order = d.s.order.filter((c) => c !== name); return 'ok'; }, now);
        await db.removeCoach(L.id, name);
        return { message: name + ' saiu da liga.' };
      }
      if (body.op === 'setBoard') {
        if (ctx.loadDex) setDexMap(await ctx.loadDex());
        const { board, dupes } = buildBoard(formatToItems({ items: cleanFormatItems(args.items) }));
        const keys = new Set(board.map((b) => b.key));
        const lost = L.state.picks.filter((p) => !keys.has(normName(p.mon))).map((p) => p.mon);
        if (lost.length) throw bad('Esses Pokémon já foram draftados e não podem sair do board: ' + lost.join(', ') + '.');
        return mutate(db, body.slug, (d, q, t, Lnow) => {
          d.board = board; Lnow.board = board; Lnow._boardChanged = true;
          d.s.picks.forEach((p) => { const b = board.find((x) => x.key === normName(p.mon)); if (b) p.pts = b.pts; });
          return 'Board atualizado (' + board.length + ' Pokémon)' + (dupes.length ? '. Repetidos ignorados: ' + dupes.join(', ') : '') + '.';
        }, now);
      }
      if (body.op === 'renameCoach') {
        const from = String(args.from || ''), to = String(args.to || '').trim();
        if (!L.state.order.includes(from)) throw bad('Coach não encontrado.');
        if (!to || L.state.order.includes(to)) throw bad('Nome novo inválido ou já usado.');
        const res = await mutate(db, body.slug, (d) => { renameInState(d.s, from, to); return 'ok'; }, now);
        await db.renameCoach(L.id, from, to);
        return { message: from + ' agora se chama ' + to + '.', auto: res.auto };
      }
      return mutate(db, body.slug, (d, queues, touched, Lnow) => {
        redraftGuard(d, body.op, args);
        switch (body.op) {
          case 'config':
            for (const k of ['cap', 'min', 'max', 'timerMin']) if (args[k] !== undefined && args[k] !== '') d.cfg[k] = Number(args[k]);
            setWindow(d.cfg, args);
            Lnow.cfg = d.cfg;
            if (d.s.status === 'running') d.resetTimer(now);
            return 'Configuração salva.';
          case 'start': {
            if (d.s.status !== 'setup') throw bad('O draft já começou.');
            let order = d.s.order.slice();
            if (Array.isArray(args.order) && args.order.length) {
              const o = args.order.map(String);
              if (o.length !== order.length || o.some((c) => !order.includes(c))) throw bad('A ordem precisa ter exatamente os coaches da liga.');
              order = o;
            }
            if (order.length < 2) throw bad('Precisa de pelo menos 2 coaches para começar.');
            if (args.shuffle) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
            d.start(order, now);
            return '🏁 Draft começou! Primeiro: ' + order[0] + '.';
          }
          case 'pause':
            if (d.s.status !== 'running') throw bad('O draft não está rodando.');
            d.s.status = 'paused';
            d.s.pausedLeft = d.s.deadline ? activeBetween(now, d.s.deadline, d.cfg) : null;
            d.s.deadline = null;
            return '⏸️ Draft pausado.';
          case 'resume':
            if (d.s.status !== 'paused') throw bad('O draft não está pausado.');
            d.s.status = 'running';
            if (d.s.pausedLeft != null && d.cfg.timerMin) d.s.deadline = addActive(now, d.s.pausedLeft, d.cfg); else d.resetTimer(now);
            delete d.s.pausedLeft;
            return '▶️ Draft retomado.';
          case 'skip':
            return '⏩ ' + d.skipCurrent(now) + ' foi pulado (pode compensar depois).';
          case 'undo': {
            const last = d.undo(now);
            return '↩️ Desfeito: ' + last.mon + ' de ' + last.coach + '.';
          }
          case 'force': {
            const coach = String(args.coach || '');
            const onTurn = d.current() === coach;
            const err = d.validate(coach, args.mon, { host: true });
            if (err && !args.ignoreRules) throw bad(err);
            if (err) {
              const mon = d.find(args.mon);
              if (!mon) throw bad(args.mon + ' não está no board.');
              if (d.ownerOf(mon.key)) throw bad(mon.name + ' já foi draftado.');
              const ow = onTurn ? null : d.takeOwed(coach);
              d.s.picks.push({ n: d.s.picks.length + 1, round: onTurn ? d.roundOf(d.s.turn) : (ow ? ow.round : null), turn: onTurn ? d.s.turn : null, coach, mon: mon.name, pts: mon.pts, dex: mon.dex, how: 'host', makeup: !onTurn, at: now, ...(d.s.phase ? { phase: d.s.phase } : {}) });
              if (onTurn) d.advance(now);
            } else {
              d.pick(coach, args.mon, { how: 'host', host: true, makeup: !onTurn, now });
            }
            return '🛠️ ' + args.mon + ' registrado para ' + coach + '.';
          }
          case 'removePick': {
            const n = Number(args.n);
            const i = d.s.picks.findIndex((p) => p.n === n);
            if (i < 0) throw bad('Pick não encontrado.');
            if (i === d.s.picks.length - 1 && !d.s.picks[i].makeup) { const last = d.undo(now); return '↩️ Desfeito: ' + last.mon + ' de ' + last.coach + '.'; }
            const [p] = d.s.picks.splice(i, 1);
            d.s.picks.forEach((x, j) => { x.n = j + 1; });
            d._taken = null;
            d.addOwed(p.coach, p.round, p.turn != null ? p.turn : (p.owedTurn != null ? p.owedTurn : null));
            d.s.finished = d.s.finished.filter((c) => c !== p.coach);
            if (d.s.status === 'finished') { d.s.status = 'running'; d.resetTimer(now); }
            return '🗑️ ' + p.mon + ' removido de ' + p.coach + '. Ele ganhou um pick atrasado para repor.';
          }
          case 'editPick': {
            const p = d.s.picks.find((x) => x.n === Number(args.n));
            if (!p) throw bad('Pick não encontrado.');
            const mon = d.find(args.mon);
            if (!mon) throw bad(args.mon + ' não está no board.');
            const owner = d.ownerOf(mon.key);
            if (owner && mon.key !== normName(p.mon)) throw bad(mon.name + ' já é de ' + owner + '.');
            if (!args.ignoreRules) {
              if (mon.banned) throw bad(mon.name + ' está banido.');
              const others = d.s.picks.filter((x) => x.coach === p.coach && x !== p);
              const clash = mon.dex && others.find((x) => x.dex === mon.dex);
              if (clash) throw bad(mon.name + ' tem o mesmo nº de dex que ' + clash.mon + '.');
              const spent = others.reduce((a, x) => a + x.pts, 0);
              if (spent + mon.pts > d.cfg.cap) throw bad('Com ' + mon.name + ', ' + p.coach + ' passaria do teto.');
            }
            const old = p.mon;
            p.mon = mon.name; p.pts = mon.pts; p.dex = mon.dex || null; p.how = 'host';
            d._taken = null;
            return '✏️ Pick #' + p.n + ' de ' + p.coach + ': ' + old + ' → ' + mon.name + '.';
          }
          case 'movePick': {
            const p = d.s.picks.find((x) => x.n === Number(args.n));
            if (!p) throw bad('Pick não encontrado.');
            const to = String(args.coach || '');
            if (!d.s.order.includes(to)) throw bad('Coach não encontrado.');
            const from = p.coach;
            p.coach = to; p.how = 'host';
            d._taken = null;
            return '🔀 ' + p.mon + ' passou de ' + from + ' para ' + to + '.';
          }
          case 'setTurn': {
            const coach = String(args.coach || '');
            if (!d.s.order.includes(coach)) throw bad('Coach não encontrado.');
            const n = d.n(), start = Math.floor(d.s.turn / n) * n;
            let t = -1;
            for (let k = start; k < Math.min(start + 2 * n, d.totalTurns()) && t < 0; k++) if (d.coachAt(k) === coach) t = k;
            if (t < 0) throw bad('Não achei a vez de ' + coach + ' nesta rodada.');
            d.s.turn = t;
            if (d.s.status === 'finished') d.s.status = 'running';
            const same = d.owedOf(coach).find((o) => o.turn === t);
            if (same) d.takeOwed(coach, same);
            if (d.s.status === 'running') d.resetTimer(now);
            return '👉 Agora é a vez de ' + coach + ' (rodada ' + d.roundOf(t) + ').';
          }
          case 'setOrder': {
            const order = (args.order || []).map(String);
            if (order.length !== d.s.order.length || order.some((c) => !d.s.order.includes(c))) throw bad('A nova ordem precisa ter exatamente os mesmos coaches.');
            d.s.order = order;
            return 'Ordem do draft atualizada.';
          }
          case 'editMon': {
            const mon = d.find(args.name);
            const pts = Number(args.pts);
            const banned = !!args.banned;
            if (!(pts >= 0) && !banned) throw bad('Preço inválido.');
            if (mon) {
              mon.pts = banned ? 0 : pts; mon.banned = banned;
              if (args.rank) mon.rank = String(args.rank);
              d.s.picks.forEach((p) => { if (normName(p.mon) === mon.key) p.pts = mon.pts; });
            } else {
              const nm = String(args.name || '').trim();
              if (!nm) throw bad('Nome inválido.');
              const nb = { name: nm, key: normName(nm), pts: banned ? 0 : pts, banned, rank: String(args.rank || (banned ? 'BANIDOS' : pts + ' pts')), dex: dexOf(nm), sprite: spriteOf(nm) };
              d.board.push(nb); d.byKey[nb.key] = nb;
            }
            d._taken = null;
            Lnow._boardChanged = true;
            Lnow.board = d.board;
            return (mon ? 'Atualizado: ' : 'Adicionado: ') + args.name + (banned ? ' (banido)' : ' por ' + pts + ' pts') + '.';
          }
          case 'finishCoach':
            d.finishEarly(String(args.coach || ''), now);
            return 'Roster de ' + args.coach + ' encerrado.';
          default:
            throw bad('Ação desconhecida.');
        }
      }, now);
    }

    case 'chaveResult':
      return chaveResult(db, body, ctx, now);

    // Aba Estatísticas: público como o view, e só é pedido quando a aba abre (não pesa no poll da liga).
    case 'chaveStats': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      const ch = C.chaveOf(L.slug, L.state);
      if (!ch) throw bad('Esta liga não tem chaveamento.');
      return { v: L.version, stats: C.chaveStats(ch) };
    }

    case 'chaveAnalise':
      return chaveAnalise(db, body, ctx, now);

    // Reprocessar replays (admin): lê de novo os replays salvos e troca só as estatísticas. Em lotes: body.start = de onde seguir.
    case 'chaveReprocess':
      return chaveReprocess(db, body, ctx, now);

    // Redraft (admin): body.op = save | discard | open | cancel | release (por um jogador) | lock | endCoach | endAll.
    case 'chaveRedraft':
      return chaveRedraft(db, body, ctx, now);

    // Redraft (jogador classificado): o que ele devolve. body.mons = nomes do próprio time.
    case 'redraftRelease': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      const coach = await coachOf(db, L, body);
      const u = await userOf(db, body.session);
      return mutate(db, body.slug, (d) => {
        if (!d.s.chave || !d.s.chave.redraft) throw bad('Esta liga não tem redraft.');
        return RD.setRelease(d, coach, body.mons, u ? u.username : coach, now, false);
      }, now);
    }

    // Sorteio das chaves do mata-mata (admin). Por enquanto só confere se já pode; o sorteio em si é a próxima etapa.
    case 'chaveDraw': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      if (!(await hostOk(db, L, body))) throw new HttpError(403, 'Só o admin da liga sorteia as chaves.');
      const why = RD.drawBlock(C.chaveOf(L.slug, L.state));
      if (why) throw bad(why);
      return { message: 'Tudo pronto para o sorteio. O sorteio das chaves do mata-mata chega na próxima etapa.', soon: true };
    }

    case 'chaveClear': {
      const L = await db.getLeague(body.slug);
      if (!L) throw new HttpError(404, 'Liga não encontrada.');
      if (!(await hostOk(db, L, body))) throw new HttpError(403, 'Só o admin da liga pode apagar um resultado.');
      return mutate(db, body.slug, (d) => {
        const m = chaveMatch(L.slug, d.s, body.match);
        const before = qualifiedKey(d.s.chave);
        m.games = []; m.winner = null; m.at = null; m.by = null;
        keepQualified(d.s.chave, before);
        return 'Resultado de ' + m.a + ' × ' + m.b + ' apagado.';
      }, now);
    }

    case 'tick': {
      const due = await db.dueLeagues(now);
      for (const slug of due) await tickLeague(db, slug, now, ctx).catch(() => {});
      return { ticked: due.length };
    }

    default:
      throw bad('Ação desconhecida.');
  }
}

async function tickLeague(db, slug, now, ctx) {
  return mutate(db, slug, (d, queues, touched) => {
    // Redraft com "travar no prazo": passou o prazo das devoluções, trava e começa os picks (registrado como 'sistema').
    if (d.s.chave && RD.autoLock(d, queues, touched, now, ctx && ctx.random)) return 'tick';
    if (d.s.status === 'running' && d.s.deadline && now >= d.s.deadline) d.skipCurrent(now);
    return 'tick';
  }, now);
}

// ---------- chaveamento (fase de grupos fixa por liga, sem configuração) ----------
// O que a página recebe: grupos com a classificação já calculada e as partidas.
function chaveView(L, me, isHost, now) {
  const ch = C.chaveOf(L.slug, L.state);
  if (!ch) return null;
  return {
    mm: RD.view(ch, makeDraft(L), me, isHost, now),
    advance: C.ADVANCE, points: C.POINTS,
    groups: ch.groups.map((g) => ({ name: g.name, players: g.players, table: C.standings(ch, g.name) })),
    matches: ch.matches.map((m) => ({ ...m, games: (m.games || []).map((g) => ({ ...g, stats: C.viewStats(g.stats) })) })),
  };
}
// Análise completa de um jogo (botão "Ver análise completa"): lê de novo o replay já salvo na partida e devolve o resultado
// inteiro do parseReplay. Não grava nada; o link vem sempre do estado (o cliente só diz partida e jogo).
// Cache em memória por id do replay, ~10 min, para não buscar no Showdown a cada clique.
const ANALISE = new Map(), ANALISE_TTL = 10 * 60 * 1000, ANALISE_MAX = 200;
export function clearAnaliseCache() { ANALISE.clear(); }
async function chaveAnalise(db, body, ctx, now) {
  const L = await db.getLeague(body.slug);
  if (!L) throw new HttpError(404, 'Liga não encontrada.');
  const ch = C.chaveOf(L.slug, L.state);
  if (!ch) throw bad('Esta liga não tem chaveamento.');
  const m = ch.matches.find((x) => x.id === String(body.match || ''));
  if (!m) throw bad('Partida não encontrada.');
  const gi = Math.max(0, Math.floor(Number(body.game) || 0)), g = (m.games || [])[gi];
  if (!g || !g.url) throw bad('Esta partida ainda não tem replay.');
  const nu = normalizeReplayUrl(g.url);
  if (!nu.ok) throw bad('O link salvo nesta partida não é um replay válido.');
  const t = Number(now) || Date.now();
  let hit = ANALISE.get(nu.id), cached = true;
  if (!hit || t - hit.at > ANALISE_TTL) {
    cached = false;
    const res = await fetchReplay('https://replay.pokemonshowdown.com/' + nu.id, ctx.fetchImpl || fetch);
    if (!res || !res.ok) throw new HttpError(502, 'Não consegui abrir o replay no Showdown agora (' + String((res && res.error) || 'sem resposta').replace(/\.$/, '') + '). Tente de novo em alguns minutos.');
    for (const [k, v] of ANALISE) if (t - v.at > ANALISE_TTL || ANALISE.size >= ANALISE_MAX) ANALISE.delete(k);
    hit = { at: t, r: res };
    ANALISE.set(nu.id, hit);
  }
  return { match: m.id, game: gi, a: m.a, b: m.b, w: g.w || null, aSide: g.aSide || null, url: g.url, cached, result: hit.r };
}
// Partida dentro do estado (cria state.chave a partir do seed na primeira gravação).
function chaveMatch(slug, s, id) {
  if (!s.chave) {
    const seed = C.seedFor(slug);
    if (!seed) throw bad('Esta liga não tem chaveamento.');
    s.chave = C.buildChave(seed);
  }
  const m = s.chave.matches.find((x) => x.id === String(id || ''));
  if (!m) throw bad('Partida não encontrada.');
  return m;
}
async function chaveResult(db, body, ctx, now) {
  const L = await db.getLeague(body.slug);
  if (!L) throw new HttpError(404, 'Liga não encontrada.');
  const ch = C.chaveOf(L.slug, L.state);
  if (!ch) throw bad('Esta liga não tem chaveamento.');
  const m0 = ch.matches.find((x) => x.id === String(body.match || ''));
  if (!m0) throw bad('Partida não encontrada.');
  const isHost = await hostOk(db, L, body);
  const user = await userOf(db, body.session);
  if (!isHost) {
    if (!user) throw new HttpError(401, 'Entre na sua conta.');
    const coach = await db.coachByUser(L.id, user.id);
    if (!coach || (coach !== m0.a && coach !== m0.b)) throw new HttpError(403, 'Só os jogadores desta partida (ou o admin) enviam o resultado.');
    if (m0.winner) throw new HttpError(403, 'Esta partida já tem resultado. Para mudar, fale com o admin.');
  }
  const winner = String(body.winner || '');
  if (winner !== m0.a && winner !== m0.b) throw bad('Escolha quem venceu: ' + m0.a + ' ou ' + m0.b + '.');
  const nu = normalizeReplayUrl(body.url);
  if (!nu.ok) throw bad(nu.error);
  const rid = { id: nu.id, rid: nu.id.replace(/-[a-z0-9]+pw$/, '') };
  const used = ch.matches.find((x) => x.id !== m0.id && (x.games || []).some((g) => g.rid === rid.rid));
  if (used) throw bad('Esse replay já foi usado em ' + used.a + ' × ' + used.b + '.');
  // Busca e lê o replay. Se não der, salva mesmo assim (link + vencedor), com as estatísticas faltando.
  let stats = null, statsErr = null, side = { aSide: null, by: null, warn: null };
  try {
    // ctx.fetchImpl: só nos testes / servidor local (no Deno é o fetch global).
    const res = await fetchReplay('https://replay.pokemonshowdown.com/' + rid.id, ctx.fetchImpl || fetch);
    if (!res || !res.ok) throw new Error((res && res.error) || 'o Showdown não devolveu um replay válido');
    const rep = C.slimReplay(res);
    let acc = {};
    try { acc = (db.leagueAccounts ? await db.leagueAccounts(L.slug) : null) || {}; } catch (e) { acc = {}; }
    const sd = (c) => (acc[c] && acc[c].showdown) || [];
    side = C.sidesOf(rep, m0, winner, sd(m0.a), sd(m0.b));
    stats = rep;
  } catch (e) { statsErr = String((e && e.message) || e).slice(0, 200); }
  const by = user ? user.username : 'admin';
  const game = { url: 'https://replay.pokemonshowdown.com/' + rid.id, rid: rid.rid, w: winner, by, at: now, aSide: side.aSide, sideBy: side.by, warn: side.warn, stats, statsErr };
  return mutate(db, body.slug, (d) => {
    const m = chaveMatch(L.slug, d.s, m0.id);
    if (!isHost && m.winner) throw new HttpError(403, 'Esta partida acabou de receber um resultado. Para mudar, fale com o admin.');
    const before = qualifiedKey(d.s.chave);
    const gi = body.game == null || body.game === '' ? null : Number(body.game);
    if (m.bo <= 1) m.games = [game];
    else if (isHost && Number.isInteger(gi) && gi >= 0 && gi < m.games.length) m.games[gi] = game;
    else if (m.winner) throw bad('A série já terminou.');
    else m.games.push(game);
    const w = C.gameWins(m), need = C.needWins(m.bo);
    m.winner = w.a >= need ? m.a : w.b >= need ? m.b : null;
    m.at = now; m.by = by;
    keepQualified(d.s.chave, before);
    let msg = '✅ Resultado salvo: ' + winner + ' venceu' + (m.bo > 1 ? ' (série ' + w.a + '×' + w.b + ')' : '') + '.';
    if (statsErr) msg += ' Não consegui ler o replay: ' + statsErr.replace(/\.$/, '') + '. O resultado ficou salvo, só as estatísticas dele ficam faltando.';
    else if (side.warn) msg += ' Aviso: ' + side.warn;
    return msg;
  }, now);
}

// Reprocessar replays: busca de novo cada replay salvo (um por vez), roda o parseReplay atual e grava só stats/statsErr/warn
// (e o lado de cada coach se ainda não tinha). Vencedor, placar, quem passou: nada disso muda. Lotes de até REPROC_MAX jogos
// ou REPROC_MS por chamada; a resposta traz `next` quando ainda falta, e a página chama de novo a partir dali.
const REPROC_MAX = 12, REPROC_MS = 45000;
async function chaveReprocess(db, body, ctx, now) {
  const L = await db.getLeague(body.slug);
  if (!L) throw new HttpError(404, 'Liga não encontrada.');
  if (!(await hostOk(db, L, body))) throw new HttpError(403, 'Só o admin da liga pode reprocessar os replays.');
  const ch = C.chaveOf(L.slug, L.state);
  if (!ch) throw bad('Esta liga não tem chaveamento.');
  const jobs = [];
  for (const m of ch.matches || []) (m.games || []).forEach((g, gi) => { if (g && g.url) jobs.push({ m, gi, g }); });
  const start = Math.max(0, Math.floor(Number(body.start) || 0));
  let acc = {};
  try { acc = (db.leagueAccounts ? await db.leagueAccounts(L.slug) : null) || {}; } catch (e) { acc = {}; }
  const sd = (c) => (acc[c] && acc[c].showdown) || [];
  const t0 = Date.now(), done = [];
  let i = start;
  for (; i < jobs.length && done.length < REPROC_MAX && (Date.now() - t0 < REPROC_MS || !done.length); i++) {
    const { m, gi, g } = jobs[i];
    const label = m.id + (m.games.length > 1 ? ' J' + (gi + 1) : '');
    try {
      const nu = normalizeReplayUrl(g.url);
      if (!nu.ok) throw new Error(nu.error);
      const res = await fetchReplay('https://replay.pokemonshowdown.com/' + nu.id, ctx.fetchImpl || fetch);
      if (!res || !res.ok) throw new Error((res && res.error) || 'o Showdown não devolveu um replay válido');
      const rep = C.slimReplay(res), side = C.sidesOf(rep, m, g.w, sd(m.a), sd(m.b));
      done.push({ id: m.id, gi, rid: g.rid, url: g.url, label, a: m.a, b: m.b, stats: rep, side });
    } catch (e) {
      done.push({ id: m.id, gi, rid: g.rid, url: g.url, label, a: m.a, b: m.b, err: String((e && e.message) || e).slice(0, 200) });
    }
  }
  const next = i < jobs.length ? i : null;
  const sum = { total: jobs.length, ok: 0, failed: [], changes: [], skipped: 0 };
  // KOs por Pokémon de um jogo, por coach: { 'Ennd|Machamp': 3 }.
  const kosOf = (st, aSide, m) => {
    const o = {};
    if (!st || !st.sides) return o;
    for (const s of ['p1', 'p2']) {
      const who = aSide ? (s === aSide ? m.a : m.b) : (st.sides[s] && st.sides[s].player) || s;
      for (const x of (st.sides[s] && st.sides[s].mons) || []) o[who + '|' + x.species] = (o[who + '|' + x.species] || 0) + (x.kills || 0);
    }
    return o;
  };
  let res = { message: 'Nenhum replay salvo para reprocessar.' };
  if (done.length) {
    res = await mutate(db, body.slug, (d) => {
      sum.ok = 0; sum.failed = []; sum.changes = []; sum.skipped = 0;
      const chs = d.s.chave;
      for (const x of done) {
        const m = chs && chs.matches.find((y) => y.id === x.id), g = m && m.games && m.games[x.gi];
        // A partida mudou desde a busca (resultado apagado ou trocado): deixa como está.
        if (!g || g.url !== x.url) { sum.skipped++; continue; }
        if (x.err) {
          if (!g.stats) g.statsErr = x.err;
          sum.failed.push({ match: x.id, label: x.label, a: x.a, b: x.b, error: x.err });
          continue;
        }
        const before = kosOf(g.stats, g.aSide, m);
        g.stats = x.stats; g.statsErr = null;
        if (!g.aSide && x.side.aSide) { g.aSide = x.side.aSide; g.sideBy = x.side.by; g.warn = x.side.warn; }
        else if (g.aSide === x.side.aSide) g.warn = x.side.warn;
        const after = kosOf(g.stats, g.aSide, m), diff = [];
        for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
          if ((before[k] || 0) !== (after[k] || 0)) diff.push({ coach: k.split('|')[0], species: k.split('|').slice(1).join('|'), from: before[k] || 0, to: after[k] || 0 });
        }
        if (diff.length) sum.changes.push({ match: x.id, label: x.label, a: x.a, b: x.b, kos: diff });
        sum.ok++;
      }
      const upto = next == null ? jobs.length : next;
      return 'Replays reprocessados (' + upto + '/' + jobs.length + '): ' + sum.ok + ' ok' + (sum.failed.length ? ', ' + sum.failed.length + ' com erro (estatísticas antigas mantidas)' : '') +
        (sum.changes.length ? ', KOs mudaram em ' + sum.changes.length + ' jogo(s)' : ', nenhum KO mudou') + (sum.skipped ? ', ' + sum.skipped + ' pulado(s) porque o resultado mudou no meio' : '') + '.';
    }, now);
    clearAnaliseCache();
  }
  return { ...res, ...sum, start, next };
}

// ---------- redraft (entre a fase de grupos e o mata-mata; regras em server/redraft.js) ----------
// Depois de liberar o redraft, os classificados ficam fixos: corrigir um replay vale, mudar quem passou não.
function qualifiedKey(ch) {
  const rd = ch && ch.redraft;
  if (!rd || rd.status === 'config') return null;
  return (rd.qualified || []).slice().sort().join('|');
}
function keepQualified(ch, before) {
  if (before == null) return;
  if (!RD.groupsComplete(ch) || RD.ranking(ch).qualified.slice().sort().join('|') !== before)
    throw bad('O redraft já foi liberado com estes classificados. Essa mudança tiraria ou colocaria alguém no mata-mata' +
      (ch.redraft.status === 'release' ? ': cancele o redraft antes.' : '.'));
}
// Ações do admin no draft que mexem nos times ou na vez: com o redraft liberado, valem só para os picks do redraft.
const RD_PICK_OPS = ['removePick', 'editPick', 'movePick'];
const RD_TURN_OPS = ['undo', 'skip', 'setTurn', 'force', 'finishCoach', 'pause', 'resume', 'start', 'setOrder'];
function redraftGuard(d, op, args) {
  const rd = d.s.chave && d.s.chave.redraft;
  if (!rd || rd.status === 'config') return;
  if (RD_PICK_OPS.indexOf(op) >= 0) {
    if (rd.status === 'done') throw bad('O redraft terminou: os times do mata-mata estão fechados.');
    const p = d.s.picks.find((x) => x.n === Number(args.n));
    if (p && (p.phase !== 'redraft' || p.out)) throw bad('Esse pick é do draft original. Com o redraft liberado ele não muda mais (o histórico fica como estava).');
    return;
  }
  if (RD_TURN_OPS.indexOf(op) < 0) return;
  if (rd.status === 'release') throw bad('O redraft está na etapa de devoluções. Os picks começam quando você travar as devoluções.');
  if (rd.status === 'done') throw bad('O redraft terminou: os times do mata-mata estão fechados.');
  if (op === 'start') throw bad('O draft já começou.');
  if (op === 'undo') { const last = d.s.picks[d.s.picks.length - 1]; if (!last || last.phase !== 'redraft') throw bad('Não há pick do redraft para desfazer.'); }
}
async function chaveRedraft(db, body, ctx, now) {
  const L = await db.getLeague(body.slug);
  if (!L) throw new HttpError(404, 'Liga não encontrada.');
  if (!(await hostOk(db, L, body))) throw new HttpError(403, 'Só o admin da liga mexe no redraft.');
  if (!C.chaveOf(L.slug, L.state)) throw bad('Esta liga não tem chaveamento.');
  const u = await userOf(db, body.session), by = u ? u.username : 'admin', args = body.args || {};
  return mutate(db, body.slug, (d, queues, touched) => {
    if (!d.s.chave) { const seed = C.seedFor(L.slug); if (!seed) throw bad('Esta liga não tem chaveamento.'); d.s.chave = C.buildChave(seed); }
    const rd = d.s.chave.redraft;
    switch (body.op) {
      case 'save': return RD.saveCfg(d, args.cfg || {}, by, now);
      case 'discard': return RD.discard(d);
      case 'open': return RD.open(d, by, now);
      case 'cancel': return RD.cancel(d, by, now);
      case 'release': return RD.setRelease(d, String(args.coach || ''), args.mons, by, now, true);
      case 'lock': return RD.lock(d, queues, touched, by, now, ctx.random);
      case 'endCoach': {
        const c = String(args.coach || '');
        RD.endCoach(d, c, now);
        (rd.log = rd.log || []).push({ at: now, by, what: 'endCoach', coach: c });
        return 'Time de ' + c + ' encerrado no redraft.';
      }
      case 'endAll': {
        if (!rd || rd.status !== 'picks') throw bad('Os picks do redraft não estão rolando.');
        const left = rd.qualified.filter((c) => !d.isDone(c));
        if (d.s.status === 'paused') d.s.status = 'running';
        for (const c of left) if (d.s.status !== 'finished') RD.endCoach(d, c, now);
        (rd.log = rd.log || []).push({ at: now, by, what: 'endAll', n: left.length });
        return 'Redraft encerrado pelo admin (' + left.length + ' time(s) fechados como estavam).';
      }
      default: throw bad('Ação desconhecida.');
    }
  }, now);
}
