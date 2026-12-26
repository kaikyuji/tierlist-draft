// Testes do leitor de replays do Showdown. Rodar com: node --test server/
// Tudo offline: os logs são montados à mão (e um log real recortado de gen9championsnationaldex-2733854935).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseReplay, fetchReplay, normalizeReplayUrl, speciesOf, baseOf, spriteId } from './replay.js';

const rep = (lines, extra = {}) => ({ id: 'gen9championsnationaldex-1', formatid: 'gen9championsnationaldex', log: lines.join('\n'), ...extra });
const HEAD = ['|gametype|singles', '|player|p1|Ana|1|', '|player|p2|Bruno|2|'];

test('vitória normal: kills, brought, fainted, turns, winner', () => {
  const r = parseReplay(rep([...HEAD,
    '|poke|p1|Garchomp, M|', '|poke|p1|Rotom-Wash|', '|poke|p2|Tyranitar, F|', '|poke|p2|Urshifu-*|',
    '|switch|p1a: Garchomp|Garchomp, M|100/100', '|switch|p2a: Tyranitar|Tyranitar, F|100/100',
    '|turn|1',
    '|move|p1a: Garchomp|Earthquake|p2a: Tyranitar', '|-damage|p2a: Tyranitar|0 fnt', '|faint|p2a: Tyranitar',
    '|switch|p2a: Urshifu|Urshifu-Rapid-Strike, M|100/100',
    '|turn|2',
    '|move|p2a: Urshifu|Surging Strikes|p1a: Garchomp', '|-damage|p1a: Garchomp|0 fnt', '|faint|p1a: Garchomp',
    '|switch|p1a: Rotom|Rotom-Wash|100/100',
    '|turn|3',
    '|move|p1a: Rotom|Volt Switch|p2a: Urshifu', '|-damage|p2a: Urshifu|0 fnt', '|faint|p2a: Urshifu',
    '|win|Ana',
  ]));
  assert.equal(r.ok, true);
  assert.deepEqual(r.players, ['Ana', 'Bruno']);
  assert.equal(r.winner, 'Ana');
  assert.equal(r.winnerSide, 'p1');
  assert.equal(r.turns, 3);
  assert.equal(r.tie, false);
  assert.equal(r.forfeit, false);
  assert.equal(r.formatid, 'gen9championsnationaldex');
  assert.deepEqual(r.sides.p1.brought, ['Garchomp', 'Rotom-Wash']);
  assert.deepEqual(r.sides.p1.fainted, ['Garchomp']);
  assert.deepEqual(r.sides.p1.kills, { Garchomp: 1, 'Rotom-Wash': 1 });
  assert.deepEqual(r.sides.p2.brought, ['Tyranitar', 'Urshifu-Rapid-Strike']);
  assert.deepEqual(r.sides.p2.fainted, ['Tyranitar', 'Urshifu-Rapid-Strike']);
  assert.deepEqual(r.sides.p2.kills, { 'Urshifu-Rapid-Strike': 1 });
  assert.deepEqual(r.sides.p1.preview, ['Garchomp', 'Rotom-Wash']);
  assert.deepEqual(r.sides.p2.preview, ['Tyranitar', 'Urshifu']);
  assert.equal(r.sides.p1.player, 'Ana');
  assert.equal(r.events.length, 3);
});

test('apelidos viram espécies e o mesmo Pokémon não duplica ao voltar', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Fofinho|Ninetales-Alola, F|100/100', '|switch|p2a: Pedra|Ting-Lu|100/100', '|turn|1',
    '|switch|p1a: Zap|Rotom-Wash|100/100', '|turn|2',
    '|switch|p1a: Fofinho|Ninetales-Alola, F|80/100', '|turn|3',
    '|move|p1a: Fofinho|Moonblast|p2a: Pedra', '|faint|p2a: Pedra',
    '|win|Ana',
  ]));
  assert.deepEqual(r.sides.p1.brought, ['Ninetales-Alola', 'Rotom-Wash']);
  assert.deepEqual(r.sides.p1.kills, { 'Ninetales-Alola': 1 });
  assert.deepEqual(r.sides.p1.mons.map((m) => m.nick), ['Fofinho', 'Zap']);
  assert.deepEqual(r.sides.p2.fainted, ['Ting-Lu']);
});

test('Mega: depois do detailschange o Pokémon vira a Mega em tudo, base guarda o pick', () => {
  const r = parseReplay(rep([...HEAD,
    '|poke|p2|Charizard, M|',
    '|switch|p1a: Corviknight|Corviknight, F|100/100', '|switch|p2a: Zard|Charizard, M|100/100', '|turn|1',
    '|detailschange|p2a: Zard|Charizard-Mega-Y, M', '|-mega|p2a: Zard|Charizard|Charizardite Y',
    '|move|p2a: Zard|Fire Blast|p1a: Corviknight', '|faint|p1a: Corviknight',
    '|switch|p1a: Gholdengo|Gholdengo|100/100', '|turn|2',
    '|switch|p2a: Zard|Charizard-Mega-Y, M|50/100',
    '|move|p1a: Gholdengo|Make It Rain|p2a: Zard', '|faint|p2a: Zard',
    '|win|Ana',
  ]));
  assert.deepEqual(r.sides.p2.brought, ['Charizard-Mega-Y']);
  assert.deepEqual(r.sides.p2.fainted, ['Charizard-Mega-Y']);
  assert.deepEqual(r.sides.p2.kills, { 'Charizard-Mega-Y': 1 });
  assert.equal(r.sides.p2.mons[0].base, 'Charizard');
  assert.deepEqual(r.sides.p2.preview, ['Charizard']);
});

test('KO duplo simultâneo (Explosion): cada faint vai para o ativo oposto, self marcado em cause', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Forretress|Forretress, M|100/100', '|switch|p2a: Iron Valiant|Iron Valiant|100/100', '|turn|1',
    '|move|p1a: Forretress|Explosion|p2a: Iron Valiant',
    '|-damage|p2a: Iron Valiant|0 fnt',
    '|faint|p1a: Forretress', '|faint|p2a: Iron Valiant',
    '|tie',
  ]));
  assert.deepEqual(r.sides.p1.kills, { Forretress: 1 });
  assert.deepEqual(r.sides.p2.kills, { 'Iron Valiant': 1 });
  assert.deepEqual(r.sides.p1.fainted, ['Forretress']);
  assert.deepEqual(r.sides.p2.fainted, ['Iron Valiant']);
  const self = r.events.find((e) => e.victim === 'Forretress');
  assert.equal(self.cause, 'self');
  assert.equal(self.killer, 'Iron Valiant');
  assert.equal(r.events.find((e) => e.victim === 'Iron Valiant').cause, 'direct');
});

test('self-KO por Life Orb / recoil conta para o ativo do oponente', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Dragapult|Dragapult, F|10/100', '|switch|p2a: Toxapex|Toxapex, F|100/100', '|turn|1',
    '|move|p1a: Dragapult|Shadow Ball|p2a: Toxapex', '|-damage|p2a: Toxapex|60/100',
    '|-damage|p1a: Dragapult|0 fnt|[from] item: Life Orb', '|faint|p1a: Dragapult',
    '|switch|p1a: Talon|Talonflame, M|100/100', '|turn|2',
    '|move|p1a: Talon|Brave Bird|p2a: Toxapex', '|-damage|p2a: Toxapex|10/100',
    '|-damage|p1a: Talon|0 fnt|[from] Recoil', '|faint|p1a: Talon',
    '|win|Bruno',
  ]));
  assert.deepEqual(r.sides.p2.kills, { Toxapex: 2 });
  assert.deepEqual(r.events.map((e) => e.cause), ['self', 'self']);
  assert.equal(r.winnerSide, 'p2');
});

