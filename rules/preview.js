// The look-ahead for the aim help, short and full (HANDOFF items 40 and 60): plays the shot ahead on a copy of the table with the
// real rules (the same strike and the same ticks as the game) and records where the cue ball and the first ball
// it hits really go, spin, raised cue and power included. Read only: the real state is never touched (the copy is
// made with cloneState). No clock, no DOM, no Math.random: the same inputs always give the same lines.
// Self-contained on purpose so it can be copied to C# with the rest of the rules.

import { buildTable } from './table.js';
import { getConst, strike, simulateTick } from './physics.js';
import { cloneState } from './hash.js';

/** @typedef {import('./types.js').GameState} GameState */
/** @typedef {import('./types.js').GameEvent} GameEvent */
/** @typedef {import('./types.js').ShootAction} ShootAction */
/** @typedef {import('./types.js').TableGeometry} TableGeometry */

/**
 * How far the look-ahead runs (data/controls.json, aimHelp.preview). Metres and ticks (60 a second).
 * @typedef {Object} PreviewLimits
 * @property {number} maxTicks         the whole look-ahead never runs longer than this
 * @property {number} cueAfterLength   metres of the cue ball's path kept after its first contact
 * @property {number} cueAfterTicks    and at most this many ticks after it
 * @property {number} targetLength     metres of the first-hit ball's path
 * @property {number} pointSpacing     item 60: the drawn lines have a point every this many metres from their start (and their end)
 * @property {number} [sampleStep]     item 60: between two ticks the ball's way is filled in with a point every this many metres
 * @property {number} [minHop]          item 48: the ball counts as in the air only when its bottom is more than this above the felt (metres)
 * @property {number} [pullWhileAiming] item 60, used by the game, not here: the pull the lines assume while the cue has no power that can shoot
 */

/**
 * What the look-ahead found.
 * @typedef {Object} ShotPreview
 * @property {boolean} ok                         false when no shot can be played now (not aiming, no cue ball on the table)
 * @property {'ball'|'cushion'|'pocket'|'none'} kind   the cue ball's first contact
 * @property {number} x  @property {number} z      the cue ball's centre at the first contact (its start when kind is 'none')
 * @property {number} ballId                       the first ball hit, or -1
 * @property {number} contactTick                  the tick of the first contact (1 = the strike's own tick), or -1
 * @property {'cut'|'hit'|'rest'|'potted'|'off'|'cap'} cueEnd     why the cue ball's line ends
 * @property {'cut'|'hit'|'rest'|'potted'|'off'|'cap'|''} targetEnd  why the hit ball's line ends ('' when no ball is hit)
 * @property {number} ticks                        how many ticks were played ahead
 * @property {number[]} cueTicks                   the cue ball's centre x, y, z: the start, then after every tick while its line runs
 * @property {number[]} cueLine                    x, z pairs on the felt: from the cue ball's edge to the first contact (a point every pointSpacing)
 * @property {number[]} cueAfter                   x, z pairs: from the first contact on, cut at the limits (the same)
 * @property {number[]} targetLine                 x, z pairs: the hit ball from its edge on, cut at the limits (the same)
 * @property {number[]} targetTicks                the hit ball's centre x, y, z: where it was hit, then after every tick while its line runs
 * @property {number[]} cueLineAir                 item 48: where along cueLine the ball is in the air, [from, to, ...] metres from the line's start
 * @property {number[]} cueAfterAir                the same for cueAfter
 * @property {number[]} targetLineAir              the same for targetLine
 */

/**
 * Plays `shot` ahead on a copy of `state` and records the cue ball's path and the first-hit ball's path.
 * @param {GameState} state   the real state (only read)
 * @param {{table:Object, physics:Object}} data
 * @param {ShootAction} shot  exactly the action the game would send if the shot were let go now
 * @param {PreviewLimits} limits
 * @returns {ShotPreview}
 */
