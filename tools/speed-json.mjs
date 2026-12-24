// Gera liga/speed.json ({ nome normalizado: speed base }) a partir do pokedex.ts do Showdown, lido como texto.
// Uso: node tools/speed-json.mjs caminho/para/pokedex.ts
// Só entram os Pokémon que estão em liga/dex.json; falta algum = erro.
import { readFileSync, writeFileSync } from 'node:fs';

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
const src = readFileSync(process.argv[2], 'utf8');
const spe = {};
for (const m of src.matchAll(/^\t\w+: \{\n([\s\S]*?)^\t\},/gm)) {
  const name = m[1].match(/^\t\tname: (".*?"),?$/m), s = m[1].match(/^\t\tbaseStats: \{.*?\bspe: (\d+)/m);
  if (name && s) spe[norm(JSON.parse(name[1]))] = Number(s[1]);
}
const dex = JSON.parse(readFileSync(new URL('../liga/dex.json', import.meta.url), 'utf8'));
const out = {}, miss = [];
for (const [name, , , , , aliases] of dex) {
  const k = [name, ...(aliases || [])].map(norm).find((x) => x in spe);
  if (k) out[norm(name)] = spe[k]; else miss.push(name);
}
if (miss.length) { console.error('Sem speed no pokedex.ts: ' + miss.join(', ')); process.exit(1); }
writeFileSync(new URL('../liga/speed.json', import.meta.url), JSON.stringify(out));
console.log(Object.keys(out).length + ' Pokémon');
