// Draws the table, the balls, the cue and the aim help. It reads the game state and never changes it.
import * as THREE from '../lib/three.module.min.js';
import { createStage, pixelRatioFor } from './stage.js';
import { QUALITY } from './models.js';
import { loadedTableStyle } from './tableStyle.js';
import { createTracks } from './tracks.js';
import { createRackTriangle } from './rackTriangle.js';
import { createMirror } from './mirror.js';
import { createAutoPan } from './autoPan.js';
import { createCrane } from './crane.js';
import { createGlideHome } from './glideHome.js';

/**
 * What the view is told each frame.
 * @typedef {Object} FrameInfo
 * @property {import('../rules/types.js').GameState} state
 * @property {Float32Array} prev     ball centres one tick ago (x, y, z per ball), for smoothing between ticks
 * @property {number} alpha          0 to 1, how far between the last tick and the next
 * @property {number} dt             seconds since the last frame
 * @property {number} dirX           the aim direction along the felt
 * @property {number} dirZ
 * @property {number} elevSin        how far the butt of the cue is raised
 * @property {number} elevCos
 * @property {number} [offX]         where the tip hits, sideways, -1 to 1
 * @property {number} [offY]         and up/down
 * @property {number} pull           0 to 1
 * @property {'short'|'full'|'none'} aimHelp
 * @property {import('../rules/types.js').Contact|null} contact
 * @property {import('../rules/preview.js').ShotPreview|null} [preview]   short and full aim help (item 60): the shot played ahead with
 *           the real rules (spin, raised cue and power included); for the short aim help already cut short (rules/preview.js
 *           shortLines). When it is missing the plain straight lines of `contact` are drawn.
 * @property {{x:number, z:number, ok:boolean}|null} ghost   the cue ball in hand
 * @property {boolean} [peek]        the spacebar is held: lift the camera a little (view behind the ball only)
 * @property {boolean} [cueThroughRack]  keep the cue at the cue ball while the triangle racks (the title's game only, item 116)
 * @property {number} [lookDelta]    turn the view in place by this much (radians, positive = right) while the balls roll
 * @property {number} [lookDown]     tilt the view down by this much (radians; negative tilts back up, never above level) while the balls roll
 * @property {{pos:number[], look:number[], fov:number}} [camera]   the camera placed by the caller (the title screen's game of two
 *           computers, titleDemo.js): from pos looking at look, fov degrees. The game's own table never gives one.
 */

/** A flat strip on the felt between two points. */
function makeStrip(material) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  m.rotation.x = -Math.PI / 2; m.visible = false; m.renderOrder = 2;
  return m;
}
function setStrip(m, x1, z1, x2, z2, width, y) {
  const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
  if (len < 1e-4) { m.visible = false; return; }
  if (typeof width === 'function') width = 2 * width((x1 + x2) / 2, (z1 + z2) / 2, -dz / len, dx / len);   // note 10
  m.visible = true;
  m.position.set((x1 + x2) / 2, y, (z1 + z2) / 2);
  m.scale.set(len, width, 1);
  m.rotation.set(-Math.PI / 2, 0, Math.atan2(-dz, dx));
}

/** A flat line on the felt that follows a list of points (the full aim help's real paths, item 40). */
function makeRibbon(material) {
  const m = new THREE.Mesh(new THREE.BufferGeometry(), material);
  m.visible = false; m.renderOrder = 2; m.frustumCulled = false;
  return m;
}
/**
 * Builds the ribbon through `pts` (x, z pairs), `width` wide, at height y. Gentle bends get a mitred joint;
 * a sharp turn (a bounce) gets a clean break instead, so the see-through line never doubles up on itself.
 * `width` may instead be a function (x, z, nx, nz) giving the half width at a point across the direction (nx, nz):
 * note 10, the line widens far from the camera so it never gets too thin on screen.
 */
function setRibbon(m, pts, width, y, air, dots) {
  const pieces = air && air.length ? splitAir(pts, air, dots) : [pts];
  const pos = [], idx = [];
  const hw = typeof width === 'function' ? width : () => width / 2;
  for (const piece of pieces) addRibbon(pos, idx, piece, hw, y);
  m.userData.ok = idx.length > 0;
  m.userData.pieces = pieces.length;
  if (!idx.length) { m.visible = false; return; }
  m.geometry.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  m.geometry = g;
  m.visible = true;
}

/**
 * Item 48: a line cut into pieces: solid where the ball is on the felt, short dots where it is in the air.
 * @param {number[]} pts   x, z pairs
 * @param {number[]} air   [from, to, ...] metres along the line where the ball is in the air
 * @param {{dash:number, gap:number}} dots
 * @returns {number[][]} the pieces, each x, z pairs
 */
function splitAir(pts, air, dots) {
  const cum = [0];
  for (let i = 2; i < pts.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]));
  const total = cum[cum.length - 1];
  /** The part of the line from a to b metres along it. */
  const sub = (a, b) => {
    const o = [];
    const at = d => {
      let i = 1;
      while (i < cum.length - 1 && cum[i] < d) i++;
      const s = cum[i] - cum[i - 1], f = s > 0 ? Math.max(0, Math.min(1, (d - cum[i - 1]) / s)) : 0;
      return [pts[2 * i - 2] + (pts[2 * i] - pts[2 * i - 2]) * f, pts[2 * i - 1] + (pts[2 * i + 1] - pts[2 * i - 1]) * f];
    };
    o.push(...at(a));
    for (let i = 0; i < cum.length; i++) if (cum[i] > a && cum[i] < b) o.push(pts[2 * i], pts[2 * i + 1]);
    o.push(...at(b));
    return o;
  };
  const out = [];
  let from = 0;
  const step = Math.max(0.002, dots.dash + dots.gap);
  for (let k = 0; k + 1 < air.length; k += 2) {
    const a = Math.max(from, Math.min(total, air[k])), b = Math.max(a, Math.min(total, air[k + 1]));
    if (a - from > 1e-4) out.push(sub(from, a));
    for (let d = a; d < b - 1e-4; d += step) out.push(sub(d, Math.min(b, d + dots.dash)));
    from = b;
  }
  if (total - from > 1e-4) out.push(sub(from, total));
  return out;
}

/**
 * Adds one ribbon through `pts` (x, z pairs) to the position and index lists.
 * @param {(x:number, z:number, nx:number, nz:number) => number} hw   the half width at a point
 */
function addRibbon(pos, idx, pts, hw, y) {
  /** @type {number[]} */
  const p = [];
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const n = p.length;
    if (n && Math.hypot(pts[i] - p[n - 2], pts[i + 1] - p[n - 1]) < 1e-6) continue;
    p.push(pts[i], pts[i + 1]);
  }
  const n = p.length / 2;
  if (n < 2) return;
  let lastOut = -1;
  const pair = (x, z, nx, nz, sc) => { const h = hw(x, z, nx, nz) * sc; pos.push(x + nx * h, y, z + nz * h, x - nx * h, y, z - nz * h); return pos.length / 3 - 2; };
  for (let i = 0; i < n; i++) {
    const x = p[2 * i], z = p[2 * i + 1];
    let ax = 0, az = 0, bx = 0, bz = 0;
    if (i > 0) { ax = x - p[2 * i - 2]; az = z - p[2 * i - 1]; const l = Math.hypot(ax, az); ax /= l; az /= l; }
    if (i < n - 1) { bx = p[2 * i + 2] - x; bz = p[2 * i + 3] - z; const l = Math.hypot(bx, bz); bx /= l; bz /= l; }
    let vin, vout;
    if (i === 0) vin = vout = pair(x, z, -bz, bx, 1);
    else if (i === n - 1) vin = vout = pair(x, z, -az, ax, 1);
    else if (ax * bx + az * bz > 0.5) {
      let mx = ax + bx, mz = az + bz;
      const ml = Math.hypot(mx, mz); mx /= ml; mz /= ml;
      const sc = 1 / Math.max(0.5, mx * ax + mz * az);
      vin = vout = pair(x, z, -mz, mx, sc);
    } else { vin = pair(x, z, -az, ax, 1); vout = pair(x, z, -bz, bx, 1); }
    if (lastOut >= 0) idx.push(lastOut, lastOut + 1, vin, lastOut + 1, vin + 1, vin);
    lastOut = vout;
  }
}

