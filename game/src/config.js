// PERIHELION tuning: field geometry, gravity, ship handling, scoring and the wave ladder.
// One screen, one star: everything orbits the point at the centre of the field.

/** Logical field size in pixels; the canvas backing store matches it exactly. */
export const FIELD = { width: 1280, height: 720 };
/** The star sits dead centre; every orbit is measured from here. */
export const STAR = { x: FIELD.width / 2, y: FIELD.height / 2 };
/** Fixed simulation step (seconds). The world never integrates with a variable dt. */
export const STEP = 1 / 60;

/** Gravitational parameter: circular-orbit speed at radius r is sqrt(MU / r). */
export const MU = 3920000;
/** Softening length squared, so gravity stays finite on a near-centre pass. */
export const SOFT2 = 1400;
/** The star's drawn radius; its surface is where ships and bullets die. */
export const STAR_RADIUS = 46;
/** Grazing band: a kill scored with the ship inside this radius pays the perihelion bonus. */
export const RING_INNER = STAR_RADIUS + 18;
export const RING_OUTER = 152;
/** Score multiplier for a kill scored inside the grazing band. */
export const RING_MULTIPLIER = 3;

export const SHIP = {
  radius: 13,
  thrust: 285, // px/s^2 along the nose
  brake: 3.2, // velocity damping rate while braking (1/s)
  maxSpeed: 470, // soft cap: thrust fades out as speed approaches it
  respawnRadius: 268,
  invulnerableSeconds: 2.2,
  respawnSeconds: 1.15,
};

export const GUN = {
  bulletSpeed: 545,
  bulletLife: 2.3,
  fireInterval: 0.14,
  twinSpread: 0.09, // radians between the twin cannons' lines
  twinSeconds: 14,
};

export const ENEMY_GUN = {
  bulletSpeed: 305,
  bulletLife: 3.4,
  orbiterInterval: 2.5,
  dreadnoughtInterval: 3.1,
  telegraphSeconds: 0.32, // muzzle glow before an enemy shot, so deaths are readable
};

/** Enemy kinds: hit points, collision radius and base score. */
export const KINDS = {
  drifter: { hp: 1, radius: 17, score: 100 },
  shard: { hp: 1, radius: 10, score: 50 },
  hunter: { hp: 2, radius: 13, score: 150 },
  orbiter: { hp: 3, radius: 15, score: 250 },
  comet: { hp: 1, radius: 11, score: 200 },
  dreadnought: { hp: 14, radius: 35, score: 1000 },
};

export const COMBO = {
  windowSeconds: 3.5, // a kill this soon after the last one extends the chain
  perChain: 0.25, // each chain link adds this much multiplier…
  maxChain: 8, // …up to here (so the combo multiplier tops out at x3)
};

export const LIVES_START = 3;
export const EXTRA_LIFE_EVERY = 15000;
export const WAVE_CLEAR_PER_WAVE = 100;
export const BANNER_SECONDS = 2.3;
export const SPAWN_INTERVAL = 1.15;
export const SPAWN_MIN_PLAYER_DIST = 230;
export const DROP_CHANCE = 0.16;
export const PICKUP_LIFE_SECONDS = 9;

/** Spawn budget points per wave, and what each kind costs against it. */
export function waveBudget(wave) {
  return 5 + wave * 2;
}
export const KIND_COST = { drifter: 1, hunter: 2, orbiter: 3, comet: 2 };

/** The wave a kind first appears on; the banner names the new threat. */
export const KIND_FIRST_WAVE = { drifter: 1, hunter: 2, comet: 3, orbiter: 4, dreadnought: 5 };

export const BEST_KEY = 'perihelion-best';
