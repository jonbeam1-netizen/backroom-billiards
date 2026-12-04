// Item 157: the hover camera after your own shot (Jon, 2026-12-04: the camera moves up "like we have for spacebar",
// hovers over the table and shows the play "in a seamless visually pleasing way"; a tiny shot does not zoom all the
// way out; "try keeping the table centered on the screen as best as possible"; "keep it simple but tasteful").
// Drawing only: it places the camera; it never changes the game.
//
// How it works:
// - At the strike the shot has been played ahead (hoverAhead.js): the points every moving ball passes through and the
//   pockets they drop into. The frame is decided ONCE from those points.
// - Hold: the camera stays where it was for holdSec, so you see the cue stick hit the cue ball.
// - Then ONE eased move (smootherstep: starts and stops at rest) up and back to the hover place, turning about the
//   point it looks at (an arc: it rises and pulls back, never sweeps low over the balls). Its time grows with how far
//   it goes, so its fastest moment stays under maxDegPerSec and maxMetresPerSec (between minSec and maxSec). The cue
//   stick fades out over the first cueFadeSec of the move so it never blocks the view. Then it holds still.
//   The camera must hold still at least settleSec before the balls stop (known from the look ahead). For a short roll
//   it rises only part of the way: the same arc at the same calm speed, stopped early. Under leastRise of the way, or
//   under shortestSec of move, it stays behind the cue ball as before (never up just to come straight back down).
// - The frame: the camera keeps the shot's own heading (no spinning the table round, no jump to a side view) and
//   backs up and rises until every point is inside the free part of the screen (the window less the HUD at the top
//   and the help line at the bottom, less marginPx), so no ball ever goes behind you. The frame is never smaller than
//   minFrame metres each way. How big it is (0: minFrame, 1: the whole table) sets:
//     the pitch: pitchSmallDeg for a small frame up to pitchBigDeg for the whole table (never straight down);
//     the centring: the play itself as it is seen (where the balls are while the camera holds still: the late part of
//       the paths, where they stop and the pockets; not the padding up to minFrame; the near
//       part looks bigger) sits in the middle of the free part of the screen, pulled toward the whole table sitting
//       there the bigger the frame (exactly the table from centreFull on);
//     the squaring: from squareFrom to squareFull the heading eases toward the nearest of the table's four long and
//       short directions, by at most squareMaxDeg, so a whole-table view sits square and centred;
//     from wholeFrom on, the frame holds the whole table to the outer edge of the wood, which may come to
//       wholeMarginPx of the free part (so the table fills it as much as the heading allows).
//     item 167 (Jon, 2026-12-04: "do what ever widescreen fix you think is best"): in a wide window (the free part's
//       width over its height from wide.fromAspect, fully from wide.fullAspect) a big frame may turn further from the
//       shot's heading, up to wide.maxDeg in all instead of squareMaxDeg, to the heading that shows the whole table
//       largest in the free part: a three-quarter view from the shooter's side. It never turns to within
//       wide.sideMinDeg of a flat side-on view (unless the shot's own heading is already that near), and only when it
//       gains at least wide.minGain of the table's size on the screen. The turn is part of the one eased move (the
//       speed caps still hold); a narrow window keeps the old choice.
//   Centring as seen lets the camera come nearer than centring on the frame's plain middle; it never comes nearer
//   than nearShare x (1 - size) of that distance (a small or slanted frame would otherwise look too close and steep).
// - Safety net: if a ball leaves the frame anyway (a nudge, or online the prediction is a little off), the frame
//   grows to take it in, slowly and smoothly (about growSec), never shrinking while the balls roll.
// - When the balls stop, view/glideHome.js glides home from wherever the hover is, with its own calmer timing
//   (homeMinSec, homeMaxSec, homeMaxDegPerSec, homeMaxMetresPerSec; takeHome), ending exactly where it did before.
// Numbers: data/controls.json camera.hover. enabled false: this is not made and the camera stays behind the cue ball
// during the roll as before.

const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a, b, x) => { const t = clamp01((x - a) / Math.max(1e-6, b - a)); return t * t * (3 - 2 * t); };
const smoother = x => { const t = clamp01(x); return t * t * t * (t * (t * 6 - 15) + 10); };
const PEAK = 1.875;   // smootherstep's fastest point: 1.875 x the distance / the time
const wrap = a => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
const lerp = (a, b, u) => a + (b - a) * u;