/** Where a line from (x, z) along (dx, dz) leaves the playing area, at most maxLen away. */
function clipLength(x, z, dx, dz, hw, hl, maxLen) {
  let t = maxLen;
  if (dx > 1e-9) t = Math.min(t, (hw - x) / dx); else if (dx < -1e-9) t = Math.min(t, (-hw - x) / dx);
  if (dz > 1e-9) t = Math.min(t, (hl - z) / dz); else if (dz < -1e-9) t = Math.min(t, (-hl - z) / dz);
  return Math.max(0, t);
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {import('../rules/types.js').TableGeometry} geom
 * @param {{table:Object, physics:Object}} data
 * @param {Object} controls   data/controls.json
 * @param {{quality?:'low'|'medium'|'high', felt?:'green'|'blue'|'red', tracks?:Object, miniFrame?:HTMLElement|null, miniSize?:string, ballCount?:number,
 *   ballLook?:import('./textures.js').BallLook|null, mirrorButton?:HTMLElement|null, mirrorGlass?:HTMLElement|null}} [opts]
 *        tracks: data/tracks.json (the tracks from play on the felt). miniFrame: the frame round the small view from above.
 *        ballCount: how many balls the games on this table have, the cue ball included (16; 23 or 30 on the big table, item 42).
 *        ballLook: this player's look for the balls (items 52 and 55); the stage fits it to the game.
 *        mirrorButton, mirrorGlass: the rear-view mirror's button and the see-through catcher over its glass (item 134).
 */
export function createGameView(canvas, geom, data, controls, opts = {}) {
  // item 62: the balls are drawn at the game's ball size (geom is built for it: geom.ballRadius). The camera behind the
  // ball keeps its height and distance (they frame the table, not the ball), and the cue keeps its size.
  const R = geom.ballRadius || data.table.ball.radius, cam = controls.camera, T = data.table;
  const ballShare = R / data.table.ball.radius;
  // the table's outer edge AS DRAWN: a style may draw the wood wider than the rules' rail (item 78, rails.extraWidth);
  // everything below (cameras, the fit from above, the small view, the layout's boxes) is about the picture
  const drawnExtra = (() => { const st = loadedTableStyle(); const c = st && (st.cfg || st.style || st); return (c && c.rails && c.rails.extraWidth) || 0; })();
  const hw = geom.halfW, hl = geom.halfL, ox = geom.outerHalfW + drawnExtra, oz = geom.outerHalfL + drawnExtra;
  // hN: the normal cushion's nose, for lifting the cue over the rail (a lower nose is never higher, so it stays safe);
  // item 66: a bigger ball's nose and rail top are higher (geom), and then those are used
  const depth = T.cushion.depth, hN = Math.max(T.cushion.noseHeight, geom.noseHeight || 0), hT = Math.max(T.cushion.railTopHeight, geom.railTopHeight || 0);
  const cueLen = controls.cue.length;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: (QUALITY[opts.quality] || QUALITY.high).antialias, powerPreference: 'high-performance' });
  renderer.localClippingEnabled = true;   // item 81: the cue is cut where it comes too close to the camera (updateCueCut)
  // the pale track a hard shot leaves is as wide as the ball's footprint, so it narrows with a smaller ball
  const tracks = createTracks(geom, opts.tracks && ballShare !== 1 && typeof opts.tracks.width === 'number' ? { ...opts.tracks, width: opts.tracks.width * ballShare } : opts.tracks);
  const stage = createStage(renderer, geom, T, { cueLength: cueLen, quality: opts.quality || 'high', felt: opts.felt || 'green', marks: tracks, ballCount: opts.ballCount, look: opts.ballLook || null });
  const NB = stage.balls.length;          // 16, or 23 or 30 on the big table (item 42)
  const scene = stage.scene, occ = stage.occ;
  // the wooden triangle rack's show when the practice table racks again (view/rackTriangle.js; drawing only)
  const rackAnim = createRackTriangle(scene, { R, cfg: controls.rackAnim, quality: stage.quality, occ });
  let rackWarm = false;

  // aim help
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false });
  const hintMat = new THREE.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.65, depthWrite: false, toneMapped: false });
  const cueLine = makeStrip(lineMat), targetLine = makeStrip(hintMat), glanceLine = makeStrip(lineMat);
  const ring = new THREE.Mesh(new THREE.RingGeometry(R * 0.9, R, 40), lineMat);
  ring.rotation.x = -Math.PI / 2; ring.renderOrder = 2;
  scene.add(cueLine, targetLine, glanceLine, ring);
  // the full aim help's real paths (item 40): the same colours, widths and height as the straight lines
  const lineMat2 = lineMat.clone(), hintMat2 = hintMat.clone();
  lineMat2.side = THREE.DoubleSide; hintMat2.side = THREE.DoubleSide;
  const cuePath = makeRibbon(lineMat2), cueAfterPath = makeRibbon(lineMat2), targetPath = makeRibbon(hintMat2);
  scene.add(cuePath, cueAfterPath, targetPath);
  let shownPreview = null;               // the preview the paths were last built from (rebuilt only when it changes)
  const dotsCfg = (controls.aimHelp && controls.aimHelp.dots) || { dash: 0.007, gap: 0.008 };
  const shortLen = (controls.aimHelp && controls.aimHelp.short && controls.aimHelp.short.targetLength) || 0.13;
  let aimShown = 'none';                // test only (info): which aim lines the last picture had: 'paths', 'straight' or 'none'

  const camera = new THREE.PerspectiveCamera(cam.aimFov, 1, 0.02, 30);
  // Note 10 (Jon, 2026-12-02: far away "you cant see them at all, well barely"): an aim line is its normal width on the
  // felt (data/controls.json aimHelp.width), but never thinner on screen than minPx CSS pixels: far from the camera,
  // or seen at a slant, it widens (up to maxWidth metres). Measured with the camera of the last picture.
  const lineCfg = Object.assign({ cue: 0.004, after: 0.003, target: 0.004, minPx: 2, maxWidth: 0.03 }, (controls.aimHelp && controls.aimHelp.width) || {});
  const wA = new THREE.Vector3(), wB = new THREE.Vector3(), wSize = new THREE.Vector2();
  /** @returns {(x:number, z:number, nx:number, nz:number) => number} the half width at a point, for a line `base` metres wide */
  const lineWidth = (base, y) => {
    renderer.getSize(wSize);
    return (x, z, nx, nz) => {
      wA.set(x, y, z).project(camera); wB.set(x + nx * 0.01, y, z + nz * 0.01).project(camera);
      if (wA.z > 1 || wB.z > 1 || wA.z < -1) return base / 2;   // behind the camera
      const perM = Math.hypot((wB.x - wA.x) * wSize.x / 2, (wB.y - wA.y) * wSize.y / 2) / 0.01;   // CSS pixels a metre
      const need = perM > 1e-6 ? lineCfg.minPx / perM : lineCfg.maxWidth;
      return Math.min(Math.max(base, need), Math.max(base, lineCfg.maxWidth)) / 2;
    };
  };
  let lineCamKey = '';   // the camera the paths were last widened for: rebuilt when it moves
  occ.uniforms.occInvView.value = camera.matrixWorld;
  /** @type {'aim'|'top'} */
  let mode = 'aim';
  let snap = true;                       // jump straight to the next camera place instead of gliding
  const wantPos = new THREE.Vector3(), wantLook = new THREE.Vector3(), look = new THREE.Vector3();
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), proj = new THREE.Vector3();
  let strike = null;                     // the cue's forward stroke after a shot
  let frames = 0;
  let debugCam = null;                   // test only: a fixed camera to inspect a detail

  // what each ball was last seen doing, so a ball dropping into a pocket keeps its way
  const lastVel = []; for (let i = 0; i < NB; i++) lastVel.push({ x: 0, y: 0, z: 0 });
  /** @type {Map<number, any>} */
  const drops = new Map();
  const qTmp = new THREE.Quaternion(), vTmp = new THREE.Vector3();

  // the view behind the ball: where the camera glides to (camBase), then turned in place while the balls roll
  // (look around, item 33) and lifted a little while the spacebar is held (peek, item 34)
  const camBase = new THREE.Vector3(), lookAt = new THREE.Vector3();
  const peekCfg = cam.peek || { rise: 0, over: 0, lookAhead: 0, seconds: 0.3 };
  let lookYaw = 0;                       // how far the view is turned from the aim, radians (positive = right)
  // item 90: after the shot the look fades in and the camera backs away a little; item 91: the standing view while waiting
  const afterCfg = cam.afterShot || { seconds: 0, lookStart: 1, back: 0, up: 0, backSeconds: 1 };
  const watchCfg = cam.watch || { side: 1, height: 0.85, back: 0.25, backPerLength: 0.45, lookAcross: -0.05, follow: 2.4, maxTurnDeg: 110 };
  let rollT = 0, backE = 0;              // seconds this player's shot has been rolling; how far the camera has backed away (0 to 1)
  let wasWatch = false, needHome = false, sinceWatch = 99;   // the standing view: on in the last picture; go back behind the ball; seconds since it ended
  const smooth01 = t => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); };
  let lookTilt = 0;                      // how far the view is tilted down from where it looks, radians (item 43; never up)
  const downCfg = (cam.look && cam.look.down) || { feet: 0.15, maxDeg: 30 };
  let peekX = 0, peekV = 0;              // how far into the peek (0 to 1) and how fast it is moving
  // item 135: auto panning during your own roll (view/autoPan.js), only when data/controls.json camera.autoPan.enabled is true
  const autoPan = cam.autoPan && cam.autoPan.enabled ? createAutoPan(cam.autoPan) : null;
  /** @type {{x:number, z:number, speed:number, cue:boolean}[]} */
  const panBalls = [];
  // item 133: looking down during your own roll lifts the camera back (view/crane.js), only when camera.crane.enabled is true
  const crane = cam.crane && cam.crane.enabled ? createCrane(cam.crane, { maxDeg: downCfg.maxDeg, feet: downCfg.feet }) : null;
  let lastMost = 0;                      // the most the view could tilt down in the last picture, radians (for the crane)
  // the glide home starts from rest and eases in and out, and a falling tilt limit is eased (view/glideHome.js),
  // only when data/controls.json camera.glideHome.enabled is true
  const glide = cam.glideHome && cam.glideHome.enabled ? createGlideHome(cam.glideHome) : null;
  const glideF = new THREE.Vector3(), glideFL = new THREE.Vector3(), glideG = new THREE.Vector3(), glideGL = new THREE.Vector3();
  // item 143: the move glides round the cue ball (an arc) instead of in a straight line: what is left of the old place
  // and look, as a turn round the pivot, a change of distance from it and of height, for the camera (c) and the look (l)
  const orbitG = { on: false, left: 1, c: { a: 0, r: 0, y: 0 }, l: { a: 0, r: 0, y: 0 } };
  const pivotXZ = (pos, lk) => { const t = cam.aimBack / Math.max(1e-6, cam.aimBack + cam.aimLookAhead); return { x: pos.x + (lk.x - pos.x) * t, z: pos.z + (lk.z - pos.z) * t }; };
  const wrapA = a => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
  /** @param {THREE.Vector3} from @param {THREE.Vector3} to @param {{x:number, z:number}} p @param {{a:number, r:number, y:number}} o */
  const orbitGap = (from, to, p, o) => {
    o.a = wrapA(Math.atan2(from.z - p.z, from.x - p.x) - Math.atan2(to.z - p.z, to.x - p.x));
    o.r = Math.hypot(from.x - p.x, from.z - p.z) - Math.hypot(to.x - p.x, to.z - p.z); o.y = from.y - to.y;
  };
  /** @param {THREE.Vector3} out @param {THREE.Vector3} to @param {{x:number, z:number}} p @param {{a:number, r:number, y:number}} o @param {number} left */
  const orbitAt = (out, to, p, o, left) => {
    const a = Math.atan2(to.z - p.z, to.x - p.x) + o.a * left, r = Math.max(0, Math.hypot(to.x - p.x, to.z - p.z) + o.r * left);
    out.set(p.x + Math.cos(a) * r, to.y + o.y * left, p.z + Math.sin(a) * r);
  };
  let glideWasRoll = false, glideWasAim = false;   // the last picture: this view's roll, aiming
  const glideAimAt = new THREE.Vector3();          // the last picture: where the camera's place behind the ball was
  // the nudge (item 41): the table seems to jerk and settle. Drawing only: the main camera is moved the other way
  // for the frame's picture and put back at once, so aiming, the cursor and the small view from above never see it.
  const nudgeCfg = cam.nudge || { jerk: -1, shift: 0.007, hz: 6, decay: 13, seconds: 0.35 };  /** @type {{t:number, dx:number, dz:number}|null} */
  let jolt = null;
  let joltCount = 0, joltNow = 0;

  // ---------------------------------------------------------------- the small view from above (item 32)
  // A second camera draws the table from above into a small picture (a render target), which is then laid over
  // the bottom-left corner of the screen with a fade. Only while the balls roll and the main view is behind the ball.
  const mc = cam.mini || { share: 0.22, minWidth: 120, maxWidth: 300, maxHeightShare: 0.3, left: 12, bottom: 52, frame: 5, tableMargin: 0.03, fadeIn: 0.15, fadeOut: 0.25 };
  const frameEl = opts.miniFrame || null;
  const miniCam = new THREE.PerspectiveCamera(cam.topFov, 2, 0.05, 30);
  const mini = { x: 0, y: 0, w: 0, h: 0, wide: true };   // where it is drawn, CSS pixels from the canvas's bottom left
  /** @type {THREE.WebGLRenderTarget|null} */
  let miniRT = null;
  let miniFade = 0, miniShown = -1, miniWarm = false;
  let miniBlocked = false;               // test only: keep the small view away (to measure what it costs)
  /** @type {'small'|'medium'|'large'|'off'} */
  let miniSize = ['small', 'medium', 'large', 'off'].includes(opts.miniSize) ? opts.miniSize : 'medium';   // item 45: this player's choice
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadScene = new THREE.Scene();
  // Jon: "the transparent edges need fixed i still see a dark edge around the corners of our mini table" (2026-12-02).
  // The dark is the table's own dark wood body, showing past the brass and rails seen from above (deeper in the notches
  // where the brass meets a rail). A brass border was tried and dropped, a cut worked out from the picture looked blurry;
  // Jon: "cut back a tiny bit around the entire table ... make it a sharp cut". So the small view is cut to an exact
  // rounded rectangle, cut metres inside the table's outer edge, its corners following the brass corners' curve
  // (cornerRound metres, measured), with a one-pixel soft edge; and Jon: "make the entire thing have a little bit of
  // opacity" (opacity). Numbers: data/controls.json camera.mini cut. Laid on premultiplied (drawn on a see-through ground).
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: { map: { value: null }, opacity: { value: 1 }, sizeM: { value: new THREE.Vector2(1, 1) }, halfM: { value: new THREE.Vector2(0.5, 0.5) },
      radius: { value: 0.1 }, pix: { value: 0.01 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform sampler2D map; uniform float opacity, radius, pix; uniform vec2 sizeM, halfM; varying vec2 vUv;
      void main() {
        vec4 c = texture2D(map, vUv);
        vec2 p = (vUv - 0.5) * sizeM;                       // metres from the table's middle
        vec2 q = abs(p) - halfM + radius;
        float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;   // distance outside the rounded cut
        float keep = clamp(0.5 - d / pix, 0.0, 1.0);        // sharp: soft over one pixel only
        vec3 rgb = c.a > 0.0001 ? c.rgb / c.a : vec3(0.0);  // the colour on its own, for the colour curve
        gl_FragColor = vec4(rgb, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        float a = keep * c.a * opacity;
        gl_FragColor = vec4(gl_FragColor.rgb * a, a);
      }`,
  }));
  quadScene.add(quad);

  /** Where the small view goes and how big it is, for this window size. */
  function layoutMini(W, H) {
    const along = 2 * (oz + mc.tableMargin), across = 2 * (ox + mc.tableMargin), ratio = along / across;
    const wide = W >= H;                            // like the main view from above: a wide window lays the table on its side
    // never wider than the room left of the power bar (which sits in the middle at the bottom)
    const powerHalf = Math.min(0.28 * W, 170) + 3;
    const room = Math.max(mc.minWidth, W / 2 - powerHalf - 2 * mc.left);
    let w, h;
    if (wide) {
      w = Math.max(mc.minWidth, Math.min(mc.maxWidth, W * mc.share, room));
      h = w / ratio;
      if (h > H * mc.maxHeightShare) { h = H * mc.maxHeightShare; w = h * ratio; }
    } else {
      h = Math.max(mc.minWidth, Math.min(mc.maxWidth, H * mc.share));
      w = h / ratio;
      if (w > room) { w = room; h = w * ratio; }
      if (h > H * mc.maxHeightShare) { h = H * mc.maxHeightShare; w = h / ratio; }
    }
    // item 45: the player's size. Small is the size above (as before item 45); medium and large scale it up, but never
    // wider than maxWidthShare of the window and never higher than topClear pixels below the window's top (the buttons
    // and the match bar). Wider than the room left of the power bar, it sits above the power bar's place.
    const scale = miniSize === 'off' ? 1 : ((mc.sizes && mc.sizes[miniSize]) || 1);
    let bottom = mc.bottom;
    if (scale !== 1) {
      w *= scale; h *= scale;
      if (w > room) bottom = Math.max(mc.bottom, mc.powerClear || 76);
      const maxW = W * (mc.maxWidthShare || 0.6), maxH = H - bottom - 2 * mc.frame - (mc.topClear || 140);
      const k = Math.min(1, maxW / w, Math.max(1, maxH) / h);
      w *= k; h *= k;
      if (bottom !== mc.bottom && w <= room) bottom = mc.bottom;
    }
    w = Math.floor(w); h = Math.floor(h);
    const b = mc.frame;
    mini.x = mc.left + b; mini.y = bottom + b; mini.w = w; mini.h = h; mini.wide = wide;
    if (frameEl) {
      const s = frameEl.style;
      s.left = mc.left + 'px'; s.bottom = bottom + 'px'; s.width = (w + 2 * b) + 'px'; s.height = (h + 2 * b) + 'px'; s.borderWidth = b + 'px';
    }
    const pr = renderer.getPixelRatio(), rw = Math.max(1, Math.round(w * pr)), rh = Math.max(1, Math.round(h * pr));
    if (!miniRT) {
      miniRT = new THREE.WebGLRenderTarget(rw, rh, { type: THREE.HalfFloatType, samples: 4 });
      quad.material.uniforms.map.value = miniRT.texture;
    } else if (miniRT.width !== rw || miniRT.height !== rh) miniRT.setSize(rw, rh);
    // the camera straight above the middle, high enough that the whole table fits
    miniCam.aspect = w / h;
    const t = Math.tan((cam.topFov * Math.PI / 180) / 2), a = miniCam.aspect;
    const alongM = oz + mc.tableMargin, acrossM = ox + mc.tableMargin;
    const ht = wide ? Math.max(acrossM / t, alongM / (t * a)) : Math.max(alongM / t, acrossM / (t * a));
    miniCam.position.set(0, ht, 0);
    miniCam.up.set(wide ? -1 : 0, 0, wide ? 0 : -1);
    miniCam.lookAt(0, 0, 0);
    miniCam.far = ht + 2; miniCam.near = Math.max(0.05, ht - 1.5);
    miniCam.updateProjectionMatrix();
    miniCam.updateMatrixWorld();
  }

  /** Draw the table from above into the small picture. */
  function drawMiniPicture() {
    occ.uniforms.occInvView.value = miniCam.matrixWorld;   // the soft shadows find the lamps through the camera drawing
    // Jon: "get rid of the black pointed corners on teh mini-map"; he picked "Round the corners" (2026-11-30). The
    // picture is drawn on a see-through ground with the floor hidden, so only the table shows: the small view's edge is
    // the table's own rounded edge, and the main view shows past its corners instead of black
    const floor = scene.getObjectByName('floor'), floorWas = floor ? floor.visible : false;
    if (floor) floor.visible = false;
    renderer.getClearColor(clearTmp); const clearA = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(miniRT);
    renderer.render(scene, miniCam);
    renderer.setRenderTarget(null);
    renderer.setClearColor(clearTmp, clearA);
    if (floor) floor.visible = floorWas;
    occ.uniforms.occInvView.value = camera.matrixWorld;
  }
  /** Lay the small picture over its corner, this much faded in (0 to 1). */
  function drawMiniOverlay(alpha) {
    const u = quad.material.uniforms;
    const ct = mc.cut || {}, m = mc.tableMargin, cut = ct.inset ?? 0.02;
    const sx = 2 * ((mini.wide ? oz : ox) + m), sy = 2 * ((mini.wide ? ox : oz) + m);   // metres across the picture
    u.sizeM.value.set(sx, sy); u.halfM.value.set(sx / 2 - m - cut, sy / 2 - m - cut);
    u.radius.value = Math.max(0.001, (ct.cornerRound ?? 0.11) - cut); u.pix.value = sx / (mini.w * renderer.getPixelRatio());
    u.opacity.value = alpha * (ct.opacity ?? 0.85);
    const auto = renderer.autoClear, size = renderer.getSize(vTmp2);
    renderer.autoClear = false;
    renderer.setViewport(mini.x, mini.y, mini.w, mini.h);
    renderer.setScissor(mini.x, mini.y, mini.w, mini.h);
    renderer.setScissorTest(true);
    renderer.render(quadScene, quadCam);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size.x, size.y);
    renderer.autoClear = auto;
  }
  const vTmp2 = new THREE.Vector2(), clearTmp = new THREE.Color();
  // item 134: the rear-view mirror (view/mirror.js), only when data/controls.json camera.mirror.enabled is true
  const mirror = cam.mirror && cam.mirror.enabled ? createMirror({ renderer, scene, camera, occ, cfg: cam.mirror, quality: stage.quality, table: { ox, oz, hw, hl }, button: opts.mirrorButton, glass: opts.mirrorGlass }) : null;
  let pixelAsk = null;   // test only: a colour to read straight after the next frame's own drawing (pixel(x, y, true))

  function resize() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    renderer.setPixelRatio(pixelRatioFor(QUALITY[stage.quality] || QUALITY.high, w, h));   // item 123: low draws at most maxPixels
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    layoutMini(w, h);
    if (mirror) mirror.layout(w, h);
  }
  window.addEventListener('resize', resize);
  resize();

  // ---------------------------------------------------------------- the cue, kept clear of the rail

  /**
   * How steep the cue must be drawn (as a tangent) to clear the cushion and the rail behind the cue ball.
   * Drawing only: the shot sent to the rules keeps its own angle.
   */
  function clearRail(tx, ty, tz, dirX, dirZ, tanE) {
    return Math.max(clearRailOnly(tx, ty, tz, dirX, dirZ, tanE), clearBalls(tx, ty, tz, dirX, dirZ, tanE));
  }

  /**
   * Item 33 (Jon, 2026-12-03): the cue no longer passes through a ball lying behind the cue ball: it is drawn steep
   * enough to pass over it (drawing only, like the rail; the shot keeps its own angle, so a crowded cue ball is never
   * blocked). For each ball near the cue's line: the smallest tangent at which the cue's centre line stays a cue
   * radius plus a ball radius (and a hair) from the ball's centre, found by halving. Capped like the rail.
   */
  function clearBalls(tx, ty, tz, dirX, dirZ, tanE) {
    const ms = stage.balls, radiusAt = stage.cue.userData.radiusAt;
    let t = tanE;
    for (let i = 1; i < ms.length; i++) {
      const m = ms[i];
      if (!m || !m.visible) continue;
      const cx = m.position.x - tx, cy = m.position.y - ty, cz = m.position.z - tz;
      const s = -(cx * dirX + cz * dirZ);                 // along the cue, from the tip back toward the butt
      if (s <= 0 || s > cueLen + R) continue;
      const side = Math.abs(cx * dirZ - cz * dirX);
      if (side > R + 0.016) continue;                     // nowhere near the cue
      const clear = tt => {                               // does the cue at tangent tt pass the ball?
        const c = 1 / Math.sqrt(1 + tt * tt), sn = tt * c;
        const ux = -dirX * c, uy = sn, uz = -dirZ * c;   // the cue's way from the tip to the butt
        const a = cx * ux + cy * uy + cz * uz;
        const d2 = cx * cx + cy * cy + cz * cz - a * a;
        const rr = R + radiusAt(Math.max(0, a)) + 0.003;
        return a < 0 || d2 >= rr * rr;
      };
      if (clear(t)) continue;
      let lo = t, hi = 2.14;
      if (!clear(hi)) { t = hi; continue; }
      for (let k = 0; k < 18; k++) { const mid = (lo + hi) / 2; if (clear(mid)) hi = mid; else lo = mid; }
      t = hi;
    }
    return Math.min(t, Math.max(tanE, 2.14));
  }

  /** The rail part of clearRail (as before item 33). */
  function clearRailOnly(tx, ty, tz, dirX, dirZ, tanE) {
    if (Math.abs(tx) > hw || Math.abs(tz) > hl) return tanE;
    const bx = -dirX, bz = -dirZ;
    const cross = (lx, lz) => {
      let t = Infinity;
      if (bx > 1e-6) t = Math.min(t, (lx - tx) / bx); else if (bx < -1e-6) t = Math.min(t, (-lx - tx) / bx);
      if (bz > 1e-6) t = Math.min(t, (lz - tz) / bz); else if (bz < -1e-6) t = Math.min(t, (-lz - tz) / bz);
      return t;
    };
    const sN = cross(hw, hl);
    if (!(sN < cueLen)) return tanE;
    const sO = cross(ox, oz);
    let t = tanE;
    const radiusAt = stage.cue.userData.radiusAt;
    for (let it = 0; it < 3; it++) {
      const c = 1 / Math.sqrt(1 + t * t);
      for (let k = 0; k < 5; k++) {
        const s = k === 0 ? sN : k === 1 ? sN + 0.012 : k === 2 ? sN + depth : k === 3 ? Math.min(sO, sN + depth + 0.1) : sO;
        const h = k === 0 ? hN + 0.002 : k === 1 ? hN + 0.006 : hT + 0.0046;
        if (s <= 0.002 || s > cueLen) continue;
        const need = (h + 0.004 + radiusAt(s / c) / c - ty) / s;
        if (need > t) t = need;
      }
    }
    return Math.min(t, Math.max(tanE, 2.14));   // never steeper than about 65 degrees
  }

  /**
   * Item 33 (Jon, 2026-12-03: "kind of go seethrough so we can see ahead of us, but the end of teh stick where it hits
   * the ball kind of fades to whole"): while the cue is drawn lifted over the rail or a ball it turns see-through, solid
   * for solidLen metres from the tip and fading to minAlpha over the next fadeLen metres (data/controls.json
   * cue.liftFade). The cue model's tip is at its origin and the butt along +Z, so the distance from the tip is the
   * model's own z.
   * @param {THREE.Material} m
   */
  function liftFadePatch(m) {
    const lf = controls.cue.liftFade;
    m.transparent = true;
    m.onBeforeCompile = shader => {
      shader.uniforms.cueFade = cueFade;
      shader.uniforms.cueAlpha = cueAlpha;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vCueZ;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCueZ = position.z;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vCueZ;\nuniform float cueFade;\nuniform float cueAlpha;')
        .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a *= cueAlpha * (1.0 - cueFade * ' + (1 - lf.minAlpha).toFixed(4) +
          ' * smoothstep(' + lf.solidLen.toFixed(4) + ', ' + (lf.solidLen + lf.fadeLen).toFixed(4) + ', vCueZ));');
    };
    m.customProgramCacheKey = () => 'cueLiftFade';
    m.needsUpdate = true;
  }

  // Item 81: the camera behind the ball no longer rises with a raised cue (cam.followCue), so the butt of the cue can
  // come right up to the lens and fill the picture. When the cue's line passes within cam.cueCut.within of the
  // camera, the part of the cue nearer the camera than cam.cueCut.depth (along the way the camera looks) is not drawn.
  // Drawing only: the shot and the cue's shadow are untouched.
  const cueCut = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0), cutDir = new THREE.Vector3(), cutV = new THREE.Vector3();
  let cueCutOn = 0, cueCutFor = null, cueCutDepth = 0;   // (cueCutDepth: the cut's depth now, metres, for info)
  /** @param {number} dt seconds since the last picture */
  function updateCueCut(dt) {
    const cue = stage.cue, cfg = cam.cueCut;
    if (cue && cue !== cueCutFor) {   // a new cue model (first picture, or the quality changed): give its materials the cut
      // item 126 (Jon, 2026-12-03: "the aim line disapears when cue stick is in front"): the cue is drawn after the aim
      // lines (renderOrder 2), so they show through its see-through part; drawn first, it hid them even there
      cue.traverse(o => { if (o.material) { o.renderOrder = 3; for (const m of [].concat(o.material)) { m.clippingPlanes = [cueCut]; liftFadePatch(m); } } });
      cueCutFor = cue;
    }
    let want = 0;
    if (cfg && cue && cue.visible && mode !== 'top') {
      cue.getWorldDirection(cutDir);   // from the tip toward the butt
      cutV.copy(camera.position).sub(cue.position);
      const along = cutV.dot(cutDir);
      if (along > 0 && along < cueLen + 0.1 && Math.sqrt(Math.max(0, cutV.lengthSq() - along * along)) < cfg.within) want = 1;
    }
    cueCutOn += (want - cueCutOn) * Math.min(1, Math.max(0, dt) * (cfg ? cfg.ease : 10));
    // item 33: the lifted cue's see-through, eased in and out; none in the view from above
    // (Jon, 2026-12-03, asked whether the player watching from the side sees a regular cue stick: "Yes they should"):
    // the standing view of another player's turn draws the raised cue stick solid
    const lf = controls.cue.liftFade, wantFade = cue && cue.visible && mode !== 'top' && !wasWatch ? cueLiftWant : 0;
    cueFade.value += (wantFade - cueFade.value) * Math.min(1, Math.max(0, dt) * lf.ease);
    cueLiftWant = 0;
    // item 147 (Jon, 2026-12-03: the cue stick gone with a ball touching the cue ball from behind): the cut never
    // reaches the first cam.cueCut.keepTip metres of the cue stick from its tip, so the end at the cue ball always shows
    let depth = cfg ? cfg.depth * cueCutOn : 0;
    if (cue && cfg && cfg.keepTip > 0 && depth > 0) {
      cue.getWorldDirection(cutV);   // from the tip toward the butt
      camera.getWorldDirection(cutDir);
      const tipD = cutDir.dot(cue.position) - cutDir.dot(camera.position);
      const nearest = Math.min(tipD, tipD + cfg.keepTip * cutDir.dot(cutV));
      depth = Math.max(0, Math.min(depth, nearest - 0.005));
    }
    cueCutDepth = depth;
    camera.getWorldDirection(cutDir);
    cueCut.normal.copy(cutDir);
    cueCut.constant = -(cutDir.dot(camera.position) + depth);
  }

  const lifted = { sin: 0, cos: 1 };
  // item 33: how far the drawn cue is lifted over the rail or a ball (0 to 1, set by placeCue each picture) and the
  // see-through it shows now (eased toward that in updateCueCut)
  let cueLiftWant = 0;
  // item 120: the lift shown now above the aimed slant (a tangent), its speed, and whether the next cue takes it at once
  let liftExtra = 0, liftVel = 0, liftSnap = true;
  const cueFade = { value: 0 };
  // item 29: how far the cue has come in at the start of a turn (0 to 1), and the see-through that gives
  let cueAppear = 0;
  const cueAlpha = { value: 1 };
  function placeCue(bx, by, bz, f, gap) {
    const cue = stage.cue;
    let es = f.elevSin, ec = f.elevCos;
    let px = 0, py = 0, pz = 0, tx = 0, ty = 0, tz = 0;
    for (let pass = 0; pass < 2; pass++) {
      tx = f.dirX * ec; ty = -es; tz = f.dirZ * ec;   // the way the tip travels
      // the hit point: sideways along "right", up and down along "up across the cue" (the same axes the rules use)
      const rx = -f.dirZ, rz = f.dirX, ox2 = (f.offX || 0) * R, oy = (f.offY || 0) * R;
      const ux = -rz * ty, uy = rz * tx - rx * tz, uz = rx * ty;
      const hx = bx + rx * ox2 + ux * oy, hy = by + uy * oy, hz = bz + rz * ox2 + uz * oy;
      const reach = Math.sqrt(Math.max(0, R * R - ox2 * ox2 - oy * oy));
      px = hx - tx * (reach + gap); py = Math.max(hy - ty * (reach + gap), 0.007); pz = hz - tz * (reach + gap);
      if (pass === 0) {
        // The lift is worked out from where the tip rests against the ball, not from where it is while the cue is
        // drawn back. Drawing back slides the cue along the same line, so the angle must not change with the pull
        // (it used to: the nearer the drawn-back tip came to the rail, the steeper the cue was drawn, and it flew up).
        const g0 = reach + controls.cue.restGap;
        let qx = hx - tx * g0, qy = Math.max(hy - ty * g0, 0.007), qz = hz - tz * g0;
        // item 119 (Jon, 2026-12-02: "the cue stick is still going through the railing"): with the cue ball against the
        // cushion the resting tip is already over the cushion, and the rail was then not looked at all (no lift: the cue
        // ran 14 mm into the rail). Then the rail is measured from where the tip meets the ball instead.
        if (Math.abs(qx) > hw || Math.abs(qz) > hl) { qx = hx; qy = hy; qz = hz; }
        const t0 = es / Math.max(1e-6, ec), want = clearRail(qx, qy, qz, f.dirX, f.dirZ, t0);
        // item 120 (Jon, 2026-12-02: "when the cue stick goes up and over a ball ... make it go straight up smoother not
        // so sharp/fast ... but dont make it laggy/slow"): the lift above the aimed slant eases to where it is needed
        // (a smooth start and a smooth stop, about cue.liftSmoothSec) instead of jumping there in one picture. A cue
        // just coming in takes its lift at once; a picture with no time (the strike's follow-through) keeps it.
        const extraWant = Math.max(0, want - t0), dtL = Math.max(0, Math.min(0.1, f.dt || 0));
        if (liftSnap) { liftExtra = extraWant; liftVel = 0; liftSnap = false; }
        else if (dtL > 0) {
          const w = 2 / Math.max(0.01, controls.cue.liftSmoothSec || 0.12), x = w * dtL, k = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
          const change = liftExtra - extraWant, tmp = (liftVel + w * change) * dtL;
          liftVel = (liftVel - w * tmp) * k;
          const next = extraWant + (change + tmp) * k;
          if ((extraWant - liftExtra > 0) === (next > extraWant)) { liftExtra = extraWant; liftVel = 0; } else liftExtra = next;
        }
        const t1 = t0 + liftExtra;
        cueLiftWant = Math.max(cueLiftWant, Math.min(1, (t1 - t0) / Math.max(1e-6, controls.cue.liftFade.fullAtTan)));
        if (t1 <= t0 + 1e-6) break;
        ec = 1 / Math.sqrt(1 + t1 * t1); es = t1 * ec;
      }
    }
    lifted.sin = es; lifted.cos = ec;
    cue.position.set(px, py, pz);
    cue.lookAt(px - tx, py - ty, pz - tz);
    cue.visible = true;
    occ.setCue(px, py, pz, px - tx * cueLen, py - ty * cueLen, pz - tz * cueLen, 0.0064, 0.0148);
  }

  // ---------------------------------------------------------------- a ball dropping into a pocket, and staying there
  // Item 97 (Jon, 2026-11-30): "i want the balls to stay inside the pocket instead of disappearing". A sunk ball drops
  // in, settles in the pocket's net (or the old cup) on top of the balls already there, and stays until the next rack.
  // As many as fit below the opening: when a settled ball's top is higher than PILE.top, the oldest ball in that pocket
  // goes away and the rest settle again (a huge ball that cannot sit below the opening goes away itself). The pocket's
  // look is not changed (Jon: "i like how the pockets look right now though so dont change that"). Drawing only: the
  // rules know just which pocket a ball is in, and two PCs may pile them a little differently.
  const PILE = {
    top: -0.012,        // metres: the highest a settled ball's top may be (under the cloth's rolled edge)
    bounce: 0.25,       // how much a ball bounces back off the net or another ball
    slide: 5,           // how fast sliding along the net dies (per second)
    air: 1.2,           // how fast all movement below the cloth dies (per second)
    sleepSpeed: 0.03,   // m/s: slower than this ...
    sleepSec: 0.2,      // ... for this long, and the ball lies still
    maxSec: 4,          // a ball lies still at the latest this long after it was sunk
    knock: 0.25,        // m/s: a ball landing on a still one this fast wakes it
  };
  // the inside of each pocket, as a line of (distance from the pocket's middle, height) from the cloth down to the middle
  const wallShape = (() => {
    const st = loadedTableStyle(), c = st && (st.cfg || st.style || st);
    return c && c.net && c.net.profile ? c.net.profile : [[0.95, -0.075], [0.9, -0.13], [0, -0.135]];
  })();
  const walls = geom.pockets.map(pk => {
    const w = [[pk.r - 0.002, 0]];
    for (const [k, y] of wallShape) w.push([pk.r * k, y]);
    const last = w[w.length - 1];
    if (last[0] > 0) w.push([0, last[1]]);
    return w;
  });
  let dropCount = 0;

  function startDrop(e) {
    const pk = geom.pockets[e.pocket], lv = lastVel[e.ball], m = stage.balls[e.ball];
    let vx = lv.x, vz = lv.z, sp = Math.hypot(vx, vz);
    const speed = Math.min(4, Math.max(e.speed || 0, 0.3));
    if (sp < 0.05) { vx = pk.x - e.x; vz = pk.z - e.z; sp = Math.hypot(vx, vz) || 1; }
    drops.set(e.ball, { pk, pi: e.pocket, x: e.x, y: Math.max(e.y, R * 0.6), z: e.z, vx: vx / sp * speed, vy: Math.min(0, lv.y), vz: vz / sp * speed,
      t: 0, q: m.quaternion.clone(), still: 0, asleep: false, gone: false, order: ++dropCount, fast: false });
  }
  /** A ball that is in a pocket with no drop seen (a skipped part, a rejoin): put in and settled at once. @param {number} i @param {number} pi */
  function restIn(i, pi) {
    const pk = geom.pockets[pi], m = stage.balls[i], a = i * 2.4;
    drops.set(i, { pk, pi, x: pk.x + Math.cos(a) * 0.006, y: -0.02, z: pk.z + Math.sin(a) * 0.006, vx: 0, vy: 0, vz: 0,
      t: 0, q: m.quaternion.clone(), still: 0, asleep: false, gone: false, order: ++dropCount, fast: true, placed: true });   // placed: no drop was seen (info().drops counts only real drops)
  }
  /** A ball left its pocket (back on the table, or taken in hand): the others in that pocket settle again. @param {number} i */
  function forget(i) {
    const d = drops.get(i);
    if (!d) return;
    drops.delete(i);
    if (!d.gone) wakePocket(d.pi);
  }
  /** @param {number} pi */
  function wakePocket(pi) {
    drops.forEach(d => { if (d.pi === pi && !d.gone) { d.asleep = false; d.still = 0; d.t = Math.min(d.t, PILE.maxSec - 1.5); } });
  }

  /** One small step of one ball: falling, the rim, the liner in the rail's cut, the net. @param {any} d @param {number} h */
  function stepBall(d, h) {
    const pk = d.pk, Rc = pk.r + 0.004;
    d.t += h;
    d.vy -= 9.81 * h;
    d.x += d.vx * h; d.y += d.vy * h; d.z += d.vz * h;
    const rx = d.x - pk.x, rz = d.z - pk.z, dist = Math.hypot(rx, rz) || 1e-6, ux = rx / dist, uz = rz / dist;
    const wallSide = Math.abs(pk.x + ux * Rc) > hw + depth || Math.abs(pk.z + uz * Rc) > hl + depth;
    const vr = d.vx * ux + d.vz * uz;
    if (d.y < 0) {
      netWall(d, walls[d.pi], h);
      const k = Math.max(0, 1 - PILE.air * h); d.vx *= k; d.vy *= k; d.vz *= k;
    } else if (wallSide && d.y < hT + R) {
      const max = Rc - 0.003 - R;    // against the liner in the rail's cut
      if (dist > max) { d.x = pk.x + ux * max; d.z = pk.z + uz * max; if (vr > 0) { d.vx -= 1.25 * vr * ux; d.vz -= 1.25 * vr * uz; d.vx *= 0.75; d.vz *= 0.75; } }
    } else if (dist >= pk.r) {
      if (d.y < R) { d.y = R; if (d.vy < 0) d.vy = 0; }   // still on the cloth
    } else {
      // tipping over the cloth's edge: the ball rolls round the hole's rim
      const er = dist - pk.r, ey = d.y, l = Math.hypot(er, ey);
      if (l < R && l > 1e-9) {
        const nr = er / l, ny = ey / l;
        const nd = pk.r + nr * R; d.x = pk.x + ux * nd; d.z = pk.z + uz * nd; d.y = ny * R;
        const vn = vr * nr + d.vy * ny;
        if (vn < 0) { d.vx -= vn * nr * ux; d.vz -= vn * nr * uz; d.vy -= vn * ny; }
      }
    }
  }
  /**
   * Keeps a ball inside the pocket's net: the net is a line turned round the pocket's middle, so its nearest point
   * lies in the upright plane through the ball's centre; each piece of the line pushes the ball back in.
   * @param {any} d @param {number[][]} wall @param {number} h  the step (0: only push, no slowing)
   */
  function netWall(d, wall, h) {
    const pk = d.pk, rx = d.x - pk.x, rz = d.z - pk.z, dist = Math.hypot(rx, rz);
    const ux = dist > 1e-6 ? rx / dist : 1, uz = dist > 1e-6 ? rz / dist : 0;
    let cr = dist, cy = d.y, nr = 0, ny = 0, hit = false;
    for (let s = 0; s < wall.length - 1; s++) {
      const ar = wall[s][0], ay = wall[s][1], dr = wall[s + 1][0] - ar, dy = wall[s + 1][1] - ay, L2 = dr * dr + dy * dy;
      if (L2 < 1e-12) continue;
      let t = ((cr - ar) * dr + (cy - ay) * dy) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const pr = ar + dr * t, py = ay + dy * t, L = Math.sqrt(L2), inr = dy / L, iny = -dr / L;   // inr, iny: toward the inside
      const vr = cr - pr, vy = cy - py, l = Math.hypot(vr, vy), side = vr * inr + vy * iny;
      if (l > 2 * R || (side >= 0 && l >= R)) continue;
      let mr = inr, my = iny;
      if (side >= 0 && l > 1e-9) { mr = vr / l; my = vy / l; }
      cr = pr + mr * R; cy = py + my * R; nr = mr; ny = my; hit = true;
    }
    if (!hit) return;
    d.x = pk.x + ux * Math.max(0, cr); d.z = pk.z + uz * Math.max(0, cr); d.y = cy;
    const nx = nr * ux, nz = nr * uz, vn = d.vx * nx + d.vy * ny + d.vz * nz;
    if (vn < 0) { const j = (1 + PILE.bounce) * vn; d.vx -= j * nx; d.vy -= j * ny; d.vz -= j * nz; }
    const k = Math.max(0, 1 - PILE.slide * h); d.vx *= k; d.vz *= k; if (d.vy > 0) d.vy *= k;
  }
  /** Two balls in one pocket: pushed apart; a still ball holds unless it is knocked. @param {any} a @param {any} b */
  function ballPair(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l = Math.hypot(dx, dy, dz), m = 2 * R;
    if (l >= m) return;
    const nx = l > 1e-9 ? dx / l : 0, ny = l > 1e-9 ? dy / l : 1, nz = l > 1e-9 ? dz / l : 0, over = m - l;
    const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny + (b.vz - a.vz) * nz;   // below 0: closing
    if (a.asleep && !b.asleep && -rel > PILE.knock) { a.asleep = false; a.still = 0; }
    if (b.asleep && !a.asleep && -rel > PILE.knock) { b.asleep = false; b.still = 0; }
    const wa = a.asleep ? 0 : b.asleep ? 1 : 0.5, wb = 1 - wa;
    a.x -= nx * over * wa; a.y -= ny * over * wa; a.z -= nz * over * wa;
    b.x += nx * over * wb; b.y += ny * over * wb; b.z += nz * over * wb;
    if (rel < 0) {
      const j = (1 + PILE.bounce) * rel;
      if (!a.asleep) { const s = b.asleep ? 1 : 0.5; a.vx += j * s * nx; a.vy += j * s * ny; a.vz += j * s * nz; }
      if (!b.asleep) { const s = a.asleep ? 1 : 0.5; b.vx -= j * s * nx; b.vy -= j * s * ny; b.vz -= j * s * nz; }
    }
  }
  /**
   * Moves every ball in one pocket on by dt; when they all lie still, a pocket that is too full loses its oldest ball.
   * @param {any[]} group  the balls in the pocket, oldest first @param {number} dt
   */
  function stepPocket(group, dt) {
    const h = 1 / 240;
    let n = Math.ceil(dt / h);
    while (n-- > 0) {
      let awake = false;
      for (const d of group) if (!d.gone && !d.asleep) { stepBall(d, h); awake = true; }
      if (!awake) return;
      for (let p = 0; p < 2; p++) {
        for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
          const a = group[i], b = group[j];
          if (!a.gone && !b.gone && (!a.asleep || !b.asleep) && a.y < 0 && b.y < 0) ballPair(a, b);
        }
        for (const d of group) if (!d.gone && !d.asleep && d.y < 0) netWall(d, walls[d.pi], 0);
      }
      for (const d of group) {
        if (d.gone || d.asleep) continue;
        // it keeps turning the way it moves
        const wx = d.vz / R, wz = -d.vx / R, w = Math.hypot(wx, wz);
        if (w > 1e-6) { qTmp.setFromAxisAngle(vTmp.set(wx / w, 0, wz / w), w * h); d.q.premultiply(qTmp); }
        const sp = Math.hypot(d.vx, d.vy, d.vz);
        d.still = d.y < 0 && sp < PILE.sleepSpeed ? d.still + h : 0;
        if (d.still > PILE.sleepSec || d.t > PILE.maxSec) { d.asleep = true; d.vx = d.vy = d.vz = 0; }
      }
      if (group.every(d => d.gone || d.asleep)) trimPocket(group);
    }
  }
  /** The pocket is too full: its oldest ball goes away and the rest settle again. @param {any[]} group */
  function trimPocket(group) {
    const live = group.filter(d => !d.gone);
    if (!live.some(d => d.y + R > PILE.top)) return;
    live[0].gone = true;
    for (const d of live) { d.asleep = false; d.still = 0; d.t = Math.min(d.t, PILE.maxSec - 1.5); }
  }
  /** Every pocket's balls, on by dt; a ball put in without a drop is settled at once. @param {number} dt */
  function stepPockets(dt) {
    /** @type {Map<number, any[]>} */
    const groups = new Map();
    drops.forEach(d => { if (!groups.has(d.pi)) groups.set(d.pi, []); groups.get(d.pi).push(d); });
    groups.forEach(group => {
      group.sort((a, b) => a.order - b.order);
      if (group.some(d => d.fast)) { for (const d of group) d.fast = false; stepPocket(group, PILE.maxSec * 4); }
      else stepPocket(group, dt);
    });
  }

  // ---------------------------------------------------------------- test-only cameras

  const DEBUG_CAMS = {
    pocket: () => { const p = geom.pockets[5]; return [p.x - 0.2, 0.12, p.z - 0.22, p.x, 0, p.z, 40]; },
    pocketTop: () => { const p = geom.pockets[5]; return [p.x, 0.45, p.z + 0.001, p.x, 0, p.z, 40]; },
    side: () => { const p = geom.pockets[3]; return [p.x - 0.3, 0.14, p.z + 0.05, p.x, 0.0, p.z, 40]; },
    sideTop: () => { const p = geom.pockets[3]; return [p.x, 0.45, p.z + 0.001, p.x, 0, p.z, 40]; },
    rack: () => [0.25, 0.12, geom.rackZ + 0.15, 0, 0.02, geom.rackZ - 0.1, 40],
    cushion: () => [hw - 0.12, 0.06, 0.45, hw, 0.02, 0.3, 40],
    low: () => [ox + 0.6, 0.55, oz + 0.7, 0, -0.05, 0, 42],
    under: () => [ox + 1.6, 0.0, 0.4, 0, -0.35, 0, 42],
    cueSide: () => { const b = stage.balls[0].position; return [b.x + 0.45, 0.2, b.z + 0.45, b.x, 0.05, b.z + 0.35, 45]; },
  };
  /**
   * The view from above: straight over the middle, high enough that the whole table fits; a wide window lays the
   * table on its side. Used for the picture and (item 61) to find where the pockets land on the screen.
   * @param {THREE.PerspectiveCamera} c   its aspect already set
   */
  function placeTopCamera(c) {
    const t = Math.tan((cam.topFov * Math.PI / 180) / 2), wide = c.aspect >= 1;
    if (c.fov !== cam.topFov) { c.fov = cam.topFov; c.updateProjectionMatrix(); }
    c.up.set(wide ? -1 : 0, 0, wide ? 0 : -1);   // a wide window lays the table on its side
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    if (!aboveRoom) {
      // no room given (before the HUD has laid itself out): the whole table in the middle of the window, as before item 69
      const along = geom.outerHalfL + cam.topMargin, across = geom.outerHalfW + cam.topMargin;
      const ht = wide ? Math.max(across / t, along / (t * c.aspect)) : Math.max(along / t, across / (t * c.aspect));
      c.position.set(0, ht, 0);
      c.lookAt(0, 0, 0);
      setOffset(c, w, h, 0, 0);
      return;
    }
    // Item 69 stage 2: the table fitted into the room the HUD leaves (the window less a band at each edge, in pixels).
    // The camera stays straight over the middle; its height makes the table (to the outer edge of the wood and the pocket
    // castings, at the height of the rail top, the part nearest the camera) just fill the room, and an off-centre frustum
    // (a view offset) puts the table's middle at the room's middle. A view change only: the rules never see it.
    const ext = tableExtent();
    const r = aboveRoom, rw = Math.max(20, w - r.left - r.right), rh = Math.max(20, h - r.top - r.bottom);
    const halfAcross = wide ? ext.x : ext.z, halfDown = wide ? ext.z : ext.x;   // screen across and screen down, metres
    const s = Math.min(rw / (2 * halfDown), rh / (2 * halfAcross));             // pixels per metre at the rail top
    const ht = ext.y + h / (2 * t * s);
    c.position.set(0, ht, 0);
    c.lookAt(0, 0, 0);
    setOffset(c, w, h, w / 2 - (r.left + rw / 2), h / 2 - (r.top + rh / 2));
  }
  /** The view offset (in pixels) that moves the picture's middle; 0, 0 clears it. Only touches the matrix on a change. */
  function setOffset(c, w, h, dx, dy) {
    const v = c.view;
    if (!dx && !dy) { if (v && v.enabled) c.clearViewOffset(); return; }
    if (v && v.enabled && v.fullWidth === w && v.fullHeight === h && Math.abs(v.offsetX - dx) < 1e-6 && Math.abs(v.offsetY - dy) < 1e-6 && v.width === w && v.height === h) return;
    c.setViewOffset(w, h, dx, dy, w, h);
  }
  /** The room the HUD leaves for the table from above ({left, top, right, bottom} in pixels), or null: the whole window. */
  let aboveRoom = null;
  /** @type {{x:number, z:number, y:number}|null} the table's half size across (x) and along (z) with the pocket castings, and its top */
  let extent = null;
  function tableExtent() {
    if (extent) return extent;
    let x = ox, z = oz, y = hT;
    for (const e of pocketsOnTable()) { x = Math.max(x, -e[0], e[1]); z = Math.max(z, -e[2], e[3]); y = Math.max(y, e[4]); }
    extent = { x, z, y };
    return extent;
  }

  // ---------------------------------------------------------------- item 61: the pockets on the screen, from above
  // Read only: a camera of its own, placed like the view from above, so the answer does not depend on the view in use.
  const topCam = new THREE.PerspectiveCamera(cam.topFov, 1, 0.02, 30), pv = new THREE.Vector3();
  /** @type {number[][]|null} per pocket [x0, x1, z0, z1, yTop] on the table: the hole, the mouth and the metal casting over it */
  let pocketExtents = null;
  function pocketsOnTable() {
    if (pocketExtents) return pocketExtents;
    const P = geom.pockets;
    const ext = P.map(p => [p.x - p.r, p.x + p.r, p.z - p.r, p.z + p.r, hT]);
    const grow = (e, x, y, z) => { e[0] = Math.min(e[0], x); e[1] = Math.max(e[1], x); e[2] = Math.min(e[2], z); e[3] = Math.max(e[3], z); e[4] = Math.max(e[4], y); };
    // the mouth: the two cushion tips and where the jaws meet the wood
    P.forEach((p, i) => { for (let k = 0; k + 1 < p.quad.length; k += 2) grow(ext[i], p.quad[k], hT, p.quad[k + 1]); });
    // the castings as they are built (view/models.js): every corner of the model counts for the pocket it is nearest to
    const cast = scene.getObjectByName('castings');
    if (cast && cast.geometry && cast.geometry.attributes.position) {
      cast.updateWorldMatrix(true, false);
      const pos = cast.geometry.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        pv.fromBufferAttribute(pos, v).applyMatrix4(cast.matrixWorld);
        let best = 0, bd = Infinity;
        for (let i = 0; i < P.length; i++) { const d = (pv.x - P[i].x) ** 2 + (pv.z - P[i].z) ** 2; if (d < bd) { bd = d; best = i; } }
        grow(ext[best], pv.x, pv.y, pv.z);
      }
    }
    pocketExtents = ext;
    return ext;
  }
  /** A box on the table (x0..x1, z0..z1, from y0 up to y1) as a box on the screen, seen from topCam. */
  function screenBox(x0, x1, z0, z1, y0, y1, w, h) {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const x of [x0, x1]) for (const z of [z0, z1]) for (const y of [y0, y1]) {
      pv.set(x, y, z).project(topCam);
      const sx = (pv.x + 1) / 2 * w, sy = (1 - pv.y) / 2 * h;
      a = Math.min(a, sx); b = Math.min(b, sy); c = Math.max(c, sx); d = Math.max(d, sy);
    }
    return { x0: a, y0: b, x1: c, y1: d };
  }

  function debugCamera() {
    let s = debugCam;
    if (typeof s === 'string') {
      const mm = /^ball(\d+)$/.exec(s);
      if (mm) { const b = stage.balls[+mm[1]].position; s = [b.x + 0.09, b.y + 0.07, b.z + 0.12, b.x, b.y, b.z, 35]; }
      else s = DEBUG_CAMS[s] ? DEBUG_CAMS[s]() : null;
    }
    if (!s) return false;
    if (camera.fov !== (s[6] || 40)) { camera.fov = s[6] || 40; camera.updateProjectionMatrix(); }
    camera.up.set(0, 1, 0);
    camera.position.set(s[0], s[1], s[2]); camera.lookAt(s[3], s[4], s[5]);
    return true;
  }

  return {
    /** @param {'aim'|'top'} m */
    setMode(m) { if (m !== mode) { mode = m; snap = true; } },
    getMode() { return mode; },
    /** Start the cue's forward stroke. Call on the frame the shot is taken. */
    strike(bx, by, bz, f) { strike = { t: 0, bx, by, bz, f: { ...f }, gap: controls.cue.restGap + f.pull * controls.cue.pullDistance }; },
    /** @param {'green'|'blue'|'red'} name */
    setFelt(name) { stage.setFelt(name); },
    /** Items 52 and 55: the balls' look, at once. @param {import('./textures.js').BallLook|null} look */
    setBallLook(look) { stage.setBallLook(look); },
    /** Picture quality. @param {'low'|'medium'|'high'} name */
    setQuality(name) { stage.setQuality(name); rackAnim.setQuality(stage.quality); miniWarm = false; rackWarm = false; if (mirror) mirror.setQuality(stage.quality); resize(); },
    /**
     * The wooden triangle rack's show round a fresh rack (practice; drawing only). Only a 15-ball rack is a triangle.
     * @param {{id:number, x:number, z:number, where?:string}[]} balls  the game's balls as the rules racked them
     * @param {() => void} [done]
     * @returns {boolean} whether it plays
     */
    playRackAnim(balls, done) {
      const rack = balls.filter(b => b.id !== 0 && (!b.where || b.where === 'table')).map(b => ({ id: b.id, x: b.x, z: b.z }));
      return rackAnim.play(rack, done);
    },
    /** The rack's show is playing (no shot may be taken). */
    racking() { return rackAnim.active; },
    /** Ends the rack's show at once. */
    stopRackAnim() { rackAnim.stop(); },
    snapCamera() { snap = true; },
    /**
     * What happened in a tick of the rules: a ball dropping into a pocket, and the track a hard shot leaves on the felt.
     * @param {import('../rules/types.js').GameEvent[]} events
     * @param {{dirX:number, dirZ:number}|null} [shot]   the shoot action applied in this tick (its direction), if any
     * @param {boolean} [quiet]   item 49: the tick is part of a skip: only the felt tracks are kept (both PCs draw the same)
     */
    onEvents(events, shot, quiet) {
      for (const e of events) {
        if (quiet && (e.type === 'pocket' || e.type === 'nudge')) continue;   // item 49: a skipped part shows no drops and no jolts
        if (e.type === 'pocket' && e.ball >= 0 && e.ball < NB) startDrop(e);
        else if (e.type === 'cueStrike' && shot && e.ball === 0) tracks.add(e.x, e.z, shot.dirX, shot.dirZ, e.speed || 0);
        else if (e.type === 'rerack') tracks.clear();
        else if (e.type === 'nudge') {
          // the event's way is the balls'; the table jumps the way nudgeCfg.jerk says (-1: the other way)
          const j = nudgeCfg.jerk === 1 ? 1 : -1;
          jolt = { t: 0, dx: j * (e.dirX || 0), dz: j * (e.dirZ || 0) }; joltCount++;
          stage.nudgeChalk(e.dirX || 0, e.dirZ || 0);   // item 88: the chalk cubes slide a little in their holders
        }
      }
    },
    /** A new rack or a new game: clean felt. */
    clearTracks() { tracks.clear(); },
    /** Item 45: the small view's size, this player's own choice (never sent). @param {'small'|'medium'|'large'|'off'} name */
    setMiniSize(name) { if (['small', 'medium', 'large', 'off'].includes(name) && name !== miniSize) { miniSize = name; if (name === 'off') miniFade = 0; resize(); } },
    /** Test only: true keeps the small view from above away (to measure what it costs). */
    blockMini(on) { miniBlocked = !!on; },
    /** Item 134: the 'mirror' action (Q or its button): swing the mirror down or up; false when it cannot show now. */
    toggleMirror() { return mirror ? mirror.toggle() : false; },
    /** Item 134: the bottom of the lowest part of the HUD at the top of the window (CSS px); the mirror hangs below it. @param {number} y */
    setMirrorTop(y) { if (mirror) mirror.setTop(y); },
    /** Item 134: the mirror's state (null when it is switched off in the data); test only: hold its swing, or set it down or up. */
    mirrorInfo: () => (mirror ? mirror.info() : null),
    mirrorAvailable: () => !!(mirror && mirror.available()),
    mirrorTestEye: (t) => { if (mirror) mirror.testEye(t); },
    mirrorHold(x) { if (mirror) mirror.hold(x); },
    mirrorSetDown(on) { if (mirror) mirror.setDown(on); },
    mirrorTune(patch) { return mirror ? mirror.tune(patch) : null; },
    /** Test only (item 134): ms for one mirror picture, waited out on the graphics card; null with no mirror. @param {number} n */
    mirrorTime(n) { return mirror ? mirror.time(n) : null; },
    /** Test only: flood the table with even light of this strength, to look into the pockets (never used in a game). */
    testLight(v) { scene.add(new THREE.AmbientLight(0xffffff, v || 2)); },
    /** Test only: the colour drawn at a point of the picture (x, y from 0 to 1, from the top left), as [r, g, b]; inFrame: read from the next frame's own drawing instead (a promise). */
    pixel(x, y, inFrame) {
      if (inFrame) return new Promise(done => { pixelAsk = { x, y, done }; });
      renderer.render(scene, camera);
      const gl = renderer.getContext(), px = new Uint8Array(4);
      gl.readPixels(Math.round(x * (gl.drawingBufferWidth - 1)), Math.round((1 - y) * (gl.drawingBufferHeight - 1)), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return [px[0], px[1], px[2]];
    },
    /** Test only: what is drawn at a point of the picture (x, y from 0 to 1, from the top left): the parts under it, nearest first. */
    pick(x, y) {
      const rc = new THREE.Raycaster();
      rc.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), camera);
      // only parts that are drawn (the raycaster also finds hidden ones); each with its material's colour and picture
      const shown = o => { for (let q = o; q; q = q.parent) if (!q.visible) return false; return true; };
      return rc.intersectObjects(scene.children, true).filter(h => shown(h.object)).slice(0, 6).map(h => {
        const m = [].concat(h.object.material)[0] || {};
        return { name: h.object.name || (h.object.parent && h.object.parent.name) || '?', d: +h.distance.toFixed(4), at: [+h.point.x.toFixed(4), +h.point.y.toFixed(4), +h.point.z.toFixed(4)],
          mat: m.type, colour: m.color ? m.color.getHexString() : '', map: m.map ? (m.map.name || m.map.uuid.slice(0, 6)) : '', order: h.object.renderOrder };
      });
    },
    /**
     * Test only: what drawing the picture as it stands costs. Draws it `n` times (after a few to warm up) and waits for
     * the graphics card to finish; returns milliseconds per picture.
     * @param {number} n
     * @returns {number}
     */
    timeFrames(n) {
      const gl = renderer.getContext(), px = new Uint8Array(4);
      const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      for (let i = 0; i < 5; i++) renderer.render(scene, camera);
      sync();
      const t0 = performance.now();
      for (let i = 0; i < n; i++) renderer.render(scene, camera);
      sync();
      return (performance.now() - t0) / n;
    },
    /**
     * Test only (item 123): what each part of the picture costs. Times the picture whole, then with each part left out
     * in turn (the table's pieces, the balls, each lamp, the soft ball shadows, half the pixels), in ms per picture.
     * @param {number} n  pictures per timing
     */
    partCosts(n) {
      const t = () => +this.timeFrames(n || 20).toFixed(2);
      const out = { full: t(), without: {} };
      const without = (name, objs) => {
        const was = objs.map(o => o.visible); objs.forEach(o => { o.visible = false; });
        out.without[name] = t(); objs.forEach((o, i) => { o.visible = was[i]; });
      };
      const groups = scene.children.filter(o => o.isGroup);
      groups.forEach((g, gi) => g.children.forEach((c, ci) => without('table:' + (c.name || c.type + gi + '.' + ci), [c])));
      without('balls', scene.children.filter(o => o.isMesh && /ball/i.test(o.name || '')));
      scene.children.filter(o => o.isLight).forEach((l, i) => without('light' + i + ':' + l.type, [l]));
      const mats = new Set(); scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => mats.add(m)); });
      const occ = [...mats].filter(m => m.defines && 'OCC_BALLS' in m.defines);
      occ.forEach(m => { delete m.defines.OCC_BALLS; m.needsUpdate = true; });
      out.without.softBallShadows = t();
      occ.forEach(m => { m.defines.OCC_BALLS = ''; m.needsUpdate = true; });
      const pr = renderer.getPixelRatio(); renderer.setPixelRatio(pr / Math.SQRT2);
      out.without.halfPixels = t(); renderer.setPixelRatio(pr);
      out.lights = scene.children.filter(o => o.isLight).length; out.occMaterials = occ.length;
      out.names = scene.children.map(o => (o.name || o.type));
      return out;
    },
    /**
     * Test only (item 123): draws the picture with the ball shadows worked out the new way and the old way
     * (occlusion.js OCC_SLOW), and compares the two pixel by pixel; also times both. They should match.
     * @param {number} n  pictures per timing
     */
    shadowPathDiff(n) {
      const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const grab = () => { renderer.render(scene, camera); const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
      const mats = new Set(); scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => mats.add(m)); });
      const occ = [...mats].filter(m => m.defines && ('OCC_BALLS' in m.defines || 'OCC_CUE' in m.defines));
      const slow = on => occ.forEach(m => { if (on) m.defines.OCC_SLOW = ''; else delete m.defines.OCC_SLOW; m.needsUpdate = true; });
      const fast = grab(), fastMs = this.timeFrames(n || 20);
      slow(true); const old = grab(), oldMs = this.timeFrames(n || 20); slow(false);
      let max = 0, over2 = 0, sum = 0;
      for (let i = 0; i < fast.length; i++) { if ((i & 3) === 3) continue; const d = Math.abs(fast[i] - old[i]); sum += d; if (d > max) max = d; if (d > 2) over2++; }
      return { pixels: w * h, materials: occ.length, maxDiff: max, meanDiff: +(sum / (w * h * 3)).toFixed(4), channelsOver2: over2, newMs: +fastMs.toFixed(2), oldMs: +oldMs.toFixed(2) };
    },
    /** Test only: a fingerprint of the tracks on the felt (two PCs online must match). */
    tracksPrint() { return tracks.fingerprint(); },
    /** Test only: look from a fixed place. A name (pocket, pocketTop, side, sideTop, rack, cushion, low, under, cueSide, ballN) or [x, y, z, lookX, lookY, lookZ, fov]; null for the game cameras. */
    setDebugCamera(spec) { debugCam = spec || null; snap = true; },
    /**
     * The point on the table under a place on the screen (pixels from the canvas's top left), at ball height.
     * @returns {{x:number, z:number}|null}
     */
    screenToTable(px, py) {
      const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
      ray.setFromCamera(ndc.set((px / w) * 2 - 1, -(py / h) * 2 + 1), camera);
      const d = ray.ray.direction, o = ray.ray.origin;
      if (Math.abs(d.y) < 1e-6) return null;
      const t = (R - o.y) / d.y;
      return t > 0 ? { x: o.x + d.x * t, z: o.z + d.z * t } : null;
    },
    /**
     * The nudge (item 41): a way on the screen ('up' = away from the camera / up the screen, 'down', 'left', 'right')
     * as the nearest of the four table directions, from the camera as it was last drawn (behind the ball, turned by
     * the look-around during the roll, or from above).
     * Screen up on the felt: the camera's up axis plus its forward axis, laid flat. Looking down the table behind the
     * ball, the forward axis gives it; straight from above (forward points down) the up axis gives it, the way the
     * table lies on the screen. Screen right: the camera's right axis, laid flat. Then the bigger of the X and Z parts wins.
     * @param {'up'|'down'|'left'|'right'} way
     * @returns {{dirX:number, dirZ:number}}
     */
    screenWayToTable(way) {
      const e = camera.matrixWorld.elements;
      let x, z;
      if (way === 'left' || way === 'right') { x = e[0]; z = e[2]; }   // the right axis
      else { x = e[4] - e[8]; z = e[6] - e[10]; }                    // up axis + forward axis (forward is -Z of the camera)
      if (way === 'left' || way === 'down') { x = -x; z = -z; }
      if (Math.abs(x) >= Math.abs(z)) return { dirX: x >= 0 ? 1 : -1, dirZ: 0 };
      return { dirX: 0, dirZ: z >= 0 ? 1 : -1 };
    },
    /** Where a point on the table (at ball height) is on the screen, in pixels from the canvas's top left. */
    tableToScreen(x, z) {
      proj.set(x, R, z).project(camera);
      return { x: (proj.x + 1) / 2 * (canvas.clientWidth || 1), y: (1 - proj.y) / 2 * (canvas.clientHeight || 1) };
    },
    /**
     * Item 61, read only: where things are on the screen in the view from above at this window size (whichever view is
     * in use now), in pixels from the canvas's top left. pockets: one box per pocket (the hole, the mouth and its metal
     * casting), in the rules' order, with its kind; outer: the table to the outer edge of the wood; felt: the playing
     * surface to the cushion noses.
     * Item 69: with the room the HUD set (setAboveRoom), as the view from above draws the table now.
     * @returns {{pockets:{kind:string, x0:number, y0:number, x1:number, y1:number}[], outer:Object, felt:Object, wide:boolean}}
     */
    /**
     * Item 69 stage 2: the room the HUD leaves for the table in the view from above, in pixels from each edge of the
     * canvas ({left, top, right, bottom}); the table is drawn as large as fits in what is left. null: the whole window.
     * Drawing only (and the mouse-to-table mapping follows the same camera).
     * @param {{left:number, top:number, right:number, bottom:number}|null} room
     */
    setAboveRoom(room) {
      aboveRoom = room ? { left: Math.max(0, room.left || 0), top: Math.max(0, room.top || 0), right: Math.max(0, room.right || 0), bottom: Math.max(0, room.bottom || 0) } : null;
    },
    /** Item 69: the room given to the table from above (null: the whole window). */
    aboveRoom: () => (aboveRoom ? { ...aboveRoom } : null),
    pocketsFromAbove() {
      const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
      topCam.aspect = w / h; topCam.updateProjectionMatrix();
      placeTopCamera(topCam);
      topCam.updateProjectionMatrix();
      topCam.updateMatrixWorld();
      const pockets = pocketsOnTable().map((e, i) => ({ kind: geom.pockets[i].kind, ...screenBox(e[0], e[1], e[2], e[3], 0, e[4], w, h) }));
      return { pockets, outer: screenBox(-ox, ox, -oz, oz, 0, hT, w, h), felt: screenBox(-hw, hw, -hl, hl, 0, 0, w, h), wide: w >= h };
    },
    /**
     * Item 67, read only (for the checks): the pockets' boxes as the camera in use shows them in the last picture, in
     * pixels from the canvas's top left. A pocket partly behind the camera, or wholly off the screen, is left out.
     * @returns {{kind:string, x0:number, y0:number, x1:number, y1:number}[]}
     */
    pocketsOnScreen() {
      const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, out = [];
      camera.updateMatrixWorld();
      pocketsOnTable().forEach((e, i) => {
        let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity, behind = false;
        for (const x of [e[0], e[1]]) for (const z of [e[2], e[3]]) for (const y of [0, e[4]]) {
          pv.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
          if (pv.z > -camera.near) { behind = true; continue; }
          pv.applyMatrix4(camera.projectionMatrix);
          const sx = (pv.x + 1) / 2 * w, sy = (1 - pv.y) / 2 * h;
          a = Math.min(a, sx); b = Math.min(b, sy); c = Math.max(c, sx); d = Math.max(d, sy);
        }
        if (!behind && c > 0 && a < w && d > 0 && b < h) out.push({ kind: geom.pockets[i].kind, x0: a, y0: b, x1: c, y1: d });
      });
      return out;
    },

    /** @param {FrameInfo} f */
    render(f) {
      const st = f.state, a = f.alpha, p = f.prev, balls = stage.balls;
      for (let i = 0; i < NB; i++) {
        const b = st.balls[i], m = balls[i];
        if (!b) { m.visible = false; occ.setBall(i, 0, 0, 0, 0); continue; }
        if (b.where === 'table') {
          forget(i);
          m.visible = true;
          m.position.set(p[i * 3] + (b.x - p[i * 3]) * a, p[i * 3 + 1] + (b.y - p[i * 3 + 1]) * a, p[i * 3 + 2] + (b.z - p[i * 3 + 2]) * a);
          m.quaternion.set(b.qx || 0, b.qy || 0, b.qz || 0, b.qw === undefined ? 1 : b.qw).multiply(m.userData.base);
          lastVel[i].x = b.vx; lastVel[i].y = b.vy; lastVel[i].z = b.vz;
        } else if (b.where === 'potted' && b.pocket >= 0 && geom.pockets[b.pocket] && !(i === 0 && f.ghost)) {
          // item 97: in a pocket (the cue ball leaves it once it is taken in hand)
          const d = drops.get(i);
          if (!d || d.pi !== b.pocket) { forget(i); restIn(i, b.pocket); }
        } else forget(i);
      }
      // the rack's shuffle moves the carried balls as drawn (never in the rules); 0 offset outside the shuffle
      rackAnim.update(f.dt);
      rackAnim.applyTo(balls);
      stepPockets(f.dt);
      for (let i = 0; i < NB; i++) {
        const b = st.balls[i], m = balls[i];
        if (!b) continue;
        if (b.where !== 'table') {
          const d = drops.get(i);
          m.visible = !!d && !d.gone;
          if (m.visible) { m.position.set(d.x, d.y, d.z); m.quaternion.copy(d.q); }
        }
        if (m.visible) occ.setBall(i, m.position.x, m.position.y, m.position.z, R); else occ.setBall(i, 0, 0, 0, 0);
      }
      const cb = st.balls[0], cbm = balls[0];
      const aiming = st.phase === 'aim' && cb.where === 'table';
      // while the rack is shown no shot can be taken: no cue and no aim lines (the camera behaves as before). The title's
      // game keeps its cue at the cue ball through the rack (item 116, Jon, 2026-12-02: "keep teh cue stick at teh cue ball at start")
      const cueUp = aiming && (!rackAnim.active || !!f.cueThroughRack);

      // cue
      lifted.sin = f.elevSin; lifted.cos = f.elevCos;
      if (strike) {
        strike.t += f.dt;
        const g = Math.max(0, strike.gap * (1 - strike.t / 0.05));
        placeCue(strike.bx, strike.by, strike.bz, strike.f, g - Math.min(0.02, strike.t * 0.4));
        if (strike.t > 0.45) strike = null;
        cueAppear = 1; cueAlpha.value = 1;
      } else if (cueUp) {
        placeCue(cbm.position.x, cbm.position.y, cbm.position.z, f, controls.cue.restGap + f.pull * controls.cue.pullDistance);
        // item 29 (Jon, 2026-12-03: "can we have the cue stick kind of drop down and fade in better not just appear out of
        // no where?"): a turn's cue comes down from appear.drop metres above its place and fades in over appear.sec
        const ap = controls.cue.appear;
        cueAppear = Math.min(1, cueAppear + Math.max(0, f.dt || 0) / ap.sec);
        const u = cueAppear * cueAppear * (3 - 2 * cueAppear);
        stage.cue.position.y += ap.drop * (1 - u) * (1 - u);
        cueAlpha.value = u;
        if (u < 0.6) occ.setCue(0, 0, 0, 0, 0, 0, 0, 0);   // its shadow only once it is mostly there
      } else { stage.cue.visible = false; occ.setCue(0, 0, 0, 0, 0, 0, 0, 0); cueAppear = 0; cueAlpha.value = 0; liftSnap = true; }

      // aim help
      const c = cueUp && f.aimHelp !== 'none' ? f.contact : null;
      // item 60: the short and the full aim help both draw the look-ahead's lines (the short one gets them cut short:
      // no cue ball line after the contact, a short hint of the hit ball's way)
      const pv = cueUp && f.aimHelp !== 'none' && f.preview && f.preview.ok ? f.preview : null;
      cueLine.visible = targetLine.visible = glanceLine.visible = ring.visible = false;
      cuePath.visible = cueAfterPath.visible = targetPath.visible = false;
      aimShown = pv ? 'paths' : c && c.kind !== 'none' ? 'straight' : 'none';
      if (pv) {
        // the real paths from the look-ahead (items 40 and 60); the view only draws what the rules worked out
        const y = 0.0015;
        const e = camera.matrixWorld.elements, key = e.map(v => v.toFixed(4)).join(',') + camera.fov + ',' + renderer.getSize(wSize).x + 'x' + wSize.y;
        if (pv !== shownPreview || key !== lineCamKey) {
          shownPreview = pv; lineCamKey = key;
          // item 48: dotted where the ball is in the air; note 10: widened far away
          setRibbon(cuePath, pv.cueLine, lineWidth(lineCfg.cue, y), y, pv.cueLineAir, dotsCfg);
          setRibbon(cueAfterPath, pv.cueAfter, lineWidth(lineCfg.after, y), y, pv.cueAfterAir, dotsCfg);
          setRibbon(targetPath, pv.targetLine, lineWidth(lineCfg.target, y), y, pv.targetLineAir, dotsCfg);
        }
        cuePath.visible = !!cuePath.userData.ok;
        cueAfterPath.visible = !!cueAfterPath.userData.ok;
        targetPath.visible = !!targetPath.userData.ok;
        if (pv.kind !== 'none') { ring.visible = true; ring.position.set(pv.x, y, pv.z); }
      } else if (c && c.kind !== 'none') {
        const y = 0.0015, full = f.aimHelp === 'full';
        setStrip(cueLine, cb.x + f.dirX * R, cb.z + f.dirZ * R, c.x, c.z, lineWidth(lineCfg.cue, y), y);
        ring.visible = true; ring.position.set(c.x, y, c.z);
        if (c.kind === 'ball') {
          const tb = st.balls[c.ballId];
          const tl = clipLength(tb.x, tb.z, c.targetDirX, c.targetDirZ, geom.halfW, geom.halfL, full ? 1.6 : shortLen + R);
          setStrip(targetLine, tb.x + c.targetDirX * R, tb.z + c.targetDirZ * R, tb.x + c.targetDirX * tl, tb.z + c.targetDirZ * tl, lineWidth(lineCfg.target, y), y);
          if (full) {
            const gl = clipLength(c.x, c.z, c.cueDirX, c.cueDirZ, geom.halfW, geom.halfL, 0.8);
            setStrip(glanceLine, c.x + c.cueDirX * R, c.z + c.cueDirZ * R, c.x + c.cueDirX * gl, c.z + c.cueDirZ * gl, lineWidth(lineCfg.after, y), y);
          }
        } else if (c.kind === 'cushion' && full) {
          const gl = clipLength(c.x, c.z, c.cueDirX, c.cueDirZ, geom.halfW - R, geom.halfL - R, 1.2);
          setStrip(glanceLine, c.x, c.z, c.x + c.cueDirX * gl, c.z + c.cueDirZ * gl, lineWidth(lineCfg.after, y), y);
        }
      }

      // cue ball in hand
      const ghost = stage.ghost;
      ghost.visible = !!f.ghost;
      if (f.ghost) { ghost.position.set(f.ghost.x, R, f.ghost.z); ghost.material.color.setHex(f.ghost.ok ? 0xffffff : 0xff6a5a); }

      // camera
      stage.stepChalk(f.dt);   // item 88: the chalk cubes in their holders
      if (mode !== 'top' || debugCam || f.camera) setOffset(camera, 0, 0, 0, 0);   // the view offset is only for the view from above
      if (f.camera) {
        // the title screen's camera (titleDemo.js), placed by the caller
        const c = f.camera;
        if (camera.fov !== c.fov) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
        camera.up.set(0, 1, 0);
        camera.position.set(c.pos[0], c.pos[1], c.pos[2]); camera.lookAt(c.look[0], c.look[1], c.look[2]);
      } else if (debugCam && debugCamera()) {
        // test only
      } else if (mode === 'top') {
        placeTopCamera(camera);
      } else {
        if (camera.fov !== cam.aimFov) { camera.fov = cam.aimFov; camera.updateProjectionMatrix(); }
        camera.up.set(0, 1, 0);
        // the camera only moves while there is something to aim; during the roll it stays where it was
        // (it may be turned in place by the player, and lifted by the peek, below)
        const watch = !!f.watch;
        if (watch !== wasWatch) { lookYaw = 0; lookTilt = 0; if (!watch) { needHome = true; sinceWatch = 0; } wasWatch = watch; }
        if (!watch) sinceWatch += f.dt;
        if (watch) {
          // item 91: another player's turn: stand at the middle of a long side, at a person's eye height, looking down at the table
          const sd = watchCfg.side < 0 ? -1 : 1;
          wantPos.set(sd * (geom.outerHalfW + watchCfg.back + watchCfg.backPerLength * geom.outerHalfL), watchCfg.height, 0);
          wantLook.set(sd * watchCfg.lookAcross, 0, 0);
        } else if (aiming || snap || needHome) {
          if (aiming) needHome = false;
          const bx = cb.where === 'table' ? cbm.position.x : 0, bz = cb.where === 'table' ? cbm.position.z : geom.lineZ;
          // with the butt of the cue raised (or lifted over a rail), the camera rises too, so you look down over the cue and not into it
          let cueHere = R + (cam.aimBack + 0.1) * (lifted.sin / Math.max(0.2, lifted.cos));
          // a cue lifted steeply over a rail passes far above the camera anyway: then follow the cue's real angle only
          if (cueHere > 0.9) cueHere = R + (cam.aimBack + 0.1) * (f.elevSin / Math.max(0.2, f.elevCos));
          // item 81 (Jon, 2026-11-29: "Camera never moves with the cue"): with cam.followCue off the camera keeps its
          // height whatever the cue's slant; the rise above is only used when the number is switched back on
          wantPos.set(bx - f.dirX * cam.aimBack, cam.followCue ? Math.max(cam.aimHeight, cueHere + cam.aboveCue) : cam.aimHeight, bz - f.dirZ * cam.aimBack);
          wantLook.set(bx + f.dirX * cam.aimLookAhead, 0, bz + f.dirZ * cam.aimLookAhead);
        }
        // the walk to the side of the table and back is a slower glide than the small moves behind the ball
        const k = snap ? 1 : 1 - Math.exp(-f.dt * (watch || sinceWatch < 1.6 ? Math.min(cam.follow, watchCfg.follow) : cam.follow));
        // item 90: this player's own shot is rolling: the look fades in, the camera eases back
        const myRoll = st.phase === 'rolling' && !watch;
        rollT = myRoll ? rollT + f.dt : 0;
        const lookEase = !myRoll || afterCfg.seconds <= 0 ? 1 : afterCfg.lookStart + (1 - afterCfg.lookStart) * smooth01(rollT / afterCfg.seconds);
        // the glide home (view/glideHome.js): when the balls stop and when aiming starts, what is left of the old view
        // fades out from rest instead of at its fastest; the place behind the ball still follows the aim as before
        let gs = null;
        if (glide) {
          const rolling = st.phase === 'rolling';
          if (snap || watch || rolling || sinceWatch < 1.6) glide.stop();   // the walk back from the standing view is left as it was
          else {
            // it starts when the balls stop (the turn) and when aiming starts (the move); and again if the aim is set in
            // the first moments of the move (item 130 turns the cue to face a ball a picture after aiming starts)
            const turnStart = glideWasRoll, moveStart = aiming && (!glideWasAim || (glide.young() && glideAimAt.distanceTo(wantPos) > 0.02));
            if (turnStart || moveStart) {
              const again = !turnStart && glide.young() === 'both';
              let deg = 0, metres = 0;
              if (turnStart || again) {
                deg = Math.max(Math.abs(lookYaw), lookTilt) * 180 / Math.PI;
                metres = Math.hypot(afterCfg.back * backE + (crane ? crane.back : 0), afterCfg.up * backE + (crane ? crane.up : 0));
              }
              if (moveStart) {
                glideF.copy(wantPos); glideFL.copy(wantLook);
                glideG.subVectors(camBase, wantPos); glideGL.subVectors(look, wantLook);
                // item 143 (Jon, 2026-12-03: the whip round to the nearest ball "is a little too abrupt/swingy"): round the
                // cue ball instead of straight across (glideHome.orbit; false: the straight glide as before)
                orbitG.on = !!cam.glideHome.orbit; orbitG.left = 1;
                if (orbitG.on) { const pv = pivotXZ(wantPos, wantLook); orbitGap(camBase, wantPos, pv, orbitG.c); orbitGap(look, wantLook, pv, orbitG.l); }
                let d = Math.atan2(look.z - camBase.z, look.x - camBase.x) - Math.atan2(wantLook.z - wantPos.z, wantLook.x - wantPos.x);
                d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
                deg = Math.max(deg, Math.abs(d) * 180 / Math.PI); metres = Math.max(metres, glideG.length(), glideGL.length());
              }
              glide.start({ turn: turnStart || again, move: moveStart, deg, metres });
            }
          }
          gs = glide.step(f.dt);
          glideWasRoll = rolling && !watch; glideWasAim = aiming && !watch; glideAimAt.copy(wantPos);
        }
        const kTurn = gs && gs.turn >= 0 ? 1 - gs.turn : k;   // the share of the turn, tilt, backing away and lift closed this picture
        if (snap) backE = 0; else if (myRoll) backE = smooth01(rollT / Math.max(0.1, afterCfg.backSeconds)); else backE *= 1 - kTurn;
        if (gs && gs.move >= 0) {
          glideF.lerp(wantPos, k); glideFL.lerp(wantLook, k);
          glideG.multiplyScalar(gs.move); glideGL.multiplyScalar(gs.move);
          if (orbitG.on) {
            orbitG.left *= gs.move;
            const pv = pivotXZ(glideF, glideFL);
            orbitAt(camBase, glideF, pv, orbitG.c, orbitG.left); orbitAt(look, glideFL, pv, orbitG.l, orbitG.left);
          } else { camBase.addVectors(glideF, glideG); look.addVectors(glideFL, glideGL); }
        } else {
          camBase.lerp(wantPos, k);
          look.lerp(wantLook, k);
        }
        // item 133: the lift follows the last picture's look down. Its room to back away is measured from where the
        // backing away after the shot ends (not where it is now), so it never has to give back ground as that goes on
        if (crane) {
          const gx = look.x - camBase.x, gz = look.z - camBase.z, gl = Math.hypot(gx, gz) || 1, bk = afterCfg.back;
          crane.step({ dt: f.dt, on: myRoll, snap, k: kTurn, tilt: lookTilt, most: lastMost, x: camBase.x - gx / gl * bk, z: camBase.z - gz / gl * bk, backX: -gx / gl, backZ: -gz / gl, ox, oz });
        }
        // look around (item 33): while the balls roll the mouse turns the view in place; afterwards it glides back
        // to the aim at the same speed as the camera glides back behind the cue ball. Never touches the aim itself.
        if (snap) lookYaw = 0;
        else if (watch) { const m = watchCfg.maxTurnDeg * Math.PI / 180; lookYaw = Math.max(-m, Math.min(m, lookYaw + (f.lookDelta || 0))); }
        else if (st.phase === 'rolling') lookYaw += (f.lookDelta || 0) * lookEase;
        else lookYaw *= 1 - kTurn;
        lookYaw -= Math.round(lookYaw / (2 * Math.PI)) * 2 * Math.PI;
        // item 135: auto panning keeps the moving balls in the picture during your own roll, until you look yourself;
        // its turn becomes part of the look-around turn, so the limit below and the glide back afterwards apply to it
        if (autoPan) {
          panBalls.length = 0;
          if (myRoll && !snap) for (let i = 0; i < NB; i++) {
            const b = st.balls[i];
            if (b && b.where === 'table' && b.moving) panBalls.push({ x: balls[i].position.x, z: balls[i].position.z, speed: Math.hypot(b.vx, b.vz), cue: i === 0 });
          }
          lookYaw += autoPan.step({ dt: f.dt, on: myRoll && !snap, lookYaw, baseYaw: Math.atan2(look.z - camBase.z, look.x - camBase.x), camX: camera.position.x, camZ: camera.position.z,
            halfFov: Math.atan(Math.tan(camera.fov * Math.PI / 360) * camera.aspect), playerLook: Math.abs(f.lookDelta || 0) + Math.abs(f.lookDown || 0), playerTurn: f.lookDelta || 0, balls: panBalls });
        }
        // item 100 (Jon, 2026-11-30, "Keep the table in view"): from beside the table (the camera outside its outer edge)
        // the turn while the balls roll stops when the middle of the picture would leave the table; over the table it is free
        if (!snap && !watch && st.phase === 'rolling') {
          const gx = look.x - camBase.x, gz = look.z - camBase.z, gl = Math.hypot(gx, gz) || 1, bk = afterCfg.back * backE + (crane ? crane.back : 0);
          const px = camBase.x - gx / gl * bk, pz = camBase.z - gz / gl * bk;
          if (Math.abs(px) > ox || Math.abs(pz) > oz) {
            const base = Math.atan2(gz, gx);
            let lo = Infinity, hi = -Infinity;
            for (const [cx, cz] of [[ox, oz], [-ox, oz], [-ox, -oz], [ox, -oz]]) {
              let d = Math.atan2(cz - pz, cx - px) - base;
              d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
              lo = Math.min(lo, d); hi = Math.max(hi, d);
            }
            if (hi - lo < Math.PI) lookYaw = Math.max(lo, Math.min(hi, lookYaw));
          }
        }
        if (autoPan) autoPan.limited(lookYaw);
        const fx = look.x - camBase.x, fz = look.z - camBase.z, c = Math.cos(lookYaw), s = Math.sin(lookYaw);
        const rx = fx * c - fz * s, rz = fx * s + fz * c, rl = Math.hypot(rx, rz) || 1, ux = rx / rl, uz = rz / rl;
        // peek (item 34): up and a little over toward where the view looks, eased in and out
        const e = Math.max(0, Math.min(1, peekX));
        // item 90: backed away along the way the camera looks before any turn, and a touch higher
        const fl = Math.hypot(fx, fz) || 1, bk = afterCfg.back * backE + (crane ? crane.back : 0);   // item 133: and the crane's
        camera.position.set(camBase.x + ux * peekCfg.over * e - fx / fl * bk, camBase.y + peekCfg.rise * e + afterCfg.up * backE + (crane ? crane.up : 0), camBase.z + uz * peekCfg.over * e - fz / fl * bk);
        lookAt.set(camBase.x + rx + ux * peekCfg.lookAhead * e, look.y, camBase.z + rz + uz * peekCfg.lookAhead * e);
        // look down (item 43): while the balls roll the mouse toward you tilts the view down, only down, and only so far
        // that the bottom of the picture reaches the felt downCfg.feet metres in front of the spot under the camera
        // (a ball at the camera's feet); it glides back with the turn when the balls stop
        const tiltBefore = lookTilt;
        if (snap) lookTilt = 0;
        else if (watch) lookTilt += f.lookDown || 0;
        else if (st.phase === 'rolling') lookTilt += (f.lookDown || 0) * lookEase;
        else lookTilt *= 1 - kTurn;
        {
          const dx = lookAt.x - camera.position.x, dy = lookAt.y - camera.position.y, dz = lookAt.z - camera.position.z;
          const hl2 = Math.hypot(dx, dz) || 1e-6, p0 = Math.atan2(-dy, hl2), half = (cam.aimFov * Math.PI / 180) / 2;
          const maxDeg = crane ? crane.maxDeg : downCfg.maxDeg, feet = crane ? crane.feet : downCfg.feet;   // item 133: a little further with the lift
          let most = Math.max(0, Math.min(maxDeg * Math.PI / 180, Math.atan2(camera.position.y, Math.max(0.001, feet)) - (p0 + half)));
          // item 100 (Jon, 2026-11-30: "just dont let me do this like there is no point for me to be able to look down
          // here", "i want the rail in view still"): the bottom of the picture never runs past the table's outer edge
          // (as drawn, with the rail), so from the rail the view stops with the rail in view and never shows the dark under it
          {
            const ux = dx / hl2, uz = dz / hl2, px = camera.position.x, pz = camera.position.z, edge = downCfg.edge || 0;
            const bx = ox + edge, bz = oz + edge;
            let enter = 0, inside = true;
            for (const [p, u, b] of [[px, ux, bx], [pz, uz, bz]]) {
              if (Math.abs(p) <= b) continue;
              if (p * u >= 0) { inside = false; break; }        // outside this side and looking away from the table
              enter = Math.max(enter, (Math.abs(p) - b) / Math.abs(u));
            }
            if (!inside) most = 0;
            else if (enter > 0) most = Math.max(0, Math.min(most, Math.atan2(camera.position.y - hT, enter) - (p0 + half)));
          }
          // a falling limit is eased (view/glideHome.js), so a camera crossing the table's edge does not drop the tilt at once
          lookTilt = Math.max(0, Math.min(glide ? glide.limit(most, tiltBefore, f.dt, snap) : most, lookTilt));
          lastMost = most;
          if (lookTilt > 1e-6) {
            const p = p0 + lookTilt, L = Math.hypot(hl2, dy);
            lookAt.set(camera.position.x + dx / hl2 * Math.cos(p) * L, camera.position.y - Math.sin(p) * L, camera.position.z + dz / hl2 * Math.cos(p) * L);
          }
        }
        camera.lookAt(lookAt);
      }
      snap = false;

      // the peek eases toward held (1) or let go (0) like a critically damped spring: smooth both ways, no snap,
      // and letting go halfway turns it round without a jolt
      {
        const target = f.peek && mode === 'aim' && !debugCam && !f.watch ? 1 : 0;   // no peek from the standing view (item 91)
        if (mode !== 'aim') { peekX = 0; peekV = 0; }
        else {
          const w = 4.74 / Math.max(0.05, peekCfg.seconds || 0.3);   // about 95 % of the way after `seconds`
          const x0 = peekX - target, ex = Math.exp(-w * f.dt), b = peekV + w * x0;
          peekX = target + (x0 + b * f.dt) * ex;
          peekV = (peekV - w * b * f.dt) * ex;
          if (Math.abs(peekX - target) < 1e-4 && Math.abs(peekV) < 1e-3) { peekX = target; peekV = 0; }
        }
      }

      // the nudge's jolt: a quick damped shake, first toward the shove. The camera goes the other way, so the
      // table (and everything on it) seems to jump toward it; put back right after this picture.
      let jx = 0, jz = 0;
      joltNow = 0;
      if (jolt && !debugCam) {
        jolt.t += f.dt;
        if (jolt.t >= nudgeCfg.seconds) jolt = null;
        else {
          const s = nudgeCfg.shift * Math.sin(2 * Math.PI * nudgeCfg.hz * jolt.t) * Math.exp(-nudgeCfg.decay * jolt.t);
          jx = -jolt.dx * s; jz = -jolt.dz * s; joltNow = s;
          camera.position.x += jx; camera.position.z += jz;
          camera.updateMatrixWorld();
        }
      }

      updateCueCut(f.dt);
      renderer.render(scene, camera);
      if (pixelAsk) { const gl = renderer.getContext(), px = new Uint8Array(4); gl.readPixels(Math.round(pixelAsk.x * (gl.drawingBufferWidth - 1)), Math.round((1 - pixelAsk.y) * (gl.drawingBufferHeight - 1)), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); pixelAsk.done([px[0], px[1], px[2]]); pixelAsk = null; }
      if (jx || jz) { camera.position.x -= jx; camera.position.z -= jz; camera.updateMatrixWorld(); }
      // item 134: the rear-view mirror, behind the ball on this player's own turn with the game's own camera
      if (mirror) mirror.step({ dt: f.dt, state: st, balls, peek: peekX, behind: mode === 'aim' && !debugCam && !f.camera && !f.watch, title: !!f.camera });

      // the small view from above: only while the balls roll and the main view is behind the ball
      const wantMini = mode === 'aim' && !debugCam && !f.camera && !f.watch && st.phase === 'rolling' && mini.w > 0 && !miniBlocked && miniSize !== 'off';
      miniFade = wantMini ? Math.min(1, miniFade + f.dt / Math.max(0.01, mc.fadeIn)) : Math.max(0, miniFade - f.dt / Math.max(0.01, mc.fadeOut));
      if (!miniWarm && frames >= 2) { drawMiniPicture(); miniWarm = true; }   // build its shaders now, not on the first shot
      if (!rackWarm && frames >= 2) { rackAnim.warm(renderer, camera); rackWarm = true; }   // the rack's shader, before its first show
      if (miniFade > 0) {
        const a = miniFade * miniFade * (3 - 2 * miniFade);
        drawMiniPicture();
        drawMiniOverlay(a);
      }
      if (frameEl) {
        const shown = Math.round(miniFade * 100) / 100;
        if (shown !== miniShown) {
          miniShown = shown;
          frameEl.style.opacity = String(shown * shown * (3 - 2 * shown));
          frameEl.style.visibility = shown > 0 ? 'visible' : 'hidden';
        }
      }
      frames++;
    },

    /**
     * Item 32: where the camera is and which way it looks, for the sound (the off-table recordings are heard from here).
     * @returns {{pos:number[], fwd:number[], up:number[]}}
     */
    cameraPose() {
      const f = camera.getWorldDirection(new THREE.Vector3()), u = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
      return { pos: [camera.position.x, camera.position.y, camera.position.z], fwd: [f.x, f.y, f.z], up: [u.x, u.y, u.z] };
    },
    info() {
      return { quality: stage.quality, antialias: !!(renderer.getContext().getContextAttributes() || {}).antialias, pixelRatio: +renderer.getPixelRatio().toFixed(3), drawn: [renderer.getContext().drawingBufferWidth, renderer.getContext().drawingBufferHeight], felt: stage.felt, tableStyle: stage.tableStyle, ballLook: stage.look, ballWear: stage.wear, ballMaps: stage.balls.map(b => b.userData.mapKey), frames, mode, size: [canvas.clientWidth, canvas.clientHeight], pixelRatio: renderer.getPixelRatio(),
        calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, programs: renderer.info.programs ? renderer.info.programs.length : 0,
        textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, ballRadius: R,
        mini: { size: miniSize, fade: miniFade, rect: [mini.x, mini.y, mini.w, mini.h], wide: mini.wide, target: miniRT ? [miniRT.width, miniRT.height] : null },
        peek: peekX, lookDeg: lookYaw * 180 / Math.PI, lookDownDeg: lookTilt * 180 / Math.PI, tracks: tracks.count(), rack: rackAnim.info(), drops: [...drops.values()].filter(d => !d.placed).length, pile: [...drops].map(([i, d]) => ({ ball: i, pocket: d.pi, x: +d.x.toFixed(4), y: +d.y.toFixed(4), z: +d.z.toFixed(4), gone: d.gone, still: d.asleep })), nudges: joltCount, jolt: joltNow, watch: wasWatch, backedAway: backE, rollSeconds: rollT, chalk: stage.chalkInfo(), cueIn: { appear: +cueAppear.toFixed(3), alpha: +cueAlpha.value.toFixed(3), lift: +cueFade.value.toFixed(3), y: stage.cue ? +stage.cue.position.y.toFixed(4) : 0 }, cueLine: stage.cue && stage.cue.visible ? { tip: stage.cue.position.toArray().map(n => +n.toFixed(4)), toButt: stage.cue.getWorldDirection(new THREE.Vector3()).toArray().map(n => +n.toFixed(4)), liftSin: +lifted.sin.toFixed(4), rail: { hw, hl, ox, oz, hN, hT, depth } } : null,
        mirror: mirror ? mirror.info() : null, ...(autoPan ? autoPan.info() : {}), crane: crane ? crane.info() : null, glideHome: glide ? glide.info() : null, aim: { shown: aimShown, pieces: [cuePath, cueAfterPath, targetPath].map(m => (m.visible ? m.userData.pieces || 1 : 0)),lines: [cueLine, targetLine, glanceLine, ring].map(m => (m.visible ? [m.position.x, m.position.z, m.scale.x, m.rotation.z].map(n => Math.round(n * 1e6) / 1e6) : null)) },
        camera: [camera.position.x, camera.position.y, camera.position.z], cueCut: { on: +cueCutOn.toFixed(3), depth: +cueCutDepth.toFixed(3), liftFade: +cueFade.value.toFixed(3) }, camHeadingDeg: (() => { const d = camera.getWorldDirection(new THREE.Vector3()); return Math.atan2(d.x, d.z) * 180 / Math.PI; })() };
    },
    dispose() {
      window.removeEventListener('resize', resize);
      if (frameEl) { frameEl.style.opacity = '0'; frameEl.style.visibility = 'hidden'; }
      if (miniRT) miniRT.dispose();
      quad.geometry.dispose(); quad.material.dispose();
      for (const m of [cuePath, cueAfterPath, targetPath]) m.geometry.dispose();
      lineMat2.dispose(); hintMat2.dispose();
      tracks.dispose();
      rackAnim.dispose();
      if (mirror) mirror.dispose();
      stage.dispose(); renderer.dispose();
    },
  };
}