test('hazard e status sem autor no log contam para o ativo do oponente (cause passive)', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Glimmora|Glimmora, F|100/100', '|switch|p2a: Volcarona|Volcarona, M|10/100', '|turn|1',
    '|switch|p2a: Volcarona|Volcarona, M|10/100',
    '|-damage|p2a: Volcarona|0 fnt|[from] Stealth Rock', '|faint|p2a: Volcarona',
    '|switch|p2a: Gliscor|Gliscor, M|5/100', '|turn|2',
    '|switch|p1a: Dondozo|Dondozo, M|100/100',
    '|-damage|p2a: Gliscor|0 fnt|[from] psn', '|faint|p2a: Gliscor',
    '|win|Ana',
  ]));
  assert.deepEqual(r.sides.p1.kills, { Glimmora: 1, Dondozo: 1 });
  assert.deepEqual(r.events.map((e) => e.cause), ['passive', 'passive']);
  assert.deepEqual(r.sides.p1.mons.map((m) => [m.species, m.kills, m.passiveKills]), [['Glimmora', 1, 1], ['Dondozo', 1, 1]]);
});

test('kill por hazard vai para quem colocou, mesmo já caído (via no evento)', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Lando|Landorus-Therian, M|100/100', '|switch|p2a: Tornadus|Tornadus, M|100/100', '|turn|1',
    '|move|p1a: Lando|Stealth Rock|p2a: Tornadus', '|-sidestart|p2: Bruno|move: Stealth Rock',
    '|move|p2a: Tornadus|Bleakwind Storm|p1a: Lando', '|-damage|p1a: Lando|0 fnt', '|faint|p1a: Lando',
    '|switch|p1a: Machamp|Machamp, M|100/100', '|turn|2',
    '|switch|p2a: Lilligant|Lilligant-Hisui, F|4/100', '|-damage|p2a: Lilligant|0 fnt|[from] Stealth Rock', '|faint|p2a: Lilligant',
    '|switch|p2a: Tornadus|Tornadus, M|100/100', '|turn|3', '|win|Ana',
  ]));
  assert.deepEqual(r.sides.p1.kills, { 'Landorus-Therian': 1 });
  const ev = r.events.find((e) => e.victim === 'Lilligant-Hisui');
  assert.deepEqual(ev, { turn: 2, side: 'p2', victim: 'Lilligant-Hisui', killer: 'Landorus-Therian', cause: 'passive', via: 'Stealth Rock' });
  assert.equal(r.sides.p2.mons.find((m) => m.species === 'Lilligant-Hisui').killedBy, 'Landorus-Therian');
  assert.deepEqual(r.sides.p1.mons.find((m) => m.species === 'Landorus-Therian').victims, ['Lilligant-Hisui']);
  assert.deepEqual(r.sides.p1.mons.map((m) => [m.species, m.passiveKills]), [['Landorus-Therian', 1], ['Machamp', 0]]);
  assert.equal(r.sides.p1.mons.find((m) => m.species === 'Machamp').kills, 0);
  assert.equal(r.timeline.find((e) => e.type === 'ko' && e.species === 'Lilligant-Hisui').by, 'Landorus-Therian');
});

test('kill por veneno/queimadura vai para quem deu o status, mesmo fora de campo; Toxic Spikes para quem colocou', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Pex|Toxapex, F|100/100', '|switch|p2a: Gliscor|Gliscor, M|100/100', '|turn|1',
    '|move|p1a: Pex|Toxic|p2a: Gliscor', '|-status|p2a: Gliscor|tox',
    '|move|p1a: Pex|Toxic Spikes|p2a: Gliscor', '|-sidestart|p2: Bruno|move: Toxic Spikes', '|turn|2',
    '|switch|p1a: Dozo|Dondozo, M|100/100',
    '|-damage|p2a: Gliscor|0 fnt|[from] tox', '|faint|p2a: Gliscor',
    '|switch|p2a: Volc|Volcarona, M|100/100', '|-status|p2a: Volc|psn', '|turn|3',
    '|-damage|p2a: Volc|0 fnt|[from] psn', '|faint|p2a: Volc',
    '|win|Ana',
  ]));
  assert.deepEqual(r.sides.p1.kills, { Toxapex: 2 });
  assert.deepEqual(r.events.map((e) => [e.killer, e.cause, e.via]), [['Toxapex', 'passive', 'tox'], ['Toxapex', 'passive', 'psn']]);
});

test('Leech Seed, Salt Cure e armadilha: kill para quem usou, mesmo que tenha saído', () => {
  const r = parseReplay(rep([...HEAD, '|poke|p1|Ferrothorn|',
    '|switch|p1a: Ferro|Ferrothorn, M|100/100', '|switch|p2a: Kart|Kartana|20/100', '|turn|1',
    '|move|p1a: Ferro|Leech Seed|p2a: Kart', '|-start|p2a: Kart|move: Leech Seed', '|turn|2',
    '|switch|p1a: Gar|Garganacl, M|100/100',
    '|-damage|p2a: Kart|0 fnt|[from] Leech Seed|[of] p1a: Gar', '|faint|p2a: Kart',
    '|switch|p2a: Zap|Zapdos|30/100', '|turn|3',
    '|move|p1a: Gar|Salt Cure|p2a: Zap', '|-damage|p2a: Zap|20/100', '|-start|p2a: Zap|Salt Cure', '|turn|4',
    '|switch|p1a: Ferro|Ferrothorn, M|100/100',
    '|-damage|p2a: Zap|0 fnt|[from] Salt Cure', '|faint|p2a: Zap',
    '|switch|p2a: Corv|Corviknight, M|10/100', '|turn|5',
    '|switch|p1a: Heat|Heatran, M|100/100', '|move|p1a: Heat|Magma Storm|p2a: Corv', '|-damage|p2a: Corv|5/100',
    '|-activate|p2a: Corv|move: Magma Storm|[of] p1a: Heat', '|turn|6',
    '|switch|p1a: Ferro|Ferrothorn, M|100/100',
    '|-damage|p2a: Corv|0 fnt|[from] move: Magma Storm|[partiallytrapped]', '|faint|p2a: Corv',
    '|win|Ana',
  ]));
  assert.deepEqual(r.sides.p1.kills, { Ferrothorn: 1, Garganacl: 1, Heatran: 1 });
  assert.deepEqual(r.events.map((e) => e.via), ['Leech Seed', 'Salt Cure', 'Magma Storm']);
});

