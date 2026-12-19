// 2D top-down canvas renderer in a pale grid style: terrain and city patches baked into one image,
// then track, stations, trains and overlays for the current layer.
'use strict';

const TEX = 12; // texture pixels per tile

// Paint one tile into pixel data d (row width CW) with its top-left at (ox0, oy0).
function paintTile(world, d, CW, tx, ty, ox0, oy0) {
  const put = (px, py, c) => { const i = (py * CW + px) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; };
  const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  {
    const t = ty * W + tx, ter = TERRAIN[world.terrain[t]], cid = world.cityAt[t];
    const city = cid >= 0 ? world.cities[cid] : null;
    const base = city ? city.tint[0] : ter.rgb;
    const edge = shade(base, city ? 0.9 : 0.93);
    const ox = ox0, oy = oy0;
    for (let py = 0; py < TEX; py++) for (let px = 0; px < TEX; px++) {
      const border = px === 0 || py === 0;
      put(ox + px, oy + py, border ? edge : base);
    }
    const h = (k) => hash3(tx * 7 + k, ty * 13 - k, world.seed + k * 31);
    if (city) {
      // Little blocks of buildings, denser in the middle.
      const dist = Math.hypot(tx - city.x, ty - city.y) / city.r;
      const n = 2 + Math.round((1 - Math.min(1, dist)) * 3);
      for (let k = 0; k < n; k++) {
        const bx = 2 + Math.floor(h(k) * (TEX - 5)), by = 2 + Math.floor(h(k + 9) * (TEX - 5));
        const shape = Math.floor(h(k + 4) * 3);
        const c = city.tint[1], c2 = shade(city.tint[1], 0.72);
        put(ox + bx, oy + by, c); put(ox + bx + 1, oy + by, c);
        if (shape > 0) put(ox + bx, oy + by + 1, c2);
        if (shape > 1) { put(ox + bx + 1, oy + by + 1, c2); put(ox + bx + 2, oy + by + 1, c); }
      }
    } else if (world.terrain[t] === T.WATER) {
      for (let k = 0; k < 3; k++) {
        const bx = 1 + Math.floor(h(k) * (TEX - 5)), by = 2 + Math.floor(h(k + 5) * (TEX - 3));
        const c = k === 2 ? ter.hi : ter.speck;
        for (let i = 0; i < 3; i++) put(ox + bx + i, oy + by, c);
      }
    } else if (ter.speck) {
      const n = world.terrain[t] >= T.MOUNT ? 4 : 2;
      for (let k = 0; k < n; k++) {
        const bx = 2 + Math.floor(h(k) * (TEX - 4)), by = 2 + Math.floor(h(k + 3) * (TEX - 4));
        put(ox + bx, oy + by, ter.speck);
        if (h(k + 7) > 0.5) put(ox + bx + 1, oy + by, ter.speck);
        if (ter.hi && h(k + 8) > 0.6) put(ox + bx, oy + by - 1, ter.hi);
      }
    }
  }
}

function buildTerrainImage(world) {
  const cv = document.createElement('canvas');
  cv.width = W * TEX; cv.height = H * TEX;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(cv.width, cv.height);
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) paintTile(world, img.data, cv.width, tx, ty, tx * TEX, ty * TEX);
  ctx.putImageData(img, 0, 0);
  return cv;
}

const miniColor = (world, t) => { const cid = world.cityAt[t]; return cid >= 0 ? world.cities[cid].tint[1].map(v => v * 0.5 + 120) : TERRAIN[world.terrain[t]].rgb; };

