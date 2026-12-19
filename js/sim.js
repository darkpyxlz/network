// Game state, economy, lines, trains, territory levels, save and load.
'use strict';

const LINE_COLORS = ['#e5372c', '#1f64e0', '#f29a00', '#109e57', '#8a3fc4', '#e2559b', '#00a0b0', '#7a5230', '#5b6b00', '#c43c00'];
const PRICE = { train: 1200, carriage: 500, express: 2000 };
const FARE = 0.28;           // $ per passenger per tile travelled
const BASE_SPEED = 2.4;       // tiles per second
const EXPRESS_SPEED = 3.5;
const DAY = 10;               // game seconds per day
const MAX_CARRIAGES = 5;

// Unlocks by territory level. Level 1 is the start.
const UNLOCKS = {
  2: { key: 'signals', text: 'Signalled junctions' },
  3: { key: 'carriages', text: 'Extra carriages' },
  4: { key: 'bridges', text: 'Bridge engineering: water half price' },
  5: { key: 'flyovers', text: 'Flyovers' },
  6: { key: 'express', text: 'Express engines' },
  7: { key: 'tunnels', text: 'Tunnelling: mountains and peaks 45% off' },
};
function threshold(level) { // passengers needed to reach level+1
  const t = [0, 400, 1200, 2800, 5500, 9500, 15500, 24000, 36000, 52000, 75000];
  return level < t.length ? t[level] : Math.round(t[t.length - 1] * 1.45 ** (level - t.length + 1));
}

const GOALS = [
  { id: 'track', text: 'Lay track between two towns', test: g => g.lines.length > 0 || g.anyConnected },
  { id: 'line', text: 'Open a line with a train on it', test: g => g.lines.length > 0 },
  { id: 'pax', text: 'Deliver 100 passengers', test: g => g.paxTotal >= 100 },
  { id: 'junction', text: 'Branch a line: build a junction', test: g => g.net.clusters.length > 0 },
  { id: 'signal', text: 'Upgrade a junction to signalled', test: g => g.net.clusters.some(c => c.level >= 1) },
  { id: 'lvl3', text: 'Reach territory level 3', test: g => g.level >= 3 },
  { id: 'lines4', text: 'Run four lines at once', test: g => g.lines.length >= 4 },
  { id: 'lvl6', text: 'Reach territory level 6', test: g => g.level >= 6 },
];