test('Rocky Helmet e Rough Skin: kill para o dono; Life Orb continua self-KO do ativo oposto', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Chomp|Garchomp, M|100/100', '|switch|p2a: Weavile|Weavile, M|5/100', '|turn|1',
    '|move|p2a: Weavile|Triple Axel|p1a: Chomp', '|-damage|p1a: Chomp|80/100',
    '|-damage|p2a: Weavile|0 fnt|[from] ability: Rough Skin|[of] p1a: Chomp', '|faint|p2a: Weavile',
    '|switch|p2a: Kart|Kartana|10/100', '|turn|2',
    '|switch|p1a: Skarm|Skarmory, F|100/100',
    '|move|p2a: Kart|Leaf Blade|p1a: Skarm', '|-damage|p1a: Skarm|90/100',
    '|-damage|p2a: Kart|0 fnt|[from] item: Rocky Helmet|[of] p1a: Skarm', '|faint|p2a: Kart',
    '|switch|p2a: Pult|Dragapult, F|5/100', '|turn|3',
    '|move|p2a: Pult|Shadow Ball|p1a: Skarm', '|-damage|p1a: Skarm|70/100',
    '|-damage|p2a: Pult|0 fnt|[from] item: Life Orb', '|faint|p2a: Pult',
    '|win|Ana',
  ]));
  assert.deepEqual(r.sides.p1.kills, { Garchomp: 1, Skarmory: 2 });
  assert.deepEqual(r.events.map((e) => [e.victim, e.killer, e.cause]), [['Weavile', 'Garchomp', 'passive'], ['Kartana', 'Skarmory', 'passive'], ['Dragapult', 'Skarmory', 'self']]);
});

test('clima: kill para quem trouxe o clima; clima do próprio time cai na regra do ativo oposto', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Ttar|Tyranitar, M|100/100', '|-weather|Sandstorm|[from] ability: Sand Stream|[of] p1a: Ttar',
    '|switch|p2a: Volc|Volcarona, M|5/100', '|turn|1',
    '|switch|p1a: Corv|Corviknight, M|100/100',
    '|-weather|Sandstorm|[upkeep]', '|-damage|p2a: Volc|0 fnt|[from] Sandstorm', '|faint|p2a: Volc',
    '|switch|p2a: Hippo|Hippowdon, M|100/100', '|-weather|Sandstorm|[from] ability: Sand Stream|[of] p2a: Hippo', '|turn|2',
    '|switch|p2a: Lele|Tapu Lele|3/100',
    '|-weather|Sandstorm|[upkeep]', '|-damage|p2a: Lele|0 fnt|[from] Sandstorm', '|faint|p2a: Lele',
    '|win|Ana',
  ]));
  assert.deepEqual(r.sides.p1.kills, { Tyranitar: 1, Corviknight: 1 });
});

test('log real C5 (gen9championsnationaldex-2734801908): Stealth Rock do Landorus e veneno do Slowking', () => {
  const r = parseReplay(JSON.parse(readFileSync(new URL('./fixtures/gen9championsnationaldex-2734801908.json', import.meta.url), 'utf8')));
  assert.equal(r.ok, true);
  assert.equal(r.winner, 'ennd13');
  const k = (s) => Object.fromEntries(r.sides[s].mons.map((m) => [m.species, m.kills]));
  assert.deepEqual(k('p1'), { Meowstic: 0, 'Landorus-Therian': 1, Greninja: 2, 'Slowking-Galar': 1, Machamp: 2 });
  assert.deepEqual(r.sides.p1.mons.find((m) => m.species === 'Machamp').victims, ['Iron Treads', 'Gouging Fire']);
  assert.deepEqual(r.sides.p1.mons.find((m) => m.species === 'Landorus-Therian').victims, ['Lilligant-Hisui']);
  // KOs passivos: o da Stealth Rock (Landorus) e o do veneno (Slowking); os do Greninja e do Machamp foram golpes.
  assert.deepEqual(Object.fromEntries(r.sides.p1.mons.map((m) => [m.species, m.passiveKills])), { Meowstic: 0, 'Landorus-Therian': 1, Greninja: 0, 'Slowking-Galar': 1, Machamp: 0 });
  assert.equal(r.sides.p2.mons.find((m) => m.species === 'Sableye').killedBy, 'Slowking-Galar');
  assert.equal(r.sides.p2.totals.deaths, 6);
  assert.equal(r.sides.p1.totals.kos, 6);
  assert.equal(r.mvp.species, 'Greninja');
});

test('Destiny Bond: o atacante que cai dá kill para quem usou Destiny Bond (já caído)', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Gengar|Gengar, M|100/100', '|switch|p2a: Kingambit|Kingambit, M|100/100', '|turn|1',
    '|move|p1a: Gengar|Destiny Bond|p1a: Gengar',
    '|move|p2a: Kingambit|Sucker Punch|p1a: Gengar', '|faint|p1a: Gengar',
    '|-activate|p1a: Gengar|move: Destiny Bond', '|faint|p2a: Kingambit',
    '|win|Ana',
  ]));
  assert.deepEqual(r.sides.p1.kills, { Gengar: 1 });
  assert.deepEqual(r.sides.p2.kills, { Kingambit: 1 });
});

test('forfeit: win sem faints', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Garchomp|Garchomp, M|100/100', '|switch|p2a: Clefable|Clefable, F|100/100', '|turn|1', '|turn|2',
    '|-message|Bruno forfeited.', '|win|Ana',
  ]));
  assert.equal(r.ok, true);
  assert.equal(r.forfeit, true);
  assert.equal(r.winner, 'Ana');
  assert.equal(r.turns, 2);
  assert.deepEqual(r.sides.p1.kills, {});
  assert.deepEqual(r.sides.p2.fainted, []);
});

test('empate: winner null, tie true', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: A|Garchomp, M|100/100', '|switch|p2a: B|Clefable, F|100/100', '|turn|1', '|tie',
  ]));
  assert.equal(r.tie, true);
  assert.equal(r.winner, null);
  assert.equal(r.winnerSide, null);
  assert.equal(r.ended, true);
});

test('Illusion (replace): kill e entrada vão para a Zoroark, não para o disfarce', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Pelipper|Pelipper, M|100/100', '|switch|p2a: Heatran|Heatran, M|100/100', '|turn|1',
    '|switch|p1a: Clefable|Clefable, F|100/100',
    '|move|p1a: Clefable|Sludge Bomb|p2a: Heatran', '|faint|p2a: Heatran',
    '|switch|p2a: Dozo|Dondozo, M|100/100', '|turn|2',
    '|move|p2a: Dozo|Wave Crash|p1a: Clefable', '|replace|p1a: Zoroark|Zoroark-Hisui, M', '|-end|p1a: Zoroark|Illusion',
    '|turn|3', '|win|Ana',
  ]));
  assert.deepEqual(r.sides.p1.brought, ['Pelipper', 'Zoroark-Hisui']);
  assert.deepEqual(r.sides.p1.kills, { 'Zoroark-Hisui': 1 });
  assert.equal(r.events[0].killer, 'Zoroark-Hisui');
});

test('formes: remove só de batalha/cosmético, mantém picks diferentes', () => {
  const cases = {
    'Terapagos-Terastal, M': 'Terapagos', 'Terapagos-Stellar': 'Terapagos', 'Ogerpon-Wellspring-Tera, F': 'Ogerpon-Wellspring',
    'Mimikyu-Busted, M': 'Mimikyu', 'Aegislash-Blade, F': 'Aegislash', 'Palafin-Hero, M': 'Palafin',
    'Darmanitan-Galar-Zen, M': 'Darmanitan-Galar', 'Minior-Meteor': 'Minior', 'Minior-Violet': 'Minior',
    'Urshifu-*': 'Urshifu', 'Vivillon-Pokeball': 'Vivillon', 'Floette-Eternal': 'Floette-Eternal', 'Floette-Blue': 'Floette',
    'Rotom-Wash': 'Rotom-Wash', 'Landorus-Therian, M': 'Landorus-Therian', 'Basculegion-F, F': 'Basculegion-F',
    'Ninetales-Alola, F': 'Ninetales-Alola', 'Charizard-Mega-X, M': 'Charizard-Mega-X', 'Groudon-Primal': 'Groudon-Primal',
    'Nick|Tyranitar, L50, M': 'Tyranitar', 'Kyogre, L100, shiny': 'Kyogre',
  };
  for (const [inp, out] of Object.entries(cases)) assert.equal(speciesOf(inp), out, inp);
  assert.equal(baseOf('Charizard-Mega-X'), 'Charizard');
  assert.equal(baseOf('Alakazam-Mega'), 'Alakazam');
  assert.equal(baseOf('Groudon-Primal'), 'Groudon');
  assert.equal(baseOf('Rotom-Wash'), 'Rotom-Wash');
});

