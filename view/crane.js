// Item 133 (Jon: "it should let me look down a little more when looking down after a shot and at the same time move
// the camera away from the table going up"): while your own balls roll, in the view behind the ball, looking down
// also lifts the camera and backs it away a little, and lets the view tilt a little further down. Drawing only: it
// reads how far the player looks down and hands back how far to lift and back the camera; it never changes the game.
//
// - Only as much as the player looks down: the share of the room to look down that is used (the tilt over the most it
//   may tilt, both from the last picture) sets how far it goes; no look down, no lift. Looking back up lowers it again.
// - Gentle: the lift and the backing away each follow that share like a critically damped spring (`seconds` to get
//   most of the way), so they never jerk; when the balls stop they glide back with the camera.
// - The backing away stops edgeRoom metres inside the table's outer edge (and does nothing once the camera is nearer
//   than that, or beyond it): out there the bottom of the picture is held at the rail (item 100), so backing further
//   would let you see less, not more, and the rear-view mirror would look past the end of the table at the dark floor.
//   The lift alone does the work there.
// - With it, the look down may go to maxDeg instead of camera.look.down.maxDeg, and the bottom of the picture may
//   reach the felt `feet` metres in front of the spot under the camera instead of look.down.feet, both in step with
//   the lift.
// Numbers: data/controls.json camera.crane. enabled false: none of this is made and the camera is exactly as before.

const smooth01 = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/**
 * @typedef {Object} CraneConfig   data/controls.json camera.crane
 * @property {boolean} enabled
 * @property {number} up       metres up at the full look down
 * @property {number} back     metres back at the full look down (on top of the backing away after the shot)
 * @property {number} maxDeg   the most the view may tilt down at the full lift (instead of look.down.maxDeg)
 * @property {number} feet     the bottom of the picture may reach the felt this far in front of the spot under the camera at the full lift (instead of look.down.feet)
 * @property {number} seconds  about how long the lift takes to follow the look down
 * @property {number} edgeRoom  the backing away stops this many metres inside the table's outer edge
 */

/**
 * @param {CraneConfig} cfg
 * @param {{maxDeg:number, feet:number}} down   camera.look.down: the limits without the lift
 */
export function createCrane(cfg, down) {
  let a = 0, av = 0;   // the lift: 0 to 1 and how fast it moves
  let b = 0, bv = 0;   // the backing away: 0 to 1 and how fast it moves
  let want = 0;        // the share of the look down used, as the lift follows it (0 to 1)
  /** a critically damped spring step toward `to` (as the peek): returns [x, v] */
  const spring = (x, v, to, dt) => {
    const w = 4.74 / Math.max(0.05, cfg.seconds || 0.5), x0 = x - to, e = Math.exp(-w * dt), k = v + w * x0;
    return [to + (x0 + k * dt) * e, (v - w * k * dt) * e];
  };
  const self = {
    /** metres to lift the camera now */
    up: 0,
    /** metres to back the camera away now (along the shot's direction, as the backing away after the shot) */
    back: 0,
    /** the most the view may tilt down now, degrees */
    maxDeg: down.maxDeg,
    /** the felt the bottom of the picture may reach now, metres in front of the spot under the camera */
    feet: down.feet,
    /**
     * One picture, before the camera is placed.
     * @param {Object} o
     * @param {number} o.dt   seconds since the last picture
     * @param {boolean} o.on   this player's own roll in the view behind the ball
     * @param {boolean} o.snap   the camera jumps to its place this picture (no glide)
     * @param {number} o.k   the camera's glide share this picture (it glides back by this share when not on)
     * @param {number} o.tilt   how far the view was tilted down in the last picture, radians
     * @param {number} o.most   the most it could tilt down in the last picture, radians
     * @param {number} o.x  @param {number} o.z   where the camera stands without the lift once the backing away after the shot is done (across the felt)
     * @param {number} o.backX  @param {number} o.backZ   the way it backs away (unit, across the felt)
     * @param {number} o.ox  @param {number} o.oz   the table's outer half width and half length (as drawn)
     */
    step(o) {
      const dt = Math.max(0, Math.min(0.1, o.dt || 0));
      if (o.snap) { a = av = b = bv = want = 0; }
      else if (!o.on) { a *= 1 - o.k; b *= 1 - o.k; av = bv = 0; want = 0; }
      else {
        want = smooth01(o.most > 1e-3 ? o.tilt / o.most : 0);
        // how far it may back away before it would leave the table's outer edge (0 when it is already beyond it)
        let room = Infinity;
        if (Math.abs(o.x) > o.ox || Math.abs(o.z) > o.oz) room = 0;
        else for (const [p, d, e] of [[o.x, o.backX, o.ox], [o.z, o.backZ, o.oz]]) if (Math.abs(d) > 1e-6) room = Math.min(room, ((d > 0 ? e : -e) - p) / d);
        room = Math.max(0, room - (cfg.edgeRoom || 0));
        const bWant = Math.min(want, cfg.back > 0 ? room / cfg.back : 0);
        [a, av] = spring(a, av, want, dt);
        [b, bv] = spring(b, bv, bWant, dt);
        if (a < 1e-6 && Math.abs(av) < 1e-6) a = av = 0;
        if (b < 1e-6 && Math.abs(bv) < 1e-6) b = bv = 0;
      }
      const lift = Math.max(0, a), away = Math.max(0, b);
      self.up = cfg.up * lift;
      self.back = cfg.back * away;
      self.maxDeg = down.maxDeg + (cfg.maxDeg - down.maxDeg) * Math.min(1, lift);
      self.feet = down.feet + (cfg.feet - down.feet) * Math.min(1, lift);
    },
    /** @returns {{amount:number, want:number, up:number, back:number, maxDeg:number, feet:number}} */
    info() {
      const r = n => Math.round(n * 1e4) / 1e4;
      return { amount: r(a), want: r(want), up: r(self.up), back: r(self.back), maxDeg: r(self.maxDeg), feet: r(self.feet) };
    },
  };
  return self;
}
