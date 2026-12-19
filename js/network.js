// Track graphs (surface rail and underground metro): edges between neighbouring tiles in 8 directions,
// junction clusters, path finding and pricing.
'use strict';

const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
const SQ2 = Math.SQRT2;
const TRACK_BASE = 30;
const METRO_BASE = 16;
const URBAN_MULT = 3; // rail through built-up city tiles

// Junction grades. cap: trains inside at once. clear: seconds the junction stays blocked after a
// train leaves. speed: speed factor while crossing.
const JLEVEL = [
  { name: 'Basic points', short: 'Basic', cap: 1, clear: 1.4, speed: 0.45, cost: 0, unlock: 1, upkeep: 0 },
  { name: 'Signalled junction', short: 'Signalled', cap: 2, clear: 0.3, speed: 0.75, cost: 600, unlock: 2, upkeep: 0.05 },
  { name: 'Flyover', short: 'Flyover', cap: 99, clear: 0, speed: 1, cost: 2400, unlock: 5, upkeep: 0.2 },
];

function dirOf(dx, dy) {
  for (let d = 0; d < 8; d++) if (DX[d] === dx && DY[d] === dy) return d;
  return -1;
}

class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v;
    let i = k.length; k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0];
    const lk = k.pop(), lv = v.pop();
    if (k.length) {
      let i = 0;
      const n = k.length;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

class Network {
  // kind: 'rail' or 'metro'. isStation(t) says whether a tile holds a station of this kind.
  constructor(world, kind, isStation) {
    this.world = world;
    this.kind = kind;
    this.isStation = isStation;
    this.mask = new Uint8Array(W * H);  // bit d set: edge from tile toward direction d
    this.jl = new Uint8Array(W * H);    // junction grade per tile
    this.wait = new Float32Array(W * H); // recent seconds trains waited to enter tile
    this.cluster = new Int32Array(W * H).fill(-1);
    this.clusters = [];
    this.edges = 0;
  }
  nb(t, d) {
    const x = t % W + DX[d], y = ((t / W) | 0) + DY[d];
    return x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x;
  }
  has(t, d) { return (this.mask[t] >> d) & 1; }
  degree(t) { let m = this.mask[t], n = 0; while (m) { n += m & 1; m >>= 1; } return n; }
  isJunction(t) { return this.degree(t) >= 3 && !this.isStation(t); }
  // A diagonal edge may not cross the opposite diagonal of the same 2x2 square.
  crosses(t, d) {
    if (!(d & 1)) return false;
    const x = t % W, y = (t / W) | 0, dx = DX[d], dy = DY[d];
    if (x + dx < 0 || x + dx >= W) return false;
    const t2 = y * W + x + dx;
    return !!this.has(t2, dirOf(-dx, dy));
  }
  inBounds(t, b) {
    const x = t % W, y = (t / W) | 0;
    return x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h;
  }
  tileMult(t, tech) {
    const ty = this.world.terrain[t];
    if (this.kind === 'metro') return 1;
    let m = TERRAIN[ty].mult;
    if (this.world.cityAt[t] >= 0) m = Math.max(m, URBAN_MULT);
    if (ty === T.WATER && tech.bridges) m *= 0.5;
    if (ty >= T.MOUNT && tech.tunnels) m *= 0.55;
    return m;
  }
  edgeCost(a, d, tech) {
    const b = this.nb(a, d), base = this.kind === 'metro' ? METRO_BASE : TRACK_BASE;
    return Math.round(base * (this.tileMult(a, tech) + this.tileMult(b, tech)) / 2 * (d & 1 ? SQ2 : 1));
  }
  add(a, d) {
    if (this.has(a, d)) return;
    const b = this.nb(a, d);
    this.mask[a] |= 1 << d; this.mask[b] |= 1 << ((d + 4) & 7);
    this.edges++;
  }
  remove(a, d) {
    if (!this.has(a, d)) return;
    const b = this.nb(a, d);
    this.mask[a] &= ~(1 << d); this.mask[b] &= ~(1 << ((d + 4) & 7));
    this.edges--;
  }
  static key(a, d, b) { return d < 4 ? a * 8 + d : b * 8 + ((d + 4) & 7); }

  rebuildClusters() {
    const cl = this.cluster;
    cl.fill(-1);
    const out = [];
    for (let t = 0; t < W * H; t++) {
      if (cl[t] >= 0 || !this.mask[t] || !this.isJunction(t)) continue;
      const c = { id: out.length, tiles: [], level: 9, holders: new Set(), queue: [], clearUntil: 0, passes: 0, x: 0, y: 0 };
      const stack = [t]; cl[t] = c.id;
      while (stack.length) {
        const u = stack.pop();
        c.tiles.push(u);
        for (let d = 0; d < 8; d++) {
          if (!this.has(u, d)) continue;
          const v = this.nb(u, d);
          if (cl[v] < 0 && this.isJunction(v)) { cl[v] = c.id; stack.push(v); }
        }
      }
      for (const u of c.tiles) { c.level = Math.min(c.level, this.jl[u]); c.x += u % W; c.y += (u / W) | 0; }
      c.x /= c.tiles.length; c.y /= c.tiles.length;
      out.push(c);
    }
    this.clusters = out;
  }

  // Shortest route over existing track (A*, octile distances).
  route(a, b) {
    if (a === b) return [a];
    const bx = b % W, by = (b / W) | 0;
    const g = new Float32Array(W * H).fill(Infinity), from = new Int32Array(W * H).fill(-1);
    const h = t => { const dx = Math.abs(t % W - bx), dy = Math.abs(((t / W) | 0) - by); return Math.max(dx, dy) + (SQ2 - 1) * Math.min(dx, dy); };
    const q = new Heap();
    g[a] = 0; q.push(h(a), a);
    while (q.size) {
      const u = q.pop();
      if (u === b) break;
      const m = this.mask[u];
      if (!m) continue;
      for (let d = 0; d < 8; d++) {
        if (!((m >> d) & 1)) continue;
        const v = this.nb(u, d), ng = g[u] + (d & 1 ? SQ2 : 1);
        if (ng < g[v]) { g[v] = ng; from[v] = u; q.push(ng + h(v), v); }
      }
    }
    if (from[b] < 0) return null;
    const path = [b];
    while (path[path.length - 1] !== a) path.push(from[path[path.length - 1]]);
    return path.reverse();
  }

  // Cheapest new track from a to b over tiles allow(t) accepts; existing track is nearly free to reuse.
  plan(a, b, allow, tech) {
    if (a === b || !allow(a) || !allow(b)) return null;
    const N = W * H;
    const g = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), fd = new Int8Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const q = new Heap();
    g[a] = 0; q.push(0, a);
    const turn = TRACK_BASE * 0.35;
    while (q.size) {
      const u = q.pop();
      if (closed[u]) continue;
      closed[u] = 1;
      if (u === b) break;
      for (let d = 0; d < 8; d++) {
        const v = this.nb(u, d);
        if (v < 0 || closed[v] || !allow(v)) continue;
        let c;
        if (this.has(u, d)) c = (d & 1 ? SQ2 : 1) * 2;
        else {
          if (this.crosses(u, d)) continue;
          c = this.edgeCost(u, d, tech);
        }
        if (fd[u] >= 0 && fd[u] !== d) c += turn;
        const ng = g[u] + c;
        if (ng < g[v]) { g[v] = ng; from[v] = u; fd[v] = d; q.push(ng, v); }
      }
    }
    if (from[b] < 0) return null;
    const path = [b];
    while (path[path.length - 1] !== a) path.push(from[path[path.length - 1]]);
    return path.reverse();
  }

  // Price the edges along a tile path that don't exist yet.
  quote(path, allow, tech) {
    let cost = 0, ok = true;
    const edges = [];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const d = dirOf(b % W - a % W, ((b / W) | 0) - ((a / W) | 0));
      if (d < 0) { ok = false; continue; }
      if (this.has(a, d)) continue;
      const bad = this.crosses(a, d) || !allow(a) || !allow(b);
      if (bad) ok = false;
      const c = this.edgeCost(a, d, tech);
      edges.push({ a, d, cost: c, bad });
      cost += c;
    }
    return { cost, ok, edges };
  }
}
