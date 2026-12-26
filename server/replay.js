// Leitor de replays do Pokémon Showdown (https://replay.pokemonshowdown.com/<id>.json).
// Sem dependências; roda em Node 18+, Deno (Edge Function do Supabase) e no navegador.
//
// Exports:
//   parseReplay(data)              -> { ok:true, ... } | { ok:false, error }   (nunca lança)
//   fetchReplay(url, fetchImpl)    -> Promise do mesmo formato                   (nunca rejeita)
//   normalizeReplayUrl(url)        -> { ok:true, id, jsonUrl, viewUrl } | { ok:false, error }
//   speciesOf(details)             -> espécie normalizada a partir de "Nick|Espécie, L50, M" ou "Espécie, M"
//   baseOf(species)                -> espécie sem Mega/Primal (para casar com o pick do draft)
//   spriteId(species)              -> id do sprite do Showdown (ex.: "charizard-megax", "urshifu-rapidstrike", "tapulele")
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
//   - Golpe direto: o |faint| dá 1 kill ao Pokémon ativo do lado oposto naquele momento (o que estava no campo quando o
//     faint saiu no log). Também Destiny Bond (o usuário, mesmo já caído, ainda está no slot) e Perish Song.
//   - Dano passivo (o -damage que zerou o HP tem [from] de hazard, status, clima, Leech Seed etc.): a kill vai para quem
//     causou o dano, mesmo que ele já tenha caído ou saído do campo:
//       hazard (Stealth Rock, Spikes, G-Max Steelsurge) -> quem colocou; psn/tox/brn -> quem deu o status (Toxic Spikes ->
//       quem colocou); Leech Seed, Salt Cure, Curse, Nightmare e armadilhas (Bind, Wrap, Fire Spin, Whirlpool, Sand Tomb,
//       Infestation, Magma Storm) -> quem usou; Rocky Helmet, Rough Skin, Iron Barbs (e outros com [of] do oponente) -> o
//       dono; clima -> quem trouxe o clima. Sem autor conhecido do outro lado (hazard sem setter no log, Toxic Orb, clima
//       do próprio time), vale a regra do ativo oposto.
//   - Self-KO (Explosion, Self-Destruct, Misty Explosion, Memento, Final Gambit, Healing Wish, Lunar Dance, recoil, Life Orb):
//     conta como kill do ativo do oponente (o morto "perdeu" para quem estava na frente).
//   - `cause` em `events` (e na timeline): 'direct', 'passive' ou 'self'; `via` diz a fonte do passivo ('Stealth Rock',
//     'psn', 'Leech Seed', 'Rocky Helmet'...).
//   - KO simultâneo: cada faint é atribuído pela regra acima, mesmo que o killer também tenha caído na mesma sequência
//     (ex.: Explosion que derruba o alvo: o alvo dá kill para quem explodiu e quem explodiu dá kill para o alvo).
//   - Doubles (robustez): se houver mais de um ativo oposto, ganha quem usou o último golpe que mirou a vítima; sem isso,
//     o último oponente que usou golpe; sem isso, o primeiro ativo.
//   - Se não houver ativo oposto (não deveria acontecer), a kill fica sem dono (killer null em events).
//   - Forfeit: |win| sem faints. winner = quem ganhou, forfeit = true se o log tem "X forfeited.", kills ficam como estão.
//   - Empate (|tie|): winner = null, tie = true.
//   - Illusion (|replace|): a entrada e as kills do disfarce passam para a Zoroark. As outras estatísticas daquela
//     passagem (dano, golpes...) ficam com o disfarce (que some de `mons` se só "apareceu" por causa da ilusão).
//
// ESTATÍSTICAS (sides.pX.mons[] ganha estes campos; tudo em % do HP do alvo, 1 casa decimal):
//   - HP: lido das frações "87/100" (ou "245/341" quando o log é de um jogador); sempre convertido para %.
//   - damageDealt: dano direto. Um |-damage| sem [from] é do último |move| do turno, se quem usou é do outro lado.
//   - indirectDamage: dano passivo creditado a quem causou: hazard -> quem colocou; psn/tox/brn -> quem deu o status;
//     clima -> quem trouxe o clima; Leech Seed, Rocky Helmet, Rough Skin, Iron Barbs, Aftermath etc. -> o [of] do log.
//   - damageTaken: { total, direct, hazards, status, weather, recoil, item, self, other }.
//       hazards = Stealth Rock/Spikes/Steelsurge; status = psn/tox/brn; weather = Sandstorm/Hail; recoil = Recoil,
//       Mind Blown, Steel Beam, Chloroblast; item = [from] item: (Life Orb, Rocky Helmet, Black Sludge...);
//       self = dano do próprio golpe sem [from] (Substitute, Belly Drum, confusão) e o HP que sobrava num self-KO;
//       other = o resto (Leech Seed, Salt Cure, Curse, armadilhas, habilidades, Future Sight...).
//   - healing (+ healingFrom { fonte: % }): todo |-heal| (Recover/Roost pelo nome do golpe, Leftovers, drain, Wish,
//     Regenerator...). Pain Split conta como cura ou dano conforme o lado.
//   - crits (dados) / critsTaken, misses (|-miss| de quem atacou), protects (usos de Protect/Detect/... ),
//     boosts (soma de estágios de |-boost| e |-setboost| em si mesmo pelo próprio golpe), boostStats { atk: 2 }.
//   - statusInflicted [{ status, target, move, turn }] / statusReceived [{ status, by, move, turn }]: status de golpe
//     vai para quem usou o golpe; de habilidade (Static, Flame Body) para o [of]; Toxic Spikes para quem colocou;
//     Flame Orb/Toxic Orb e Rest não têm autor.
//   - pivots: troca logo depois de U-turn, Volt Switch, Flip Turn, Teleport, Parting Shot, Chilly Reception, Shed Tail,
//     Baton Pass (pelo "[from] Golpe" da linha |switch| ou, em logs antigos, troca no mesmo turno do golpe).
//   - hazardsSet { 'Stealth Rock': 1, Spikes: 2 } (cada camada conta); hazardsRemoved { nome: n } só quando tira do
//     PRÓPRIO lado (Rapid Spin, Defog, Mortal Spin, Tidy Up, Court Change). fieldSet: telas, Tailwind, clima, terreno.
//   - turnsActive (turnos começados em campo), longestStint (maior sequência), switchesIn, lead, movesUsed { golpe: n },
//     uniqueMoves, megaEvolved/megaTurn, tera, item (primeiro item revelado; itemGone se foi consumido/perdido),
//     ability (revelada), hpLeft, deaths, koTurn, killedBy, victims, score (MVP), spriteId.
//   - passiveKills: quantas das kills vieram de dano passivo (cause 'passive': hazard, status, Leech Seed, Rocky Helmet...).
//   - MVP: score = 3 × kills + (damageDealt + indirectDamage) / 50 + 1 se não caiu. Empate: mais kills, depois mais dano.
// POR LADO (sides.pX.totals): switches (voluntárias), pivots, replacements (após KO), dragged, hazardsSet, hazardsRemoved,
//   hazardTurns { nome: turnos que ficou do lado }, hazardDamageTaken, damageDealt, indirectDamage, damageTaken, healing,
//   crits, critsTaken, misses, protects, boosts, statusInflicted { brn: n }, statusReceived, kos, deaths, teamSize,
//   remaining (teamSize − caídos), mvp. Também sides.pX.mvp.
// POR PARTIDA: score { p1, p2 } (KOs de cada lado), momentum [{ turn, p1, p2 }] (Pokémon restantes no começo de cada
//   turno + o final), firstBlood, biggestHit, longestStay, mvp, timeline [eventos], highlights [frases em português].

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

