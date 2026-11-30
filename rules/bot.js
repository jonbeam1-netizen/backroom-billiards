// The computer player (HANDOFF item 26): from the game's state it gives the action a computer player takes now, a
// 'place' (the cue ball in hand) or a 'shoot'. Plain data in, an action out: no DOM, no clock, no Math.random. The same
// state and the same numbers (data/bot.json) always give the same action. Its small errors come from its own seeded
// generator, made from the state's seed, tick, shot count and player; the state's own generator (state.seed) is never
// drawn from, so nothing in the game changes because a computer player thought about it.
//
// How it chooses a shot (one level, a decent casual player):
// 1. It lists every legal ball (the ones the rules let it hit first) and every pocket. For each pair it works out the
//    ghost ball (where the cue ball's centre must be at the hit), drops pairs whose ways are blocked by other balls,
//    whose cut is too thin, or whose ball would come into the pocket at too flat an angle, and scores the rest by the cut
//    and the lengths of both ways.
// 2. It plays the best few ahead with the real rules (the same physics and the same referee as the game), each at a
//    couple of speeds, each also a little off to both sides as its own hand would be, and on a fairly straight pot also
//    with a little back spin. Every look-ahead is judged by what really happened: it won, it lost, it sank one of its own
//    and shoots again (and how good its next pot then looks), the turn passed (and how good the next player's pot looks),
//    or a foul.
// 3. It also plays ahead a few plain legal hits on the nearest balls it can reach, and when it can reach no legal ball
//    straight, shots off one cushion; as a last resort shots evenly round the table.
// 4. It takes the best on average and plays it with a small seeded error in aim and power.
// The cue ball in hand: it puts the cue ball a little behind the ghost ball of its best pot (behind the line when the
// rules say so), or for the break on the line in the middle.
//
// Thinking in slices: startBotTurn() makes a job (all its unfinished work is in the job, never in the game's state);
// thinkBot(job, ticks) works through at most about that many ticks of look-ahead and says when it is done; botAction(job)
// is then the action. chooseBotAction() does all of it at once (the checks use it; so may the C# copy).

import { buildTable } from './table.js';
import { getConst, simulateTick, allAtRest } from './physics.js';
import { cloneState } from './hash.js';
import { applyMatchAction, recordShot, judgeShot, shooterTarget, outOnRail } from './match.js';
import { canPlaceCue } from './contact.js';
import { kindOfId, freeKinds } from './party.js';
import { nextRandom } from './rng.js';
import { rackFrontZ } from './setup.js';

/** @typedef {import('./types.js').GameState} GameState */
/** @typedef {import('./types.js').Action} Action */
/** @typedef {import('./types.js').ShootAction} ShootAction */
/** @typedef {import('./types.js').TableGeometry} TableGeometry */

const DEG = Math.PI / 180;

/**
 * One shot to play ahead: the shot, and which choice (`option`) it belongs to (the samples off to each side share it).
 * @typedef {Object} BotTask
 * @property {ShootAction} action
 * @property {number} option
 */

/**
 * One choice the computer weighs: its shot without the samples' offsets, the sum of the samples' scores and their count.
 * @typedef {Object} BotOption
 * @property {ShootAction} action
 * @property {string} kind   'pot', 'safety', 'kick', 'sweep' or 'break' (for the checks)
 * @property {number} total
 * @property {number} count
 * @property {number} ball   the ball it is played at (-1 for a sweep)
 */

/**
 * A computer player's unfinished decision. Plain data (the copies of the state in it are plain too).
 * @typedef {Object} BotJob
 * @property {number} player      the player it decides for (state.turn)
 * @property {'aim'|'place'} phase
 * @property {boolean} done
 * @property {Action|null} result
 * @property {BotTask[]} tasks
 * @property {BotOption[]} options
 * @property {number} next        the next task to play ahead
 * @property {Object|null} sim    the look-ahead in progress: {state, task, ticks}
 * @property {number} ticksUsed   ticks of look-ahead so far
 * @property {number} sims        look-aheads finished
 * @property {number} seed        the computer's own generator for its errors
 * @property {GameState} base     a copy of the state it decides on
 */