/**
 * @typedef {Object} HoverConfig   data/controls.json camera.hover
 * @property {boolean} enabled
 * @property {number} holdSec  @property {number} minSec  @property {number} maxSec
 * @property {number} maxDegPerSec  @property {number} maxMetresPerSec
 * @property {number} pitchSmallDeg  @property {number} pitchBigDeg
 * @property {number} minFrame  @property {number} centreFull
 * @property {number} squareFrom  @property {number} squareFull  @property {number} squareMaxDeg
 * @property {number} wholeFrom  @property {number} nearShare  @property {number} settleSec  @property {number} shortestSec  @property {number} leastRise
 * @property {number} marginPx  @property {number} wholeMarginPx  @property {number} growSec  @property {number} cueFadeSec
 * @property {number} homeMinSec  @property {number} homeMaxSec  @property {number} homeMaxDegPerSec  @property {number} homeMaxMetresPerSec
 */

/**
 * A pose: the point the camera centres on (c), its heading (th, radians: the way it looks along the felt, atan2(z, x)),
 * how far it looks down at that point (ph, radians), how far it is from it (d, metres), and where it actually looks
 * relative to c (off), so c lands in the middle of the free part of the screen.
 * @typedef {{c:number[], th:number, ph:number, d:number, off:number[]}} Pose
 */

/**
 * @param {HoverConfig} cfg
 * @param {{hw:number, hl:number, ox:number, oz:number, R:number, hT:number, fovDeg:number}} ctx   the table (felt half
 *        width and length, outer half width and length as drawn, ball radius, rail top) and the camera's upright view angle
 */