test('entrada ruim devolve ok:false e nunca lança', () => {
  for (const bad of [null, undefined, 42, '', 'abc', '{quebrado', [], {}, { log: 5 }, { log: '' }, { log: 'sem barras' }, { log: '|turn|1' }]) {
    const r = parseReplay(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.equal(typeof r.error, 'string');
  }
  // JSON em string e log cru também são aceitos
  assert.equal(parseReplay(JSON.stringify(rep([...HEAD, '|win|Ana']))).ok, true);
  assert.equal(parseReplay([...HEAD, '|win|Ana'].join('\n')).winner, 'Ana');
});

test('jogador sai no fim (|player|p1| vazio) não apaga o nome', () => {
  const r = parseReplay(rep([...HEAD, '|win|Bruno', '|player|p1|']));
  assert.deepEqual(r.players, ['Ana', 'Bruno']);
});

test('log real recortado (gen9championsnationaldex-2733854935)', () => {
  const r = parseReplay({ id: 'gen9championsnationaldex-2733854935', format: '[Gen 9 Champions] National Dex',
    formatid: 'gen9championsnationaldex', players: ['Pyroblaze212', 'zuifeng'], uploadtime: 1798127680, log: REAL.join('\n') });
  assert.equal(r.ok, true);
  assert.equal(r.winner, 'zuifeng');
  assert.equal(r.winnerSide, 'p2');
  assert.equal(r.forfeit, true);
  assert.equal(r.turns, 19);
  assert.deepEqual(r.sides.p1.brought, ['Iron Treads', 'Basculegion-F', 'Pelipper', 'Archaludon', 'Golisopod']);
  assert.deepEqual(r.sides.p2.brought, ['Terapagos', 'Alomomola', 'Ting-Lu', 'Alakazam-Mega', 'Tapu Lele']);
  assert.deepEqual(r.sides.p1.kills, { 'Basculegion-F': 1, Golisopod: 1 });
  assert.deepEqual(r.sides.p2.kills, { 'Alakazam-Mega': 2 });
  assert.deepEqual(r.sides.p1.fainted, ['Iron Treads', 'Golisopod']);
  assert.deepEqual(r.sides.p2.fainted, ['Ting-Lu', 'Tapu Lele']);
  assert.equal(r.sides.p2.preview.length, 6);
});

test('normalizeReplayUrl: formatos aceitos', () => {
  const id = 'gen9championsnationaldex-2733854935';
  const want = { ok: true, id, jsonUrl: `https://replay.pokemonshowdown.com/${id}.json`, viewUrl: `https://replay.pokemonshowdown.com/${id}` };
  for (const u of [
    `https://replay.pokemonshowdown.com/${id}`, `https://replay.pokemonshowdown.com/${id}.json`,
    `https://replay.pokemonshowdown.com/${id}?p2`, `http://replay.pokemonshowdown.com/${id}/`,
    `replay.pokemonshowdown.com/${id}`, `  ${id}  `, `https://REPLAY.pokemonshowdown.com/${id}#x`,
    `https://replay.pokemonshowdown.com/${id}.log`,
  ]) assert.deepEqual(normalizeReplayUrl(u), want, u);
  const pw = normalizeReplayUrl('https://replay.pokemonshowdown.com/gen9ou-2100000000-abc123xyzpw?p2');
  assert.equal(pw.id, 'gen9ou-2100000000-abc123xyzpw');
  assert.equal(normalizeReplayUrl('smogtours-gen9ou-812345').id, 'smogtours-gen9ou-812345');
});

test('normalizeReplayUrl: rejeita outros hosts e lixo (SSRF)', () => {
  for (const u of [
    '', null, 'https://evil.com/gen9ou-123', 'https://replay.pokemonshowdown.com.evil.com/gen9ou-123',
    'https://evil.com/?x=replay.pokemonshowdown.com/gen9ou-123', 'https://user@replay.pokemonshowdown.com/gen9ou-123',
    'https://replay.pokemonshowdown.com:8080/gen9ou-123', 'ftp://replay.pokemonshowdown.com/gen9ou-123',
    'https://play.pokemonshowdown.com/battle-gen9ou-123', 'https://replay.pokemonshowdown.com/',
    'https://replay.pokemonshowdown.com/a/b-1', 'https://replay.pokemonshowdown.com/search.json',
    'http://127.0.0.1/gen9ou-1', 'gen9ou', '../gen9ou-1', 'file:///etc/passwd', 'javascript:alert(1)',
  ]) assert.equal(normalizeReplayUrl(u).ok, false, String(u));
});

test('fetchReplay: usa o fetch dado, busca o .json e trata erros', async () => {
  const id = 'gen9championsnationaldex-2733854935';
  const calls = [];
  const okFetch = async (url, opts) => {
    calls.push(url);
    assert.ok(opts.signal);
    return { ok: true, status: 200, url, text: async () => JSON.stringify(rep([...HEAD, '|win|Ana'], { id })) };
  };
  const r = await fetchReplay(`https://replay.pokemonshowdown.com/${id}?p2`, okFetch);
  assert.equal(r.ok, true);
  assert.equal(r.winner, 'Ana');
  assert.equal(r.viewUrl, `https://replay.pokemonshowdown.com/${id}`);
  assert.deepEqual(calls, [`https://replay.pokemonshowdown.com/${id}.json`]);

  const bad = await fetchReplay('https://evil.com/gen9ou-1', async () => { throw new Error('não devia buscar'); });
  assert.equal(bad.ok, false);
  const nf = await fetchReplay(id, async () => ({ ok: false, status: 404, text: async () => '' }));
  assert.equal(nf.ok, false);
  assert.match(nf.error, /não encontrado/);
  const junk = await fetchReplay(id, async () => ({ ok: true, status: 200, text: async () => '<html>' }));
  assert.equal(junk.ok, false);
  const boom = await fetchReplay(id, async () => { throw new TypeError('network down'); });
  assert.equal(boom.ok, false);
  const redir = await fetchReplay(id, async () => ({ ok: true, status: 200, url: 'https://evil.com/x', text: async () => '{}' }));
  assert.equal(redir.ok, false);
});

test('fetchReplay: timeout aborta e devolve erro', async () => {
  const hang = (url, { signal }) => new Promise((_, rej) => {
    signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); });
  });
  const r = await fetchReplay('gen9ou-123456', hang, 30);
  assert.equal(r.ok, false);
  assert.match(r.error, /Tempo esgotado/);
});


// ---------- estatísticas ----------
const mon = (r, side, species) => r.sides[side].mons.find((m) => m.species === species);

