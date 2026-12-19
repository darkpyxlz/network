// World generation: seeded noise, terrain, rivers and city regions.
'use strict';

const W = 240, H = 160;

// Terrain types, ordered by difficulty. `mult` scales rail cost. Shades sit on a pale grey ground.
const T = { WATER: 0, PLAINS: 1, MEADOW: 2, HILLS: 3, UPLANDS: 4, MOUNT: 5, PEAK: 6 };
const TERRAIN = [
  { name: 'Water',     mult: 10,  rgb: [214, 230, 246], speck: [160, 194, 232], hi: [244, 248, 253] },
  { name: 'Plains',    mult: 1,   rgb: [238, 241, 245] },
  { name: 'Meadow',    mult: 1.5, rgb: [229, 233, 238], speck: [210, 216, 223] },
  { name: 'Hills',     mult: 3,   rgb: [216, 221, 228], speck: [190, 197, 206] },
  { name: 'Uplands',   mult: 5,   rgb: [199, 205, 214], speck: [170, 178, 189] },
  { name: 'Mountains', mult: 9,   rgb: [178, 185, 196], speck: [138, 147, 160], hi: [204, 209, 217] },
  { name: 'Peaks',     mult: 16,  rgb: [150, 158, 170], speck: [108, 116, 129], hi: [196, 202, 211] },
];

// Pastel tint and a stronger speck colour per city, like ore deposits.
const CITY_TINTS = [
  [[246, 220, 208], [196, 86, 40]], [[243, 212, 222], [184, 40, 78]], [[228, 218, 244], [112, 72, 186]],
  [[214, 236, 220], [44, 138, 78]], [[244, 233, 200], [170, 124, 18]], [[232, 236, 204], [104, 120, 24]],
  [[242, 224, 202], [150, 92, 30]], [[222, 224, 234], [70, 76, 100]], [[212, 238, 238], [22, 122, 122]],
  [[245, 217, 238], [164, 58, 140]],
];

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash3(a, b, c) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function makeNoise(seed) {
  const r = mulberry(seed);
  const perm = new Uint8Array(512);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const vals = new Float32Array(256).map(() => r());
  const lat = (ix, iy) => vals[perm[(perm[ix & 255] + iy) & 255]];
  const sm = t => t * t * (3 - 2 * t);
  function n2(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const a = lat(ix, iy), b = lat(ix + 1, iy), c = lat(ix, iy + 1), d = lat(ix + 1, iy + 1);
    const u = sm(fx), v = sm(fy);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, oct) {
    let s = 0, amp = 1, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += n2(x * f + i * 17.3, y * f - i * 9.1) * amp; n += amp; amp *= 0.5; f *= 2; }
    return s / n;
  }
  return { n2, fbm };
}

const NAME_A = ['Ash', 'Bel', 'Cor', 'Dun', 'El', 'Fen', 'Gar', 'Hal', 'Ivel', 'Kel', 'Lor', 'Mar', 'Nor', 'Oak', 'Pem',
  'Quar', 'Ros', 'Sal', 'Tor', 'Ul', 'Ver', 'Wex', 'Yar', 'Zel', 'Brig', 'Cal', 'Stan', 'Whit', 'Bram', 'Kings', 'Mill',
  'Hart', 'Lyn', 'Thorn', 'Grey', 'Black', 'Red', 'Wil', 'Nant', 'Pell', 'Ran', 'Sut', 'Ock', 'Ember', 'Fair', 'Hollo'];
const NAME_B = ['ford', 'ton', 'bury', 'wick', 'field', 'ham', 'mouth', 'stead', 'vale', 'gate', 'by', 'holm', 'port',
  'well', 'moor', 'ridge', 'haven', 'dale', 'cross', 'stow', 'combe', 'ley', 'hurst', 'minster', 'thwaite', 'den'];

const MAX_CITY_R = 9;
// City radius from population: small towns are a few tiles, big cities spread toward MAX_CITY_R.
const cityRadius = pop => Math.min(MAX_CITY_R, 0.8 + Math.sqrt(pop) / 22);

