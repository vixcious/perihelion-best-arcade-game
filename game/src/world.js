// The PERIHELION simulation: one star, one ship, and everything else falling around both.
// Pure fixed-step physics with no rendering and no DOM: main.js feeds it input, the renderer
// reads its state, and events carry the moments (kills, deaths, pickups) out to sound and sparks.
//
// The one rule: your ship and your shots obey the star's gravity. Thrust bends your orbit,
// bullets curve, and a kill scored while you graze the star — inside the perihelion ring —
// pays triple. The star itself is always fatal; a shield stops bullets and hulls, never the sun.

import {
  BANNER_SECONDS, COMBO, DROP_CHANCE, ENEMY_GUN, EXTRA_LIFE_EVERY, FIELD, GUN, KINDS,
  KIND_COST, KIND_FIRST_WAVE, LIVES_START, MU, PICKUP_LIFE_SECONDS, RING_MULTIPLIER,
  RING_OUTER, SHIP, SOFT2, SPAWN_INTERVAL, SPAWN_MIN_PLAYER_DIST, STAR, STAR_RADIUS,
  WAVE_CLEAR_PER_WAVE, waveBudget,
} from './config.js';

export const PHASE_BANNER = 'banner';
export const PHASE_ACTIVE = 'active';
export const PHASE_OVER = 'over';

export const DEATH_STAR = 'star';
export const DEATH_BULLET = 'bullet';
export const DEATH_CRASH = 'crash';

const TAU = Math.PI * 2;
const CULL_RADIUS = 980; // beyond this from the star, a body is gone for good
const SOFT_WALL_RADIUS = 600; // past this the star's pull gets help keeping the ship in play

/** Gravitational acceleration at a point: toward the star, softened near the centre. */
export function gravityAt(x, y) {
  const dx = STAR.x - x;
  const dy = STAR.y - y;
  const r2 = dx * dx + dy * dy + SOFT2;
  const inv = MU / (r2 * Math.sqrt(r2));
  return { ax: dx * inv, ay: dy * inv };
}

/** Speed of a circular orbit at radius r. */
export function circularSpeed(r) {
  return Math.sqrt(MU / Math.max(r, 40));
}

/** Unit tangent for the player's orbital direction at a point (orbiters fly the reverse). */
export function tangentAt(x, y, sign = 1) {
  const dx = x - STAR.x;
  const dy = y - STAR.y;
  const r = Math.max(Math.hypot(dx, dy), 1);
  return { tx: (-dy / r) * sign, ty: (dx / r) * sign };
}

function distToStar(x, y) {
  return Math.hypot(x - STAR.x, y - STAR.y);
}

/** Banner line naming the threat a wave introduces, or the dreadnought's arrival. */
function bannerTextFor(wave) {
  if (wave % 5 === 0) return 'DREADNOUGHT ON APPROACH';
  if (wave === KIND_FIRST_WAVE.hunter) return 'HUNTERS INBOUND';
  if (wave === KIND_FIRST_WAVE.comet) return 'COMETS INBOUND';
  if (wave === KIND_FIRST_WAVE.orbiter) return 'ORBITERS INBOUND';
  if (wave === 4) return 'BIG ROCKS SPLIT NOW';
  return '';
}

