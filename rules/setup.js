// A new game: the 8-ball rack and the cue ball on the line. No trig.

import { buildTable, ballScale } from './table.js';
import { getConst } from './physics.js';
import { random } from './rng.js';
import { newNudge } from './nudge.js';

/** @typedef {import('./types.js').Ball} Ball */
/** @typedef {import('./types.js').GameState} GameState */

/**
 * A ball at rest on the felt, facing the default way.
 * @param {number} id @param {number} x @param {number} y @param {number} z
 * @returns {Ball}
 */
export function makeBall(id, x, y, z) {
  /** @type {'cue'|'solid'|'stripe'|'eight'|'spots'|'checker'} */
  let kind = 'solid';
  if (id === 0) kind = 'cue'; else if (id === 8) kind = 'eight';
  else if (id >= 23) kind = 'checker';      // item 42, the big table: 23 to 29
  else if (id >= 16) kind = 'spots';        // item 42, the big table: 16 to 22 (white spots)
  else if (id > 8) kind = 'stripe';
  return {
    id, kind, where: 'table', pocket: -1,
    x, y, z, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
    qx: 0, qy: 0, qz: 0, qw: 1,
    moving: false,
  };
}

/**
 * Makes a new game: standard 8-ball triangle, front ball on the rack spot, apex toward the break end,
 * 8 in the middle, one solid and one stripe in the back corners, the rest placed by the seeded generator.
 * Practice: the cue ball sits on the head spot, phase 'aim'.
 * Match (opts.mode 'match'): the extra MatchState fields; the breaker (opts.breaker, or a coin flip from the
 * seeded generator, drawn after the rack) has the cue ball in hand behind the line.
 * The nudge (item 41): opts.nudge exactly true gives the state its `nudge` record (both modes); otherwise the
 * state has none and the nudge is off.
 * Balls shot off the table go back on (item 46): opts.ballsBack exactly true gives the state `ballsBack: true` (both
 * modes); otherwise the state has no such field and balls that leave the table stay off, as before item 46.
 * The big table (item 42, rules/party.js): opts.players 3 or 4 gives a rack of 22 or 29 balls (four kinds of ball);
 * a match with 3 or 4 players, or any match on the 12-foot table (then 2 players by default), plays by the big
 * table's rules and has the extra fields `players` and `order` (see types.js, PartyState). A practice game with
 * opts.players 3 or 4 only gets the bigger rack and the `players` field. Every other game has neither field and is
 * made, plays and hashes exactly as before item 42. Item 75: 3 or 4 players on every table size; a rack that would
 * not fit between the foot spot and the end cushion moves up the table (rackApexZ), every other rack is unchanged.
 * Smaller balls (item 62): opts.ballSize 'small' or 'tiny' (any ball size in data/table.json ball.sizes other than
 * the normal one) gives the state `ballSize`, and the whole game is played with balls that size. Any other value,
 * or none, is the normal ball: the state has no such field and is made, plays and hashes exactly as before item 62.
 * @param {{table:Object, physics:Object}} data
 * The rule set (item 84): a match with opts.rules 'bar' or 'tournament' plays by Bar Rules or Tournament Rules
 * (state.settings.rules, see matchSettings); Tournament Rules have no nudge. Without opts.rules the old two settings
 * foulRule and noHitFoul are used, exactly as before item 84.
 * @param {{size?:string, seed?:number, mode?:'practice'|'match', rules?:'bar'|'tournament', foulRule?:'anywhere'|'behindLine', noHitFoul?:boolean, nudge?:boolean, ballsBack?:boolean, breaker?:number, players?:number, order?:number[], ballSize?:string}} opts
 * @returns {GameState}
 */