// Claim the tiles the city's population now fills. Returns the newly claimed tiles.
function growCity(world, c) {
  const r = c.r = cityRadius(c.pop), cityAt = world.cityAt, added = [];
  for (const [t, d] of c.cand) {
    if (d >= r) break;
    if (cityAt[t] === c.id) continue;
    if (cityAt[t] >= 0) continue;
    cityAt[t] = c.id; c.tiles.push(t); added.push(t);
  }
  if (added.length || !c.frac) {
    // Residents are densest in the centre: frac maps tile -> share of the city's people.
    let sum = 0;
    const ws = c.tiles.map(t => { const w = Math.max(0.12, 1 - Math.hypot(t % W - c.x, ((t / W) | 0) - c.y) / (r + 1)); sum += w; return w; });
    c.frac = new Map(c.tiles.map((t, i) => [t, ws[i] / sum]));
  }
  return added;
}

// The unlocked rectangle for a territory level. Grows every level until it covers the world.
function boundsForLevel(level) {
  const w = Math.min(W, 64 + 30 * (level - 1)), h = Math.min(H, 42 + 20 * (level - 1));
  return { x: Math.floor((W - w) / 2), y: Math.floor((H - h) / 2), w, h };
}

function generateWorld(seed) {
  const nz = makeNoise(seed), nz2 = makeNoise(seed + 7), nz3 = makeNoise(seed + 31);
  const rnd = mulberry(seed + 13);
  const N = W * H;
  const elev = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const e = nz.fbm(x / 34, y / 34, 5);
    let ridge = 1 - Math.abs(nz2.fbm(x / 28, y / 28, 4) * 2 - 1);
    ridge = ridge ** 3 * nz3.n2(x / 50 + 50, y / 50 + 50);
    elev[y * W + x] = e * 0.72 + ridge * 0.45;
  }
  // Thresholds by percentile so every seed has the same mix of terrain.
  const sorted = Float32Array.from(elev).sort();
  const cuts = [0.06, 0.44, 0.63, 0.77, 0.87, 0.945].map(q => sorted[(q * N) | 0]);
  // Re-rank the middle so the first territory is mostly open ground, fading into wilder land.
  const inner = boundsForLevel(1), outer = boundsForLevel(3);
  const core = [];
  for (let y = outer.y; y < outer.y + outer.h; y++) for (let x = outer.x; x < outer.x + outer.w; x++) core.push(y * W + x);
  core.sort((p, q) => elev[p] - elev[q]);
  const lr = [0, 0.05, 0.6, 0.82, 0.93, 0.98, 1], gp = [0, 0.06, 0.44, 0.63, 0.77, 0.87, 0.945];
  const remap = r => { let k = 1; while (k < lr.length - 1 && r > lr[k]) k++; return gp[k - 1] + (gp[k] - gp[k - 1]) * (r - lr[k - 1]) / (lr[k] - lr[k - 1]); };
  core.forEach((i, rank) => {
    const x = i % W + 0.5, y = ((i / W) | 0) + 0.5;
    const fx = Math.max(0, Math.abs(x - W / 2) - inner.w / 2) / ((outer.w - inner.w) / 2);
    const fy = Math.max(0, Math.abs(y - H / 2) - inner.h / 2) / ((outer.h - inner.h) / 2);
    const f = Math.min(1, Math.max(fx, fy)), w = 1 - f * f * (3 - 2 * f);
    elev[i] = sorted[Math.min(N - 1, (remap(rank / core.length) * N) | 0)] * w + elev[i] * (1 - w);
  });
  const terrain = new Uint8Array(N);
  for (let i = 0; i < N; i++) { let t = 0; while (t < cuts.length && elev[i] >= cuts[t]) t++; terrain[i] = t; }

  // Rivers: walk downhill from high ground until reaching water or the edge.
  for (let r = 0; r < 11; r++) {
    let cur = -1;
    for (let k = 0; k < 400; k++) {
      const i = (rnd() * N) | 0;
      if (terrain[i] === T.UPLANDS || (terrain[i] === T.HILLS && rnd() < 0.2)) { cur = i; break; }
    }
    if (cur < 0) continue;
    const seen = new Set();
    for (let step = 0; step < 600; step++) {
      seen.add(cur);
      const x = cur % W, y = (cur / W) | 0;
      if (terrain[cur] === T.WATER && step > 0) break;
      terrain[cur] = T.WATER;
      if (x <= 0 || y <= 0 || x >= W - 1 || y >= H - 1) break;
      let best = -1, bv = Infinity;
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = (y + oy) * W + x + ox;
        if (seen.has(n)) continue;
        const v = elev[n] + rnd() * 0.025;
        if (v < bv) { bv = v; best = n; }
      }
      if (best < 0) break;
      cur = best;
    }
  }

  // Cities: far apart, each an irregular region of tiles.
  const cities = [];
  const cityAt = new Int16Array(N).fill(-1);
  const used = new Set();
  const nameOf = () => {
    for (let k = 0; k < 60; k++) {
      const n = NAME_A[(rnd() * NAME_A.length) | 0] + NAME_B[(rnd() * NAME_B.length) | 0];
      if (!used.has(n)) { used.add(n); return n; }
    }
    return 'Town ' + cities.length;
  };
  const okSpot = (x, y, minD) => {
    if (x < 7 || y < 7 || x >= W - 7 || y >= H - 7) return false;
    const t = terrain[y * W + x];
    if (t === T.WATER || t >= T.MOUNT) return false;
    for (const c of cities) if ((c.x - x) ** 2 + (c.y - y) ** 2 < minD * minD) return false;
    return true;
  };
  const place = (x, y, pop) => {
    const id = cities.length;
    const c = { id, x, y, t: y * W + x, name: nameOf(), pop, tint: CITY_TINTS[id % CITY_TINTS.length], tiles: [], got: 0, cand: [] };
    // Every tile the city could ever cover, nearest first (with a little jitter for ragged edges).
    for (let dy = -MAX_CITY_R; dy <= MAX_CITY_R; dy++) for (let dx = -MAX_CITY_R; dx <= MAX_CITY_R; dx++) {
      const tx = x + dx, ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      const t = ty * W + tx;
      if ((dx || dy) && (terrain[t] === T.WATER || terrain[t] === T.PEAK)) continue;
      const d = dx || dy ? Math.hypot(dx, dy) + (hash3(tx, ty, seed) - 0.5) * 1.6 : -1;
      if (d < MAX_CITY_R) c.cand.push([t, d]);
    }
    c.cand.sort((a, b) => a[1] - b[1]);
    growCity({ cityAt }, c);
    cities.push(c);
    return c;
  };
  // A big city near the middle, then a few more inside the first territory.
  const b = boundsForLevel(1);
  for (let k = 0; k < 600 && !cities.length; k++) {
    const x = (W / 2 + (rnd() - 0.5) * 16) | 0, y = (H / 2 + (rnd() - 0.5) * 10) | 0;
    if (okSpot(x, y, 0)) place(x, y, 1500);
  }
  for (let k = 0; k < 5000 && cities.length < 4; k++) {
    const x = b.x + 6 + ((rnd() * (b.w - 12)) | 0), y = b.y + 6 + ((rnd() * (b.h - 12)) | 0);
    if (okSpot(x, y, 20)) place(x, y, 450 + Math.round(rnd() * 700));
  }
  for (let k = 0; k < 9000 && cities.length < 90; k++) {
    const x = (rnd() * W) | 0, y = (rnd() * H) | 0;
    const t = terrain[y * W + x];
    if (t === T.HILLS && rnd() > 0.4) continue;
    if (t === T.UPLANDS && rnd() > 0.15) continue;
    if (!okSpot(x, y, 24)) continue;
    let pop = 300 + Math.round(rnd() ** 2.2 * 1800);
    if (rnd() < 0.1) pop = Math.round(pop * 2.5);
    place(x, y, pop);
  }
  return { seed, terrain, cities, cityAt };
}
