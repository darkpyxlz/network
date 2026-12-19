// Canvas renderer: terrain image, grid, track, lines, junctions, towns, trains, overlays.
'use strict';

const TEX = 6; // terrain texture pixels per tile

// Per-terrain 6x6 texture: 0 = base shade, 1 = darker mark, 2 = lighter mark.
const PATTERNS = {
  [T.WATER]:  ['000000', '011000', '100100', '000000', '000011', '000100'],
  [T.MEADOW]: ['000000', '000000', '001000', '000000', '000000', '000001'],
  [T.HILLS]:  ['000000', '001100', '010010', '000000', '000000', '000000'],
  [T.UPLANDS]:['000000', '001000', '010100', '000000', '000010', '000101'],
  [T.MOUNT]:  ['000000', '001000', '011100', '111110', '000000', '000000'],
  [T.PEAK]:   ['001000', '012100', '111110', '000000', '000100', '001110'],
};

function buildTerrainImage(world) {
  const cv = document.createElement('canvas');
  cv.width = W * TEX; cv.height = H * TEX;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(cv.width, cv.height);
  const d = img.data;
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
    const t = world.terrain[ty * W + tx], [r, g, b] = TERRAIN[t].rgb, pat = PATTERNS[t];
    for (let py = 0; py < TEX; py++) for (let px = 0; px < TEX; px++) {
      const m = pat ? pat[py][px] : '0';
      const k = m === '1' ? (t === T.WATER ? -26 : -16) : m === '2' ? 18 : 0;
      const i = ((ty * TEX + py) * cv.width + tx * TEX + px) * 4;
      d[i] = r + k; d[i + 1] = g + k; d[i + 2] = b + (t === T.WATER && m === '1' ? -14 : k); d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

class Renderer {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = { x: W / 2, y: H / 2, z: 24 };
    this.dpr = 1;
    this.hatch = null;
  }
  setGame(game) {
    this.game = game;
    this.terrainImg = buildTerrainImage(game.world);
    this.shownBounds = { ...game.bounds };
  }
  resize() {
    const r = this.cv.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cv.width = Math.round(r.width * this.dpr); this.cv.height = Math.round(r.height * this.dpr);
    this.vw = r.width; this.vh = r.height;
  }
  toScreen(x, y) { const c = this.cam; return [(x - c.x) * c.z + this.vw / 2, (y - c.y) * c.z + this.vh / 2]; }
  toWorld(sx, sy) { const c = this.cam; return [(sx - this.vw / 2) / c.z + c.x, (sy - this.vh / 2) / c.z + c.y]; }
  tileAt(sx, sy) {
    const [x, y] = this.toWorld(sx, sy);
    const tx = Math.floor(x), ty = Math.floor(y);
    return tx < 0 || ty < 0 || tx >= W || ty >= H ? -1 : ty * W + tx;
  }
  clampCam() {
    const c = this.cam;
    c.z = Math.max(6, Math.min(56, c.z));
    c.x = Math.max(0, Math.min(W, c.x)); c.y = Math.max(0, Math.min(H, c.y));
  }
  hatchPattern(ctx) {
    if (this.hatch) return this.hatch;
    const p = document.createElement('canvas'); p.width = p.height = 10;
    const g = p.getContext('2d');
    g.fillStyle = 'rgba(250,250,250,0.86)'; g.fillRect(0, 0, 10, 10);
    g.strokeStyle = 'rgba(0,0,0,0.09)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, 10); g.lineTo(10, 0); g.moveTo(-5, 5); g.lineTo(5, -5); g.moveTo(5, 15); g.lineTo(15, 5); g.stroke();
    return (this.hatch = ctx.createPattern(p, 'repeat'));
  }

  draw(ui, dt) {
    const g = this.game, ctx = this.ctx, cam = this.cam, z = cam.z;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#fafafa';
    ctx.fillRect(0, 0, this.vw, this.vh);

    // Animate territory expansion.
    const sb = this.shownBounds, tb = g.bounds, k = Math.min(1, dt * 1.6);
    for (const p of ['x', 'y', 'w', 'h']) sb[p] += (tb[p] - sb[p]) * k;

    // Visible tile range.
    const [wx0, wy0] = this.toWorld(0, 0), [wx1, wy1] = this.toWorld(this.vw, this.vh);
    const x0 = Math.max(0, Math.floor(wx0)), y0 = Math.max(0, Math.floor(wy0));
    const x1 = Math.min(W - 1, Math.ceil(wx1)), y1 = Math.min(H - 1, Math.ceil(wy1));

    // Terrain.
    ctx.imageSmoothingEnabled = false;
    const [ox, oy] = this.toScreen(0, 0);
    ctx.drawImage(this.terrainImg, ox, oy, W * z, H * z);

    // Grid.
    if (z >= 9) {
      ctx.strokeStyle = `rgba(0,0,0,${z >= 18 ? 0.07 : 0.045})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = x0; x <= x1 + 1; x++) { const sx = Math.round(this.toScreen(x, 0)[0]) + 0.5; ctx.moveTo(sx, Math.max(0, oy)); ctx.lineTo(sx, Math.min(this.vh, oy + H * z)); }
      for (let y = y0; y <= y1 + 1; y++) { const sy = Math.round(this.toScreen(0, y)[1]) + 0.5; ctx.moveTo(Math.max(0, ox), sy); ctx.lineTo(Math.min(this.vw, ox + W * z), sy); }
      ctx.stroke();
    }

    // Locked territory veil.
    ctx.fillStyle = this.hatchPattern(ctx);
    const [bx, by] = this.toScreen(sb.x, sb.y), bw = sb.w * z, bh = sb.h * z;
    ctx.beginPath();
    ctx.rect(0, 0, this.vw, this.vh);
    ctx.rect(bx + bw, by, -bw, bh); // inner hole (reverse winding)
    ctx.fill('evenodd');
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, by, bw, bh);
    ctx.setLineDash([]);


    this.drawTrack(x0, y0, x1, y1);
    this.drawPreview(ui);
    this.drawJunctions(ui);
    this.drawTowns(x0, y0, x1, y1, ui);
    this.drawTrains();

    // Faint unknown towns beyond the border.
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    for (const c of g.world.cities) {
      if (c.x >= tb.x && c.y >= tb.y && c.x < tb.x + tb.w && c.y < tb.y + tb.h) continue;
      if (c.x < x0 - 1 || c.x > x1 + 1 || c.y < y0 - 1 || c.y > y1 + 1) continue;
      const [sx, sy] = this.toScreen(c.x + 0.5, c.y + 0.5);
      ctx.fillRect(sx - z * 0.18, sy - z * 0.18, z * 0.36, z * 0.36);
    }

    this.drawHover(ui);
    this.drawFloaters(dt);
  }

  drawTrack(x0, y0, x1, y1) {
    const g = this.game, n = g.net, ctx = this.ctx, z = this.cam.z;
    const lineById = new Map(g.lines.map(l => [l.id, l]));
    // Sleepers.
    if (z >= 14) {
      ctx.strokeStyle = '#b9b9b9'; ctx.lineWidth = Math.max(1, z * 0.07);
      ctx.beginPath();
      for (let y = y0 - 1; y <= y1 + 1; y++) for (let x = x0 - 1; x <= x1 + 1; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const t = y * W + x, m = n.mask[t];
        if (!m) continue;
        for (let d = 0; d < 4; d++) {
          if (!((m >> d) & 1)) continue;
          const len = d & 1 ? SQ2 : 1, steps = Math.round(len * 3);
          const nx = -DY[d] / len, ny = DX[d] / len, s = 0.22;
          for (let i = 0; i < steps; i++) {
            const f = (i + 0.5) / steps;
            const cx = x + 0.5 + DX[d] * f, cy = y + 0.5 + DY[d] * f;
            const [ax, ay] = this.toScreen(cx - nx * s, cy - ny * s), [bx, by] = this.toScreen(cx + nx * s, cy + ny * s);
            ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
          }
        }
      }
      ctx.stroke();
    }
    // Rails.
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#1a1a1a'; ctx.lineWidth = Math.max(1.5, z * 0.09);
    ctx.beginPath();
    const used = [];
    for (let y = y0 - 1; y <= y1 + 1; y++) for (let x = x0 - 1; x <= x1 + 1; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const t = y * W + x, m = n.mask[t];
      if (!m) continue;
      for (let d = 0; d < 4; d++) {
        if (!((m >> d) & 1)) continue;
        const [ax, ay] = this.toScreen(x + 0.5, y + 0.5), [bx, by] = this.toScreen(x + 0.5 + DX[d], y + 0.5 + DY[d]);
        ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
        const ids = g.edgeUse.get(t * 8 + d);
        if (ids) used.push([x, y, d, ids]);
      }
    }
    ctx.stroke();
    // Coloured line strands, side by side where lines share track.
    const sw = Math.max(2, z * 0.13);
    ctx.lineCap = 'round';
    for (const [x, y, d, ids] of used) {
      const len = d & 1 ? SQ2 : 1, nx = -DY[d] / len, ny = DX[d] / len;
      const [ax, ay] = this.toScreen(x + 0.5, y + 0.5), [bx, by] = this.toScreen(x + 0.5 + DX[d], y + 0.5 + DY[d]);
      ids.forEach((id, i) => {
        const L = lineById.get(id);
        if (!L) return;
        const off = (i - (ids.length - 1) / 2) * sw * 1.1;
        ctx.strokeStyle = L.color; ctx.lineWidth = sw;
        ctx.globalAlpha = this.dim && this.dim !== id ? 0.25 : 1;
        ctx.beginPath(); ctx.moveTo(ax + nx * off, ay + ny * off); ctx.lineTo(bx + nx * off, by + ny * off); ctx.stroke();
      });
      ctx.globalAlpha = 1;
    }
  }

  drawJunctions(ui) {
    const g = this.game, n = g.net, ctx = this.ctx, z = this.cam.z;
    for (const c of n.clusters) {
      let wait = 0;
      for (const t of c.tiles) wait += n.wait[t];
      const sel = ui.sel && ui.sel.type === 'junction' && ui.sel.id === c.id;
      for (const t of c.tiles) {
        const [sx, sy] = this.toScreen(t % W + 0.5, ((t / W) | 0) + 0.5);
        const r = Math.max(4, z * 0.3);
        if (wait > 0.5) { // congestion halo
          ctx.fillStyle = `rgba(229,55,44,${Math.min(0.55, wait / 14)})`;
          ctx.beginPath(); ctx.arc(sx, sy, r * (1.6 + Math.min(1.2, wait / 10)), 0, 7); ctx.fill();
        }
        ctx.fillStyle = '#fff'; ctx.strokeStyle = sel ? '#1f64e0' : '#111'; ctx.lineWidth = Math.max(1.5, z * 0.07);
        ctx.beginPath();
        if (c.level === 2) ctx.roundRect(sx - r, sy - r, r * 2, r * 2, r * 0.35); else ctx.arc(sx, sy, r, 0, 7);
        ctx.fill(); ctx.stroke();
        if (c.level >= 1) {
          ctx.fillStyle = '#111';
          ctx.beginPath(); ctx.arc(sx, sy, r * 0.4, 0, 7); ctx.fill();
        }
        if (c.holders.size) { // occupied: inner ring in occupying line colour
          const tr = c.holders.values().next().value;
          ctx.strokeStyle = tr.line.color; ctx.lineWidth = Math.max(1.5, z * 0.08);
          ctx.beginPath(); ctx.arc(sx, sy, r * 0.72, 0, 7); ctx.stroke();
        }
      }
    }
  }

  drawTowns(x0, y0, x1, y1, ui) {
    const g = this.game, ctx = this.ctx, z = this.cam.z, b = g.bounds;
    ctx.textAlign = 'center';
    for (const c of g.world.cities) {
      if (c.x < x0 - 2 || c.x > x1 + 2 || c.y < y0 - 2 || c.y > y1 + 2) continue;
      if (!(c.x >= b.x && c.y >= b.y && c.x < b.x + b.w && c.y < b.y + b.h)) continue;
      const [sx, sy] = this.toScreen(c.x + 0.5, c.y + 0.5);
      const s = z * (0.62 + Math.min(0.55, c.pop / 9000));
      const pick = ui.pending && ui.pending.indexOf(c.id);
      const sel = ui.sel && ui.sel.type === 'city' && ui.sel.id === c.id;
      ctx.lineWidth = Math.max(2, z * 0.1);
      ctx.strokeStyle = sel ? '#1f64e0' : '#111';
      ctx.fillStyle = c.served ? '#111' : '#fff';
      ctx.beginPath(); ctx.roundRect(sx - s / 2, sy - s / 2, s, s, s * 0.2); ctx.fill(); ctx.stroke();
      if (c.served) { ctx.fillStyle = '#fff'; const i = s * 0.32; ctx.fillRect(sx - i / 2, sy - i / 2, i, i); }
      if (pick >= 0 && ui.pending) {
        ctx.fillStyle = ui.pendingColor; ctx.beginPath(); ctx.arc(sx + s / 2, sy - s / 2, Math.max(8, z * 0.32), 0, 7); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.max(10, z * 0.38)}px Archivo, sans-serif`;
        ctx.fillText(pick + 1, sx + s / 2, sy - s / 2 + Math.max(3.5, z * 0.13));
      }
      // Label
      if (z >= 8.5 || c.pop > 3000) {
        const fs = Math.max(11, Math.min(15, z * 0.55));
        ctx.font = `600 ${fs}px Archivo, sans-serif`;
        const ly = sy - s / 2 - 6;
        ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineJoin = 'round';
        ctx.strokeText(c.name, sx, ly); ctx.fillStyle = '#111'; ctx.fillText(c.name, sx, ly);
        if (z >= 16) {
          ctx.font = `500 ${fs - 2}px Archivo, sans-serif`;
          const info = Math.round(c.pop).toLocaleString() + (c.served ? ` · ${Math.floor(c.waiting)} waiting` : '');
          const iy = sy + s / 2 + fs;
          ctx.strokeText(info, sx, iy); ctx.fillStyle = '#555'; ctx.fillText(info, sx, iy);
        }
      }
      // Waiting passengers as a small bar.
      if (c.served && c.waiting >= 1) {
        const cap = 40 + c.pop / 7, f = Math.min(1, c.waiting / cap);
        const bw = s * 1.1, bh = Math.max(3, z * 0.1), bx = sx - bw / 2, by = sy + s / 2 + 3;
        ctx.fillStyle = '#ddd'; ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = f > 0.85 ? '#e5372c' : '#111'; ctx.fillRect(bx, by, bw * f, bh);
      }
    }
  }

  drawTrains() {
    const g = this.game, ctx = this.ctx, z = this.cam.z;
    for (const tr of g.trains) {
      const P = tr.line.path;
      const i = Math.min(P.length - 2, Math.max(0, Math.floor(tr.pos))), f = tr.pos - i;
      const a = P[i], b = P[i + 1];
      const ax = a % W + 0.5, ay = ((a / W) | 0) + 0.5, bx = b % W + 0.5, by = ((b / W) | 0) + 0.5;
      const [sx, sy] = this.toScreen(ax + (bx - ax) * f, ay + (by - ay) * f);
      const ang = Math.atan2(by - ay, bx - ax);
      const cars = tr.line.carriages;
      const len = z * (0.55 + 0.16 * cars), wd = Math.max(5, z * 0.34);
      ctx.save();
      ctx.translate(sx, sy); ctx.rotate(ang);
      ctx.globalAlpha = this.dim && this.dim !== tr.line.id ? 0.3 : 1;
      if (tr.state === 'wait') {
        ctx.fillStyle = `rgba(229,55,44,${0.35 + 0.25 * Math.sin(g.time * 8)})`;
        ctx.beginPath(); ctx.roundRect(-len / 2 - 4, -wd / 2 - 4, len + 8, wd + 8, 5); ctx.fill();
      }
      ctx.fillStyle = tr.line.color; ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(-len / 2, -wd / 2, len, wd, wd * 0.3); ctx.fill(); ctx.stroke();
      // Car divisions and a nose in the direction of travel.
      ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 1; k <= cars; k++) { const x = -len / 2 + (len * k) / (cars + 1); ctx.moveTo(x, -wd / 2 + 2); ctx.lineTo(x, wd / 2 - 2); }
      ctx.stroke();
      ctx.fillStyle = '#fff';
      const nose = tr.dir > 0 ? len / 2 - wd * 0.35 : -len / 2 + wd * 0.35;
      ctx.beginPath(); ctx.arc(nose, 0, wd * 0.16, 0, 7); ctx.fill();
      ctx.restore();
    }
  }

  drawPreview(ui) {
    const ctx = this.ctx, z = this.cam.z;
    if (ui.preview && ui.preview.path) {
      const { path, quote } = ui.preview;
      const bad = !quote.ok || quote.cost > this.game.money;
      // Tiles needing new track.
      ctx.fillStyle = bad ? 'rgba(229,55,44,0.18)' : 'rgba(31,100,224,0.14)';
      const marked = new Set();
      for (const e of quote.edges) for (const t of [e.a, this.game.net.nb(e.a, e.d)]) {
        if (marked.has(t)) continue; marked.add(t);
        const [sx, sy] = this.toScreen(t % W, (t / W) | 0); ctx.fillRect(sx, sy, z, z);
      }
      ctx.strokeStyle = bad ? '#e5372c' : '#1f64e0'; ctx.lineWidth = Math.max(2, z * 0.12);
      ctx.setLineDash([z * 0.3, z * 0.2]); ctx.lineCap = 'round';
      ctx.beginPath();
      path.forEach((t, i) => { const [sx, sy] = this.toScreen(t % W + 0.5, ((t / W) | 0) + 0.5); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
      ctx.stroke(); ctx.setLineDash([]);
    }
    if (ui.linePreview && ui.linePreview.length > 1) {
      ctx.strokeStyle = ui.pendingColor; ctx.lineWidth = Math.max(3, z * 0.2); ctx.globalAlpha = 0.55;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      ui.linePreview.forEach((t, i) => { const [sx, sy] = this.toScreen(t % W + 0.5, ((t / W) | 0) + 0.5); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
      ctx.stroke(); ctx.globalAlpha = 1;
    }
  }

  drawHover(ui) {
    if (ui.hover < 0 || ui.hover == null) return;
    const ctx = this.ctx, z = this.cam.z, t = ui.hover;
    const [sx, sy] = this.toScreen(t % W, (t / W) | 0);
    ctx.strokeStyle = ui.tool === 'bulldoze' ? '#e5372c' : '#1f64e0';
    ctx.lineWidth = 2;
    ctx.strokeRect(sx + 1, sy + 1, z - 2, z - 2);
  }

  drawFloaters(dt) {
    const ctx = this.ctx, g = this.game;
    ctx.textAlign = 'center';
    ctx.font = '700 13px Archivo, sans-serif';
    g.events = g.events.filter(e => (e.t += dt) < 1.6);
    for (const e of g.events) {
      const [sx, sy] = this.toScreen(e.x + 0.5, e.y);
      const y = sy - 14 - e.t * 22;
      ctx.globalAlpha = Math.max(0, 1 - e.t / 1.6);
      ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.strokeText(e.text, sx, y);
      ctx.fillStyle = '#0d7a3e'; ctx.fillText(e.text, sx, y);
    }
    ctx.globalAlpha = 1;
  }
}