export function createGame(data, opts) {
  const o = opts || {};
  const size = o.size ? String(o.size) : String(data.table.defaultSize);
  /** @type {GameState} */
  const state = {
    tick: 0, mode: 'practice', size,
    seed: (typeof o.seed === 'number' ? o.seed : 1) | 0,
    phase: 'aim', balls: [], shots: 0,
  };
  if (ballScale(data, o.ballSize) !== 1) /** @type {any} */ (state).ballSize = o.ballSize;
  const geo = buildTable(data, size, state.ballSize);
  const k = getConst(data, state.ballSize);
  const players = o.players === 3 || o.players === 4 ? o.players : 2;
  const party = o.mode === 'match' && (players > 2 || size === BIG_SIZE);
  if (players > 2) /** @type {any} */ (state).players = players;
  state.balls = rackFor(state, data, geo, k);
  if (party) setUpParty(state, o, players);
  else if (o.mode === 'match') setUpMatch(state, o);
  // item 84: a match with Tournament Rules has no nudge, whatever opts.nudge says
  if (o.nudge === true && !(o.mode === 'match' && o.rules === 'tournament')) /** @type {any} */ (state).nudge = newNudge(party ? players : 2);
  if (o.ballsBack === true) /** @type {any} */ (state).ballsBack = true;
  return state;
}

/**
 * The table size whose matches always play by the big table's rules (item 42), also with 2 players. Since item 75 any
 * table takes 3 or 4 players; this size only keeps its 2 player games on those rules (as they always were).
 */
export const BIG_SIZE = '12';

/**
 * A new rack for this state: the big rack (22 or 29 balls) when the state has 3 or 4 players, else the 15-ball triangle.
 * @param {GameState} state @param {{table:Object}} data
 * @param {import('./types.js').TableGeometry} geo @param {import('./physics.js').PhysicsConst} k
 * @returns {Ball[]}
 */
export function rackFor(state, data, geo, k) {
  const n = /** @type {any} */ (state).players;
  if (n === 3 || n === 4) return makeBigRack(state, data, geo, k, n);
  return makeRack(state, geo, k, data);
}

/**
 * The extra fields of a big table match (item 42), and the cue ball in hand for the breaker. The turn order is
 * opts.order when it lists every player once; otherwise it is drawn by the seeded generator (after the rack). The
 * breaker is opts.breaker when it is one of the players (a rematch: the winner), else the first in the order.
 * @param {Object} state  a fresh GameState with its rack (mutated into a PartyState)
 * @param {{rules?:string, foulRule?:string, noHitFoul?:boolean, breaker?:number, order?:number[]}} o
 * @param {number} n  2, 3 or 4 players
 */