export function previewShot(state, data, shot, limits) {
  const geo = buildTable(data, state.size, state.ballSize);   // item 62: the game's ball size
  const k = getConst(data, state.ballSize);
  const R = k.R;
  const cue0 = state.balls[0];
  /** @type {ShotPreview} */
  const out = { ok: false, kind: 'none', x: cue0.x, z: cue0.z, ballId: -1, contactTick: -1, cueEnd: 'cap', targetEnd: '', ticks: 0,
    cueTicks: [], cueLine: [], cueAfter: [], targetLine: [], targetTicks: [], cueLineAir: [], cueAfterAir: [], targetLineAir: [] };
  if (state.phase !== 'aim' || cue0.where !== 'table') return out;
  out.ok = true;

  const s = cloneState(state);
  const balls = s.balls;
  const cue = balls[0];
  /** @type {GameEvent[]} */
  const events = [];
  const prev = new Array(balls.length * 3);     // every ball's centre at the start of the tick
  const prevV = new Array(balls.length * 2);    // and its speed along the felt
  strike(cue, shot, geo, k, events);
  const dt = k.dt;
  const fine = typeof limits.sampleStep === 'number' && limits.sampleStep > 0 ? limits.sampleStep : 0.002;

  // Item 60: the lines are not made of the tick points. Between two ticks the ball's way is filled in from its place
  // and its speed at both ends (a cubic that gives the friction's parabola exactly), every `fine` metres; a contact
  // inside a tick is a point of its own. At the end every line is laid out again with a point every pointSpacing
  // metres from its start, so the drawn points do not land in steps that shift with the speed.
  /** @type {Track} */ const before = newTrack();    // the cue ball: start to first contact
  /** @type {Track} */ const after = newTrack();     // the cue ball: first contact on
  /** @type {Track} */ const target = newTrack();    // the hit ball
  before.xz.push(cue.x, cue.z); before.y.push(cue.y);
  out.cueTicks.push(cue.x, cue.y, cue.z);
  let cueStage = 0;            // 0 before the first contact, 1 after it, 2 done
  let targetStage = 0;         // 0 no ball hit, 1 running, 2 done
  let targetId = -1;
  let firstEventTick = -1, firstOther = -1;
  let contactAt = 0;           // the first contact's time, in ticks from the strike (inside its tick)
  const cutTicks = limits.cueAfterTicks;
  // where each followed ball's line has got to inside the tick: x, y, z, and the time (0 to 1 of the tick) there
  // (and 1 when the ball's speed there is known: at the start of a tick, not at a contact)
  const cueAt = [0, 0, 0, 0, 0], targetAt = [0, 0, 0, 0, 0];

  const maxTicks = limits.maxTicks;
  for (let t = 1; t <= maxTicks; t++) {
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      prev[i * 3] = b.x; prev[i * 3 + 1] = b.y; prev[i * 3 + 2] = b.z; prevV[i * 2] = b.vx; prevV[i * 2 + 1] = b.vz;
    }
    if (t > 1) events.length = 0;            // the strike's own events stay with the first tick
    simulateTick(s, geo, k, events);
    out.ticks = t;
    setAt(cueAt, prev[0], prev[1], prev[2], 0, 1);
    if (targetStage === 1) setAt(targetAt, prev[targetId * 3], prev[targetId * 3 + 1], prev[targetId * 3 + 2], 0, 1);
    const cvx = prevV[0] * dt, cvz = prevV[1] * dt;          // the cue ball's way per tick at the start of the tick

    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      const isCue = e.ball === 0 || (e.type === 'ballBall' && e.other === 0);
      if (isCue && cueStage === 0) {
        if (e.type === 'ballBall') {
          const other = e.ball === 0 ? /** @type {number} */ (e.other) : e.ball;
          // the hit ball was still at the start of the tick, so the contact point is halfway between the two centres
          const bx = prev[other * 3], by = prev[other * 3 + 1], bz = prev[other * 3 + 2];
          setContact(out, 'ball', 2 * e.x - bx, 2 * e.z - bz, other, t);
          const f = toEvent(before, cueAt, cvx, cvz, out.x, prev[1], out.z, fine);
          contactAt = t - 1 + f;
          setAt(cueAt, out.x, prev[1], out.z, f, 0);
          after.xz.push(out.x, out.z); after.y.push(prev[1]);
          targetId = other; targetStage = 1; target.xz.push(bx, bz); target.y.push(by);
          setAt(targetAt, bx, by, bz, f, 0);
          out.targetTicks.push(bx, by, bz);
          firstEventTick = t; firstOther = other; cueStage = 1;
        } else if (e.type === 'cushion') {
          const c = cushionCentre(geo, R, e.x, e.y, e.z, prev[0], prev[1], prev[2], prevV[0], prevV[1]);
          setContact(out, 'cushion', c[0], c[1], -1, t);
          const f = toEvent(before, cueAt, cvx, cvz, out.x, prev[1], out.z, fine);
          contactAt = t - 1 + f;
          setAt(cueAt, out.x, prev[1], out.z, f, 0);
          after.xz.push(out.x, out.z); after.y.push(prev[1]);
          firstEventTick = t; firstOther = -1; cueStage = 1;
        } else if (e.type === 'pocket') {
          setContact(out, 'pocket', e.x, e.z, -1, t);
          toEvent(before, cueAt, cvx, cvz, out.x, prev[1], out.z, fine);
          cueStage = 2; out.cueEnd = 'potted';
        } else if (e.type === 'offTable') {
          toEvent(before, cueAt, cvx, cvz, e.x, cue.y, e.z, fine);
          cueStage = 2; out.cueEnd = 'off';
        }
      } else if (isCue && cueStage === 1) {
        if (e.type === 'ballBall' || e.type === 'cushion') {
          const other = e.type === 'ballBall' ? (e.ball === 0 ? /** @type {number} */ (e.other) : e.ball) : -1;
          if (t === firstEventTick && other === firstOther) continue;   // the same hit, seen again in the same tick
          // the line stops where the ball meets the cushion, or reaches the ball it hits next (its way to where its
          // centre is at that touch, then on to the touching point)
          const sv = cueAt[4] === 1;                                    // the line is at the tick's start, where the speed is known
          const c = e.type === 'cushion' ? cushionCentre(geo, R, e.x, e.y, e.z, prev[0], prev[1], prev[2], prevV[0], prevV[1])
            : centreAtTouch(e.x, e.z, other, cueAt, sv ? cvx : NaN, sv ? cvz : NaN, prev, prevV, dt, R);
          toEvent(after, cueAt, sv ? cvx : NaN, sv ? cvz : NaN, c[0], prev[1], c[1], fine);
          if (e.type === 'ballBall') addPoint(after, e.x, prev[1], e.z);
          cueStage = 2; out.cueEnd = 'hit';
        } else if (e.type === 'pocket' || e.type === 'offTable') {
          const sv = cueAt[4] === 1;
          toEvent(after, cueAt, sv ? cvx : NaN, sv ? cvz : NaN, e.x, cue.y, e.z, fine);
          cueStage = 2; out.cueEnd = e.type === 'pocket' ? 'potted' : 'off';
        }
      }
      if (targetStage === 1 && !(t === firstEventTick && e.type === 'ballBall' && isCue && (e.ball === targetId || e.other === targetId))) {
        const isTarget = e.ball === targetId || (e.type === 'ballBall' && e.other === targetId);
        const j = targetId;
        const sv = targetAt[4] === 1;
        const tvx = sv ? prevV[j * 2] * dt : NaN, tvz = sv ? prevV[j * 2 + 1] * dt : NaN;
        if (isTarget && e.type === 'cushion') {
          const c = cushionCentre(geo, R, e.x, e.y, e.z, prev[j * 3], prev[j * 3 + 1], prev[j * 3 + 2], prevV[j * 2], prevV[j * 2 + 1]);
          toEvent(target, targetAt, tvx, tvz, c[0], prev[j * 3 + 1], c[1], fine); targetStage = 2; out.targetEnd = 'hit';
        } else if (isTarget && e.type === 'ballBall') {
          const c = centreAtTouch(e.x, e.z, e.ball === j ? /** @type {number} */ (e.other) : e.ball, targetAt, tvx, tvz, prev, prevV, dt, R);
          toEvent(target, targetAt, tvx, tvz, c[0], prev[j * 3 + 1], c[1], fine);
          addPoint(target, e.x, prev[j * 3 + 1], e.z);
          targetStage = 2; out.targetEnd = 'hit';
        } else if (isTarget && (e.type === 'pocket' || e.type === 'offTable')) {
          toEvent(target, targetAt, tvx, tvz, e.x, balls[j].y, e.z, fine); targetStage = 2; out.targetEnd = e.type === 'pocket' ? 'potted' : 'off';
        }
      }
    }

    // the cue ball's place after this tick, and its way there
    if (cueStage < 2) {
      out.cueTicks.push(cue.x, cue.y, cue.z);
      const line = cueStage === 0 ? before : after;
      const sv = cueAt[4] === 1;
      // after the first contact the line is followed for cueAfterTicks ticks from the moment of the contact
      let upTo = 1;
      if (cueStage === 1 && t - contactAt >= cutTicks) upTo = (cutTicks - (cueAt[3] + t - 1 - contactAt)) / (1 - cueAt[3]);
      wayTo(line, cueAt, sv ? cvx : NaN, sv ? cvz : NaN, cue.x, cue.y, cue.z, cue.vx * dt, cue.vz * dt, upTo, fine);
      if (cueStage === 1 && (line.len >= limits.cueAfterLength || upTo < 1 || t - contactAt >= cutTicks)) { cueStage = 2; out.cueEnd = 'cut'; }
      if (cueStage < 2 && !cue.moving) { cueStage = 2; out.cueEnd = 'rest'; }
    }
    if (targetStage === 1) {
      const b = balls[targetId];
      const sv = targetAt[4] === 1;
      wayTo(target, targetAt, sv ? prevV[targetId * 2] * dt : NaN, sv ? prevV[targetId * 2 + 1] * dt : NaN, b.x, b.y, b.z, b.vx * dt, b.vz * dt, 1, fine);
      out.targetTicks.push(b.x, b.y, b.z);
      if (target.len >= limits.targetLength) { targetStage = 2; out.targetEnd = 'cut'; }
      else if (!b.moving) { targetStage = 2; out.targetEnd = 'rest'; }
    }
    if (cueStage === 2 && targetStage !== 1) break;
  }
  if (targetStage === 1) out.targetEnd = 'cap';

  const sp = limits.pointSpacing;
  out.cueLine = evenly(trimStart(before.xz, R), sp);
  out.cueAfter = evenly(cutLength(after.xz, limits.cueAfterLength), sp);
  out.targetLine = evenly(cutLength(trimStart(target.xz, R), limits.targetLength - R), sp);
  // item 48: where along each line the ball is in the air (the same trims and cuts, on the points with their heights)
  const hop = typeof limits.minHop === 'number' ? limits.minHop : 0.003;
  out.cueLineAir = airSpans(trimStart3(zip3(before.xz, before.y), R), R, hop);
  out.cueAfterAir = airSpans(cutLength3(zip3(after.xz, after.y), limits.cueAfterLength), R, hop);
  out.targetLineAir = airSpans(cutLength3(trimStart3(zip3(target.xz, target.y), R), limits.targetLength - R), R, hop);
  return out;
}