test('stats: hazards (set, camadas, turnos, dano creditado, remoção) e destaque de abertura', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Tusk|Great Tusk|100/100', '|switch|p2a: Gholdengo|Gholdengo|100/100', '|turn|1',
    '|move|p1a: Tusk|Stealth Rock|p2a: Gholdengo', '|-sidestart|p2: Bruno|move: Stealth Rock',
    '|move|p2a: Gholdengo|Shadow Ball|p1a: Tusk', '|-damage|p1a: Tusk|60/100', '|upkeep', '|turn|2',
    '|switch|p2a: Volcarona|Volcarona, M|100/100', '|-damage|p2a: Volcarona|50/100|[from] Stealth Rock',
    '|move|p1a: Tusk|Spikes|p2a: Volcarona', '|-sidestart|p2: Bruno|Spikes', '|upkeep', '|turn|3',
    '|move|p1a: Tusk|Spikes|p2a: Volcarona', '|-sidestart|p2: Bruno|Spikes',
    '|move|p2a: Volcarona|Defog|p1a: Tusk', '|-sideend|p2: Bruno|move: Stealth Rock|[from] move: Defog|[of] p2a: Volcarona',
    '|-sideend|p2: Bruno|Spikes|[from] move: Defog|[of] p2a: Volcarona', '|upkeep', '|turn|4',
    '|move|p2a: Volcarona|Stealth Rock|p1a: Tusk', '|-sidestart|p1: Ana|move: Stealth Rock',
    '|move|p1a: Tusk|Rapid Spin|p2a: Volcarona', '|-damage|p2a: Volcarona|40/100',
    '|-sideend|p1: Ana|move: Stealth Rock|[from] move: Rapid Spin|[of] p1a: Tusk', '|upkeep', '|turn|5', '|win|Ana',
  ]));
  const tusk = mon(r, 'p1', 'Great Tusk');
  assert.deepEqual(tusk.hazardsSet, { 'Stealth Rock': 1, Spikes: 2 });
  assert.equal(tusk.indirectDamage, 50);
  assert.deepEqual(tusk.hazardsRemoved, { 'Stealth Rock': 1 });
  assert.equal(tusk.lead, true);
  const volc = mon(r, 'p2', 'Volcarona');
  assert.equal(volc.damageTaken.hazards, 50);
  assert.equal(volc.damageTaken.direct, 10);
  assert.deepEqual(volc.hazardsRemoved, { 'Stealth Rock': 1, Spikes: 1 });
  assert.deepEqual(volc.hazardsSet, { 'Stealth Rock': 1 });
  assert.deepEqual(r.sides.p2.totals.hazardTurns, { 'Stealth Rock': 2, Spikes: 1 });
  assert.deepEqual(r.sides.p1.totals.hazardTurns, {});
  assert.equal(r.sides.p2.totals.hazardDamageTaken, 50);
  assert.ok(r.highlights.includes('Great Tusk abriu com Stealth Rock no T1'), r.highlights.join(' | '));
  assert.ok(r.highlights.some((h) => h.startsWith('Volcarona tomou 50% só de hazards')));
  assert.ok(r.timeline.some((e) => e.type === 'hazard' && e.species === 'Great Tusk' && e.detail === 'Spikes' && e.onSide === 'p2'));
  assert.ok(r.timeline.some((e) => e.type === 'hazardEnd' && e.species === 'Great Tusk' && e.move === 'Rapid Spin'));
});

test('stats: pivots com [from] e sem (log antigo), troca normal e reposição após KO', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Bird|Corviknight, M|100/100', '|switch|p2a: Rotom|Rotom-Wash|100/100', '|turn|1',
    '|move|p1a: Bird|U-turn|p2a: Rotom', '|-damage|p2a: Rotom|90/100', '|switch|p1a: Tusk|Great Tusk|100/100|[from] U-turn',
    '|move|p2a: Rotom|Volt Switch|p1a: Tusk', '|-immune|p1a: Tusk', '|switch|p2a: Pex|Toxapex, F|100/100', '|upkeep', '|turn|2',
    '|switch|p1a: Bird|Corviknight, M|100/100', '|move|p2a: Pex|Scald|p1a: Bird', '|-damage|p1a: Bird|70/100', '|upkeep', '|turn|3',
    '|move|p2a: Pex|Scald|p1a: Bird', '|-damage|p1a: Bird|0 fnt', '|faint|p1a: Bird', '|upkeep',
    '|switch|p1a: Tusk|Great Tusk|100/100', '|turn|4', '|win|Bruno',
  ]));
  assert.equal(mon(r, 'p1', 'Corviknight').pivots, 1);
  assert.equal(mon(r, 'p2', 'Rotom-Wash').pivots, 1);
  assert.deepEqual([r.sides.p1.totals.pivots, r.sides.p1.totals.switches, r.sides.p1.totals.replacements], [1, 1, 1]);
  assert.deepEqual([r.sides.p2.totals.pivots, r.sides.p2.totals.switches], [1, 0]);
  assert.equal(mon(r, 'p1', 'Corviknight').switchesIn, 2);
  assert.equal(mon(r, 'p1', 'Corviknight').killedBy, 'Toxapex');
  assert.equal(mon(r, 'p1', 'Corviknight').koTurn, 3);
  assert.deepEqual(mon(r, 'p2', 'Toxapex').victims, ['Corviknight']);
});

test('stats: dano direto (HP cru vira %), Life Orb, recoil, crítico, erro, maior golpe e MVP', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Dnite|Dragonite, M|300/300', '|switch|p2a: Kart|Kartana|250/250', '|turn|1',
    '|move|p1a: Dnite|Extreme Speed|p2a: Kart', '|-crit|p2a: Kart', '|-damage|p2a: Kart|100/250',
    '|-damage|p1a: Dnite|270/300|[from] item: Life Orb',
    '|move|p2a: Kart|Leaf Blade|p1a: Dnite', '|-miss|p2a: Kart|p1a: Dnite', '|upkeep', '|turn|2',
    '|move|p1a: Dnite|Double-Edge|p2a: Kart', '|-damage|p2a: Kart|0 fnt', '|-damage|p1a: Dnite|240/300|[from] Recoil',
    '|faint|p2a: Kart', '|win|Ana',
  ]));
  const d = mon(r, 'p1', 'Dragonite');
  assert.equal(d.damageDealt, 100);
  assert.equal(d.crits, 1);
  assert.deepEqual([d.damageTaken.item, d.damageTaken.recoil, d.damageTaken.total], [10, 10, 20]);
  assert.equal(d.hpLeft, 80);
  assert.equal(d.item, 'Life Orb');
  assert.deepEqual(d.movesUsed, { 'Extreme Speed': 1, 'Double-Edge': 1 });
  assert.deepEqual(d.uniqueMoves, ['Extreme Speed', 'Double-Edge']);
  const k = mon(r, 'p2', 'Kartana');
  assert.equal(k.critsTaken, 1);
  assert.equal(k.misses, 1);
  assert.equal(k.damageTaken.direct, 100);
  assert.deepEqual(r.biggestHit, { turn: 1, side: 'p1', attacker: 'Dragonite', victim: 'Kartana', victimSide: 'p2', move: 'Extreme Speed', damage: 60, crit: true, ko: false });
  assert.equal(r.sides.p1.totals.crits, 1);
  assert.equal(r.mvp.species, 'Dragonite');
  assert.equal(d.score, 3 + 2 + 1);
  assert.equal(d.mvp, true);
  assert.deepEqual(r.score, { p1: 1, p2: 0 });
  assert.deepEqual(r.firstBlood, { turn: 2, killer: 'Dragonite', killerSide: 'p1', victim: 'Kartana', victimSide: 'p2' });
  assert.ok(r.highlights.some((h) => h.startsWith('Vitória perfeita de Ana')));
});

