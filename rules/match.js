// The 8-ball match: actions, what a shot did, and the referee's judgement once the balls stop.
// The owner's rules in words are at the bottom of types.js. Plain data only, no maths beyond comparisons.

import { makeRack, emptyShot, putCueInHand, spotBalls, foulRules } from './setup.js';
import { strike, ballsOnRail } from './physics.js';
import { canPlaceCue } from './contact.js';
import { partyTarget, partyBallsLeft, judgePartyShot } from './party.js';
import { newShotNudges } from './nudge.js';

/** @typedef {import('./types.js').GameEvent} GameEvent */
/** @typedef {import('./types.js').TableGeometry} TableGeometry */
/** @typedef {import('./physics.js').PhysicsConst} PhysicsConst */

/**
 * The group of a numbered ball: 'solid' (1-7), 'stripe' (9-15), 'eight' (8) or 'cue' (0).
 * @param {number} id
 * @returns {string}
 */
function kindOf(id) {
  if (id === 0) return 'cue';
  if (id === 8) return 'eight';
  return id < 8 ? 'solid' : 'stripe';
}

/**
 * How many balls of a group are still on the table.
 * @param {Object} state @param {string} group 'solid' or 'stripe'
 * @returns {number}
 */
function countOnTable(state, group) {
  let n = 0;
  for (let i = 1; i < state.balls.length; i++) {
    const b = state.balls[i];
    if (b.where === 'table' && kindOf(b.id) === group) n++;
  }
  return n;
}

/**
 * Balls of that player's group still on the table (7 while the table is open).
 * @param {Object} state  a match state
 * @param {number} player 0 or 1
 * @returns {number}
 */
export function ballsLeft(state, player) {
  if (state.players) return partyBallsLeft(state, player);   // the big table (item 42)
  const g = state.groups ? state.groups[player] : 'open';
  if (g !== 'solid' && g !== 'stripe') return 7;
  return countOnTable(state, g);
}

/**
 * What the player to shoot must hit first: 'open' (any ball but the 8), 'solid', 'stripe', or 'eight'
 * (their group is gone). An open table with no solids and no stripes left on it also gives 'eight'
 * (otherwise nobody could ever play a legal shot).
 * @param {Object} state  a match state
 * @returns {'open'|'solid'|'stripe'|'eight'}
 */
export function shooterTarget(state) {
  if (state.players) return /** @type {any} */ (partyTarget(state));   // the big table (item 42)
  const g = state.groups[state.turn];
  if (g === 'solid' || g === 'stripe') return countOnTable(state, g) > 0 ? g : 'eight';
  if (countOnTable(state, 'solid') + countOnTable(state, 'stripe') > 0) return 'open';
  return 'eight';
}

/**
 * One action in a match. 'place' obeys placeBehindLine; 'shoot' only in phase 'aim'.
 * Any other action is ignored.
 * @param {Object} state @param {{table:Object, physics:Object}} data @param {TableGeometry} geo
 * @param {PhysicsConst} k @param {Object} a @param {GameEvent[]} events
 */
export function applyMatchAction(state, data, geo, k, a, events) {
  if (!a) return;
  const cue = state.balls[0];
  if (a.type === 'shoot') {
    if (state.phase !== 'aim' || cue.where !== 'table') return;
    const shot = emptyShot();
    shot.target = shooterTarget(state);
    state.shot = shot;
    strike(cue, a, geo, k, events);
    state.phase = 'rolling';
    state.shots += 1;
    newShotNudges(state);   // item 86: every player has their one nudge back for this shot
  } else if (a.type === 'place') {
    if (state.phase !== 'place' || !canPlaceCue(state, data, a.x, a.z)) return;
    cue.where = 'table'; cue.pocket = -1;
    cue.x = a.x; cue.y = k.R; cue.z = a.z;
    cue.vx = 0; cue.vy = 0; cue.vz = 0; cue.wx = 0; cue.wy = 0; cue.wz = 0;
    cue.moving = false;
    state.placeBehindLine = false;
    state.phase = 'aim';
  }
}

/**
 * Item 98 (Jon, 2026-11-30): "if a ball gets stuck on the outer rail of the table it should be out, unless its the cue
 * ball it should still be in play for bar rules, it should be a foul for tournament though". Called once everything
 * has stopped, before the shot is judged: a ball lying on top of a rail leaves the table with an 'offTable' event
 * (rail: true), so it is judged exactly as a ball that flew off (Jon: "same as off the table"). The cue ball stays
 * where it lies, and is played from the rail, in Bar Rules and in practice; in every other game it is out as well
 * (a foul, the cue ball in hand).
 * @param {Object} state @param {TableGeometry} geo @param {PhysicsConst} k @param {GameEvent[]} events
 */