/**
 * Item 60: the short aim help's lines from a look-ahead: the cue ball's line to its first contact and the ring, as
 * the look-ahead has them, and only the first `length` metres of the hit ball's line (no cue ball line after the
 * contact). A new object; the look-ahead itself is not changed.
 * @param {ShotPreview} pv @param {number} length  metres of the hit ball's line, from its edge
 * @returns {ShotPreview}
 */
export function shortLines(pv, length) {
  const o = /** @type {ShotPreview} */ (Object.assign({}, pv));
  o.cueAfter = []; o.cueAfterAir = [];
  o.targetLine = cutLength(pv.targetLine, length);
  if (o.targetLine.length === 2) o.targetLine = [];
  /** @type {number[]} */
  const air = [];
  for (let i = 0; i + 1 < pv.targetLineAir.length; i += 2) {
    const a = pv.targetLineAir[i], b = pv.targetLineAir[i + 1] < length ? pv.targetLineAir[i + 1] : length;
    if (a < b) air.push(a, b);
  }
  o.targetLineAir = air;
  return o;
}

/**
 * A line being built: x, z pairs, the ball's centre height at each point (item 48), and its length on the felt.
 * @typedef {{xz:number[], y:number[], len:number}} Track
 */

/** @returns {Track} */
function newTrack() { return { xz: [], y: [], len: 0 }; }

