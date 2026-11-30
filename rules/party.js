// The big table (HANDOFF item 42): 8-ball for 2, 3 or 4 players, each with their own kind of ball. First only on the
// 12-foot table; since item 75 3 or 4 players play on every table size (nothing here depends on the size: the spots
// and the line come from the table's geometry). Used by match.js for every match state that has a `players` field;
// the 2 player game on the 7, 8 and 9-foot tables never comes here. Plain data only, no maths beyond comparisons.
// Jon's rules in words are in types.js (PartyState).
//
// Kinds of ball: solids 1 to 7, stripes 9 to 15, white spots 16 to 22, checker 23 to 29, and the 8.
// With 2 players solids and stripes are in play, with 3 also white spots, with 4 all four kinds.

import { rackFor, emptyShot, putCueInHand, spotBalls, foulRules } from './setup.js';

/** @typedef {import('./types.js').GameEvent} GameEvent */
/** @typedef {import('./types.js').TableGeometry} TableGeometry */
/** @typedef {import('./physics.js').PhysicsConst} PhysicsConst */

/** The kinds of ball, in the order they come into play as players are added. */
export const KINDS = ['solid', 'stripe', 'spots', 'checker'];

/**
 * The kind of a ball by its number: 'cue' (0), 'eight' (8), 'solid' (1-7), 'stripe' (9-15), 'spots' (16-22),
 * 'checker' (23-29).
 * @param {number} id
 * @returns {string}
 */
export function kindOfId(id) {
  if (id === 0) return 'cue';
  if (id === 8) return 'eight';
  if (id < 8) return 'solid';
  if (id < 16) return 'stripe';
  if (id < 23) return 'spots';
  return 'checker';
}

/**
 * True when the list holds the value.
 * @param {Array<number|string>} list @param {number|string} v
 * @returns {boolean}
 */
function has(list, v) {
  for (let i = 0; i < list.length; i++) if (list[i] === v) return true;
  return false;
}

/**
 * The kinds in play in this game: the first `players` of KINDS.
 * @param {Object} state  a big table state
 * @returns {string[]}
 */
export function kindsInPlay(state) {
  const out = [];
  for (let i = 0; i < state.players && i < KINDS.length; i++) out.push(KINDS[i]);
  return out;
}

/**
 * The kinds in play that no player has yet.
 * @param {Object} state
 * @returns {string[]}
 */
export function freeKinds(state) {
  const all = kindsInPlay(state), out = [];
  for (let i = 0; i < all.length; i++) if (!has(state.groups, all[i])) out.push(all[i]);
  return out;
}

/**
 * How many balls of a kind are on the table.
 * @param {Object} state @param {string} kind
 * @returns {number}
 */
function countOnTable(state, kind) {
  let n = 0;
  for (let i = 1; i < state.balls.length; i++) {
    const b = state.balls[i];
    if (b.where === 'table' && kindOfId(b.id) === kind) n++;
  }
  return n;
}

/**
 * The player after `p` in the turn order.
 * @param {Object} state @param {number} p
 * @returns {number}
 */
export function nextPlayer(state, p) {
  const order = state.order;
  for (let i = 0; i < order.length; i++) if (order[i] === p) return order[(i + 1) % order.length];
  return order[0];
}

/**
 * What the player to shoot must hit first: 'open' (while they have no kind: a ball of a kind nobody has, never the
 * 8), their own kind, or 'eight' once their kind is all down. A player with no kind when no ball of a free kind is on
 * the table any more also gets 'eight' (otherwise they could never play a legal shot).
 * @param {Object} state  a big table state
 * @returns {string}
 */
export function partyTarget(state) {
  const g = state.groups[state.turn];
  if (g !== 'open') return countOnTable(state, g) > 0 ? g : 'eight';
  const free = freeKinds(state);
  for (let i = 0; i < free.length; i++) if (countOnTable(state, free[i]) > 0) return 'open';
  return 'eight';
}

/**
 * Balls of that player's kind still on the table (7 while they have no kind).
 * @param {Object} state @param {number} player
 * @returns {number}
 */