/**
 * Starts a computer player's decision for the player whose turn it is. Null when there is nothing to decide (not a
 * match, the game is over, or the balls are rolling).
 * @param {GameState} state  only read
 * @param {{table:Object, physics:Object}} data
 * @param {Object} cfg  data/bot.json
 * @returns {BotJob|null}
 */
export function startBotTurn(state, data, cfg) {
  const s = /** @type {any} */ (state);
  if (s.mode !== 'match' || (s.phase !== 'aim' && s.phase !== 'place')) return null;
  const base = cloneState(state);
  /** @type {BotJob} */
  const job = { player: s.turn, phase: s.phase, done: false, result: null, tasks: [], options: [], next: 0, sim: null,
    ticksUsed: 0, sims: 0, seed: botSeed(state), base };
  const geo = buildTable(data, s.size, s.ballSize);
  const k = getConst(data, s.ballSize);
  if (s.phase === 'place') {
    job.result = choosePlace(base, data, cfg, geo, k);
    job.done = true;
    return job;
  }
  if (s.breakShot) listBreak(job, base, data, cfg, geo, k);
  else {
    listPots(job, base, data, cfg, geo, k);
    listSafeties(job, base, cfg, geo, k);
  }
  if (job.tasks.length === 0) listSweep(job, base, cfg, k);
  return job;
}

/**
 * Works on the decision for at most about `ticks` ticks of look-ahead (a look-ahead in progress is carried over to the
 * next call). The result does not depend on how the work is sliced.
 * @param {BotJob} job @param {{table:Object, physics:Object}} data @param {Object} cfg @param {number} ticks
 * @returns {boolean} true once the decision is made (botAction(job) is then the action)
 */
export function thinkBot(job, data, cfg, ticks) {
  if (job.done) return true;
  const look = cfg.look;
  const geo = buildTable(data, job.base.size, /** @type {any} */ (job.base).ballSize);
  const k = getConst(data, /** @type {any} */ (job.base).ballSize);
  let left = ticks;
  while (left > 0) {
    if (!job.sim) {
      if (job.next >= job.tasks.length || job.ticksUsed >= look.decisionTicks) { finish(job, cfg, k); return true; }
      const task = job.tasks[job.next++];
      const st = cloneState(job.base);
      const ev = [];
      applyMatchAction(st, data, geo, k, task.action, ev);
      job.sim = { state: st, task, ticks: 0, events: [] };
    }
    const sim = job.sim, st = sim.state;
    const ev = [];
    while (left > 0 && st.phase === 'rolling' && sim.ticks < look.simTicks) {
      ev.length = 0;
      simulateTick(st, geo, k, ev);
      recordShot(st, ev, 0);
      if (allAtRest(st)) {
        const fromRail = ev.length;
        outOnRail(st, geo, k, ev);   // item 98, as rules/index.js step()
        recordShot(st, ev, fromRail);
        ev.push({ type: 'settled' });
        judgeShot(st, data, geo, k, ev);
        for (const e of ev) if (e.type === 'foul' || e.type === 'turn' || e.type === 'gameOver' || e.type === 'rerack') sim.events.push(e);
      }
      st.tick += 1;
      sim.ticks++; left--; job.ticksUsed++;
    }
    if (st.phase === 'rolling' && sim.ticks < look.simTicks) return false;   // more of this look-ahead next time
    const opt = job.options[sim.task.option];
    opt.total += st.phase === 'rolling' ? cfg.score.foul : judge(st, sim.events, job.player, data, cfg, geo, k);
    opt.count++;
    job.sims++;
    job.sim = null;
  }
  return false;
}

/**
 * The action the computer chose (null until thinkBot said it is done).
 * @param {BotJob} job
 * @returns {Action|null}
 */
export function botAction(job) { return job && job.done ? job.result : null; }

/**
 * The whole decision at once: the action a computer player takes in this state, or null when there is none.
 * @param {GameState} state @param {{table:Object, physics:Object}} data @param {Object} cfg  data/bot.json
 * @returns {Action|null}
 */
export function chooseBotAction(state, data, cfg) {
  const job = startBotTurn(state, data, cfg);
  if (!job) return null;
  while (!thinkBot(job, data, cfg, 100000)) { /* all at once */ }
  return job.result;
}

// ---------------------------------------------------------------------------------------------- what it may hit