function setUpParty(state, o, n) {
  const s = /** @type {any} */ (state);
  s.mode = 'match';
  s.settings = matchSettings(o);   // item 84: the rule set, or the old two settings
  s.players = n;
  let order = [];
  if (isOrder(o.order, n)) order = o.order.slice();
  else {
    for (let i = 0; i < n; i++) order.push(i);
    for (let i = n - 1; i > 0; i--) {                    // seeded Fisher-Yates shuffle
      const j = Math.floor(random(state) * (i + 1));
      const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
  }
  s.order = order;
  let breaker = order[0];
  if (typeof o.breaker === 'number' && o.breaker >= 0 && o.breaker < n && Math.floor(o.breaker) === o.breaker) breaker = o.breaker;
  s.breaker = breaker;
  s.turn = breaker;
  s.breakShot = true;
  s.groups = [];
  for (let i = 0; i < n; i++) s.groups.push('open');
  s.placeBehindLine = true;
  s.winner = -1;
  s.overReason = '';
  s.lastFoul = '';
  s.shot = emptyShot();
  s.phase = 'place';
  putCueInHand(state.balls[0]);
}

/**
 * True when `order` lists each player 0 to n - 1 exactly once.
 * @param {*} order @param {number} n
 * @returns {boolean}
 */
function isOrder(order, n) {
  if (!Array.isArray(order) || order.length !== n) return false;
  for (let p = 0; p < n; p++) {
    let count = 0;
    for (let i = 0; i < n; i++) if (order[i] === p) count++;
    if (count !== 1) return false;
  }
  return true;
}

/**
 * Item 46: puts the numbered balls that left the table back on, in number order: each on the foot spot, or the nearest
 * free place behind it (toward the rack end's cushion, -Z), tried every `step` metres; if that whole line is taken, the
 * nearest free place in front of the spot. A place is free when no ball on the table is closer than two radii.
 * @param {GameState} state
 * @param {import('./types.js').TableGeometry} geo
 * @param {import('./physics.js').PhysicsConst} k
 * @param {number[]} ids   the balls to put back (the cue ball is never among them)
 * @param {number} step
 */
export function spotBalls(state, geo, k, ids, step) {
  const R = k.R, x = geo.rackX, z0 = geo.rackZ, d2 = 4 * R * R;
  const sorted = ids.slice().sort((a, b) => a - b);
  for (let n = 0; n < sorted.length; n++) {
    const b = state.balls[sorted[n]];
    if (!b || b.id === 0 || b.where === 'table') continue;
    /** @param {number} z */
    const free = z => {
      for (let i = 0; i < state.balls.length; i++) {
        const o = state.balls[i];
        if (o === b || o.where !== 'table') continue;
        const dx = o.x - x, dz = o.z - z;
        if (dx * dx + dz * dz < d2) return false;
      }
      return true;
    };
    let z = z0, found = false;
    for (let i = 0; !found && z0 - i * step >= -geo.halfL + R; i++) if (free(z0 - i * step)) { z = z0 - i * step; found = true; }
    for (let i = 1; !found && z0 + i * step <= geo.halfL - R; i++) if (free(z0 + i * step)) { z = z0 + i * step; found = true; }
    b.where = 'table'; b.pocket = -1;
    b.x = x; b.y = R; b.z = z;
    b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
    b.moving = false;
  }
}

/**
 * Item 84: the two rule sets the host chooses between, 'bar' (Bar Rules) and 'tournament' (Tournament Rules).
 * @param {*} r
 * @returns {boolean}
 */
export function isRuleSet(r) { return r === 'bar' || r === 'tournament'; }

/**
 * A match's state.settings from the createGame opts. Item 84: with opts.rules 'bar' or 'tournament' the settings
 * carry `rules`, and foulRule and noHitFoul are what that rule set means (Bar: anywhere, no; Tournament: behind the
 * line, yes), so anything that reads them still gets the right answer. Without opts.rules (every game, test and kept
 * match from before item 84) the settings are the old two, exactly as before, and the state hashes as before.
 * @param {{rules?:string, foulRule?:string, noHitFoul?:boolean}} o
 * @returns {{foulRule:string, noHitFoul:boolean, rules?:string}}
 */
export function matchSettings(o) {
  if (isRuleSet(o.rules)) {
    const t = o.rules === 'tournament';
    return { foulRule: t ? 'behindLine' : 'anywhere', noHitFoul: t, rules: o.rules };
  }
  return { foulRule: o.foulRule === 'behindLine' ? 'behindLine' : 'anywhere', noHitFoul: o.noHitFoul === true };
}

/**
 * Item 84: what the match's rule set says about fouls, from state.settings.
 * - rules 'bar' (Bar Rules): only a scratch and the cue ball leaving the table are fouls; after a foul the cue ball
 *   goes anywhere.
 * - rules 'tournament' (Tournament Rules): every foul (as noHitFoul on); after a foul the cue ball goes behind the line.
 * - no `rules` (every game, test and kept match from before item 84): the old two settings, foulRule and noHitFoul,
 *   exactly as before.
 * @param {{rules?:string, foulRule?:string, noHitFoul?:boolean}} settings
 * @returns {{bar:boolean, noHitFoul:boolean, behindLine:boolean}}
 */
export function foulRules(settings) {
  const s = settings || {};
  if (s.rules === 'bar') return { bar: true, noHitFoul: false, behindLine: false };
  if (s.rules === 'tournament') return { bar: false, noHitFoul: true, behindLine: true };
  return { bar: false, noHitFoul: s.noHitFoul === true, behindLine: s.foulRule === 'behindLine' };
}

/**
 * The extra fields of a match, and the cue ball in hand for the breaker.
 * @param {Object} state  a fresh GameState (mutated into a MatchState)
 * @param {{rules?:string, foulRule?:string, noHitFoul?:boolean, breaker?:number}} o
 */
function setUpMatch(state, o) {
  const s = /** @type {any} */ (state);
  s.mode = 'match';
  s.settings = matchSettings(o);   // item 84: the rule set, or the old two settings
  let breaker = 0;
  if (o.breaker === 0 || o.breaker === 1) breaker = o.breaker;
  else breaker = random(state) < 0.5 ? 0 : 1;
  s.breaker = breaker;
  s.turn = breaker;
  s.breakShot = true;
  s.groups = ['open', 'open'];
  s.placeBehindLine = true;
  s.winner = -1;
  s.overReason = '';
  s.lastFoul = '';
  s.shot = emptyShot();
  s.phase = 'place';
  putCueInHand(state.balls[0]);
}

/**
 * What a shot has done so far, before it starts. `target` is extra: what the shooter had to hit first
 * when the shot was played; `pottedPockets` is extra: the pocket of each ball in `potted`.
 * @returns {{firstHit:number, cushionAfterHit:boolean, potted:number[], pottedPockets:number[], off:number[], cuePotted:boolean, cueOff:boolean, target:string}}
 */
export function emptyShot() {
  return { firstHit: -1, cushionAfterHit: false, potted: [], pottedPockets: [], off: [], cuePotted: false, cueOff: false, target: '' };
}

/**
 * Takes the cue ball off the table into the player's hand. Where it is stays as a hint for the view.
 * A ball that dropped keeps its pocket; one taken up from the table counts as 'potted' with pocket -1.
 * @param {Ball} cue
 */
export function putCueInHand(cue) {
  if (cue.where === 'table') { cue.where = 'potted'; cue.pocket = -1; }
  cue.vx = 0; cue.vy = 0; cue.vz = 0; cue.wx = 0; cue.wy = 0; cue.wz = 0;
  cue.moving = false;
}

/**
 * All 16 balls for a new rack: the triangle as described at createGame, the cue ball on the head spot.
 * Draws from the state's seeded generator. Item 75: with `data` the rack moves up the table when it would not fit
 * (rackApexZ); every 15-ball rack of today's tables and ball sizes fits, so it stays on the foot spot.
 * @param {{seed:number}} state
 * @param {import('./types.js').TableGeometry} geo
 * @param {import('./physics.js').PhysicsConst} k
 * @param {{table:Object}} [data]
 * @returns {Ball[]}
 */
export function makeRack(state, geo, k, data) {
  const R = k.R;
  // Slots of the triangle: row i (0 = apex at the front) has i + 1 balls.
  const slots = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j <= i; j++) slots.push([i, j]);
  const EIGHT = 4, BACK_LEFT = 10, BACK_RIGHT = 14;   // indexes into slots
  /** @type {number[]} ball id per slot */
  const order = [];
  for (let s = 0; s < 15; s++) order.push(0);
  order[EIGHT] = 8;

  const solids = [1, 2, 3, 4, 5, 6, 7], stripes = [9, 10, 11, 12, 13, 14, 15];
  const solid = solids.splice(Math.floor(random(state) * solids.length), 1)[0];
  const stripe = stripes.splice(Math.floor(random(state) * stripes.length), 1)[0];
  if (random(state) < 0.5) { order[BACK_LEFT] = solid; order[BACK_RIGHT] = stripe; }
  else { order[BACK_LEFT] = stripe; order[BACK_RIGHT] = solid; }
  const rest = solids.concat(stripes);
  for (let i = rest.length - 1; i > 0; i--) {          // seeded Fisher-Yates shuffle
    const j = Math.floor(random(state) * (i + 1));
    const tmp = rest[i]; rest[i] = rest[j]; rest[j] = tmp;
  }
  let next = 0;
  for (let s = 0; s < 15; s++) if (order[s] === 0) order[s] = rest[next++];

  const balls = [];
  for (let id = 0; id < 16; id++) balls.push(makeBall(id, 0, R, 0));
  balls[0].z = geo.lineZ;

  const step = 2 * R + k.rackGap;
  const rowStep = step * Math.sqrt(3) / 2;
  const apexZ = rackApexZ(data, geo, k, 4 * rowStep);   // item 75: the foot spot, unless the rack must move up to fit
  for (let s = 0; s < 15; s++) {
    const i = slots[s][0], j = slots[s][1];
    const b = balls[order[s]];
    b.x = geo.rackX + (j - i / 2) * step + (random(state) * 2 - 1) * k.rackJitter;
    b.z = apexZ - i * rowStep + (random(state) * 2 - 1) * k.rackJitter;
  }
  return balls;
}

