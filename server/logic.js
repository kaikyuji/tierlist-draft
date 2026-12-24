let DEX_MAP = {};
function setDexMap(m) { DEX_MAP = m || {}; }

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function dexOf(name) {
  var raw = String(name || '').trim();
  var direct = DEX_MAP[normName(raw)];
  if (direct) return direct;
  var s = raw;
  var prev;
  do {
    prev = s;
    s = s.replace(/^(mega|primal|alolan|galarian|hisuian|paldean|eternamax|ultra)\s+/i, '');
  } while (s !== prev);
  s = s.replace(/\s+(x|y|z)$/i, '');
  s = s.replace(/[\s-]*female$/i, 'f').replace(/[\s-]*male$/i, 'm');
  if (DEX_MAP[normName(s)]) return DEX_MAP[normName(s)];
  var parts = s.split(/[\s-]+/);
  for (var i = parts.length - 1; i >= 1; i--) {
    var k = normName(parts.slice(0, i).join(' '));
    if (DEX_MAP[k]) return DEX_MAP[k];
  }
  return null;
}

// Faixa de horário do timer (opcional). Com cfg.winFrom e cfg.winTo (horas, 0 a 24), o prazo de cada vez
// só corre dentro dessa faixa, no fuso cfg.winTz (minutos em relação ao UTC; padrão -180, horário de Brasília).
// Ex.: winFrom 8, winTo 24 e timer de 180 min: um pick às 23h deixa 1h hoje e 2h a partir das 8h (prazo 10h).
// Sem faixa (campos vazios, ou início igual ao fim), o timer corre direto como antes.
var DAY_MS = 86400000, HOUR_MS = 3600000;
function timerWindow(cfg) {
  if (!cfg || cfg.winFrom == null || cfg.winTo == null || cfg.winFrom === '' || cfg.winTo === '') return null;
  var a = Number(cfg.winFrom), b = Number(cfg.winTo);
  if (!(a >= 0 && a <= 24 && b >= 0 && b <= 24) || a % 24 === b % 24) return null;
  var tz = cfg.winTz == null || cfg.winTz === '' ? -180 : Number(cfg.winTz);
  return { from: (a % 24) * HOUR_MS, to: b === 0 ? DAY_MS : b * HOUR_MS, off: (isFinite(tz) ? tz : -180) * 60000 };
}
// Onde o instante t cai: dentro ou fora da faixa, e quantos ms até a próxima borda.
function windowStep(t, w) {
  var m = ((t + w.off) % DAY_MS + DAY_MS) % DAY_MS;
  var inside = w.from < w.to ? m >= w.from && m < w.to : m >= w.from || m < w.to;
  var next;
  if (inside) next = w.from < w.to || m < w.to ? w.to : DAY_MS + w.to;
  else next = m < w.from ? w.from : DAY_MS + w.from;
  return { inside: inside, len: next - m };
}
// Instante em que se completam ms de tempo dentro da faixa, a partir de start.
function addActive(start, ms, cfg) {
  var w = timerWindow(cfg);
  if (!w) return start + ms;
  var t = start;
  for (var i = 0; i < 2000; i++) {
    var s = windowStep(t, w);
    if (s.inside) { if (ms <= s.len) return t + ms; ms -= s.len; }
    t += s.len;
  }
  return t;
}
// Tempo dentro da faixa entre a e b.
function activeBetween(a, b, cfg) {
  var w = timerWindow(cfg);
  if (!w) return Math.max(0, b - a);
  var t = a, sum = 0;
  for (var i = 0; i < 2000 && t < b; i++) {
    var s = windowStep(t, w), d = Math.min(s.len, b - t);
    if (s.inside) sum += d;
    t += d;
  }
  return sum;
}
function timerOpen(t, cfg) {
  var w = timerWindow(cfg);
  return !w || windowStep(t, w).inside;
}

function newState() {
  return { status: 'setup', order: [], picks: [], turn: 0, skipped: [], finished: [], deadline: null, reminded: false };
}

function Draft(cfg, board, state) {
  this.cfg = cfg;
  this.board = board;
  this.byKey = {};
  for (var i = 0; i < board.length; i++) this.byKey[board[i].key] = board[i];
  this.s = state || newState();
  // Picks atrasados: cada vez pulada vira um pick devido { coach, round, turn }. Formato antigo (só o nome) vira um devido sem rodada.
  this.s.skipped = (this.s.skipped || []).map(function (x) { return typeof x === 'string' ? { coach: x, round: null, turn: null } : x; });
}