/** @param {number[]} at @param {number} x @param {number} y @param {number} z @param {number} f @param {number} known */
function setAt(at, x, y, z, f, known) { at[0] = x; at[1] = y; at[2] = z; at[3] = f; at[4] = known; }

/**
 * Adds a point to a line.
 * @param {Track} tr @param {number} x @param {number} y @param {number} z
 */
function addPoint(tr, x, y, z) {
  const n = tr.xz.length;
  if (n >= 2) { const dx = x - tr.xz[n - 2], dz = z - tr.xz[n - 1]; tr.len += Math.sqrt(dx * dx + dz * dz); }
  tr.xz.push(x, z); tr.y.push(y);
}

/**
 * The ball's way from (ax, az) to (bx, bz) as a cubic in time: it leaves along (tax, taz) and arrives along (tbx, tbz),
 * both in metres per whole piece (the speed times the piece's time). An unknown end (NaN) is the one that makes it a
 * parabola (constant friction) through both points; both unknown, it is straight. No end may be longer than twice the
 * straight distance (a ball that stops inside the piece). Points are added every `fine` metres, up to the share upTo
 * (0 to 1) of the piece's time; the height goes evenly from ay to by.
 * @param {Track} tr
 * @param {number} ax @param {number} ay @param {number} az @param {number} tax @param {number} taz
 * @param {number} bx @param {number} by @param {number} bz @param {number} tbx @param {number} tbz
 * @param {number} upTo @param {number} fine
 */
