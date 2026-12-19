// Game state, economy, stations, rail and metro lines, trains, territory levels, save and load.
'use strict';

const LINE_COLORS = ['#e5372c', '#0969da', '#f29a00', '#1a7f37', '#8250df', '#e2559b', '#00a0b0', '#7a5230', '#5b6b00', '#c43c00'];
const KIND = {
  rail:  { train: 1500, carriage: 600, seats: 30, perCar: 20, speed: 2.6, express: 3.8, fare: 0.3, upkeep: 1.2, station: 800, name: 'Rail' },
  metro: { train: 700,  carriage: 300, seats: 40, perCar: 20, speed: 3.4, express: 4.6, fare: 0.6, upkeep: 0.6, station: 400, name: 'Metro' },
};
const EXPRESS_PRICE = 2000;
const DAY = 10;               // game seconds per day
const MAX_CARRIAGES = 5;
const WALK = 1;               // a rail station's walking catchment (Chebyshev radius)
const METRO_REACH = 2;        // a metro station's catchment

const UNLOCKS = {
  2: { key: 'signals', text: 'Signalled junctions' },
  3: { key: 'carriages', text: 'Extra carriages' },
  4: { key: 'bridges', text: 'Bridge engineering: water half price' },
  5: { key: 'flyovers', text: 'Flyovers' },
  6: { key: 'express', text: 'Express engines' },
  7: { key: 'tunnels', text: 'Tunnelling: mountains and peaks 45% off' },
};
function threshold(level) { // passengers needed to reach level+1
  const t = [0, 400, 1300, 3000, 6000, 10500, 17000, 26000, 38000, 55000, 78000];
  return level < t.length ? t[level] : Math.round(t[t.length - 1] * 1.45 ** (level - t.length + 1));
}

const GOALS = [
  { id: 'rs2', text: 'Build rail stations in two cities', test: g => g.stations.filter(s => s.kind === 'rail').length >= 2 },
  { id: 'rline', text: 'Join them with track and open a rail line', test: g => g.lines.some(l => l.kind === 'rail') },
  { id: 'mline', text: 'Open a metro line inside a city', test: g => g.lines.some(l => l.kind === 'metro') },
  { id: 'feed', text: 'Put a metro stop next to a rail station', test: g => g.stations.some(s => s.kind === 'rail' && s.fed > 0) },
  { id: 'pax', text: 'Deliver 300 passengers', test: g => g.paxTotal >= 300 },
  { id: 'junction', text: 'Branch the railway: build a junction', test: g => g.rail.clusters.length > 0 },
  { id: 'signal', text: 'Upgrade a junction to signalled', test: g => g.rail.clusters.some(c => c.level >= 1) || g.metro.clusters.some(c => c.level >= 1) },
  { id: 'lvl3', text: 'Reach territory level 3', test: g => g.level >= 3 },
  { id: 'r3', text: 'Run three rail lines', test: g => g.lines.filter(l => l.kind === 'rail').length >= 3 },
  { id: 'lvl6', text: 'Reach territory level 6', test: g => g.level >= 6 },
];

const COMPASS = ['East', 'South-east', 'South', 'South-west', 'West', 'North-west', 'North', 'North-east'];