// One pixel per tile, for the minimap.
function buildMiniImage(world) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H);
  for (let t = 0; t < W * H; t++) {
    const c = miniColor(world, t);
    img.data.set([c[0], c[1], c[2], 255], t * 4);
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

class Renderer {
  constructor(canvas, mini) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.mini = mini;
    this.cam = { x: W / 2, y: H / 2, z: 20 };
    this.dpr = 1;
    this.dim = null;
  }
  setGame(game) {
    this.game = game;
    this.terrainImg = buildTerrainImage(game.world);
    this.miniImg = buildMiniImage(game.world);
    this.shownBounds = { ...game.bounds };
  }
  // Repaint tiles a growing city has just claimed.
  repaint(tiles) {
    const w = this.game.world, ctx = this.terrainImg.getContext('2d'), mctx = this.miniImg.getContext('2d');
    const img = ctx.createImageData(TEX, TEX), px = mctx.createImageData(1, 1);
    for (const t of tiles) {
      const tx = t % W, ty = (t / W) | 0;
      paintTile(w, img.data, TEX, tx, ty, 0, 0);
      ctx.putImageData(img, tx * TEX, ty * TEX);
      const c = miniColor(w, t); px.data.set([c[0], c[1], c[2], 255]);
      mctx.putImageData(px, tx, ty);
    }
  }
  resize() {
    const r = this.cv.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cv.width = Math.round(r.width * this.dpr); this.cv.height = Math.round(r.height * this.dpr);
    this.vw = r.width; this.vh = r.height;
  }
  toScreen(x, y) { const c = this.cam; return [(x - c.x) * c.z + this.vw / 2, (y - c.y) * c.z + this.vh / 2]; }
  toWorld(sx, sy) { const c = this.cam; return [(sx - this.vw / 2) / c.z + c.x, (sy - this.vh / 2) / c.z + c.y]; }
  tc(t) { return this.toScreen(t % W + 0.5, ((t / W) | 0) + 0.5); }
  tileAt(sx, sy) {
    const [x, y] = this.toWorld(sx, sy), tx = Math.floor(x), ty = Math.floor(y);
    return tx < 0 || ty < 0 || tx >= W || ty >= H ? -1 : ty * W + tx;
  }
  clampCam() {
    const c = this.cam;
    c.z = Math.max(5, Math.min(64, c.z));
    c.x = Math.max(0, Math.min(W, c.x)); c.y = Math.max(0, Math.min(H, c.y));
  }

  draw(ui, dt) {
    const g = this.game, ctx = this.ctx, z = this.cam.z, under = ui.layer === 'metro';
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#e4e8ee';
    ctx.fillRect(0, 0, this.vw, this.vh);
    const sb = this.shownBounds, tb = g.bounds, k = Math.min(1, dt * 1.6);
    for (const p of ['x', 'y', 'w', 'h']) sb[p] += (tb[p] - sb[p]) * k;

    const [wx0, wy0] = this.toWorld(0, 0), [wx1, wy1] = this.toWorld(this.vw, this.vh);
    const view = { x0: Math.max(0, Math.floor(wx0) - 1), y0: Math.max(0, Math.floor(wy0) - 1), x1: Math.min(W - 1, Math.ceil(wx1) + 1), y1: Math.min(H - 1, Math.ceil(wy1) + 1) };

    ctx.imageSmoothingEnabled = false;
    const [ox, oy] = this.toScreen(0, 0);
    ctx.drawImage(this.terrainImg, ox, oy, W * z, H * z);

    // Unsurveyed land: frosted, with the border dashed.
    const [bx, by] = this.toScreen(sb.x, sb.y), bw = sb.w * z, bh = sb.h * z;
    ctx.fillStyle = 'rgba(234,238,242,0.78)';
    ctx.beginPath(); ctx.rect(0, 0, this.vw, this.vh); ctx.rect(bx + bw, by, -bw, bh); ctx.fill('evenodd');
    ctx.setLineDash([8, 6]); ctx.strokeStyle = '#57606a'; ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, by, bw, bh); ctx.setLineDash([]);

    if (!under) {
      this.drawTrack('rail', view, 1);
      this.drawPreview(ui);
      this.drawJunctions('rail', ui);
      this.drawStations(ui, 'metro', 0.55);
      this.drawStations(ui, 'rail', 1);
      this.drawTrains('rail');
    } else {
      this.drawTrack('rail', view, 0.35);
      this.drawStations(ui, 'rail', 0.6);
      // Frosted floor: the surface shows through faintly, cities stay readable.
      ctx.fillStyle = 'rgba(247,249,252,0.6)';
      ctx.fillRect(0, 0, this.vw, this.vh);
      this.drawCityOutlines(view);
      this.drawCatchments(ui);
      this.drawTrack('metro', view, 1);
      this.drawPreview(ui);
      this.drawJunctions('metro', ui);
      this.drawStations(ui, 'rail', 1, true);
      this.drawStations(ui, 'metro', 1);
      this.drawTrains('metro');
    }
    this.drawLabels(view, ui);
    this.drawHover(ui);
    this.drawFloaters(dt, under);
  }

  drawCityOutlines(v) {
    const g = this.game, ctx = this.ctx, z = this.cam.z, w = g.world;
    ctx.strokeStyle = 'rgba(87,96,106,0.55)'; ctx.lineWidth = Math.max(1, z * 0.06);
    ctx.beginPath();
    for (let y = v.y0; y <= v.y1; y++) for (let x = v.x0; x <= v.x1; x++) {
      const t = y * W + x, c = w.cityAt[t];
      if (c < 0) continue;
      const [sx, sy] = this.toScreen(x, y);
      if (x + 1 >= W || w.cityAt[t + 1] !== c) { ctx.moveTo(sx + z, sy); ctx.lineTo(sx + z, sy + z); }
      if (x === 0 || w.cityAt[t - 1] !== c) { ctx.moveTo(sx, sy); ctx.lineTo(sx, sy + z); }
      if (y + 1 >= H || w.cityAt[t + W] !== c) { ctx.moveTo(sx, sy + z); ctx.lineTo(sx + z, sy + z); }
      if (y === 0 || w.cityAt[t - W] !== c) { ctx.moveTo(sx, sy); ctx.lineTo(sx + z, sy); }
    }
    ctx.stroke();
  }

  drawCatchments(ui) {
    const g = this.game, ctx = this.ctx, z = this.cam.z;
    const show = [];
    if (ui.sel && ui.sel.type === 'station') { const s = g.station(ui.sel.id); if (s) show.push([s.x, s.y, s.kind === 'metro' ? METRO_REACH : WALK, s.city]); }
    if (ui.tool === 'station' && ui.hover >= 0 && g.world.cityAt[ui.hover] >= 0) show.push([ui.hover % W, (ui.hover / W) | 0, ui.layer === 'metro' ? METRO_REACH : WALK, g.world.cityAt[ui.hover]]);
    ctx.fillStyle = 'rgba(9,105,218,0.12)';
    for (const [x, y, r, c] of show) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const t = (y + dy) * W + x + dx;
      if (g.world.cityAt[t] !== c) continue;
      const [sx, sy] = this.toScreen(x + dx, y + dy);
      ctx.fillRect(sx, sy, z, z);
    }
  }

  drawTrack(kind, v, alpha) {
    const g = this.game, n = g.net(kind), ctx = this.ctx, z = this.cam.z, metro = kind === 'metro';
    const lineById = new Map(g.lines.map(l => [l.id, l]));
    ctx.globalAlpha = alpha;
    const used = [];
    const each = fn => {
      for (let y = v.y0; y <= v.y1; y++) for (let x = v.x0; x <= v.x1; x++) {
        const t = y * W + x, m = n.mask[t];
        if (!m) continue;
        for (let d = 0; d < 4; d++) if ((m >> d) & 1) fn(x, y, d, t);
      }
    };
    if (metro) { // tunnel band
      ctx.strokeStyle = '#8c959f'; ctx.lineWidth = Math.max(4, z * 0.36); ctx.lineCap = 'round';
      ctx.beginPath();
      each((x, y, d) => { const [ax, ay] = this.toScreen(x + 0.5, y + 0.5), [bx, by] = this.toScreen(x + 0.5 + DX[d], y + 0.5 + DY[d]); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); });
      ctx.stroke();
      ctx.strokeStyle = '#eaeef2'; ctx.lineWidth = Math.max(2, z * 0.24);
      ctx.stroke();
    } else if (z >= 12) { // sleepers
      ctx.strokeStyle = '#a8774d'; ctx.lineWidth = Math.max(1.5, z * 0.08); ctx.lineCap = 'butt';
      ctx.beginPath();
      each((x, y, d) => {
        const len = d & 1 ? SQ2 : 1, steps = Math.round(len * 3), nx = -DY[d] / len, ny = DX[d] / len, s = 0.24;
        for (let i = 0; i < steps; i++) {
          const f = (i + 0.5) / steps, cx = x + 0.5 + DX[d] * f, cy = y + 0.5 + DY[d] * f;
          const [ax, ay] = this.toScreen(cx - nx * s, cy - ny * s), [bx, by] = this.toScreen(cx + nx * s, cy + ny * s);
          ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
        }
      });
      ctx.stroke();
    }
    if (!metro) { // twin rails
      ctx.strokeStyle = '#57606a'; ctx.lineWidth = Math.max(1, z * 0.05); ctx.lineCap = 'round';
      ctx.beginPath();
      const off = z >= 12 ? 0.12 : 0;
      each((x, y, d) => {
        const len = d & 1 ? SQ2 : 1, nx = -DY[d] / len * off, ny = DX[d] / len * off;
        for (const s of off ? [-1, 1] : [0]) {
          const [ax, ay] = this.toScreen(x + 0.5 + nx * s, y + 0.5 + ny * s), [bx, by] = this.toScreen(x + 0.5 + DX[d] + nx * s, y + 0.5 + DY[d] + ny * s);
          ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
        }
      });
      if (!off) ctx.lineWidth = 2;
      ctx.stroke();
    }
    each((x, y, d, t) => { const ids = g.edgeUse[kind].get(t * 8 + d); if (ids) used.push([x, y, d, ids]); });
    // Coloured strands for the lines running here, side by side.
    const sw = Math.max(2, z * (metro ? 0.14 : 0.1));
    ctx.lineCap = 'round';
    for (const [x, y, d, ids] of used) {
      const len = d & 1 ? SQ2 : 1, nx = -DY[d] / len, ny = DX[d] / len;
      const [ax, ay] = this.toScreen(x + 0.5, y + 0.5), [bx, by] = this.toScreen(x + 0.5 + DX[d], y + 0.5 + DY[d]);
      ids.forEach((id, i) => {
        const L = lineById.get(id);
        if (!L) return;
        const o = (i - (ids.length - 1) / 2) * sw * 1.15;
        ctx.globalAlpha = alpha * (this.dim && this.dim !== id ? 0.3 : 0.95);
        ctx.strokeStyle = L.color; ctx.lineWidth = sw;
        ctx.beginPath(); ctx.moveTo(ax + nx * o, ay + ny * o); ctx.lineTo(bx + nx * o, by + ny * o); ctx.stroke();
      });
    }
    ctx.globalAlpha = 1;
  }

  drawJunctions(kind, ui) {
    const n = this.game.net(kind), ctx = this.ctx, z = this.cam.z;
    for (const c of n.clusters) {
      let wait = 0;
      for (const t of c.tiles) wait += n.wait[t];
      const sel = ui.sel && ui.sel.type === 'junction' && ui.sel.kind === kind && c.tiles.includes(ui.sel.key);
      for (const t of c.tiles) {
        const [sx, sy] = this.tc(t), r = Math.max(4, z * 0.28);
        if (wait > 0.5) {
          ctx.fillStyle = `rgba(207,34,46,${Math.min(0.5, wait / 14)})`;
          ctx.beginPath(); ctx.arc(sx, sy, r * (1.6 + Math.min(1.2, wait / 10)), 0, 7); ctx.fill();
        }
        ctx.fillStyle = '#fff'; ctx.strokeStyle = sel ? '#0969da' : '#24292f'; ctx.lineWidth = Math.max(1.5, z * 0.07);
        ctx.beginPath();
        if (c.level === 2) ctx.roundRect(sx - r, sy - r, r * 2, r * 2, r * 0.35); else ctx.arc(sx, sy, r, 0, 7);
        ctx.fill(); ctx.stroke();
        if (c.level >= 1) { ctx.fillStyle = '#24292f'; ctx.beginPath(); ctx.arc(sx, sy, r * 0.4, 0, 7); ctx.fill(); }
        if (c.holders.size) {
          ctx.strokeStyle = c.holders.values().next().value.line.color; ctx.lineWidth = Math.max(1.5, z * 0.08);
          ctx.beginPath(); ctx.arc(sx, sy, r * 0.72, 0, 7); ctx.stroke();
        }
      }
    }
  }

  drawStations(ui, kind, alpha, small) {
    const g = this.game, ctx = this.ctx, z = this.cam.z;
    ctx.globalAlpha = alpha;
    for (const s of g.stations) {
      if (s.kind !== kind) continue;
      const [sx, sy] = this.tc(s.t);
      if (sx < -z || sy < -z || sx > this.vw + z || sy > this.vh + z) continue;
      const sel = ui.sel && ui.sel.type === 'station' && ui.sel.id === s.id;
      const pick = ui.pending && ui.pending.indexOf(s.id);
      const size = z * (small ? 0.62 : kind === 'rail' ? 1.15 : 0.95);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = sel ? '#0969da' : kind === 'rail' ? '#24292f' : '#cf222e';
      ctx.lineWidth = Math.max(1.5, z * (sel ? 0.12 : 0.08));
      ctx.beginPath(); ctx.roundRect(sx - size / 2, sy - size / 2, size, size, size * (kind === 'rail' ? 0.14 : 0.5)); ctx.fill(); ctx.stroke();
      const ic = size * 0.78;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(SPRITES[kind === 'rail' ? 'station' : 'metrostation'].canvas, sx - ic / 2, sy - ic / 2, ic, ic);
      if (!small && s.onLine && s.waiting >= 1) {
        const { cap } = g.rates(s), f = Math.min(1, s.waiting / Math.max(1, cap));
        const bw = size, bh = Math.max(3, z * 0.12), x0 = sx - bw / 2, y0 = sy + size / 2 + 3;
        ctx.fillStyle = '#fff'; ctx.fillRect(x0 - 1, y0 - 1, bw + 2, bh + 2);
        ctx.fillStyle = '#d0d7de'; ctx.fillRect(x0, y0, bw, bh);
        ctx.fillStyle = f > 0.85 ? '#cf222e' : '#1a7f37'; ctx.fillRect(x0, y0, bw * f, bh);
      }
      if (pick >= 0 && ui.pending) {
        const r = Math.max(8, z * 0.3);
        ctx.fillStyle = ui.pendingColor; ctx.beginPath(); ctx.arc(sx + size / 2, sy - size / 2, r, 0, 7); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.max(10, z * 0.36)}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(pick + 1, sx + size / 2, sy - size / 2 + 0.5);
        ctx.textBaseline = 'alphabetic';
      }
    }
    ctx.globalAlpha = 1;
  }

  drawLabels(v, ui) {
    const g = this.game, ctx = this.ctx, z = this.cam.z, b = g.bounds;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const c of g.world.cities) {
      if (c.x < v.x0 - 10 || c.x > v.x1 + 10 || c.y < v.y0 - 10 || c.y > v.y1 + 10) continue;
      const known = c.x >= b.x && c.y >= b.y && c.x < b.x + b.w && c.y < b.y + b.h;
      if (!known && z < 12) continue;
      const [sx, sy] = this.toScreen(c.x + 0.5, c.y - c.r - 0.3);
      const name = known ? c.name : 'Unsurveyed city';
      const sub = known ? Math.round(c.pop).toLocaleString() : '';
      ctx.font = '600 12px system-ui, -apple-system, Segoe UI, sans-serif';
      const w1 = ctx.measureText(name).width;
      ctx.font = '500 11px system-ui, -apple-system, Segoe UI, sans-serif';
      const w2 = sub ? ctx.measureText(sub).width + 10 : 0;
      const pw = w1 + w2 + 16, ph = 22;
      ctx.globalAlpha = known ? 1 : 0.6;
      ctx.fillStyle = '#fff'; ctx.strokeStyle = ui.sel && ui.sel.type === 'city' && ui.sel.id === c.id ? '#0969da' : '#d0d7de'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(sx - pw / 2, sy - ph / 2, pw, ph, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1f2328'; ctx.font = '600 12px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.fillText(name, sx - pw / 2 + 8 + w1 / 2, sy + 0.5);
      if (sub) { ctx.fillStyle = '#656d76'; ctx.font = '500 11px system-ui, -apple-system, Segoe UI, sans-serif'; ctx.fillText(sub, sx + pw / 2 - 8 - (w2 - 10) / 2, sy + 0.5); }
      ctx.globalAlpha = 1;
    }
    ctx.textBaseline = 'alphabetic';
  }

  drawTrains(kind) {
    const g = this.game, ctx = this.ctx, z = this.cam.z;
    for (const tr of g.trains) {
      if (tr.line.kind !== kind) continue;
      const P = tr.line.path, i = Math.min(P.length - 2, Math.max(0, Math.floor(tr.pos))), f = tr.pos - i;
      const a = P[i], b = P[i + 1];
      const ax = a % W + 0.5, ay = ((a / W) | 0) + 0.5, bx = b % W + 0.5, by = ((b / W) | 0) + 0.5;
      const [sx, sy] = this.toScreen(ax + (bx - ax) * f, ay + (by - ay) * f);
      const cars = tr.line.carriages, len = z * (0.5 + 0.15 * cars), wd = Math.max(5, z * (kind === 'metro' ? 0.3 : 0.34));
      ctx.save();
      ctx.translate(sx, sy); ctx.rotate(Math.atan2(by - ay, bx - ax));
      ctx.globalAlpha = this.dim && this.dim !== tr.line.id ? 0.3 : 1;
      if (tr.state === 'wait') {
        ctx.fillStyle = `rgba(207,34,46,${0.35 + 0.25 * Math.sin(g.time * 8)})`;
        ctx.beginPath(); ctx.roundRect(-len / 2 - 4, -wd / 2 - 4, len + 8, wd + 8, 5); ctx.fill();
      }
      ctx.fillStyle = tr.line.color; ctx.strokeStyle = '#24292f'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(-len / 2, -wd / 2, len, wd, wd * 0.3); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 1; k <= cars; k++) { const x = -len / 2 + (len * k) / (cars + 1); ctx.moveTo(x, -wd / 2 + 2); ctx.lineTo(x, wd / 2 - 2); }
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(tr.dir > 0 ? len / 2 - wd * 0.35 : -len / 2 + wd * 0.35, 0, wd * 0.16, 0, 7); ctx.fill();
      ctx.restore();
    }
  }

  drawPreview(ui) {
    const ctx = this.ctx, z = this.cam.z, g = this.game;
    if (ui.preview && ui.preview.path) {
      const { path, quote } = ui.preview, bad = !quote.ok || quote.cost > g.money, n = g.net(ui.layer);
      ctx.fillStyle = bad ? 'rgba(207,34,46,0.16)' : 'rgba(9,105,218,0.14)';
      const marked = new Set();
      for (const e of quote.edges) for (const t of [e.a, n.nb(e.a, e.d)]) {
        if (marked.has(t)) continue; marked.add(t);
        const [sx, sy] = this.toScreen(t % W, (t / W) | 0); ctx.fillRect(sx, sy, z, z);
      }
      ctx.strokeStyle = bad ? '#cf222e' : '#0969da'; ctx.lineWidth = Math.max(2, z * 0.12);
      ctx.setLineDash([z * 0.3, z * 0.2]); ctx.lineCap = 'round';
      ctx.beginPath();
      path.forEach((t, i) => { const [sx, sy] = this.tc(t); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
      ctx.stroke(); ctx.setLineDash([]);
    }
    if (ui.linePreview && ui.linePreview.length > 1) {
      ctx.strokeStyle = ui.pendingColor; ctx.lineWidth = Math.max(3, z * 0.2); ctx.globalAlpha = 0.5;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      ui.linePreview.forEach((t, i) => { const [sx, sy] = this.tc(t); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
      ctx.stroke(); ctx.globalAlpha = 1;
    }
  }

  drawHover(ui) {
    if (ui.hover == null || ui.hover < 0) return;
    const ctx = this.ctx, z = this.cam.z, t = ui.hover;
    const [sx, sy] = this.toScreen(t % W, (t / W) | 0);
    if (ui.tool === 'station' && ui.ghost) {
      ctx.globalAlpha = 0.6;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(SPRITES[ui.layer === 'rail' ? 'station' : 'metrostation'].canvas, sx + z * 0.1, sy + z * 0.1, z * 0.8, z * 0.8);
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = ui.tool === 'bulldoze' ? '#cf222e' : '#0969da';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx + 0.75, sy + 0.75, z - 1.5, z - 1.5);
  }

  drawFloaters(dt, under) {
    const ctx = this.ctx, g = this.game;
    ctx.textAlign = 'center';
    ctx.font = '700 12px system-ui, sans-serif';
    g.events = g.events.filter(e => (e.t += dt) < 1.6);
    for (const e of g.events) {
      if ((e.kind === 'metro') !== under) continue;
      const [sx, sy] = this.toScreen(e.x + 0.5, e.y);
      const y = sy - 10 - e.t * 22;
      ctx.globalAlpha = Math.max(0, 1 - e.t / 1.6);
      ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.strokeText(e.text, sx, y);
      ctx.fillStyle = '#1a7f37'; ctx.fillText(e.text, sx, y);
    }
    ctx.globalAlpha = 1;
  }

  drawMini(ui) {
    const m = this.mini, ctx = m.getContext('2d'), g = this.game;
    const s = m.width / W;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.miniImg, 0, 0, m.width, m.height);
    const b = g.bounds;
    ctx.fillStyle = 'rgba(234,238,242,0.75)';
    ctx.beginPath(); ctx.rect(0, 0, m.width, m.height); ctx.rect((b.x + b.w) * s, b.y * s, -b.w * s, b.h * s); ctx.fill('evenodd');
    ctx.fillStyle = '#24292f';
    const n = g.rail;
    for (let t = 0; t < W * H; t++) if (n.mask[t]) ctx.fillRect((t % W) * s, ((t / W) | 0) * s, Math.max(1, s), Math.max(1, s));
    const [x0, y0] = this.toWorld(0, 0), [x1, y1] = this.toWorld(this.vw, this.vh);
    ctx.strokeStyle = '#0969da'; ctx.lineWidth = 1.5;
    ctx.strokeRect(x0 * s, y0 * s, (x1 - x0) * s, (y1 - y0) * s);
  }
}
