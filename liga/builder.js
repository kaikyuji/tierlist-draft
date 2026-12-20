// Montador visual de board: escada de pontos, visão por tiers e tabela, filtros e seleção em lote.
// Usado para criar/editar formatos e para editar o board de uma liga.
var DEX = null;
function loadDexList() {
  if (DEX) return Promise.resolve(DEX);
  return fetch('dex.json?v=6').then(function (r) { return r.json(); }).then(function (j) { DEX = j; return j; });
}
// Chave canônica: "Mega Charizard X" e "Charizard-Mega-X" viram a mesma coisa.
function canon(name) {
  var n = String(name || '').trim(), m;
  if ((m = n.match(/^Mega\s+(.+?)(?:\s+([XYZ]))?$/i))) n = m[1] + '-Mega' + (m[2] ? '-' + m[2] : '');
  else if ((m = n.match(/^Primal\s+(.+)$/i))) n = m[1] + '-Primal';
  else if ((m = n.match(/^(Alolan|Galarian|Hisuian|Paldean)\s+(.+)$/i))) n = m[2] + '-' + { alolan: 'Alola', galarian: 'Galar', hisuian: 'Hisui', paldean: 'Paldea' }[m[1].toLowerCase()];
  n = n.replace(/[\s-]*female$/i, '-F').replace(/[\s-]*male$/i, '-M');
  return norm(n);
}
var TYPES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy'];
var TYPE_PT = { Normal: 'Normal', Fire: 'Fogo', Water: 'Água', Electric: 'Elétrico', Grass: 'Planta', Ice: 'Gelo', Fighting: 'Lutador', Poison: 'Venenoso', Ground: 'Terra', Flying: 'Voador', Psychic: 'Psíquico', Bug: 'Inseto', Rock: 'Pedra', Ghost: 'Fantasma', Dragon: 'Dragão', Dark: 'Sombrio', Steel: 'Aço', Fairy: 'Fada' };