/**
 * Item 75: where the front ball of a rack sits (z, before its jitter). That is the foot spot (geo.rackZ, the very same
 * number, so every rack that fits is made exactly as before item 75), unless the back of the rack would then come
 * nearer than data/table.json spots.rackMargin to the end cushion's nose (-geo.halfL). Then the rack moves up the
 * table (toward +Z, the line) just far enough to leave that margin behind its back ball, its jitter included.
 * Without data (or without the margin in it) the rack is never moved.
 * @param {{table:Object}|undefined} data
 * @param {import('./types.js').TableGeometry} geo
 * @param {import('./physics.js').PhysicsConst} k
 * @param {number} depth  how far the back row's centres are behind the front ball's centre (metres, along -Z)
 * @returns {number}
 */
export function rackApexZ(data, geo, k, depth) {
  const margin = data && data.table && data.table.spots ? data.table.spots.rackMargin : undefined;
  if (typeof margin !== 'number' || !(margin >= 0)) return geo.rackZ;
  const need = -geo.halfL + margin + k.R + k.rackJitter + depth;
  return geo.rackZ < need ? need : geo.rackZ;
}

/**
 * Item 75: where the front ball of this game's rack sits, as the rack is made (see rackApexZ): the foot spot unless
 * the rack had to move up the table to fit. Used by the computer player's break.
 * @param {GameState} state @param {{table:Object}} data
 * @param {import('./types.js').TableGeometry} geo @param {import('./physics.js').PhysicsConst} k
 * @returns {number}
 */
