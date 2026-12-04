// Item 135 (camera plan 2026-12-03, section 2): auto panning. During your own roll, in the view behind the ball, the
// camera turns calmly in place to keep the moving balls in the picture when one runs toward the edge of it.
// Drawing only: it reads the balls and the camera and hands back a turn to add to the look-around turn (lookYaw in
// view/gameView.js); it never changes the game.
//
// - The player always wins (HANDOFF item 131: an earlier automatic turn "fought his own looking around"). As soon as
//   the player looks around or down during the roll (more than yieldDeg in all, not counting the first graceSec after
//   the shot, while the hand is still finishing the click), it lets go for the rest of that roll: it adds no new turn,
//   and what it already turned stays as part of the player's own turn (no snap back). A turn in progress dies out over
//   letGoSec, or stops at once if the player turns the other way. It starts afresh on the next roll.
// - Calm: nothing happens while the moving balls that matter stay inside the middle `band` of the picture (a share of
//   half its width). Once one passes that edge it is followed until it is back inside `release` of the half width
//   (a little further in, so a ball bouncing at the edge does not start and stop it over and over). The turn eases in
//   and out (the turning speed eases toward one that closes the gap, within a top speed and a top acceleration).
// - Balls running off to both sides pull against each other: the turn follows the difference, so it holds still when
//   they pull alike and leans to the more important side (the cue ball, faster balls) otherwise.
// - Never more than maxDeg from the shot's direction. Balls behind the camera (the mirror shows those), balls very
//   close to it, balls in pockets and balls at rest are left out; they fade out rather than drop out, so nothing jumps.
// Numbers: data/controls.json camera.autoPan. enabled false: none of this is made and the camera is exactly as before.

const DEG = Math.PI / 180;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrap = a => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;

/**
 * @typedef {Object} AutoPanConfig   data/controls.json camera.autoPan
 * @property {boolean} enabled
 * @property {number} band        a ball past this share of half the picture's width (from its middle) starts the turn
 * @property {number} release     and the turn brings it back to this share (smaller than band)
 * @property {number} maxDeg      never turned further than this from the shot's direction
 * @property {number} maxDegPerSec   top turning speed
 * @property {number} accelDegPerSec2   top change of turning speed per second
 * @property {number} followPerSec   the turning speed asked for is this many times the gap still to close (per second)
 * @property {number} easeSec     the turning speed eases to what is asked over about this long (at most 1 / (4 x followPerSec))
 * @property {number} cueWeight   how much the cue ball counts (0 to 1)
 * @property {number} ballWeight  how much any other ball counts (0 to 1)
 * @property {number} minSpeed    a ball slower than this (m/s) does not count
 * @property {number} fullSpeed   a ball counts fully from this speed (m/s)
 * @property {number} nearMetres  a ball closer to the camera than this (across the felt) does not count; it counts fully 0.2 m further
 * @property {number} behindDeg   a ball more than this far round from where the view looks does not count (it fades out over the 20 degrees before)
 * @property {number} yieldDeg    the player's own looking (turn and tilt together, degrees) that makes it let go
 * @property {number} graceSec    the player's looking in the first graceSec after the shot is not counted
 * @property {number} letGoSec    when it lets go, a turn in progress dies out over about this long (no hard stop)
 * @property {number} [keepTable]  item 137: it never turns the table's middle further out than this share of half the picture's width
 * @property {number} [stopDeg]    item 137: a gap smaller than this (degrees) counts as closed, so the turn ends instead of creeping
 * @property {number} [stopSec]    item 137: with nothing to follow the turning speed dies out over about this long
 */

/**
 * @param {AutoPanConfig} cfg
 */
