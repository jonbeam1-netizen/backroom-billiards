// The glide home and the tilt limit's ease (camera, 2026-12-03, Jon's "a very smooth experience"). Drawing only: it
// hands view/gameView.js a share to multiply what is left of a glide by, and an eased tilt limit; it never changes the game.
//
// - The glide home: when aiming starts again after the balls stop, the camera moves from where it stood to its new
//   place behind the cue ball (round the cue ball, item 143, when camera.glideHome.orbit is on). It starts from rest and
//   eases in and out (smoothstep) over a time that grows with the distance, so the fastest point stays under
//   maxDegPerSec and maxMetresPerSec (between minSec and maxSec), and it never overshoots.
// - Aiming stays immediate: the camera's place behind the ball still follows the aim exactly as before; the glide is
//   only what is left of the old place on top of it, fading out. The aim, the cue and the aim lines are not touched.
// - If the aim is set within restartSec of the glide's start (item 130 turns the cue to face a ball a picture after
//   aiming starts), the glide starts again from where it is, while it is still hardly moving.
//   A new roll, the standing view of another player's turn, or a jump of the camera ends a glide where it is.
// - The tilt limit (the waiting player's standing view, items 43, 91 and 100: the bottom of the picture stops at the
//   table's outer edge) is worked out from where the camera is. While the camera walks to the side of the table the
//   limit can fall; a falling limit is followed by a critically damped spring (about limitSec to get there, no
//   overshoot); a rising limit is followed at once.
// Item 156 (2026-12-04): looking around after a shot, the backing away and the crane were taken out, so the glide's
// "turn" part (which brought those home) went too. The older version is in archive/camera-2026-12-04/glideHome.js.
// Numbers: data/controls.json camera.glideHome. enabled false: none of this is made and the camera glides as before.

const smooth01 = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/**
 * @typedef {Object} GlideHomeConfig   data/controls.json camera.glideHome
 * @property {boolean} enabled
 * @property {number} minSec   the shortest glide, seconds
 * @property {number} maxSec   the longest glide, seconds
 * @property {number} maxDegPerSec   the fastest it turns at its fastest point (sets the time for big turns)
 * @property {number} maxMetresPerSec   the fastest the camera moves at its fastest point (sets the time for big moves)
 * @property {number} limitSec   about how long a falling tilt limit takes to be followed, seconds
 * @property {number} restartSec   if the aim is set this soon after the glide started (item 130 faces the cue a picture later), it starts again from there
 */

/** @param {GlideHomeConfig} cfg */
export function createGlideHome(cfg) {
  let on = false, t = 0, T = 0, left = 1, n = 0;   // the glide's clock: what is left goes from 1 to 0 over T seconds
  let limit = -1, limitV = 0;   // the eased tilt limit (radians, -1: none yet) and how fast it moves
  let starts = 0;
  /**
   * How long a glide over this distance takes: a smoothstep's fastest point is 1.5 x the distance / the time.
   * @param {number} deg  @param {number} metres
   */
  const timeFor = (deg, metres, c) => Math.max(c.minSec, Math.min(c.maxSec, Math.max(
    1.5 * Math.abs(deg) / Math.max(1, c.maxDegPerSec), 1.5 * Math.abs(metres) / Math.max(0.01, c.maxMetresPerSec))));
  return {
    /**
     * Starts the glide home (aiming has started).
     * @param {{deg:number, metres:number, caps?:{minSec:number, maxSec:number, maxDegPerSec:number, maxMetresPerSec:number}|null}} o
     *   the biggest turn (degrees) and move (metres) to glide; caps: other time limits for this glide (item 157: the
     *   glide home from the hover, camera.hover home...), none: this file's own
     */
    start(o) { on = true; t = 0; T = Math.max(1e-3, timeFor(o.deg, o.metres, o.caps || cfg)); left = 1; n = 0; starts++; },
    /** The glide started less than restartSec ago, or two pictures ago (it is still hardly moving, so it may start again from here). */
    young() { return on && (t < (cfg.restartSec || 0) || n <= 2); },
    /** A new roll, the standing view, or a jump of the camera: any glide ends where it is. */
    stop() { on = false; },
    /**
     * One picture.
     * @param {number} dt
     * @returns {number} the share of what was left in the last picture that is left now (0 at the end); -1 when not gliding
     */
    step(dt) {
      if (!on) return -1;
      t += dt; n++;
      const now = t >= T ? 0 : 1 - smooth01(t / T);
      const share = left > 1e-9 ? now / left : 0;
      left = now;
      if (now <= 0) on = false;
      return Math.max(0, Math.min(1, share));
    },
    /**
     * The tilt limit for this picture.
     * @param {number} most   the true limit now, radians
     * @param {number} before   the tilt in the last picture, radians
     * @param {number} dt
     * @param {boolean} snap   the camera jumps this picture: no easing
     * @returns {number} the limit to hold the tilt to
     */
    limit(most, before, dt, snap) {
      if (snap || limit < 0 || most >= limit) { limit = most; limitV = 0; }
      else {
        const w = 4.74 / Math.max(0.02, cfg.limitSec || 0.2), x0 = limit - most, e = Math.exp(-w * dt), k = limitV + w * x0;
        limit = most + (x0 + k * dt) * e;
        limitV = (limitV - w * k * dt) * e;
        if (limit < most) { limit = most; limitV = 0; }
      }
      // the player's own tilt stops at the true limit; a tilt already past it comes down with the eased limit
      return before > most ? Math.max(most, Math.min(limit, before)) : most;
    },
    /** @returns {{move:boolean, seconds:number, starts:number, limitDeg:number}} */
    info() { return { move: on, seconds: +T.toFixed(3), starts, limitDeg: +(Math.max(0, limit) * 180 / Math.PI).toFixed(3) }; },
  };
}
