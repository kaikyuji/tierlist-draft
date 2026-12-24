// Leitor de replays do Pokémon Showdown (https://replay.pokemonshowdown.com/<id>.json).
// Sem dependências; roda em Node 18+ e em Deno (Edge Function do Supabase).
//
// Exports:
//   parseReplay(data)              -> { ok:true, ... } | { ok:false, error }   (nunca lança)
//   fetchReplay(url, fetchImpl)    -> Promise do mesmo formato                   (nunca rejeita)
//   normalizeReplayUrl(url)        -> { ok:true, id, jsonUrl, viewUrl } | { ok:false, error }
//   speciesOf(details)             -> espécie normalizada a partir de "Nick|Espécie, L50, M" ou "Espécie, M"
//   baseOf(species)                -> espécie sem Mega/Primal (para casar com o pick do draft)
//   toID(s)                        -> id no estilo Showdown (minúsculas, só a-z0-9)
//
// REGRA DE ESPÉCIE (speciesOf):
//   - Usa o texto antes da primeira vírgula dos "details" do Showdown (ex.: "Ninetales-Alola, F" -> "Ninetales-Alola").
//   - Mantém formes que são picks diferentes: regionais, Rotom-Wash, Landorus-Therian, Basculegion-F, Urshifu-Rapid-Strike,
//     Zacian-Crowned, máscaras da Ogerpon, Arceus/Silvally/Genesect por tipo etc. (o nome sai como o Showdown mostra).
//   - Remove formes só de batalha ou cosméticas: "-*" da prévia, Tera (Terapagos-Terastal/-Stellar, Ogerpon-*-Tera),
//     Mimikyu-Busted, Aegislash-Blade, Darmanitan-Zen, Minior-Meteor/cores, Eiscue-Noice, Morpeko-Hangry, Cramorant-Gulping,
//     Wishiwashi-School, Palafin-Hero, Zygarde-Complete, Castform/Cherrim/Meloetta, Greninja-Ash, e cosméticos
//     (Vivillon, Alcremie, Florges, Gastrodon-East, Tatsugiri, Maushold, Dudunsparce, Polteageist-Antique, Squawkabilly...).
//   - Mega/Primal: depois do |detailschange| o Pokémon passa a ser reportado como a Mega (ex.: "Alakazam-Mega",
//     "Charizard-Mega-X"). Cada Pokémon aparece UMA vez em brought/fainted/kills, sempre com a espécie final.
//     O campo `mons` traz também `base` (sem Mega) para casar com o draft. A prévia (`preview`) mostra a espécie base.
//
// REGRA DE KILL:
//   - Todo |faint| dá 1 kill ao Pokémon ativo do lado oposto naquele momento (o que estava no campo quando o faint saiu
//     no log). Isso vale para golpe direto, hazards, veneno/queimadura, clima, Destiny Bond, Perish Song.
//   - Self-KO (Explosion, Self-Destruct, Misty Explosion, Memento, Final Gambit, Healing Wish, Lunar Dance, recoil, Life Orb):
//     também conta como kill do ativo do oponente (o morto "perdeu" para quem estava na frente). O campo `cause` em
//     `events` marca 'self' para quem quiser tratar diferente.
//   - KO simultâneo: cada faint é atribuído ao ativo oposto, mesmo que ele também tenha caído na mesma sequência
//     (ex.: Explosion que derruba o alvo: o alvo dá kill para quem explodiu e quem explodiu dá kill para o alvo).
//   - Doubles (robustez): se houver mais de um ativo oposto, ganha quem usou o último golpe que mirou a vítima; sem isso,
//     o último oponente que usou golpe; sem isso, o primeiro ativo.
//   - Se não houver ativo oposto (não deveria acontecer), a kill fica sem dono (killer null em events).
//   - Forfeit: |win| sem faints. winner = quem ganhou, forfeit = true se o log tem "X forfeited.", kills ficam como estão.
//   - Empate (|tie|): winner = null, tie = true.