export function partyBallsLeft(state, player) {
  const g = state.groups[player];
  if (g === undefined || g === 'open') return 7;
  return countOnTable(state, g);
}

/**
 * The foul of the finished shot, or ''. As the 2 player game (match.js shotFoul), with the first ball judged by the
 * big table: on the break any ball is fine; while you have no kind it must be a ball of a kind nobody has (not the 8);
 * with a kind, your own; on the 8, the 8. When several happen, the first in this order is named: scratch,
 * cueOffTable, noHit, wrongBall, ballOffTable, noCushion. (The 8 sunk too early is added by judgePartyShot.)
 * @param {Object} sh   state.shot
 * @param {boolean} isBreak
 * @param {boolean} noHitFoul
 * @param {string[]} free   the kinds nobody had when the shot was played
 * @param {boolean} [bar]   Bar Rules (item 84): only the scratch and the cue ball leaving the table are fouls
 * @returns {string}
 */
export function partyFoul(sh, isBreak, noHitFoul, free, bar) {
  if (sh.cuePotted) return 'scratch';
  if (sh.cueOff) return 'cueOffTable';
  if (bar === true) return '';
  if (sh.firstHit < 0) return noHitFoul ? 'noHit' : '';
  const first = kindOfId(sh.firstHit);
  if (!isBreak) {
    if (sh.target === 'open') { if (!has(free, first)) return 'wrongBall'; }
    else if (first !== sh.target) return 'wrongBall';
  }
  if (sh.off.length > 0) return 'ballOffTable';
  if (!sh.cushionAfterHit) return 'noCushion';
  return '';
}

/**
 * Everything has stopped: judge the shot by the big table's rules, push the match events, set up the next shot.
 * Order: the 8 dropping or leaving the table on the break (rack again, same breaker); the foul; the 8 sunk legally
 * (a win, the game ends); the 8 sunk too early or on a foul, or off the table (back on the foot spot, a foul), and the
 * other balls off the table when the state has ballsBack; on a foul the next player in the order has the cue ball in
 * hand; on a clean shot the kinds are handed out, then who shoots next.
 * @param {Object} state @param {{table:Object, physics:Object}} data @param {TableGeometry} geo
 * @param {PhysicsConst} k @param {GameEvent[]} events
 */
