// Copying and fingerprinting a game state, for replays and the online check.

/** @typedef {import('./types.js').GameState} GameState */
/** @typedef {import('./types.js').Ball} Ball */

const BALL_NUMBERS = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'wx', 'wy', 'wz', 'qx', 'qy', 'qz', 'qw'];

/**
 * A deep copy of the state (plain data only).
 * @param {GameState} state
 * @returns {GameState}
 */
export function cloneState(state) {
  const balls = [];
  for (let i = 0; i < state.balls.length; i++) {
    const b = state.balls[i];
    balls.push({
      id: b.id, kind: b.kind, where: b.where, pocket: b.pocket,
      x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, wx: b.wx, wy: b.wy, wz: b.wz,
      qx: b.qx, qy: b.qy, qz: b.qz, qw: b.qw, moving: b.moving,
    });
  }
  const out = { tick: state.tick, mode: state.mode, size: state.size, seed: state.seed, phase: state.phase, balls, shots: state.shots };
  if (state.mode === 'match') {
    const s = /** @type {any} */ (state), o = /** @type {any} */ (out);
    // noHitFoul: a match kept from before the setting existed has none; missing means false (the default)
    o.settings = { foulRule: s.settings.foulRule, noHitFoul: s.settings.noHitFoul === true };
    // item 84: the rule set, only on a state that has one
    if (typeof s.settings.rules === 'string') o.settings.rules = s.settings.rules;
    o.turn = s.turn;
    o.breaker = s.breaker;
    o.breakShot = s.breakShot;
    o.groups = s.groups.slice();   // 2 in the 2 player game; one per player on the big table (item 42)
    o.placeBehindLine = s.placeBehindLine;
    o.winner = s.winner;
    o.overReason = s.overReason;
    o.lastFoul = s.lastFoul;
    const sh = s.shot;
    o.shot = {
      firstHit: sh.firstHit, cushionAfterHit: sh.cushionAfterHit,
      potted: sh.potted.slice(), pottedPockets: sh.pottedPockets.slice(), off: sh.off.slice(),
      cuePotted: sh.cuePotted, cueOff: sh.cueOff, target: sh.target,
    };
  }
  // the nudge (item 41): only on a state that has it switched on
  const n = /** @type {any} */ (state).nudge;
  if (n) {
    // item 86: one 0/1 per player (2, or one per player on the big table): has that player nudged in this shot.
    // A record saved before item 86 has `next` (the old waits) instead; it is copied as it is.
    const c = {};
    if (n.used) /** @type {any} */ (c).used = n.used.slice();
    if (n.next) /** @type {any} */ (c).next = n.next.slice();
    /** @type {any} */ (out).nudge = c;
  }
  // the big table (item 42): only on a state that has it
  const s2 = /** @type {any} */ (state), o2 = /** @type {any} */ (out);
  if (s2.players) o2.players = s2.players;
  if (s2.order) o2.order = s2.order.slice();
  // balls shot off the table go back on (item 46): only on a state that has it switched on
  if (/** @type {any} */ (state).ballsBack === true) /** @type {any} */ (out).ballsBack = true;
  // smaller balls (item 62): only on a state that has them
  if (typeof /** @type {any} */ (state).ballSize === 'string') /** @type {any} */ (out).ballSize = /** @type {any} */ (state).ballSize;
  return out;
}

/**
 * Fingerprint of the state: two FNV-1a 32-bit hashes over every number's 8 bytes (bit for bit)
 * and every string's characters, in a fixed order. 16 hex characters.
 * @param {GameState} state
 * @returns {string}
 */