// B = estado do montador
var B = null;
// opts: { title, items: [[nome, pts|null, flag]], ladder, defaultFlag (0 = sem preço, 2 = fora), onSave(items, ladder, name), name, canEdit, extra (html) }
function openBuilder(opts) {
  $('main').innerHTML = '<div class="card">Carregando Pokémon…</div>';
  loadDexList().then(function () {
    var mons = [], byKey = {}, aliasOf = {};
    DEX.forEach(function (d) { if (d[5]) d[5].forEach(function (a) { aliasOf[canon(a)] = norm(d[0]); }); });
    (opts.items || []).forEach(function (it) {
      var k = canon(it[0]);
      if (!k || byKey[k]) return;
      // outro nome da mesma forma já listada com o mesmo preço (ex.: "Eternamax Eternatus" e "Eternatus", ambos banidos): fica um só
      var same = aliasOf[k] && byKey[aliasOf[k]];
      if (same && same.pts == it[1] && same.flag === (it[2] || 0)) return;
      var e = { name: it[0], key: k, pts: it[1], flag: it[2] || 0, custom: true };
      byKey[k] = e; mons.push(e);
    });
    DEX.forEach(function (d) {
      var k = norm(d[0]), e = byKey[k];
      // forma padrão com nome (ex.: "Enamorus-Incarnate" no formato = Enamorus da lista): é o mesmo Pokémon
      if (!e && d[5]) d[5].forEach(function (a) { if (!e && byKey[canon(a)]) e = byKey[canon(a)]; });
      // passa a usar o nome da lista (ex.: "Calyrex-Ice-Rider" vira "Calyrex-Ice")
      if (e && !byKey[k]) { byKey[k] = e; e.name = d[0]; e.key = k; }
      if (!e) {
        // nome do board sem a forma padrão (ex.: "Urshifu-Single-Strike" -> Urshifu)
        e = { name: d[0], key: k, pts: null, flag: opts.defaultFlag || 0 };
        byKey[k] = e; mons.push(e);
      }
      if (d[6]) e.item = true;
      if (e.dex) return;
      e.dex = d[1]; e.types = d[2].split('/'); e.bst = d[3]; e.gen = d[4]; e.custom = false;
    });
    mons.forEach(function (e) {
      if (!e.custom) return;
      var parts = e.name.split(/[\s-]+/);
      for (var i = parts.length - 1; i >= 1; i--) {
        var base = byKey[norm(parts.slice(0, i).join(''))];
        if (base && base.dex) { e.dex = base.dex; e.types = base.types; e.bst = base.bst; e.gen = base.gen; break; }
      }
    });
    var used = {};
    mons.forEach(function (e) { if (e.pts != null && e.flag === 0) used[e.pts] = 1; });
    var ladder = (opts.ladder && opts.ladder.length ? opts.ladder : Object.keys(used).map(Number)).slice();
    if (!ladder.length) ladder = [20, 18, 16, 14, 12, 10, 8, 6, 4, 2, 1];
    B = { opts: opts, mons: mons, ladder: uniqDesc(ladder), sel: {}, view: 'tiers', f: { q: '', type: '', gen: '', st: '', bst: '' }, last: null, limit: {}, dirty: false, name: opts.name || '' };
    B.mons.sort(function (a, b) { return (a.dex || 9999) - (b.dex || 9999) || a.name.localeCompare(b.name); });
    B.mons.forEach(function (m, i) { m.i = i; });
    drawBuilder();
  }, function () { $('main').innerHTML = '<div class="card">Não consegui carregar a lista de Pokémon.</div>'; });
}
function uniqDesc(a) { var o = {}; a.forEach(function (x) { if (x >= 0) o[x] = 1; }); return Object.keys(o).map(Number).sort(function (x, y) { return y - x; }); }
function stOf(m) { return m.flag === 1 ? 'ban' : m.flag === 2 ? 'off' : m.pts == null ? 'none' : 'priced'; }
// Formas de item (Arceus/Silvally por tipo, drives do Genesect): só aparecem com o filtro ligado ou se o formato já dá preço/ban.
function visible(m) { return !m.item || B.showItem || m.pts != null || m.flag !== (B.opts.defaultFlag || 0); }
function passes(m) {
  var f = B.f;
  if (!visible(m)) return false;
  if (f.q && norm(m.name).indexOf(norm(f.q)) < 0) return false;
  if (f.type && !(m.types && m.types.indexOf(f.type) >= 0)) return false;
  if (f.gen && String(m.gen) !== f.gen) return false;
  if (f.st && stOf(m) !== f.st) return false;
  if (f.bst && !(m.bst >= Number(f.bst))) return false;
  return true;
}
function bStats() {
  var c = { priced: 0, none: 0, ban: 0, off: 0 }, spread = {};
  B.mons.forEach(function (m) { if (!visible(m)) return; var s = stOf(m); c[s]++; if (s === 'priced') spread[m.pts] = (spread[m.pts] || 0) + 1; });
  return { c: c, spread: spread };
}
function drawBuilder() {
  document.body.classList.add('wide');
  var o = B.opts, st = bStats(), c = st.c;
  var out = '<div class="card"><div class="row wrap bhead"><div class="sp"><h2 style="margin:0">' + h(o.title) + '</h2>' + (o.subtitle ? '<div class="mut">' + o.subtitle + '</div>' : '') + '</div>' +
    (o.canEdit === false ? '' : '<button class="b" onclick="saveBuilder()">💾 Salvar</button>') + '<button class="g" onclick="closeBuilder()">Voltar</button></div>';
  if (o.askName) out += '<label class="f">Nome do formato</label><input id="bName" style="width:100%" value="' + h(B.name) + '" oninput="B.name=this.value;B.dirty=true" placeholder="Ex.: NatDex Champions da galera">';
  out += '</div>';
  // números
  var max = 0; B.ladder.forEach(function (p) { max = Math.max(max, st.spread[p] || 0); });
  out += '<div class="card"><div class="stats">' +
    stat(c.priced, 'com preço', 'priced', 'ok') + stat(c.none, 'sem preço', 'none', 'pend') + stat(c.ban, 'banidos', 'ban', 'bad') + stat(c.off, 'fora do board', 'off', '') +
    '<div class="spread" title="Quantos Pokémon em cada preço">' + Object.keys(st.spread).map(Number).sort(function (a, b) { return b - a; }).map(function (p) {
      return '<span style="height:' + Math.max(8, Math.round(40 * st.spread[p] / Math.max(1, max, st.spread[p]))) + 'px" title="' + p + ' pts: ' + st.spread[p] + '"></span>';
    }).join('') + '</div></div>';
  if (c.none && (B.opts.defaultFlag || 0) === 0) out += '<p class="warn">⚠️ ' + c.none + ' Pokémon estão sem preço e não entram no draft. Dê um preço, bana ou tire do board.</p>';
  out += '</div>';
  // escada
  out += '<div class="card"><b>Escada de pontos</b><div class="row wrap" style="margin-top:8px">' + B.ladder.map(function (p) {
    return '<span class="rung">' + p + '<button title="Tirar da escada" onclick="rmRung(' + p + ')">×</button></span>';
  }).join('') + '<input id="rungIn" type="number" placeholder="pts" style="width:80px" onkeydown="if(event.key===\'Enter\')addRung()"><button class="g" onclick="addRung()">+ degrau</button></div>' +
    '<details style="margin-top:10px"><summary class="mut">Importar uma lista (colar texto ou planilha)</summary>' +
    '<p class="mut">Cole linhas "Nome, pontos" ou cabeçalhos de preço seguidos dos nomes (ex.: "RANK S - 18" e os nomes embaixo; "BANNED" para banidos).</p>' +
    '<textarea id="impTxt" placeholder="RANK S - 18\nGreat Tusk\nKingambit\nBANNED\nZacian"></textarea><div class="row wrap" style="margin-top:8px"><button class="g" onclick="importText()">Aplicar texto</button>' +
    '<input id="impSheet" class="sp" placeholder="ou link de planilha Google pública (aba DRAFT)"><button class="g" onclick="importSheet()">Importar planilha</button></div></details></div>';
  // filtros + visão
  out += '<div class="card"><div class="row wrap bview"><div class="seg"><button class="' + (B.view === 'tiers' ? 'on' : '') + '" onclick="B.view=\'tiers\';drawBuilder()">Tiers</button><button class="' + (B.view === 'table' ? 'on' : '') + '" onclick="B.view=\'table\';drawBuilder()">Tabela</button></div>' +
    '<span class="sp"></span><button id="rgBtn" class="g' + (B.range ? ' on' : '') + '" onclick="B.range=!B.range;B.rangeFrom=null;syncSel()">' + rgLabel() + '</button></div>' +
    '<p class="mut" style="margin:8px 0 0">Toque nos Pokémon para selecionar.<span class="onhover"> Para uma faixa: Shift+clique, ou "Selecionar faixa" e clique no primeiro e no último.</span><span class="ontouch"> Para uma faixa: toque em "Selecionar faixa", depois no primeiro e no último.</span></p>' +
    '<div class="row wrap bfilt" style="margin-top:10px"><input id="bq" class="sp" placeholder="Buscar…" value="' + h(B.f.q) + '" oninput="B.f.q=this.value;drawBList()">' +
    sel('type', [['', 'Tipo (todos)']].concat(TYPES.map(function (t) { return [t, TYPE_PT[t]]; }))) +
    sel('gen', [['', 'Geração (todas)']].concat([1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (g) { return [String(g), 'Geração ' + g]; }))) +
    sel('st', [['', 'Situação (todas)'], ['priced', 'Com preço'], ['none', 'Sem preço'], ['ban', 'Banidos'], ['off', 'Fora do board']]) +
    '<input type="number" placeholder="BST mín." style="width:110px" value="' + h(B.f.bst) + '" oninput="B.f.bst=this.value;drawBList()"></div>' +
    '<label class="row mut" style="margin-top:10px;gap:8px;cursor:pointer"><input type="checkbox"' + (B.showItem ? ' checked' : '') + ' onchange="B.showItem=this.checked;drawBuilder()"><span>Mostrar formas de item (Arceus e Silvally por tipo, drives do Genesect)</span></label></div>';
  out += '<div id="bList"></div><div id="bBar"></div>';
  var m = $('main'); keepView(m, function () { m.innerHTML = out; drawBList(true); });
  $('tabs').innerHTML = '';
}
function rgLabel() { return B.range ? (B.rangeFrom == null ? 'Faixa: toque no primeiro' : 'Faixa: toque no último') + ' ✕' : '↔ Selecionar faixa'; }
function stat(n, label, st, cls) { return '<button class="stat ' + cls + (B.f.st === st ? ' on' : '') + '" onclick="B.f.st=B.f.st===\'' + st + '\'?\'\':\'' + st + '\';drawBuilder()"><span>' + n + '</span>' + label + '</button>'; }
function sel(k, opts) { return '<select onchange="B.f.' + k + '=this.value;drawBList()">' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (B.f[k] === o[0] ? ' selected' : '') + '>' + h(o[1]) + '</option>'; }).join('') + '</select>'; }
function monObj(m) { return { name: m.name, dex: m.dex, sprite: null }; }

