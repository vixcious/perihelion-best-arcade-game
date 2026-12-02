# PERIHELION

A gravity-slingshot arcade shooter. Your ship orbits a star under real gravity: thrust bends
your orbit, your shots curve, and a kill scored while grazing the star — inside the gold
perihelion ring — pays triple. The star itself is always fatal; a shield stops bullets and
hulls, never the sun.

- **Aim** with the mouse · **W** thrusts · **S** brakes · **hold fire** (mouse or Space) to shoot
- **P** pauses · **R** restarts · **M** mutes
- Waves escalate: drifters, hunters, comets, orbiters, and a dreadnought every fifth wave
- Pickups: shield, twin guns, nova. Extra ship every 15,000 points.

Entry for the make.fun bounty `best-arcade-game-20261201-2000`. The game is the static site
under `game/` (no build step, no network); `main.ts` hands it in by writing the dossier.
Play locally with `node serve.ts`, then open http://localhost:8080.