test('stats: cura (Recover, Leftovers, drenagem, Wish), boosts, protect, item e habilidade', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Clef|Clefable, F|100/100', '|switch|p2a: Volc|Volcarona, M|100/100',
    '|-ability|p2a: Volc|Flame Body', '|turn|1',
    '|move|p2a: Volc|Quiver Dance|p2a: Volc', '|-boost|p2a: Volc|spa|1', '|-boost|p2a: Volc|spd|1', '|-boost|p2a: Volc|spe|1',
    '|move|p1a: Clef|Moonblast|p2a: Volc', '|-damage|p2a: Volc|50/100', '|-unboost|p2a: Volc|spa|1',
    '|-heal|p2a: Volc|56/100|[from] item: Leftovers', '|upkeep', '|turn|2',
    '|move|p2a: Volc|Giga Drain|p1a: Clef', '|-damage|p1a: Clef|70/100', '|-heal|p2a: Volc|71/100|[from] drain|[of] p1a: Clef',
    '|move|p1a: Clef|Moonlight|p1a: Clef', '|-heal|p1a: Clef|100/100', '|upkeep', '|turn|3',
    '|move|p1a: Clef|Protect|p1a: Clef', '|-singleturn|p1a: Clef|Protect', '|move|p2a: Volc|Giga Drain|p1a: Clef', '|-activate|p1a: Clef|move: Protect',
    '|upkeep', '|turn|4',
    '|move|p1a: Clef|Wish|p1a: Clef', '|move|p2a: Volc|Fiery Dance|p1a: Clef', '|-damage|p1a: Clef|60/100', '|upkeep', '|turn|5',
    '|-heal|p1a: Clef|100/100|[from] move: Wish|[wisher] Clef', '|turn|6', '|tie',
  ]));
  const v = mon(r, 'p2', 'Volcarona');
  assert.equal(v.boosts, 3);
  assert.deepEqual(v.boostStats, { spa: 1, spd: 1, spe: 1 });
  assert.equal(v.healing, 21);
  assert.deepEqual(v.healingFrom, { Leftovers: 6, Drenagem: 15 });
  assert.equal(v.ability, 'Flame Body');
  assert.equal(v.item, 'Leftovers');
  const c = mon(r, 'p1', 'Clefable');
  assert.equal(c.healing, 70);
  assert.deepEqual(c.healingFrom, { Moonlight: 30, Wish: 40 });
  assert.equal(c.protects, 1);
  assert.equal(c.turnsActive, 6);
  assert.equal(c.longestStint, 6);
  assert.equal(r.longestStay.turns, 6);
  assert.equal(r.sides.p1.totals.healing, 70);
});

test('stats: status (golpe, Toxic Spikes, habilidade, Flame Orb) e dano de status creditado', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Glim|Glimmora, F|100/100', '|switch|p2a: Gambit|Kingambit, M|100/100', '|turn|1',
    '|move|p1a: Glim|Toxic Spikes|p2a: Gambit', '|-sidestart|p2: Bruno|move: Toxic Spikes',
    '|move|p2a: Gambit|Kowtow Cleave|p1a: Glim', '|-damage|p1a: Glim|40/100', '|upkeep', '|turn|2',
    '|switch|p2a: Tusk|Great Tusk|100/100', '|-status|p2a: Tusk|psn',
    '|move|p1a: Glim|Mortal Spin|p2a: Tusk', '|-damage|p2a: Tusk|80/100', '|-status|p2a: Tusk|psn',
    '|-damage|p2a: Tusk|68/100 psn|[from] psn', '|upkeep', '|turn|3',
    '|switch|p1a: Jirachi|Jirachi|100/100',
    '|move|p2a: Tusk|Headlong Rush|p1a: Jirachi', '|-damage|p1a: Jirachi|50/100', '|-status|p2a: Tusk|par|[from] ability: Static|[of] p1a: Jirachi',
    '|upkeep', '|turn|4',
    '|switch|p2a: Gambit|Kingambit, M|100/100', '|move|p1a: Jirachi|Will-O-Wisp|p2a: Gambit', '|-status|p2a: Gambit|brn',
    '|-damage|p2a: Gambit|94/100 brn|[from] brn', '|upkeep', '|turn|5',
    '|switch|p1a: Glim|Glimmora, F|40/100', '|-status|p1a: Glim|tox|[from] item: Toxic Orb', '|turn|6', '|win|Ana',
  ]));
  const g = mon(r, 'p1', 'Glimmora');
  assert.deepEqual(g.statusInflicted.map((x) => [x.status, x.target, x.move]), [['psn', 'Great Tusk', 'Toxic Spikes'], ['psn', 'Great Tusk', 'Mortal Spin']]);
  assert.equal(g.indirectDamage, 12);
  assert.deepEqual(g.statusReceived, [{ status: 'tox', by: null, move: 'Toxic Orb', turn: 5 }]);
  const j = mon(r, 'p1', 'Jirachi');
  assert.deepEqual(j.statusInflicted.map((x) => [x.status, x.target, x.move]), [['par', 'Great Tusk', 'Static'], ['brn', 'Kingambit', 'Will-O-Wisp']]);
  assert.equal(j.ability, 'Static');
  assert.equal(j.indirectDamage, 6);
  assert.equal(mon(r, 'p2', 'Great Tusk').damageTaken.status, 12);
  assert.deepEqual(r.sides.p1.totals.statusInflicted, { psn: 2, par: 1, brn: 1 });
  assert.deepEqual(r.sides.p2.totals.statusReceived, { psn: 2, par: 1, brn: 1 });
  assert.equal(mon(r, 'p1', 'Glimmora').hazardsSet['Toxic Spikes'], 1);
  assert.ok(r.timeline.some((e) => e.type === 'status' && e.species === 'Kingambit' && e.by === 'Jirachi' && e.detail === 'brn'));
});

test('stats: Mega (turno, pedra, timeline, destaque) e Tera', () => {
  const r = parseReplay(rep([...HEAD,
    '|switch|p1a: Corv|Corviknight, F|100/100', '|switch|p2a: Zard|Charizard, M|100/100', '|turn|1',
    '|detailschange|p2a: Zard|Charizard-Mega-Y, M', '|-mega|p2a: Zard|Charizard|Charizardite Y',
    '|-terastallize|p1a: Corv|Fire',
    '|move|p2a: Zard|Fire Blast|p1a: Corv', '|-damage|p1a: Corv|0 fnt', '|faint|p1a: Corv', '|win|Bruno',
  ]));
  const z = mon(r, 'p2', 'Charizard-Mega-Y');
  assert.equal(z.megaEvolved, true);
  assert.equal(z.megaTurn, 1);
  assert.equal(z.item, 'Charizardite Y');
  assert.equal(z.spriteId, 'charizard-megay');
  assert.equal(mon(r, 'p1', 'Corviknight').tera, 'Fire');
  assert.equal(r.timeline.filter((e) => e.type === 'mega').length, 1);
  assert.ok(r.highlights.includes('Charizard megaevoluiu no T1'));
});