export function judgePartyShot(state, data, geo, k, events) {
  const sh = state.shot;
  const me = state.turn;
  const wasBreak = state.breakShot;
  const eightDown = has(sh.potted, 8), eightOff = has(sh.off, 8);

  // 1. The 8 dropping or leaving the table on the break: rack again, same breaker. Not a foul.
  if (wasBreak && (eightDown || eightOff)) {
    events.push({ type: 'rerack', reason: eightDown ? 'eightDown' : 'eightOffTable' });
    state.balls = rackFor(state, data, geo, k);
    putCueInHand(state.balls[0]);
    state.turn = state.breaker;
    state.breakShot = true;
    for (let i = 0; i < state.groups.length; i++) state.groups[i] = 'open';
    state.lastFoul = '';
    state.placeBehindLine = true;
    state.shot = emptyShot();
    state.phase = 'place';
    return;
  }

  const free = freeKinds(state);
  const fr = foulRules(state.settings);   // item 84: the rule set (or the old two settings)
  let foul = partyFoul(sh, wasBreak, fr.noHitFoul, free, fr.bar);

  // 2. The 8 sunk on a clean shot once your kind is gone: you win, the game ends here.
  if (eightDown && sh.target === 'eight' && foul === '') {
    events.push({ type: 'gameOver', winner: me, reason: 'eight' });
    state.winner = me;
    state.overReason = 'eight';
    state.lastFoul = '';
    state.breakShot = false;
    state.placeBehindLine = false;
    state.phase = 'over';
    return;
  }

  // 3. The 8 sunk too early (or on a foul) or knocked off the table goes back on: nobody is ever out, it is a foul.
  //    Balls shot off the table go back on too when the host's setting says so (item 46; never on the break).
  if (eightDown && foul === '') foul = 'eightEarly';
  const back = [];
  if (state.ballsBack === true && !wasBreak) for (let i = 0; i < sh.off.length; i++) back.push(sh.off[i]);
  if ((eightDown || eightOff) && !has(back, 8)) back.push(8);
  if (back.length > 0) spotBalls(state, geo, k, back, data.table.spots.spotStep || 0.0005);

  // 4. A foul: the next player in the order has the cue ball in hand.
  if (foul !== '') {
    const next = nextPlayer(state, me);
    events.push({ type: 'foul', player: me, reason: foul });
    state.lastFoul = foul;
    state.turn = next;
    state.breakShot = false;
    putCueInHand(state.balls[0]);
    state.placeBehindLine = fr.behindLine;
    state.phase = 'place';
    events.push({ type: 'turn', player: next });
    return;
  }

  // 5. A clean shot after the break, by a player with no kind: the first ball sunk of a kind nobody had makes that
  //    kind theirs. Then, when only one player is left with no kind, they get the kind that is left.
  state.lastFoul = '';
  if (!wasBreak && state.groups[me] === 'open') {
    for (let i = 0; i < sh.potted.length; i++) {
      const g = kindOfId(sh.potted[i]);
      if (has(free, g)) {
        state.groups[me] = g;
        events.push({ type: 'groups', player: me, group: g });
        break;
      }
    }
    if (state.groups[me] !== 'open') giveLastKind(state, events);
  }

  // 6. Who goes on: the break keeps the table for any ball sunk; later, a ball of your own kind (while you had no
  //    kind: a ball of a kind nobody had). A ball of another player's kind stays down and counts for them.
  let goesOn = false;
  for (let i = 0; i < sh.potted.length; i++) {
    const g = kindOfId(sh.potted[i]);
    if (wasBreak) goesOn = true;
    else if (sh.target === 'open' ? has(free, g) : g === state.groups[me]) goesOn = true;
  }
  const next = goesOn ? me : nextPlayer(state, me);
  state.turn = next;
  state.breakShot = false;
  state.placeBehindLine = false;
  state.phase = 'aim';
  events.push({ type: 'turn', player: next });
}

/**
 * The 'skip' action (item 42 stage 3): the player whose turn it is does not play it, and the turn goes to the next
 * player in the order. Online, the host's PC sends it when that player has lost the connection (after a wait the
 * online layer keeps; the rules hold no clock). Only on the big table (a state with `players`), only while the table
 * waits for that player (phase 'aim' or 'place') and only for the player whose turn it is; anything else is ignored.
 * Nothing on the table moves: the balls and every player's kind stay as they are. With the cue ball in hand (phase
 * 'place') the next player has it in hand, behind the line when it was behind the line; with the cue ball on the
 * table the next player shoots from where it lies. A skipped break is broken by the next player (who becomes the
 * breaker, so a rack again after the 8 drops on the break goes to them).
 * Events: { type: 'skip', player } and { type: 'turn', player: next }.
 * @param {Object} state @param {{type:'skip', player:number}} a @param {GameEvent[]} events
 */
export function skipTurn(state, a, events) {
  if (!state.players || !Array.isArray(state.order)) return;
  if (state.phase !== 'aim' && state.phase !== 'place') return;
  if (a.player !== state.turn) return;
  const p = state.turn, next = nextPlayer(state, p);
  if (next === p) return;
  state.turn = next;
  if (state.breakShot) state.breaker = next;
  events.push({ type: 'skip', player: p });
  events.push({ type: 'turn', player: next });
}

/**
 * When exactly one player has no kind and exactly one kind is free, that player gets it (a 'groups' event).
 * @param {Object} state @param {GameEvent[]} events
 */
function giveLastKind(state, events) {
  let open = -1, openCount = 0;
  for (let p = 0; p < state.groups.length; p++) if (state.groups[p] === 'open') { open = p; openCount++; }
  const free = freeKinds(state);
  if (openCount === 1 && free.length === 1) {
    state.groups[open] = free[0];
    events.push({ type: 'groups', player: open, group: free[0] });
  }
}
