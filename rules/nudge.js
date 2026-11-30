// The nudge (HANDOFF item 41): a joke button that shoves the table a little, like a pinball table.
// Plain data in, plain data out. No randomness: the player chooses the way with W A S D (the input and view
// turn the key into one of the four table directions; the rules only check it is one of them).
//
// The setting lives in the state as `state.nudge`, an object that is there only while the nudge is on
// (practice: the table's own button, through the 'nudgeSetting' action; a match: the host's lobby setting,
// given to createGame as opts.nudge). A state without it (every game and saved match from before item 41)
// has the nudge off, and hashes exactly as before.
//
// One nudge per player per shot (item 86): every player at the table (the shooter and the waiting players alike)
// has one nudge for each shot. It comes back the moment the next shot is struck (newShotNudges, called where a
// shot starts). A second nudge by the same player in the same shot does nothing. The record is state.nudge.used,
// one 0 or 1 per player. A state saved before item 86 has state.nudge.next (the old waits between nudges) and no
// `used`: it counts as "nobody has nudged yet in this shot", and the first nudge or shot turns it into the new shape.
//
// Direction convention: the action's and the event's dirX, dirZ is the way the BALLS are kicked, relative to the
// table (one of +X, -X, +Z, -Z): the way the key points on the screen. Physically the table was shoved the other
// way and the balls stayed behind by inertia; the view jerks the table that other way (data/controls.json).

import { random } from './rng.js';

/** @typedef {import('./types.js').GameState} GameState */
/** @typedef {import('./types.js').GameEvent} GameEvent */

/**
 * The nudge numbers from data/physics.json (with a safe fallback if the data file lacks them).
 * @param {{physics:Object}} data
 * @returns {{kickSpeed:number, minShare:number, spreadDeg:number}}
 */
export function nudgeConst(data) {
  const n = data.physics.nudge || {};
  return {
    kickSpeed: typeof n.kickSpeed === 'number' ? n.kickSpeed : 0.105,
    // item 87: the shortest slide as a share of the full one (0 to 1; 1 = every ball the same, as before item 87),
    // and how many degrees a ball's way may differ from the nudge's (0 = none)
    minShare: typeof n.minShare === 'number' ? Math.max(0, Math.min(1, n.minShare)) : 1,
    spreadDeg: typeof n.spreadDeg === 'number' ? Math.max(0, Math.min(45, n.spreadDeg)) : 0,
  };
}

/**
 * A fresh nudge record for a game with the nudge on: nobody has nudged yet.
 * @param {number} [count]  how many players: 2 (the default, also practice), or 3 or 4 on the big table (item 42)
 * @returns {import('./types.js').NudgeState}
 */
export function newNudge(count) {
  const used = [0, 0];
  for (let i = 2; i < (count || 2); i++) used.push(0);
  return { used };
}

/**
 * How many players the nudge record covers (a record from before item 86 has `next` instead of `used`).
 * @param {*} n  state.nudge
 * @returns {number}
 */
export function nudgeCount(n) {
  if (n && n.used) return n.used.length;
  if (n && n.next) return n.next.length;
  return 2;
}

/**
 * Whether player `i` has used their nudge in the shot in play (a missing record: nobody has).
 * @param {*} n  state.nudge @param {number} i
 * @returns {boolean}
 */
export function nudgeUsed(n, i) {
  return !!(n && n.used && n.used[i] === 1);
}

/**
 * Brings a record from before item 86 (`next`, no `used`) into the new shape: nobody has nudged yet.
 * @param {*} n  state.nudge (present)
 */
function upgrade(n) {
  if (n.used) return;
  const used = [];
  for (let i = 0; i < nudgeCount(n); i++) used.push(0);
  n.used = used;
  delete n.next;
}

/**
 * A new shot was struck: every player has their nudge back. Does nothing while the nudge is off.
 * @param {GameState} state
 */
export function newShotNudges(state) {
  const n = /** @type {any} */ (state).nudge;
  if (!n) return;
  upgrade(n);
  for (let i = 0; i < n.used.length; i++) n.used[i] = 0;
}