test('stats: forfeit, momentum e virada', () => {
  const sw = (s, n, sp) => `|switch|${s}a: ${n}|${sp}|100/100`;
  const lines = [...HEAD, ...['A', 'B', 'C', 'D'].map((x) => `|poke|p1|${x}mon|`), ...['E', 'F', 'G', 'H'].map((x) => `|poke|p2|${x}mon|`),
    sw('p1', 'A', 'Amon'), sw('p2', 'E', 'Emon'), '|turn|1',
    '|move|p2a: E|Tackle|p1a: A', '|-damage|p1a: A|0 fnt', '|faint|p1a: A', sw('p1', 'B', 'Bmon'), '|turn|2',
    '|move|p2a: E|Tackle|p1a: B', '|-damage|p1a: B|0 fnt', '|faint|p1a: B', sw('p1', 'C', 'Cmon'), '|turn|3',
    '|move|p1a: C|Tackle|p2a: E', '|-damage|p2a: E|0 fnt', '|faint|p2a: E', sw('p2', 'F', 'Fmon'), '|turn|4',
    '|move|p1a: C|Tackle|p2a: F', '|-damage|p2a: F|0 fnt', '|faint|p2a: F', sw('p2', 'G', 'Gmon'), '|turn|5',
    '|move|p1a: C|Tackle|p2a: G', '|-damage|p2a: G|0 fnt', '|faint|p2a: G', sw('p2', 'H', 'Hmon'), '|turn|6',
    '|-message|Bruno forfeited.', '|win|Ana'];
  const r = parseReplay(rep(lines));
  assert.deepEqual(r.momentum.map((m) => [m.turn, m.p1, m.p2]), [[0, 4, 4], [1, 4, 4], [2, 3, 4], [3, 2, 4], [4, 2, 3], [5, 2, 2], [6, 2, 1], [6, 2, 1]]);
  assert.equal(r.momentum[r.momentum.length - 1].end, true);
  assert.deepEqual(r.score, { p1: 3, p2: 2 });
  assert.ok(r.highlights.includes('Virada: Ana estava 2×4 no T3 e venceu'), r.highlights.join(' | '));
  assert.ok(r.highlights.includes('Forfeit no T6: Bruno desistiu com 1 Pokémon contra 2'));
  assert.ok(r.highlights.includes('Cmon fez 3 KOs'));
  assert.equal(r.sides.p1.totals.remaining, 2);
  assert.equal(r.sides.p2.totals.teamSize, 4);
  assert.equal(r.sides.p1.mvp.species, 'Cmon');
});

test('spriteId segue o padrão do Showdown', () => {
  const cases = { 'Charizard-Mega-X': 'charizard-megax', 'Garchomp-Mega-Z': 'garchomp-megaz', 'Urshifu-Rapid-Strike': 'urshifu-rapidstrike',
    'Tapu Lele': 'tapulele', 'Ho-Oh': 'hooh', 'Kommo-o': 'kommoo', 'Ting-Lu': 'tinglu', 'Mr. Mime-Galar': 'mrmime-galar',
    'Basculegion-F': 'basculegion-f', 'Ninetales-Alola': 'ninetales-alola', 'Iron Valiant': 'ironvaliant', 'Type: Null': 'typenull',
    'Nidoran-F': 'nidoranf', 'Porygon-Z': 'porygonz', 'Alakazam-Mega': 'alakazam-mega' };
  for (const [a, b] of Object.entries(cases)) assert.equal(spriteId(a), b, a);
});

test('log real: estatísticas batem com o que aconteceu', () => {
  const r = parseReplay({ id: 'x-1', players: ['Pyroblaze212', 'zuifeng'], log: REAL.join('\n') });
  const t = r.sides.p1.mons.find((m) => m.species === 'Iron Treads');
  assert.equal(t.lead, true);
  assert.deepEqual(t.hazardsSet, { 'Stealth Rock': 1 });
  assert.equal(r.sides.p2.mons.find((m) => m.species === 'Terapagos').hazardsSet['Stealth Rock'], 2);
  assert.equal(r.sides.p1.totals.pivots, 3);
  assert.equal(r.sides.p2.mons.find((m) => m.species === 'Alakazam-Mega').megaTurn, 16);
  assert.deepEqual(r.firstBlood, { turn: 15, killer: 'Basculegion-F', killerSide: 'p1', victim: 'Ting-Lu', victimSide: 'p2' });
  for (const s of ['p1', 'p2']) for (const m of r.sides[s].mons) {
    assert.ok(m.hpLeft >= 0 && m.hpLeft <= 100);
    assert.ok(Number.isFinite(m.damageDealt) && Number.isFinite(m.damageTaken.total));
  }
});