export function createWorld(rng) {
  const state = {
    time: 0,
    score: 0,
    lives: LIVES_START,
    wave: 0,
    kills: 0,
    phase: PHASE_BANNER,
    bannerTimer: 0,
    bannerText: '',
    chain: 0,
    chainTimer: 0,
    ringActive: false,
    ringFlash: 0, // seconds the "x3" banner stays lit after a ring kill
    lastPoints: 0,
    player: null,
    enemies: [],
    bullets: [],
    enemyBullets: [],
    pickups: [],
    spawnQueue: [],
    spawnTimer: 0,
    nextLifeAt: EXTRA_LIFE_EVERY,
    deathCause: '',
    over: false,
  };

  function freshPlayer(angle) {
    const x = STAR.x + Math.cos(angle) * SHIP.respawnRadius;
    const y = STAR.y + Math.sin(angle) * SHIP.respawnRadius;
    const t = tangentAt(x, y, 1);
    const v = circularSpeed(SHIP.respawnRadius);
    return {
      x, y, vx: t.tx * v, vy: t.ty * v,
      angle: Math.atan2(t.ty, t.tx),
      alive: true, invulnerable: SHIP.invulnerableSeconds,
      respawnTimer: 0, fireTimer: 0, shield: false, twinTimer: 0, thrusting: false,
    };
  }

  function reset() {
    state.time = 0;
    state.score = 0;
    state.lives = LIVES_START;
    state.wave = 0;
    state.kills = 0;
    state.chain = 0;
    state.chainTimer = 0;
    state.ringActive = false;
    state.ringFlash = 0;
    state.lastPoints = 0;
    state.enemies.length = 0;
    state.bullets.length = 0;
    state.enemyBullets.length = 0;
    state.pickups.length = 0;
    state.spawnQueue.length = 0;
    state.spawnTimer = 0;
    state.nextLifeAt = EXTRA_LIFE_EVERY;
    state.deathCause = '';
    state.over = false;
    state.player = freshPlayer(-Math.PI / 2);
    startWave(1);
  }

  function startWave(wave) {
    state.wave = wave;
    state.phase = PHASE_BANNER;
    state.bannerTimer = BANNER_SECONDS;
    state.bannerText = bannerTextFor(wave);
    state.spawnQueue.length = 0;
    state.spawnTimer = 0.4;
    let budget = waveBudget(wave);
    if (wave % 5 === 0) {
      state.spawnQueue.push('dreadnought');
      budget = Math.floor(budget / 2);
    }
    // Spend the budget on the kinds this wave has unlocked, favouring the newer threats
    // as waves climb so the mix visibly escalates.
    const kinds = Object.keys(KIND_COST).filter((k) => KIND_FIRST_WAVE[k] <= wave);
    let guard = 0;
    while (budget > 0 && guard < 200) {
      guard += 1;
      const affordable = kinds.filter((k) => KIND_COST[k] <= budget);
      if (affordable.length === 0) break;
      const weighted = [];
      for (const k of affordable) {
        const weight = k === 'drifter' ? Math.max(1, 7 - wave) : 2 + Math.floor(wave / 2);
        for (let i = 0; i < weight; i += 1) weighted.push(k);
      }
      const kind = rng.pick(weighted);
      state.spawnQueue.push(kind);
      budget -= KIND_COST[kind];
    }
    // Shuffle so the wave does not arrive sorted by kind.
    for (let i = state.spawnQueue.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng.next() * (i + 1));
      [state.spawnQueue[i], state.spawnQueue[j]] = [state.spawnQueue[j], state.spawnQueue[i]];
    }
    if (wave % 5 === 0) {
      const at = state.spawnQueue.indexOf('dreadnought');
      if (at > 0) [state.spawnQueue[0], state.spawnQueue[at]] = [state.spawnQueue[at], state.spawnQueue[0]];
    }
  }

  /** A spawn point just outside the field edge, on a random side. */
  function edgePoint() {
    const side = rng.int(0, 3);
    const m = 30;
    if (side === 0) return { x: rng.range(0, FIELD.width), y: -m };
    if (side === 1) return { x: FIELD.width + m, y: rng.range(0, FIELD.height) };
    if (side === 2) return { x: rng.range(0, FIELD.width), y: FIELD.height + m };
    return { x: -m, y: rng.range(0, FIELD.height) };
  }

  function spawnEnemy(kind) {
    const spec = KINDS[kind];
    const enemy = {
      kind, hp: spec.hp, maxHp: spec.hp, radius: spec.radius,
      x: 0, y: 0, vx: 0, vy: 0, angle: rng.range(0, TAU), spin: rng.range(-1.4, 1.4),
      fireTimer: rng.range(1.2, 2.6), telegraph: false, homeRadius: 0, flash: 0, trail: [],
    };
    if (kind === 'orbiter' || kind === 'dreadnought') {
      enemy.homeRadius = kind === 'dreadnought' ? 305 : rng.range(175, 262);
      let angle = rng.range(0, TAU);
      let x = STAR.x + Math.cos(angle) * enemy.homeRadius;
      let y = STAR.y + Math.sin(angle) * enemy.homeRadius;
      const p = state.player;
      if (p && p.alive && Math.hypot(x - p.x, y - p.y) < SPAWN_MIN_PLAYER_DIST) {
        angle += Math.PI;
        x = STAR.x + Math.cos(angle) * enemy.homeRadius;
        y = STAR.y + Math.sin(angle) * enemy.homeRadius;
      }
      const t = tangentAt(x, y, -1); // orbiters fly against the player's flow
      const v = circularSpeed(enemy.homeRadius);
      enemy.x = x; enemy.y = y; enemy.vx = t.tx * v; enemy.vy = t.ty * v;
    } else if (kind === 'comet') {
      const from = edgePoint();
      // Aim past the star: the aim point is offset so the dive grazes the inner system.
      const dx = STAR.x - from.x;
      const dy = STAR.y - from.y;
      const d = Math.max(Math.hypot(dx, dy), 1);
      const offset = rng.range(85, 165) * (rng.chance(0.5) ? 1 : -1);
      const aimX = STAR.x + (-dy / d) * offset;
      const aimY = STAR.y + (dx / d) * offset;
      const speed = rng.range(255, 305);
      const ad = Math.max(Math.hypot(aimX - from.x, aimY - from.y), 1);
      enemy.x = from.x; enemy.y = from.y;
      enemy.vx = ((aimX - from.x) / ad) * speed;
      enemy.vy = ((aimY - from.y) / ad) * speed;
    } else {
      const from = edgePoint();
      const r = Math.max(distToStar(from.x, from.y), 120);
      const t = tangentAt(from.x, from.y, rng.chance(0.5) ? 1 : -1);
      const v = circularSpeed(r) * rng.range(0.52, 0.85);
      const inward = rng.range(0, 46);
      const dx = STAR.x - from.x;
      const dy = STAR.y - from.y;
      const d = Math.max(Math.hypot(dx, dy), 1);
      enemy.x = from.x; enemy.y = from.y;
      enemy.vx = t.tx * v + (dx / d) * inward;
      enemy.vy = t.ty * v + (dy / d) * inward;
      if (kind === 'hunter') {
        enemy.vx += (dx / d) * 40;
        enemy.vy += (dy / d) * 40;
      }
    }
    state.enemies.push(enemy);
    return enemy;
  }

  function spawnPickup(x, y) {
    const roll = rng.next();
    const kind = roll < 0.42 ? 'shield' : roll < 0.82 ? 'twin' : 'nova';
    const t = tangentAt(x, y, 1);
    const v = circularSpeed(distToStar(x, y)) * 0.82;
    state.pickups.push({
      kind, x, y, vx: t.tx * v, vy: t.ty * v, life: PICKUP_LIFE_SECONDS, angle: 0,
    });
  }

  function comboMultiplier() {
    return 1 + COMBO.perChain * Math.min(state.chain, COMBO.maxChain);
  }

  function addScore(points, events) {
    state.score += points;
    while (state.score >= state.nextLifeAt) {
      state.lives += 1;
      state.nextLifeAt += EXTRA_LIFE_EVERY;
      events.push({ type: 'extraLife' });
    }
  }

  function killEnemy(enemy, events, byNova) {
    const spec = KINDS[enemy.kind];
    state.kills += 1;
    let points = spec.score;
    let ring = false;
    if (!byNova) {
      state.chain = state.chainTimer > 0 ? state.chain + 1 : 1;
      state.chainTimer = COMBO.windowSeconds;
      ring = state.ringActive;
      points = Math.round(spec.score * (ring ? RING_MULTIPLIER : 1) * comboMultiplier());
      if (ring) state.ringFlash = 1.1;
    }
    state.lastPoints = points;
    addScore(points, events);
    events.push({
      type: 'kill', x: enemy.x, y: enemy.y, kind: enemy.kind,
      points, ring, chain: state.chain,
    });
    if (enemy.kind === 'drifter' && state.wave >= 4 && !byNova) {
      for (let i = 0; i < 2; i += 1) {
        const shard = spawnEnemy('shard');
        const kick = rng.range(38, 74) * (i === 0 ? 1 : -1);
        const t = tangentAt(enemy.x, enemy.y, 1);
        shard.x = enemy.x; shard.y = enemy.y;
        shard.vx = enemy.vx + t.tx * kick;
        shard.vy = enemy.vy + t.ty * kick;
      }
    }
    if (!byNova && rng.chance(DROP_CHANCE)) spawnPickup(enemy.x, enemy.y);
  }

  function killPlayer(cause, events) {
    const p = state.player;
    p.alive = false;
    p.thrusting = false;
    state.lives -= 1;
    state.chain = 0;
    state.chainTimer = 0;
    events.push({ type: 'playerDown', x: p.x, y: p.y, cause });
    if (state.lives <= 0) {
      state.phase = PHASE_OVER;
      state.over = true;
      state.deathCause = cause;
      events.push({ type: 'gameOver', score: state.score, wave: state.wave, cause });
    } else {
      p.respawnTimer = SHIP.respawnSeconds;
    }
  }

  function hurtPlayer(cause, events) {
    const p = state.player;
    if (!p.alive || p.invulnerable > 0) return false;
    if (cause !== DEATH_STAR && p.shield) {
      p.shield = false;
      p.invulnerable = 1.3;
      events.push({ type: 'shieldDown', x: p.x, y: p.y });
      return true;
    }
    killPlayer(cause, events);
    return true;
  }

  function fireBullet(angle, offset, events) {
    const p = state.player;
    const nx = p.x + Math.cos(angle) * (SHIP.radius + 4) - Math.sin(angle) * offset;
    const ny = p.y + Math.sin(angle) * (SHIP.radius + 4) + Math.cos(angle) * offset;
    state.bullets.push({
      x: nx, y: ny,
      vx: p.vx + Math.cos(angle) * GUN.bulletSpeed,
      vy: p.vy + Math.sin(angle) * GUN.bulletSpeed,
      life: GUN.bulletLife, trail: [],
    });
    events.push({ type: 'shoot', x: nx, y: ny });
  }

  function enemyFire(enemy, events) {
    const p = state.player;
    if (!p.alive) return;
    const dx = p.x - enemy.x;
    const dy = p.y - enemy.y;
    const dist = Math.max(Math.hypot(dx, dy), 1);
    const lead = (dist / ENEMY_GUN.bulletSpeed) * 0.62;
    const tx = p.x + p.vx * lead;
    const ty = p.y + p.vy * lead;
    const base = Math.atan2(ty - enemy.y, tx - enemy.x);
    const shots = enemy.kind === 'dreadnought' ? [-0.16, 0, 0.16] : [0];
    for (const spread of shots) {
      const a = base + spread;
      state.enemyBullets.push({
        x: enemy.x + Math.cos(a) * (enemy.radius + 3),
        y: enemy.y + Math.sin(a) * (enemy.radius + 3),
        vx: enemy.vx * 0.4 + Math.cos(a) * ENEMY_GUN.bulletSpeed,
        vy: enemy.vy * 0.4 + Math.sin(a) * ENEMY_GUN.bulletSpeed,
        life: ENEMY_GUN.bulletLife,
      });
    }
    events.push({ type: 'enemyShoot', x: enemy.x, y: enemy.y });
  }

  function integrateBody(body, dt) {
    const g = gravityAt(body.x, body.y);
    body.vx += g.ax * dt;
    body.vy += g.ay * dt;
    body.x += body.vx * dt;
    body.y += body.vy * dt;
  }

  function stepPlayer(dt, input, attract, events) {
    const p = state.player;
    if (!p.alive) {
      if (state.phase !== PHASE_OVER) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          const fresh = freshPlayer(rng.range(0, TAU));
          Object.assign(p, fresh);
          events.push({ type: 'respawn', x: p.x, y: p.y });
        }
      }
      return;
    }
    p.invulnerable = Math.max(0, p.invulnerable - dt);
    p.twinTimer = Math.max(0, p.twinTimer - dt);
    p.fireTimer -= dt;

    if (attract) {
      // Title-screen autopilot: hold a calm circular orbit, never fire, never die.
      const r = distToStar(p.x, p.y);
      const t = tangentAt(p.x, p.y, 1);
      const want = circularSpeed(212);
      const dvx = t.tx * want - p.vx;
      const dvy = t.ty * want - p.vy;
      const radialError = (r - 212) * 0.9;
      const dx = (p.x - STAR.x) / Math.max(r, 1);
      const dy = (p.y - STAR.y) / Math.max(r, 1);
      p.vx += (dvx * 1.4 - dx * radialError) * dt;
      p.vy += (dvy * 1.4 - dy * radialError) * dt;
      p.angle = Math.atan2(p.vy, p.vx);
      p.thrusting = false;
      integrateBody(p, dt);
      return;
    }

    p.angle = Math.atan2(input.aimY - p.y, input.aimX - p.x);
    const speed = Math.hypot(p.vx, p.vy);
    p.thrusting = Boolean(input.thrust);
    if (input.thrust) {
      const fade = Math.max(0, 1 - speed / SHIP.maxSpeed);
      p.vx += Math.cos(p.angle) * SHIP.thrust * fade * dt;
      p.vy += Math.sin(p.angle) * SHIP.thrust * fade * dt;
    }
    if (input.brake) {
      const damp = Math.max(0, 1 - SHIP.brake * dt);
      p.vx *= damp;
      p.vy *= damp;
    }
    integrateBody(p, dt);

    // A soft wall: far from the star the pull strengthens so a runaway ship always comes back.
    const r = distToStar(p.x, p.y);
    if (r > SOFT_WALL_RADIUS) {
      const pull = (r - SOFT_WALL_RADIUS) * 2.4 * dt;
      p.vx += ((STAR.x - p.x) / r) * pull;
      p.vy += ((STAR.y - p.y) / r) * pull;
    }

    if (input.fire && p.fireTimer <= 0) {
      if (p.twinTimer > 0) {
        fireBullet(p.angle - GUN.twinSpread, -6, events);
        fireBullet(p.angle + GUN.twinSpread, 6, events);
      } else {
        fireBullet(p.angle, 0, events);
      }
      p.fireTimer = GUN.fireInterval;
    }

    if (r < STAR_RADIUS + SHIP.radius * 0.55) hurtPlayer(DEATH_STAR, events);
  }

  function stepEnemy(enemy, dt, attract, events) {
    const p = state.player;
    enemy.flash = Math.max(0, enemy.flash - dt * 6);
    if (enemy.kind === 'hunter' && !attract && p.alive) {
      const dx = p.x - enemy.x;
      const dy = p.y - enemy.y;
      const d = Math.max(Math.hypot(dx, dy), 1);
      const want = 168;
      const dvx = (dx / d) * want - enemy.vx;
      const dvy = (dy / d) * want - enemy.vy;
      const dv = Math.hypot(dvx, dvy);
      const accel = 205;
      if (dv > 1) {
        enemy.vx += (dvx / dv) * Math.min(accel * dt, dv);
        enemy.vy += (dvy / dv) * Math.min(accel * dt, dv);
      }
      enemy.angle = Math.atan2(enemy.vy, enemy.vx);
    } else if (enemy.kind === 'orbiter' || enemy.kind === 'dreadnought') {
      const r = distToStar(enemy.x, enemy.y);
      const t = tangentAt(enemy.x, enemy.y, -1);
      const want = circularSpeed(enemy.homeRadius);
      const radialError = (r - enemy.homeRadius) * 0.85;
      const dx = (enemy.x - STAR.x) / Math.max(r, 1);
      const dy = (enemy.y - STAR.y) / Math.max(r, 1);
      enemy.vx += (t.tx * want - enemy.vx) * 1.5 * dt - dx * radialError * dt;
      enemy.vy += (t.ty * want - enemy.vy) * 1.5 * dt - dy * radialError * dt;
      enemy.angle = Math.atan2(enemy.vy, enemy.vx);
      if (!attract && p.alive) {
        enemy.fireTimer -= dt;
        enemy.telegraph = enemy.fireTimer <= ENEMY_GUN.telegraphSeconds;
        if (enemy.fireTimer <= 0) {
          enemyFire(enemy, events);
          const base = enemy.kind === 'dreadnought' ? ENEMY_GUN.dreadnoughtInterval : ENEMY_GUN.orbiterInterval;
          enemy.fireTimer = base * rng.range(0.85, 1.2);
          enemy.telegraph = false;
        }
      }
    } else {
      enemy.angle += enemy.spin * dt;
    }
    integrateBody(enemy, dt);
    if (enemy.kind === 'comet') {
      enemy.trail.push({ x: enemy.x, y: enemy.y });
      if (enemy.trail.length > 16) enemy.trail.shift();
    }
  }

  function stepBullets(dt, events) {
    const p = state.player;
    for (let i = state.bullets.length - 1; i >= 0; i -= 1) {
      const b = state.bullets[i];
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 18) b.trail.shift();
      integrateBody(b, dt);
      b.life -= dt;
      let dead = b.life <= 0 || distToStar(b.x, b.y) > CULL_RADIUS;
      if (!dead && distToStar(b.x, b.y) < STAR_RADIUS) {
        events.push({ type: 'spark', x: b.x, y: b.y });
        dead = true;
      }
      if (!dead) {
        for (let j = state.enemies.length - 1; j >= 0; j -= 1) {
          const e = state.enemies[j];
          const rr = e.radius + 4;
          if (Math.hypot(b.x - e.x, b.y - e.y) < rr) {
            e.hp -= 1;
            e.flash = 1;
            events.push({ type: 'hit', x: b.x, y: b.y, kind: e.kind });
            if (e.hp <= 0) {
              state.enemies.splice(j, 1);
              killEnemy(e, events, false);
            }
            dead = true;
            break;
          }
        }
      }
      if (dead) state.bullets.splice(i, 1);
    }

    for (let i = state.enemyBullets.length - 1; i >= 0; i -= 1) {
      const b = state.enemyBullets[i];
      integrateBody(b, dt);
      b.life -= dt;
      let dead = b.life <= 0 || distToStar(b.x, b.y) > CULL_RADIUS;
      if (!dead && distToStar(b.x, b.y) < STAR_RADIUS) dead = true;
      if (!dead && p.alive && Math.hypot(b.x - p.x, b.y - p.y) < SHIP.radius + 4) {
        if (hurtPlayer(DEATH_BULLET, events)) dead = true;
      }
      if (dead) state.enemyBullets.splice(i, 1);
    }
  }

  function stepPickups(dt, events) {
    const p = state.player;
    for (let i = state.pickups.length - 1; i >= 0; i -= 1) {
      const pk = state.pickups[i];
      integrateBody(pk, dt);
      pk.life -= dt;
      pk.angle += dt * 2.2;
      let dead = pk.life <= 0 || distToStar(pk.x, pk.y) < STAR_RADIUS + 6;
      if (!dead && p.alive && Math.hypot(pk.x - p.x, pk.y - p.y) < SHIP.radius + 15) {
        if (pk.kind === 'shield') p.shield = true;
        else if (pk.kind === 'twin') p.twinTimer = GUN.twinSeconds;
        else if (pk.kind === 'nova') {
          events.push({ type: 'nova', x: p.x, y: p.y });
          const victims = state.enemies.splice(0, state.enemies.length);
          for (const v of victims) killEnemy(v, events, true);
        }
        events.push({ type: 'pickup', kind: pk.kind, x: pk.x, y: pk.y });
        dead = true;
      }
      if (dead) state.pickups.splice(i, 1);
    }
  }

  function stepCollisions(attract, events) {
    const p = state.player;
    for (let i = state.enemies.length - 1; i >= 0; i -= 1) {
      const e = state.enemies[i];
      const r = distToStar(e.x, e.y);
      if (r < STAR_RADIUS + e.radius * 0.4) {
        state.enemies.splice(i, 1);
        events.push({ type: 'starfall', x: e.x, y: e.y, kind: e.kind });
        continue;
      }
      if (r > CULL_RADIUS) {
        state.enemies.splice(i, 1);
        continue;
      }
      if (!attract && p.alive && Math.hypot(e.x - p.x, e.y - p.y) < e.radius + SHIP.radius - 2) {
        state.enemies.splice(i, 1);
        events.push({ type: 'crash', x: e.x, y: e.y, kind: e.kind });
        hurtPlayer(DEATH_CRASH, events);
      }
    }
  }

  function step(dt, input, attract = false) {
    const events = [];
    state.time += dt;
    state.ringFlash = Math.max(0, state.ringFlash - dt);
    if (state.chainTimer > 0) {
      state.chainTimer -= dt;
      if (state.chainTimer <= 0) state.chain = 0;
    }

    stepPlayer(dt, input, attract, events);
    const p = state.player;
    state.ringActive = p.alive && distToStar(p.x, p.y) <= RING_OUTER;

    if (!attract) {
      if (state.phase === PHASE_BANNER) {
        state.bannerTimer -= dt;
        if (state.bannerTimer <= 0) {
          state.phase = PHASE_ACTIVE;
          events.push({ type: 'waveStart', wave: state.wave });
        }
      } else if (state.phase === PHASE_ACTIVE) {
        state.spawnTimer -= dt;
        if (state.spawnTimer <= 0 && state.spawnQueue.length > 0) {
          spawnEnemy(state.spawnQueue.shift());
          state.spawnTimer = SPAWN_INTERVAL * rng.range(0.75, 1.15);
        }
        if (state.spawnQueue.length === 0 && state.enemies.length === 0 && p.alive) {
          const bonus = WAVE_CLEAR_PER_WAVE * state.wave;
          addScore(bonus, events);
          events.push({ type: 'waveClear', wave: state.wave, bonus });
          startWave(state.wave + 1);
          events.push({ type: 'wave', wave: state.wave, text: state.bannerText });
        }
      }
    } else if (state.enemies.length < 7) {
      spawnEnemy(rng.chance(0.7) ? 'drifter' : 'hunter');
    }

    for (const e of state.enemies) stepEnemy(e, dt, attract, events);
    stepBullets(dt, events);
    stepPickups(dt, events);
    stepCollisions(attract, events);
    return events;
  }

  reset();
  return { state, reset, step };
}