export function toID(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

// Formes que viram a espécie base (comparação por toID do nome completo).
const STRIP_EXACT = new Set([
  'mimikyubusted', 'mimikyubustedtotem', 'aegislashblade', 'eiscuenoice', 'morpekohangry',
  'cramorantgulping', 'cramorantgorging', 'wishiwashischool', 'palafinhero', 'zygardecomplete',
  'cherrimsunshine', 'meloettapirouette', 'greninjaash', 'castformsunny', 'castformrainy', 'castformsnowy',
]);
// Espécies cujo sufixo é sempre cosmético/de batalha: qualquer "Base-Algo" vira "Base".
const STRIP_ANY_SUFFIX = new Set([
  'minior', 'vivillon', 'alcremie', 'florges', 'flabebe', 'gastrodon', 'shellos', 'furfrou', 'tatsugiri',
  'maushold', 'dudunsparce', 'sinistea', 'polteageist', 'poltchageist', 'sinistcha', 'squawkabilly',
  'sawsbuck', 'deerling', 'unown', 'burmy', 'keldeo', 'magearna', 'pikachu', 'spewpa', 'scatterbug',
]);

export function speciesOf(details) {
  let s = String(details == null ? '' : details);
  const bar = s.indexOf('|');
  if (bar >= 0) s = s.slice(bar + 1); // "Nick|Espécie, L50" -> "Espécie, L50"
  s = s.split(',')[0].trim();
  s = s.replace(/-\*$/, '');
  s = s.replace(/-(Terastal|Stellar)$/i, '').replace(/-Tera$/i, '');
  if (STRIP_EXACT.has(toID(s))) return s.slice(0, s.indexOf('-')) || s;
  const dash = s.indexOf('-');
  if (dash > 0) {
    const head = s.slice(0, dash);
    const hid = toID(head);
    if (hid === 'darmanitan') return s.replace(/-Zen$/i, '');
    if (hid === 'floette') return /-Eternal$/i.test(s) ? s : head;
    if (STRIP_ANY_SUFFIX.has(hid)) return head;
  }
  return s;
}

export function baseOf(species) {
  return String(species || '').replace(/-(Mega(-[XYZ])?|Primal)$/i, '');
}

const SELF_KO_MOVES = new Set([
  'explosion', 'selfdestruct', 'mistyexplosion', 'memento', 'finalgambit', 'healingwish', 'lunardance',
  'mindblown', 'steelbeam', 'chloroblast',
]);
const PASSIVE_FROM = /\[from\]\s*(?:item:\s*)?(Stealth Rock|Spikes|G-Max|psn|tox|brn|Sandstorm|Hail|Leech Seed|Curse|Nightmare|Salt Cure|Bind|Wrap|Fire Spin|Whirlpool|Sand Tomb|Infestation|Magma Storm|Bad Dreams|Rocky Helmet|Rough Skin|Iron Barbs|Perish|Sticky Barb|Black Sludge|Toxic Orb|Flame Orb|Spiky Shield|Aftermath|Liquid Ooze|Solar Power|Dry Skin)/i;
const SELF_FROM = /\[from\]\s*(?:item:\s*)?(Recoil|Life Orb|Mind Blown|Steel Beam|Chloroblast|Struggle)/i;

function fail(error) { return { ok: false, error }; }

function sideOf(ident) {
  const m = /^(p[1-4])([a-z]?)(?::\s*(.*))?$/.exec(String(ident || '').trim());
  return m ? { side: m[1], pos: m[2] || '', nick: (m[3] || '').trim() } : null;
}

export function parseReplay(data) {
  try {
    return parseInner(data);
  } catch (e) {
    return fail('Não consegui ler o replay: ' + (e && e.message ? e.message : String(e)));
  }
}

function parseInner(data) {
  if (typeof data === 'string') {
    const t = data.trim();
    if (t.startsWith('{')) {
      try { data = JSON.parse(t); } catch { return fail('Replay inválido (JSON quebrado).'); }
    } else {
      data = { log: data };
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fail('Replay inválido.');
  if (typeof data.log !== 'string' || !data.log.includes('|')) return fail('Replay sem log de batalha.');

  const names = { p1: '', p2: '' };
  const preview = { p1: [], p2: [] };
  const mons = { p1: [], p2: [] };          // { nick, species, switchIns, fainted, kills }
  const byNick = { p1: {}, p2: {} };
  const active = {};                         // 'p1a' -> mon
  const stint = {};                          // 'p1a' -> eventos de kill desde a entrada (para Illusion)
  const lastMove = {};                       // 'p1a' -> { move, target, turn }
  const lastMoverOfSide = { p1: null, p2: null };
  const lastDamageFrom = {};                 // 'p1a' -> texto do [from] do último -damage
  const events = [];
  let winner = null, tie = false, forfeit = false, turns = 0, ended = false;
  let gametype = 'singles';

  const monFor = (side, nick, species) => {
    if (!byNick[side]) return null;
    let m = byNick[side][nick];
    if (!m) {
      m = { nick, species, switchIns: 0, fainted: false, kills: 0 };
      byNick[side][nick] = m;
      mons[side].push(m);
    } else if (species) {
      m.species = species;
    }
    return m;
  };

  for (const raw of data.log.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.startsWith('|')) continue;
    const p = line.split('|'); // p[0] = '', p[1] = tipo
    const type = p[1];
    switch (type) {
      case 'gametype': gametype = p[2] || gametype; break;
      case 'player': {
        const side = p[2];
        if ((side === 'p1' || side === 'p2') && p[3]) names[side] = p[3];
        break;
      }
      case 'poke': {
        const side = p[2];
        if (preview[side]) preview[side].push(speciesOf(p[3]));
        break;
      }
      case 'switch': case 'drag': {
        const id = sideOf(p[2]);
        if (!id || !byNick[id.side]) break;
        const slot = id.side + id.pos;
        const m = monFor(id.side, id.nick, speciesOf(p[3]));
        m.switchIns++;
        active[slot] = m;
        stint[slot] = [];
        delete lastMove[slot];
        delete lastDamageFrom[slot];
        break;
      }
      case 'replace': { // Illusion quebrada: quem estava no campo era outro Pokémon.
        const id = sideOf(p[2]);
        if (!id || !byNick[id.side]) break;
        const slot = id.side + id.pos;
        const fake = active[slot];
        const real = monFor(id.side, id.nick, speciesOf(p[3]));
        if (fake && fake !== real) {
          fake.switchIns = Math.max(0, fake.switchIns - 1);
          for (const ev of stint[slot] || []) { fake.kills--; real.kills++; ev.killerMon = real; }
        }
        real.switchIns++;
        active[slot] = real;
        break;
      }
      case 'detailschange': {
        const id = sideOf(p[2]);
        if (!id || !byNick[id.side]) break;
        const m = active[id.side + id.pos] || byNick[id.side][id.nick];
        if (m) m.species = speciesOf(p[3]);
        break;
      }
      case 'move': {
        const id = sideOf(p[2]);
        if (!id || !byNick[id.side]) break;
        const slot = id.side + id.pos;
        const tgt = sideOf(p[4]);
        lastMove[slot] = { move: toID(p[3]), target: tgt ? tgt.side + tgt.pos : null, turn: turns };
        lastMoverOfSide[id.side] = slot;
        break;
      }
      case '-damage': {
        const id = sideOf(p[2]);
        if (!id) break;
        const from = p.slice(4).join('|');
        lastDamageFrom[id.side + id.pos] = from;
        break;
      }
      case 'faint': {
        const id = sideOf(p[2]);
        if (!id || !byNick[id.side]) break;
        const slot = id.side + id.pos;
        const victim = active[slot] || byNick[id.side][id.nick] || monFor(id.side, id.nick, '');
        victim.fainted = true;
        const opp = id.side === 'p1' ? 'p2' : 'p1';
        const killerSlot = pickKiller(opp, slot, active, lastMove, lastMoverOfSide);
        const killer = killerSlot ? active[killerSlot] : null;
        const ev = { turn: turns, side: id.side, victimMon: victim, killerMon: killer, cause: causeOf(slot, lastMove, lastDamageFrom, turns) };
        if (killer) { killer.kills++; (stint[killerSlot] = stint[killerSlot] || []).push(ev); }
        events.push(ev);
        break;
      }
      case 'turn': { const n = parseInt(p[2], 10); if (Number.isFinite(n)) turns = n; break; }
      case 'win': winner = p[2] || null; ended = true; break;
      case 'tie': tie = true; winner = null; ended = true; break;
      default: break;
    }
    if (/^\|-?message\|.*\bforfeited\b/.test(line)) forfeit = true;
  }

  if (!names.p1 && Array.isArray(data.players)) names.p1 = String(data.players[0] || '');
  if (!names.p2 && Array.isArray(data.players)) names.p2 = String(data.players[1] || '');
  if (!names.p1 && !names.p2 && !mons.p1.length && !mons.p2.length) return fail('Replay sem jogadores nem Pokémon.');

  let winnerSide = null;
  if (winner) {
    if (toID(winner) === toID(names.p1)) winnerSide = 'p1';
    else if (toID(winner) === toID(names.p2)) winnerSide = 'p2';
  }

  const sides = {};
  for (const s of ['p1', 'p2']) {
    const seen = mons[s].filter((m) => m.switchIns > 0);
    const kills = {};
    for (const m of seen) if (m.kills > 0) kills[m.species] = (kills[m.species] || 0) + m.kills;
    sides[s] = {
      player: names[s],
      brought: seen.map((m) => m.species),
      fainted: mons[s].filter((m) => m.fainted).map((m) => m.species),
      kills,
      preview: preview[s].length ? preview[s].slice() : undefined,
      mons: seen.map((m) => ({ nick: m.nick, species: m.species, base: baseOf(m.species), kills: m.kills, fainted: m.fainted })),
      remaining: seen.filter((m) => !m.fainted).length,
    };
    if (!sides[s].preview) delete sides[s].preview;
  }

  return {
    ok: true,
    id: data.id ? String(data.id) : null,
    format: data.format ? String(data.format) : null,
    formatid: data.formatid ? String(data.formatid) : (data.id ? String(data.id).replace(/-\d+(?:-[a-z0-9]+pw)?$/i, '') : null),
    uploadtime: Number.isFinite(data.uploadtime) ? data.uploadtime : null,
    gametype,
    players: [names.p1, names.p2],
    winner, winnerSide, tie, forfeit, ended, turns,
    sides,
    events: events.map((e) => ({
      turn: e.turn, side: e.side, victim: e.victimMon.species,
      killer: e.killerMon ? e.killerMon.species : null, cause: e.cause,
    })),
  };
}

function pickKiller(opp, victimSlot, active, lastMove, lastMoverOfSide) {
  const cands = Object.keys(active).filter((k) => k.startsWith(opp) && active[k]);
  if (!cands.length) return null;
  if (cands.length === 1) return cands[0];
  const hit = cands.filter((k) => lastMove[k] && lastMove[k].target === victimSlot);
  if (hit.length) return hit[hit.length - 1];
  const lm = lastMoverOfSide[opp];
  if (lm && cands.includes(lm)) return lm;
  return cands.sort()[0];
}

function causeOf(slot, lastMove, lastDamageFrom, turn) {
  const lm = lastMove[slot];
  if (lm && lm.turn === turn && SELF_KO_MOVES.has(lm.move)) return 'self';
  const from = lastDamageFrom[slot] || '';
  if (SELF_FROM.test(from)) return 'self';
  if (PASSIVE_FROM.test(from)) return 'passive';
  return 'direct';
}

// ---------- URL ----------

const HOST = 'replay.pokemonshowdown.com';
// Ex.: gen9ou-123456, smogtours-gen9ou-123456, gen9ou-123456-abc123xyzpw
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*-\d+(?:-[a-z0-9]+pw)?$/;

export function normalizeReplayUrl(url) {
  let s = String(url == null ? '' : url).trim();
  if (!s) return fail('Informe o link do replay.');
  if (s.length > 300) return fail('Link do replay muito longo.');
  let id;
  if (ID_RE.test(s.toLowerCase()) && !s.includes('/') && !s.includes('.')) {
    id = s;
  } else {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
    let u;
    try { u = new URL(s); } catch { return fail('Link do replay inválido.'); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return fail('Link do replay inválido.');
    if (u.hostname.toLowerCase() !== HOST || u.username || u.password || (u.port && u.port !== '443' && u.port !== '80')) {
      return fail('Só aceito links de replay.pokemonshowdown.com.');
    }
    const path = u.pathname.replace(/^\/+|\/+$/g, '').replace(/\.(json|log|html)$/i, '');
    if (!path || path.includes('/')) return fail('Link do replay inválido.');
    id = path;
  }
  // O id em si é minúsculo; a senha (sufixo ...pw) também é gerada em minúsculas pelo Showdown.
  id = id.toLowerCase();
  if (!ID_RE.test(id)) return fail('Link do replay inválido.');
  return { ok: true, id, jsonUrl: `https://${HOST}/${id}.json`, viewUrl: `https://${HOST}/${id}` };
}

export async function fetchReplay(url, fetchImpl = globalThis.fetch, timeoutMs = 8000) {
  const n = normalizeReplayUrl(url);
  if (!n.ok) return n;
  if (typeof fetchImpl !== 'function') return fail('fetch indisponível.');
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(n.jsonUrl, {
      headers: { accept: 'application/json' },
      redirect: 'follow',
      signal: ctrl ? ctrl.signal : undefined,
    });
    if (res && res.url) {
      try { if (new URL(res.url).hostname !== HOST) return fail('Replay redirecionou para outro site.'); } catch { /* ignora */ }
    }
    if (!res || !res.ok) {
      const st = res ? res.status : 0;
      if (st === 404) return fail('Replay não encontrado (confira o link; replays privados precisam do sufixo da senha).');
      return fail('Showdown respondeu ' + st + ' ao buscar o replay.');
    }
    const text = await res.text();
    if (text.length > 5_000_000) return fail('Replay grande demais.');
    let json;
    try { json = JSON.parse(text); } catch { return fail('Showdown não devolveu um JSON de replay.'); }
    const out = parseReplay(json);
    if (out.ok) {
      if (!out.id) out.id = n.id;
      out.viewUrl = n.viewUrl;
    }
    return out;
  } catch (e) {
    if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) return fail('Tempo esgotado ao buscar o replay.');
    return fail('Falha ao buscar o replay: ' + (e && e.message ? e.message : String(e)));
  } finally {
    if (timer) clearTimeout(timer);
  }
}