// Nomes de espécie que já têm hífen (o hífen não separa forme).
const HYPHEN_NAMES = ['Ho-Oh', 'Porygon-Z', 'Jangmo-o', 'Hakamo-o', 'Kommo-o', 'Ting-Lu', 'Chien-Pao', 'Wo-Chien', 'Chi-Yu',
  'Nidoran-F', 'Nidoran-M', 'Type: Null', 'Mr. Mime', 'Mime Jr.', 'Mr. Rime'];
// Id do sprite no padrão do Showdown: base sem símbolos + "-" + forme sem símbolos.
// https://play.pokemonshowdown.com/sprites/gen5/<id>.png (também ani/<id>.gif e home/<id>.png).
export function spriteId(species) {
  const s = String(species || '').trim();
  if (!s) return '';
  let base = s, forme = '';
  const named = HYPHEN_NAMES.find((n) => s.toLowerCase() === n.toLowerCase() || s.toLowerCase().startsWith(n.toLowerCase() + '-'));
  if (named) { base = s.slice(0, named.length); forme = s.slice(named.length + 1); }
  else { const d = s.indexOf('-'); if (d > 0) { base = s.slice(0, d); forme = s.slice(d + 1); } }
  return toID(base) + (forme ? '-' + toID(forme) : '');
}

const SELF_KO_MOVES = new Set([
  'explosion', 'selfdestruct', 'mistyexplosion', 'memento', 'finalgambit', 'healingwish', 'lunardance',
  'mindblown', 'steelbeam', 'chloroblast',
]);
const PASSIVE_FROM = /\[from\]\s*(?:(?:item|move|ability):\s*)?(Stealth Rock|Spikes|G-Max|psn|tox|brn|Sandstorm|Hail|Leech Seed|Curse|Nightmare|Salt Cure|Bind|Wrap|Fire Spin|Whirlpool|Sand Tomb|Infestation|Magma Storm|Bad Dreams|Rocky Helmet|Rough Skin|Iron Barbs|Perish|Sticky Barb|Black Sludge|Toxic Orb|Flame Orb|Spiky Shield|Aftermath|Liquid Ooze|Solar Power|Dry Skin)/i;
const SELF_FROM = /\[from\]\s*(?:item:\s*)?(Recoil|Life Orb|Mind Blown|Steel Beam|Chloroblast|Struggle)/i;

const PIVOT_MOVES = new Set(['uturn', 'voltswitch', 'flipturn', 'teleport', 'partingshot', 'chillyreception', 'shedtail', 'batonpass']);
const PROTECT_MOVES = new Set(['protect', 'detect', 'kingsshield', 'spikyshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct', 'maxguard']);
const HAZARDS = { stealthrock: 'Stealth Rock', spikes: 'Spikes', toxicspikes: 'Toxic Spikes', stickyweb: 'Sticky Web', gmaxsteelsurge: 'G-Max Steelsurge' };
const HAZARD_DMG = new Set(['stealthrock', 'spikes', 'gmaxsteelsurge', 'steelsurge']);
const RECOIL_FROM = new Set(['recoil', 'mindblown', 'steelbeam', 'chloroblast', 'struggle']);
const STATUS_DMG = new Set(['psn', 'tox', 'brn']);
const WEATHER_DMG = new Set(['sandstorm', 'hail']);
const SELF_FROM_ID = new Set(['confusion']);
// Dano por turno que vem de um efeito posto por alguém (volátil no alvo): o autor fica guardado na vítima até ela sair.
const SEED_LIKE = new Set(['leechseed', 'saltcure', 'curse', 'nightmare']);
const BIND_MOVES = new Set(['bind', 'wrap', 'firespin', 'whirlpool', 'sandtomb', 'infestation', 'magmastorm', 'clamp', 'snaptrap', 'thundercage']);

function fail(error) { return { ok: false, error }; }

