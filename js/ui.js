// Input, panels, HUD and the main loop.
'use strict';
{
  const SAVE_KEY = 'railgrid.save.v1';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = v => (v < 0 ? '−$' : '$') + Math.abs(Math.round(v)).toLocaleString();

  const canvas = $('map');
  const R = new Renderer(canvas);
  let G = null;
  const ui = {
    tool: 'inspect', mode: 'smart', hover: -1, sel: null, tab: 'details',
    preview: null, pending: null, pendingColor: '#1f64e0', linePreview: null,
    speed: 1, lastSpeed: 1,
  };

  // ---------- Toasts / banner / modal ----------
  function toast(text, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind; el.textContent = text;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 2600);
    while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  }
  let bannerTimer = 0;
  function banner(html) {
    const b = $('banner');
    b.innerHTML = html; b.hidden = false;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { b.hidden = true; }, 5200);
  }
  function modal(html) {
    const m = $('modal');
    m.querySelector('.box').innerHTML = html;
    m.hidden = false;
    m.querySelector('button')?.focus();
  }
  function closeModal() { $('modal').hidden = true; }

  // ---------- Game lifecycle ----------
  function attach(game) {
    G = game;
    R.setGame(G);
    G.on('level', e => {
      banner(`<h2>Territory ${e.level}</h2><p>The survey is done and the map has grown. +${money(e.grant)}</p>` +
        (e.unlock ? `<p class="unlock">Unlocked: ${esc(e.unlock.text)}</p>` : ''));
    });
    G.on('goal', g => toast('Goal complete: ' + g.text, 'good'));
    const b = G.bounds;
    R.cam.x = b.x + b.w / 2; R.cam.y = b.y + b.h / 2;
    fitCam();
    ui.sel = null; ui.pending = null; ui.preview = null; ui.linePreview = null;
    setTool('inspect');
    renderPanel(true);
  }
  function fitCam() {
    const b = G.bounds;
    R.resize();
    R.cam.z = Math.max(10, Math.min(30, Math.min(R.vw / (b.w + 2), R.vh / (b.h + 6))));
  }
  function newGame(seed) {
    attach(new Game(seed ?? ((Math.random() * 2 ** 31) | 0)));
    save();
  }
  function save() {
    if (!G) return;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(G.serialize())); } catch (e) { /* storage may be unavailable */ }
  }
  function loadFrom(data) {
    try { if (data && data.v === 1) { attach(Game.load(data)); return true; } } catch (e) { console.warn('load failed', e); }
    return false;
  }

  // ---------- Tools ----------
  function setTool(t) {
    ui.tool = t;
    ui.preview = null;
    if (t !== 'line') { ui.pending = null; ui.linePreview = null; }
    document.querySelectorAll('#tools button').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
    canvas.className = t === 'inspect' ? 'pan' : t === 'bulldoze' ? 'doze' : 'cross';
    renderToolOpts();
  }
  function renderToolOpts() {
    const o = $('toolopts');
    if (ui.tool === 'track') {
      o.innerHTML = `<div class="seg"><button data-mode="smart" class="${ui.mode === 'smart' ? 'on' : ''}">Smart route</button>` +
        `<button data-mode="free" class="${ui.mode === 'free' ? 'on' : ''}">Freehand</button></div>` +
        `<span class="hint">${ui.mode === 'smart' ? 'Drag from a town or track to where you want to go. It finds the cheapest ground.' : 'Drag to paint track tile by tile.'}</span>`;
    } else if (ui.tool === 'line') {
      const p = ui.pending || [];
      const cost = Game && G ? PRICE.train : 0;
      o.innerHTML = p.length
        ? p.map((id, i) => `<span class="chip"><i style="background:${ui.pendingColor}">${i + 1}</i>${esc(G.world.cities[id].name)}</span>`).join('') +
          `<button class="btn solid" data-act="open-line" ${p.length < 2 ? 'disabled' : ''}>Open line <small>${money(cost)}</small></button>` +
          `<button class="btn" data-act="undo-stop">Undo stop</button><button class="btn" data-act="cancel-line">Cancel</button>`
        : `<span class="hint">Click towns in order to make a line. They need to be joined by track.</span>`;
    } else if (ui.tool === 'bulldoze') {
      o.innerHTML = `<span class="hint">Click or drag over track to remove it. Refunds 40%. Track used by a line is protected.</span>`;
    } else o.innerHTML = '';
  }
  function nextLineColor() {
    const used = new Set(G.lines.map(l => l.color));
    return LINE_COLORS.find(c => !used.has(c)) || LINE_COLORS[G.nextLine % LINE_COLORS.length];
  }
  function addStop(cid) {
    if (!ui.pending) { ui.pending = []; ui.pendingColor = nextLineColor(); }
    const p = ui.pending;
    if (p[p.length - 1] === cid) return;
    if (p.length) {
      const test = G.planLine([p[p.length - 1], cid]);
      if (!test) { toast(`No track joins ${G.world.cities[p[p.length - 1]].name} and ${G.world.cities[cid].name} yet.`, 'bad'); return; }
    }
    p.push(cid);
    ui.linePreview = p.length > 1 ? G.planLine(p) : null;
    renderToolOpts();
  }
  function openPending() {
    const r = G.openLine(ui.pending || []);
    if (!r.ok) { toast(r.why, 'bad'); return; }
    toast(`Line opened: ${lineName(r.line)}`, 'good');
    ui.pending = null; ui.linePreview = null;
    select({ type: 'line', id: r.line.id });
    setTool('inspect');
  }

  // ---------- Selection ----------
  function select(s) {
    ui.sel = s;
    R.dim = s && s.type === 'line' ? s.id : null;
    if (s) setTab('details');
    renderPanel(true);
  }
  function lineName(L) {
    const c = G.world.cities;
    return c[L.stops[0]].name + ' – ' + c[L.stops[L.stops.length - 1]].name;
  }
  function nearestTown(x, y) {
    let best = null, bd = Infinity;
    for (const c of G.world.cities) { const d = (c.x - x) ** 2 + (c.y - y) ** 2; if (d < bd) { bd = d; best = c; } }
    return best;
  }
  function clusterLines(c) {
    const ids = new Set();
    for (const t of c.tiles) for (let d = 0; d < 8; d++) {
      if (!G.net.has(t, d)) continue;
      const u = G.edgeUse.get(Network.key(t, d, G.net.nb(t, d)));
      if (u) u.forEach(i => ids.add(i));
    }
    return G.lines.filter(l => ids.has(l.id));
  }
  function clusterWait(c) { let w = 0; for (const t of c.tiles) w += G.net.wait[t]; return w; }
  function clusterKey(c) { return Math.min(...c.tiles); } // stable id across rebuilds
  function findCluster(key) { const i = G.net.cluster[key]; return i >= 0 ? G.net.clusters[i] : null; }

  function clickInspect(t, wx, wy) {
    // Trains first, then towns, then junctions, then plain track.
    let best = null, bd = 0.5;
    for (const tr of G.trains) {
      const P = tr.line.path, i = Math.min(P.length - 2, Math.floor(tr.pos)), f = tr.pos - i;
      const ax = P[i] % W + 0.5, ay = ((P[i] / W) | 0) + 0.5, bx = P[i + 1] % W + 0.5, by = ((P[i + 1] / W) | 0) + 0.5;
      const d = Math.hypot(ax + (bx - ax) * f - wx, ay + (by - ay) * f - wy);
      if (d < bd) { bd = d; best = tr; }
    }
    if (best) return select({ type: 'line', id: best.line.id });
    const cid = G.world.cityAt[t];
    if (cid >= 0 && G.net.inBounds(t, G.bounds)) return select({ type: 'city', id: cid });
    if (G.net.cluster[t] >= 0) return select({ type: 'junction', key: clusterKey(G.net.clusters[G.net.cluster[t]]) });
    if (G.net.mask[t]) {
      const ids = new Set();
      for (let d = 0; d < 8; d++) if (G.net.has(t, d)) (G.edgeUse.get(Network.key(t, d, G.net.nb(t, d))) || []).forEach(i => ids.add(i));
      if (ids.size === 1) return select({ type: 'line', id: [...ids][0] });
    }
    select({ type: 'tile', t });
  }

  // ---------- Panel ----------
  function setTab(t) {
    ui.tab = t;
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    renderPanel(true);
  }
  let lastHTML = '';
  function renderPanel(force) {
    if (!G) return;
    let h = '';
    if (ui.tab === 'details') h = detailsHTML();
    else if (ui.tab === 'lines') h = linesHTML();
    else if (ui.tab === 'junctions') h = junctionsHTML();
    else h = goalsHTML();
    if (force || h !== lastHTML) { $('panel').innerHTML = h; lastHTML = h; }
  }
  function terrainRow(t) {
    const ty = G.world.terrain[t];
    return `<dt>Ground</dt><dd>${TERRAIN[ty].name}</dd><dt>Track cost</dt><dd>${money(TRACK_BASE * G.net.tileMult(t, G.tech))} per tile</dd>`;
  }
  function detailsHTML() {
    const s = ui.sel;
    if (s && s.type === 'city') {
      const c = G.world.cities[s.id];
      const lines = G.lines.filter(l => l.stops.includes(c.id));
      const rate = c.served ? c.pop / 900 * (1 + 0.15 * Math.max(0, c.reach - 2)) * 60 : 0;
      return `<h3>${esc(c.name)}</h3><p class="muted">${c.pop > 8000 ? 'City' : c.pop > 2500 ? 'Town' : 'Village'}${c.served ? ', on the network' : ', not served yet'}</p>
        <dl class="kv"><dt>Population</dt><dd>${Math.round(c.pop).toLocaleString()}</dd>
        <dt>Waiting</dt><dd>${Math.floor(c.waiting)} / ${Math.round(40 + c.pop / 7)}</dd>
        <dt>New passengers</dt><dd>${Math.round(rate)} a minute</dd>
        <dt>Towns reachable</dt><dd>${Math.max(0, c.reach - 1)}</dd>
        <dt>Arrivals so far</dt><dd>${c.got.toLocaleString()}</dd></dl>
        <p class="muted">Towns grow as passengers arrive. Every extra town reachable by line makes more people want to travel.</p>
        ${lines.length ? `<h4>Lines stopping here</h4>` + lines.map(lineRow).join('') : ''}
        <div class="acts"><button class="btn solid" data-act="line-from" data-id="${c.id}">Start a line here</button></div>`;
    }
    if (s && s.type === 'junction') {
      const c = findCluster(s.key);
      if (!c) { ui.sel = null; return detailsHTML(); }
      const J = JLEVEL[c.level], nx = JLEVEL[c.level + 1];
      const lines = clusterLines(c), w = clusterWait(c);
      const near = nearestTown(c.x, c.y);
      const upCost = nx ? nx.cost * c.tiles.length : 0;
      return `<h3>Junction near ${esc(near.name)}</h3><p class="muted">${J.name}, ${c.tiles.length} tile${c.tiles.length > 1 ? 's' : ''}</p>
        <dl class="kv"><dt>Lines through it</dt><dd>${lines.length}</dd>
        <dt>Trains inside now</dt><dd>${c.holders.size} of ${J.cap > 9 ? 'any' : J.cap}</dd>
        <dt>Trains queueing</dt><dd>${c.queue.length}</dd>
        <dt>Recent delay</dt><dd>${w.toFixed(1)} s <span class="heat"><span style="width:${Math.min(100, w * 7)}%"></span></span></dd>
        <dt>Trains passed</dt><dd>${c.passes}</dd></dl>
        <h4>Grades</h4><div class="jl">${JLEVEL.map((j, i) => `<div class="${i === c.level ? 'cur' : ''}">${j.name}: ${j.cap > 9 ? 'no conflicts' : j.cap + ' train' + (j.cap > 1 ? 's' : '') + ' at once'}, ${Math.round(j.speed * 100)}% speed${j.clear ? `, ${j.clear}s to clear` : ''}${G.level < j.unlock ? ` · unlocks at territory ${j.unlock}` : ''}</div>`).join('')}</div>
        ${nx ? `<div class="acts"><button class="btn solid" data-act="upgrade" data-key="${s.key}" ${G.level < nx.unlock || upCost > G.money ? 'disabled' : ''}>Upgrade to ${nx.short} <small>${money(upCost)}</small></button></div>
        ${G.level < nx.unlock ? `<p class="muted">Reach territory ${nx.unlock} to build ${nx.name.toLowerCase()}s.</p>` : ''}` : '<p class="muted">Fully grade separated.</p>'}
        ${lines.length ? '<h4>Lines</h4>' + lines.map(lineRow).join('') : ''}`;
    }
    if (s && s.type === 'line') {
      const L = G.lines.find(l => l.id === s.id);
      if (!L) { ui.sel = null; R.dim = null; return detailsHTML(); }
      const c = G.world.cities;
      const waiting = L.trains.filter(t => t.state === 'wait').length;
      const tech = G.tech;
      return `<h3 style="display:flex;gap:10px;align-items:center"><span style="width:16px;height:28px;border-radius:4px;background:${L.color};flex:none"></span>${esc(lineName(L))}</h3>
        <p class="muted">${L.stops.map(i => esc(c[i].name)).join(' · ')}</p>
        <dl class="kv"><dt>Trains</dt><dd>${L.trains.length}${waiting ? ` (${waiting} held at junctions)` : ''}</dd>
        <dt>Seats per train</dt><dd>${G.capacity(L)} (${L.carriages} carriage${L.carriages > 1 ? 's' : ''})</dd>
        <dt>Engine</dt><dd>${L.express ? 'Express' : 'Standard'}</dd>
        <dt>Route length</dt><dd>${L.cum[L.cum.length - 1].toFixed(1)} tiles</dd>
        <dt>Passengers carried</dt><dd>${L.carried.toLocaleString()}</dd>
        <dt>Fares earned</dt><dd>${money(L.earned)}</dd></dl>
        <div class="acts">
          <button class="btn solid" data-act="add-train" data-id="${L.id}" ${PRICE.train > G.money ? 'disabled' : ''}>Add train <small>${money(PRICE.train)}</small></button>
          <button class="btn" data-act="rm-train" data-id="${L.id}" ${L.trains.length < 2 ? 'disabled' : ''}>Sell train</button>
          <button class="btn" data-act="carriage" data-id="${L.id}" ${!tech.carriages || L.carriages >= MAX_CARRIAGES ? 'disabled' : ''}>Add carriage <small>${money(PRICE.carriage * L.trains.length)}</small></button>
          <button class="btn" data-act="express" data-id="${L.id}" ${!tech.express || L.express ? 'disabled' : ''}>Express engines <small>${money(PRICE.express)}</small></button>
          <button class="btn" data-act="reroute" data-id="${L.id}">Re-route on shortest track</button>
          <button class="btn danger" data-act="close-line" data-id="${L.id}">Close line</button>
        </div>
        ${!tech.carriages ? '<p class="muted">Carriages unlock at territory 3, express engines at 6.</p>' : !tech.express ? '<p class="muted">Express engines unlock at territory 6.</p>' : ''}`;
    }
    if (s && s.type === 'tile') {
      const t = s.t;
      return `<h3>${TERRAIN[G.world.terrain[t]].name}</h3><p class="muted">Tile ${t % W}, ${(t / W) | 0}</p><dl class="kv">${terrainRow(t)}</dl>` + legendHTML();
    }
    return `<h3>Build a railway</h3>
      <p class="muted">Lay track between towns, run trains on lines, and keep the junctions flowing. Passengers delivered grow your territory.</p>
      <h4>How to play</h4>
      <div class="goal"><span class="box">1</span><span>Pick <b>Track</b> and drag from one town to another.</span></div>
      <div class="goal"><span class="box">2</span><span>Pick <b>Line</b>, click the towns in order, then <b>Open line</b>.</span></div>
      <div class="goal"><span class="box">3</span><span>Branch track off a line to make a junction. Busy junctions hold trains: upgrade them.</span></div>
      <div class="goal"><span class="box">4</span><span>Every passenger target surveys more land. New towns appear beyond the dashed border.</span></div>
      <h4>Ground and track cost</h4>${legendHTML()}
      <h4>Controls</h4><p class="muted">Drag with Inspect, or right drag with any tool, to pan. Scroll or pinch to zoom. Space pauses. Keys 1 to 4 pick tools. Esc cancels.</p>`;
  }
  function legendHTML() {
    const tech = G.tech;
    return `<div class="legend">${[1, 2, 3, 4, 5, 6, 0].map(i => {
      const [r, g, b] = TERRAIN[i].rgb;
      let m = TERRAIN[i].mult;
      if (i === 0 && tech.bridges) m *= 0.5;
      if (i >= 5 && tech.tunnels) m *= 0.55;
      return `<span><i style="background:rgb(${r},${g},${b})"></i>${TERRAIN[i].name} ${money(TRACK_BASE * m)}</span>`;
    }).join('')}</div>`;
  }
  function lineRow(L) {
    return `<button class="row" data-act="sel-line" data-id="${L.id}"><span class="sw" style="background:${L.color}"></span>
      <span class="grow"><span class="t">${esc(lineName(L))}</span><span class="s">${L.stops.length} stops · ${L.trains.length} train${L.trains.length > 1 ? 's' : ''} · ${G.capacity(L)} seats</span></span>
      <span class="n">${money(L.earned)}</span></button>`;
  }
  function linesHTML() {
    if (!G.lines.length) return `<h3>Lines</h3><p class="muted">No lines yet. Join two towns with track, then use the Line tool.</p>`;
    return `<h3>Lines</h3><p class="muted">${G.lines.length} line${G.lines.length > 1 ? 's' : ''}, ${G.trains.length} train${G.trains.length > 1 ? 's' : ''}. Fares earned so far:</p>` + G.lines.map(lineRow).join('');
  }
  function junctionsHTML() {
    const cl = G.net.clusters.slice().sort((a, b) => clusterWait(b) - clusterWait(a));
    if (!cl.length) return `<h3>Junctions</h3><p class="muted">Any tile where three or more tracks meet outside a town is a junction. Trains must take turns through it, so busy ones cause queues.</p>`;
    return `<h3>Junctions</h3><p class="muted">Busiest first. Red rings on the map show where trains are queueing.</p>` + cl.map(c => {
      const w = clusterWait(c), near = nearestTown(c.x, c.y), nx = JLEVEL[c.level + 1];
      const key = clusterKey(c);
      return `<div class="row"><span class="grow" data-act="sel-junction" data-key="${key}" style="cursor:pointer"><span class="t">Near ${esc(near.name)}</span>
        <span class="s">${JLEVEL[c.level].short} · ${clusterLines(c).length} lines · ${c.queue.length} queueing</span></span>
        <span class="n">${w.toFixed(1)}s <span class="heat"><span style="width:${Math.min(100, w * 7)}%"></span></span></span>
        ${nx ? `<button class="btn" data-act="upgrade" data-key="${key}" ${G.level < nx.unlock || nx.cost * c.tiles.length > G.money ? 'disabled' : ''} title="Upgrade to ${nx.short}">${nx.short}</button>` : ''}</div>`;
    }).join('');
  }
  function goalsHTML() {
    const gs = G.goals();
    const lv = [];
    for (let l = 1; l <= Math.max(8, G.level + 2); l++) {
      const u = UNLOCKS[l];
      lv.push(`<div class="lv ${l < G.level ? 'done' : l === G.level ? 'now' : ''}"><b>${l}</b><span>${u ? esc(u.text) : l === 1 ? 'Track, lines, basic junctions' : 'More land'}</span><span>${l === 1 ? '' : threshold(l - 1).toLocaleString()}</span></div>`);
    }
    return `<h3>Goals</h3>${gs.map(g => `<div class="goal ${g.done ? 'done' : ''}"><span class="box">${g.done ? '✓' : ''}</span><span>${esc(g.text)}</span></div>`).join('')}
      <h4>Territory: passengers needed and what each level brings</h4><div class="levels">${lv.join('')}</div>`;
  }

  // ---------- Panel and dock actions ----------
  function act(a, el) {
    const id = +el.dataset.id;
    const L = G.lines.find(l => l.id === id);
    const res = { money: 'Not enough money.', locked: 'Not unlocked yet.', max: 'Already at the maximum.' };
    switch (a) {
      case 'open-line': openPending(); break;
      case 'undo-stop': ui.pending?.pop(); ui.linePreview = ui.pending?.length > 1 ? G.planLine(ui.pending) : null; renderToolOpts(); break;
      case 'cancel-line': ui.pending = null; ui.linePreview = null; renderToolOpts(); break;
      case 'line-from': setTool('line'); ui.pending = null; addStop(id); break;
      case 'sel-line': select({ type: 'line', id }); break;
      case 'sel-junction': {
        const c = findCluster(+el.dataset.key);
        if (c) { select({ type: 'junction', key: +el.dataset.key }); R.cam.x = c.x + 0.5; R.cam.y = c.y + 0.5; }
        break;
      }
      case 'upgrade': {
        const c = findCluster(+el.dataset.key);
        if (!c) break;
        const r = G.upgradeCluster(c);
        r === 'ok' ? toast(`Junction upgraded to ${JLEVEL[c.level + 1].short}.`, 'good') : toast(res[r] || r, 'bad');
        break;
      }
      case 'add-train': G.addTrain(L) ? toast('Train added.') : toast(res.money, 'bad'); break;
      case 'rm-train': G.removeTrain(L) && toast(`Train sold for ${money(PRICE.train / 2)}.`); break;
      case 'carriage': { const r = G.addCarriage(L); r === 'ok' ? toast('Carriage added to every train.') : toast(res[r], 'bad'); break; }
      case 'express': { const r = G.makeExpress(L); r === 'ok' ? toast('Express engines fitted.') : toast(res[r], 'bad'); break; }
      case 'reroute': G.reroute(L) ? toast('Line re-routed. Trains restart from the first stop.') : toast('No track route found.', 'bad'); break;
      case 'close-line':
        modal(`<h2>Close this line?</h2><p>${esc(lineName(L))} and its ${L.trains.length} train${L.trains.length > 1 ? 's' : ''} will be sold for half price. The track stays.</p>
          <div class="acts"><button class="btn danger" data-act="close-yes" data-id="${L.id}">Close line</button><button class="btn" data-act="modal-close">Keep it</button></div>`);
        break;
      case 'close-yes': { const r = G.closeLine(L); closeModal(); select(null); toast(`Line closed. Refunded ${money(r)}.`); break; }
      case 'modal-close': closeModal(); break;
      case 'new-map': modal(`<h2>Start a new map?</h2><p>Your current railway will be replaced by a fresh world.</p>
          <div class="acts"><button class="btn danger" data-act="new-yes">New map</button><button class="btn" data-act="modal-close">Cancel</button></div>`); break;
      case 'new-yes': closeModal(); newGame(); toast('A new world has been surveyed.'); break;
      case 'help': closeModal(); setTab('details'); select(null); break;
    }
    renderPanel(true);
  }
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (el && !el.disabled) act(el.dataset.act, el);
    const tb = e.target.closest('[data-tool]'); if (tb) setTool(tb.dataset.tool);
    const tab = e.target.closest('[data-tab]'); if (tab) setTab(tab.dataset.tab);
    const sp = e.target.closest('[data-speed]'); if (sp) setSpeed(+sp.dataset.speed);
    const md = e.target.closest('[data-mode]'); if (md) { ui.mode = md.dataset.mode; renderToolOpts(); }
  });
  $('modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
  $('b-menu').addEventListener('click', () => modal(`<h2>Railgrid</h2>
    <p>Build track across the grid, run lines between towns and keep junctions moving. Darker ground costs more to build on, and water needs bridges.</p>
    <ul><li>Your railway saves itself in this browser.</li><li>Each territory level grows the map and unlocks new kit.</li></ul>
    <div class="acts"><button class="btn solid" data-act="modal-close">Back to the game</button><button class="btn" data-act="help">How to play</button><button class="btn danger" data-act="new-map">New map</button></div>`));
  $('b-panel').addEventListener('click', () => $('side').classList.toggle('open'));

  function setSpeed(s) {
    if (s > 0) ui.lastSpeed = s;
    ui.speed = s;
    document.querySelectorAll('[data-speed]').forEach(b => b.classList.toggle('on', +b.dataset.speed === s));
  }

  // ---------- Pointer input ----------
  const pointers = new Map();
  let drag = null; // {kind:'pan'|'track'|'doze', ...}
  let pinch = null;

  function tileOf(e) { const r = canvas.getBoundingClientRect(); return R.tileAt(e.clientX - r.left, e.clientY - r.top); }
  function worldOf(e) { const r = canvas.getBoundingClientRect(); return R.toWorld(e.clientX - r.left, e.clientY - r.top); }

  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { // start pinch, abandon any tool drag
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
      if (!G.net.inBounds(t, G.bounds)) { toast('That land has not been surveyed yet.', 'bad'); return; }
      drag = { kind: 'track', start: t, path: [t], last: t };
      updatePreview(t);
    } else if (ui.tool === 'bulldoze') {
      drag = { kind: 'doze', done: new Set() };
      doze(t);
    } else if (ui.tool === 'line') {
      const cid = G.world.cityAt[t];
      if (cid >= 0 && G.net.inBounds(t, G.bounds)) addStop(cid);
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      R.cam.z = pinch.z * d / pinch.d;
      R.cam.x = pinch.cx - ((a.x + b.x) / 2 - pinch.mx) / R.cam.z;
      R.cam.y = pinch.cy - ((a.y + b.y) / 2 - pinch.my) / R.cam.z;
      R.clampCam();
      return;
    }
    const t = tileOf(e);
    if (t !== ui.hover) { ui.hover = t; updateHoverInfo(); }
    if (!drag) return;
    if (drag.kind === 'pan') {
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      R.cam.x = drag.cx - dx / R.cam.z; R.cam.y = drag.cy - dy / R.cam.z;
      R.clampCam();
    } else if (drag.kind === 'track' && t >= 0 && t !== drag.last) {
      if (ui.mode === 'free') { // extend the painted path one 8-neighbour step at a time
        let cur = drag.last;
        const tx = t % W, ty = (t / W) | 0;
        while (cur !== t) {
          const cx = cur % W, cy = (cur / W) | 0;
          const nx = cx + Math.sign(tx - cx), ny = cy + Math.sign(ty - cy);
          cur = ny * W + nx;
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
      const r = G.build(ui.preview.quote);
      if (r === 'ok') toast(`Track laid for ${money(ui.preview.quote.cost)}.`);
      else if (r === 'money') toast('Not enough money for that track.', 'bad');
      else if (!ui.preview.quote.ok) toast('Track can’t go there: outside the territory or crossing a diagonal.', 'bad');
    }
    drag = null; ui.preview = null;
    renderPanel();
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => { ui.hover = -1; updateHoverInfo(); });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [wx, wy] = R.toWorld(sx, sy);
    R.cam.z *= Math.exp(-e.deltaY * 0.0015);
    R.clampCam();
    const [nx, ny] = R.toWorld(sx, sy);
    R.cam.x += wx - nx; R.cam.y += wy - ny;
    R.clampCam();
  }, { passive: false });

  function updatePreview(t) {
    let path;
    if (ui.mode === 'smart') path = G.net.plan(drag.start, t, G.bounds, G.tech);
    else path = drag.path;
    if (!path || path.length < 2) { ui.preview = null; return; }
    ui.preview = { path, quote: G.net.quote(path, G.bounds, G.tech) };
    updateHoverInfo();
  }
  function doze(t) {
    if (drag.done.has(t)) return;
    drag.done.add(t);
    const r = G.bulldoze(t);
    if (r.ok) toast(`Track removed. Refunded ${money(r.refund)}.`);
    else if (r.why === 'line') toast(`A line runs here (${lineName(r.line)}). Close or re-route it first.`, 'bad');
  }
  function updateHoverInfo() {
    const el = $('hoverinfo');
    if (!G || ui.hover < 0) { el.innerHTML = ''; return; }
    const t = ui.hover, ty = G.world.terrain[t], [r, g, b] = TERRAIN[ty].rgb;
    let h = `<span class="sw" style="background:rgb(${r},${g},${b})"></span>${TERRAIN[ty].name} · ${money(TRACK_BASE * G.net.tileMult(t, G.tech))}/tile`;
    const cid = G.world.cityAt[t];
    if (cid >= 0 && G.net.inBounds(t, G.bounds)) h += ` · ${esc(G.world.cities[cid].name)}`;
    if (!G.net.inBounds(t, G.bounds)) h += ' · not surveyed';
    if (ui.preview) {
      const q = ui.preview.quote;
      h += ` · <b style="color:${!q.ok || q.cost > G.money ? 'var(--red)' : 'var(--blue)'}">Build ${money(q.cost)}</b>`;
    }
    el.innerHTML = h;
  }

  // ---------- Keyboard ----------
  const keys = new Set();
  addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('input,textarea')) return;
    if (!$('modal').hidden) { if (e.key === 'Escape') closeModal(); return; }
    const k = e.key.toLowerCase();
    if (k === ' ') { e.preventDefault(); setSpeed(ui.speed ? 0 : ui.lastSpeed); return; }
    if (['1', '2', '3', '4'].includes(k)) setTool(['inspect', 'track', 'line', 'bulldoze'][+k - 1]);
    if (k === 'escape') {
      if (drag && drag.kind === 'track') { drag = null; ui.preview = null; }
      else if (ui.pending) { ui.pending = null; ui.linePreview = null; renderToolOpts(); }
      else if (ui.tool !== 'inspect') setTool('inspect');
      else select(null);
    }
    if (k === 'enter' && ui.pending) openPending();
    if (k === 'backspace' && ui.pending) act('undo-stop', e.target);
    if (k === '+' || k === '=') { R.cam.z *= 1.2; R.clampCam(); }
    if (k === '-') { R.cam.z /= 1.2; R.clampCam(); }
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { keys.add(k); if (k.startsWith('arrow')) e.preventDefault(); }
  });
  addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => keys.clear());

  // ---------- HUD ----------
  function hud() {
    const m = $('s-money');
    m.textContent = money(G.money); m.classList.toggle('neg', G.money < 0);
    const pm = G.perMinute();
    const r = $('s-rate');
    r.textContent = (pm.net >= 0 ? '+' : '') + money(pm.net);
    r.classList.toggle('neg', pm.net < 0); r.classList.toggle('pos', pm.net > 0);
    const lo = G.level > 1 ? threshold(G.level - 1) : 0, hi = threshold(G.level);
    $('s-lvl-k').textContent = `Territory ${G.level}`;
    $('s-lvl-bar').style.width = Math.min(100, (G.paxTotal - lo) / (hi - lo) * 100) + '%';
    $('s-lvl').textContent = `${G.paxTotal.toLocaleString()} / ${hi.toLocaleString()} passengers`;
    $('s-day').textContent = G.day;
  }

  // ---------- Loop ----------
  let last = performance.now(), acc = 0, saveT = 0, panelT = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (G) {
      // Keyboard panning.
      const pan = 14 / R.cam.z * 60 * dt;
      if (keys.has('w') || keys.has('arrowup')) R.cam.y -= pan;
      if (keys.has('s') || keys.has('arrowdown')) R.cam.y += pan;
      if (keys.has('a') || keys.has('arrowleft')) R.cam.x -= pan;
      if (keys.has('d') || keys.has('arrowright')) R.cam.x += pan;
      R.clampCam();
      // Fixed-step simulation.
      acc += dt * ui.speed;
      const step = 1 / 30;
      let n = 0;
      while (acc >= step && n++ < 20) { G.tick(step); acc -= step; }
      if (n >= 20) acc = 0;
      R.draw(ui, dt);
      panelT += dt; saveT += dt;
      if (panelT > 0.4) { panelT = 0; hud(); renderPanel(); }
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
    setSpeed(1);
    setTab('details');
    hud();
    requestAnimationFrame(frame);
    // Expose for debugging and automated checks.
    window.railgrid = { get game() { return G; }, ui, R, newGame };
  }
  window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
