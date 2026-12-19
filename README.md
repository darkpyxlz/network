# Railgrid

A minimalist train network game on a white grid. Open `index.html` in a browser; there is no build step.

## The loop

1. **Build track** between towns with the Track tool. Smart route finds the cheapest ground; Freehand paints tile by tile.
2. **Terrain matters.** The map is mostly white plains; darker shades (meadow, hills, uplands, mountains, peaks) cost more per tile, and water needs bridges.
3. **Open lines.** Click towns in order with the Line tool. Trains carry passengers and earn fares by distance.
4. **Spend money** on more track, more trains, extra carriages and express engines.
5. **Manage junctions.** Any tile where three or more tracks meet outside a town is a junction. Trains take turns through it, so busy junctions queue (red rings). Upgrade them to signalled junctions, then flyovers.
6. **Grow the territory.** Delivering passengers surveys more land: the map expands, new towns appear, and bridges, tunnels and other upgrades unlock.

## Controls

- `1`–`4` pick Inspect, Track, Line, Bulldoze. `Esc` cancels. `Enter` opens a pending line.
- Drag with Inspect, or right-drag with any tool, to pan. Scroll or pinch to zoom. `WASD` or the arrow keys also pan.
- `Space` pauses. The game saves itself to the browser's local storage.

## Code

- `js/world.js`: seeded terrain, rivers, towns, territory bounds
- `js/network.js`: track graph, junction clusters, routing and track pricing
- `js/sim.js`: economy, lines, trains, junction locking, levels, save/load
- `js/render.js`: canvas drawing
- `js/ui.js`: input, panels, HUD, main loop