export function rackFrontZ(state, data, geo, k) {
  const n = /** @type {any} */ (state).players;
  const step = 2 * k.R + k.rackGap;
  if (n === 3 || n === 4) {
    const slots = bigRackSlots(data.table.racks[String(n === 4 ? 29 : 22)], step);
    let depth = 0;
    for (let s = 0; s < slots.length; s++) if (slots[s].z > depth) depth = slots[s].z;
    return rackApexZ(data, geo, k, depth);
  }
  return rackApexZ(data, geo, k, 4 * (step * Math.sqrt(3) / 2));
}

/**
 * The slots of a big rack (item 42), before any jitter: x across and z along the table (both from the apex, z
 * growing toward the rack end), the rows as data/table.json racks gives them.
 * @param {number[]} rows  balls per row, from the apex
 * @param {number} step    centre to centre of two neighbours
 * @returns {{x:number, z:number}[]}
 */
export function bigRackSlots(rows, step) {
  const rowStep = step * Math.sqrt(3) / 2;
  const slots = [];
  let z = 0;
  for (let r = 0; r < rows.length; r++) {
    if (r > 0) z += rows[r] % 2 !== rows[r - 1] % 2 ? rowStep : step;
    for (let j = 0; j < rows[r]; j++) slots.push({ x: (j - (rows[r] - 1) / 2) * step, z });
  }
  return slots;
}

/**
 * How many pairs of touching neighbours in the rack are of the same kind (the 8 counts as no kind).
 * @param {number[][]} pairs  slot index pairs that touch
 * @param {string[]} kindAt   the kind of the ball in each slot
 * @returns {number}
 */
export function sameKindPairs(pairs, kindAt) {
  let n = 0;
  for (let i = 0; i < pairs.length; i++) {
    const a = kindAt[pairs[i][0]], b = kindAt[pairs[i][1]];
    if (a === b && a !== 'eight') n++;
  }
  return n;
}

/**
 * The big rack (item 42) for 3 or 4 players: 22 or 29 balls in the rows of data/table.json racks, the apex on the
 * foot spot (item 75: moved up the table when the rack would not fit, see rackApexZ). The 8 goes in the slot nearest the middle of the rack (the first such slot when two are as near). The
 * other balls are shuffled by the seeded generator, then `spreadTries` times two of them are drawn and swapped when
 * that does not give more touching pairs of the same kind, so no kind is bunched together. Then each ball gets the
 * same small seeded jitter as the triangle. The cue ball is on the head spot. Ball ids 0 to 22 (3 players) or 0 to
 * 29 (4 players), index equals id.
 * @param {{seed:number}} state
 * @param {{table:Object}} data
 * @param {import('./types.js').TableGeometry} geo
 * @param {import('./physics.js').PhysicsConst} k
 * @param {number} players  3 or 4
 * @returns {Ball[]}
 */
