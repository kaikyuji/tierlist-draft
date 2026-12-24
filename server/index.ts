import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, HttpError } from 'https://cdn.jsdelivr.net/gh/kaikyuji/tierlist-draft@70151f14835cc2946783dca1c517f7d726ecee18/server/app.js';

const url = Deno.env.get('SUPABASE_URL')!;
const secretKeys = (() => { try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); } catch { return {}; } })();
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || secretKeys.default;
const sb = createClient(url, key, { auth: { persistSession: false } });
const CRON_SECRET = Deno.env.get('CRON_SECRET') || '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

function check<T>(r: { data: T; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data;
}

const db = {
  async listLeagues() {
    const rows = check(await sb.from('leagues').select('slug, name, format, created_at, state->status, state->order').order('created_at', { ascending: false }).limit(200)) as any[];
    return rows.map((r) => ({ slug: r.slug, name: r.name, format: r.format, status: r.status, coaches: (r.order || []).length, created_at: r.created_at }));
  },
  async getLeague(slug: string) {
    const r = check(await sb.from('leagues').select('*').eq('slug', slug).maybeSingle());
    return r;
  },
  async createLeague(L: any, tokens: Record<string, string>) {
    const row = check(await sb.from('leagues').insert(L).select('id').single()) as any;
    const rows = Object.entries(tokens).map(([coach, token]) => ({ league_id: row.id, coach, token }));
    if (rows.length) check(await sb.from('coach_tokens').insert(rows));
    return row.id;
  },
  async saveState(id: string, state: unknown, version: number, cfg: unknown, board?: unknown) {
    const patch: Record<string, unknown> = { state, cfg, version: version + 1, updated_at: new Date().toISOString() };
    if (board) patch.board = board;
    const r = check(await sb.from('leagues').update(patch).eq('id', id).eq('version', version).select('id')) as any[];
    return r.length === 1;
  },
  async coachByToken(leagueId: string, token: string) {
    const r = check(await sb.from('coach_tokens').select('coach').eq('league_id', leagueId).eq('token', token).maybeSingle()) as any;
    return r ? r.coach : null;
  },
  async getTokens(leagueId: string) {
    const rows = check(await sb.from('coach_tokens').select('coach, token').eq('league_id', leagueId)) as any[];
    return Object.fromEntries(rows.map((r) => [r.coach, r.token]));
  },
  async getQueues(leagueId: string) {
    const rows = check(await sb.from('queues').select('coach, items, rounds').eq('league_id', leagueId)) as any[];
    return Object.fromEntries(rows.map((r) => [r.coach, { rounds: r.rounds || {} }]));
  },
  async getQueue(leagueId: string, coach: string) {
    const r = check(await sb.from('queues').select('items, rounds').eq('league_id', leagueId).eq('coach', coach).maybeSingle()) as any;
    return { rounds: (r && r.rounds) || {} };
  },
  async setQueue(leagueId: string, coach: string, q: any) {
    const rounds = Array.isArray(q) ? {} : ((q && q.rounds) || {});
    check(await sb.from('queues').upsert({ league_id: leagueId, coach, items: [], rounds, updated_at: new Date().toISOString() }));
  },
  async deleteLeague(id: string) {
    check(await sb.from('leagues').delete().eq('id', id));
  },
  async getAuth(leagueId: string, coach: string) {
    return check(await sb.from('coach_tokens').select('coach, token, pin_hash, fails, locked_until').eq('league_id', leagueId).eq('coach', coach).maybeSingle()) as any;
  },
  async setAuth(leagueId: string, coach: string, patch: Record<string, unknown>) {
    check(await sb.from('coach_tokens').update(patch).eq('league_id', leagueId).eq('coach', coach));
  },
  async setLeagueMeta(id: string, patch: Record<string, unknown>) {
    check(await sb.from('leagues').update(patch).eq('id', id));
  },
  async renameCoach(leagueId: string, from: string, to: string) {
    check(await sb.from('coach_tokens').update({ coach: to }).eq('league_id', leagueId).eq('coach', from));
    check(await sb.from('queues').update({ coach: to }).eq('league_id', leagueId).eq('coach', from));
  },
  async userBySession(token: string) {
    const r = check(await sb.from('sessions').select('user_id').eq('token', token).maybeSingle()) as any;
    if (!r) return null;
    return check(await sb.from('users').select('*').eq('id', r.user_id).maybeSingle()) as any;
  },
  async userByName(uname: string) {
    return check(await sb.from('users').select('*').eq('uname', uname).maybeSingle()) as any;
  },
  async createUser(u: any) {
    return check(await sb.from('users').insert(u).select('*').single()) as any;
  },
  async setUser(id: string, patch: Record<string, unknown>) {
    check(await sb.from('users').update(patch).eq('id', id));
  },
  async createSession(token: string, userId: string) {
    check(await sb.from('sessions').insert({ token, user_id: userId }));
  },
  async deleteSession(token: string) {
    check(await sb.from('sessions').delete().eq('token', token));
  },
  async coachByUser(leagueId: string, userId: string) {
    const r = check(await sb.from('coach_tokens').select('coach').eq('league_id', leagueId).eq('user_id', userId).maybeSingle()) as any;
    return r ? r.coach : null;
  },
  async claimByUser(leagueId: string, userId: string) {
    const r = check(await sb.from('coach_tokens').select('coach').eq('league_id', leagueId).eq('claim_user_id', userId).maybeSingle()) as any;
    return r ? r.coach : null;
  },
  async coachLinks(leagueId: string) {
    const rows = check(await sb.from('coach_tokens').select('coach, user_id, claim_user_id').eq('league_id', leagueId)) as any[];
    const ids = [...new Set(rows.flatMap((r) => [r.user_id, r.claim_user_id]).filter(Boolean))];
    const names: Record<string, string> = {};
    if (ids.length) (check(await sb.from('users').select('id, username').in('id', ids)) as any[]).forEach((u) => { names[u.id] = u.username; });
    return Object.fromEntries(rows.map((r) => [r.coach, { user: r.user_id ? names[r.user_id] || null : null, claim: r.claim_user_id ? names[r.claim_user_id] || null : null, claimId: r.claim_user_id || null }]));
  },
  async clearClaims(leagueId: string, userId: string) {
    check(await sb.from('coach_tokens').update({ claim_user_id: null }).eq('league_id', leagueId).eq('claim_user_id', userId));
  },
  async isLeagueHost(leagueId: string, userId: string) {
    const r = check(await sb.from('league_hosts').select('user_id').eq('league_id', leagueId).eq('user_id', userId).maybeSingle());
    return !!r;
  },
  async addLeagueHost(leagueId: string, userId: string) {
    check(await sb.from('league_hosts').upsert({ league_id: leagueId, user_id: userId }));
  },
  async leagueHosts(leagueId: string) {
    const rows = check(await sb.from('league_hosts').select('user_id').eq('league_id', leagueId)) as any[];
    if (!rows.length) return [];
    return (check(await sb.from('users').select('username').in('id', rows.map((r) => r.user_id))) as any[]).map((u) => u.username);
  },
  async addCoach(leagueId: string, coach: string, token: string, userId: string | null) {
    check(await sb.from('coach_tokens').insert({ league_id: leagueId, coach, token, user_id: userId }));
  },
  async removeCoach(leagueId: string, coach: string) {
    check(await sb.from('coach_tokens').delete().eq('league_id', leagueId).eq('coach', coach));
    check(await sb.from('queues').delete().eq('league_id', leagueId).eq('coach', coach));
  },
  async listFormats() {
    const rows = check(await sb.from('formats').select('id, name, owner_id, items, updated_at, deleted_at').order('updated_at', { ascending: false }).limit(300)) as any[];
    const ids = [...new Set(rows.map((r) => r.owner_id).filter(Boolean))];
    const names: Record<string, string> = {};
    if (ids.length) (check(await sb.from('users').select('id, username').in('id', ids)) as any[]).forEach((u) => { names[u.id] = u.username; });
    return rows.map((r) => ({ id: r.id, name: r.name, owner: r.owner_id ? names[r.owner_id] || null : null, priced: (r.items || []).filter((x: any) => x[2] === 0 && x[1] != null).length, banned: (r.items || []).filter((x: any) => x[2] === 1).length, updated_at: r.updated_at, owner_id: r.owner_id, deleted_at: r.deleted_at }));
  },
  async renameLeague(id: string, name: string) {
    check(await sb.from('leagues').update({ name }).eq('id', id));
  },
  async getFormat(id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) return null;
    const r = check(await sb.from('formats').select('*').eq('id', id).maybeSingle()) as any;
    if (!r) return null;
    if (r.owner_id) { const u = check(await sb.from('users').select('username').eq('id', r.owner_id).maybeSingle()) as any; r.owner = u ? u.username : null; }
    return r;
  },
  async insertFormat(f: any) {
    return (check(await sb.from('formats').insert(f).select('id').single()) as any).id;
  },
  async updateFormat(id: string, patch: any) {
    check(await sb.from('formats').update(patch).eq('id', id));
  },
  async deleteFormat(id: string) {
    check(await sb.from('formats').delete().eq('id', id));
  },
  async touchVisitor(leagueId: string, userId: string) {
    check(await sb.from('league_visitors').upsert({ league_id: leagueId, user_id: userId, seen_at: new Date().toISOString() }));
  },
  async leagueVisitors(leagueId: string) {
    const rows = check(await sb.from('league_visitors').select('user_id, seen_at').eq('league_id', leagueId).order('seen_at', { ascending: false }).limit(100)) as any[];
    if (!rows.length) return [];
    const us = check(await sb.from('users').select('id, username').in('id', rows.map((r) => r.user_id))) as any[];
    return rows.map((r) => (us.find((u) => u.id === r.user_id) || {}).username).filter(Boolean);
  },
  async leaguesOfUser(userId: string) {
    const ct = check(await sb.from('coach_tokens').select('league_id, coach, user_id').or('user_id.eq.' + userId + ',claim_user_id.eq.' + userId)) as any[];
    const hs = check(await sb.from('league_hosts').select('league_id').eq('user_id', userId)) as any[];
    const ids = [...new Set([...ct.map((r) => r.league_id), ...hs.map((r) => r.league_id)])];
    if (!ids.length) return [];
    const ls = check(await sb.from('leagues').select('id, slug, name').in('id', ids).order('created_at', { ascending: false })) as any[];
    return ls.map((l) => ({ slug: l.slug, name: l.name, coach: (ct.find((r) => r.league_id === l.id && r.user_id === userId) || {}).coach || null, host: hs.some((h) => h.league_id === l.id) }));
  },
  // Contas do Showdown de cada coach (mesma RPC que a página usa): { coach: { user, avatar, showdown: [...] } }
  async leagueAccounts(slug: string) {
    return (check(await sb.rpc('dl_league_accounts', { p_slug: slug })) as Record<string, unknown>) || {};
  },
  async dueLeagues(now: number) {
    const rows = check(await sb.from('leagues').select('slug, state->deadline').eq('state->>status', 'running').not('state->deadline', 'is', null)) as any[];
    const due = rows.filter((r) => r.deadline && Number(r.deadline) <= now).map((r) => r.slug);
    // Redraft com "travar no prazo": o prazo das devoluções vence com o draft parado (status finished), então vem de outra busca.
    // Isolado num try: se essa busca falhar, o timer normal dos drafts continua funcionando.
    try {
      const rel = check(await sb.from('leagues').select('slug, rd:state->chave->redraft->cfg').eq('state->chave->redraft->>status', 'release')) as any[];
      for (const r of rel) if (r.rd && r.rd.autoLock && r.rd.releaseUntil && Number(r.rd.releaseUntil) <= now && due.indexOf(r.slug) < 0) due.push(r.slug);
    } catch (e) { console.error('dueLeagues redraft', e); }
    return due;
  },
};