function piece(tr, ax, ay, az, tax, taz, bx, by, bz, tbx, tbz, upTo, fine) {
  const cx = bx - ax, cz = bz - az, ch = Math.sqrt(cx * cx + cz * cz);
  const ka = tax === tax, kb = tbx === tbx;   // known (not NaN)
  let t0x = ka ? tax : 0, t0z = ka ? taz : 0, t1x = kb ? tbx : 0, t1z = kb ? tbz : 0;
  const cap = 2 * ch;
  const clamp = (x, z) => { const l = Math.sqrt(x * x + z * z); return l > cap && l > 0 ? cap / l : 1; };
  let c = clamp(t0x, t0z); t0x *= c; t0z *= c;
  c = clamp(t1x, t1z); t1x *= c; t1z *= c;
  if (!ka && !kb) { t0x = t1x = cx; t0z = t1z = cz; }
  else if (!ka) { t0x = 2 * cx - t1x; t0z = 2 * cz - t1z; c = clamp(t0x, t0z); t0x *= c; t0z *= c; }
  else if (!kb) { t1x = 2 * cx - t0x; t1z = 2 * cz - t0z; c = clamp(t1x, t1z); t1x *= c; t1z *= c; }
  const u = upTo < 0 ? 0 : upTo > 1 ? 1 : upTo;
  let n = Math.ceil(ch * u / fine);
  if (n < 1) n = 1;
  if (n > 400) n = 400;
  for (let i = 1; i <= n; i++) {
    const s = u * i / n, s2 = s * s, s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
    addPoint(tr, h00 * ax + h10 * t0x + h01 * bx + h11 * t1x, ay + (by - ay) * s, h00 * az + h10 * t0z + h01 * bz + h11 * t1z);
  }
}

