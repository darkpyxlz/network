// World generation: seeded noise, terrain, rivers and cities.
'use strict';

const W = 192, H = 128;

// Terrain types, ordered roughly by difficulty. `mult` scales track cost.
const T = { WATER: 0, PLAINS: 1, MEADOW: 2, HILLS: 3, UPLANDS: 4, MOUNT: 5, PEAK: 6 };
const TERRAIN = [
  { name: 'Water',     mult: 10,  rgb: [226, 233, 238] },
  { name: 'Plains',    mult: 1,   rgb: [255, 255, 255] },
  { name: 'Meadow',    mult: 1.5, rgb: [243, 243, 243] },
  { name: 'Hills',     mult: 3,   rgb: [226, 226, 226] },
  { name: 'Uplands',   mult: 5,   rgb: [204, 204, 204] },
  { name: 'Mountains', mult: 9,   rgb: [168, 168, 168] },
  { name: 'Peaks',     mult: 16,  rgb: [124, 124, 124] },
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

function generateWorld(seed) {
  const nz = makeNoise(seed), nz2 = makeNoise(seed + 7), nz3 = makeNoise(seed + 31);
  const rnd = mulberry(seed + 13);
  const elev = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const e = nz.fbm(x / 30, y / 30, 5);
    let ridge = 1 - Math.abs(nz2.fbm(x / 26, y / 26, 4) * 2 - 1);
    ridge = ridge ** 3 * nz3.n2(x / 45 + 50, y / 45 + 50);
    elev[y * W + x] = e * 0.72 + ridge * 0.45;
  }
  // Thresholds by percentile so every seed has the same mix of terrain.
  const N = W * H;
  const sorted = Float32Array.from(elev).sort();
  const cuts = [0.06, 0.44, 0.63, 0.77, 0.87, 0.945].map(q => sorted[(q * N) | 0]);
  // Re-rank the middle of the world so the first territory is mostly open ground with a few
  // hills and some water, whatever the seed. It fades into the untouched land further out.
  const inner = boundsForLevel(1), outer = boundsForLevel(3);
  const core = [];
  for (let y = outer.y; y < outer.y + outer.h; y++) for (let x = outer.x; x < outer.x + outer.w; x++) core.push(y * W + x);
  core.sort((p, q) => elev[p] - elev[q]);
  const lr = [0, 0.05, 0.6, 0.82, 0.93, 0.98, 1], gp = [0, 0.06, 0.44, 0.63, 0.77, 0.87, 0.945];
  const remap = r => { let k = 1; while (k < lr.length - 1 && r > lr[k]) k++; return gp[k - 1] + (gp[k] - gp[k - 1]) * (r - lr[k - 1]) / (lr[k] - lr[k - 1]); };
  const cx = W / 2, cy = H / 2;
  core.forEach((i, rank) => {
    const x = i % W + 0.5, y = ((i / W) | 0) + 0.5;
    const fx = Math.max(0, Math.abs(x - cx) - inner.w / 2) / ((outer.w - inner.w) / 2);
    const fy = Math.max(0, Math.abs(y - cy) - inner.h / 2) / ((outer.h - inner.h) / 2);
    const f = Math.min(1, Math.max(fx, fy)), w = 1 - f * f * (3 - 2 * f);
    const target = sorted[Math.min(N - 1, (remap(rank / core.length) * N) | 0)];
    elev[i] = target * w + elev[i] * (1 - w);
  });
  const terrain = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    let t = 0;
    while (t < cuts.length && elev[i] >= cuts[t]) t++;
    terrain[i] = t;
  }

  // Rivers: walk downhill from high ground until reaching water or the edge.
  for (let r = 0; r < 9; r++) {
    let start = -1;
    for (let k = 0; k < 400; k++) {
      const i = (rnd() * W * H) | 0;
      if (terrain[i] === T.UPLANDS || terrain[i] === T.HILLS && rnd() < 0.2) { start = i; break; }
    }
    if (start < 0) continue;
    const seen = new Set();
    let cur = start;
    for (let step = 0; step < 500; step++) {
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

  // Cities by dart throwing with a minimum spacing.
  const cities = [];
  const cityAt = new Int16Array(W * H).fill(-1);
  const used = new Set();
  const nameOf = () => {
    for (let k = 0; k < 50; k++) {
      const n = NAME_A[(rnd() * NAME_A.length) | 0] + NAME_B[(rnd() * NAME_B.length) | 0];
      if (!used.has(n)) { used.add(n); return n; }
    }
    return 'Halt ' + cities.length;
  };
  const okSpot = (x, y, minD) => {
    if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) return false;
    const t = terrain[y * W + x];
    if (t === T.WATER || t >= T.MOUNT) return false;
    for (const c of cities) if ((c.x - x) ** 2 + (c.y - y) ** 2 < minD * minD) return false;
    return true;
  };
  const place = (x, y, pop) => {
    const c = { id: cities.length, x, y, t: y * W + x, name: nameOf(), pop, waiting: 0, served: 0, reach: 0, got: 0 };
    cities.push(c);
    cityAt[c.t] = c.id;
    return c;
  };
  for (let k = 0; k < 6000 && cities.length < 175; k++) {
    const x = (rnd() * W) | 0, y = (rnd() * H) | 0;
    const t = terrain[y * W + x];
    if (t === T.HILLS && rnd() > 0.35) continue;
    if (t === T.UPLANDS && rnd() > 0.12) continue;
    if (!okSpot(x, y, 7)) continue;
    let pop = 250 + Math.round(rnd() ** 2.4 * 3200);
    if (rnd() < 0.08) pop *= 3;
    place(x, y, pop);
  }
  // Make sure the starting territory has enough towns to play with.
  const b = boundsForLevel(1);
  const inStart = () => cities.filter(c => c.x >= b.x + 1 && c.y >= b.y + 1 && c.x < b.x + b.w - 1 && c.y < b.y + b.h - 1);
  for (let k = 0; k < 3000 && inStart().length < 6; k++) {
    const x = b.x + 2 + ((rnd() * (b.w - 4)) | 0), y = b.y + 2 + ((rnd() * (b.h - 4)) | 0);
    if (okSpot(x, y, 5)) place(x, y, 400 + Math.round(rnd() * 1200));
  }
  // A proper town near the middle to anchor the first line.
  let hub = null, hd = Infinity;
  for (const c of inStart()) { const d = (c.x - W / 2) ** 2 + (c.y - H / 2) ** 2; if (d < hd) { hd = d; hub = c; } }
  if (hub) hub.pop = Math.max(hub.pop, 2600);
  return { seed, terrain, cities, cityAt };
}

// The unlocked rectangle for a territory level. Grows every level until it covers the world.
function boundsForLevel(level) {
  const w = Math.min(W, 34 + 18 * (level - 1)), h = Math.min(H, 22 + 12 * (level - 1));
  return { x: Math.floor((W - w) / 2), y: Math.floor((H - h) / 2), w, h };
}