class Game {
  constructor(seed) {
    this.seed = seed;
    this.world = generateWorld(seed);
    this.stationAt = { rail: new Int16Array(W * H).fill(-1), metro: new Int16Array(W * H).fill(-1) };
    this.rail = new Network(this.world, 'rail', t => this.stationAt.rail[t] >= 0);
    this.metro = new Network(this.world, 'metro', t => this.stationAt.metro[t] >= 0);
    this.stations = [];
    this.money = 10000;
    this.paxTotal = 0;
    this.level = 1;
    this.time = 0;
    this.lines = [];
    this.trains = [];
    this.nextLine = 1;
    this.nextStation = 1;
    this.edgeUse = { rail: new Map(), metro: new Map() };
    this.ledger = new Float32Array(60 * 2);
    this.goalsDone = {};
    this.events = [];
    this.bounds = boundsForLevel(1);
    this.listeners = {};
  }
  on(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
  emit(ev, a) { (this.listeners[ev] || []).forEach(f => f(a)); }
  net(kind) { return kind === 'metro' ? this.metro : this.rail; }

  get tech() {
    const t = {};
    for (const [lv, u] of Object.entries(UNLOCKS)) if (this.level >= +lv) t[u.key] = true;
    return t;
  }
  get day() { return Math.floor(this.time / DAY) + 1; }
  inBounds(t) { return this.rail.inBounds(t, this.bounds); }
  // Where each kind of track may go. Metro stays under one city.
  allowFor(kind, from) {
    if (kind === 'rail') return t => this.inBounds(t);
    const c = this.world.cityAt[from];
    return t => c >= 0 && this.world.cityAt[t] === c && this.inBounds(t);
  }

  // Running income and costs go in the per-minute ledger; capital (building, buying, refunds) doesn't.
  book(amount, capital) {
    this.money += amount;
    if (capital) return;
    const s = Math.floor(this.time) % 60;
    if (amount > 0) this.ledger[s * 2] += amount; else this.ledger[s * 2 + 1] -= amount;
  }
  perMinute() {
    let inc = 0, exp = 0;
    for (let i = 0; i < 60; i++) { inc += this.ledger[i * 2]; exp += this.ledger[i * 2 + 1]; }
    return { inc, exp, net: inc - exp };
  }
  upkeepRate() {
    let r = this.rail.edges * 0.004 + this.metro.edges * 0.003 + this.stations.length * 0.05;
    for (const L of this.lines) r += L.trains.length * KIND[L.kind].upkeep * (1 + 0.2 * (L.carriages - 1)) * (L.express ? 1.5 : 1);
    for (const n of [this.rail, this.metro]) for (const c of n.clusters) r += JLEVEL[c.level].upkeep * c.tiles.length;
    return r;
  }

  // ---------- Track ----------
  build(kind, quote) {
    if (!quote.ok || !quote.edges.length) return 'nothing';
    if (quote.cost > this.money) return 'money';
    const n = this.net(kind);
    for (const e of quote.edges) n.add(e.a, e.d);
    this.book(-quote.cost, true);
    this.trackChanged(kind);
    return 'ok';
  }
  // Remove a station (if no line uses it) or else all track of this kind touching tile t.
  bulldoze(kind, t) {
    const sid = this.stationAt[kind][t];
    if (sid >= 0) {
      const s = this.station(sid);
      const L = this.lines.find(l => l.stops.includes(sid));
      if (L) return { ok: false, why: 'line', line: L };
      this.stations.splice(this.stations.indexOf(s), 1);
      this.stationAt[kind][t] = -1;
      const refund = Math.round(KIND[kind].station * 0.5);
      this.book(refund, true);
      this.trackChanged(kind);
      this.linesChanged();
      return { ok: true, refund, station: s };
    }
    const n = this.net(kind), use = this.edgeUse[kind];
    if (!n.mask[t]) return { ok: false, why: 'none' };
    for (let d = 0; d < 8; d++) {
      if (!n.has(t, d)) continue;
      const k = Network.key(t, d, n.nb(t, d));
      if (use.has(k)) return { ok: false, why: 'line', line: this.lines.find(l => l.id === use.get(k)[0]) };
    }
    let refund = 0;
    for (let d = 0; d < 8; d++) if (n.has(t, d)) { refund += n.edgeCost(t, d, this.tech) * 0.4; n.remove(t, d); }
    n.jl[t] = 0;
    this.book(Math.round(refund), true);
    this.trackChanged(kind);
    return { ok: true, refund: Math.round(refund) };
  }
  trackChanged(kind) {
    const n = this.net(kind);
    const old = new Map(n.clusters.map(c => [Math.min(...c.tiles), c]));
    n.rebuildClusters();
    for (const c of n.clusters) {
      const o = old.get(Math.min(...c.tiles));
      if (o) { c.passes = o.passes; c.clearUntil = o.clearUntil; }
    }
    for (const tr of this.trains) {
      if (tr.line.kind !== kind) continue;
      const c = n.cluster[tr.line.path[Math.round(tr.pos)]];
      tr.held = c;
      if (c >= 0) n.clusters[c].holders.add(tr);
    }
  }
  upgradeCluster(kind, c) {
    const next = c.level + 1;
    if (next >= JLEVEL.length) return 'max';
    const J = JLEVEL[next];
    if (this.level < J.unlock) return 'locked';
    const cost = J.cost * c.tiles.length;
    if (cost > this.money) return 'money';
    const n = this.net(kind);
    for (const t of c.tiles) n.jl[t] = Math.max(n.jl[t], next);
    this.book(-cost, true);
    this.trackChanged(kind);
    return 'ok';
  }

  // ---------- Stations ----------
  station(id) { return this.stations.find(s => s.id === id); }
  canStation(kind, t) {
    const c = this.world.cityAt[t];
    if (t < 0 || c < 0) return kind === 'rail' ? 'Rail stations go inside a city.' : 'Metro stations go inside a city.';
    if (!this.inBounds(t)) return 'That land has not been surveyed yet.';
    if (this.stationAt[kind][t] >= 0) return 'There is already a station here.';
    if (kind === 'rail' && this.stations.some(s => s.kind === 'rail' && s.city === c)) return 'This city already has its rail station.';
    if (KIND[kind].station > this.money) return 'Not enough money.';
    return null;
  }
  placeStation(kind, t, opts = {}) {
    const why = opts.free ? null : this.canStation(kind, t);
    if (why) return { ok: false, why };
    const city = this.world.cities[this.world.cityAt[t]];
    const s = { id: opts.id || this.nextStation++, kind, t, x: t % W, y: (t / W) | 0, city: city.id, waiting: opts.waiting || 0, cover: 0, walk: 0, fed: 0, reach: 0, onLine: false };
    s.name = kind === 'rail' ? city.name + ' Central' : this.metroName(city, s);
    this.stations.push(s);
    this.stationAt[kind][t] = s.id;
    if (!opts.free) this.book(-KIND[kind].station, true);
    this.trackChanged(kind);
    this.linesChanged();
    return { ok: true, station: s };
  }
  metroName(city, s) {
    const dx = s.x - city.x, dy = s.y - city.y;
    let base = Math.hypot(dx, dy) < 1.5 ? 'Centre' : COMPASS[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
    const taken = new Set(this.stations.filter(o => o.kind === 'metro' && o.city === city.id).map(o => o.name));
    let name = city.name + ' ' + base, k = 2;
    while (taken.has(name)) name = `${city.name} ${base} ${k++}`;
    return name;
  }

  // ---------- Lines ----------
  planLine(kind, stops) {
    const path = [], n = this.net(kind);
    for (let i = 1; i < stops.length; i++) {
      const seg = n.route(this.station(stops[i - 1]).t, this.station(stops[i]).t);
      if (!seg) return null;
      if (path.length) seg.shift();
      path.push(...seg);
    }
    return path;
  }
  makeLine(kind, stops, path, extra = {}) {
    const usedColors = new Set(this.lines.map(l => l.color));
    const color = extra.color || LINE_COLORS.find(c => !usedColors.has(c)) || LINE_COLORS[this.nextLine % LINE_COLORS.length];
    const L = {
      id: extra.id || this.nextLine++, kind, color, stops: stops.slice(), path,
      carriages: extra.carriages ?? 1, express: !!extra.express, trains: [], earned: extra.earned || 0, carried: extra.carried || 0,
    };
    this.indexLine(L);
    return L;
  }
  indexLine(L) {
    const P = L.path, at = this.stationAt[L.kind];
    L.cum = new Float32Array(P.length);
    for (let i = 1; i < P.length; i++) L.cum[i] = L.cum[i - 1] + Math.hypot(P[i] % W - P[i - 1] % W, ((P[i] / W) | 0) - ((P[i - 1] / W) | 0));
    L.stopAt = new Set();
    let j = 0;
    for (let i = 0; i < P.length && j < L.stops.length; i++) if (at[P[i]] === L.stops[j]) { L.stopAt.add(i); j++; }
    L.stopAt.add(0); L.stopAt.add(P.length - 1);
  }
  openLine(kind, stops) {
    if (stops.length < 2) return { ok: false, why: 'Pick at least two stations.' };
    const path = this.planLine(kind, stops);
    if (!path) return { ok: false, why: 'Those stations are not joined by track yet.' };
    if (KIND[kind].train > this.money) return { ok: false, why: 'Not enough money for a train.' };
    const L = this.makeLine(kind, stops, path);
    this.lines.push(L);
    this.addTrain(L);
    this.linesChanged();
    return { ok: true, line: L };
  }
  // Change a line's stops (add cities at either end, or in between); trains restart on the new route.
  editLine(L, stops) {
    if (stops.length < 2) return { ok: false, why: 'A line needs at least two stations.' };
    if (!this.planLine(L.kind, stops)) return { ok: false, why: 'Those stations are not all joined by track.' };
    L.stops = stops.slice();
    this.reroute(L);
    return { ok: true, line: L };
  }
  addTrain(L, free) {
    if (!free) {
      if (KIND[L.kind].train > this.money) return false;
      this.book(-KIND[L.kind].train, true);
    }
    const tr = { line: L, pos: 0, dir: 1, state: 'dwell', timer: 0.5 + L.trains.length * 2.2, load: 0, boardCum: 0, held: -1, waited: 0, wantTile: -1 };
    L.trains.push(tr);
    this.trains.push(tr);
    return true;
  }
  removeTrain(L) {
    if (L.trains.length <= 1) return false;
    this.dropTrain(L.trains.pop());
    this.book(Math.round(KIND[L.kind].train * 0.5), true);
    return true;
  }
  dropTrain(tr) {
    this.trains.splice(this.trains.indexOf(tr), 1);
    for (const c of this.net(tr.line.kind).clusters) {
      c.holders.delete(tr);
      const q = c.queue.indexOf(tr);
      if (q >= 0) c.queue.splice(q, 1);
    }
  }
  closeLine(L) {
    const K = KIND[L.kind];
    let refund = L.trains.length * (K.train + (L.carriages - 1) * K.carriage) * 0.5;
    for (const tr of L.trains) this.dropTrain(tr);
    L.trains = [];
    this.lines.splice(this.lines.indexOf(L), 1);
    this.book(Math.round(refund), true);
    this.linesChanged();
    return Math.round(refund);
  }
  addCarriage(L) {
    if (!this.tech.carriages) return 'locked';
    if (L.carriages >= MAX_CARRIAGES) return 'max';
    const cost = KIND[L.kind].carriage * L.trains.length;
    if (cost > this.money) return 'money';
    L.carriages++;
    this.book(-cost, true);
    return 'ok';
  }
  makeExpress(L) {
    if (!this.tech.express) return 'locked';
    if (L.express) return 'max';
    if (EXPRESS_PRICE > this.money) return 'money';
    L.express = true;
    this.book(-EXPRESS_PRICE, true);
    return 'ok';
  }
  reroute(L) {
    const path = this.planLine(L.kind, L.stops);
    if (!path) return false;
    L.path = path;
    this.indexLine(L);
    const n = this.net(L.kind);
    L.trains.forEach((tr, i) => {
      if (tr.held >= 0 && n.clusters[tr.held]) n.clusters[tr.held].holders.delete(tr);
      Object.assign(tr, { pos: 0, dir: 1, state: 'dwell', timer: 0.5 + i * 2.2, load: 0, boardCum: 0, held: -1 });
    });
    for (const c of n.clusters) c.queue = c.queue.filter(t => t.line !== L);
    this.linesChanged();
    return true;
  }
  capacity(L) { const K = KIND[L.kind]; return K.seats + (L.carriages - 1) * K.perCar; }

  // Recompute line edge use, catchments and how metro feeds the railway.
  linesChanged() {
    for (const kind of ['rail', 'metro']) this.edgeUse[kind].clear();
    for (const L of this.lines) {
      const use = this.edgeUse[L.kind];
      for (let i = 1; i < L.path.length; i++) {
        const a = L.path[i - 1], b = L.path[i];
        const k = Network.key(a, dirOf(b % W - a % W, ((b / W) | 0) - ((a / W) | 0)), b);
        const arr = use.get(k) || [];
        if (!arr.includes(L.id)) arr.push(L.id);
        use.set(k, arr);
      }
    }
    for (const s of this.stations) { s.onLine = false; s.cover = 0; s.walk = 0; s.fed = 0; s.reach = 0; s.feeds = []; }
    for (const L of this.lines) for (const id of L.stops) { const s = this.station(id); if (s) s.onLine = true; }
    const cities = this.world.cities;
    // Metro catchments: residents within reach of a served stop, shared between overlapping stops.
    const share = new Map();
    const metroOn = this.stations.filter(s => s.kind === 'metro' && s.onLine);
    const tilesNear = (s, r) => cities[s.city].tiles.filter(t => Math.max(Math.abs(t % W - s.x), Math.abs(((t / W) | 0) - s.y)) <= r);
    for (const s of metroOn) for (const t of tilesNear(s, METRO_REACH)) share.set(t, (share.get(t) || 0) + 1);
    for (const s of metroOn) for (const t of tilesNear(s, METRO_REACH)) s.cover += cities[s.city].frac.get(t) / share.get(t);
    // Metro systems: stops joined by metro lines.
    const parent = new Map();
    const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const union = (a, b) => { parent.has(a) || parent.set(a, a); parent.has(b) || parent.set(b, b); parent.set(find(a), find(b)); };
    for (const L of this.lines) for (let i = 0; i < L.stops.length; i++) union(L.stops[0], L.stops[i]);
    const sysCover = new Map();
    for (const s of metroOn) sysCover.set(find(s.id), (sysCover.get(find(s.id)) || 0) + s.cover);
    // Rail stations: people who walk in, plus people the metro brings to an interchange next door.
    for (const r of this.stations.filter(s => s.kind === 'rail')) {
      for (const t of tilesNear(r, WALK)) r.walk += cities[r.city].frac.get(t);
      const systems = new Set();
      for (const m of metroOn) if (m.city === r.city && Math.max(Math.abs(m.x - r.x), Math.abs(m.y - r.y)) <= 1) { systems.add(find(m.id)); r.feeds.push(m.id); }
      for (const sys of systems) r.fed += sysCover.get(sys) || 0;
      r.cover = Math.min(1, r.walk + r.fed);
    }
    // Reach: rail stations joined by rail lines.
    const size = new Map();
    for (const s of this.stations) if (s.kind === 'rail' && s.onLine) size.set(find(s.id), (size.get(find(s.id)) || 0) + 1);
    for (const s of this.stations) if (s.kind === 'rail' && s.onLine) s.reach = size.get(find(s.id));
    this.emit('lines');
  }
  rates(s) {
    const pop = this.world.cities[s.city].pop;
    if (!s.onLine) return { rate: 0, cap: 0 };
    if (s.kind === 'metro') return { rate: pop * s.cover / 700, cap: 30 + pop * s.cover / 4 };
    return { rate: pop * s.cover / 420 * (1 + 0.2 * Math.max(0, s.reach - 2)), cap: 40 + pop * s.cover / 3 };
  }

  // ---------- Simulation ----------
  tick(dt) {
    this.time += dt;
    const sec = Math.floor(this.time);
    if (sec !== this._sec) { this._sec = sec; const s = sec % 60; this.ledger[s * 2] = 0; this.ledger[s * 2 + 1] = 0; }
    this.book(-this.upkeepRate() * dt);
    for (const s of this.stations) {
      if (!s.onLine) { s.waiting = Math.max(0, s.waiting - dt); continue; }
      const { rate, cap } = this.rates(s);
      s.waiting = Math.min(cap, s.waiting + rate * dt);
    }
    const decay = Math.pow(0.96, dt);
    for (const n of [this.rail, this.metro]) for (const c of n.clusters) for (const t of c.tiles) n.wait[t] *= decay;
    for (const tr of this.trains) this.stepTrain(tr, dt);
    // Cities grow with their economy: fares earned there recently drive steady growth, and
    // a city expands onto new tiles as its population passes each size step.
    this._growT = (this._growT || 0) + dt;
    if (this._growT >= 1) {
      const k = this._growT; this._growT = 0;
      let grew = [];
      for (const c of this.world.cities) {
        const econ = c.econ || 0;
        c.econ = econ * Math.pow(0.97, k);
        c.trade = econ / 33; // roughly fares per second over the last half minute
        if (econ > 0) c.pop = Math.min(40000, c.pop * (1 + Math.min(0.0015, c.trade / 40000) * k));
        const added = growCity(this.world, c);
        if (added.length) { grew.push(...added); this.emit('grow', { city: c, tiles: added }); }
      }
      if (grew.length) this.linesChanged();
    }
    while (this.paxTotal >= threshold(this.level)) this.levelUp();
  }
  levelUp() {
    this.level++;
    const grant = 1500 + 500 * this.level;
    this.book(grant, true);
    const prev = this.bounds;
    this.bounds = boundsForLevel(this.level);
    this.emit('level', { level: this.level, unlock: UNLOCKS[this.level], grant, prev });
  }
  tryEnter(tr, t) {
    const net = this.net(tr.line.kind), c = net.cluster[t];
    if (c === tr.held) return true;
    if (c >= 0) {
      const cl = net.clusters[c], J = JLEVEL[cl.level];
      let qi = cl.queue.indexOf(tr);
      if (qi < 0) { cl.queue.push(tr); qi = cl.queue.length - 1; }
      if (cl.holders.size >= J.cap || this.time < cl.clearUntil || qi >= J.cap - cl.holders.size) return false;
      cl.queue.splice(qi, 1);
      cl.holders.add(tr);
    }
    if (tr.held >= 0) {
      const old = net.clusters[tr.held];
      if (old) { old.holders.delete(tr); old.clearUntil = this.time + JLEVEL[old.level].clear; old.passes++; }
    }
    tr.held = c;
    return true;
  }
  stepTrain(tr, dt) {
    const L = tr.line, P = L.path, n = P.length, net = this.net(L.kind);
    if (n < 2) return;
    if (tr.state === 'dwell') {
      tr.timer -= dt;
      if (tr.timer > 0) return;
      dt = -tr.timer; tr.state = 'move';
    }
    if (tr.state === 'wait') {
      if (!this.tryEnter(tr, tr.wantTile)) { net.wait[tr.wantTile] += dt; tr.waited += dt; return; }
      tr.state = 'move';
    }
    let budget = dt, guard = 0;
    const K = KIND[L.kind], base = L.express ? K.express : K.speed;
    while (budget > 1e-6 && guard++ < 64) {
      const pos = tr.pos, dir = tr.dir;
      const nb = dir > 0 ? (Math.floor(pos * 2 + 1e-6) + 1) / 2 : (Math.ceil(pos * 2 - 1e-6) - 1) / 2;
      const seg = dir > 0 ? Math.floor(pos + 1e-6) : Math.ceil(pos - 1e-6) - 1;
      if (seg < 0 || seg >= n - 1) { tr.dir = -dir; continue; }
      const segLen = L.cum[seg + 1] - L.cum[seg];
      const cl = net.cluster[P[Math.round(pos)]];
      const speed = base * (cl >= 0 ? JLEVEL[net.clusters[cl].level].speed : 1);
      const maxMove = speed * budget / segLen;
      const dist = Math.abs(nb - pos);
      if (maxMove < dist) { tr.pos += dir * maxMove; break; }
      budget -= dist * segLen / speed;
      if (Number.isInteger(nb)) {
        tr.pos = nb;
        if (L.stopAt.has(nb)) { this.arrive(tr, nb); break; }
      } else {
        const t = P[nb + dir * 0.5];
        if (!this.tryEnter(tr, t)) {
          tr.pos = nb - dir * 0.002; tr.state = 'wait'; tr.wantTile = t;
          net.wait[t] += budget; tr.waited += budget;
          break;
        }
        tr.pos = nb + dir * 0.002;
      }
    }
  }
  arrive(tr, k) {
    const L = tr.line, s = this.station(this.stationAt[L.kind][L.path[k]]);
    if (tr.load > 0 && s) {
      const d = Math.abs(L.cum[k] - tr.boardCum);
      const rev = Math.round(tr.load * d * KIND[L.kind].fare);
      this.book(rev);
      L.earned += rev; L.carried += tr.load;
      this.paxTotal += tr.load;
      const city = this.world.cities[s.city];
      city.pop = Math.min(40000, city.pop + tr.load * (L.kind === 'rail' ? 0.45 : 0.15));
      city.econ = (city.econ || 0) + rev;
      city.got += tr.load;
      this.events.push({ x: s.x, y: s.y, text: '+$' + rev, t: 0, kind: L.kind });
    }
    tr.load = 0;
    if (k >= L.path.length - 1) tr.dir = -1; else if (k <= 0) tr.dir = 1;
    if (s) {
      const take = Math.min(this.capacity(L), Math.floor(s.waiting));
      s.waiting -= take;
      tr.load = take;
    }
    tr.boardCum = L.cum[k];
    tr.state = 'dwell';
    tr.timer = 0.8 + tr.load * 0.015;
  }

  goals() {
    for (const g of GOALS) if (!this.goalsDone[g.id] && g.test(this)) { this.goalsDone[g.id] = true; this.emit('goal', g); }
    return GOALS.map(g => ({ ...g, done: !!this.goalsDone[g.id] }));
  }

  // ---------- Save / load ----------
  serialize() {
    const pack = n => { const e = [], j = []; for (let t = 0; t < W * H; t++) { if (n.mask[t]) e.push(t, n.mask[t]); if (n.jl[t]) j.push(t, n.jl[t]); } return { e, j }; };
    return {
      v: 3, seed: this.seed, money: Math.round(this.money), pax: this.paxTotal, level: this.level, time: Math.round(this.time),
      nextLine: this.nextLine, nextStation: this.nextStation, goals: this.goalsDone, rail: pack(this.rail), metro: pack(this.metro),
      cities: this.world.cities.map(c => [Math.round(c.pop), c.got]),
      stations: this.stations.map(s => [s.id, s.kind, s.t, Math.round(s.waiting)]),
      lines: this.lines.map(L => ({ id: L.id, kind: L.kind, color: L.color, stops: L.stops, path: L.path, carriages: L.carriages, express: L.express, trains: L.trains.length, earned: Math.round(L.earned), carried: L.carried })),
    };
  }
  static load(s) {
    const g = new Game(s.seed);
    Object.assign(g, { money: s.money, paxTotal: s.pax, level: s.level, time: s.time, nextLine: s.nextLine, nextStation: s.nextStation, goalsDone: s.goals || {} });
    g.bounds = boundsForLevel(g.level);
    for (const kind of ['rail', 'metro']) {
      const n = g.net(kind), d = s[kind];
      for (let i = 0; i < d.e.length; i += 2) n.mask[d.e[i]] = d.e[i + 1];
      let e = 0;
      for (let t = 0; t < W * H; t++) if (n.mask[t]) e += n.degree(t);
      n.edges = e / 2;
      for (let i = 0; i < d.j.length; i += 2) n.jl[d.j[i]] = d.j[i + 1];
    }
    s.cities.forEach((c, i) => { const ct = g.world.cities[i]; if (ct) { ct.pop = c[0]; ct.got = c[1] || 0; growCity(g.world, ct); } });
    for (const [id, kind, t, waiting] of s.stations) g.placeStation(kind, t, { free: true, id, waiting });
    for (const l of s.lines) {
      const L = g.makeLine(l.kind, l.stops, l.path, l);
      g.lines.push(L);
      for (let i = 0; i < l.trains; i++) g.addTrain(L, true);
    }
    g.rail.rebuildClusters(); g.metro.rebuildClusters();
    g.linesChanged();
    return g;
  }
}