Draft.prototype.owedOf = function (c) {
  return this.s.skipped.filter(function (o) { return o.coach === c; }).sort(function (a, b) {
    return (a.turn == null ? 1e9 : a.turn) - (b.turn == null ? 1e9 : b.turn);
  });
};
Draft.prototype.owedCount = function (c) { return this.owedOf(c).length; };
Draft.prototype.addOwed = function (c, round, turn) { this.s.skipped.push({ coach: c, round: round == null ? null : round, turn: turn == null ? null : turn }); };
Draft.prototype.takeOwed = function (c, which) {
  var o = which || this.owedOf(c)[0];
  if (!o) return null;
  this.s.skipped = this.s.skipped.filter(function (x) { return x !== o; });
  return o;
};
Draft.prototype.clearOwed = function (c) { this.s.skipped = this.s.skipped.filter(function (o) { return o.coach !== c; }); };

Draft.prototype.n = function () { return this.s.order.length; };
// s.rounds: rodadas do snake quando o redraft pede outro máximo de time (sem ele, o máximo da liga).
Draft.prototype.totalTurns = function () { return this.n() * (this.s.rounds || this.cfg.max); };
Draft.prototype.coachAt = function (t) {
  var n = this.n(), r = Math.floor(t / n), p = t % n;
  return r % 2 === 0 ? this.s.order[p] : this.s.order[n - 1 - p];
};
Draft.prototype.roundOf = function (t) { return Math.floor(t / this.n()) + 1; };
Draft.prototype.current = function () {
  return this.s.status === 'running' || this.s.status === 'paused' ? this.coachAt(this.s.turn) : null;
};
Draft.prototype.find = function (name) { return this.byKey[normName(name)] || null; };
// Pick com "out" saiu do time (devolvido ou eliminado no redraft): fica no histórico, mas não conta no roster nem no board.
Draft.prototype.roster = function (c) { return this.s.picks.filter(function (p) { return p.coach === c && !p.out; }); };
Draft.prototype.spent = function (c) { return this.roster(c).reduce(function (a, p) { return a + p.pts; }, 0); };
// Limites por coach (redraft): state.limits[c] = { cap, max, min, block }. Sem limits, valem os da liga.
Draft.prototype.limOf = function (c) { return (this.s.limits && this.s.limits[c]) || null; };
Draft.prototype.capOf = function (c) { var l = this.limOf(c); return l && l.cap != null ? l.cap : this.cfg.cap; };
Draft.prototype.maxOf = function (c) { var l = this.limOf(c); return l && l.max != null ? l.max : this.cfg.max; };
Draft.prototype.minOf = function (c) { var l = this.limOf(c); return l && l.min != null ? l.min : this.cfg.min; };
Draft.prototype.remaining = function (c) { return this.capOf(c) - this.spent(c); };
Draft.prototype.takenMap = function () {
  if (!this._taken || this._takenLen !== this.s.picks.length) {
    var m = {};
    for (var i = 0; i < this.s.picks.length; i++) if (!this.s.picks[i].out) m[normName(this.s.picks[i].mon)] = this.s.picks[i].coach;
    this._taken = m;
    this._takenLen = this.s.picks.length;
    this._cheap = {};
  }
  return this._taken;
};
Draft.prototype.ownerOf = function (key) { return this.takenMap()[key] || null; };
Draft.prototype.isDone = function (c) {
  var size = this.roster(c).length;
  if (size >= this.maxOf(c)) return true;
  if (size < this.minOf(c)) return false;
  return this.s.finished.indexOf(c) >= 0 || this.remaining(c) < this.cheapest('');
};
Draft.prototype.cheapest = function (exceptKey) {
  var taken = this.takenMap();
  if (this._cheap[exceptKey] != null) return this._cheap[exceptKey];
  var min = Infinity;
  for (var i = 0; i < this.board.length; i++) {
    var b = this.board[i];
    if (!b.banned && b.key !== exceptKey && !taken[b.key] && b.pts < min) min = b.pts;
  }
  this._cheap[exceptKey] = min === Infinity ? 0 : min;
  return this._cheap[exceptKey];
};

