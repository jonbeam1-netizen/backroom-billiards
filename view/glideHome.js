// The glide home and the tilt limit's ease (camera, 2026-12-03, Jon's "a very smooth experience"). Drawing only: it
// hands view/gameView.js shares to multiply what is left of a glide by, and an eased tilt limit; it never changes the game.
//
// - The glide home: when your balls stop, the turn and tilt you looked with, the backing away after the shot and the
//   lift of item 133 go back to nothing, and when aiming starts again the camera moves from where it stood to its new
//   place behind the cue ball. Before, each closed the same share of its gap every picture, so it started at its
//   fastest (about 640 degrees a second in the first picture from an 80 degree turn) and slowed down. Now each starts
//   from rest and eases in and out (smoothstep) over a time that grows with the distance, so the fastest point stays
//   under maxDegPerSec and maxMetresPerSec (between minSec and maxSec), and it never overshoots.
// - Aiming stays immediate: the camera's place behind the ball still follows the aim exactly as before; the glide is
//   only what is left of the old place on top of it, fading out. The aim, the cue and the aim lines are not touched.
// - Two parts, each with its own clock: `turn` (look around, tilt, backing away, lift) starts when the balls stop,
//   `move` (the camera's place and where it looks) when aiming starts; usually in the same picture, with one time.
//   If the aim is set within restartSec of the move's start (item 130 turns the cue to face a ball a picture after
//   aiming starts), the glide starts again from where it is, while it is still hardly moving.
//   A new roll, the standing view of another player's turn, or a jump of the camera ends a glide where it is.
// - The tilt limit (item 43, item 100: the bottom of the picture stops at the table's outer edge) is worked out from
//   where the camera is. When the camera crosses that edge the limit can fall by 20 degrees in one picture, and the
//   tilt fell with it. Now a falling limit is followed by a critically damped spring (about limitSec to get there, no
//   overshoot); a rising limit is followed at once. The player's own tilt still stops at the true limit at once; only
//   a tilt that is already past it is brought down smoothly, so the dark under the rail can show for an instant at most.
// Numbers: data/controls.json camera.glideHome. enabled false: none of this is made and the camera is exactly as before.

const smooth01 = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/**
 * @typedef {Object} GlideHomeConfig   data/controls.json camera.glideHome
 * @property {boolean} enabled
 * @property {number} minSec   the shortest glide, seconds
 * @property {number} maxSec   the longest glide, seconds
 * @property {number} maxDegPerSec   the fastest it turns or tilts at its fastest point (sets the time for big turns)
 * @property {number} maxMetresPerSec   the fastest the camera moves at its fastest point (sets the time for big moves)
 * @property {number} limitSec   about how long a falling tilt limit takes to be followed, seconds
 * @property {number} restartSec   if the aim is set this soon after the move started (item 130 faces the cue a picture later), it starts again from there
 */

/** One glide's clock: what is left goes from 1 to 0, easing in and out over `T` seconds. */
class Clock {
  constructor() { this.on = false; this.t = 0; this.T = 0; this.left = 1; this.n = 0; }
  /** @param {number} T */
  start(T) { this.on = true; this.t = 0; this.T = Math.max(1e-3, T); this.left = 1; this.n = 0; }
  stop() { this.on = false; }
  /**
   * @param {number} dt
   * @returns {number} the share of what was left in the last picture that is left now (0 at the end); -1 when not gliding
   */
  step(dt) {
    if (!this.on) return -1;
    this.t += dt; this.n++;
    const left = this.t >= this.T ? 0 : 1 - smooth01(this.t / this.T);
    const share = this.left > 1e-9 ? left / this.left : 0;
    this.left = left;
    if (left <= 0) this.on = false;
    return Math.max(0, Math.min(1, share));
  }
}

/** @param {GlideHomeConfig} cfg */
export function createGlideHome(cfg) {
  const turn = new Clock(), move = new Clock();
  let limit = -1, limitV = 0;   // the eased tilt limit (radians, -1: none yet) and how fast it moves
  let lastT = 0, starts = 0;
  /**
   * How long a glide over this distance takes: a smoothstep's fastest point is 1.5 x the distance / the time.
   * @param {number} deg  @param {number} metres
   */
  const timeFor = (deg, metres) => Math.max(cfg.minSec, Math.min(cfg.maxSec, Math.max(
    1.5 * Math.abs(deg) / Math.max(1, cfg.maxDegPerSec), 1.5 * Math.abs(metres) / Math.max(0.01, cfg.maxMetresPerSec))));
  return {
    /**
     * Starts the glide home.
     * @param {Object} o
     * @param {boolean} o.turn   the balls stopped: the look around, tilt, backing away and lift glide home
     * @param {boolean} o.move   aiming started: the camera's old place and look glide to the new ones
     * @param {number} o.deg   the biggest turn or tilt to glide, degrees
     * @param {number} o.metres   the biggest move to glide, metres
     */
    start(o) {
      const T = timeFor(o.deg, o.metres);
      if (o.turn) turn.start(T);
      if (o.move) move.start(T);
      lastT = T; starts++;
    },
    /**
     * The move started less than restartSec ago, or two pictures ago (it is still hardly moving, so it may start again from here).
     * @returns {false|'move'|'both'}   'both': the turn started in the same picture and is as young
     */
    young() {
      if (!move.on || (move.t >= (cfg.restartSec || 0) && move.n > 2)) return false;   // (two pictures at least, for a slow PC)
      return turn.on && turn.t === move.t ? 'both' : 'move';
    },
    /** A new roll, the standing view, or a jump of the camera: any glide ends where it is. */
    stop() { turn.stop(); move.stop(); },
    /**
     * One picture.
     * @param {number} dt
     * @returns {{turn:number, move:number}}   each: the share of what was left to keep this picture, or -1 when that part is not gliding
     */
    step(dt) { return { turn: turn.step(dt), move: move.step(dt) }; },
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
    /** @returns {{turn:boolean, move:boolean, seconds:number, starts:number, limitDeg:number}} */
    info() { return { turn: turn.on, move: move.on, seconds: +lastT.toFixed(3), starts, limitDeg: +(Math.max(0, limit) * 180 / Math.PI).toFixed(3) }; },
  };
}