export function hashState(state) {
  const buf = new DataView(new ArrayBuffer(8));
  let h1 = 0x811c9dc5 | 0, h2 = 0x050c5d1f | 0;
  /** @param {number} byte */
  function addByte(byte) {
    h1 = Math.imul(h1 ^ byte, 0x01000193);
    h2 = Math.imul(h2 ^ byte, 0x01000193) ^ (h1 >>> 7);
  }
  /** @param {number} n */
  function addNumber(n) {
    buf.setFloat64(0, n, true);
    for (let i = 0; i < 8; i++) addByte(buf.getUint8(i));
  }
  /** @param {string} s */
  function addString(s) {
    addNumber(s.length);
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); addByte(c & 255); addByte(c >>> 8); }
  }
  /** @param {number[]} list */
  function addList(list) {
    addNumber(list.length);
    for (let i = 0; i < list.length; i++) addNumber(list[i]);
  }
  addNumber(state.tick);
  addString(state.mode);
  addString(String(state.size));
  addNumber(state.seed);
  addString(state.phase);
  addNumber(state.shots);
  addNumber(state.balls.length);
  for (let i = 0; i < state.balls.length; i++) {
    const b = state.balls[i];
    addNumber(b.id);
    addString(b.kind);
    addString(b.where);
    addNumber(b.pocket);
    for (let j = 0; j < BALL_NUMBERS.length; j++) addNumber(b[BALL_NUMBERS[j]]);
    addNumber(b.moving ? 1 : 0);
  }
  if (state.mode === 'match') {
    // The match fields, only in a match so a practice hash is the same as before matches existed.
    const s = /** @type {any} */ (state);
    addString(s.settings.foulRule);
    addNumber(s.settings.noHitFoul === true ? 1 : 0);   // missing (a match kept from before the setting) counts as false
    // Item 84: the rule set ('bar' or 'tournament'), only on a state that has one: a state without it (every game, test
    // and kept match from before item 84) hashes exactly as before.
    if (typeof s.settings.rules === 'string') { addString('rules'); addString(s.settings.rules); }
    addNumber(s.turn);
    addNumber(s.breaker);
    addNumber(s.breakShot ? 1 : 0);
    addNumber(s.groups.length);
    for (let i = 0; i < s.groups.length; i++) addString(s.groups[i]);
    addNumber(s.placeBehindLine ? 1 : 0);
    addNumber(s.winner);
    addString(s.overReason);
    addString(s.lastFoul);
    const sh = s.shot;
    addNumber(sh.firstHit);
    addNumber(sh.cushionAfterHit ? 1 : 0);
    addList(sh.potted);
    addList(sh.pottedPockets);
    addList(sh.off);
    addNumber(sh.cuePotted ? 1 : 0);
    addNumber(sh.cueOff ? 1 : 0);
    addString(sh.target);
  }
  // The nudge (item 41), only when it is switched on: a state without it (the nudge off, and every game and
  // saved match from before item 41) hashes exactly as before.
  const n = /** @type {any} */ (state).nudge;
  if (n) {
    // item 86: who has used their one nudge in this shot, one 0/1 per player (the big table's 3rd and 4th player
    // too, item 42). A record from before item 86 (`next`, no `used`) counts as nobody has nudged yet.
    addString('nudge');
    const count = n.used ? n.used.length : (n.next ? n.next.length : 2);
    for (let i = 0; i < count; i++) addNumber(n.used && n.used[i] === 1 ? 1 : 0);
  }
  // The big table (item 42), only on a state that has it: every other state hashes exactly as before item 42.
  const s2 = /** @type {any} */ (state);
  if (s2.players) {
    addString('players');
    addNumber(s2.players);
    if (s2.order) addList(s2.order);
  }
  // Balls shot off the table go back on (item 46), only when it is switched on: a state without it (the setting off,
  // and every game and saved match from before item 46) hashes exactly as before.
  if (/** @type {any} */ (state).ballsBack === true) addString('ballsBack');
  // Smaller balls (item 62), only on a state that has them: a game with normal balls (and every game and saved match
  // from before item 62) hashes exactly as before.
  const bs = /** @type {any} */ (state).ballSize;
  if (typeof bs === 'string') { addString('ballSize'); addString(bs); }
  return hex(h1) + hex(h2);
}

/**
 * @param {number} n
 * @returns {string} 8 hex characters
 */
function hex(n) {
  return ('0000000' + (n >>> 0).toString(16)).slice(-8);
}
