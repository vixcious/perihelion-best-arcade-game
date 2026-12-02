// The screenshot scenes behind ?shot=cover|perihelion|late|gameover. Each one plays the real
// rules forward from a fresh world under an autopilot — a competent orbital pilot that holds a
// chosen orbit radius, leads its targets, grazes the ring when told to, and dodges what it can —
// so every frame is what a real game looks like, and the same seed always gives the same frame.

import { MU, RING_INNER, STAR, STEP } from './config.js';
import { circularSpeed, tangentAt } from './world.js';
import { SCREEN_OVER, SCREEN_PLAY, SCREEN_TITLE } from './render.js';

const MAX_STEPS = 60 * 420;

/**
 * One step of autopilot input. Steering is a PD controller on orbit radius plus the circular
 * velocity for that radius, bent by three survival reflexes: predicted bullet dodges, a flee
 * vector from anything about to touch the hull, and a detour toward nearby pickups. Combat
 * aims with target lead and fires whenever the nose can serve both masters, or whenever the
 * orbit is already close enough to leave alone.
 */
export function pilotInput(state, desiredRadius, aggression = 1) {
  const p = state.player;
  if (!p.alive) return { aimX: STAR.x, aimY: STAR.y - 200, thrust: false, brake: false, fire: false };
  const dx = p.x - STAR.x;
  const dy = p.y - STAR.y;
  const r = Math.max(Math.hypot(dx, dy), 1);
  const ux = dx / r;
  const uy = dy / r;
  const t = tangentAt(p.x, p.y, 1);
  const circ = circularSpeed(desiredRadius);
  // Desired velocity: circular at the wanted radius, plus a radial correction that eases in.
  const radialWant = Math.max(-70, Math.min(70, (desiredRadius - r) * 1.1));
  let wantVx = t.tx * circ + ux * radialWant;
  let wantVy = t.ty * circ + uy * radialWant;

  // Reflex pushes must never shove the ship sunward: strip the inward radial component
  // from any dodge or flee vector while the ship is in the inner system.
  const stripInward = (vx, vy) => {
    if (r >= 230) return [vx, vy];
    const radial = vx * ux + vy * uy;
    if (radial >= 0) return [vx, vy];
    return [vx - ux * radial, vy - uy * radial];
  };

  // Bullet dodge by closest approach: for each enemy bullet, find where it will pass nearest
  // the ship in the next half second; if that pass is close, shove the wanted velocity
  // sideways, harder the closer the pass.
  let bulletThreat = false;
  for (const b of state.enemyBullets) {
    const relX = p.x - b.x;
    const relY = p.y - b.y;
    const relVx = p.vx - b.vx;
    const relVy = p.vy - b.vy;
    const vv = relVx * relVx + relVy * relVy;
    if (vv < 1) continue;
    const tStar = Math.max(0, Math.min(0.7, -(relX * relVx + relY * relVy) / vv));
    const cx = relX + relVx * tStar;
    const cy = relY + relVy * tStar;
    const closest = Math.hypot(cx, cy);
    if (closest < 64) {
      bulletThreat = true;
      const push = 100 + 170 * (1 - closest / 64);
      const side = (relX * relVy - relY * relVx) >= 0 ? 1 : -1;
      const inv = 1 / Math.sqrt(vv);
      const [px, py] = stripInward(-relVy * inv * side * push, relVx * inv * side * push);
      wantVx += px;
      wantVy += py;
    }
  }
  // Hull avoidance, predictive like the bullet dodge: anything whose closest approach in
  // the next 0.8 s threatens the ship gets a flee vector, blended sideways and away; a
  // plain proximity push backs it up for slow drifters already on top of the ship.
  if (p.invulnerable <= 0) {
    for (const e of state.enemies) {
      const ex = p.x - e.x;
      const ey = p.y - e.y;
      const d = Math.hypot(ex, ey);
      const evx = p.vx - e.vx;
      const evy = p.vy - e.vy;
      const vv = evx * evx + evy * evy;
      if (vv > 1) {
        const tStar = Math.max(0, Math.min(0.8, -(ex * evx + ey * evy) / vv));
        const cx = ex + evx * tStar;
        const cy = ey + evy * tStar;
        const closest = Math.hypot(cx, cy);
        const danger = e.radius + 36;
        if (closest < danger) {
          const push = 70 + 160 * (1 - closest / danger);
          const side = (ex * evy - ey * evx) >= 0 ? 1 : -1;
          const inv = 1 / Math.sqrt(vv);
          const [px, py] = stripInward(
            (-evy * inv * side * 0.7 + (ex / Math.max(d, 1)) * 0.7) * push,
            (evx * inv * side * 0.7 + (ey / Math.max(d, 1)) * 0.7) * push,
          );
          wantVx += px;
          wantVy += py;
        }
      }
      const near = e.radius + 84;
      if (d < near && d > 1) {
        const push = 140 * (1 - d / near) + 40;
        const [px, py] = stripInward((ex / d) * push, (ey / d) * push);
        wantVx += px;
        wantVy += py;
      }
    }
  }
  // Pickup detour: shields and twin guns keep the pilot alive and scoring — but never chase
  // one that is itself falling into the star.
  if (!bulletThreat) {
    let bestPickup = null;
    let bestDist = 360;
    for (const pk of state.pickups) {
      if (Math.hypot(pk.x - STAR.x, pk.y - STAR.y) < 135) continue;
      const d = Math.hypot(pk.x - p.x, pk.y - p.y);
      if (d < bestDist) { bestDist = d; bestPickup = pk; }
    }
    if (bestPickup) {
      wantVx = wantVx * 0.45 + ((bestPickup.x - p.x) / Math.max(bestDist, 1)) * circ * 0.55;
      wantVy = wantVy * 0.45 + ((bestPickup.y - p.y) / Math.max(bestDist, 1)) * circ * 0.55;
    }
  }
  // Star guard, predictive: an orbit's perihelion is set by its angular momentum. If the
  // ship's momentum is too low for its radius — or it is simply falling inward fast — the
  // wanted velocity becomes prograde-plus-outward NOW, while thrust still has authority.
  // (Thrust fades at high speed, so a late correction is no correction at all.)
  const radialVel = p.vx * ux + p.vy * uy;
  const momentum = Math.abs(dx * p.vy - dy * p.vx);
  const circularMomentum = Math.sqrt(MU * r);
  const momentumRatio = momentum / Math.max(circularMomentum, 1);
  if (momentumRatio < 0.66 || (r < 165 && radialVel < -18)) {
    const urgency = Math.max(0, 0.66 - momentumRatio) * 420 + (radialVel < 0 ? -radialVel * 0.5 : 0);
    wantVx = t.tx * circ * 1.12 + ux * (110 + urgency);
    wantVy = t.ty * circ * 1.12 + uy * (110 + urgency);
  } else if (r < RING_INNER + 40 && radialVel < 10) {
    wantVx = t.tx * circ + ux * 120;
    wantVy = t.ty * circ + uy * 120;
  }

  const errX = wantVx - p.vx;
  const errY = wantVy - p.vy;
  const err = Math.hypot(errX, errY);
  const steerAngle = Math.atan2(errY, errX);

  // Combat: nearest enemy in range, aimed with lead for the bullet's flight time.
  let target = null;
  let targetDist = Infinity;
  for (const e of state.enemies) {
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < targetDist) { targetDist = d; target = e; }
  }
  let aimAngle = steerAngle;
  let fire = false;
  if (target && targetDist < 600 * aggression) {
    const flight = targetDist / 545;
    const leadX = target.x + target.vx * flight;
    const leadY = target.y + target.vy * flight;
    const combatAngle = Math.atan2(leadY - p.y, leadX - p.x);
    let diff = Math.abs(combatAngle - steerAngle) % (Math.PI * 2);
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    if (err < 52 || diff < 1.0 || targetDist < 300) {
      aimAngle = combatAngle;
      fire = true;
    }
  }
  const thrust = err > 14 && !(fire && err > 150);
  return {
    aimX: p.x + Math.cos(aimAngle) * 200,
    aimY: p.y + Math.sin(aimAngle) * 200,
    thrust,
    brake: false,
    fire,
  };
}