/**
 * The balls on the table the player to shoot may hit first without a foul (any ball on the break).
 * @param {Object} s  a match state
 * @returns {number[]} ball ids
 */
export function legalBalls(s) {
  const out = [];
  const target = shooterTarget(s);
  const free = s.players ? freeKinds(s) : null;
  for (let i = 1; i < s.balls.length; i++) {
    const b = s.balls[i];
    if (b.where !== 'table') continue;
    const kind = kindOfId(b.id);
    let ok;
    if (s.breakShot) ok = true;
    else if (target === 'eight') ok = kind === 'eight';
    else if (target === 'open') ok = kind !== 'eight' && (!free || free.indexOf(kind) >= 0);
    else ok = kind === target;
    if (ok) out.push(b.id);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- geometry

/** Squared distance from point p to the segment a-b. */
function segDist2(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  const qx = ax + dx * t - px, qz = az + dz * t - pz;
  return qx * qx + qz * qz;
}

/**
 * Is the way from a to b clear of every ball on the table but the ones named? A ball whose centre is nearer the way
 * than `gap` blocks it.
 * @param {Object} s @param {number} ax @param {number} az @param {number} bx @param {number} bz @param {number} gap
 * @param {number} skipA @param {number} skipB
 * @returns {boolean}
 */
function clearWay(s, ax, az, bx, bz, gap, skipA, skipB) {
  const g2 = gap * gap;
  for (let i = 0; i < s.balls.length; i++) {
    const b = s.balls[i];
    if (b.where !== 'table' || b.id === skipA || b.id === skipB) continue;
    if (segDist2(b.x, b.z, ax, az, bx, bz) < g2) return false;
  }
  return true;
}

/**
 * The pockets as the computer aims at them: the middle of each mouth, and the way into the pocket (unit, outward).
 * @param {TableGeometry} geo @param {Object} data
 * @returns {{x:number, z:number, nx:number, nz:number, corner:boolean}[]}
 */
function pocketAims(geo, data) {
  const ct = data.table.pockets.cornerMouth / Math.SQRT2;
  const out = [];
  for (let i = 0; i < geo.pockets.length; i++) {
    const p = geo.pockets[i];
    const sx = p.x < 0 ? -1 : 1, sz = p.z < 0 ? -1 : p.z > 0 ? 1 : 0;
    if (p.kind === 'corner') out.push({ x: sx * (geo.halfW - ct / 2), z: sz * (geo.halfL - ct / 2), nx: sx * Math.SQRT1_2, nz: sz * Math.SQRT1_2, corner: true });
    else out.push({ x: sx * geo.halfW, z: 0, nx: sx, nz: 0, corner: false });
  }
  return out;
}

/**
 * A pot as plain geometry: from the cue ball at (cx, cz), ball `id` into pocket aim `pa`. Null when it cannot be played
 * (a way is blocked, the cut is too thin, the ball comes in too flat, or the ghost ball is off the table).
 * @returns {{dirX:number, dirZ:number, cosCut:number, d1:number, d2:number, score:number}|null}
 */
function potGeometry(s, geo, cfg, R, cx, cz, id, pa) {
  const P = cfg.pots;
  const b = s.balls[id];
  let tx = pa.x - b.x, tz = pa.z - b.z;
  const d2 = Math.sqrt(tx * tx + tz * tz);
  if (d2 < 1e-6) return null;
  tx /= d2; tz /= d2;
  const cosIn = tx * pa.nx + tz * pa.nz;
  if (cosIn < Math.cos((pa.corner ? P.cornerMaxDeg : P.sideMaxDeg) * DEG)) return null;
  const gx = b.x - tx * 2 * R, gz = b.z - tz * 2 * R;
  if (Math.abs(gx) > geo.halfW - R * 0.98 || Math.abs(gz) > geo.halfL - R * 0.98) return null;
  let ux = gx - cx, uz = gz - cz;
  const d1 = Math.sqrt(ux * ux + uz * uz);
  if (d1 < 1e-6) return null;
  ux /= d1; uz /= d1;
  const cosCut = ux * tx + uz * tz;
  if (cosCut < Math.cos(P.maxCutDeg * DEG)) return null;
  const gap = 2 * R * P.clearance;
  if (!clearWay(s, b.x, b.z, pa.x, pa.z, gap, id, 0)) return null;
  if (!clearWay(s, cx, cz, gx, gz, gap, id, 0)) return null;
  const score = cosCut * cosIn / (1 + (d1 + d2) / P.lengthScale);
  return { dirX: ux, dirZ: uz, cosCut, d1, d2, score };
}

/**
 * The best pot the player to shoot has from where the cue ball is (0 when none; up to about 1). With the cue ball in
 * hand it counts as very good.
 * @param {Object} s @param {TableGeometry} geo @param {Object} data @param {Object} cfg @param {number} R
 * @returns {number}
 */
export function bestPotScore(s, geo, data, cfg, R) {
  if (s.phase === 'place') return 1;
  if (s.phase !== 'aim') return 0;
  const cue = s.balls[0];
  const ids = legalBalls(s), aims = pocketAims(geo, data);
  let best = 0;
  for (const id of ids) for (const pa of aims) {
    const g = potGeometry(s, geo, cfg, R, cue.x, cue.z, id, pa);
    if (g && g.score > best) best = g.score;
  }
  return best;
}

/**
 * Every pot the player to shoot has from the cue ball, best first (for the checks: is there a clearly open shot?).
 * @param {GameState} state @param {{table:Object, physics:Object}} data @param {Object} cfg
 * @returns {{ball:number, pocket:number, cutDeg:number, d1:number, d2:number, score:number}[]}
 */
export function listPotShots(state, data, cfg) {
  const s = /** @type {any} */ (state);
  const geo = buildTable(data, s.size, s.ballSize), R = geo.ballRadius;
  const cue = s.balls[0], aims = pocketAims(geo, data), out = [];
  if (cue.where !== 'table') return out;
  for (const id of legalBalls(s)) for (let p = 0; p < aims.length; p++) {
    const g = potGeometry(s, geo, cfg, R, cue.x, cue.z, id, aims[p]);
    if (g) out.push({ ball: id, pocket: p, cutDeg: Math.acos(Math.max(-1, Math.min(1, g.cosCut))) / DEG, d1: g.d1, d2: g.d2, score: g.score });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

// ---------------------------------------------------------------------------------------------- the shots it weighs

/** A shoot action straight along (dx, dz), centre ball unless offY is given, the lowest cue angle. */
function shot(dx, dz, speed, offY, k) {
  return { type: 'shoot', dirX: dx, dirZ: dz, speed, offX: 0, offY: offY || 0, elevSin: k.elevSin, elevCos: k.elevCos };
}

/**
 * Turns (dx, dz) by `a` radians (positive turns right, as the game's aim does: from -Z toward +X). Small angles only;
 * a short series instead of Math.sin and Math.cos so every copy of the rules gives the very same numbers.
 * @returns {number[]} [dx, dz]
 */
function turn(dx, dz, a) {
  const a2 = a * a;
  const c = 1 - a2 / 2 + a2 * a2 / 24, sn = a - a * a2 / 6 + a * a2 * a2 / 120;
  // the game's aim: dirX = sin(yaw), dirZ = -cos(yaw); turning right by a adds a to yaw
  const x = dx * c - dz * sn, z = dz * c + dx * sn;
  const l = Math.sqrt(x * x + z * z);
  return [x / l, z / l];
}

/**
 * Adds a choice and its look-aheads: the shot itself, and when `spread` is above 0 the same shot `spread` radians off to
 * each side.
 * @param {BotJob} job @param {ShootAction} a @param {string} kind @param {number} ball @param {number} spread
 */
function addOption(job, a, kind, ball, spread) {
  const option = job.options.length;
  job.options.push({ action: a, kind, total: 0, count: 0, ball });
  job.tasks.push({ action: a, option });
  if (spread > 0) {
    for (const side of [1, -1]) {
      const d = turn(a.dirX, a.dirZ, side * spread);
      job.tasks.push({ action: { ...a, dirX: d[0], dirZ: d[1] }, option });
    }
  }
}

/** The least speed that gets the ball to the pocket (a rough rule of thumb; the look-aheads decide). */
function potSpeed(g, k) {
  const roll = k.muR * k.g;
  const vObj = 1.4 * Math.sqrt(2 * roll * (g.d2 + 0.25));          // the object ball, with some to spare
  const vHit = vObj / (0.975 * Math.max(0.2, g.cosCut));               // the cue ball at the hit
  return vHit * 1.15 + 0.6 * Math.sqrt(2 * roll * g.d1) + 0.1;         // the cue ball off the tip
}

/** The pots to play ahead: the best few by their score, at a couple of speeds, a straight one also with back spin. */
function listPots(job, s, data, cfg, geo, k) {
  const L = cfg.look, R = k.R, cue = s.balls[0];
  const aims = pocketAims(geo, data), found = [];
  for (const id of legalBalls(s)) for (const pa of aims) {
    const g = potGeometry(s, geo, cfg, R, cue.x, cue.z, id, pa);
    if (g) found.push({ g, id });
  }
  found.sort((a, b) => b.g.score - a.g.score);
  const spread = L.spreadDeg * DEG;
  for (let i = 0; i < found.length && i < L.potCandidates; i++) {
    const { g, id } = found[i];
    const v0 = potSpeed(g, k);
    for (const f of L.speedFactors) {
      const v = Math.max(L.minSpeed, Math.min(L.maxPotSpeed, v0 * f));
      addOption(job, shot(g.dirX, g.dirZ, v, 0, k), 'pot', id, spread);
      if (g.cosCut > Math.cos(L.drawMaxCutDeg * DEG)) addOption(job, shot(g.dirX, g.dirZ, v, L.drawOffY, k), 'pot', id, spread);
    }
  }
}

/**
 * Plain legal hits: full ball and half ball to each side on the nearest legal balls it can reach straight. When none can
 * be reached straight: off one cushion at each legal ball.
 */
function listSafeties(job, s, cfg, geo, k) {
  const L = cfg.look, R = k.R, cue = s.balls[0];
  const reach = [];
  for (const id of legalBalls(s)) {
    const b = s.balls[id];
    let ux = b.x - cue.x, uz = b.z - cue.z;
    const d = Math.sqrt(ux * ux + uz * uz);
    if (d < 1e-6) continue;
    ux /= d; uz /= d;
    // the cue ball's centre reaches 2R from the ball's centre, coming straight at it
    if (!clearWay(s, cue.x, cue.z, b.x - ux * 2 * R, b.z - uz * 2 * R, 2 * R * cfg.pots.clearance, id, 0)) continue;
    reach.push({ id, d, ux, uz });
  }
  reach.sort((a, b) => a.d - b.d);
  for (let i = 0; i < reach.length && i < L.safetyBalls; i++) {
    const r = reach[i];
    // half ball: the cue ball's centre line passes R to the side of the ball's centre
    const b = s.balls[r.id];
    const halves = [];
    for (const side of [1, -1]) {
      let hx = b.x - r.uz * R * side - cue.x, hz = b.z + r.ux * R * side - cue.z;
      const hl = Math.sqrt(hx * hx + hz * hz);
      halves.push([hx / hl, hz / hl]);
    }
    for (const v of L.safetySpeeds) {
      addOption(job, shot(r.ux, r.uz, v, 0, k), 'safety', r.id, 0);
      for (const d of halves) addOption(job, shot(d[0], d[1], v, 0, k), 'safety', r.id, 0);
    }
  }
  if (reach.length > 0) return;
  // off one cushion: aim at the ball's mirror image in each of the four lines where the cue ball's centre meets a cushion
  const xw = geo.halfW - geo.noseReach, zl = geo.halfL - geo.noseReach;
  for (const id of legalBalls(s)) {
    const b = s.balls[id];
    const mirrors = [[2 * xw - b.x, b.z], [-2 * xw - b.x, b.z], [b.x, 2 * zl - b.z], [b.x, -2 * zl - b.z]];
    for (const m of mirrors) {
      let ux = m[0] - cue.x, uz = m[1] - cue.z;
      const d = Math.sqrt(ux * ux + uz * uz);
      if (d < 1e-6) continue;
      ux /= d; uz /= d;
      for (const v of L.kickSpeeds) addOption(job, shot(ux, uz, v, 0, k), 'kick', id, 0);
    }
  }
}

/** The last resort: shots evenly round the table at one speed. */
function listSweep(job, s, cfg, k) {
  const n = cfg.look.sweepDirections;
  let d = [0, -1];
  const step = 2 * Math.PI / n;
  for (let i = 0; i < n; i++) {
    addOption(job, shot(d[0], d[1], cfg.look.sweepSpeed, 0, k), 'sweep', -1, 0);
    // turned in small steps so the series stays exact
    for (let j = 0; j < 4; j++) d = turn(d[0], d[1], step / 4);
  }
}

/**
 * The break: hard and square at the front ball of the rack (the ball nearest where the front ball was racked: the foot
 * spot, or item 75, further up the table when the rack had to move up to fit).
 */
function listBreak(job, s, data, cfg, geo, k) {
  const cue = s.balls[0];
  const fz = rackFrontZ(s, data, geo, k);
  let front = -1, best = Infinity;
  for (let i = 1; i < s.balls.length; i++) {
    const b = s.balls[i];
    if (b.where !== 'table') continue;
    const d = (b.x - geo.rackX) * (b.x - geo.rackX) + (b.z - fz) * (b.z - fz);
    if (d < best) { best = d; front = i; }
  }
  if (front < 0) return;
  const b = s.balls[front];
  let ux = b.x - cue.x, uz = b.z - cue.z;
  const d = Math.sqrt(ux * ux + uz * uz);
  ux /= d; uz /= d;
  const spread = cfg.error.breakAimDeg * DEG;
  for (const offY of cfg.breakShot.offYs) addOption(job, shot(ux, uz, cfg.breakShot.speed, offY, k), 'break', front, spread);
}

// ---------------------------------------------------------------------------------------------- judging and choosing

/**
 * The score of one look-ahead, from the computer player's side.
 * @param {Object} st  the state after the shot (at rest)
 * @param {Object[]} events  the referee's events of the shot
 * @param {number} me
 * @returns {number}
 */
function judge(st, events, me, data, cfg, geo, k) {
  const S = cfg.score;
  for (const e of events) if (e.type === 'gameOver') return e.winner === me ? S.win : S.lose;
  for (const e of events) if (e.type === 'rerack') return S.pass;
  for (const e of events) if (e.type === 'foul') return S.foul;
  const next = bestPotScore(st, geo, data, cfg, k.R);
  if (st.turn === me) return S.keep + S.position * next;
  return S.pass - S.leave * next;
}

/** All look-aheads are done (or the cap is reached): the best choice on average, played with the computer's own error. */
function finish(job, cfg, k) {
  let best = -1, bestValue = -Infinity;
  for (let i = 0; i < job.options.length; i++) {
    const o = job.options[i];
    if (o.count === 0) continue;
    const v = o.total / o.count;
    if (v > bestValue) { bestValue = v; best = i; }
  }
  if (best < 0) best = 0;
  const opt = job.options[best];
  const a = opt ? opt.action : shot(0, -1, cfg.look.sweepSpeed, 0, k);
  const E = cfg.error;
  const aimSd = (opt && opt.kind === 'break' ? E.breakAimDeg : E.aimDeg) * DEG;
  let seed = job.seed;
  let r = gauss(seed); seed = r.seed;
  const d = turn(a.dirX, a.dirZ, r.value * aimSd);
  r = gauss(seed); seed = r.seed;
  const speed = Math.max(0.05, Math.min(k.maxShotSpeed, a.speed * (1 + r.value * E.speedShare)));
  job.seed = seed;
  job.result = { ...a, dirX: d[0], dirZ: d[1], speed };
  job.chosen = { kind: opt ? opt.kind : 'none', ball: opt ? opt.ball : -1, value: bestValue, options: job.options.length, sims: job.sims, ticks: job.ticksUsed };
  job.done = true;
}

/**
 * A value of a bell curve (mean 0, spread 1) from the computer's generator: the sum of four even draws, scaled. No log or
 * trig, so every copy gives the very same numbers.
 * @param {number} seed
 * @returns {{value:number, seed:number}}
 */
function gauss(seed) {
  let s = seed, sum = 0;
  for (let i = 0; i < 4; i++) { const r = nextRandom(s); s = r.seed; sum += r.value; }
  return { value: (sum - 2) * 1.7320508075688772, seed: s };
}

/**
 * The computer's own generator for this decision, made from the state (its seed, tick, shot count and player). The
 * state's generator is not drawn from.
 * @param {Object} s
 * @returns {number}
 */
function botSeed(s) {
  let h = (s.seed ^ 0x5bd1e995) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul((s.tick | 0) + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39) ^ Math.imul((s.shots | 0) + 3, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x1b873593) ^ Math.imul((s.turn | 0) + 7, 0xc2b2ae3d);
  return h | 0;
}

// ---------------------------------------------------------------------------------------------- the cue ball in hand

/**
 * Where the computer puts the cue ball: for the break on the line in the middle; else a little behind the ghost ball of
 * its best pot, straight in or turned a little; else the best place of a grid over the allowed area. Always a place the
 * rules take (canPlaceCue).
 * @returns {Action}
 */
function choosePlace(s, data, cfg, geo, k) {
  const C = cfg.place, R = k.R;
  const ok = (x, z) => canPlaceCue(s, data, x, z);
  if (s.breakShot) {
    const x = C.breakX * geo.halfW, z0 = geo.lineZ + C.breakBack;
    for (let i = 0; i < 40; i++) {
      const z = z0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * R;
      if (z >= geo.lineZ && ok(x, z)) return { type: 'place', x, z };
    }
  }
  const aims = pocketAims(geo, data), ids = legalBalls(s);
  let best = null, bestScore = -1;
  const tryAt = (x, z, score) => { if (score > bestScore && ok(x, z)) { best = { x, z }; bestScore = score; } };
  // behind the ghost ball of each pot
  for (const id of ids) for (const pa of aims) {
    const b = s.balls[id];
    let tx = pa.x - b.x, tz = pa.z - b.z;
    const d2 = Math.sqrt(tx * tx + tz * tz);
    if (d2 < 1e-6) continue;
    tx /= d2; tz /= d2;
    const gx = b.x - tx * 2 * R, gz = b.z - tz * 2 * R;
    for (const dist of C.distances) for (const side of [0, 1, -1]) {
      const d = side === 0 ? [tx, tz] : turn(tx, tz, side * C.angleDeg * DEG);
      const x = gx - d[0] * dist, z = gz - d[1] * dist;
      if (Math.abs(x) > geo.halfW - R || Math.abs(z) > geo.halfL - R) continue;
      const g = potGeometry(s, geo, cfg, R, x, z, id, pa);
      if (g) tryAt(x, z, g.score);
    }
  }
  if (best) return { type: 'place', x: best.x, z: best.z };
  // a grid over the area the rules allow: the place with the best pot, else one with any legal ball in reach
  const zMin = s.placeBehindLine ? geo.lineZ : -geo.halfL + 2 * R, zMax = geo.halfL - 2 * R;
  const xMax = geo.halfW - 2 * R;
  let reachBest = null;
  for (let i = 0; i < C.gridX; i++) for (let j = 0; j < C.gridZ; j++) {
    const x = -xMax + 2 * xMax * (i + 0.5) / C.gridX, z = zMin + (zMax - zMin) * (j + 0.5) / C.gridZ;
    if (!ok(x, z)) continue;
    let sc = 0;
    for (const id of ids) for (const pa of aims) { const g = potGeometry(s, geo, cfg, R, x, z, id, pa); if (g && g.score > sc) sc = g.score; }
    if (sc > 0) tryAt(x, z, sc);
    else if (!reachBest) for (const id of ids) {
      const b = s.balls[id];
      if (clearWay(s, x, z, b.x, b.z, 2 * R, id, 0)) { reachBest = { x, z }; break; }
    }
  }
  if (best) return { type: 'place', x: best.x, z: best.z };
  if (reachBest) return { type: 'place', x: reachBest.x, z: reachBest.z };
  // anywhere the rules take, searched from the line outward
  for (let j = 0; j < 60; j++) for (let i = 0; i < 21; i++) {
    const x = (i - 10) / 10 * xMax, z = zMin + j * (zMax - zMin) / 59;
    if (ok(x, z)) return { type: 'place', x, z };
  }
  return { type: 'place', x: 0, z: geo.lineZ + 0.1 };
}