class Game {
  constructor(seed) {
    this.seed = seed;
    this.world = generateWorld(seed);
    this.net = new Network(this.world);
    this.money = 6000;
    this.paxTotal = 0;
    this.level = 1;
    this.time = 0;
    this.lines = [];
    this.trains = [];
    this.nextLine = 1;
    this.edgeUse = new Map(); // edge key -> [line ids]
    this.ledger = new Float32Array(60 * 2); // per game-second income / expense ring
    this.goalsDone = {};
    this.anyConnected = false;
    this.events = []; // floating texts for the renderer
    this.bounds = boundsForLevel(1);
    this.listeners = {};
  }
  on(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
  emit(ev, a) { (this.listeners[ev] || []).forEach(f => f(a)); }

  get tech() {
    const t = {};
    for (const [lv, u] of Object.entries(UNLOCKS)) if (this.level >= +lv) t[u.key] = true;
    return t;
  }
  get day() { return Math.floor(this.time / DAY) + 1; }

  book(amount) {
    this.money += amount;
    const s = Math.floor(this.time) % 60;
    if (amount > 0) this.ledger[s * 2] += amount; else this.ledger[s * 2 + 1] -= amount;
  }
  perMinute() {
    let inc = 0, exp = 0;
    for (let i = 0; i < 60; i++) { inc += this.ledger[i * 2]; exp += this.ledger[i * 2 + 1]; }
    return { inc, exp, net: inc - exp };
  }
  upkeepRate() {
    let r = this.net.edges * 0.004;
    for (const L of this.lines) r += L.trains.length * (1.1 + 0.25 * L.carriages) * (L.express ? 1.5 : 1);
    for (const c of this.net.clusters) r += JLEVEL[c.level].upkeep * c.tiles.length;
    return r;
  }

  // ---------- Track ----------
  build(quote) {
    if (!quote.ok || !quote.edges.length) return 'nothing';
    if (quote.cost > this.money) return 'money';
    for (const e of quote.edges) this.net.add(e.a, e.d);
    this.book(-quote.cost);
    this.trackChanged();
    return 'ok';
  }
  // Remove all track touching tile t unless a line runs on it.
  bulldoze(t) {
    const n = this.net;
    if (!n.mask[t]) return { ok: false, why: 'none' };
    for (let d = 0; d < 8; d++) {
      if (!n.has(t, d)) continue;
      const b = n.nb(t, d), k = Network.key(t, d, b);
      if (this.edgeUse.has(k)) {
        const L = this.lines.find(l => l.id === this.edgeUse.get(k)[0]);
        return { ok: false, why: 'line', line: L };
      }
    }
    let refund = 0;
    for (let d = 0; d < 8; d++) if (n.has(t, d)) { refund += n.edgeCost(t, d, this.tech) * 0.4; n.remove(t, d); }
    n.jl[t] = 0;
    this.book(Math.round(refund));
    this.trackChanged();
    return { ok: true, refund: Math.round(refund) };
  }
  trackChanged() {
    const old = new Map(this.net.clusters.map(c => [Math.min(...c.tiles), c]));
    this.net.rebuildClusters();
    for (const c of this.net.clusters) { // keep stats for junctions that still exist
      const o = old.get(Math.min(...c.tiles));
      if (o) { c.passes = o.passes; c.clearUntil = o.clearUntil; }
    }
    // Re-seat trains in the new cluster table.
    for (const tr of this.trains) {
      const c = this.net.cluster[tr.line.path[Math.round(tr.pos)]];
      tr.held = c;
      if (c >= 0) this.net.clusters[c].holders.add(tr);
    }
    this.checkConnected();
  }
  checkConnected() {
    if (this.anyConnected) return;
    const n = this.net, seen = new Int32Array(W * H).fill(-1);
    for (const c of this.world.cities) {
      if (!n.mask[c.t] || seen[c.t] >= 0) continue;
      const stack = [c.t]; seen[c.t] = c.id;
      while (stack.length) {
        const u = stack.pop();
        for (let d = 0; d < 8; d++) {
          if (!n.has(u, d)) continue;
          const v = n.nb(u, d);
          if (seen[v] >= 0) continue;
          seen[v] = c.id;
          if (this.world.cityAt[v] >= 0) { this.anyConnected = true; return; }
          stack.push(v);
        }
      }
    }
  }
  upgradeCluster(c) {
    const next = c.level + 1;
    if (next >= JLEVEL.length) return 'max';
    const J = JLEVEL[next];
    if (this.level < J.unlock) return 'locked';
    const cost = J.cost * c.tiles.length;
    if (cost > this.money) return 'money';
    for (const t of c.tiles) this.net.jl[t] = Math.max(this.net.jl[t], next);
    this.book(-cost);
    this.trackChanged();
    return 'ok';
  }

  // ---------- Lines ----------
  planLine(stops) {
    const path = [];
    for (let i = 1; i < stops.length; i++) {
      const seg = this.net.route(this.world.cities[stops[i - 1]].t, this.world.cities[stops[i]].t);
      if (!seg) return null;
      if (path.length) seg.shift();
      path.push(...seg);
    }
    return path;
  }
  makeLine(stops, path, extra = {}) {
    const usedColors = new Set(this.lines.map(l => l.color));
    const color = extra.color || LINE_COLORS.find(c => !usedColors.has(c)) || LINE_COLORS[this.nextLine % LINE_COLORS.length];
    const L = {
      id: extra.id || this.nextLine++, color, stops: stops.slice(), path,
      carriages: extra.carriages ?? 1, express: !!extra.express, trains: [], earned: extra.earned || 0, carried: extra.carried || 0,
      recent: 0,
    };
    this.indexLine(L);
    return L;
  }
  indexLine(L) {
    const P = L.path, cityAt = this.world.cityAt;
    L.cum = new Float32Array(P.length);
    for (let i = 1; i < P.length; i++) {
      const dx = P[i] % W - P[i - 1] % W, dy = ((P[i] / W) | 0) - ((P[i - 1] / W) | 0);
      L.cum[i] = L.cum[i - 1] + Math.hypot(dx, dy);
    }
    // Stop indices: the first visit to each stop in order along the path.
    L.stopAt = new Set();
    let j = 0;
    for (let i = 0; i < P.length && j < L.stops.length; i++) {
      if (cityAt[P[i]] === L.stops[j]) { L.stopAt.add(i); j++; }
    }
    L.stopAt.add(0); L.stopAt.add(P.length - 1);
  }
  openLine(stops) {
    if (stops.length < 2) return { ok: false, why: 'Pick at least two towns.' };
    const path = this.planLine(stops);
    if (!path) return { ok: false, why: 'Those towns are not joined by track yet.' };
    if (PRICE.train > this.money) return { ok: false, why: 'Not enough money for a train.' };
    const L = this.makeLine(stops, path);
    this.lines.push(L);
    this.addTrain(L);
    this.linesChanged();
    return { ok: true, line: L };
  }
  addTrain(L, free) {
    if (!free) {
      if (PRICE.train > this.money) return false;
      this.book(-PRICE.train);
    }
    const tr = { line: L, pos: 0, dir: 1, state: 'dwell', timer: 0.5 + L.trains.length * 2.2, load: 0, boardCum: 0, held: -1, waited: 0, wantTile: -1 };
    L.trains.push(tr);
    this.trains.push(tr);
    return true;
  }
  removeTrain(L) {
    if (L.trains.length <= 1) return false;
    const tr = L.trains.pop();
    this.dropTrain(tr);
    this.book(Math.round(PRICE.train * 0.5));
    return true;
  }
  dropTrain(tr) {
    this.trains.splice(this.trains.indexOf(tr), 1);
    for (const c of this.net.clusters) {
      c.holders.delete(tr);
      const q = c.queue.indexOf(tr);
      if (q >= 0) c.queue.splice(q, 1);
    }
  }
  closeLine(L) {
    let refund = 0;
    for (const tr of L.trains) { this.dropTrain(tr); refund += PRICE.train * 0.5; }
    refund += (L.carriages - 1) * PRICE.carriage * 0.5 * L.trains.length;
    L.trains = [];
    this.lines.splice(this.lines.indexOf(L), 1);
    this.book(Math.round(refund));
    this.linesChanged();
    return Math.round(refund);
  }
  addCarriage(L) {
    if (!this.tech.carriages) return 'locked';
    if (L.carriages >= MAX_CARRIAGES) return 'max';
    const cost = PRICE.carriage * L.trains.length;
    if (cost > this.money) return 'money';
    L.carriages++;
    this.book(-cost);
    return 'ok';
  }
  makeExpress(L) {
    if (!this.tech.express) return 'locked';
    if (L.express) return 'max';
    if (PRICE.express > this.money) return 'money';
    L.express = true;
    this.book(-PRICE.express);
    return 'ok';
  }
  reroute(L) {
    const path = this.planLine(L.stops);
    if (!path) return false;
    L.path = path;
    this.indexLine(L);
    L.trains.forEach((tr, i) => {
      if (tr.held >= 0 && this.net.clusters[tr.held]) this.net.clusters[tr.held].holders.delete(tr);
      Object.assign(tr, { pos: 0, dir: 1, state: 'dwell', timer: 0.5 + i * 2.2, load: 0, boardCum: 0, held: -1 });
    });
    for (const c of this.net.clusters) c.queue = c.queue.filter(t => t.line !== L);
    this.linesChanged();
    return true;
  }
  capacity(L) { return 24 + (L.carriages - 1) * 18; }
  linesChanged() {
    this.edgeUse.clear();
    const n = this.net;
    for (const L of this.lines) {
      for (let i = 1; i < L.path.length; i++) {
        const a = L.path[i - 1], b = L.path[i];
        const d = dirOf(b % W - a % W, ((b / W) | 0) - ((a / W) | 0));
        const k = Network.key(a, d, b);
        const arr = this.edgeUse.get(k) || [];
        if (!arr.includes(L.id)) arr.push(L.id);
        this.edgeUse.set(k, arr);
      }
    }
    // Which towns are served, and how many towns each can reach via lines (network effect).
    const cities = this.world.cities;
    const parent = new Map();
    const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    for (const c of cities) { c.served = 0; c.reach = 0; }
    for (const L of this.lines) for (const s of L.stops) { cities[s].served++; if (!parent.has(s)) parent.set(s, s); }
    for (const L of this.lines) for (let i = 1; i < L.stops.length; i++) parent.set(find(L.stops[i]), find(L.stops[0]));
    const size = new Map();
    for (const s of parent.keys()) size.set(find(s), (size.get(find(s)) || 0) + 1);
    for (const s of parent.keys()) cities[s].reach = size.get(find(s));
    this.emit('lines');
  }

  // ---------- Simulation ----------
  tick(dt) {
    this.time += dt;
    const sec = Math.floor(this.time);
    if (sec !== this._sec) { // clear the ledger slot we're entering
      this._sec = sec;
      const s = sec % 60;
      this.ledger[s * 2] = 0; this.ledger[s * 2 + 1] = 0;
    }
    this.book(-this.upkeepRate() * dt);
    // Towns on lines generate passengers.
    for (const c of this.world.cities) {
      if (!c.served) { c.waiting = Math.max(0, c.waiting - dt); continue; }
      const rate = c.pop / 900 * (1 + 0.15 * Math.max(0, c.reach - 2));
      c.waiting = Math.min(40 + c.pop / 7, c.waiting + rate * dt);
    }
    const decay = Math.pow(0.96, dt);
    const wait = this.net.wait;
    for (const c of this.net.clusters) for (const t of c.tiles) wait[t] *= decay;
    for (const tr of this.trains) this.stepTrain(tr, dt);
    // Level up when passenger target reached.
    while (this.paxTotal >= threshold(this.level)) this.levelUp();
  }
  levelUp() {
    this.level++;
    const grant = 1000 + 500 * this.level;
    this.book(grant);
    const prev = this.bounds;
    this.bounds = boundsForLevel(this.level);
    this.emit('level', { level: this.level, unlock: UNLOCKS[this.level], grant, prev });
  }

  tryEnter(tr, t) {
    const net = this.net, c = net.cluster[t];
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
    const L = tr.line, P = L.path, n = P.length;
    if (n < 2) return;
    if (tr.state === 'dwell') {
      tr.timer -= dt;
      if (tr.timer > 0) return;
      dt = -tr.timer; tr.state = 'move';
    }
    if (tr.state === 'wait') {
      if (!this.tryEnter(tr, tr.wantTile)) { this.net.wait[tr.wantTile] += dt; tr.waited += dt; return; }
      tr.state = 'move';
    }
    let budget = dt, guard = 0;
    const base = L.express ? EXPRESS_SPEED : BASE_SPEED;
    while (budget > 1e-6 && guard++ < 64) {
      const pos = tr.pos, dir = tr.dir;
      const nb = dir > 0 ? (Math.floor(pos * 2 + 1e-6) + 1) / 2 : (Math.ceil(pos * 2 - 1e-6) - 1) / 2;
      const seg = dir > 0 ? Math.floor(pos + 1e-6) : Math.ceil(pos - 1e-6) - 1;
      if (seg < 0 || seg >= n - 1) { tr.dir = -dir; continue; }
      const segLen = L.cum[seg + 1] - L.cum[seg];
      const cl = this.net.cluster[P[Math.round(pos)]];
      const speed = base * (cl >= 0 ? JLEVEL[this.net.clusters[cl].level].speed : 1);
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
          this.net.wait[t] += budget; tr.waited += budget;
          break;
        }
        tr.pos = nb + dir * 0.002;
      }
    }
  }
  arrive(tr, k) {
    const L = tr.line, city = this.world.cities[this.world.cityAt[L.path[k]]];
    if (tr.load > 0 && city) {
      const d = Math.abs(L.cum[k] - tr.boardCum);
      const rev = Math.round(tr.load * d * FARE);
      this.book(rev);
      L.earned += rev; L.carried += tr.load;
      this.paxTotal += tr.load;
      city.pop = Math.min(30000, city.pop + tr.load * 0.35);
      city.got += tr.load;
      this.events.push({ x: city.x, y: city.y, text: '+$' + rev, t: 0, color: L.color });
    }
    tr.load = 0;
    if (k >= L.path.length - 1) tr.dir = -1; else if (k <= 0) tr.dir = 1;
    if (city) {
      const take = Math.min(this.capacity(L), Math.floor(city.waiting));
      city.waiting -= take;
      tr.load = take;
    }
    tr.boardCum = L.cum[k];
    tr.state = 'dwell';
    tr.timer = 1 + tr.load * 0.015;
  }

  goals() {
    for (const g of GOALS) if (!this.goalsDone[g.id] && g.test(this)) { this.goalsDone[g.id] = true; this.emit('goal', g); }
    return GOALS.map(g => ({ ...g, done: !!this.goalsDone[g.id] }));
  }

  // ---------- Save / load ----------
  serialize() {
    const n = this.net, edges = [], jl = [];
    for (let t = 0; t < W * H; t++) {
      if (n.mask[t]) edges.push(t, n.mask[t]);
      if (n.jl[t]) jl.push(t, n.jl[t]);
    }
    return {
      v: 1, seed: this.seed, money: Math.round(this.money), pax: this.paxTotal, level: this.level, time: Math.round(this.time),
      nextLine: this.nextLine, goals: this.goalsDone, edges, jl,
      cities: this.world.cities.map(c => [Math.round(c.pop), Math.round(c.waiting), c.got]),
      lines: this.lines.map(L => ({ id: L.id, color: L.color, stops: L.stops, path: L.path, carriages: L.carriages, express: L.express, trains: L.trains.length, earned: Math.round(L.earned), carried: L.carried })),
    };
  }
  static load(s) {
    const g = new Game(s.seed);
    g.money = s.money; g.paxTotal = s.pax; g.level = s.level; g.time = s.time; g.nextLine = s.nextLine; g.goalsDone = s.goals || {};
    g.bounds = boundsForLevel(g.level);
    const n = g.net;
    for (let i = 0; i < s.edges.length; i += 2) n.mask[s.edges[i]] = s.edges[i + 1];
    let e = 0;
    for (let t = 0; t < W * H; t++) e += n.degree(t);
    n.edges = e / 2;
    for (let i = 0; i < s.jl.length; i += 2) n.jl[s.jl[i]] = s.jl[i + 1];
    s.cities.forEach((c, i) => { const ct = g.world.cities[i]; if (ct) { ct.pop = c[0]; ct.waiting = c[1]; ct.got = c[2] || 0; } });
    for (const l of s.lines) {
      const L = g.makeLine(l.stops, l.path, l);
      g.lines.push(L);
      for (let i = 0; i < l.trains; i++) g.addTrain(L, true);
    }
    g.net.rebuildClusters();
    g.linesChanged();
    g.checkConnected();
    return g;
  }
}