export function createAutoPan(cfg) {
  let rolling = false;     // the roll it is working on
  let t = 0;               // seconds since that roll began
  let looked = 0;          // the player's own looking this roll after the grace time, radians
  let yielded = false;     // let go for the rest of this roll
  let v = 0;               // turning speed now, radians a second
  let engaged = false;     // a ball is being brought back in (hysteresis between band and release)
  let turned = 0;          // how far it has turned this roll, radians
  let lastAsk = 0;         // the look-around turn after its last step, to see whether the table's limit cut it
  let tableRel = 0;        // item 137: the table's middle from the middle of the picture now, radians (for info)

  return {
    /**
     * One picture. Returns the turn to add to the look-around turn now (radians, positive the same way as lookYaw).
     * @param {Object} o
     * @param {number} o.dt   seconds since the last picture
     * @param {boolean} o.on   this player's own roll in the view behind the ball (not watching, not from above, no test camera)
     * @param {number} o.lookYaw   the look-around turn now, radians from the shot's direction (before this step)
     * @param {number} o.baseYaw   the shot's direction as an angle, atan2(z, x) of (look point - camera base)
     * @param {number} o.camX  @param {number} o.camZ   where the camera is across the felt
     * @param {number} o.halfFov   half the picture's width as an angle, radians
     * @param {number} o.playerLook   the player's own looking in this picture (|turn| + |tilt|), radians
     * @param {number} o.playerTurn   the player's own turn in this picture (signed, the same way as lookYaw), radians
     * @param {{x:number, z:number, speed:number, cue:boolean}[]} o.balls   the moving balls on the table (drawn place, speed m/s)
     * @returns {number}
     */
    step(o) {
      const dt = Math.max(0, Math.min(0.1, o.dt || 0));
      if (!o.on) { rolling = false; v = 0; engaged = false; return 0; }
      if (!rolling) { rolling = true; t = 0; looked = 0; yielded = false; v = 0; engaged = false; turned = 0; }
      t += dt;
      if (t > cfg.graceSec) looked += Math.abs(o.playerLook || 0);
      if (!yielded && looked > cfg.yieldDeg * DEG) yielded = true;

      let want = 0;
      if (!yielded) {
        // how far each ball that matters is past the edge of the band, weighted by how much it matters
        const view = o.baseYaw + o.lookYaw, edge = (engaged ? cfg.release : cfg.band) * o.halfFov;
        let right = 0, left = 0, outside = false;
        for (const b of o.balls) {
          const dx = b.x - o.camX, dz = b.z - o.camZ, dist = Math.hypot(dx, dz);
          const rel = wrap(Math.atan2(dz, dx) - view), a = Math.abs(rel);
          const w = (b.cue ? cfg.cueWeight : cfg.ballWeight) * smooth(cfg.minSpeed, cfg.fullSpeed, b.speed) *
            smooth(cfg.nearMetres, cfg.nearMetres + 0.2, dist) * (1 - smooth(cfg.behindDeg - 20, cfg.behindDeg, a / DEG));
          if (w <= 0) continue;
          const past = a - edge;
          if (past <= 0) continue;
          if (a > cfg.band * o.halfFov) outside = true;
          if (rel > 0) right = Math.max(right, w * past); else left = Math.max(left, w * past);
        }
        if (outside) engaged = true;
        if (right === 0 && left === 0) engaged = false;
        want = engaged ? right - left : 0;
        // item 137 (Jon, 2026-12-03: "it moves the table out of view and should keep the table more centered on screen",
        // "it just keep drifting it should slow to a stop better"): a gap under stopDeg counts as closed (no long creep at
        // the end), and the turn never takes the table's middle further out than keepTable of half the picture (where the
        // player has looked it out further, it only never makes that worse)
        if (cfg.stopDeg > 0 && Math.abs(want) < cfg.stopDeg * DEG) { want = 0; engaged = false; }
        const tx = -o.camX, tz = -o.camZ;
        if (cfg.keepTable > 0 && Math.hypot(tx, tz) > 0.4) {
          tableRel = wrap(Math.atan2(tz, tx) - view);
          const S = cfg.keepTable * o.halfFov;
          want = Math.max(Math.min(tableRel - S, 0), Math.min(Math.max(tableRel + S, 0), want));
        }
        // never past maxDeg from the shot's direction
        const max = cfg.maxDeg * DEG;
        want = Math.max(-max, Math.min(max, o.lookYaw + want)) - o.lookYaw;
      }
      // the turning speed eases toward a speed that closes the gap (followPerSec times it, so it slows as the ball comes
      // back in) within the top speed and acceleration; with easeSec at most 1 / (4 x followPerSec) this never
      // overshoots or swings back. Not following (or let go), the speed simply dies away: no turn back, no hard stop.
      const vmax = cfg.maxDegPerSec * DEG;
      const vWant = yielded ? 0 : Math.max(-vmax, Math.min(vmax, cfg.followPerSec * want));
      const tau = yielded ? cfg.letGoSec : vWant === 0 && cfg.stopSec > 0 ? cfg.stopSec : cfg.easeSec, top = cfg.accelDegPerSec2 * DEG * dt;
      v += Math.max(-top, Math.min(top, (vWant - v) * (1 - Math.exp(-dt / Math.max(0.01, tau)))));
      // once let go, a turn against the player's own stops at once
      if (yielded && v * (o.playerTurn || 0) < 0) v = 0;
      if (Math.abs(v) < 1e-5) v = 0;
      let d = v * dt;
      // never past maxDeg from the shot's direction
      const max = cfg.maxDeg * DEG;
      if (Math.abs(o.lookYaw + d) > max && Math.abs(o.lookYaw + d) > Math.abs(o.lookYaw)) { d = 0; v = 0; }
      turned += d;
      lastAsk = o.lookYaw + d;
      return d;
    },
    /**
     * After the table's own limit (item 100) has had its say: when it held the turn back, the turning speed into
     * that limit is dropped, so nothing builds up against it and whips round later.
     * @param {number} lookYaw   the look-around turn as finally used, radians
     */
    limited(lookYaw) {
      const cut = lookYaw - lastAsk;
      if (Math.abs(cut) > 1e-7 && cut * v < 0) v = 0;
    },
    /** @returns {{autoPanDeg:number, autoPanActive:boolean, autoPanYielded:boolean, autoPanSpeed:number, autoPanLookedDeg:number, autoPanTableDeg:number}} */
    info() {
      return { autoPanDeg: turned / DEG, autoPanActive: rolling && Math.abs(v) > 1e-4, autoPanYielded: yielded, autoPanSpeed: v / DEG, autoPanLookedDeg: looked / DEG, autoPanTableDeg: tableRel / DEG };
    },
  };
}