async function fetchText(u: string) {
  const r = await fetch(u, { redirect: 'follow' });
  if (!r.ok) throw new HttpError(400, 'Não consegui abrir a planilha (HTTP ' + r.status + '). Ela precisa estar compartilhada como "Qualquer pessoa com o link".');
  return await r.text();
}

let dexCache: Record<string, number> | null = null;
async function loadDex() {
  if (dexCache) return dexCache;
  const txt = await (await fetch('https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/pokedex.ts')).text();
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const map: Record<string, number> = {};
  const re = /\n\t\tnum: (\d+),\n\t\tname: "([^"]+)"/g;
  let m;
  while ((m = re.exec(txt))) if (+m[1] > 0) map[norm(m[2])] = +m[1];
  dexCache = map;
  return map;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = req.method === 'POST' ? await req.json() : Object.fromEntries(new URL(req.url).searchParams);
    const cronOk = !!CRON_SECRET && req.headers.get('x-cron-secret') === CRON_SECRET;
    const out = await handle(db, body, { now: Date.now(), fetchText, cronOk, loadDex });
    return new Response(JSON.stringify(out), { headers: { ...cors, 'Content-Type': 'application/json' } });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    const msg = e instanceof HttpError ? e.message : 'Erro interno: ' + ((e as Error)?.message || String(e));
    return new Response(JSON.stringify({ error: msg }), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  }
});
