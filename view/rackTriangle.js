// The wooden triangle rack and its little racking show (Jon, 2026-12-02: "when im in practice mode and i hit all the balls
// in it should auto re-rack the balls, we really need to have an animation for it use a triangle rack"; "yes try a wooden
// one, its gotta do a little shuffle back and forth then settle").
//
// Drawing only. The rules have already put the balls in their rack places; this comes down round them, shuffles them a
// little (the balls are DRAWN moved with it, ending at exactly no offset), settles, lifts away and fades. Nothing here
// reads or changes the rules' state: the caller hands in the rack's ball positions and gets drawn offsets back.
// Numbers: data/controls.json "rackAnim" (sizes as shares of the ball radius, so it fits every ball size; times in
// seconds, heights and moves in metres). Only the 15-ball triangle is a triangle: the 22 and 29-ball racks of the 3 and 4
// player table are other shapes, so play() refuses them (no show, the rack is simply there, as before).
//
// Reuse (e.g. the title screen):
//   const rack = createRackTriangle(stage.scene, { R, cfg: controls.rackAnim, quality: stage.quality, occ: stage.occ });
//   rack.play(ballsOfTheRack, () => { ... });     // [{id, x, z}], the rack's balls as the rules placed them
//   each frame, after the ball meshes are placed:  rack.update(dt); rack.applyTo(stage.balls);
import * as THREE from '../lib/three.module.min.js';
import { QUALITY, mergeGeometries } from './models.js';
import { woodTexture } from './textures.js';
import { loadedTableStyle, styleTextures } from './tableStyle.js';

const S3 = Math.sqrt(3);
const D2R = Math.PI / 180;
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = t => { const x = clamp01(t); return x * x * (3 - 2 * x); };
const toLin = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

/** Used only if data/controls.json has no rackAnim (the file always has one). */
const FALLBACK = {
  minBalls: 15, maxBalls: 15,
  thicknessR: 0.66, heightR: 1.15, innerCornerR: 0.5, edgeRoundR: 0.1, clearanceR: 0.05,
  tint: [255, 255, 255], roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.35,
  shadow: { opacity: 0.55, blur: 0.006, grow: 0.003, fadeHeight: 0.05 },
  drop: { sec: 0.42, height: 0.14, tiltDeg: 3, fadeInSec: 0.15 },
  shuffle: [{ dx: 0.012, dz: 0.004, yawDeg: 1.2, sec: 0.16 }, { dx: -0.01, dz: -0.003, yawDeg: -1, sec: 0.17 }, { dx: 0, dz: 0, yawDeg: 0, sec: 0.14 }],
  holdSec: 0.28,
  lift: { sec: 0.6, height: 0.24, tiltDeg: 5, back: 0.04, fadeOutSec: 0.3 },
};

/**
 * The smallest equilateral triangle, apex toward +Z (the break end), that holds these balls with `clearance` to spare.
 * @param {{x:number, z:number}[]} points  the balls' centres
 * @param {number} R  the ball radius
 * @param {number} clearance  metres between a ball and the wood
 * @returns {{x:number, z:number, inR:number}} the triangle's middle and its inner in-radius (centre to the inside of a side)
 */
export function fitRackTriangle(points, R, clearance) {
  // the sides' outward normals: the back side (-Z), the right side, the left side; they add up to nothing
  const N = [[0, -1], [S3 / 2, 0.5], [-S3 / 2, 0.5]];
  const h = N.map(([nx, nz]) => points.reduce((m, p) => Math.max(m, nx * p.x + nz * p.z), -Infinity) + R + clearance);
  const r = (h[0] + h[1] + h[2]) / 3;
  const z = r - h[0], x = (h[1] - r - z / 2) * 2 / S3;
  return { x, z, inR: r };
}

/**
 * The outline of a triangle with rounded corners, round its middle (x right, z toward the apex), as (x, z) points
 * going round. The core triangle has in-radius r0; the outline lies `rho` outside it (so its corners are round with
 * radius rho). Only the part from angle a0 to a1 (degrees) of corner k is given by `cornerArc`.
 */