/**
 * Where a followed ball's centre was when it touched another ball at the touching point (qx, qz): one radius back
 * from that point, away from the other ball's centre at that moment (the other ball's place at the start of the
 * tick moved on by its speed for the time the followed ball took to get there).
 * @param {number} qx @param {number} qz @param {number} other  the other ball's id
 * @param {number[]} at  where the followed ball's line is in this tick @param {number} vx @param {number} vz  its way per tick there, NaN if not known
 * @param {number[]} prev @param {number[]} prevV  every ball's centre and speed at the start of the tick
 * @param {number} dt @param {number} R
 * @returns {number[]} [x, z]
 */
function centreAtTouch(qx, qz, other, at, vx, vz, prev, prevV, dt, R) {
  const v = vx === vx ? Math.sqrt(vx * vx + vz * vz) : 0;
  const d = Math.sqrt((qx - at[0]) * (qx - at[0]) + (qz - at[2]) * (qz - at[2])) - R;
  let f = at[3] + (v > 0 && d > 0 ? d / v : 0);
  if (f > 1) f = 1;
  const ox = prev[other * 3] + prevV[other * 2] * dt * f, oz = prev[other * 3 + 2] + prevV[other * 2 + 1] * dt * f;
  const nx = qx - ox, nz = qz - oz, l = Math.sqrt(nx * nx + nz * nz);
  return l > 1e-12 ? [qx + nx / l * R, qz + nz / l * R] : [qx, qz];
}

/**
 * The way from where the line has got to inside this tick (at) to a contact or an end at (x, y, z), part way into
 * the tick. The ball's way per tick at `at` is (vx, vz), NaN when not known there. Returns the share of the tick at
 * the contact, worked out from the distance and the speed.
 * @param {Track} tr @param {number[]} at @param {number} vx @param {number} vz
 * @param {number} x @param {number} y @param {number} z @param {number} fine
 * @returns {number}
 */
function toEvent(tr, at, vx, vz, x, y, z, fine) {
  const dx = x - at[0], dz = z - at[2], d = Math.sqrt(dx * dx + dz * dz);
  const v = vx === vx ? Math.sqrt(vx * vx + vz * vz) : 0;
  let f = at[3] + (v > 0 ? d / v : 0);
  if (f > 1) f = 1;
  const span = f - at[3];
  piece(tr, at[0], at[1], at[2], vx * span, vz * span, x, y, z, NaN, NaN, 1, fine);
  return f;
}

/**
 * The way from where the line has got to inside this tick (at) to the ball's place at the end of the tick (x, y, z),
 * where its way per tick is (ex, ez). (vx, vz): its way per tick at `at`, NaN when not known. upTo: the share of
 * that time to draw (a cut inside the tick).
 * @param {Track} tr @param {number[]} at @param {number} vx @param {number} vz
 * @param {number} x @param {number} y @param {number} z @param {number} ex @param {number} ez
 * @param {number} upTo @param {number} fine
 */
function wayTo(tr, at, vx, vz, x, y, z, ex, ez, upTo, fine) {
  const span = 1 - at[3];
  if (span <= 0) return;
  piece(tr, at[0], at[1], at[2], vx * span, vz * span, x, y, z, ex * span, ez * span, upTo, fine);
}

/**
 * x, z pairs and their heights as x, y, z triples.
 * @param {number[]} xz @param {number[]} ys
 * @returns {number[]}
 */
function zip3(xz, ys) {
  /** @type {number[]} */
  const o = [];
  for (let i = 0, j = 0; i + 1 < xz.length; i += 2, j++) o.push(xz[i], j < ys.length ? ys[j] : ys[ys.length - 1], xz[i + 1]);
  return o;
}

/**
 * trimStart for x, y, z triples (distance measured on the felt, the height taken along in between).
 * @param {number[]} pts @param {number} len
 * @returns {number[]}
 */