// grupos da visão Tiers
function groups() {
  var g = [], byP = {};
  B.ladder.forEach(function (p) { byP[p] = []; });
  var ban = [], none = [], off = [];
  B.mons.forEach(function (m) {
    if (!passes(m)) return;
    var s = stOf(m);
    if (s === 'ban') ban.push(m); else if (s === 'off') off.push(m); else if (s === 'none') none.push(m);
    else (byP[m.pts] = byP[m.pts] || []).push(m);
  });
  uniqDesc(Object.keys(byP).map(Number)).forEach(function (p) { g.push({ id: 'p' + p, title: p + ' pts', list: byP[p], pts: p }); });
  g.push({ id: 'ban', title: 'Banidos', list: ban });
  g.push({ id: 'none', title: 'Sem preço', list: none });
  g.push({ id: 'off', title: 'Fora do board', list: off });
  return g;
}
var VIS = [];
function drawBList(inner) {
  if (!inner) { var L = $('bList'); keepView(L, function () { drawBList(true); }); return; }
  VIS = [];
  var out = '';
  if (B.view === 'tiers') {
    groups().forEach(function (gr) {
      var lim = B.limit[gr.id] || 120, list = gr.list;
      if (!list.length && gr.pts == null) return;
      out += '<div class="card tier" data-k="tier-' + gr.id + '"><div class="row wrap thd"><b class="sp">' + h(gr.title) + ' <span class="mut">' + list.length + '</span></b>' +
        (list.length ? '<button class="g" onclick="selGroup(\'' + gr.id + '\')">Selecionar<span class="lf"> estes</span></button>' : '') +
        (gr.pts != null ? '<button class="b mvbtn" onclick="applyPts(' + gr.pts + ')">Mover<span class="lf"> para cá</span><span class="sh"> p/ cá</span></button>' : '') + '</div><div class="chips">';
      list.slice(0, lim).forEach(function (m) { VIS.push(m.i); out += chip(m); });
      if (!list.length) out += '<span class="mut">Vazio. Selecione Pokémon e toque em "Mover para cá".</span>';
      out += '</div>' + (list.length > lim ? '<button class="g" onclick="B.limit[\'' + gr.id + '\']=' + (lim + 300) + ';drawBList()">Mostrar mais ' + Math.min(300, list.length - lim) + ' de ' + (list.length - lim) + '</button>' : '') + '</div>';
    });
  } else {
    var rows = B.mons.filter(passes), lim = B.limit.table || 150;
    out += '<div class="card"><div class="tbl"><div class="tr th"><span><input id="allCb" type="checkbox" ' + (rows.length && rows.every(function (m) { return B.sel[m.i]; }) ? 'checked' : '') + ' onclick="selRows(this.checked)"></span><span></span><span>Pokémon</span><span class="hm">Tipo</span><span class="hm">BST</span><span class="hm">Ger.</span><span>Situação</span><span>Preço</span></div>';
    rows.slice(0, lim).forEach(function (m) {
      VIS.push(m.i);
      var s = stOf(m);
      out += '<div class="tr' + (B.sel[m.i] ? ' sel' : '') + '" data-i="' + m.i + '" onclick="tapMon(event,' + m.i + ')"><span><input type="checkbox" ' + (B.sel[m.i] ? 'checked' : '') + '></span>' + img(monObj(m)) +
        '<span class="nm">' + h(m.name) + (m.custom ? ' <span class="pill yel" title="Nome que não está na dex do Showdown">?</span>' : '') + '</span>' +
        '<span class="hm">' + (m.types || []).map(function (t) { return '<span class="ty t-' + t + '">' + h(TYPE_PT[t] || t) + '</span>'; }).join('') + '</span>' +
        '<span class="hm">' + (m.bst || '') + '</span><span class="hm">' + (m.gen || '') + '</span>' +
        '<span><span class="pill ' + { priced: 'green', none: 'yel', ban: 'red', off: '' }[s] + '">' + { priced: 'no board', none: 'sem preço', ban: 'banido', off: 'fora' }[s] + '</span></span>' +
        '<span onclick="event.stopPropagation()"><input type="number" class="ptsIn" value="' + (m.pts == null ? '' : m.pts) + '" placeholder="—" onchange="setOne(' + m.i + ',this.value)"></span></div>';
    });
    out += '</div>' + (rows.length > lim ? '<button class="g" style="margin-top:8px" onclick="B.limit.table=' + (lim + 300) + ';drawBList()">Mostrar mais (' + (rows.length - lim) + ' restantes)</button>' : '') + '</div>';
  }
  $('bList').innerHTML = out;
  syncSel();
}
function chip(m) {
  return '<button class="mchip' + (B.sel[m.i] ? ' sel' : '') + (m.custom ? ' custom' : '') + '" data-i="' + m.i + '" onclick="tapMon(event,' + m.i + ')" title="' + h(m.name + (m.bst ? ' · BST ' + m.bst : '')) + '">' + img(monObj(m)) + '<span>' + h(m.name) + '</span></button>';
}
function selCount() { return Object.keys(B.sel).length; }
// Atualiza a seleção sem redesenhar a lista (a tela não pode pular no celular).
function syncSel() {
  var L = $('bList'); if (!L) return;
  L.classList.toggle('hassel', selCount() > 0);
  [].forEach.call(L.querySelectorAll('[data-i]'), function (el) {
    var on = !!B.sel[el.getAttribute('data-i')]; el.classList.toggle('sel', on);
    var cb = el.querySelector('input[type=checkbox]'); if (cb) cb.checked = on;
  });
  var all = $('allCb'); if (all) all.checked = VIS.length > 0 && VIS.every(function (i) { return B.sel[i]; });
  var rb = $('rgBtn'); if (rb) { rb.textContent = rgLabel(); rb.classList.toggle('on', !!B.range); }
  drawBar();
}
function tapMon(ev, i) {
  var from = null;
  if (B.range) { if (B.rangeFrom == null) { B.rangeFrom = i; B.sel[i] = true; syncSel(); return; } from = B.rangeFrom; }
  else if (ev.shiftKey && B.last != null) from = B.last;
  if (from != null) {
    var a = VIS.indexOf(from), b = VIS.indexOf(i);
    if (a >= 0 && b >= 0) { var lo = Math.min(a, b), hi = Math.max(a, b); for (var k = lo; k <= hi; k++) B.sel[VIS[k]] = true; }
  } else if (B.sel[i]) delete B.sel[i]; else B.sel[i] = true;
  B.last = i;
  if (B.range) { B.range = false; B.rangeFrom = null; }
  if (ev.shiftKey && window.getSelection) window.getSelection().removeAllRanges();
  syncSel();
}
function selGroup(id) { groups().forEach(function (g) { if (g.id === id) g.list.forEach(function (m) { B.sel[m.i] = true; }); }); syncSel(); }
function selRows(on) { B.mons.filter(passes).forEach(function (m) { if (on) B.sel[m.i] = true; else delete B.sel[m.i]; }); syncSel(); }
function drawBar() {
  var n = selCount();
  if (!n) { $('bBar').innerHTML = ''; return; }
  $('bBar').innerHTML = '<div class="bar"><b>' + n + ' selecionado' + (n > 1 ? 's' : '') + '</b>' +
    '<select id="barPts"><option value="">Preço…</option>' + B.ladder.map(function (p) { return '<option>' + p + '</option>'; }).join('') + '</select><button class="b" onclick="applyPts($(\'barPts\').value)">Definir preço</button>' +
    '<button class="g" onclick="applyFlag(1)">🚫 Banir</button><button class="g" onclick="applyFlag(2)">Tirar do board</button><button class="g" onclick="applyFlag(0,true)">Sem preço</button>' +
    '<button class="g" onclick="B.sel={};syncSel()">Limpar seleção</button></div><div class="barsp"></div>';
}
function eachSel(fn) { Object.keys(B.sel).forEach(function (i) { fn(B.mons[i]); }); B.sel = {}; B.dirty = true; drawBuilder(); }
function applyPts(p) {
  if (p === '' || p == null || !(Number(p) >= 0)) { toast('Escolha um preço.'); return; }
  p = Number(p);
  if (B.ladder.indexOf(p) < 0) B.ladder = uniqDesc(B.ladder.concat([p]));
  eachSel(function (m) { m.pts = p; m.flag = 0; });
}
function applyFlag(f, clear) { eachSel(function (m) { m.flag = f; if (clear || f === 2) m.pts = null; }); }
function setOne(i, v) { var m = B.mons[i]; m.pts = v === '' ? null : Number(v); if (m.pts != null) { m.flag = 0; if (B.ladder.indexOf(m.pts) < 0) B.ladder = uniqDesc(B.ladder.concat([m.pts])); } B.dirty = true; drawBuilder(); }
function addRung() { var v = Number($('rungIn').value); if (!($('rungIn').value !== '' && v >= 0)) return; B.ladder = uniqDesc(B.ladder.concat([v])); B.dirty = true; drawBuilder(); }
function rmRung(p) {
  var n = B.mons.filter(function (m) { return m.flag === 0 && m.pts === p; }).length;
  var go = function () {
    B.mons.forEach(function (m) { if (m.flag === 0 && m.pts === p) m.pts = null; });
    B.ladder = B.ladder.filter(function (x) { return x !== p; }); B.dirty = true; drawBuilder();
  };
  if (n) ask({ title: 'Tirar ' + p + ' pts da escada?', msg: n + ' Pokémon estão em ' + p + ' pts e vão ficar sem preço.', ok: 'Tirar' }, go); else go();
}
function findBuilderMon(name) {
  var k = canon(name);
  for (var i = 0; i < B.mons.length; i++) if (B.mons[i].key === k || norm(B.mons[i].name) === norm(name)) return B.mons[i];
  return null;
}
function applyItems(items) {
  var miss = [];
  items.forEach(function (it) {
    var m = findBuilderMon(it.name);
    if (!m) { m = { name: it.name, key: canon(it.name), custom: true, i: B.mons.length }; B.mons.push(m); miss.push(it.name); }
    m.flag = it.banned ? 1 : 0; m.pts = it.banned ? null : it.pts;
    if (!it.banned && B.ladder.indexOf(it.pts) < 0) B.ladder = uniqDesc(B.ladder.concat([it.pts]));
  });
  B.dirty = true; drawBuilder();
  toast(items.length + ' Pokémon aplicados' + (miss.length ? '. Fora da dex: ' + miss.slice(0, 5).join(', ') + (miss.length > 5 ? '…' : '') : '.'), 6000);
}
function importText() {
  var items = [], cur = null, bad = null;
  $('impTxt').value.split(/\r?\n/).forEach(function (raw) {
    var line = raw.trim(), m;
    if (!line || bad) return;
    if (/^(banned|banidos?|ban)\s*:?$/i.test(line)) { cur = { banned: true }; return; }
    if ((m = line.match(/^(.*?)[,;\t|]\s*(\d+)\s*(pts?|pontos)?$/i)) && m[1]) { items.push({ name: m[1].trim(), pts: +m[2] }); return; }
    if ((m = line.match(/(\d+)\s*(pts?|pontos)?\s*:?$/i)) && /rank|tier|pts|pontos|:$|^\d+$/i.test(line)) { cur = { pts: +m[1] }; return; }
    if (!cur) { bad = line; return; }
    items.push({ name: line, pts: cur.pts, banned: cur.banned });
  });
  if (bad) { toast('Não entendi "' + bad + '". Comece com um cabeçalho de preço (ex.: RANK S - 18).', 6000); return; }
  applyItems(items);
}
function importSheet() {
  call({ action: 'parseSheet', url: $('impSheet').value, teamsSheet: '' }, function (r) { applyItems(r.items); });
}
function builderItems() {
  return B.mons.filter(function (m) { return m.flag !== (B.opts.defaultFlag || 0) || m.pts != null; }).map(function (m) { return [m.name, m.flag === 0 ? m.pts : null, m.flag]; });
}
function saveBuilder() { B.opts.onSave(builderItems(), B.ladder, B.name); }
function closeBuilder() {
  var go = function () { B = null; document.body.classList.remove('wide'); B_close(); };
  if (B.dirty) ask({ title: 'Sair sem salvar?', msg: 'As mudanças no board vão se perder.', ok: 'Sair sem salvar', danger: true }, go); else go();
}
var B_close = function () { route(); };
