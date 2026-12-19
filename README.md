# Railgrid

A top-down 2D train network game on a pale grid. Open `index.html` in a browser; there is no build step.

## The loop

1. **Cities are regions that grow.** Each city is a tinted patch of tiles, like an ore deposit, and cities sit 20+ tiles apart. They start as small towns; passengers arriving and fares earned there make them grow, and they spread onto new tiles as they get bigger. There is no size limit: a city keeps spreading until it meets water, peaks, another city or the edge of the world.
2. **Surface layer: railways between cities.** Place one rail station per city, lay rail track across the terrain and open rail lines. The ground is mostly pale plains; darker shades (meadow, hills, uplands, mountains, peaks) cost more per tile, water needs bridges, and built-up city tiles cost 3×.
3. **Underground layer: metros inside cities.** Press Tab. Metro stations serve the city tiles within 2; tunnels cost the same anywhere under the city. Metro lines earn their own fares.
4. **Interchanges.** A metro stop next to the rail station brings everyone on that metro system to the trains, so a city's rail station can reach most of its people instead of just the 1-tile walk-in area.
5. **Junctions.** Where three or more tracks meet away from a station, trains take turns. Busy junctions queue (red rings). Upgrade them to signals, then flyovers.
6. **Territory grows.** Delivered passengers survey more land: the map expands, new cities appear, and bridges, carriages, flyovers, express engines and tunnelling unlock.

## Controls

- `1`–`5` Inspect, Track, Station, Line, Bulldoze. `Tab` switches surface and metro. `Esc` cancels. `Enter` opens a pending line.
- Drag with Inspect, or right-drag, to pan. Wheel or pinch to zoom. `WASD`/arrows pan. Click the minimap to jump.
- To add cities to an existing line, select it and press **Add stops**, click the new stations (they join at whichever end the track reaches, the nearer end if both do), then **Save line**.
- `Space` pauses. `L` lines, `J` junctions, `O` goals, `G` guide. The game saves itself to local storage.

## Code

- `js/world.js`: seeded terrain, rivers, city regions, territory bounds
- `js/network.js`: track graph (used for both rail and metro), junction clusters, routing and pricing
- `js/sim.js`: economy, stations and catchments, lines, trains, junction locking, levels, save/load
- `js/sprites.js`: 16×16 pixel icons drawn from strings
- `js/render.js`: canvas drawing for both layers and the minimap
- `js/ui.js`: input, cards, panels, hotbar, main loop

The look follows the 2D view of GregFactory (`darkpyxlz/mc`).