Draft.prototype.validate = function (coach, name, opts) {
  opts = opts || {};
  var s = this.s;
  if (s.status === 'setup') return 'O draft ainda não começou.';
  if (s.status === 'finished') return 'O draft já terminou.';
  if (s.status === 'paused' && !opts.host) return 'O draft está pausado pelos hosts.';
  if (s.order.indexOf(coach) < 0) return coach + ' não é coach deste draft.';
  if (!opts.host) {
    if (opts.makeup) {
      if (!this.owedCount(coach)) return 'Você não tem pick atrasado.';
    } else if (this.current() !== coach) {
      return 'Não é sua vez. Agora é a vez de ' + this.current() + '.';
    }
  }
  if (this.isDone(coach)) return 'O roster de ' + coach + ' já está completo.';
  var mon = this.find(name);
  if (!mon) return name + ' não está no board.';
  if (mon.banned) return mon.name + ' está banido.';
  var lim = this.limOf(coach);
  if (lim && lim.block && lim.block.indexOf(mon.key) >= 0) return 'Você devolveu ' + mon.name + ' neste redraft e não pode pegá-lo de volta.';
  var owner = this.ownerOf(mon.key);
  if (owner) return mon.name + ' já foi draftado por ' + owner + '.';
  if (mon.dex) {
    var clash = this.roster(coach).filter(function (p) { return p.dex === mon.dex; })[0];
    if (clash) return mon.name + ' tem o mesmo nº de dex que ' + clash.mon + ' (regra da liga).';
  }
  var left = this.remaining(coach) - mon.pts;
  if (left < 0) return mon.name + ' custa ' + mon.pts + ' e restam só ' + this.remaining(coach) + ' pontos.';
  var min = this.minOf(coach), missing = Math.max(0, min - (this.roster(coach).length + 1));
  var floor = this.cfg.minPrice != null ? this.cfg.minPrice : this.cheapest(mon.key);
  if (left < missing * floor)
    return 'Depois de ' + mon.name + ' sobrariam ' + left + ' pontos, mas é preciso guardar ' + missing * floor + ' para chegar a ' + min + ' Pokémon.';
  return null;
};

Draft.prototype.start = function (order, now) {
  this.s.order = order.slice();
  this.s.status = 'running';
  this.s.turn = 0;
  this.resetTimer(now);
};

Draft.prototype.pick = function (coach, name, opts) {
  opts = opts || {};
  var err = this.validate(coach, name, opts);
  if (err) throw new Error(err);
  var mon = this.find(name);
  var onTurn = this.current() === coach && !opts.makeup;
  var owed = onTurn ? null : this.takeOwed(coach, opts.owed);
  var entry = {
    n: this.s.picks.length + 1,
    round: onTurn ? this.roundOf(this.s.turn) : (owed ? owed.round : null),
    turn: onTurn ? this.s.turn : null,
    owedTurn: owed ? owed.turn : null,
    coach: coach,
    mon: mon.name,
    pts: mon.pts,
    dex: mon.dex || null,
    how: opts.how || 'site',
    makeup: !onTurn,
    at: opts.now || Date.now(),
  };
  if (!owed) delete entry.owedTurn;
  if (this.s.phase) entry.phase = this.s.phase; // 'redraft': pick da segunda sessão, separado do draft original no histórico
  this.s.picks.push(entry);
  if (onTurn) this.advance(opts.now);
  return entry;
};

Draft.prototype.advance = function (now) {
  var s = this.s;
  s.turn++;
  while (s.turn < this.totalTurns() && this.isDone(this.coachAt(s.turn))) s.turn++;
  var self = this;
  if (s.turn >= this.totalTurns() || s.order.every(function (c) { return self.isDone(c); })) {
    s.status = 'finished';
    s.deadline = null;
    return null;
  }
  this.resetTimer(now);
  return this.current();
};

Draft.prototype.skipCurrent = function (now) {
  var c = this.current();
  if (!c) throw new Error('Não há pick em andamento.');
  this.addOwed(c, this.roundOf(this.s.turn), this.s.turn);
  this.advance(now);
  return c;
};

Draft.prototype.finishEarly = function (coach, now) {
  var size = this.roster(coach).length;
  if (size < this.minOf(coach)) throw new Error('É preciso ter pelo menos ' + this.minOf(coach) + ' Pokémon para encerrar (tem ' + size + ').');
  if (this.s.finished.indexOf(coach) < 0) this.s.finished.push(coach);
  this.clearOwed(coach);
  if (this.current() === coach) this.advance(now);
};