export function outOnRail(state, geo, k, events) {
  const ids = ballsOnRail(state, geo, k);
  if (!ids.length) return;
  const keepCue = state.mode !== 'match' || foulRules(state.settings).bar === true;
  for (let n = 0; n < ids.length; n++) {
    const i = ids[n];
    if (i === 0 && keepCue) continue;
    const b = state.balls[i];
    b.where = 'off'; b.moving = false;
    events.push({ type: 'offTable', ball: i, speed: 0, x: b.x, y: b.y, z: b.z, rail: true });
  }
}

/**
 * Notes into state.shot what the physics events of this tick did (in the order they happened).
 * @param {Object} state @param {GameEvent[]} events @param {number} from  first event of this tick's roll
 */
export function recordShot(state, events, from) {
  const sh = state.shot;
  for (let i = from; i < events.length; i++) {
    const e = events[i];
    if (e.type === 'ballBall') {
      if (sh.firstHit < 0 && (e.ball === 0 || e.other === 0)) sh.firstHit = e.ball === 0 ? e.other : e.ball;
    } else if (e.type === 'cushion') {
      if (sh.firstHit >= 0) sh.cushionAfterHit = true;
    } else if (e.type === 'pocket') {
      if (sh.firstHit >= 0) sh.cushionAfterHit = true;
      if (e.ball === 0) sh.cuePotted = true;
      else { sh.potted.push(e.ball); sh.pottedPockets.push(e.pocket); }
    } else if (e.type === 'offTable') {
      if (e.ball === 0) sh.cueOff = true;
      else sh.off.push(e.ball);
    }
  }
}

/**
 * True when the list holds the value.
 * @param {number[]} list @param {number} v
 * @returns {boolean}
 */
function has(list, v) {
  for (let i = 0; i < list.length; i++) if (list[i] === v) return true;
  return false;
}

/**
 * The foul of the finished shot, or ''. When several happen, the first in this order is named:
 * scratch, cueOffTable, noHit, wrongBall, ballOffTable, noCushion.
 * The cue ball touching no ball is a foul only when the host's noHitFoul setting is on; when it is off,
 * such a shot is clean (no cushion is needed either: there was no hit). A scratch or the cue ball leaving
 * the table stays a foul either way. The 8 first is fine on the break.
 * Item 84, Bar Rules (`bar` true): only the scratch and the cue ball leaving the table are fouls.
 * @param {Object} sh  state.shot
 * @param {boolean} isBreak    the shot was the break
 * @param {boolean} noHitFoul  the cue ball touching no ball is a foul
 * @param {boolean} [bar]      Bar Rules (item 84)
 * @returns {string}
 */
export function shotFoul(sh, isBreak, noHitFoul, bar) {
  if (sh.cuePotted) return 'scratch';
  if (sh.cueOff) return 'cueOffTable';
  if (bar === true) return '';
  if (sh.firstHit < 0) return noHitFoul ? 'noHit' : '';
  const first = kindOf(sh.firstHit);
  if (sh.target === 'open') { if (first === 'eight' && !isBreak) return 'wrongBall'; }
  else if (first !== sh.target) return 'wrongBall';
  if (sh.off.length > 0) return 'ballOffTable';
  if (!sh.cushionAfterHit) return 'noCushion';
  return '';
}

/**
 * Everything has stopped: judge the shot by the owner's rules, push the match events, set up the next shot.
 * Order: the 8 dropping or leaving the table on the break (rack again); balls that left the table going back on
 * (item 46, when the state has ballsBack); the 8 dropping or leaving the table later (win or loss); fouls; groups;
 * who shoots next.
 * @param {Object} state @param {{table:Object, physics:Object}} data @param {TableGeometry} geo
 * @param {PhysicsConst} k @param {GameEvent[]} events
 */
