// Input, cards, panels, hotbar and the main loop.
'use strict';
{
  const SAVE_KEY = 'railgrid.save.v3';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = v => (v < 0 ? '−$' : '$') + Math.abs(Math.round(v)).toLocaleString();
  const pct = v => Math.round(v * 100) + '%';
  const icon = n => `<img src="${SPRITES[n].url}" alt="">`;

  const canvas = $('map');
  const R = new Renderer(canvas, $('minimap'));
  let G = null;
  const ui = {
    layer: 'rail', tool: 'inspect', mode: 'smart', hover: -1, sel: null, panel: null,
    preview: null, pending: null, pendingColor: '#0969da', linePreview: null, ghost: false,
    speed: 1, lastSpeed: 1,
  };
  const TOOLS = ['inspect', 'track', 'station', 'line', 'bulldoze'];
  const toolInfo = () => ({
    inspect: { icon: 'inspect', name: 'Inspect', tip: 'Click cities, stations, trains and junctions. Drag to pan.' },
    track: ui.layer === 'rail'
      ? { icon: 'track', name: 'Rail track', tip: 'Railway between cities. Darker ground costs more; water needs bridges; built-up city tiles cost 3×.' }
      : { icon: 'metrotrack', name: 'Metro tunnel', tip: `Tunnels under one city, ${money(METRO_BASE)} a tile whatever the ground.` },
    station: ui.layer === 'rail'
      ? { icon: 'station', name: 'Rail station', tip: `One per city, ${money(KIND.rail.station)}. People within 1 tile walk to it; metro stops next to it feed it.` }
      : { icon: 'metrostation', name: 'Metro station', tip: `${money(KIND.metro.station)}. Serves the city tiles within 2.` },
    line: { icon: 'line', name: ui.layer === 'rail' ? 'Rail line' : 'Metro line', tip: `Click stations to string them together. Each new one joins whichever end of the line it connects to. A train costs ${money(KIND[ui.layer].train)}.` },
    bulldoze: { icon: 'bulldoze', name: 'Bulldoze', tip: 'Remove track or an unused station on this layer. Refunds part of the cost.' },
  });

  // ---------- Toasts / banner / tooltip ----------
  function toast(text, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind; el.textContent = text;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 2800);
    while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  }
  let bannerTimer = 0;
  function banner(html) {
    const b = $('banner');
    b.innerHTML = html; b.classList.remove('hidden');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => b.classList.add('hidden'), 5200);
  }
  const tip = $('tip');
  document.addEventListener('mouseover', e => {
    const el = e.target.closest && e.target.closest('[data-tip],[data-tipx]');
    if (!el) { tip.classList.add('hidden'); return; }
    tip.innerHTML = el.dataset.tip ? el.dataset.tip : esc(el.dataset.tipx);
    tip.classList.remove('hidden');
    const r = el.getBoundingClientRect(), tr = tip.getBoundingClientRect();
    let x = r.left + r.width / 2 - tr.width / 2, y = r.top - tr.height - 8;
    if (y < 8) y = r.bottom + 8;
    tip.style.left = Math.max(8, Math.min(innerWidth - tr.width - 8, x)) + 'px'; tip.style.top = y + 'px';
  });

  // ---------- Game lifecycle ----------
  function attach(game) {
    G = game;
    R.setGame(G);
    G.on('level', e => banner(`<h2>Territory ${e.level}</h2><p>The survey is done and the map has grown. +${money(e.grant)}</p>` +
      (e.unlock ? `<p class="unlock">Unlocked: ${esc(e.unlock.text)}</p>` : '')));
    G.on('goal', g => toast('Goal complete: ' + g.text, 'good'));
    G.on('grow', e => R.repaint(e.tiles));
    const b = G.bounds;
    R.resize();
    R.cam.x = b.x + b.w / 2; R.cam.y = b.y + b.h / 2;
    R.cam.z = Math.max(8, Math.min(26, Math.min(R.vw / (b.w + 4), R.vh / (b.h + 10))));
    ui.sel = null; ui.pending = null; ui.preview = null; ui.linePreview = null;
    setLayer('rail'); setTool('inspect');
    renderSel(true); closePanel();
  }
  function newGame(seed) { attach(new Game(seed ?? ((Math.random() * 2 ** 31) | 0))); save(); }
  function save() { if (G) try { localStorage.setItem(SAVE_KEY, JSON.stringify(G.serialize())); } catch (e) { /* storage unavailable */ } }
  function loadFrom(data) {
    try { if (data && data.v === 3) { attach(Game.load(data)); return true; } } catch (e) { console.warn('load failed', e); }
    return false;
  }

  // ---------- Layers and tools ----------
  function setLayer(l) {
    if (ui.layer !== l) { ui.pending = null; ui.linePreview = null; ui.preview = null; ui.editing = null; }
    ui.layer = l;
    document.querySelectorAll('#layers .btn').forEach(b => b.classList.toggle('on', b.dataset.layer === l));
    renderTabs(); renderHotbar(); renderToolInfo();
  }
  function setTool(t) {
    ui.tool = t; ui.preview = null;
    if (t !== 'line') { ui.pending = null; ui.linePreview = null; ui.editing = null; }
    canvas.className = t === 'inspect' ? 'pan' : t === 'bulldoze' ? 'doze' : 'cross';
    renderHotbar(); renderToolInfo();
  }
  function renderTabs() {
    $('tabs').innerHTML = [['rail', 'track', 'Surface railways'], ['metro', 'metrostation', 'Metro, underground']].map(([l, ic, name]) =>
      `<button class="tab ${ui.layer === l ? 'on' : ''}" data-layer="${l}">${icon(ic)}${name}</button>`).join('');
  }
  function renderHotbar() {
    const info = toolInfo();
    $('hotbar').innerHTML = TOOLS.map((t, i) => {
      const f = info[t];
      const price = t === 'station' ? money(KIND[ui.layer].station) : t === 'line' ? money(KIND[ui.layer].train) : '';
      return `<button class="hslot ${ui.tool === t ? 'on' : ''}" data-tool="${t}" data-tip="<div class='tt'>${esc(f.name)}</div><div class='ts'>${esc(f.tip)}</div>"><span class="k">${i + 1}</span>${icon(f.icon)}<span class="n">${price}</span></button>`;
    }).join('');
  }
  function renderToolInfo() {
    const o = $('toolinfo'), f = toolInfo()[ui.tool];
    if (!G) return;
    if (ui.tool === 'track') {
      o.innerHTML = `<b>${f.name}</b><span class="seg"><button data-mode="smart" class="${ui.mode === 'smart' ? 'on' : ''}">Smart route</button><button data-mode="free" class="${ui.mode === 'free' ? 'on' : ''}">Freehand</button></span>` +
        `<span class="hint">${ui.layer === 'rail' ? 'Drag from a station or track toward another city.' : 'Drag inside a city, between metro stations.'}</span>` +
        (ui.preview ? `<span class="cost ${!ui.preview.quote.ok || ui.preview.quote.cost > G.money ? 'red' : ''}">${money(ui.preview.quote.cost)}</span>` : '');
    } else if (ui.tool === 'line') {
      const p = ui.pending || [];
      o.innerHTML = p.length
        ? p.map((id, i) => `<span class="chip"><i style="background:${ui.pendingColor}">${i + 1}</i>${esc(G.station(id).name)}</span>`).join('') +
          (ui.editing ? `<button class="btn primary small" data-act="open-line" ${p.length < 2 ? 'disabled' : ''}>Save line</button>`
            : `<button class="btn primary small" data-act="open-line" ${p.length < 2 ? 'disabled' : ''}>Open line<small>${money(KIND[ui.layer].train)}</small></button>`) +
          `<button class="btn small" data-act="undo-stop">Undo</button><button class="btn small" data-act="cancel-line">Cancel</button>`
        : `<b>${f.name}</b><span class="hint">${f.tip}</span>`;
    } else if (ui.tool === 'inspect') {
      o.innerHTML = `<span class="hint">Pick a tool below (keys 1–5) · Tab switches between surface and metro · G opens the guide</span>`;
    } else o.innerHTML = `<b>${f.name}</b><span class="hint">${f.tip}</span>`;
  }
  function nextLineColor() {
    const used = new Set(G.lines.map(l => l.color));
    return LINE_COLORS.find(c => !used.has(c)) || LINE_COLORS[G.nextLine % LINE_COLORS.length];
  }
  function addStop(sid) {
    const s = G.station(sid);
    if (!ui.pending) { ui.pending = []; ui.pendingColor = nextLineColor(); }
    const p = ui.pending;
    if (p[0] === sid || p[p.length - 1] === sid) return;
    if (p.length) {
      const last = G.station(p[p.length - 1]), first = G.station(p[0]);
      if (s.kind === 'metro' && last.city !== s.city) { toast('A metro line stays inside one city.', 'bad'); return; }
      // A line has two open ends: join the new stop to whichever end it connects to, the nearer one if both do.
      const toEnd = G.planLine(s.kind, [last.id, sid]);
      const toStart = p.length > 1 && G.planLine(s.kind, [sid, first.id]);
      const dist = o => Math.hypot(o.x - s.x, o.y - s.y);
      if (toEnd && (!toStart || dist(last) <= dist(first))) p.push(sid);
      else if (toStart) p.unshift(sid);
      else { toast(`No ${s.kind === 'rail' ? 'track' : 'tunnel'} joins ${s.name} to either end of the line yet.`, 'bad'); return; }
    } else p.push(sid);
    ui.linePreview = p.length > 1 ? G.planLine(s.kind, p) : null;
    renderToolInfo();
  }
  function openPending() {
    if (ui.editing) {
      const L = G.lines.find(l => l.id === ui.editing);
      const r = L ? G.editLine(L, ui.pending || []) : { ok: false, why: 'That line is gone.' };
      if (!r.ok) { toast(r.why, 'bad'); return; }
      toast(`Line updated: ${lineName(L)}`, 'good');
      setTool('inspect');
      select({ type: 'line', id: L.id });
      return;
    }
    const r = G.openLine(ui.layer, ui.pending || []);
    if (!r.ok) { toast(r.why, 'bad'); return; }
    toast(`${KIND[ui.layer].name} line opened: ${lineName(r.line)}`, 'good');
    ui.pending = null; ui.linePreview = null;
    setTool('inspect');
    select({ type: 'line', id: r.line.id });
  }

  // ---------- Selection ----------
  function select(s) {
    ui.sel = s;
    R.dim = s && s.type === 'line' ? s.id : null;
    renderSel(true);
  }
  function lineName(L) { return G.station(L.stops[0]).name.replace(' Central', '') + ' – ' + G.station(L.stops[L.stops.length - 1]).name.replace(' Central', ''); }
  function nearestCity(x, y) {
    let best = null, bd = Infinity;
    for (const c of G.world.cities) { const d = (c.x - x) ** 2 + (c.y - y) ** 2; if (d < bd) { bd = d; best = c; } }
    return best;
  }
  const clusterKey = c => Math.min(...c.tiles);
  const findCluster = (kind, key) => { const n = G.net(kind), i = n.cluster[key]; return i >= 0 ? n.clusters[i] : null; };
  const clusterWait = (kind, c) => c.tiles.reduce((a, t) => a + G.net(kind).wait[t], 0);
  function clusterLines(kind, c) {
    const ids = new Set(), n = G.net(kind);
    for (const t of c.tiles) for (let d = 0; d < 8; d++) if (n.has(t, d)) (G.edgeUse[kind].get(Network.key(t, d, n.nb(t, d))) || []).forEach(i => ids.add(i));
    return G.lines.filter(l => ids.has(l.id));
  }
  function clickInspect(t, wx, wy) {
    let best = null, bd = 0.5;
    for (const tr of G.trains) {
      if (tr.line.kind !== ui.layer) continue;
      const P = tr.line.path, i = Math.min(P.length - 2, Math.floor(tr.pos)), f = tr.pos - i;
      const ax = P[i] % W + 0.5, ay = ((P[i] / W) | 0) + 0.5, bx = P[i + 1] % W + 0.5, by = ((P[i + 1] / W) | 0) + 0.5;
      const d = Math.hypot(ax + (bx - ax) * f - wx, ay + (by - ay) * f - wy);
      if (d < bd) { bd = d; best = tr; }
    }
    if (best) return select({ type: 'line', id: best.line.id });
    const other = ui.layer === 'rail' ? 'metro' : 'rail';
    for (const k of [ui.layer, other]) { const sid = G.stationAt[k][t]; if (sid >= 0) return select({ type: 'station', id: sid }); }
    const n = G.net(ui.layer);
    if (n.cluster[t] >= 0) return select({ type: 'junction', kind: ui.layer, key: clusterKey(n.clusters[n.cluster[t]]) });
    if (n.mask[t]) {
      const ids = new Set();
      for (let d = 0; d < 8; d++) if (n.has(t, d)) (G.edgeUse[ui.layer].get(Network.key(t, d, n.nb(t, d))) || []).forEach(i => ids.add(i));
      if (ids.size === 1) return select({ type: 'line', id: [...ids][0] });
    }
    const cid = G.world.cityAt[t];
    if (cid >= 0 && G.inBounds(t)) return select({ type: 'city', id: cid });
    select({ type: 'tile', t });
  }

  // ---------- Selection card ----------
  let lastSel = '';
  function renderSel(force) {
    if (!G) return;
    const h = selHTML();
    const el = $('sel');
    el.classList.toggle('hidden', !h);
    el.classList.add('card');
    if (force || h !== lastSel) { el.innerHTML = h; lastSel = h; }
  }
  const lineRow = L => `<button class="rec click" data-act="sel-line" data-id="${L.id}"><span class="sw" style="background:${L.color}"></span><span class="grow"><span class="t">${esc(lineName(L))}</span><span class="s">${KIND[L.kind].name} · ${L.stops.length} stops · ${L.trains.length} train${L.trains.length > 1 ? 's' : ''}</span></span><span class="n">${money(L.earned)}</span></button>`;
  function coverBar(r) {
    return `<div class="bar"><span style="width:${pct(Math.min(1, r.walk))};background:#1a7f37"></span><span style="width:${pct(Math.max(0, Math.min(1, r.walk + r.fed) - r.walk))};background:#cf222e"></span></div>
      <div class="legend"><span><i style="background:#1a7f37"></i>Walk-in ${pct(r.walk)}</span><span><i style="background:#cf222e"></i>Metro-fed ${pct(Math.min(1, r.walk + r.fed) - Math.min(1, r.walk))}</span></div>`;
  }
  function selHTML() {
    const s = ui.sel;
    if (!s) return '';
    if (s.type === 'city') {
      const c = G.world.cities[s.id];
      const rs = G.stations.find(o => o.kind === 'rail' && o.city === c.id);
      const ms = G.stations.filter(o => o.kind === 'metro' && o.city === c.id);
      const metroCover = ms.reduce((a, m) => a + m.cover, 0);
      return `<h3>${esc(c.name)}</h3><div class="sub">${c.pop > 9000 ? 'City' : c.pop > 2500 ? 'Town' : 'Village'} · ${c.tiles.length} tiles</div>
        <dl class="kv"><dt>Population</dt><dd>${Math.round(c.pop).toLocaleString()}</dd>
        <dt>Rail station</dt><dd>${rs ? esc(rs.name) : 'none'}</dd>
        <dt>Metro stations</dt><dd>${ms.length}</dd>
        <dt>Metro coverage</dt><dd>${pct(Math.min(1, metroCover))}</dd>
        <dt>Arrivals</dt><dd>${c.got.toLocaleString()}</dd></dl>
        ${rs ? '<div class="sec">Who can reach the rail station</div>' + coverBar(rs) : '<p class="muted">Build a rail station here, then join it to another city.</p>'}
        <p class="muted">A metro stop next to the rail station brings everyone on that metro system to the trains.</p>
        <div class="acts">${!rs ? '<button class="btn small" data-act="tool" data-layer="rail" data-tool="station">Place rail station</button>' : ''}<button class="btn small" data-act="tool" data-layer="metro" data-tool="station">Place metro station</button></div>`;
    }
    if (s.type === 'station') {
      const st = G.station(s.id);
      if (!st) { ui.sel = null; return ''; }
      const c = G.world.cities[st.city], lines = G.lines.filter(l => l.stops.includes(st.id));
      const { rate, cap } = G.rates(st);
      const ic = st.kind === 'rail' ? 'station' : 'metrostation';
      return `<h3>${icon(ic)}${esc(st.name)}</h3><div class="sub">${st.kind === 'rail' ? 'Rail station' : 'Metro station'} in ${esc(c.name)}${st.onLine ? '' : ' · no line yet'}</div>
        <dl class="kv"><dt>Waiting</dt><dd>${Math.floor(st.waiting)} / ${Math.round(cap)}</dd>
        <dt>New passengers</dt><dd>${Math.round(rate * 60)} a minute</dd>
        ${st.kind === 'rail' ? `<dt>Rail network</dt><dd>${Math.max(0, st.reach - 1)} other cities</dd><dt>Metro feeders</dt><dd>${st.feeds.length}</dd>` : `<dt>Catchment</dt><dd>${pct(st.cover)} of ${esc(c.name)}</dd>`}</dl>
        ${st.kind === 'rail' ? '<div class="sec">Catchment</div>' + coverBar(st) : ''}
        ${lines.length ? '<div class="sec">Lines</div>' + lines.map(lineRow).join('') : `<div class="acts"><button class="btn small" data-act="line-from" data-id="${st.id}">Start a line here</button></div>`}`;
    }
    if (s.type === 'junction') {
      const c = findCluster(s.kind, s.key);
      if (!c) { ui.sel = null; return ''; }
      const J = JLEVEL[c.level], nx = JLEVEL[c.level + 1], lines = clusterLines(s.kind, c), w = clusterWait(s.kind, c);
      const near = nearestCity(c.x, c.y), upCost = nx ? nx.cost * c.tiles.length : 0;
      return `<h3>${s.kind === 'metro' ? 'Metro junction' : 'Junction'} near ${esc(near.name)}</h3><div class="sub">${J.name} · ${c.tiles.length} tile${c.tiles.length > 1 ? 's' : ''}</div>
        <dl class="kv"><dt>Lines</dt><dd>${lines.length}</dd>
        <dt>Trains inside</dt><dd>${c.holders.size} of ${J.cap > 9 ? 'any' : J.cap}</dd>
        <dt>Queueing</dt><dd>${c.queue.length}</dd>
        <dt>Recent delay</dt><dd>${w.toFixed(1)} s <span class="heat"><span style="width:${Math.min(100, w * 7)}%"></span></span></dd>
        <dt>Trains passed</dt><dd>${c.passes}</dd></dl>
        <p class="muted">${JLEVEL.map((j, i) => `${i === c.level ? '<b>' : ''}${j.short}: ${j.cap > 9 ? 'no conflicts' : j.cap + ' at once'}, ${Math.round(j.speed * 100)}% speed${i === c.level ? '</b>' : ''}`).join(' · ')}</p>
        ${nx ? `<div class="acts"><button class="btn primary small" data-act="upgrade" data-kind="${s.kind}" data-key="${s.key}" ${G.level < nx.unlock || upCost > G.money ? 'disabled' : ''}>Upgrade to ${nx.short}<small>${money(upCost)}</small></button></div>${G.level < nx.unlock ? `<p class="muted">${nx.short} unlocks at territory ${nx.unlock}.</p>` : ''}` : '<p class="muted">Fully grade separated.</p>'}`;
    }
    if (s.type === 'line') {
      const L = G.lines.find(l => l.id === s.id);
      if (!L) { ui.sel = null; R.dim = null; return ''; }
      const K = KIND[L.kind], waiting = L.trains.filter(t => t.state === 'wait').length;
      return `<h3><span class="sw" style="background:${L.color}"></span>${esc(lineName(L))}</h3><div class="sub">${K.name} line · ${L.stops.map(i => esc(G.station(i).name)).join(' → ')}</div>
        <dl class="kv"><dt>Trains</dt><dd>${L.trains.length}${waiting ? ` (${waiting} held)` : ''}</dd>
        <dt>Seats each</dt><dd>${G.capacity(L)}</dd>
        <dt>Engine</dt><dd>${L.express ? 'Express' : 'Standard'}</dd>
        <dt>Length</dt><dd>${L.cum[L.cum.length - 1].toFixed(1)} tiles</dd>
        <dt>Carried</dt><dd>${L.carried.toLocaleString()}</dd>
        <dt>Earned</dt><dd>${money(L.earned)}</dd></dl>
        <div class="acts">
          <button class="btn primary small" data-act="add-train" data-id="${L.id}" ${K.train > G.money ? 'disabled' : ''}>Add train<small>${money(K.train)}</small></button>
          <button class="btn small" data-act="rm-train" data-id="${L.id}" ${L.trains.length < 2 ? 'disabled' : ''}>Sell train</button>
          <button class="btn small" data-act="carriage" data-id="${L.id}" ${!G.tech.carriages || L.carriages >= MAX_CARRIAGES ? 'disabled' : ''}>Carriage<small>${money(K.carriage * L.trains.length)}</small></button>
          <button class="btn small" data-act="express" data-id="${L.id}" ${!G.tech.express || L.express ? 'disabled' : ''}>Express<small>${money(EXPRESS_PRICE)}</small></button>
          <button class="btn small" data-act="edit-line" data-id="${L.id}" data-tipx="Add more stations: click them on the map, then Save line">Add stops</button>
          <button class="btn small" data-act="reroute" data-id="${L.id}">Re-route</button>
          <button class="btn danger small" data-act="close-line" data-id="${L.id}">Close</button>
        </div>
        ${!G.tech.carriages ? '<p class="muted">Carriages unlock at territory 3, express at 6.</p>' : ''}`;
    }
    if (s.type === 'tile') {
      const t = s.t;
      return `<h3>${TERRAIN[G.world.terrain[t]].name}</h3><div class="sub">Tile ${t % W}, ${(t / W) | 0}${G.inBounds(t) ? '' : ' · not surveyed'}</div>
        <dl class="kv"><dt>Rail per tile</dt><dd>${money(TRACK_BASE * G.rail.tileMult(t, G.tech))}</dd></dl>`;
    }
    return '';
  }

  // ---------- Panels ----------
  function openPanel(name) {
    ui.panel = name;
    const p = $('panel');
    p.className = name === 'settings' || name === 'confirm' ? 'narrow' : '';
    renderPanel(true);
  }
  function closePanel() { ui.panel = null; $('panel').className = 'hidden'; }
  let lastPanel = '';
  function renderPanel(force) {
    if (!ui.panel || !G) return;
    const body = { lines: linesHTML, junctions: junctionsHTML, goals: goalsHTML, guide: guideHTML, settings: settingsHTML, confirm: () => ui.confirm.body }[ui.panel]();
    const title = { lines: 'Lines', junctions: 'Junctions', goals: 'Goals and territory', guide: 'Guide', settings: 'Settings', confirm: ui.confirm && ui.confirm.title }[ui.panel];
    const h = `<div class="ph">${esc(title)}<span class="sp"></span><button class="btn small" data-act="close-panel">X</button></div><div class="pb">${body}</div>`;
    if (force || h !== lastPanel) { $('panel').innerHTML = h; lastPanel = h; }
  }
  function linesHTML() {
    if (!G.lines.length) return '<p class="muted">No lines yet. Build two rail stations, join them with track and use the Line tool.</p>';
    const by = k => G.lines.filter(l => l.kind === k);
    return ['rail', 'metro'].map(k => by(k).length ? `<h4>${KIND[k].name} lines</h4>` + by(k).map(lineRow).join('') : '').join('');
  }
  function junctionsHTML() {
    const all = [];
    for (const kind of ['rail', 'metro']) for (const c of G.net(kind).clusters) all.push([kind, c, clusterWait(kind, c)]);
    if (!all.length) return '<p class="muted">Where three or more tracks meet away from a station, trains have to take turns. Busy junctions queue trains: upgrade them to signals, then flyovers.</p>';
    all.sort((a, b) => b[2] - a[2]);
    return '<p class="muted">Busiest first. Red rings on the map show queues.</p>' + all.map(([kind, c, w]) => {
      const nx = JLEVEL[c.level + 1], key = clusterKey(c);
      return `<div class="rec"><span class="grow click" data-act="sel-junction" data-kind="${kind}" data-key="${key}" style="cursor:pointer"><span class="t">${kind === 'metro' ? 'Metro junction' : 'Junction'} near ${esc(nearestCity(c.x, c.y).name)}</span>
        <span class="s">${JLEVEL[c.level].short} · ${clusterLines(kind, c).length} lines · ${c.queue.length} queueing</span></span>
        <span class="n">${w.toFixed(1)}s <span class="heat"><span style="width:${Math.min(100, w * 7)}%"></span></span></span>
        ${nx ? `<button class="btn small" data-act="upgrade" data-kind="${kind}" data-key="${key}" ${G.level < nx.unlock || nx.cost * c.tiles.length > G.money ? 'disabled' : ''}>${nx.short}<small>${money(nx.cost * c.tiles.length)}</small></button>` : ''}</div>`;
    }).join('');
  }
  function goalsHTML() {
    const gs = G.goals(), lv = [];
    for (let l = 1; l <= Math.max(8, G.level + 2); l++) {
      const u = UNLOCKS[l];
      lv.push(`<div class="lv ${l < G.level ? 'done' : l === G.level ? 'now' : ''}"><b>${l}</b><span>${u ? esc(u.text) : l === 1 ? 'Rail, metro and basic junctions' : 'More land'}</span><span>${l === 1 ? '' : threshold(l - 1).toLocaleString() + ' passengers'}</span></div>`);
    }
    return gs.map(g => `<div class="goal ${g.done ? 'done' : ''}"><span class="bx">${g.done ? '✓' : ''}</span><span>${esc(g.text)}</span></div>`).join('') +
      `<h4>Territory levels</h4>${lv.join('')}`;
  }
  function guideHTML() {
    return `<p><b>Join cities by rail, and build metros inside them.</b> Cities are the coloured patches, far apart across the map. Passengers you deliver survey more land: the dashed border moves out and new cities appear.</p>
      <h4>Surface: railways</h4>
      <p>Place one <b>rail station</b> in each city, lay <b>rail track</b> between them and open a <b>rail line</b>. To add more cities to a line later, select the line and press <b>Add stops</b>, then click the new stations: they join at whichever end the track reaches, the nearer end if both do. The map is mostly pale plains; darker ground costs more per tile (${['Plains', 'Meadow', 'Hills', 'Uplands', 'Mountains', 'Peaks'].map((n, i) => `${n} ${money(TRACK_BASE * TERRAIN[i + 1].mult)}`).join(', ')}), water needs bridges (${money(TRACK_BASE * TERRAIN[0].mult)}) and built-up city tiles cost 3×.</p>
      <h4>Underground: metros</h4>
      <p>Press <kbd>Tab</kbd> for the metro layer. <b>Metro stations</b> serve city tiles within 2, and <b>tunnels</b> cost ${money(METRO_BASE)} a tile whatever the ground. Metro lines earn fares on their own, and a metro stop right next to the rail station is an <b>interchange</b>: everyone on that metro system can then reach the trains, so the rail station gets many more passengers.</p>
      <h4>Junctions</h4>
      <p>Where three or more tracks meet away from a station, trains take turns. Basic points let one train through and need time to clear; <b>signals</b> (territory 2) let two through faster; <b>flyovers</b> (territory 5) remove conflicts.</p>
      <h4>Controls</h4>
      <div class="keys"><span><kbd>1</kbd>–<kbd>5</kbd> pick a tool</span><span><kbd>Tab</kbd> surface / metro</span><span>Drag with Inspect, or right drag, to pan</span><span>Wheel or pinch to zoom</span>
      <span><kbd>WASD</kbd> / arrows pan</span><span><kbd>Space</kbd> pause</span><span><kbd>Enter</kbd> open the pending line</span><span><kbd>Esc</kbd> cancel or close</span>
      <span><kbd>L</kbd> lines · <kbd>J</kbd> junctions</span><span><kbd>O</kbd> goals · <kbd>G</kbd> guide</span></div>`;
  }
  function settingsHTML() {
    return `<p>The game saves itself in this browser every 15 seconds.</p><div class="acts"><button class="btn" data-act="save">Save now</button><button class="btn danger" data-act="new-map">New map</button></div>`;
  }
  function confirm(title, body) { ui.confirm = { title, body }; openPanel('confirm'); }

  // ---------- Actions ----------
  function act(a, el) {
    const id = +el.dataset.id, L = G.lines.find(l => l.id === id);
    const res = { money: 'Not enough money.', locked: 'Not unlocked yet.', max: 'Already at the maximum.' };
    switch (a) {
      case 'open-line': openPending(); break;
      case 'undo-stop': ui.pending?.pop(); if (!ui.pending?.length) ui.editing = null; ui.linePreview = ui.pending?.length > 1 ? G.planLine(ui.layer, ui.pending) : null; renderToolInfo(); break;
      case 'cancel-line': ui.pending = null; ui.linePreview = null; ui.editing = null; renderToolInfo(); break;
      case 'edit-line':
        setLayer(L.kind); setTool('line');
        ui.editing = L.id; ui.pending = L.stops.slice(); ui.pendingColor = L.color; ui.linePreview = L.path;
        toast('Click stations to add to either end of the line, then Save line.');
        renderToolInfo(); break;
      case 'line-from': { const s = G.station(id); setLayer(s.kind); setTool('line'); addStop(id); break; }
      case 'tool': setLayer(el.dataset.layer); setTool(el.dataset.tool); break;
      case 'sel-line': closePanel(); select({ type: 'line', id }); break;
      case 'sel-junction': {
        const kind = el.dataset.kind, key = +el.dataset.key, c = findCluster(kind, key);
        if (c) { closePanel(); setLayer(kind); select({ type: 'junction', kind, key }); R.cam.x = c.x + 0.5; R.cam.y = c.y + 0.5; }
        break;
      }
      case 'upgrade': {
        const kind = el.dataset.kind, c = findCluster(kind, +el.dataset.key);
        if (!c) break;
        const r = G.upgradeCluster(kind, c);
        r === 'ok' ? toast(`Junction upgraded to ${JLEVEL[c.level + 1].short}.`, 'good') : toast(res[r] || r, 'bad');
        break;
      }
      case 'add-train': G.addTrain(L) ? toast('Train added.') : toast(res.money, 'bad'); break;
      case 'rm-train': G.removeTrain(L) && toast(`Train sold for ${money(KIND[L.kind].train / 2)}.`); break;
      case 'carriage': { const r = G.addCarriage(L); r === 'ok' ? toast('Carriage added to every train.') : toast(res[r], 'bad'); break; }
      case 'express': { const r = G.makeExpress(L); r === 'ok' ? toast('Express engines fitted.') : toast(res[r], 'bad'); break; }
      case 'reroute': G.reroute(L) ? toast('Line re-routed. Trains restart from the first stop.') : toast('No route found.', 'bad'); break;
      case 'close-line':
        confirm('Close this line?', `<p>${esc(lineName(L))} and its ${L.trains.length} train${L.trains.length > 1 ? 's' : ''} will be sold for half price. Track and stations stay.</p>
          <div class="acts"><button class="btn danger" data-act="close-yes" data-id="${L.id}">Close line</button><button class="btn" data-act="close-panel">Keep it</button></div>`);
        break;
      case 'close-yes': { const r = G.closeLine(L); closePanel(); select(null); toast(`Line closed. Refunded ${money(r)}.`); break; }
      case 'close-panel': closePanel(); break;
      case 'save': save(); toast('Saved.'); break;
      case 'new-map': confirm('Start a new map?', `<p>Your current railway will be replaced by a fresh world.</p><div class="acts"><button class="btn danger" data-act="new-yes">New map</button><button class="btn" data-act="close-panel">Cancel</button></div>`); break;
      case 'new-yes': closePanel(); newGame(); toast('A new world has been surveyed.'); break;
    }
    renderSel(true); renderPanel(true);
  }
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (el && !el.disabled) { act(el.dataset.act, el); return; }
    const ly = e.target.closest('[data-layer]'); if (ly) setLayer(ly.dataset.layer);
    const tb = e.target.closest('[data-tool]'); if (tb) setTool(tb.dataset.tool);
    const op = e.target.closest('[data-open]'); if (op) ui.panel === op.dataset.open ? closePanel() : openPanel(op.dataset.open);
    const sp = e.target.closest('[data-speed]'); if (sp) setSpeed(+sp.dataset.speed);
    const md = e.target.closest('[data-mode]'); if (md) { ui.mode = md.dataset.mode; renderToolInfo(); }
  });
  function setSpeed(s) { if (s > 0) ui.lastSpeed = s; ui.speed = s; renderInfo(); }

  // ---------- Pointer input ----------
  const pointers = new Map();
  let drag = null, pinch = null;
  const rect = () => canvas.getBoundingClientRect();
  const tileOf = e => { const r = rect(); return R.tileAt(e.clientX - r.left, e.clientY - r.top); };
  const worldOf = e => { const r = rect(); return R.toWorld(e.clientX - r.left, e.clientY - r.top); };

  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: R.cam.z, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cx: R.cam.x, cy: R.cam.y };
      drag = null; ui.preview = null;
      return;
    }
    const t = tileOf(e);
    if (e.button === 1 || e.button === 2 || ui.tool === 'inspect') {
      drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, cx: R.cam.x, cy: R.cam.y, moved: false, click: e.button === 0 && ui.tool === 'inspect' };
      canvas.classList.add('panning');
      return;
    }
    if (e.button !== 0 || t < 0) return;
    if (ui.tool === 'track') {
      if (!G.inBounds(t)) { toast('That land has not been surveyed yet.', 'bad'); return; }
      if (ui.layer === 'metro' && G.world.cityAt[t] < 0) { toast('Metro tunnels are built inside a city.', 'bad'); return; }
      drag = { kind: 'track', start: t, path: [t], last: t, allow: G.allowFor(ui.layer, t) };
      updatePreview(t);
    } else if (ui.tool === 'bulldoze') {
      drag = { kind: 'doze', done: new Set() };
      doze(t);
    } else if (ui.tool === 'station') {
      const r = G.placeStation(ui.layer, t);
      if (r.ok) { toast(`${r.station.name} built.`, 'good'); select({ type: 'station', id: r.station.id }); }
      else toast(r.why, 'bad');
    } else if (ui.tool === 'line') {
      const sid = G.stationAt[ui.layer][t];
      if (sid >= 0) addStop(sid);
      else toast(`Click a ${ui.layer === 'rail' ? 'rail' : 'metro'} station.`, 'bad');
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      R.cam.z = pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d;
      R.cam.x = pinch.cx - ((a.x + b.x) / 2 - pinch.mx) / R.cam.z;
      R.cam.y = pinch.cy - ((a.y + b.y) / 2 - pinch.my) / R.cam.z;
      R.clampCam();
      return;
    }
    const t = tileOf(e);
    if (t !== ui.hover) { ui.hover = t; ui.ghost = ui.tool === 'station' && t >= 0 && G.world.cityAt[t] >= 0; }
    if (!drag) return;
    if (drag.kind === 'pan') {
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      R.cam.x = drag.cx - dx / R.cam.z; R.cam.y = drag.cy - dy / R.cam.z;
      R.clampCam();
    } else if (drag.kind === 'track' && t >= 0 && t !== drag.last) {
      if (ui.mode === 'free') {
        let cur = drag.last;
        const tx = t % W, ty = (t / W) | 0;
        while (cur !== t) {
          const cx = cur % W, cy = (cur / W) | 0;
          cur = (cy + Math.sign(ty - cy)) * W + cx + Math.sign(tx - cx);
          const back = drag.path.lastIndexOf(cur);
          if (back >= 0) drag.path.length = back + 1; else drag.path.push(cur);
        }
      }
      drag.last = t;
      updatePreview(t);
    } else if (drag.kind === 'doze' && t >= 0) doze(t);
  });
  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    canvas.classList.remove('panning');
    if (!drag) return;
    if (drag.kind === 'pan' && drag.click && !drag.moved) {
      const t = tileOf(e);
      if (t >= 0) { const [wx, wy] = worldOf(e); clickInspect(t, wx, wy); }
    } else if (drag.kind === 'track' && ui.preview) {
      const q = ui.preview.quote, r = G.build(ui.layer, q);
      if (r === 'ok') toast(`${ui.layer === 'rail' ? 'Track' : 'Tunnel'} built for ${money(q.cost)}.`);
      else if (r === 'money') toast('Not enough money for that.', 'bad');
      else if (!q.ok) toast(ui.layer === 'rail' ? 'Track can’t go there: outside the territory or crossing a diagonal.' : 'Tunnels stay inside one city and can’t cross a diagonal.', 'bad');
    }
    drag = null; ui.preview = null;
    renderToolInfo(); renderSel();
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => { ui.hover = -1; });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const r = rect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [wx, wy] = R.toWorld(sx, sy);
    R.cam.z *= Math.exp(-e.deltaY * 0.0015); R.clampCam();
    const [nx, ny] = R.toWorld(sx, sy);
    R.cam.x += wx - nx; R.cam.y += wy - ny; R.clampCam();
  }, { passive: false });
  $('minimap').addEventListener('pointerdown', e => {
    const r = e.target.getBoundingClientRect();
    R.cam.x = (e.clientX - r.left) / r.width * W; R.cam.y = (e.clientY - r.top) / r.height * H; R.clampCam();
  });

  function updatePreview(t) {
    const path = ui.mode === 'smart' ? G.net(ui.layer).plan(drag.start, t, drag.allow, G.tech) : drag.path;
    ui.preview = path && path.length > 1 ? { path, quote: G.net(ui.layer).quote(path, drag.allow, G.tech) } : null;
    renderToolInfo();
  }
  function doze(t) {
    if (drag.done.has(t)) return;
    drag.done.add(t);
    const r = G.bulldoze(ui.layer, t);
    if (r.ok) toast(r.station ? `${r.station.name} removed. Refunded ${money(r.refund)}.` : `Removed. Refunded ${money(r.refund)}.`);
    else if (r.why === 'line') toast(`A line uses this (${lineName(r.line)}). Close or re-route it first.`, 'bad');
  }

  // ---------- Keyboard ----------
  const keys = new Set();
  addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('input,textarea')) return;
    const k = e.key.toLowerCase();
    if (k === 'tab') { e.preventDefault(); setLayer(ui.layer === 'rail' ? 'metro' : 'rail'); return; }
    if (k === ' ') { e.preventDefault(); setSpeed(ui.speed ? 0 : ui.lastSpeed); return; }
    if (k === 'escape') {
      if (ui.panel) closePanel();
      else if (drag && drag.kind === 'track') { drag = null; ui.preview = null; }
      else if (ui.pending) { ui.pending = null; ui.linePreview = null; ui.editing = null; renderToolInfo(); }
      else if (ui.tool !== 'inspect') setTool('inspect');
      else select(null);
      return;
    }
    if (['1', '2', '3', '4', '5'].includes(k)) setTool(TOOLS[+k - 1]);
    const panels = { l: 'lines', j: 'junctions', o: 'goals', g: 'guide' };
    if (panels[k]) ui.panel === panels[k] ? closePanel() : openPanel(panels[k]);
    if (k === 'enter' && ui.pending) openPending();
    if (k === 'backspace' && ui.pending) act('undo-stop', e.target);
    if (k === '+' || k === '=') { R.cam.z *= 1.2; R.clampCam(); }
    if (k === '-') { R.cam.z /= 1.2; R.clampCam(); }
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { keys.add(k); if (k.startsWith('arrow')) e.preventDefault(); }
  });
  addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => keys.clear());

  // ---------- Info card ----------
  let lastInfo = '';
  function renderInfo() {
    if (!G) return;
    const pm = G.perMinute(), lo = G.level > 1 ? threshold(G.level - 1) : 0, hi = threshold(G.level);
    const next = G.goals().find(g => !g.done);
    const h = `<div><span class="k">Funds</span><span class="v ${G.money < 0 ? 'red' : ''}">${money(G.money)}</span></div>
      <div><span class="k">Per minute</span><span class="v ${pm.net < 0 ? 'red' : pm.net > 0 ? 'g' : ''}">${pm.net >= 0 ? '+' : ''}${money(pm.net)}</span></div>
      <div><span class="k">Territory</span><span class="pill">${G.level}</span> <span class="d">${G.paxTotal.toLocaleString()} / ${hi.toLocaleString()}</span></div>
      <span class="prog"><span style="width:${Math.min(100, (G.paxTotal - lo) / (hi - lo) * 100)}%"></span></span>
      <div><span class="k">Day</span><span class="v">${G.day}</span></div>
      ${next ? `<div class="next"><span class="k">Next</span><b>${esc(next.text)}</b></div>` : ''}
      <div class="speed">${[[0, 'Pause'], [1, '1×'], [2, '2×'], [4, '4×']].map(([s, l]) => `<button data-speed="${s}" class="${ui.speed === s ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    if (h !== lastInfo) { $('info').innerHTML = h; lastInfo = h; }
  }

  // ---------- Loop ----------
  let last = performance.now(), acc = 0, saveT = 0, uiT = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (G) {
      const pan = 14 / R.cam.z * 60 * dt;
      if (keys.has('w') || keys.has('arrowup')) R.cam.y -= pan;
      if (keys.has('s') || keys.has('arrowdown')) R.cam.y += pan;
      if (keys.has('a') || keys.has('arrowleft')) R.cam.x -= pan;
      if (keys.has('d') || keys.has('arrowright')) R.cam.x += pan;
      R.clampCam();
      acc += dt * ui.speed;
      const step = 1 / 30;
      let n = 0;
      while (acc >= step && n++ < 20) { G.tick(step); acc -= step; }
      if (n >= 20) acc = 0;
      R.draw(ui, dt);
      uiT += dt; saveT += dt;
      if (uiT > 0.4) { uiT = 0; renderInfo(); renderSel(); renderPanel(); R.drawMini(ui); }
      if (saveT > 15) { saveT = 0; save(); }
    }
    requestAnimationFrame(frame);
  }
  addEventListener('resize', () => R.resize());
  addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

  function start(data) {
    R.resize();
    let ok = loadFrom(data);
    if (!ok) { try { ok = loadFrom(JSON.parse(localStorage.getItem(SAVE_KEY))); } catch (e) { ok = false; } }
    if (!ok) newGame();
    window.claude?.hot?.snapshot?.(() => G && G.serialize());
    renderInfo(); R.drawMini(ui);
    requestAnimationFrame(frame);
    window.railgrid = { get game() { return G; }, ui, R, newGame, setLayer, setTool };
  }
  window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
