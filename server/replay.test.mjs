// Testes do leitor de replays do Showdown. Rodar com: node --test server/
// Tudo offline: os logs são montados à mão (e um log real recortado de gen9championsnationaldex-2733854935).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReplay, fetchReplay, normalizeReplayUrl, speciesOf, baseOf } from './replay.js';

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

test('hazards e status contam para o ativo do oponente (cause passive)', () => {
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
  "|detailschange|p2a: Terapagos|Terapagos-Terastal, M",
  "|turn|1",
  "|switch|p1a: Basculegion|Basculegion-F, F|100/100",
  "|switch|p2a: Alomomola|Alomomola, M|100/100",
  "|turn|2",
  "|move|p2a: Alomomola|Protect|p2a: Alomomola",
  "|move|p1a: Basculegion|Flip Turn|p2a: Alomomola",
  "|turn|3",
  "|move|p1a: Basculegion|Shadow Ball|p2a: Alomomola",
  "|move|p2a: Alomomola|Flip Turn|p1a: Basculegion",
  "|switch|p2a: Terapagos|Terapagos-Terastal, M|100/100|[from] Flip Turn",
  "|turn|4",
  "|move|p2a: Terapagos|Stealth Rock|p1a: Basculegion",
  "|move|p1a: Basculegion|Surf|p2a: Terapagos",
  "|turn|5",
  "|switch|p2a: Alomomola|Alomomola, M|88/100",
  "|move|p1a: Basculegion|Flip Turn|p2a: Alomomola",
  "|switch|p1a: Iron Treads|Iron Treads|100/100|[from] Flip Turn",
  "|turn|6",
  "|move|p1a: Iron Treads|Stealth Rock|p2a: Alomomola",
  "|move|p2a: Alomomola|Wish|p2a: Alomomola",
  "|turn|7",
  "|move|p1a: Iron Treads|Rapid Spin|p2a: Alomomola",
  "|move|p2a: Alomomola|Flip Turn|p1a: Iron Treads",
  "|switch|p2a: Terapagos|Terapagos-Terastal, M|72/100|[from] Flip Turn",
  "|turn|8",
  "|move|p1a: Iron Treads|Volt Switch|p2a: Terapagos",
  "|switch|p1a: Pelipper|Pelipper, M|100/100|[from] Volt Switch",
  "|move|p2a: Terapagos|Stealth Rock|p1a: Pelipper",
  "|turn|9",
  "|switch|p1a: Basculegion|Basculegion-F, F|59/100",
  "|move|p2a: Terapagos|Tera Starstorm|p1a: Basculegion",
  "|turn|10",
  "|switch|p2a: Alomomola|Alomomola, M|100/100",
  "|move|p1a: Basculegion|Surf|p2a: Alomomola",
  "|turn|11",
  "|switch|p1a: Archaludon|Archaludon, M|100/100",
  "|move|p2a: Alomomola|Wish|p2a: Alomomola",
  "|turn|12",
  "|switch|p2a: Ting-Lu|Ting-Lu|100/100",
  "|move|p1a: Archaludon|Electro Shot||[still]",
  "|turn|13",
  "|move|p1a: Archaludon|Aura Sphere|p2a: Ting-Lu",
  "|move|p2a: Ting-Lu|Ruination|p1a: Archaludon",
  "|turn|14",
  "|move|p1a: Archaludon|Aura Sphere|p2a: Ting-Lu",
  "|move|p2a: Ting-Lu|Whirlwind|p1a: Archaludon",
  "|drag|p1a: Basculegion|Basculegion-F, F|37/100",
  "|turn|15",
  "|move|p1a: Basculegion|Flip Turn|p2a: Ting-Lu",
  "|faint|p2a: Ting-Lu",
  "|switch|p1a: Iron Treads|Iron Treads|69/100|[from] Flip Turn",
  "|switch|p2a: Alakazam|Alakazam, M|100/100",
  "|turn|16",
  "|detailschange|p2a: Alakazam|Alakazam-Mega, M",
  "|-mega|p2a: Alakazam|Alakazam|Alakazite",
  "|move|p2a: Alakazam|Hidden Power|p1a: Iron Treads",
  "|faint|p1a: Iron Treads",
  "|switch|p1a: Golisopod|Golisopod, M|100/100",
  "|turn|17",
  "|switch|p2a: Alomomola|Alomomola, M|93/100",
  "|move|p1a: Golisopod|Swords Dance|p1a: Golisopod",
  "|turn|18",
  "|switch|p2a: Tapu Lele|Tapu Lele|100/100",
  "|move|p1a: Golisopod|Leech Life|p2a: Tapu Lele",
  "|faint|p2a: Tapu Lele",
  "|switch|p2a: Alakazam|Alakazam-Mega, M|100/100",
  "|turn|19",
  "|move|p2a: Alakazam|Expanding Force|p1a: Golisopod",
  "|faint|p1a: Golisopod",
  "|-message|Pyroblaze212 forfeited.",
  "|win|zuifeng",
  "|player|p1|",
];