function sideOf(ident) {
  const m = /^(p[1-4])([a-z]?)(?::\s*(.*))?$/.exec(String(ident || '').trim());
  return m ? { side: m[1], pos: m[2] || '', nick: (m[3] || '').trim() } : null;
}
// "[from] item: Life Orb", "[of] p1a: X", "[silent]" -> { from, of, flags }
function tagsOf(parts) {
  const t = { from: '', of: '', flags: {} };
  for (const x of parts) {
    const m = /^\[(\w+)\]\s*(.*)$/.exec(String(x || '').trim());
    if (!m) continue;
    if (m[1] === 'from') t.from = m[2].trim();
    else if (m[1] === 'of') t.of = m[2].trim();
    else t.flags[m[1]] = m[2].trim() || true;
  }
  return t;
}
// "87/100", "245/341 brn", "0 fnt" -> % (ou null)
function hpOf(s) {
  const str = String(s || '').trim();
  if (/^0(\s|$)/.test(str) || /\bfnt\b/.test(str)) return 0;
  const m = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)/.exec(str);
  if (!m || !Number(m[2])) return null;
  return Math.max(0, Math.min(100, (Number(m[1]) / Number(m[2])) * 100));
}
const r1 = (x) => Math.round((Number(x) || 0) * 10) / 10;
const add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const stripMove = (s) => String(s || '').replace(/^(move|ability|item):\s*/i, '').trim();

export function parseReplay(data) {
  try {
    return parseInner(data);
  } catch (e) {
    return fail('Não consegui ler o replay: ' + (e && e.message ? e.message : String(e)));
  }
}