export function makeBigRack(state, data, geo, k, players) {
  const R = k.R;
  const count = players === 4 ? 29 : 22;
  const racks = data.table.racks;
  const rows = racks[String(count)];
  const step = 2 * R + k.rackGap;
  const slots = bigRackSlots(rows, step);
  // the slot nearest the middle takes the 8
  let mx = 0, mz = 0;
  for (let s = 0; s < slots.length; s++) { mx += slots[s].x; mz += slots[s].z; }
  mx /= slots.length; mz /= slots.length;
  let eightSlot = 0, best = Infinity;
  for (let s = 0; s < slots.length; s++) {
    const dx = slots[s].x - mx, dz = slots[s].z - mz, d = dx * dx + dz * dz;
    if (d < best - 1e-12) { best = d; eightSlot = s; }
  }
  // the touching neighbours
  const pairs = [];
  for (let a = 0; a < slots.length; a++) for (let b = a + 1; b < slots.length; b++) {
    const dx = slots[a].x - slots[b].x, dz = slots[a].z - slots[b].z;
    if (dx * dx + dz * dz < step * step * 1.0201) pairs.push([a, b]);
  }
  // the other balls, shuffled
  const rest = [];
  for (let id = 1; id <= count; id++) if (id !== 8) rest.push(id);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random(state) * (i + 1));
    const tmp = rest[i]; rest[i] = rest[j]; rest[j] = tmp;
  }
  /** @type {number[]} ball id per slot */
  const order = [];
  let next = 0;
  for (let s = 0; s < slots.length; s++) order.push(s === eightSlot ? 8 : rest[next++]);
  const kindAt = [];
  for (let s = 0; s < slots.length; s++) kindAt.push(makeBall(order[s], 0, 0, 0).kind);
  // spread the kinds: swap a ball that touches one of its own kind with another drawn at random, and keep the swap
  // when it does not make the rack worse
  let cost = sameKindPairs(pairs, kindAt);
  const tries = typeof racks.spreadTries === 'number' ? racks.spreadTries : 600;
  for (let t = 0; t < tries && cost > 0; t++) {
    const bunched = [];
    for (let i = 0; i < pairs.length; i++) {
      const p0 = pairs[i][0], p1 = pairs[i][1];
      if (kindAt[p0] === kindAt[p1] && kindAt[p0] !== 'eight') bunched.push(p0, p1);
    }
    const a = bunched[Math.floor(random(state) * bunched.length)], b = Math.floor(random(state) * slots.length);
    if (a === eightSlot || b === eightSlot || kindAt[a] === kindAt[b]) continue;
    let ka = kindAt[a]; kindAt[a] = kindAt[b]; kindAt[b] = ka;
    const c = sameKindPairs(pairs, kindAt);
    if (c <= cost) { cost = c; const id = order[a]; order[a] = order[b]; order[b] = id; }
    else { ka = kindAt[a]; kindAt[a] = kindAt[b]; kindAt[b] = ka; }
  }

  const balls = [];
  for (let id = 0; id <= count; id++) balls.push(makeBall(id, 0, R, 0));
  balls[0].z = geo.lineZ;
  // item 75: the apex on the foot spot, unless the rack must move up the table to fit (29 huge balls on the 7-foot table)
  let depth = 0;
  for (let s = 0; s < slots.length; s++) if (slots[s].z > depth) depth = slots[s].z;
  const apexZ = rackApexZ(data, geo, k, depth);
  for (let s = 0; s < slots.length; s++) {
    const b = balls[order[s]];
    b.x = geo.rackX + slots[s].x + (random(state) * 2 - 1) * k.rackJitter;
    b.z = apexZ - slots[s].z + (random(state) * 2 - 1) * k.rackJitter;
  }
  return balls;
}