export function createHoverCam(cfg, ctx) {
  const tV = Math.tan(ctx.fovDeg * Math.PI / 360);
  /** @type {'idle'|'hold'|'move'|'hover'|'stay'} */
  let phase = 'idle';
  let planId = -1, t = 0, moveT = 0, T = 0, grows = 0;
  /** @type {number[]} */ let pts = [];        // x, y, z triples: the points that must stay in the picture
  /** @type {number[]} */ let act = [];        // the play itself (paths and pockets) without the padding up to minFrame
  let rise = 1;                                 // share of the full move made (under 1: a short roll's smaller rise)
  let up = false;                               // the camera hovered in the last roll (its glide home is calmer)
  /** @type {Pose|null} */ let start = null;  // where the move starts
  /** @type {Pose|null} */ let goal = null;   // where the frame wants to be (grows with the safety net)
  /** @type {Pose|null} */ let shown = null;  // the hover place now: follows goal smoothly
  let vel = new Float64Array(9);
  let size = 0, frameW = 0, frameL = 0, turnDeg = 0, wideDeg = 0, whole = false;
  let lastW = 1, lastH = 1;
  /** @type {{left:number, top:number, right:number, bottom:number}|null} */
  let room = null;
  // the free part of the screen in NDC, and its middle
  const B = { xl: -1, xr: 1, yb: -1, yt: 1, cx: 0, cy: 0, asp: 1 };
  const out = { pos: [0, 0, 0], look: [0, 0, 0] };

  /** The margin: a whole-table frame may come closer to the edge of the free part (wholeMarginPx). */
  const margin = () => (whole ? cfg.wholeMarginPx ?? cfg.marginPx : cfg.marginPx);
  /** The free part of the screen for this window, less the margin (and half the margin for the safety net's check). */
  function bounds(w, h, marginPx) {
    const r = room || { left: 0, top: 0, right: 0, bottom: 0 };
    let x0 = r.left + marginPx, x1 = w - r.right - marginPx, y0 = r.top + marginPx, y1 = h - r.bottom - marginPx;
    if (x1 - x0 < w * 0.3) { x0 = w * 0.35; x1 = w * 0.65; }
    if (y1 - y0 < h * 0.3) { y0 = h * 0.35; y1 = h * 0.65; }
    B.xl = x0 / w * 2 - 1; B.xr = x1 / w * 2 - 1; B.yt = 1 - y0 / h * 2; B.yb = 1 - y1 / h * 2;
    B.cx = (B.xl + B.xr) / 2; B.cy = (B.yt + B.yb) / 2; B.asp = w / h;
  }

  // the camera's axes for a forward way (no roll: right stays level)
  const F = [0, 0, 0], Rt = [0, 0, 0], U = [0, 0, 0];
  function axes(th, ph) {
    const cp = Math.cos(ph);
    F[0] = cp * Math.cos(th); F[1] = -Math.sin(ph); F[2] = cp * Math.sin(th);
    Rt[0] = -Math.sin(th); Rt[1] = 0; Rt[2] = Math.cos(th);
    U[0] = Rt[1] * F[2] - Rt[2] * F[1]; U[1] = Rt[2] * F[0] - Rt[0] * F[2]; U[2] = Rt[0] * F[1] - Rt[1] * F[0];
  }
  /** Where a point lands on the screen (NDC) from P looking along the current axes; null when behind or too near. */
  const ndc = [0, 0];
  function project(P, x, y, z) {
    const vx = x - P[0], vy = y - P[1], vz = z - P[2];
    const c = vx * F[0] + vy * F[1] + vz * F[2];
    if (c < 0.05) return false;
    ndc[0] = (vx * Rt[0] + vy * Rt[1] + vz * Rt[2]) / (c * tV * B.asp);
    ndc[1] = (vx * U[0] + vy * U[1] + vz * U[2]) / (c * tV);
    return true;
  }
  /**
   * The camera at P turned so that the point C lands in the middle of the free part of the screen. Leaves the axes set.
   * @returns {{th:number, ph:number}}
   */
  function orient(P, C) {
    const vx = C[0] - P[0], vy = C[1] - P[1], vz = C[2] - P[2];
    let th = Math.atan2(vz, vx), ph = Math.atan2(-vy, Math.hypot(vx, vz));
    const ta = Math.atan(B.cx * tV * B.asp), tb = Math.atan(B.cy * tV);
    for (let k = 0; k < 6; k++) {
      axes(th, ph);
      if (!project(P, C[0], C[1], C[2])) break;
      th += (Math.atan(ndc[0] * tV * B.asp) - ta) / Math.max(0.2, Math.cos(ph));
      ph -= Math.atan(ndc[1] * tV) - tb;
    }
    axes(th, ph);
    return { th, ph };
  }
  /** The camera's place for a pose. @param {Pose} p @param {number[]} o */
  function place(p, o) {
    const cp = Math.cos(p.ph);
    o[0] = p.c[0] - p.d * cp * Math.cos(p.th); o[1] = p.c[1] + p.d * Math.sin(p.ph); o[2] = p.c[2] - p.d * cp * Math.sin(p.th);
  }
  const P = [0, 0, 0];
  /** Every point of set inside the free part of the screen from the camera at P (axes set by orient). @param {number[]} set @param {number} slack NDC */
  function allIn(set, slack) {
    for (let i = 0; i < set.length; i += 3) {
      if (!project(P, set[i], set[i + 1], set[i + 2])) return false;
      if (ndc[0] < B.xl - slack || ndc[0] > B.xr + slack || ndc[1] < B.yb - slack || ndc[1] > B.yt + slack) return false;
    }
    return true;
  }
  /**
   * The nearest distance at which every point fits, for this centre, heading and pitch; with the look offset that
   * puts the centre in the middle of the free part of the screen.
   * @returns {Pose}
   */
  function fit(set, c, th, ph, dMin) {
    const p = { c, th, ph, d: 0, off: [0, 0, 0] };
    let lo = Math.max(0.15, dMin || 0), hi = 14;
    p.d = lo; place(p, P); orient(P, c);
    if (!allIn(set, 0)) {
      for (let k = 0; k < 26; k++) {
        p.d = (lo + hi) / 2; place(p, P); orient(P, c);
        if (allIn(set, 0)) hi = p.d; else lo = p.d;
      }
      p.d = hi;
    }
    place(p, P);
    orient(P, c);
    // where it looks: along its forward way, as far as the centre is
    const dist = Math.hypot(c[0] - P[0], c[1] - P[1], c[2] - P[2]);
    p.off = [P[0] + F[0] * dist - c[0], P[1] + F[1] * dist - c[1], P[2] + F[2] * dist - c[2]];
    return p;
  }

  /**
   * The point to centre on so that set, as it is seen (the near part looks bigger), sits in the middle of the free
   * part of the screen: a few rounds of fit, look where the picture of set lands, and move the centre the other way.
   * @param {number[]} set  the points that must fit (they set the distance) @param {number[]} c0  where to start
   * @param {number} th @param {number} ph @param {number} dMin  never nearer than this
   * @param {number[]} box  the points to centre (the play itself, not the padding up to minFrame)
   */
  function seenCentre(set, c0, th, ph, dMin, box) {
    const c = c0.slice();
    for (let k = 0; k < 5; k++) {
      const p = fit(set, c, th, ph, dMin);
      place(p, P); orient(P, c);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < box.length; i += 3) {
        if (!project(P, box[i], box[i + 1], box[i + 2])) continue;
        x0 = Math.min(x0, ndc[0]); x1 = Math.max(x1, ndc[0]); y0 = Math.min(y0, ndc[1]); y1 = Math.max(y1, ndc[1]);
      }
      if (!(x1 >= x0)) break;
      const ex = (x0 + x1) / 2 - B.cx, ey = (y0 + y1) / 2 - B.cy, dist = p.d;
      const across = ex * dist * tV * B.asp, along = ey * dist * tV / Math.max(0.3, Math.sin(ph));
      c[0] += -Math.sin(th) * across + Math.cos(th) * along;
      c[2] += Math.cos(th) * across + Math.sin(th) * along;
      if (Math.abs(ex) < 0.004 && Math.abs(ey) < 0.004) break;
    }
    return c;
  }
  /**
   * The frame's centre: the play itself (the paths and pockets, not the padding up to minFrame) as seen in the middle
   * of the free part of the screen, pulled toward the whole table as seen in the middle, the more the bigger the frame
   * (fully from centreFull on).
   */
  function centreFor(th, ph, dMin) {
    const b = boxOf(), w = Math.min(1, size / Math.max(1e-3, cfg.centreFull));
    const cf = seenCentre(pts, [(b[0] + b[1]) / 2, 0, (b[2] + b[3]) / 2], th, ph, dMin, act.length ? act : pts);
    if (w <= 0) return cf;
    const ct = seenCentre(tableSet, [0, 0, 0], th, ph, 0, tableSet);
    return [lerp(cf[0], ct[0], w), 0, lerp(cf[2], ct[2], w)];
  }
  /**
   * The hover pose for the points now: centred as seen (centreFor), but never nearer than nearShare of the distance
   * the frame needs when its plain middle (pulled toward the table's middle as above) is the centre: centring as seen
   * lets the camera come closer, and for a small or slanted frame that can be too close and steep in perspective.
   * The share shrinks with the frame's size (none for the whole table, which is symmetric and looks right).
   * @param {number} th @param {number} ph @param {number} [dMin]
   */
  function poseFor(th, ph, dMin) {
    const b = boxOf(), w = Math.min(1, size / Math.max(1e-3, cfg.centreFull));
    const plain = fit(pts, [lerp((b[0] + b[1]) / 2, 0, w), 0, lerp((b[2] + b[3]) / 2, 0, w)], th, ph, 0);
    const floor = Math.max(dMin || 0, plain.d * cfg.nearShare * (1 - size));
    return fit(pts, centreFor(th, ph, floor), th, ph, floor);
  }
  const tableSet = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) tableSet.push(sx * ctx.ox, ctx.hT, sz * ctx.oz);
  function boxOf() {
    const b = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < pts.length; i += 3) { b[0] = Math.min(b[0], pts[i]); b[1] = Math.max(b[1], pts[i]); b[2] = Math.min(b[2], pts[i + 2]); b[3] = Math.max(b[3], pts[i + 2]); }
    return b;
  }

  /**
   * The hover place for the plan's points, from the camera's heading now.
   * @param {number[]} plan  x, z pairs @param {number[]} at  seconds after the strike for each point
   * @param {number} th0 @param {number} late  seconds after the strike the camera will hold still
   */
  function frameFor(plan, at, th0, late) {
    const y = ctx.R;
    pts = []; act = [];
    for (let i = 0; i + 1 < plan.length; i += 2) {
      pts.push(plan[i], y, plan[i + 1]);
      // the play to centre: where the balls are while the camera holds still (from `late` on: the late part of the
      // paths, the places they stop and the pockets); the early part of the paths only has to fit in the picture
      if (!at || at[i / 2] >= late) act.push(plan[i], y, plan[i + 1]);
    }
    if (!pts.length) pts.push(0, y, 0);
    // a roll over before then: all of it
    if (!act.length) for (let i = 0; i < pts.length; i += 3) act.push(pts[i], pts[i + 1], pts[i + 2]);
    // never smaller than minFrame each way
    let b = boxOf();
    const mf = cfg.minFrame;
    const mx = (b[0] + b[1]) / 2, mz = (b[2] + b[3]) / 2;
    if (b[1] - b[0] < mf) { pts.push(mx - mf / 2, y, mz, mx + mf / 2, y, mz); }
    if (b[3] - b[2] < mf) { pts.push(mx, y, mz - mf / 2, mx, y, mz + mf / 2); }
    b = boxOf();
    frameW = b[1] - b[0]; frameL = b[3] - b[2];
    const diag = Math.hypot(2 * ctx.hw, 2 * ctx.hl), dMinF = Math.hypot(mf, mf);
    size = clamp01((Math.hypot(frameW, frameL) - dMinF) / Math.max(1e-3, diag - dMinF));
    whole = size >= cfg.wholeFrom;
    if (whole) pts.push(...tableSet);
    bounds(lastW, lastH, margin());
    // the heading: the shot's own, eased toward the nearest table direction for big frames (at most squareMaxDeg)
    const ax = Math.round(th0 / (Math.PI / 2)) * (Math.PI / 2);
    const capT = cfg.squareMaxDeg * Math.PI / 180;
    const turn = Math.max(-capT, Math.min(capT, wrap(ax - th0))) * smooth(cfg.squareFrom, cfg.squareFull, size);
    turnDeg = turn * 180 / Math.PI;
    const ph = lerp(cfg.pitchSmallDeg, cfg.pitchBigDeg, size) * Math.PI / 180;
    const th = wideHeading(th0, th0 + turn, ph);
    wideDeg = wrap(th - th0 - turn) * 180 / Math.PI;
    return poseFor(th, ph, 0);
  }
  /**
   * Item 167: the heading for a big frame in a wide window: from the squared heading thSq, the one within wide.maxDeg
   * of the shot's heading th0 that shows the whole table largest (its outer edge's area on the screen), kept off a
   * flat side-on view; thSq when the window is narrow, the frame small, or the gain under wide.minGain.
   * @param {number} th0 @param {number} thSq @param {number} ph
   */
  function wideHeading(th0, thSq, ph) {
    const wd = cfg.wide;
    if (!wd || wd.enabled === false) return thSq;
    const freeAsp = (B.xr - B.xl) * lastW / Math.max(1, (B.yt - B.yb) * lastH);
    const k = smooth(wd.fromAspect, wd.fullAspect, freeAsp) * smooth(cfg.squareFrom, cfg.squareFull, size);
    if (k <= 0) return thSq;
    const cap = lerp(cfg.squareMaxDeg, wd.maxDeg, k) * Math.PI / 180, side = wd.sideMinDeg * Math.PI / 180;
    const offSide = th => Math.min(Math.abs(wrap(th)), Math.abs(wrap(th - Math.PI)));   // from a heading across the table
    const sqSide = offSide(thSq);
    const area = th => tableArea(fit(tableSet, [0, 0, 0], th, ph, 0));
    const base = area(thSq);
    let best = thSq, bestA = base;
    const steps = Math.max(2, Math.round(2 * cap / (Math.PI / 90)));   // every 2 degrees
    for (let i = 0; i <= steps; i++) {
      const th = th0 - cap + 2 * cap * i / steps;
      if (offSide(th) < side && offSide(th) < sqSide) continue;
      const a = area(th);
      // a clearly larger table wins; an equal one only when it turns less
      if (a > bestA * 1.002 || (a > bestA * 0.998 && Math.abs(wrap(th - th0)) < Math.abs(wrap(best - th0)))) { best = th; bestA = a; }
    }
    return bestA >= base * (1 + (wd.minGain || 0)) ? best : thSq;
  }
  /** The table's outer edge as a share of the free part's area, from a pose (shoelace on the four corners as seen). @param {Pose} p */
  function tableArea(p) {
    place(p, P); orient(P, p.c);
    const q = [];
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { if (!project(P, sx * ctx.ox, ctx.hT, sz * ctx.oz)) return 0; q.push(ndc[0], ndc[1]); }
    let a = 0;
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; a += q[i * 2] * q[j * 2 + 1] - q[j * 2] * q[i * 2 + 1]; }
    return Math.abs(a) / 2 / Math.max(1e-6, (B.xr - B.xl) * (B.yt - B.yb));
  }

  /** The pose between a and b, u of the way (round the look point: an arc). @param {Pose} a @param {Pose} b @param {number} u @param {Pose} o */
  function mix(a, b, u, o) {
    for (let k = 0; k < 3; k++) { o.c[k] = lerp(a.c[k], b.c[k], u); o.off[k] = lerp(a.off[k], b.off[k], u); }
    o.th = a.th + wrap(b.th - a.th) * u; o.ph = lerp(a.ph, b.ph, u);
    o.d = Math.exp(lerp(Math.log(a.d), Math.log(b.d), u));
    return o;
  }
  const newPose = () => ({ c: [0, 0, 0], th: 0, ph: 0, d: 1, off: [0, 0, 0] });
  const tmp = newPose(), tmp2 = newPose();
  /** Camera place and look point of a pose into out. @param {Pose} p */
  function emit(p) {
    place(p, out.pos);
    out.look[0] = p.c[0] + p.off[0]; out.look[1] = p.c[1] + p.off[1]; out.look[2] = p.c[2] + p.off[2];
  }
  /**
   * How long the move from a to b takes: sampled along the arc, the fastest stretch of the camera's way and of its
   * turn (per share of the move), so that at the ease's fastest moment neither cap is passed.
   */
  function rawTime(a, b) {
    const N = 48;
    let metres = 0, deg = 0;
    const pa = [0, 0, 0], fa = [0, 0, 0];
    for (let i = 0; i <= N; i++) {
      emit(mix(a, b, i / N, tmp));
      const fx = out.look[0] - out.pos[0], fy = out.look[1] - out.pos[1], fz = out.look[2] - out.pos[2], fl = Math.hypot(fx, fy, fz) || 1;
      if (i) {
        metres = Math.max(metres, N * Math.hypot(out.pos[0] - pa[0], out.pos[1] - pa[1], out.pos[2] - pa[2]));
        deg = Math.max(deg, N * Math.acos(Math.max(-1, Math.min(1, (fx * fa[0] + fy * fa[1] + fz * fa[2]) / fl))) * 180 / Math.PI);
      }
      pa[0] = out.pos[0]; pa[1] = out.pos[1]; pa[2] = out.pos[2]; fa[0] = fx / fl; fa[1] = fy / fl; fa[2] = fz / fl;
    }
    return PEAK * Math.max(deg / Math.max(1, cfg.maxDegPerSec), metres / Math.max(0.05, cfg.maxMetresPerSec));
  }
  /** The move's time: long enough for the caps, between minSec and maxSec. */
  const timeFor = (a, b) => Math.max(cfg.minSec, Math.min(cfg.maxSec, rawTime(a, b)));

  /**
   * The safety net: a moving ball outside the frame the camera is heading for makes the frame grow to take it in
   * (heading and pitch kept; never nearer than before).
   * @param {{x:number, z:number, vx:number, vz:number, where:string}[]} balls
   */
  function guard(balls) {
    if (!goal) return;
    place(goal, P); orient(P, goal.c);
    const slack = 0.02;
    let add = false;
    for (const b of balls) {
      if (!b || b.where !== 'table' || Math.hypot(b.vx, b.vz) < 0.005) continue;
      const ok = project(P, b.x, ctx.R, b.z) && ndc[0] >= B.xl - slack && ndc[0] <= B.xr + slack && ndc[1] >= B.yb - slack && ndc[1] <= B.yt + slack;
      if (ok) continue;
      // take in where it is and where it is heading in the next moments (kept on the table)
      const k = 0.35;
      pts.push(Math.max(-ctx.ox, Math.min(ctx.ox, b.x)), ctx.R, Math.max(-ctx.oz, Math.min(ctx.oz, b.z)));
      pts.push(Math.max(-ctx.ox, Math.min(ctx.ox, b.x + b.vx * k)), ctx.R, Math.max(-ctx.oz, Math.min(ctx.oz, b.z + b.vz * k)));
      add = true;
    }
    if (!add) return;
    grows++;
    // never nearer than before: if the centre moved the fit may come out nearer; keep the old distance then
    goal = poseFor(goal.th, goal.ph, goal.d);
  }
  /** The hover place follows the goal (a critically damped spring on each number: smooth, no overshoot). @param {number} dt */
  function follow(dt) {
    if (!shown || !goal) return;
    const w = 4.74 / Math.max(0.05, cfg.growSec), e = Math.exp(-w * dt);
    const cur = [shown.c[0], shown.c[1], shown.c[2], shown.th, shown.ph, Math.log(shown.d), shown.off[0], shown.off[1], shown.off[2]];
    const tgt = [goal.c[0], goal.c[1], goal.c[2], goal.th, goal.ph, Math.log(goal.d), goal.off[0], goal.off[1], goal.off[2]];
    for (let i = 0; i < 9; i++) {
      const x0 = i === 3 ? wrap(cur[i] - tgt[i]) : cur[i] - tgt[i], b = vel[i] + w * x0;
      cur[i] = tgt[i] + (x0 + b * dt) * e;
      vel[i] = (vel[i] - w * b * dt) * e;
    }
    shown.c[0] = cur[0]; shown.c[1] = cur[1]; shown.c[2] = cur[2]; shown.th = cur[3]; shown.ph = cur[4]; shown.d = Math.exp(cur[5]);
    shown.off[0] = cur[6]; shown.off[1] = cur[7]; shown.off[2] = cur[8];
  }

  return {
    /** The room the HUD leaves in the view behind the ball while the balls roll ({left, top, right, bottom} pixels), or null. */
    setRoom(r) { room = r ? { left: Math.max(0, r.left || 0), top: Math.max(0, r.top || 0), right: Math.max(0, r.right || 0), bottom: Math.max(0, r.bottom || 0) } : null; },
    /**
     * One picture.
     * @param {{plan:import('../hoverAhead.js').HoverPlan|null, active:boolean, dt:number, w:number, h:number,
     *   pos:{x:number, y:number, z:number}, look:{x:number, y:number, z:number},
     *   balls:{x:number, z:number, vx:number, vz:number, where:string}[]}} o
     *   plan: this player's own roll in play (null otherwise); active: the view behind the ball, no jump this picture;
     *   pos, look: where the camera was and looked in the last picture
     * @returns {{pos:number[], look:number[]}|null} where the camera goes and looks, or null: not hovering
     */
    update(o) {
      if (!o.plan || !o.active) { phase = 'idle'; planId = -1; return null; }
      lastW = o.w; lastH = o.h;
      if (o.plan.id !== planId) { planId = o.plan.id; phase = 'hold'; t = 0; moveT = 0; grows = 0; rise = 1; up = false; goal = shown = start = null; vel.fill(0); }
      t += o.dt;
      if (phase === 'hold') {
        if (t < cfg.holdSec || !o.plan.ready) return null;
        // the move starts from where the camera is now
        whole = false; bounds(o.w, o.h, cfg.marginPx);
        const lx = o.look.x, ly = o.look.y, lz = o.look.z;
        const vx = lx - o.pos.x, vy = ly - o.pos.y, vz = lz - o.pos.z;
        start = { c: [lx, ly, lz], th: Math.atan2(vz, vx), ph: Math.atan2(-vy, Math.hypot(vx, vz)), d: Math.max(0.05, Math.hypot(vx, vy, vz)), off: [0, 0, 0] };
        goal = frameFor(o.plan.points, o.plan.at, start.th, t + cfg.minSec);
        shown = { c: goal.c.slice(), th: goal.th, ph: goal.ph, d: goal.d, off: goal.off.slice() };
        T = timeFor(start, goal); rise = 1;
        // a short roll: the camera must hold still at least settleSec before the balls stop, at the same calm speed; so
        // it rises only part of the way (the same arc, stopped early). Under leastRise of the way, or under shortestSec
        // of move, it stays where it is, as before (no quick up and down)
        const left = o.plan.ticks / 60 - t - cfg.settleSec;
        if (left < T) {
          if (left < cfg.shortestSec) { phase = 'stay'; return null; }
          let lo = 0, hi = 1;
          for (let k = 0; k < 16; k++) { const u = (lo + hi) / 2; if (rawTime(start, mix(start, goal, u, tmp2)) <= left) lo = u; else hi = u; }
          if (lo < (cfg.leastRise ?? 0)) { phase = 'stay'; return null; }
          const part = mix(start, goal, lo, newPose());
          goal = part; shown = { c: part.c.slice(), th: part.th, ph: part.ph, d: part.d, off: part.off.slice() };
          rise = lo; T = left;
        }
        phase = 'move'; moveT = 0; up = true;
      }
      if (phase === 'stay') return null;
      bounds(o.w, o.h, margin());
      if (rise >= 1) guard(o.balls);   // a smaller rise does not frame everything; it is not grown
      follow(o.dt);
      if (phase === 'move') {
        moveT += o.dt;
        if (moveT >= T) phase = 'hover';
        emit(mix(start, shown, smoother(moveT / T), tmp2));
      } else emit(shown);
      return out;
    },
    /**
     * The glide home's own timing when the camera hovered in the last roll (it comes down from high up, so it takes
     * longer: camera.hover homeMinSec, homeMaxSec, homeMaxDegPerSec, homeMaxMetresPerSec); null when it did not.
     * Taken once: the next glide home after that is a normal one.
     */
    takeHome() {
      const caps = up ? { minSec: cfg.homeMinSec, maxSec: cfg.homeMaxSec, maxDegPerSec: cfg.homeMaxDegPerSec, maxMetresPerSec: cfg.homeMaxMetresPerSec } : null;
      up = false;
      return caps;
    },
    /** How much of the cue stick shows (it fades out as the camera starts to rise). */
    cueShow() {
      if (phase === 'move') return 1 - smoother(moveT / Math.max(0.01, cfg.cueFadeSec));
      // item 162: a roll the camera stays for: the cue stick fades out the same way after the hold (it no longer vanishes)
      if (phase === 'stay') return 1 - smoother((t - cfg.holdSec) / Math.max(0.01, cfg.cueFadeSec));
      return phase === 'hover' ? 0 : 1;
    },
    /** Test only. */
    info() {
      const g = goal;
      let target = null, outside = -1;
      if (g) {
        bounds(lastW, lastH, margin()); place(g, P); orient(P, g.c); outside = 0;
        for (let i = 0; i < pts.length; i += 3) if (!project(P, pts[i], pts[i + 1], pts[i + 2]) || ndc[0] < B.xl - 1e-6 || ndc[0] > B.xr + 1e-6 || ndc[1] < B.yb - 1e-6 || ndc[1] > B.yt + 1e-6) outside++;
      }
      if (g) { place(g, P); target = { headingDeg: +(g.th * 180 / Math.PI).toFixed(2), pitchDeg: +(g.ph * 180 / Math.PI).toFixed(2), d: +g.d.toFixed(3), height: +P[1].toFixed(3),
        pos: P.map(v => +v.toFixed(3)), look: [0, 1, 2].map(k => +(g.c[k] + g.off[k]).toFixed(3)), play: act.filter((v, i) => i % 3 !== 1).map(v => +v.toFixed(3)), centre: g.c.map(v => +v.toFixed(3)), turnDeg: +turnDeg.toFixed(2), wideDeg: +wideDeg.toFixed(2), frame: [+frameW.toFixed(3), +frameL.toFixed(3)], size: +size.toFixed(3), whole }; }
      bounds(lastW, lastH, 0);
      // how much of the free part of the screen (no margin) the table's outer edge fills, width and height
      let fill = null;
      if (g) {
        place(g, P); orient(P, g.c);
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < tableSet.length; i += 3) if (project(P, tableSet[i], tableSet[i + 1], tableSet[i + 2])) {
          x0 = Math.min(x0, ndc[0]); x1 = Math.max(x1, ndc[0]); y0 = Math.min(y0, ndc[1]); y1 = Math.max(y1, ndc[1]);
        }
        fill = [+((x1 - x0) / (B.xr - B.xl)).toFixed(3), +((y1 - y0) / (B.yt - B.yb)).toFixed(3), +tableArea(g).toFixed(3)];   // item 167: and its area share
      }
      // where the middle of the play (paths and pockets) sits in the free part: 0..1 across from the left, down from the top
      let playAt = null;
      if (g && act.length) {
        place(g, P); orient(P, g.c);
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < act.length; i += 3) if (project(P, act[i], act[i + 1], act[i + 2])) {
          x0 = Math.min(x0, ndc[0]); x1 = Math.max(x1, ndc[0]); y0 = Math.min(y0, ndc[1]); y1 = Math.max(y1, ndc[1]);
        }
        playAt = [+(((x0 + x1) / 2 - B.xl) / (B.xr - B.xl)).toFixed(3), +((B.yt - (y0 + y1) / 2) / (B.yt - B.yb)).toFixed(3)];
      }
      return { phase, fill, playAt, rise: +rise.toFixed(3), up, t: +t.toFixed(3), moveT: +moveT.toFixed(3), T: +T.toFixed(3), grows, points: pts.length / 3, outside, target,
        free: { xl: +B.xl.toFixed(4), xr: +B.xr.toFixed(4), yb: +B.yb.toFixed(4), yt: +B.yt.toFixed(4) }, room: room ? { ...room } : null };
    },
  };
}