// Linhas relevantes do replay real gen9championsnationaldex-2733854935 (recortado; o original tem ~9 KB).
const REAL = [
  "|gametype|singles",
  "|player|p1|Pyroblaze212|red|1600",
  "|player|p2|zuifeng|li|1569",
  "|poke|p1|Pelipper, M|",
  "|poke|p1|Golisopod, M|",
  "|poke|p1|Palafin, M|",
  "|poke|p1|Archaludon, M|",
  "|poke|p1|Iron Treads|",
  "|poke|p1|Basculegion-F, F|",
  "|poke|p2|Alakazam, M|",
  "|poke|p2|Tapu Lele|",
  "|poke|p2|Ceruledge, M|",
  "|poke|p2|Terapagos, M|",
  "|poke|p2|Alomomola, M|",
  "|poke|p2|Ting-Lu|",
  "|switch|p1a: Iron Treads|Iron Treads|100/100",
  "|switch|p2a: Terapagos|Terapagos, M|100/100",
  "|-activate|p2a: Terapagos|ability: Tera Shift",
  "|detailschange|p2a: Terapagos|Terapagos-Terastal, M",
  "|-heal|p2a: Terapagos|100/100|[silent]",
  "|-enditem|p1a: Iron Treads|Booster Energy",
  "|-activate|p1a: Iron Treads|ability: Quark Drive|[fromitem]",
  "|turn|1",
  "|switch|p1a: Basculegion|Basculegion-F, F|100/100",
  "|switch|p2a: Alomomola|Alomomola, M|100/100",
  "|upkeep",
  "|turn|2",
  "|move|p2a: Alomomola|Protect|p2a: Alomomola",
  "|move|p1a: Basculegion|Flip Turn|p2a: Alomomola",
  "|-activate|p2a: Alomomola|move: Protect",
  "|upkeep",
  "|turn|3",
  "|move|p1a: Basculegion|Shadow Ball|p2a: Alomomola",
  "|-damage|p2a: Alomomola|55/100",
  "|-damage|p1a: Basculegion|90/100|[from] item: Life Orb",
  "|move|p2a: Alomomola|Flip Turn|p1a: Basculegion",
  "|-damage|p1a: Basculegion|79/100",
  "|-heal|p2a: Alomomola|88/100|[from] ability: Regenerator|[silent]",
  "|switch|p2a: Terapagos|Terapagos-Terastal, M|100/100|[from] Flip Turn",
  "|upkeep",
  "|turn|4",
  "|move|p2a: Terapagos|Stealth Rock|p1a: Basculegion",
  "|-sidestart|p1: Pyroblaze212|move: Stealth Rock",
  "|move|p1a: Basculegion|Surf|p2a: Terapagos",
  "|-activate|p2a: Terapagos|ability: Tera Shell",
  "|-damage|p2a: Terapagos|72/100",
  "|-damage|p1a: Basculegion|69/100|[from] item: Life Orb",
  "|upkeep",
  "|turn|5",
  "|switch|p2a: Alomomola|Alomomola, M|88/100",
  "|move|p1a: Basculegion|Flip Turn|p2a: Alomomola",
  "|-damage|p2a: Alomomola|81/100",
  "|-damage|p1a: Basculegion|59/100|[from] item: Life Orb",
  "|switch|p1a: Iron Treads|Iron Treads|100/100|[from] Flip Turn",
  "|-damage|p1a: Iron Treads|96/100|[from] Stealth Rock",
  "|upkeep",
  "|turn|6",
  "|move|p1a: Iron Treads|Stealth Rock|p2a: Alomomola",
  "|-sidestart|p2: zuifeng|move: Stealth Rock",
  "|move|p2a: Alomomola|Wish|p2a: Alomomola",
  "|upkeep",
  "|turn|7",
  "|move|p1a: Iron Treads|Rapid Spin|p2a: Alomomola",
  "|-damage|p2a: Alomomola|74/100",
  "|-boost|p1a: Iron Treads|spe|1",
  "|-sideend|p1: Pyroblaze212|Stealth Rock|[from] move: Rapid Spin|[of] p1a: Iron Treads",
  "|move|p2a: Alomomola|Flip Turn|p1a: Iron Treads",
  "|-damage|p1a: Iron Treads|69/100",
  "|-heal|p2a: Alomomola|100/100|[from] ability: Regenerator|[silent]",
  "|switch|p2a: Terapagos|Terapagos-Terastal, M|72/100|[from] Flip Turn",
  "|-heal|p2a: Terapagos|100/100|[from] move: Wish|[wisher] Alomomola",
  "|upkeep",
  "|turn|8",
  "|move|p1a: Iron Treads|Volt Switch|p2a: Terapagos",
  "|-activate|p2a: Terapagos|ability: Tera Shell",
  "|-damage|p2a: Terapagos|92/100",
  "|switch|p1a: Pelipper|Pelipper, M|100/100|[from] Volt Switch",
  "|move|p2a: Terapagos|Stealth Rock|p1a: Pelipper",
  "|-sidestart|p1: Pyroblaze212|move: Stealth Rock",
  "|upkeep",
  "|turn|9",
  "|switch|p1a: Basculegion|Basculegion-F, F|59/100",
  "|-damage|p1a: Basculegion|47/100|[from] Stealth Rock",
  "|move|p2a: Terapagos|Tera Starstorm|p1a: Basculegion",
  "|upkeep",
  "|turn|10",
  "|switch|p2a: Alomomola|Alomomola, M|100/100",
  "|move|p1a: Basculegion|Surf|p2a: Alomomola",
  "|-damage|p2a: Alomomola|60/100",
  "|-damage|p1a: Basculegion|37/100|[from] item: Life Orb",
  "|upkeep",
  "|turn|11",
  "|switch|p1a: Archaludon|Archaludon, M|100/100",
  "|-damage|p1a: Archaludon|93/100|[from] Stealth Rock",
  "|move|p2a: Alomomola|Wish|p2a: Alomomola",
  "|upkeep",
  "|turn|12",
  "|-heal|p2a: Alomomola|93/100|[from] ability: Regenerator|[silent]",
  "|switch|p2a: Ting-Lu|Ting-Lu|100/100",
  "|-damage|p2a: Ting-Lu|93/100|[from] Stealth Rock",
  "|-ability|p2a: Ting-Lu|Vessel of Ruin",
  "|move|p1a: Archaludon|Electro Shot||[still]",
  "|-boost|p1a: Archaludon|spa|1",
  "|-heal|p2a: Ting-Lu|100/100|[from] move: Wish|[wisher] Alomomola",
  "|upkeep",
  "|turn|13",
  "|move|p1a: Archaludon|Aura Sphere|p2a: Ting-Lu",
  "|-damage|p2a: Ting-Lu|68/100",
  "|move|p2a: Ting-Lu|Ruination|p1a: Archaludon",
  "|-damage|p1a: Archaludon|46/100",
  "|-ability|p1a: Archaludon|Stamina|boost",
  "|-boost|p1a: Archaludon|def|1",
  "|-heal|p2a: Ting-Lu|74/100|[from] item: Leftovers",
  "|upkeep",
  "|turn|14",
  "|move|p1a: Archaludon|Aura Sphere|p2a: Ting-Lu",
  "|-damage|p2a: Ting-Lu|41/100",
  "|move|p2a: Ting-Lu|Whirlwind|p1a: Archaludon",
  "|drag|p1a: Basculegion|Basculegion-F, F|37/100",
  "|-damage|p1a: Basculegion|24/100|[from] Stealth Rock",
  "|-heal|p2a: Ting-Lu|47/100|[from] item: Leftovers",
  "|upkeep",
  "|turn|15",
  "|move|p1a: Basculegion|Flip Turn|p2a: Ting-Lu",
  "|-crit|p2a: Ting-Lu",
  "|-damage|p2a: Ting-Lu|0 fnt",
  "|faint|p2a: Ting-Lu",
  "|-damage|p1a: Basculegion|14/100|[from] item: Life Orb",
  "|switch|p1a: Iron Treads|Iron Treads|69/100|[from] Flip Turn",
  "|-damage|p1a: Iron Treads|66/100|[from] Stealth Rock",
  "|upkeep",
  "|switch|p2a: Alakazam|Alakazam, M|100/100",
  "|turn|16",
  "|detailschange|p2a: Alakazam|Alakazam-Mega, M",
  "|-mega|p2a: Alakazam|Alakazam|Alakazite",
  "|move|p2a: Alakazam|Hidden Power|p1a: Iron Treads",
  "|-damage|p1a: Iron Treads|0 fnt",
  "|faint|p1a: Iron Treads",
  "|upkeep",
  "|switch|p1a: Golisopod|Golisopod, M|100/100",
  "|-ability|p2a: Alakazam|Emergency Exit|Trace|[from] ability: Trace|[of] p1a: Golisopod",
  "|-damage|p1a: Golisopod|75/100|[from] Stealth Rock",
  "|turn|17",
  "|switch|p2a: Alomomola|Alomomola, M|93/100",
  "|move|p1a: Golisopod|Swords Dance|p1a: Golisopod",
  "|-boost|p1a: Golisopod|atk|2",
  "|upkeep",
  "|turn|18",
  "|-heal|p2a: Alomomola|100/100|[from] ability: Regenerator|[silent]",
  "|switch|p2a: Tapu Lele|Tapu Lele|100/100",
  "|-damage|p2a: Tapu Lele|87/100|[from] Stealth Rock",
  "|move|p1a: Golisopod|Leech Life|p2a: Tapu Lele",
  "|-damage|p2a: Tapu Lele|0 fnt",
  "|-heal|p1a: Golisopod|100/100|[from] drain|[of] p2a: Tapu Lele",
  "|faint|p2a: Tapu Lele",
  "|upkeep",
  "|switch|p2a: Alakazam|Alakazam-Mega, M|100/100",
  "|-damage|p2a: Alakazam|87/100|[from] Stealth Rock",
  "|-ability|p2a: Alakazam|Emergency Exit|Trace|[from] ability: Trace|[of] p1a: Golisopod",
  "|turn|19",
  "|move|p2a: Alakazam|Expanding Force|p1a: Golisopod",
  "|-damage|p1a: Golisopod|0 fnt",
  "|faint|p1a: Golisopod",
  "|upkeep",
  "|-message|Pyroblaze212 forfeited.",
  "|win|zuifeng",
  "|player|p1|",
];