function newMon(side, nick, species) {
  return {
    side, nick, species, switchIns: 0, fainted: false, kills: 0, hp: 100, lead: false,
    turnsActive: 0, stintTurns: 0, longestStint: 0, moves: {}, damageDealt: 0, indirectDamage: 0,
    taken: { direct: 0, hazards: 0, status: 0, weather: 0, recoil: 0, item: 0, self: 0, other: 0 },
    healing: 0, healingFrom: {}, crits: 0, critsTaken: 0, misses: 0, statusInflicted: [], statusReceived: [],
    status: null, statusBy: null, boosts: 0, boostStats: {}, protects: 0, pivots: 0,
    hazardsSet: {}, hazardsRemoved: {}, fieldSet: {}, megaEvolved: false, megaTurn: null, tera: null,
    item: null, itemGone: false, ability: null, lastMoveId: null, lastMoveTurn: -1, pivotUsed: false,
    passiveBy: {},
  };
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
  const mons = { p1: [], p2: [] };
  const byNick = { p1: {}, p2: {} };
  const active = {};                         // 'p1a' -> mon
  const stint = {};                          // 'p1a' -> eventos de kill desde a entrada (para Illusion)
  const lastMove = {};                       // 'p1a' -> { move, target, turn }
  const lastMoverOfSide = { p1: null, p2: null };
  const lastDamageFrom = {};                 // 'p1a' -> texto do [from] do último -damage
  const koSrc = {};                          // 'p1a' -> { from, credit, via } do -damage que zerou o HP (para a regra de kill)
  const events = [];
  const timeline = [];
  const hazards = { p1: {}, p2: {} };        // lado -> { 'Stealth Rock': { layers, setter } }
  const hazardTurns = { p1: {}, p2: {} };
  const sideCount = { p1: { switches: 0, replacements: 0, dragged: 0 }, p2: { switches: 0, replacements: 0, dragged: 0 } };
  const momentum = [];
  const hits = [];                           // golpes diretos { mon, victim, move, dmg, crit, turn, ko }
  let weatherSetter = null;
  let cur = null;                            // golpe em andamento { slot, mon, side, move, moveId, target }
  const critPending = {};                    // slot da vítima -> true (o próximo dano foi crítico)
  let winner = null, tie = false, forfeit = false, turns = 0, ended = false, upkeep = false;
  let gametype = 'singles';

  const monFor = (side, nick, species) => {
    if (!byNick[side]) return null;
    let m = byNick[side][nick];
    if (!m) {
      m = newMon(side, nick, species);
      byNick[side][nick] = m;
      mons[side].push(m);
    } else if (species) {
      m.species = species;
    }
    return m;
  };
  // Pokémon de um ident ("p1a: Nick"), se já conhecido.
  const monOf = (ident) => {
    const id = sideOf(ident);
    if (!id || !byNick[id.side]) return null;
    const a = active[id.side + id.pos];
    if (a && (!id.nick || a.nick === id.nick)) return a;
    return byNick[id.side][id.nick] || null;
  };
  const opp = (s) => (s === 'p1' ? 'p2' : 'p1');
  const teamSize = (s) => preview[s].length || Math.max(6, mons[s].length);
  const remaining = (s) => teamSize(s) - mons[s].filter((m) => m.fainted).length;
  const setItem = (m, item) => { if (m && item && !m.item) m.item = item; };
  const setAbility = (m, ab) => { if (m && ab && !m.ability) m.ability = ab; };
  const tl = (o) => timeline.push({ turn: turns, ...o });

  // Habilidade/item citados em [from]. Dono: o [of] em -damage/-status/-item/-weather/-fieldstart/-sidestart;
  // o próprio ident em -heal/-boost/-immune/-activate e quando não há [of].
  const noteFrom = (type, identMon, t) => {
    if (!t.from) return;
    const ofMon = t.of ? monOf(t.of) : null;
    const owner = (['-heal', '-boost', '-unboost', '-immune', '-activate', '-setboost'].includes(type) ? identMon : (ofMon || identMon));
    if (/^item:/i.test(t.from)) setItem(owner, stripMove(t.from));
    else if (/^ability:/i.test(t.from)) setAbility(owner, stripMove(t.from));
  };

  const takeDamage = (victim, amount, kind, credit) => {
    if (!victim || !(amount > 0)) return;
    victim.taken[kind] = (victim.taken[kind] || 0) + amount;
    if (credit && credit !== victim && credit.side !== victim.side) {
      if (kind === 'direct') credit.damageDealt += amount; else credit.indirectDamage += amount;
    }
  };

  const snapshot = () => {
    const last = momentum[momentum.length - 1];
    const pt = { turn: turns, p1: remaining('p1'), p2: remaining('p2') };
    if (last && last.turn === pt.turn) momentum[momentum.length - 1] = pt; else momentum.push(pt);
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
        const t = tagsOf(p.slice(5));
        const prev = active[slot];
        const m = monFor(id.side, id.nick, speciesOf(p[3]));
        const isLead = !prev && m.switchIns === 0 && !mons[id.side].some((x) => x !== m && x.switchIns > 0);
        if (isLead) m.lead = true;
        if (type === 'drag') sideCount[id.side].dragged++;
        else if (prev && prev !== m) {
          const fromId = toID(stripMove(t.from));
          const pivot = !prev.fainted && (PIVOT_MOVES.has(fromId) ||
            (!t.from && !upkeep && prev.lastMoveTurn === turns && PIVOT_MOVES.has(prev.lastMoveId) && !prev.pivotUsed));
          if (prev.fainted) sideCount[id.side].replacements++;
          else if (pivot) { prev.pivots++; prev.pivotUsed = true; }
          else sideCount[id.side].switches++;
        }
        m.switchIns++;
        m.stintTurns = 0;
        const hp = hpOf(p[4]);
        if (hp != null) m.hp = hp;
        active[slot] = m;
        stint[slot] = [];
        delete lastMove[slot];
        delete lastDamageFrom[slot];
        delete koSrc[slot];
        delete critPending[slot];
        if (prev && prev !== m) prev.passiveBy = {};
        m.passiveBy = {};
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
          real.hp = fake.hp;
          if (fake.lead && fake.switchIns === 0) { fake.lead = false; real.lead = true; }
        }
        real.switchIns++;
        active[slot] = real;
        break;
      }
      case 'detailschange': {
        const id = sideOf(p[2]);
        if (!id || !byNick[id.side]) break;
        const m = active[id.side + id.pos] || byNick[id.side][id.nick];
        if (m) {
          const sp = speciesOf(p[3]);
          if (/-(Mega(-[XYZ])?|Primal)$/i.test(sp) && !m.megaEvolved) {
            m.megaEvolved = true; m.megaTurn = turns;
            tl({ type: 'mega', side: id.side, mon: m });
          }
          m.species = sp;
        }
        break;
      }
      case '-mega': case '-primal': {
        const m = monOf(p[2]);
        if (m) {
          if (type === '-mega') setItem(m, p[4]);
          if (!m.megaEvolved) { m.megaEvolved = true; m.megaTurn = turns; tl({ type: 'mega', side: m.side, mon: m }); }
        }
        break;
      }
      case '-terastallize': {
        const m = monOf(p[2]);
        if (m && !m.tera) { m.tera = p[3] || true; tl({ type: 'tera', side: m.side, mon: m, detail: p[3] || '' }); }
        break;
      }
      case 'move': {
        const id = sideOf(p[2]);
        if (!id || !byNick[id.side]) break;
        const slot = id.side + id.pos;
        const m = monOf(p[2]);
        const tgt = sideOf(p[4]);
        const moveName = p[3] || '';
        const moveId = toID(moveName);
        const t = tagsOf(p.slice(5));
        lastMove[slot] = { move: moveId, target: tgt ? tgt.side + tgt.pos : null, turn: turns };
        lastMoverOfSide[id.side] = slot;
        cur = { slot, mon: m, side: id.side, move: moveName, moveId, target: tgt ? monOf(p[4]) : null };
        if (m && !t.flags.still) {
          add(m.moves, moveName);
          m.lastMoveId = moveId; m.lastMoveTurn = turns; m.pivotUsed = false;
          if (PROTECT_MOVES.has(moveId)) m.protects++;
        }
        break;
      }
      case '-damage': case '-sethp': {
        const id = sideOf(p[2]);
        if (!id) break;
        const victim = monOf(p[2]);
        const t = tagsOf(p.slice(4));
        lastDamageFrom[id.side + id.pos] = p.slice(4).join('|');
        noteFrom(type, victim, t);
        if (!victim) break;
        const hp = hpOf(p[3]);
        if (hp == null) break;
        const delta = victim.hp - hp;
        victim.hp = hp;
        const slot = id.side + id.pos;
        if (type === '-sethp' && delta < 0) { victim.healing += -delta; add(victim.healingFrom, stripMove(t.from) || 'Pain Split', -delta); break; }
        if (delta <= 0) break;
        const fromId = toID(stripMove(t.from));
        const ofMon = t.of ? monOf(t.of) : null;
        const foe = (x) => (x && x !== victim && x.side !== victim.side ? x : null);
        let credit = null; // quem causou um dano passivo (para a kill, se este dano zerar o HP)
        if (!t.from || (type === '-sethp')) {
          if (cur && cur.mon && cur.side !== victim.side) {
            takeDamage(victim, delta, 'direct', cur.mon);
            const crit = !!critPending[slot];
            hits.push({ mon: cur.mon, victim, move: cur.move, dmg: delta, crit, turn: turns, ko: hp === 0 });
          } else if (cur && cur.mon === victim) takeDamage(victim, delta, 'self', null);
          else takeDamage(victim, delta, 'other', null);
          delete critPending[slot];
        } else if (HAZARD_DMG.has(fromId)) {
          const h = hazards[victim.side][fromId === 'steelsurge' ? 'G-Max Steelsurge' : HAZARDS[fromId]];
          credit = foe(h && h.setter);
          takeDamage(victim, delta, 'hazards', h ? h.setter : null);
        } else if (STATUS_DMG.has(fromId)) { credit = foe(victim.statusBy); takeDamage(victim, delta, 'status', victim.statusBy); }
        else if (WEATHER_DMG.has(fromId)) { credit = foe(weatherSetter); takeDamage(victim, delta, 'weather', weatherSetter); }
        else if (RECOIL_FROM.has(fromId)) takeDamage(victim, delta, 'recoil', null);
        else if (/^item:/i.test(t.from)) { credit = foe(ofMon); takeDamage(victim, delta, 'item', credit); }
        else if (SELF_FROM_ID.has(fromId)) takeDamage(victim, delta, 'self', null);
        else {
          // Leech Seed/Salt Cure/Curse/Nightmare/armadilhas: o autor guardado quando o efeito começou; senão o [of] do log.
          const key = BIND_MOVES.has(fromId) || t.flags.partiallytrapped ? 'bind' : fromId;
          credit = foe(victim.passiveBy[key]) || foe(ofMon);
          takeDamage(victim, delta, 'other', credit);
        }
        if (hp === 0) koSrc[slot] = { from: p.slice(4).join('|'), credit, via: t.from ? stripMove(t.from) : null };
        else delete koSrc[slot];
        break;
      }
      case '-heal': {
        const m = monOf(p[2]);
        const t = tagsOf(p.slice(4));
        noteFrom(type, m, t);
        if (!m) break;
        const hp = hpOf(p[3]);
        if (hp == null) break;
        const gain = hp - m.hp;
        m.hp = hp;
        if (gain > 0) {
          m.healing += gain;
          const src = t.from ? (toID(t.from) === 'drain' ? 'Drenagem' : stripMove(t.from)) : (cur && cur.mon === m ? cur.move : 'Outro');
          add(m.healingFrom, src, gain);
        }
        break;
      }
      case '-crit': {
        const m = monOf(p[2]);
        if (!m) break;
        m.critsTaken++;
        const id = sideOf(p[2]);
        critPending[id.side + id.pos] = true;
        if (cur && cur.mon && cur.side !== m.side) { cur.mon.crits++; tl({ type: 'crit', side: cur.side, mon: cur.mon, target: m, detail: cur.move }); }
        break;
      }
      case '-miss': {
        const m = monOf(p[2]);
        if (m) m.misses++;
        break;
      }
      case '-status': {
        const m = monOf(p[2]);
        const t = tagsOf(p.slice(4));
        noteFrom(type, m, t);
        if (!m) break;
        const st = p[3];
        let by = null, how = '';
        const ofMon = t.of ? monOf(t.of) : null;
        if (/^ability:/i.test(t.from)) { if (ofMon && ofMon.side !== m.side) { by = ofMon; how = stripMove(t.from); } }
        else if (/^item:/i.test(t.from)) { how = stripMove(t.from); }
        else if (/^move:/i.test(t.from)) { how = stripMove(t.from); if (cur && cur.mon && cur.side !== m.side) by = cur.mon; }
        else if (!t.from) {
          if (cur && cur.mon && cur.side !== m.side) { by = cur.mon; how = cur.move; }
          else if ((st === 'psn' || st === 'tox') && hazards[m.side]['Toxic Spikes']) { by = hazards[m.side]['Toxic Spikes'].setter; how = 'Toxic Spikes'; }
        }
        m.status = st; m.statusBy = by;
        m.statusReceived.push({ status: st, byMon: by, move: how, turn: turns });
        if (by) by.statusInflicted.push({ status: st, targetMon: m, move: how, turn: turns });
        tl({ type: 'status', side: m.side, mon: m, by, detail: st, move: how });
        break;
      }
      case '-curestatus': {
        const m = monOf(p[2]);
        if (m) { m.status = null; m.statusBy = null; }
        break;
      }
      case '-boost': case '-setboost': {
        const m = monOf(p[2]);
        const t = tagsOf(p.slice(5));
        noteFrom(type, m, t);
        const n = parseInt(p[4], 10);
        const fromOwnMove = !t.from || (/^move:/i.test(t.from) && cur && cur.mon === m);
        if (m && cur && cur.mon === m && fromOwnMove && Number.isFinite(n) && n > 0) { m.boosts += n; add(m.boostStats, p[3], n); }
        break;
      }
      case '-sidestart': {
        const side = String(p[2] || '').slice(0, 2);
        if (!hazards[side]) break;
        const name = stripMove(p[3]);
        const hid = toID(name);
        const t = tagsOf(p.slice(4));
        noteFrom(type, null, t);
        const setter = (t.of && monOf(t.of)) || (cur && cur.mon) || null;
        if (HAZARDS[hid]) {
          const hn = HAZARDS[hid];
          const h = hazards[side][hn] || (hazards[side][hn] = { layers: 0, setter: null, since: turns });
          h.layers++;
          if (setter && setter.side !== side) { h.setter = setter; add(setter.hazardsSet, hn); }
          tl({ type: 'hazard', side: setter ? setter.side : opp(side), mon: setter, detail: hn, onSide: side });
        } else if (setter && setter.side === side) add(setter.fieldSet, name);
        break;
      }
      case '-sideend': {
        const side = String(p[2] || '').slice(0, 2);
        if (!hazards[side]) break;
        const hn = HAZARDS[toID(stripMove(p[3]))];
        if (!hn) break;
        const t = tagsOf(p.slice(4));
        const remover = (t.of && monOf(t.of)) || (cur && cur.mon) || null;
        const how = t.from ? stripMove(t.from) : (cur ? cur.move : '');
        delete hazards[side][hn];
        if (remover && remover.side === side) {
          add(remover.hazardsRemoved, hn);
          tl({ type: 'hazardEnd', side, mon: remover, detail: hn, move: how });
        }
        break;
      }
      case '-swapsideconditions': {
        const mover = cur && cur.mon;
        if (mover) for (const hn of Object.keys(hazards[mover.side])) { add(mover.hazardsRemoved, hn); tl({ type: 'hazardEnd', side: mover.side, mon: mover, detail: hn, move: 'Court Change' }); }
        const a = hazards.p1; hazards.p1 = hazards.p2; hazards.p2 = a;
        break;
      }
      case '-weather': {
        const t = tagsOf(p.slice(3));
        noteFrom(type, null, t);
        if (t.flags.upkeep) break;
        if (!p[2] || p[2] === 'none') { weatherSetter = null; break; }
        const setter = (t.of && monOf(t.of)) || (cur && cur.mon) || null;
        weatherSetter = setter;
        if (setter) add(setter.fieldSet, p[2]);
        break;
      }
      case '-fieldstart': {
        const t = tagsOf(p.slice(3));
        noteFrom(type, null, t);
        const setter = (t.of && monOf(t.of)) || (cur && cur.mon) || null;
        if (setter) add(setter.fieldSet, stripMove(p[2]));
        break;
      }
      case '-item': {
        const m = monOf(p[2]);
        const t = tagsOf(p.slice(4));
        noteFrom(type, m, t);
        if (m && !/^move:\s*(Trick|Switcheroo|Bestow|Thief|Covet)/i.test(t.from)) setItem(m, p[3]);
        break;
      }
      case '-enditem': {
        const m = monOf(p[2]);
        if (m) { setItem(m, p[3]); if (m.item === p[3]) m.itemGone = true; }
        break;
      }
      case '-ability': {
        const m = monOf(p[2]);
        const t = tagsOf(p.slice(4));
        if (/^ability:\s*Trace/i.test(t.from)) { setAbility(m, 'Trace'); setAbility(t.of ? monOf(t.of) : null, p[3]); }
        else if (!t.from) setAbility(m, p[3]);
        break;
      }
      case '-activate': case '-immune': case '-unboost': case '-start': case '-end': case '-fail': case '-block': case '-clearallboost': {
        const m = monOf(p[2]);
        const t = tagsOf(p.slice(3));
        noteFrom(type, m, t);
        // Autor de Leech Seed/Salt Cure/Curse/Nightmare (-start) e das armadilhas (-activate|move: Bind|[of] autor).
        if (m && (type === '-start' || type === '-activate')) {
          const eid = toID(stripMove(p[3]));
          const key = SEED_LIKE.has(eid) ? eid : (BIND_MOVES.has(eid) && type === '-activate') ? 'bind' : null;
          const by = key && ((t.of && monOf(t.of)) || (cur && cur.mon) || null);
          if (by && by.side !== m.side) m.passiveBy[key] = by;
        }
        if (type === '-activate' && m) {
          if (/^ability:/i.test(p[3])) setAbility(m, stripMove(p[3]));
          else if (/^item:/i.test(p[3])) setItem(m, stripMove(p[3]));
        }
        break;
      }
      case 'faint': {
        const id = sideOf(p[2]);
        if (!id || !byNick[id.side]) break;
        const slot = id.side + id.pos;
        const victim = active[slot] || byNick[id.side][id.nick] || monFor(id.side, id.nick, '');
        const other = opp(id.side);
        const cause = causeOf(slot, lastMove, lastDamageFrom, koSrc, turns);
        const src = koSrc[slot];
        // Dano passivo com autor conhecido do outro lado: a kill é dele (mesmo fora de campo ou já caído).
        let killerSlot = null, killer = null;
        if (cause === 'passive' && src && src.credit && src.credit.side === other) {
          killer = src.credit;
          killerSlot = Object.keys(active).find((k) => active[k] === killer) || null;
        } else {
          killerSlot = pickKiller(other, slot, active, lastMove, lastMoverOfSide);
          killer = killerSlot ? active[killerSlot] : null;
        }
        if (victim.hp > 0) { victim.taken[cause === 'self' ? 'self' : 'other'] += victim.hp; victim.hp = 0; }
        victim.fainted = true;
        const ev = { turn: turns, side: id.side, victimMon: victim, killerMon: killer, cause, via: cause !== 'direct' && src ? src.via : null };
        if (killer) { killer.kills++; if (killerSlot) (stint[killerSlot] = stint[killerSlot] || []).push(ev); }
        events.push(ev);
        timeline.push({ turn: turns, type: 'ko', side: id.side, mon: victim, ev });
        break;
      }
      case 'turn': {
        const n = parseInt(p[2], 10);
        if (Number.isFinite(n)) turns = n;
        cur = null; upkeep = false;
        for (const k of Object.keys(active)) {
          const m = active[k];
          if (m && !m.fainted) { m.turnsActive++; m.stintTurns++; if (m.stintTurns > m.longestStint) m.longestStint = m.stintTurns; }
        }
        for (const s of ['p1', 'p2']) for (const hn of Object.keys(hazards[s])) add(hazardTurns[s], hn);
        snapshot();
        break;
      }
      case 'upkeep': cur = null; upkeep = true; break;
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
  if (momentum.length) { const fin = { turn: turns, p1: remaining('p1'), p2: remaining('p2'), end: true }; momentum.push(fin); }
  if (!momentum.length || momentum[0].turn !== 0) momentum.unshift({ turn: 0, p1: teamSize('p1'), p2: teamSize('p2') });

  // Derivados por Pokémon.
  for (const s of ['p1', 'p2']) for (const m of mons[s]) { m.victims = []; m.killedBy = null; m.koTurn = null; m.passiveKills = 0; }
  for (const e of events) {
    if (e.killerMon) { e.killerMon.victims.push(e.victimMon); if (e.cause === 'passive') e.killerMon.passiveKills++; }
    e.victimMon.killedBy = e.killerMon; e.victimMon.koTurn = e.turn;
  }
  const sp = (m) => (m ? m.species : null);
  const scoreOf = (m) => r1(3 * m.kills + (m.damageDealt + m.indirectDamage) / 50 + (m.fainted ? 0 : 1));
  const rank = (a, b) => scoreOf(b) - scoreOf(a) || b.kills - a.kills || (b.damageDealt + b.indirectDamage) - (a.damageDealt + a.indirectDamage);

  const sides = {};
  for (const s of ['p1', 'p2']) {
    const seen = mons[s].filter((m) => m.switchIns > 0);
    const kills = {};
    for (const m of seen) if (m.kills > 0) kills[m.species] = (kills[m.species] || 0) + m.kills;
    const best = seen.slice().sort(rank)[0] || null;
    const sum = (f) => r1(seen.reduce((a, m) => a + f(m), 0));
    const merge = (f) => { const o = {}; for (const m of seen) for (const [k, v] of Object.entries(f(m))) add(o, k, v); return o; };
    const statusInflicted = {}, statusReceived = {};
    for (const m of seen) { for (const x of m.statusInflicted) add(statusInflicted, x.status); for (const x of m.statusReceived) add(statusReceived, x.status); }
    const totals = {
      teamSize: teamSize(s), remaining: remaining(s),
      kos: seen.reduce((a, m) => a + m.kills, 0), deaths: mons[s].filter((m) => m.fainted).length,
      switches: sideCount[s].switches, pivots: seen.reduce((a, m) => a + m.pivots, 0),
      replacements: sideCount[s].replacements, dragged: sideCount[s].dragged,
      hazardsSet: merge((m) => m.hazardsSet), hazardsRemoved: merge((m) => m.hazardsRemoved), hazardTurns: { ...hazardTurns[s] },
      hazardDamageTaken: sum((m) => m.taken.hazards), damageDealt: sum((m) => m.damageDealt), indirectDamage: sum((m) => m.indirectDamage),
      damageTaken: sum((m) => Object.values(m.taken).reduce((a, b) => a + b, 0)), healing: sum((m) => m.healing),
      crits: sum((m) => m.crits), critsTaken: sum((m) => m.critsTaken), misses: sum((m) => m.misses), protects: sum((m) => m.protects),
      boosts: sum((m) => m.boosts), statusInflicted, statusReceived,
      mvp: best ? { species: best.species, score: scoreOf(best) } : null,
    };
    sides[s] = {
      player: names[s],
      brought: seen.map((m) => m.species),
      fainted: mons[s].filter((m) => m.fainted).map((m) => m.species),
      kills,
      preview: preview[s].length ? preview[s].slice() : undefined,
      mons: seen.map((m) => ({
        nick: m.nick, species: m.species, base: baseOf(m.species), spriteId: spriteId(m.species),
        kills: m.kills, passiveKills: m.passiveKills, fainted: m.fainted, deaths: m.fainted ? 1 : 0, koTurn: m.koTurn, killedBy: sp(m.killedBy),
        victims: m.victims.map(sp), lead: m.lead, switchesIn: m.switchIns, turnsActive: m.turnsActive, longestStint: m.longestStint,
        movesUsed: { ...m.moves }, uniqueMoves: Object.keys(m.moves),
        damageDealt: r1(m.damageDealt), indirectDamage: r1(m.indirectDamage),
        damageTaken: Object.fromEntries([['total', r1(Object.values(m.taken).reduce((a, b) => a + b, 0))], ...Object.entries(m.taken).map(([k, v]) => [k, r1(v)])]),
        healing: r1(m.healing), healingFrom: Object.fromEntries(Object.entries(m.healingFrom).map(([k, v]) => [k, r1(v)])),
        crits: m.crits, critsTaken: m.critsTaken, misses: m.misses, protects: m.protects, boosts: m.boosts, boostStats: { ...m.boostStats },
        statusInflicted: m.statusInflicted.map((x) => ({ status: x.status, target: sp(x.targetMon), move: x.move, turn: x.turn })),
        statusReceived: m.statusReceived.map((x) => ({ status: x.status, by: sp(x.byMon), move: x.move, turn: x.turn })),
        pivots: m.pivots, hazardsSet: { ...m.hazardsSet }, hazardsRemoved: { ...m.hazardsRemoved }, fieldSet: { ...m.fieldSet },
        megaEvolved: m.megaEvolved, megaTurn: m.megaTurn, tera: m.tera, item: m.item, itemGone: m.itemGone, ability: m.ability,
        hpLeft: r1(m.fainted ? 0 : m.hp), score: scoreOf(m), mvp: best === m,
      })),
      remaining: seen.filter((m) => !m.fainted).length,
      totals,
      mvp: totals.mvp,
    };
    if (!sides[s].preview) delete sides[s].preview;
  }

  // Destaques da partida.
  const all = [...mons.p1, ...mons.p2].filter((m) => m.switchIns > 0);
  const mvpMon = all.slice().sort(rank)[0] || null;
  const fb = events.find((e) => e.killerMon) || events[0] || null;
  const firstBlood = fb ? { turn: fb.turn, killer: sp(fb.killerMon), killerSide: fb.killerMon ? fb.killerMon.side : null, victim: sp(fb.victimMon), victimSide: fb.side } : null;
  const big = hits.slice().sort((a, b) => b.dmg - a.dmg)[0] || null;
  const biggestHit = big ? { turn: big.turn, side: big.mon.side, attacker: big.mon.species, victim: big.victim.species, victimSide: big.victim.side, move: big.move, damage: r1(big.dmg), crit: big.crit, ko: big.ko } : null;
  const stay = all.slice().sort((a, b) => b.longestStint - a.longestStint)[0];
  const longestStay = stay && stay.longestStint > 0 ? { side: stay.side, species: stay.species, turns: stay.longestStint } : null;
  const score = { p1: mons.p2.filter((m) => m.fainted).length, p2: mons.p1.filter((m) => m.fainted).length };

  const H = [];
  const firstHz = timeline.find((e) => e.type === 'hazard' && e.mon);
  if (firstHz) H.push(firstHz.mon.lead && firstHz.turn <= 1 ? `${firstHz.mon.species} abriu com ${firstHz.detail} no T${firstHz.turn}` : `${firstHz.mon.species} colocou ${firstHz.detail} no T${firstHz.turn}`);
  if (firstBlood && firstBlood.killer) H.push(`Primeiro sangue: ${firstBlood.killer} derrubou ${firstBlood.victim} no T${firstBlood.turn}`);
  for (const m of all.filter((x) => x.kills >= 2).sort((a, b) => b.kills - a.kills).slice(0, 2)) H.push(`${m.species} fez ${m.kills} KOs`);
  const hz = all.filter((m) => m.taken.hazards >= 25).sort((a, b) => b.taken.hazards - a.taken.hazards)[0];
  if (hz) H.push(`${hz.species} tomou ${Math.round(hz.taken.hazards)}% só de hazards`);
  if (winnerSide && momentum.length) {
    const ls = opp(winnerSide);
    let worst = null;
    for (const pt of momentum) if (pt[ls] - pt[winnerSide] >= 2 && (!worst || pt[ls] - pt[winnerSide] > worst[ls] - worst[winnerSide])) worst = pt;
    if (worst) H.push(`Virada: ${names[winnerSide]} estava ${worst[winnerSide]}×${worst[ls]} no T${worst.turn} e venceu`);
  }
  const decisive = hits.find((h) => h.crit && h.ko);
  if (decisive) H.push(`Crítico decisivo: ${decisive.mon.species} derrubou ${decisive.victim.species} com ${decisive.move} no T${decisive.turn}`);
  if (biggestHit && biggestHit.damage >= 50) H.push(`Maior golpe: ${biggestHit.attacker} tirou ${Math.round(biggestHit.damage)}% de ${biggestHit.victim} com ${biggestHit.move}${biggestHit.crit ? ' (crítico)' : ''}`);
  const piv = all.filter((m) => m.pivots >= 3).sort((a, b) => b.pivots - a.pivots)[0];
  if (piv) H.push(`${piv.species} pivoteou ${piv.pivots} vezes`);
  for (const m of all.filter((x) => x.megaEvolved).sort((a, b) => a.megaTurn - b.megaTurn)) H.push(`${m.species.replace(/-Mega(-[XYZ])?$/, '')} megaevoluiu no T${m.megaTurn}`);
  const st = all.filter((m) => m.statusInflicted.length >= 2).sort((a, b) => b.statusInflicted.length - a.statusInflicted.length)[0];
  if (st) H.push(`${st.species} espalhou ${st.statusInflicted.length} status`);
  const setup = all.filter((m) => m.boosts >= 4).sort((a, b) => b.boosts - a.boosts)[0];
  if (setup) H.push(`${setup.species} acumulou +${setup.boosts} em boosts`);
  const healer = all.filter((m) => m.healing >= 100).sort((a, b) => b.healing - a.healing)[0];
  if (healer) H.push(`${healer.species} curou ${Math.round(healer.healing)}% de HP no total`);
  if (longestStay && longestStay.turns >= 6) H.push(`${longestStay.species} ficou ${longestStay.turns} turnos seguidos em campo`);
  if (winnerSide && !forfeit && mons[winnerSide].every((m) => !m.fainted)) H.push(`Vitória perfeita de ${names[winnerSide]}: ${score[winnerSide]}×0`);
  if (forfeit && winnerSide) {
    const ls = opp(winnerSide);
    H.push(`Forfeit no T${turns}: ${names[ls]} desistiu com ${remaining(ls)} Pokémon contra ${remaining(winnerSide)}`);
  }
  if (mvpMon) H.push(`MVP: ${mvpMon.species} (${mvpMon.kills} KO${mvpMon.kills === 1 ? '' : 's'}, ${Math.round(mvpMon.damageDealt)}% de dano direto)`);

  return {
    ok: true,
    id: data.id ? String(data.id) : null,
    format: data.format ? String(data.format) : null,
    formatid: data.formatid ? String(data.formatid) : (data.id ? String(data.id).replace(/-\d+(?:-[a-z0-9]+pw)?$/i, '') : null),
    uploadtime: Number.isFinite(data.uploadtime) ? data.uploadtime : null,
    gametype,
    players: [names.p1, names.p2],
    winner, winnerSide, tie, forfeit, ended, turns,
    score,
    sides,
    events: events.map((e) => ({
      turn: e.turn, side: e.side, victim: e.victimMon.species,
      killer: e.killerMon ? e.killerMon.species : null, cause: e.cause, ...(e.via ? { via: e.via } : {}),
    })),
    momentum,
    firstBlood, biggestHit, longestStay,
    mvp: mvpMon ? { side: mvpMon.side, species: mvpMon.species, score: scoreOf(mvpMon) } : null,
    timeline: timeline.map((e) => {
      const o = { turn: e.turn, type: e.type, side: e.side, species: sp(e.mon) };
      if (e.type === 'ko') { o.by = sp(e.ev.killerMon); o.bySide = e.ev.killerMon ? e.ev.killerMon.side : null; o.cause = e.ev.cause; if (e.ev.via) o.via = e.ev.via; }
      if (e.target) { o.target = sp(e.target); o.targetSide = e.target.side; }
      if (e.by) { o.by = sp(e.by); o.bySide = e.by.side; }
      if (e.detail) o.detail = e.detail;
      if (e.move) o.move = e.move;
      if (e.onSide) o.onSide = e.onSide;
      return o;
    }),
    highlights: H,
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

function causeOf(slot, lastMove, lastDamageFrom, koSrc, turn) {
  const lm = lastMove[slot];
  if (lm && lm.turn === turn && SELF_KO_MOVES.has(lm.move)) return 'self';
  // O -damage que zerou o HP manda; sem ele (Destiny Bond, Perish Song, Memento...) vale o último dano registrado.
  const from = koSrc[slot] ? koSrc[slot].from : (lastDamageFrom[slot] || '');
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