function trimStart3(pts, len) {
  let left = len;
  for (let i = 3; i < pts.length; i += 3) {
    const ax = pts[i - 3], ay = pts[i - 2], az = pts[i - 1], bx = pts[i], by = pts[i + 1], bz = pts[i + 2];
    const d = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
    if (d >= left) {
      const f = d > 0 ? left / d : 0;
      const o = [ax + (bx - ax) * f, ay + (by - ay) * f, az + (bz - az) * f];
      for (let j = i; j < pts.length; j++) o.push(pts[j]);
      return o;
    }
    left -= d;
  }
  return [];
}

/**
 * cutLength for x, y, z triples.
 * @param {number[]} pts @param {number} len
 * @returns {number[]}
 */
function cutLength3(pts, len) {
  if (pts.length < 3) return [];
  /** @type {number[]} */
  const o = [pts[0], pts[1], pts[2]];
  let left = len;
  for (let i = 3; i < pts.length; i += 3) {
    const ax = pts[i - 3], ay = pts[i - 2], az = pts[i - 1], bx = pts[i], by = pts[i + 1], bz = pts[i + 2];
    const d = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
    if (d >= left) {
      const f = d > 0 ? left / d : 0;
      o.push(ax + (bx - ax) * f, ay + (by - ay) * f, az + (bz - az) * f);
      return o;
    }
    o.push(bx, by, bz);
    left -= d;
  }
  return o;
}

/**
 * Where along a line of x, y, z triples the ball is in the air: its bottom more than `hop` above the felt
 * (centre higher than R + hop). As [from, to, from, to, ...] in metres along the line on the felt, from its start.
 * A crossing between two points is found by straight interpolation.
 * @param {number[]} pts @param {number} R @param {number} hop
 * @returns {number[]}
 */
function airSpans(pts, R, hop) {
  /** @type {number[]} */
  const spans = [];
  const n = pts.length / 3;
  if (n < 1) return spans;
  const lift = R + hop;
  let s = 0, inAir = pts[1] > lift, from = 0;
  for (let i = 1; i < n; i++) {
    const ax = pts[3 * i - 3], ay = pts[3 * i - 2], az = pts[3 * i - 1], bx = pts[3 * i], by = pts[3 * i + 1], bz = pts[3 * i + 2];
    const d = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
    const up = by > lift;
    if (up !== inAir) {
      const f = by !== ay ? (lift - ay) / (by - ay) : 0;
      const at = s + d * (f < 0 ? 0 : f > 1 ? 1 : f);
      if (up) from = at; else spans.push(from, at);
      inAir = up;
    }
    s += d;
  }
  if (inAir) spans.push(from, s);
  return spans;
}

/**
 * @param {ShotPreview} out @param {'ball'|'cushion'|'pocket'} kind @param {number} x @param {number} z
 * @param {number} ballId @param {number} tick
 */
function setContact(out, kind, x, z, ballId, tick) {
  out.kind = kind; out.x = x; out.z = z; out.ballId = ballId; out.contactTick = tick;
}

/**
 * The ball's centre when it touched a cushion edge at (qx, qy, qz). Along a straight piece: one radius out from
 * the edge, along the cushion's normal. At a rounded tip: where the ball's way at the start of the tick comes
 * within that distance of the tip (or, if it never does, toward where the ball was at the start of the tick).
 * @param {TableGeometry} geo @param {number} R
 * @param {number} qx @param {number} qy @param {number} qz   the touched point on the cushion edge (from the event)
 * @param {number} px @param {number} py @param {number} pz   the ball's centre at the start of the tick
 * @param {number} vx @param {number} vz                     the ball's speed along the felt at the start of the tick
 * @returns {number[]} [x, z]
 */