/** The doomed pilot for the game-over scene: full thrust at the star, guns clearing the way. */
function doomedInput(state) {
  const p = state.player;
  if (!p.alive) return { aimX: STAR.x, aimY: STAR.y, thrust: false, brake: false, fire: false };
  // Shoot anything about to block the dive so the star, not a hull, ends the run.
  let blocker = null;
  let blockerDist = 130;
  for (const e of state.enemies) {
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < blockerDist) { blockerDist = d; blocker = e; }
  }
  if (blocker) return { aimX: blocker.x, aimY: blocker.y, thrust: true, brake: false, fire: true };
  return { aimX: STAR.x, aimY: STAR.y, thrust: true, brake: false, fire: true };
}

function run(world, renderer, steps, inputFor, stopWhen) {
  for (let i = 0; i < steps; i += 1) {
    const events = world.step(STEP, inputFor(world.state));
    renderer.ingest(events);
    renderer.tickFx(STEP);
    if (stopWhen && stopWhen(world.state, events)) return true;
  }
  return false;
}

/**
 * Stage the named scene on `world` (already reset) and return the screen to draw and the best
 * score to show. Unknown names stage the cover.
 */
export function stageShot(name, world, renderer) {
  renderer.resetFx();
  if (name === 'perihelion') {
    // Two phases: build density and score on a safe orbit first, then dive into the ring
    // and wait for the grazing kill that this scene exists to show.
    run(world, renderer, MAX_STEPS,
      (s) => pilotInput(s, 172, 1.1),
      (s) => s.wave >= 3 && s.score > 1500 && s.player.alive);
    // The ring flash is lit for 1.1 s after a grazing kill; stopping while it still burns
    // catches the explosion, the popup and the x3 banner in one frame.
    let diveSteps = 0;
    run(world, renderer, MAX_STEPS,
      (s) => pilotInput(s, 120, 1.2),
      (s) => {
        diveSteps += 1;
        const inBounds = s.enemies.filter((e) => e.x > 40 && e.x < 1240 && e.y > 70 && e.y < 680).length;
        const strict = s.ringFlash > 0.55 && s.ringActive && s.chain >= 2 && inBounds >= 2 && s.player.alive;
        const relaxed = diveSteps > 2400 && s.ringFlash > 0.3 && s.ringActive && s.player.alive;
        return strict || relaxed;
      });
    return { screen: SCREEN_PLAY, best: world.state.score };
  }
  if (name === 'late') {
    run(world, renderer, MAX_STEPS,
      (s) => pilotInput(s, 212, 1.05),
      (s) => s.wave >= 5 && s.enemies.length >= 4 && s.bullets.length >= 1 && s.player.alive
        && s.enemies.some((e) => e.kind === 'dreadnought' && e.x > 115 && e.x < 1165 && e.y > 115 && e.y < 605));
    return { screen: SCREEN_PLAY, best: world.state.score };
  }
  if (name === 'gameover') {
    run(world, renderer, 60 * 45, (s) => pilotInput(s, 150, 1.1), null);
    run(world, renderer, MAX_STEPS, (s) => doomedInput(s), (s) => s.over);
    // Let the final explosion bloom for a few frames before the still.
    for (let i = 0; i < 10; i += 1) {
      const events = world.step(STEP, doomedInput(world.state));
      renderer.ingest(events);
      renderer.tickFx(STEP);
    }
    return { screen: SCREEN_OVER, best: world.state.score };
  }
  // Cover: graze the ring under the title, mid-action, HUD alive — staged to a moment with
  // a fresh explosion in frame so the still shows the game being played, not just posed.
  // Phase one builds score and density on a safe orbit; phase two dives to grazing range
  // and waits for the photogenic instant, with a relaxed fallback if it takes too long.
  run(world, renderer, MAX_STEPS,
    (s) => pilotInput(s, 172, 1.1),
    (s) => s.wave >= 3 && s.score > 2000 && s.player.alive);
  let sinceKill = Infinity;
  let phaseSteps = 0;
  run(world, renderer, MAX_STEPS,
    (s) => pilotInput(s, 130, 1.1),
    (s, events) => {
      phaseSteps += 1;
      sinceKill += STEP;
      for (const e of events) if (e.type === 'kill') sinceKill = 0;
      const inZone = s.player.alive && s.player.y > 260 && s.player.y < 520;
      const strict = inZone && s.player.thrusting && s.lives >= 2 && s.enemies.length >= 4
        && s.bullets.length >= 3 && sinceKill > 0.08 && sinceKill < 0.4
        && Math.hypot(s.player.x - STAR.x, s.player.y - STAR.y) < 250
        && s.enemies.some((e) => Math.hypot(e.x - STAR.x, e.y - STAR.y) < 420);
      const relaxed = phaseSteps > 3600 && inZone && s.enemies.length >= 3
        && sinceKill > 0.05 && sinceKill < 0.55;
      return strict || relaxed;
    });
  return { screen: SCREEN_TITLE, best: world.state.score };
}