function corner(k, r0) { const a = (-30 + 120 * k) * D2R; return [2 * r0 * Math.cos(a), 2 * r0 * Math.sin(a)]; }
function cornerArc(k, r0, rho, a0, a1, segs) {
  const [cx, cz] = corner(k, r0), out = [];
  for (let i = 0; i <= segs; i++) { const a = (a0 + (a1 - a0) * i / segs) * D2R; out.push([cx + rho * Math.cos(a), cz + rho * Math.sin(a)]); }
  return out;
}

/**
 * A wooden 15-ball triangle rack: three boards mitred at the corners, rounded inside and out, the top edges eased, the
 * grain running along each board. Its own function, no game state (build rule 11). The rack's middle is at the origin,
 * its bottom on y 0, the apex toward +Z.
 * @param {number} inR  the inside's in-radius (metres from the middle to the inside of a side)
 * @param {{thick:number, height:number, innerCorner:number, edgeRound:number}} dims  metres
 * @param {THREE.Material} material
 * @returns {THREE.Mesh}
 */
export function buildRackTriangleModel(inR, dims, material) {
  const rc = Math.min(dims.innerCorner, inR * 0.5), t = dims.thick, H = dims.height, b = Math.min(dims.edgeRound, t * 0.3, H * 0.3);
  const r0 = inR - rc, ri = rc, ro = rc + t, segs = 8;
  const boards = [];
  const uLen = 2.4, vLen = 0.3;   // the same grain scale as the rails (view/tableStyled.js)
  const offs = [[0.137, 0.21], [0.583, 0.47], [0.311, 0.73]];
  for (let k = 0; k < 3; k++) {
    // the board along the side from corner k to corner k + 1, cut on each corner's middle line (a mitre)
    const a = -30 + 120 * k, b2 = a + 120;
    const pts = [...cornerArc(k, r0, ro, a, a + 60, segs), ...cornerArc((k + 1) % 3, r0, ro, b2 - 60, b2, segs),
      ...cornerArc((k + 1) % 3, r0, ri, b2, b2 - 60, segs), ...cornerArc(k, r0, ri, a + 60, a, segs)];
    const clean = pts.filter((p, i) => { const q = pts[(i + 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
    const shape = new THREE.Shape(clean.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.0005, H - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 3, curveSegments: 1 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, b, 0);
    // the grain along the board: u along the side, v across it (and up its faces)
    const [ax, az] = corner(k, r0), [bx, bz] = corner((k + 1) % 3, r0);
    const L = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / L, dz = (bz - az) / L, nx = dz, nz = -dx;   // outward normal of this side
    const P = g.attributes.position, Nn = g.attributes.normal, U = g.attributes.uv;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      const along = x * dx + z * dz, out = x * nx + z * nz;
      const v = Math.abs(Nn.getY(i)) > 0.6 ? out : out + (out > inR + t * 0.5 ? y : -y);
      U.setXY(i, along / uLen + offs[k][0], v / vLen + offs[k][1]);
    }
    boards.push(g);
  }
  const geo = mergeGeometries(boards);
  for (const g of boards) g.dispose();
  const m = new THREE.Mesh(geo, material);
  m.name = 'rackTriangle';
  return m;
}

/**
 * The soft dark patch the rack leaves on the cloth where it stands (the shadows of the balls and cue are worked out in
 * the shaders; this frame is not one of them). Its own function, no game state.
 * @param {number} inR @param {{thick:number, innerCorner:number}} dims  @param {{blur:number, grow:number}} sh  metres
 * @returns {THREE.Mesh}
 */
export function buildRackShadowModel(inR, dims, sh) {
  const rc = Math.min(dims.innerCorner, inR * 0.5), r0 = inR - rc;
  const ri = Math.max(0.001, rc - sh.grow), ro = rc + dims.thick + sh.grow;
  const half = 2 * r0 + ro + sh.blur * 3 + 0.01, PX = 256, k = PX / (2 * half);
  const c = document.createElement('canvas'); c.width = c.height = PX;
  const g = c.getContext('2d');
  const ring = (rho, dir) => { const out = []; for (let j = 0; j < 3; j++) { const a = -30 + 120 * j; out.push(...cornerArc(j, r0, rho, a - 60, a + 60, 10)); } return dir < 0 ? out.reverse() : out; };
  // drawn off the canvas with its blurred shadow cast onto it (a blur every browser can do)
  g.save();
  g.shadowColor = '#000'; g.shadowBlur = Math.max(1, sh.blur * k * 2); g.shadowOffsetX = PX * 2;
  g.beginPath();
  for (const [list, i0] of [[ring(ro, 1), 0], [ring(ri, -1), 0]]) {
    // the canvas's top row lies toward -Z once the plane is laid flat
    list.forEach(([x, z], i) => { const px = (x + half) * k - PX * 2, py = (half + z) * k; if (i === i0) g.moveTo(px, py); else g.lineTo(px, py); });
    g.closePath();
  }
  g.fillStyle = '#000';
  g.fill('nonzero');
  g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ color: 0x000000, map: tex, transparent: true, depthWrite: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const geo = new THREE.PlaneGeometry(2 * half, 2 * half);
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.name = 'rackShadow';
  m.renderOrder = 1;
  m.userData.dispose = () => { geo.dispose(); mat.dispose(); tex.dispose(); };
  return m;
}

/**
 * The rack and its show on any scene: the game's practice table, or the title screen behind the menu.
 * @param {THREE.Scene} scene
 * @param {{R:number, cfg?:Object, quality?:string, occ?:{patch:Function}}} opts
 *        R: the ball radius in use; cfg: data/controls.json rackAnim; quality: 'low'|'medium'|'high' (the stage's);
 *        occ: the stage's shadows (stage.occ), so the balls shade the wood
 */
export function createRackTriangle(scene, opts) {
  const cfg = Object.assign({}, FALLBACK, opts.cfg || {});
  const drop = Object.assign({}, FALLBACK.drop, cfg.drop || {}), lift = Object.assign({}, FALLBACK.lift, cfg.lift || {});
  const sh = Object.assign({}, FALLBACK.shadow, cfg.shadow || {});
  const keys = Array.isArray(cfg.shuffle) && cfg.shuffle.length ? cfg.shuffle : FALLBACK.shuffle;
  const R = opts.R;
  const dims = { thick: cfg.thicknessR * R, height: cfg.heightR * R, innerCorner: cfg.innerCornerR * R, edgeRound: cfg.edgeRoundR * R };
  const group = new THREE.Group();
  group.name = 'rackAnim';
  group.visible = false;
  scene.add(group);

  // ---- the wood: the table style's own wood picture and finish when one is loaded (the same as the rails), else the
  // procedural rail wood of today's table
  let material = null, ownMap = null, qName = opts.quality || 'high';
  function makeMaterial() {
    if (material) material.dispose();
    if (ownMap) { ownMap.dispose(); ownMap = null; }
    const q = QUALITY[qName] || QUALITY.high;
    const style = loadedTableStyle();
    let map, rough = null;
    if (style && style.images && style.images.wood) { const tx = styleTextures(style, q.name); map = tx.wood; rough = tx.woodFinish || null; }
    else { ownMap = woodTexture(1024, 128, 17, [[52, 22, 9], [104, 50, 22], [150, 82, 40]]); map = ownMap; }
    const Wood = q.physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const tint = cfg.tint || [255, 255, 255];
    material = new Wood({ map, color: new THREE.Color(toLin(tint[0] / 255), toLin(tint[1] / 255), toLin(tint[2] / 255)),
      roughness: rough ? cfg.roughness / 0.3 : cfg.roughness, roughnessMap: rough, metalness: 0, envMapIntensity: cfg.envMapIntensity,
      // see-through from the start (at full strength): the fade at the end then needs no new shader in the middle of the show
      transparent: true, opacity: 1, depthWrite: true,
      ...(q.physical ? { clearcoat: cfg.clearcoat, clearcoatRoughness: cfg.clearcoatRoughness } : {}) });
    if (opts.occ) opts.occ.patch(material, { balls: true, cue: true, ambient: true });
    if (frame) frame.material = material;
  }
  /** @type {THREE.Mesh|null} */ let frame = null;
  /** @type {THREE.Mesh|null} */ let shadow = null;
  let builtFor = -1;
  makeMaterial();
  /** The rack's wood and its patch on the cloth, for this inside size (built again only when the size changes). */
  function build(inR) {
    if (frame && Math.abs(inR - builtFor) < 0.0003) return;
    if (frame) { group.remove(frame); frame.geometry.dispose(); }
    if (shadow) { group.remove(shadow); shadow.userData.dispose(); }
    frame = buildRackTriangleModel(inR, dims, material);
    shadow = buildRackShadowModel(inR, dims, sh);
    group.add(frame, shadow);
    builtFor = inR;
  }
  build(fitRackTriangle(fifteen(R, cfg.gapR || 0.007), R, cfg.clearanceR * R).inR);

  // ---- the show
  const tDrop = drop.sec, tShuffle = keys.reduce((s, k) => s + k.sec, 0), tHold = cfg.holdSec, tLift = lift.sec;
  const total = tDrop + tShuffle + tHold + tLift;
  let active = false, t = 0, onDone = null, plays = 0;
  const centre = { x: 0, z: 0 };
  /** @type {Set<number>} */ let ids = new Set();
  // the pose now: the frame's offset from its place (metres), its height, turn and tilt (radians), how strongly it shows
  const pose = { dx: 0, dz: 0, yaw: 0, y: 0, tilt: 0, back: 0, alpha: 0, phase: 'idle' };

  /** Where the shuffle is at `s` seconds into it: from key to key, easing in and out of each push like a hand. */
  function shuffleAt(s) {
    let px = 0, pz = 0, pyaw = 0;
    for (const k of keys) {
      if (s <= k.sec) { const e = smooth(s / Math.max(1e-6, k.sec)); return [px + (k.dx - px) * e, pz + (k.dz - pz) * e, (pyaw + (k.yawDeg - pyaw) * e) * D2R]; }
      s -= k.sec; px = k.dx; pz = k.dz; pyaw = k.yawDeg;
    }
    return [px, pz, pyaw * D2R];
  }
  function setPose() {
    pose.dx = pose.dz = pose.yaw = pose.y = pose.tilt = pose.back = 0; pose.alpha = 1;
    if (t < tDrop) {
      pose.phase = 'drop';
      // lowered like a hand does it: away smoothly, down, and slowing into a soft landing (1 high up, 0 on the cloth)
      const u = t / Math.max(1e-6, tDrop), s = 1 - u * u * u * (10 - 15 * u + 6 * u * u);
      pose.y = drop.height * s;
      pose.tilt = drop.tiltDeg * D2R * s;
      pose.alpha = smooth(t / Math.max(1e-6, drop.fadeInSec));
    } else if (t < tDrop + tShuffle) {
      pose.phase = 'shuffle';
      [pose.dx, pose.dz, pose.yaw] = shuffleAt(t - tDrop);
    } else if (t < tDrop + tShuffle + tHold) {
      pose.phase = 'settled';
    } else {
      pose.phase = 'lift';
      const s = t - tDrop - tShuffle - tHold, u = clamp01(s / Math.max(1e-6, tLift));
      pose.y = lift.height * u * u * (1.6 - 0.6 * u);   // a careful start, then away
      // only once the wood is clear of the balls' tops does it tip (the back first) and drift off toward the foot
      const clear = smooth((pose.y - 2 * R - 0.004) / Math.max(0.01, lift.height - 2 * R));
      pose.tilt = lift.tiltDeg * D2R * clear;
      pose.back = lift.back * clear;
      pose.alpha = 1 - smooth((s - (tLift - lift.fadeOutSec)) / Math.max(1e-6, lift.fadeOutSec));
    }
  }
  function place() {
    if (!frame) return;
    group.visible = active && pose.alpha > 0.001;
    frame.position.set(centre.x + pose.dx, pose.y, centre.z + pose.dz - pose.back);
    frame.rotation.set(pose.tilt, pose.yaw, 0, 'YXZ');
    material.opacity = pose.alpha;
    // the patch on the cloth stays on the cloth, fading as the wood rises
    shadow.position.set(centre.x + pose.dx, 0.0004, centre.z + pose.dz - pose.back);
    shadow.rotation.set(0, pose.yaw, 0);
    shadow.material.opacity = sh.opacity * pose.alpha * (1 - smooth(pose.y / Math.max(0.005, sh.fadeHeight)));
    shadow.visible = shadow.material.opacity > 0.002;
  }

  return {
    /**
     * Starts the show round these balls (the rack the rules just made; only a 15-ball rack is a triangle). A show already
     * playing starts again from the top, round the new balls (its onDone is dropped).
     * @param {{id:number, x:number, z:number}[]} balls  the rack's balls (the cue ball left out)
     * @param {() => void} [done]  called once when the rack has lifted away
     * @returns {boolean} false (no show) for a rack of another size
     */
    play(balls, done) {
      if (!balls || balls.length < cfg.minBalls || balls.length > cfg.maxBalls) return false;
      const fit = fitRackTriangle(balls, R, cfg.clearanceR * R);
      build(fit.inR);
      centre.x = fit.x; centre.z = fit.z;
      ids = new Set(balls.map(b => b.id));
      active = true; t = 0; onDone = done || null; plays++;
      setPose(); place();
      return true;
    },
    /** Moves the show on by dt seconds (call once a picture). */
    update(dt) {
      if (!active) return;
      t += Math.max(0, dt || 0);
      if (t >= total) {
        active = false; t = total; pose.phase = 'idle'; pose.alpha = 0; group.visible = false;
        const cb = onDone; onDone = null;
        if (cb) cb();
        return;
      }
      setPose(); place();
    },
    /** Stops the show at once (nothing drawn, no onDone). */
    stop() { active = false; onDone = null; group.visible = false; pose.phase = 'idle'; },
    get active() { return active; },
    /** The balls the rack carries (by id). */
    get ids() { return ids; },
    /**
     * The drawn offset of a ball at (x, z) now: it moves with the rack while it shuffles (turned with it round the rack's
     * middle), nothing otherwise. Writes into `out` and returns it.
     * @param {number} x @param {number} z @param {{x:number, y:number, z:number}} [out]
     */
    offsetOf(x, z, out = { x: 0, y: 0, z: 0 }) {
      out.x = 0; out.y = 0; out.z = 0;
      if (!active || pose.phase !== 'shuffle') return out;
      const rx = x - centre.x, rz = z - centre.z, c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
      // a turn of the frame about Y by `yaw` (three.js: x' = x cos + z sin, z' = -x sin + z cos)
      out.x = rx * c + rz * s - rx + pose.dx;
      out.z = -rx * s + rz * c - rz + pose.dz;
      return out;
    },
    /**
     * Adds the offset to the meshes of the carried balls (meshes[id] is ball id, as stage.balls). Call after the meshes
     * are placed for this picture and before anything reads their positions (the shadows).
     * @param {THREE.Object3D[]} meshes
     */
    applyTo(meshes) {
      if (!active || pose.phase !== 'shuffle') return;
      const o = { x: 0, y: 0, z: 0 };
      for (const id of ids) {
        const m = meshes[id];
        if (!m || !m.visible) continue;
        this.offsetOf(m.position.x, m.position.z, o);
        m.position.x += o.x; m.position.z += o.z;
      }
    },
    /** A new picture quality (after the stage has switched to it): the wood is made again for it. */
    setQuality(name) { if (name === qName) return; qName = name; makeMaterial(); },
    /** Builds the wood's shader now, so the first show does not stutter. @param {THREE.WebGLRenderer} renderer @param {THREE.Camera} camera */
    warm(renderer, camera) {
      const was = group.visible;
      group.visible = true;
      try { renderer.compile(group, camera, scene); } catch (e) { /* drawn the first time it is needed instead */ }
      group.visible = was;
    },
    /** Test only. */
    info() {
      return { active, t: Math.round(t * 1000) / 1000, total, phase: pose.phase, plays, centre: { ...centre }, inR: builtFor, ids: [...ids],
        pose: { dx: pose.dx, dz: pose.dz, yawDeg: pose.yaw / D2R, y: pose.y, tiltDeg: pose.tilt / D2R, alpha: pose.alpha } };
    },
    dispose() {
      scene.remove(group);
      if (frame) frame.geometry.dispose();
      if (shadow) shadow.userData.dispose();
      if (material) material.dispose();
      if (ownMap) ownMap.dispose();
    },
  };
}

/** A plain 15-ball triangle at the origin (only to build the rack ahead of its first show at the usual size). */
function fifteen(R, gapR) {
  const step = 2 * R * (1 + gapR / 2), row = step * S3 / 2, out = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j <= i; j++) out.push({ x: (j - i / 2) * step, z: -i * row });
  return out;
}