function cushionCentre(geo, R, qx, qy, qz, px, py, pz, vx, vz) {
  const dy = py - qy;
  const h = dy * dy < R * R ? Math.sqrt(R * R - dy * dy) : 0;
  let best = 1e9, nx = 0, nz = 0, tip = false;
  for (let i = 0; i < geo.cushions.length; i++) {
    const c = geo.cushions[i];
    const s = (qx - c.ax) * c.ux + (qz - c.az) * c.uz;
    const cs = s < 0 ? 0 : s > c.len ? c.len : s;
    const dx = qx - (c.ax + c.ux * cs), dz = qz - (c.az + c.uz * cs);
    const d = dx * dx + dz * dz;
    if (d < best) {
      best = d;
      if (s > 1e-9 && s < c.len - 1e-9) { nx = c.nx; nz = c.nz; tip = false; }
      else {
        tip = true;
        const tx = px - qx, tz = pz - qz, tl = Math.sqrt(tx * tx + tz * tz);
        if (tl > 1e-12) { nx = tx / tl; nz = tz / tl; } else { nx = c.nx; nz = c.nz; }
      }
    }
  }
  if (tip) {
    // the ray from the start of the tick along the ball's way, against a circle of radius h round the tip
    const vl = Math.sqrt(vx * vx + vz * vz);
    if (vl > 1e-12) {
      const ux = vx / vl, uz = vz / vl, mx = qx - px, mz = qz - pz;
      const b = mx * ux + mz * uz, c = mx * mx + mz * mz - h * h, disc = b * b - c;
      if (disc >= 0) {
        const t = c <= 0 ? 0 : b - Math.sqrt(disc);
        if (t >= 0) return [px + ux * t, pz + uz * t];
      }
    }
  }
  return [qx + nx * h, qz + nz * h];
}

/**
 * The same line without its first `len` metres (the part under the ball).
 * @param {number[]} pts  x, z pairs @param {number} len
 * @returns {number[]}
 */
function trimStart(pts, len) {
  let left = len;
  for (let i = 2; i < pts.length; i += 2) {
    const ax = pts[i - 2], az = pts[i - 1], bx = pts[i], bz = pts[i + 1];
    const d = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
    if (d >= left) {
      const f = d > 0 ? left / d : 0;
      const outPts = [ax + (bx - ax) * f, az + (bz - az) * f];
      for (let j = i; j < pts.length; j++) outPts.push(pts[j]);
      return outPts;
    }
    left -= d;
  }
  return [];
}

/**
 * The same line cut off after `len` metres.
 * @param {number[]} pts  x, z pairs @param {number} len
 * @returns {number[]}
 */
function cutLength(pts, len) {
  if (pts.length < 2) return [];
  /** @type {number[]} */
  const outPts = [pts[0], pts[1]];
  let left = len;
  for (let i = 2; i < pts.length; i += 2) {
    const ax = pts[i - 2], az = pts[i - 1], bx = pts[i], bz = pts[i + 1];
    const d = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
    if (d >= left) {
      const f = d > 0 ? left / d : 0;
      outPts.push(ax + (bx - ax) * f, az + (bz - az) * f);
      return outPts;
    }
    outPts.push(bx, bz);
    left -= d;
  }
  return outPts;
}

/**
 * Item 60: the same line laid out again with a point every `spacing` metres along it from its start, and its end.
 * So the drawn points sit at fixed distances along the ball's way, not where the ticks happened to fall.
 * @param {number[]} pts  x, z pairs @param {number} spacing
 * @returns {number[]}
 */
function evenly(pts, spacing) {
  const n = pts.length;
  if (n <= 4 || !(spacing > 0)) return pts.slice();
  /** @type {number[]} */
  const outPts = [pts[0], pts[1]];
  let s = 0, next = spacing;
  for (let i = 2; i < n; i += 2) {
    const ax = pts[i - 2], az = pts[i - 1], dx = pts[i] - ax, dz = pts[i + 1] - az;
    const d = Math.sqrt(dx * dx + dz * dz);
    while (d > 0 && next <= s + d) {
      const f = (next - s) / d;
      outPts.push(ax + dx * f, az + dz * f);
      next += spacing;
    }
    s += d;
  }
  const lx = pts[n - 2], lz = pts[n - 1];
  const ex = lx - outPts[outPts.length - 2], ez = lz - outPts[outPts.length - 1];
  if (ex * ex + ez * ez < 1e-12 && outPts.length > 2) { outPts[outPts.length - 2] = lx; outPts[outPts.length - 1] = lz; }
  else outPts.push(lx, lz);
  return outPts;
}