Draft.prototype.undo = function (now) {
  var last = this.s.picks.pop();
  if (!last) throw new Error('Nenhum pick para desfazer.');
  if (last.makeup) {
    if (!this.isDone(last.coach)) this.addOwed(last.coach, last.round, last.owedTurn);
  } else {
    this.s.turn = last.turn;
    if (this.s.status === 'finished') this.s.status = 'running';
    this.resetTimer(now);
  }
  return last;
};

Draft.prototype.resetTimer = function (now) {
  this.s.deadline = this.cfg.timerMin ? addActive(now || Date.now(), this.cfg.timerMin * 60000, this.cfg) : null;
  this.s.reminded = false;
};

// Rodada da próxima vez de um coach (ou null se ele não picka mais).
Draft.prototype.nextRoundOf = function (c) {
  for (var t = this.s.turn; t < this.totalTurns(); t++) if (this.coachAt(t) === c) return this.roundOf(t);
  return null;
};

// Fila por rodada: queues[c] = { rounds: { "1": [...], "2": [...] } }. Na vez da rodada N só vale a lista de N
// (sem reserva). Uma lista simples (formato antigo) ainda funciona para qualquer rodada.
function queueFor(entry, round) {
  if (Array.isArray(entry)) return entry;
  return (entry && entry.rounds && entry.rounds[String(round)]) || [];
}
function dropFromQueue(entry, name) {
  var k = normName(name);
  var keep = function (x) { return normName(x) !== k; };
  if (Array.isArray(entry)) return entry.filter(keep);
  if (!entry || !entry.rounds) return entry;
  var r = {};
  Object.keys(entry.rounds).forEach(function (key) { r[key] = (entry.rounds[key] || []).filter(keep); });
  return { rounds: r };
}

Draft.prototype.runQueues = function (queues, now) {
  var made = [];
  var guard = 0;
  while (this.s.status === 'running' && guard++ < 500) {
    var c = this.current();
    var q = queueFor(queues[c], this.roundOf(this.s.turn));
    var chosen = null;
    for (var i = 0; i < q.length; i++) {
      if (!this.validate(c, q[i])) { chosen = q[i]; break; }
    }
    if (!chosen) break;
    made.push(this.pick(c, chosen, { how: 'fila', now: now }));
    queues[c] = dropFromQueue(queues[c], chosen);
  }
  // Picks atrasados: quem deve um pick e tem fila na rodada que perdeu compensa sozinho (não mexe na vez).
  if (this.s.status === 'running') {
    var self = this, again = true;
    while (again && guard++ < 1000) {
      again = false;
      var owers = [];
      this.s.skipped.forEach(function (o) { if (owers.indexOf(o.coach) < 0) owers.push(o.coach); });
      for (var k = 0; k < owers.length; k++) {
        var oc = owers[k], o = this.owedOf(oc)[0];
        if (!o || o.round == null || this.isDone(oc)) continue;
        var oq = queueFor(queues[oc], o.round), pickName = null;
        for (var j = 0; j < oq.length; j++) if (!this.validate(oc, oq[j], { makeup: true })) { pickName = oq[j]; break; }
        if (!pickName) continue;
        made.push(this.pick(oc, pickName, { how: 'fila', makeup: true, owed: o, now: now }));
        queues[oc] = dropFromQueue(queues[oc], pickName);
        again = true;
      }
    }
  }
  return made;
};

Draft.prototype.importRosters = function (order, rosters, now) {
  this.start(order, now);
  var idx = {};
  order.forEach(function (c) { idx[c] = 0; });
  var guard = 0;
  while (this.s.status === 'running' && guard++ < 10000) {
    var c = this.current();
    var list = rosters[c] || [];
    if (idx[c] >= list.length) break;
    this.pick(c, list[idx[c]++], { how: 'import', now: now });
  }
  var leftovers = [];
  order.forEach(function (c) {
    var list = rosters[c] || [];
    for (var i = idx[c]; i < list.length; i++) leftovers.push(c + ': ' + list[i]);
  });
  return leftovers;
};

export { Draft, newState, normName, dexOf, setDexMap, timerWindow, addActive, activeBetween, timerOpen };