/**
 * The player number of a nudge, or -1 when it is not one of this game's players (0 or 1; on the big table 0 to
 * players - 1).
 * @param {GameState} state @param {*} by
 * @returns {number}
 */
function nudger(state, by) {
  const count = nudgeCount(/** @type {any} */ (state).nudge);
  return typeof by === 'number' && by >= 0 && by < count && Math.floor(by) === by ? by : -1;
}

/**
 * True when (dx, dz) is exactly one of the four table directions +X, -X, +Z, -Z.
 * @param {*} dx @param {*} dz
 * @returns {boolean}
 */
export function isNudgeDir(dx, dz) {
  return (dx === 1 || dx === -1) && dz === 0 || (dz === 1 || dz === -1) && dx === 0;
}

/**
 * Whether player `by` may nudge now: the nudge is on, a shot is in play (phase 'rolling'), the player is
 * 0 or 1 (on the big table, item 42: 0 to players - 1; always 0 in practice), and that player has not nudged yet
 * in this shot (item 86).
 * @param {GameState} state @param {number} by
 * @returns {boolean}
 */
export function canNudge(state, by) {
  const n = /** @type {any} */ (state).nudge;
  if (!n || state.phase !== 'rolling') return false;
  // item 84: Tournament Rules have no nudge (createGame never gives such a game the record; this holds for a state
  // that got one anyway)
  const st = /** @type {any} */ (state).settings;
  if (state.mode === 'match' && st && st.rules === 'tournament') return false;
  if (nudger(state, by) < 0) return false;
  if (state.mode !== 'match' && by !== 0) return false;
  return !nudgeUsed(n, by);
}

/**
 * The 'nudge' action: if allowed and the direction is one of the four, every ball on the table gets a small
 * kick that way (moving or at rest, no spin), and that player's nudge for this shot is used. Anything else is
 * ignored and changes nothing.
 * @param {GameState} state @param {{physics:Object}} data
 * @param {{type:'nudge', by:number, dirX:number, dirZ:number}} a @param {GameEvent[]} events
 */
export function applyNudge(state, data, a, events) {
  const by = nudger(state, a.by);
  if (!isNudgeDir(a.dirX, a.dirZ) || !canNudge(state, by)) return;
  const c = nudgeConst(data);
  const n = /** @type {any} */ (state).nudge;
  const dx = a.dirX, dz = a.dirZ;
  upgrade(n);
  n.used[by] = 1;
  for (let j = 0; j < state.balls.length; j++) {
    const b = state.balls[j];
    if (b.where !== 'table') continue;
    // item 87: each ball gets its own kick, so they do not all slide the same distance in step. kickSpeed is the
    // MOST a ball gets (today's kick); a ball at rest slides between minShare of the full distance and all of it
    // (distance goes with the square of the speed, so the speed's share is the square root), up to spreadDeg off
    // the nudge's way. Two draws per ball from the state's seeded generator, in ball order: the same on every PC
    // and in every replay.
    const share = c.minShare + (1 - c.minShare) * random(state);
    const speed = c.kickSpeed * Math.sqrt(share);
    const turn = (random(state) * 2 - 1) * c.spreadDeg * Math.PI / 180, cs = Math.cos(turn), sn = Math.sin(turn);
    b.vx += (dx * cs - dz * sn) * speed;
    b.vz += (dx * sn + dz * cs) * speed;
    b.moving = true;
  }
  events.push({ type: 'nudge', player: by, dirX: dx, dirZ: dz, speed: c.kickSpeed });
}

/**
 * The practice table's on/off button ('nudgeSetting' action). Practice only (a match keeps the host's setting).
 * Switching it on starts with the nudge unused.
 * @param {GameState} state @param {{type:'nudgeSetting', on:boolean}} a
 */
export function applyNudgeSetting(state, a) {
  if (state.mode === 'match') return;
  const s = /** @type {any} */ (state);
  if (a.on === true) { if (!s.nudge) s.nudge = newNudge(); }
  else if (a.on === false) delete s.nudge;
}
