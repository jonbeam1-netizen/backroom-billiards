// Item 157: the hover camera's look ahead. At the strike of this player's own shot the shot is played to its end on a
// copy of the table with the real rules (rules/index.js step on a cloneState copy, as the computer player and the aim
// help already do), and every moving ball's path is written down as a few points on the felt: where it started, a
// point every pointStep metres along its way, where it stopped, and the pocket it drops into. A ball that leaves the
// table counts only up to where it leaves (points are kept inside the table's outer edge). view/hoverCam.js frames
// these points. Read only: the real state is never touched, and nothing here changes the game.
// The work is spread over a few pictures (at most msPerFrame milliseconds each) so the shot never hitches; the
// camera's hold at the strike covers that time.
// Numbers: data/controls.json camera.hover (aheadMsPerFrame, aheadMaxTicks, pointStep).

import { step, cloneState, buildTable } from './rules/index.js';

/**
 * What the view is given (FrameInfo.hover).
 * @typedef {Object} HoverPlan
 * @property {number} id        a new number for every shot
 * @property {boolean} ready    the look ahead has finished (points is complete)
 * @property {number[]} points  x, z pairs on the felt: every moving ball's path and the pockets balls drop into
 * @property {number[]} at      for each point: seconds after the strike the ball was there (a ball's first point: when it started moving)
 * @property {number} ticks     how many ticks the roll was played ahead
 * @property {number} ms        what the look ahead cost in all, milliseconds
 * @property {number} maxSliceMs  the most it cost in one picture
 */

/**
 * @param {{table:Object, physics:Object}} data
 * @param {{aheadMsPerFrame?:number, aheadMaxTicks?:number, pointStep?:number}} cfg   data/controls.json camera.hover
 */
export function createHoverAhead(data, cfg) {
  const budget = cfg.aheadMsPerFrame > 0 ? cfg.aheadMsPerFrame : 3;
  const maxTicks = cfg.aheadMaxTicks > 0 ? cfg.aheadMaxTicks : 3600;
  const stepM = cfg.pointStep > 0 ? cfg.pointStep : 0.03;
  let ids = 0;
  /** @type {any} */
  let job = null;
  /** @type {HoverPlan|null} */
  let plan = null;
  let live = false;   // the plan's shot has been played in the real game (its roll is the one in play)
  let planTick = -1;  // the tick the plan's shot is played at
  /** @type {HoverPlan|null} */
  let lastPlan = null;   // test only: the last plan, kept after its roll

  /** A point inside the table's outer edge. */
  const keep = (j, x, z) => { j.plan.points.push(Math.max(-j.ox, Math.min(j.ox, x)), Math.max(-j.oz, Math.min(j.oz, z))); j.plan.at.push((j.s.tick - j.tick) / 60); };

  /** Notes where each ball is after a tick of the copy. @param {any} j */
  function look(j) {
    const balls = j.s.balls;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i], w = j.watch[i];
      if (!w || w.done) continue;
      if (b.where !== 'table') {
        if (w.moved || b.where === 'potted') {
          if (!w.moved) keep(j, w.x, w.z);
          if (b.where === 'potted' && b.pocket >= 0 && j.geo.pockets[b.pocket]) { const p = j.geo.pockets[b.pocket]; keep(j, p.x, p.z); }
        }
        w.done = true;
        continue;
      }
      // in the air over the rail, or beyond it: only up to where it leaves the table (kept inside its outer edge)
      const d = Math.hypot(b.x - w.x, b.z - w.z);
      if (d >= stepM) {
        if (!w.moved) { keep(j, w.x, w.z); w.moved = true; }
        keep(j, b.x, b.z);
        w.x = b.x; w.z = b.z;
      }
      w.lx = b.x; w.lz = b.z;
    }
  }

  /** The end of the roll: every ball that moved gets its last place. @param {any} j */
  function finish(j) {
    for (let i = 0; i < j.watch.length; i++) {
      const w = j.watch[i];
      if (w && !w.done && w.moved) keep(j, w.lx, w.lz);
    }
    j.plan.ready = true;
    job = null;
  }

  return {
    /**
     * The strike: starts the look ahead of `shot` from `state` (the table at rest, before the shot is applied).
     * @param {import('./rules/types.js').GameState} state
     * @param {import('./rules/types.js').ShootAction} shot
     */
    start(state, shot) {
      const t0 = performance.now();
      const s = cloneState(state);
      const tick = s.tick;
      step(s, data, [shot]);
      const geo = buildTable(data, s.size, /** @type {any} */ (s).ballSize);
      plan = { id: ++ids, ready: false, points: [], at: [], ticks: 1, ms: 0, maxSliceMs: 0 };
      live = false; planTick = tick; lastPlan = plan;
      const watch = state.balls.map(b => (b.where === 'table' ? { x: b.x, z: b.z, lx: b.x, lz: b.z, moved: false, done: false } : null));
      job = { s, geo, plan, tick, watch, ox: geo.outerHalfW, oz: geo.outerHalfL };
      look(job);
      const ms = performance.now() - t0;
      plan.ms += ms; plan.maxSliceMs = Math.max(plan.maxSliceMs, ms);
      if (s.phase !== 'rolling') finish(job);
    },
    /** One picture's share of the look ahead (at most the budget in milliseconds). */
    work() {
      const j = job;
      if (!j) return;
      const t0 = performance.now();
      let n = 0;
      while (j.s.phase === 'rolling' && j.plan.ticks < maxTicks) {
        step(j.s, data, []);
        j.plan.ticks++;
        if (j.s.phase === 'rolling') look(j);
        if ((++n & 7) === 0 && performance.now() - t0 > budget) break;
      }
      const ms = performance.now() - t0;
      j.plan.ms += ms; j.plan.maxSliceMs = Math.max(j.plan.maxSliceMs, ms);
      if (j.s.phase !== 'rolling' || j.plan.ticks >= maxTicks) finish(j);
    },
    /**
     * A shot was played in the real game at this tick: the plan is for it only if it was started from that tick.
     * @param {number} tick
     */
    played(tick) {
      if (plan && planTick === tick) live = true;
      else { plan = null; job = null; live = false; }
    },
    /** Forget the plan (a skipped roll, a new rack, the table closing). */
    clear() { plan = null; job = null; live = false; },
    /**
     * The plan for the view while its roll is in play, or null.
     * @param {import('./rules/types.js').GameState} state
     * @returns {HoverPlan|null}
     */
    forView(state) {
      if (!plan || !live) return null;
      if (state.phase !== 'rolling') { plan = null; job = null; live = false; return null; }
      return plan;
    },
    /** Test only. */
    info() { const p = lastPlan; return p ? { id: p.id, ready: p.ready, live: live && p === plan, ticks: p.ticks, ms: +p.ms.toFixed(2), maxSliceMs: +p.maxSliceMs.toFixed(2), points: p.points.length / 2 } : null; },
  };
}