export function judgeShot(state, data, geo, k, events) {
  if (state.players) { judgePartyShot(state, data, geo, k, events); return; }   // the big table (item 42), rules/party.js
  const sh = state.shot;
  const me = state.turn, other = 1 - me;
  const wasBreak = state.breakShot;
  const eightDown = has(sh.potted, 8), eightOff = has(sh.off, 8);

  // 1. The 8 dropping or leaving the table on the break: rack again, same breaker. Not a foul, whatever else happened.
  if (wasBreak && (eightDown || eightOff)) {
    events.push({ type: 'rerack', reason: eightDown ? 'eightDown' : 'eightOffTable' });
    state.balls = makeRack(state, geo, k);
    putCueInHand(state.balls[0]);
    state.turn = state.breaker;
    state.breakShot = true;
    state.groups = ['open', 'open'];
    state.lastFoul = '';
    state.placeBehindLine = true;
    state.shot = emptyShot();
    state.phase = 'place';
    return;
  }

  const fr = foulRules(state.settings);   // item 84: the rule set (or the old two settings)
  let foul = shotFoul(sh, wasBreak, fr.noHitFoul, fr.bar);
  const tournament = !!state.settings && state.settings.rules === 'tournament';
  const step = data.table.spots.spotStep || 0.0005;

  // 1b. Balls shot off the table go back on (item 46, the host's setting; never on the break): every numbered ball that
  //     left the table, the 8 too, goes back on the foot spot. It is still a foul (shot.off keeps them), and the 8 off
  //     the table is then a foul and not the end of the game. (Item 84, Bar Rules: a ball off the table is no foul, so
  //     it simply goes back on and the shot is judged like any other.)
  //     Item 84, Jon 2026-11-30, the 8 off the table (never the break, which racks again above): Tournament Rules: it
  //     loses the game, whatever the "balls go back on" setting says. Bar Rules: the 8 always goes back on, also when
  //     that setting is off. A game without a rule set: as before.
  const back = state.ballsBack === true && !wasBreak && sh.off.length > 0;
  if (back) spotBalls(state, geo, k, tournament ? sh.off.filter(id => id !== 8) : sh.off, step);
  if (fr.bar && eightOff && !back) spotBalls(state, geo, k, [8], step);
  const eightStays = eightOff && !tournament && (back || fr.bar);

  // 1c. Item 84, Jon 2026-11-30 ("8 ball goes back and its a foul"): Bar Rules, the shooter is on the 8, hits another
  //     ball first and the 8 drops. In Bar Rules a wrong ball first is no foul, so this would be a win; instead the 8
  //     goes back on the table and it is a foul (named 'wrongBall'): nobody wins or loses, the other player has the
  //     cue ball in hand.
  let eightDownNow = eightDown;
  if (fr.bar && eightDown && foul === '' && sh.target === 'eight' && sh.firstHit >= 0 && kindOf(sh.firstHit) !== 'eight') {
    spotBalls(state, geo, k, [8], step);
    foul = 'wrongBall';
    eightDownNow = false;
  }

  // 2. The 8 is gone: the game ends. Sunk in any pocket on a clean shot once your group is gone: a win.
  if (eightDownNow || (eightOff && !eightStays)) {
    let reason = '';
    if (eightOff) reason = 'eightOffTable';
    else if (sh.target !== 'eight') reason = 'eightEarly';
    else if (foul !== '') reason = 'eightOnFoul';
    else reason = 'eight';
    if (foul !== '') events.push({ type: 'foul', player: me, reason: foul });
    const winner = reason === 'eight' ? me : other;
    events.push({ type: 'gameOver', winner, reason });
    state.winner = winner;
    state.overReason = reason;
    state.lastFoul = foul;
    state.breakShot = false;
    state.placeBehindLine = false;
    state.phase = 'over';
    return;
  }

  // 3. A foul: the other player has the cue ball in hand.
  if (foul !== '') {
    events.push({ type: 'foul', player: me, reason: foul });
    state.lastFoul = foul;
    state.turn = other;
    state.breakShot = false;
    putCueInHand(state.balls[0]);
    state.placeBehindLine = fr.behindLine;
    state.phase = 'place';
    events.push({ type: 'turn', player: other });
    return;
  }

  // 4. A clean shot. On an open table after the break, the first ball to drop decides the groups.
  state.lastFoul = '';
  if (!wasBreak && state.groups[me] === 'open' && sh.potted.length > 0) {
    const g = kindOf(sh.potted[0]);
    if (g === 'solid' || g === 'stripe') {
      state.groups[me] = g;
      state.groups[other] = g === 'solid' ? 'stripe' : 'solid';
      events.push({ type: 'groups', player: me, group: g });
    }
  }

  // 5. Who goes on: the break keeps the table for any ball sunk; later, a ball of your own group
  //    (on the open table, any ball but the 8; the 8 cannot be here, it ended the game above).
  let goesOn = false;
  for (let i = 0; i < sh.potted.length; i++) {
    const g = kindOf(sh.potted[i]);
    if (wasBreak || sh.target === 'open' || g === state.groups[me]) goesOn = true;
  }
  const next = goesOn ? me : other;
  state.turn = next;
  state.breakShot = false;
  state.placeBehindLine = false;
  state.phase = 'aim';
  events.push({ type: 'turn', player: next });
}
