// Item 134 (Jon, 2026-12-03): the rear-view mirror. "make the rearview mirror a shiny/foil like our gold confetti kinda
// and the mirror itself look legit like an actual mirror"; size and place from his mock-up (review/camera-talk/
// mirror-mockup-420.png): 420 x 95 at a 1920 wide window, top centre, hanging under the gap between the two groups of
// buttons. Drawing only: it reads the game and the main camera and never changes either.
//
// - Folded up out of sight until wanted. Q or the small mirror button (both the 'mirror' action, input/input.js) swing
//   it down and up; the table passes that on (toggle). While your own balls roll in the view behind the ball it swings
//   down by itself when a moving ball comes (or is about to come) into what it shows behind you, and folds back up a
//   moment after the balls stop. Put down by the player it stays down until the player folds it; folded by the player
//   during a roll, it stays folded for the rest of that roll.
// - Only in the view behind the ball on your own turn (aiming or your roll): never from above, never in the side view
//   while others play, never on the title's game, never with the test camera. When the view changes away it folds.
// - The picture: a camera of its own at the main camera's place looking straight back, tilted down toward the table,
//   drawn into a small picture (a render target) like the small view from above. The main camera is never moved for
//   it (it also serves the mouse, the nudge, the sound and pick).
// - The look: a real 3D gold-foil frame (view/foil.js, the win confetti's gold, on the frame only: the table's own
//   lighting is untouched) with a rounded moulding the light rolls over, a short stalk to a hinge, a soft shadow
//   under it; the glass a faint cool silver with a little less contrast than the room, darker toward its edges, a thin
//   bright bevel just inside the frame and one soft glare streak; the reflections and the glare drift as you turn.
//   It swings on the hinge in 3D (a damped spring: smooth start, a tiny settle). Everything is drawn in a small scene
//   of its own over the picture, in CSS pixels, with its own camera.
// Numbers: data/controls.json camera.mirror. enabled false: none of this is made (no button, no Q, no cost).
import * as THREE from '../lib/three.module.min.js';
import { foilMaterial, foilEnvironment } from './foil.js';
import { warmShaders } from './warmShaders.js';

// the player's own choice (down with Q or the button) outlives a view built again for another table or ball size
let keptDown = false;

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * A closed rounded rectangle round the middle: points with their outward normals, counter-clockwise from the top right.
 * @param {number} hw half width  @param {number} hh half height  @param {number} r corner radius  @param {number} seg pieces a corner
 * @returns {{x:number, y:number, nx:number, ny:number}[]}
 */
function roundedLoop(hw, hh, r, seg) {
  const out = [], C = [[hw - r, hh - r], [-hw + r, hh - r], [-hw + r, -hh + r], [hw - r, -hh + r]];
  for (let c = 0; c < 4; c++) for (let k = 0; k <= seg; k++) {
    const a = (c + k / seg) * Math.PI / 2, nx = Math.cos(a), ny = Math.sin(a);
    out.push({ x: C[c][0] + nx * r, y: C[c][1] + ny * r, nx, ny });
  }
  return out;
}

/**
 * The frame: a moulding swept round the glass. The profile (r out from the glass's edge, z toward the viewer) is a
 * small lip over the glass, a fine inner bead, a groove and a full rounded outer bead rolling down into the side, so
 * the light runs along it in bright and dark lines. Smooth normals from the profile itself.
 * @param {number} hw @param {number} hh @param {number} r  the glass opening  @param {number} F the frame's width
 */
function frameGeometry(hw, hh, r, F) {
  /** @type {number[][]} */
  const prof = [[-1.1, -0.2], [-0.9, 0.55], [-0.45, 1.05], [0.15, 1.3], [0.7, 1.15], [1.05, 0.95]];
  const b0 = 1.25, b1 = F, bh = 0.42 * F;   // the outer bead: from b0 to b1, bh high above the groove
  for (let k = 0; k <= 14; k++) {
    const ph = k / 14 * Math.PI;
    prof.push([b0 + (b1 - b0) * (1 - Math.cos(ph)) / 2, 0.95 + bh * Math.pow(Math.sin(ph), 0.85) - (k === 14 ? 0.6 : 0)]);
  }
  prof.push([F + 0.25, -0.6], [F + 0.3, -2.6]);
  const M = prof.length, pn = [];
  for (let j = 0; j < M; j++) {
    const a = prof[Math.max(0, j - 1)], b = prof[Math.min(M - 1, j + 1)];
    const tr = b[0] - a[0], tz = b[1] - a[1], l = Math.hypot(tr, tz) || 1;
    pn.push([-tz / l, tr / l]);
  }
  const loop = roundedLoop(hw, hh, r, 14), N = loop.length;
  const pos = [], nor = [], idx = [];
  for (const p of loop) for (let j = 0; j < M; j++) {
    pos.push(p.x + p.nx * prof[j][0], p.y + p.ny * prof[j][0], prof[j][1]);
    nor.push(p.nx * pn[j][0], p.ny * pn[j][0], pn[j][1]);
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M - 1; j++) {
    const a = i * M + j, b = ((i + 1) % N) * M + j, c = a + 1, d = b + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** A rounded rectangle as a flat shape (the glass, the shadow's card). */
function roundedShape(hw, hh, r) {
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hh); s.lineTo(hw - r, -hh); s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r); s.quadraticCurveTo(hw, hh, hw - r, hh); s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r); s.lineTo(-hw, -hh + r); s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

// the rounded-rectangle distance both shaders use (negative inside)
const SDF = 'float rr(vec2 p, vec2 h, float r) { vec2 q = abs(p) - h + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }';

/**
 * @param {{renderer:THREE.WebGLRenderer, scene:THREE.Scene, camera:THREE.PerspectiveCamera, occ:any, cfg:Object, quality:string,
 *   table?:{ox:number, oz:number, hw:number, hl:number}, button?:HTMLElement|null, glass?:HTMLElement|null}} o
 *   cfg: data/controls.json camera.mirror. table: half the table's outside (ox, oz) and half its felt (hw, hl), metres. camera: the main camera (read only). button: the mirror button (lit while the
 *   mirror is wanted down, dimmed while it cannot show). glass: a see-through element laid over the mirror while it is
 *   down, so a click on it never reaches the table (input/input.js bindCatcher).
 */
export function createMirror(o) {
  const { renderer, scene, camera, occ, cfg } = o;
  const els = { button: o.button || null, glass: o.glass || null };
  let quality = o.quality || 'high';
  const REF_W = cfg.width, REF_H = cfg.height;              // the glass at the reference size (CSS px at a 1920 window)
  const F = cfg.frame, STALK = cfg.stalk;
  const ghw = REF_W / 2, ghh = REF_H / 2, gr = Math.min(ghh, cfg.cornerShare * REF_H);
  const frameCy = -(STALK + F + ghh);                        // the middle of the glass below the hinge (units: reference px)
  const ey = cfg.eye, au = cfg.auto, sw = cfg.swing, gl = cfg.glass, fo = cfg.foil, sh = cfg.shadow;

  // ---------------------------------------------------------------- the picture behind you
  const eye = new THREE.PerspectiveCamera(40, REF_W / REF_H, ey.near, ey.far);
  /** @type {THREE.WebGLRenderTarget|null} */
  let rt = null;
  const fwd = new THREE.Vector3();
  let yaw = 0;                                               // the main camera's heading (for the drift of the glints)
  let pitch = -1;                                            // how far it looks down now (radians), glided to
  const tbl = o.table || { ox: 1, oz: 1.5, hw: 0.6, hl: 1.2 };
  const probe = new THREE.PerspectiveCamera(40, REF_W / REF_H, ey.near, ey.far), seen = new THREE.Vector3();

  /**
   * How far the mirror's camera looks down (radians) from where the main camera stands: at the middle of the table
   * behind you; the less table there is behind (near a rail), the further down (eye.pitchDeg to eye.maxPitchDeg).
   */
  function pitchWanted() {
    const cp = camera.position, bx = -Math.sin(yaw), bz = -Math.cos(yaw);
    let t0 = 0, t1 = Infinity;
    for (const [c, d, e] of [[cp.x, bx, tbl.ox], [cp.z, bz, tbl.oz]]) {
      if (Math.abs(d) < 1e-6) { if (Math.abs(c) > e) t1 = -1; continue; }
      const a = (-e - c) / d, b = (e - c) / d;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    }
    const h = camera.position.y + ey.up, lo = ey.pitchDeg * Math.PI / 180, hi = ey.maxPitchDeg * Math.PI / 180;
    return t1 > t0 ? Math.max(lo, Math.min(hi, Math.atan2(h, t0 + ey.aimShare * (t1 - t0)))) : lo;
  }
  /** Puts a camera where the mirror's looks from: the main camera's place (a touch higher), straight back, pitch down. */
  function poseEye(c, pt) {
    if (testEye && cueAt) { poseTestEye(c); return; }
    if (fr && fr.enabled && cueAt) { poseFront(c); return; }
    const cp = camera.position, bx = -Math.sin(yaw), bz = -Math.cos(yaw);
    c.position.set(cp.x, cp.y + ey.up, cp.z);
    c.lookAt(cp.x + bx * Math.cos(pt), cp.y + ey.up - Math.sin(pt), cp.z + bz * Math.cos(pt));
    c.aspect = REF_W / REF_H;
    c.fov = 2 * Math.atan(Math.tan(ey.fovDeg * Math.PI / 360) / c.aspect) * 180 / Math.PI;
    c.updateProjectionMatrix(); c.updateMatrixWorld();
  }

  /** Item 138 mock-ups, test only: null, or {ahead, up, fovDeg, low} (metres in front of the cue ball toward the aim,
   * the eye's height above the felt, the mirror's width as an angle, how low in the picture the cue ball sits 0..1). */
  let testEye = null;
  /** @type {THREE.Vector3|null} the cue ball as drawn (for the test eye) */
  let cueAt = null;
  /** @type {THREE.Vector3|null} item 149: where the front eye is measured from (the cue ball while aiming; after the shot
   * the same spot carried with the main camera) */
  let eyeAt = null;
  /** Item 149: the cue ball from the main camera while aiming, in the camera's own heading (along, across, up), metres */
  let held = null;
  let rejoin = 1;             // item 149: 0 at the end of a roll, 1 once the eye is back on the cue ball
  /** The test eye: in front of the cue ball, looking back at it and the player, tilted so the ball sits near the bottom. */
  function poseTestEye(c) { poseFrom(c, testEye); }
  /** @param {THREE.PerspectiveCamera} c @param {{ahead:number, up:number, fovDeg:number, low:number}} t */
  function poseFrom(c, t) {
    const fx = Math.sin(yaw), fz = Math.cos(yaw);     // the way the main camera looks (toward the aim)
    c.aspect = REF_W / REF_H;
    const hf = t.fovDeg * Math.PI / 360, vf = Math.atan(Math.tan(hf) / c.aspect);
    c.fov = 2 * vf * 180 / Math.PI;
    const at = eyeAt || cueAt;
    const ex = at.x + fx * t.ahead, ez = at.z + fz * t.ahead, ey2 = t.up;
    const down = Math.atan2(ey2 - at.y, t.ahead);                // straight at the ball's centre
    const pitch = down - vf * t.low;                                 // then up, so the ball sits low in the picture
    c.position.set(ex, ey2, ez);
    c.lookAt(ex - fx * Math.cos(pitch), ey2 - Math.sin(pitch), ez - fz * Math.cos(pitch));
    c.updateProjectionMatrix(); c.updateMatrixWorld();
  }

  /**
   * Item 138 (Jon, 2026-12-03: "have the view be from infront of the ball looking back at it you and it should be angled
   * down to be able to see the entire cue ball on the bottom of the mirror and everything behind it"; he picked mock-up 2,
   * and 4 while the Space peek is on): the eye stands front.ahead metres in front of the cue ball (toward the way the main
   * camera looks) and front.up metres above the felt, looks back at the ball, tilted so the ball sits front.low of the way
   * down the picture; front.fovDeg across. With the peek it glides (the peek's own spring) to front.peek's ahead and up.
   */
  const fr = cfg.front || null;
  let peekAt = 0;
  function poseFront(c) {
    const e = Math.max(0, Math.min(1, peekAt)), pk = fr.peek || {};
    const mix = (a, b) => a + ((b != null ? b : a) - a) * e;
    poseFrom(c, { ahead: mix(fr.ahead, pk.ahead), up: mix(fr.up, pk.up), fovDeg: mix(fr.fovDeg, pk.fovDeg), low: mix(fr.low, pk.low) });
  }

  // ---------------------------------------------------------------- the mirror itself, in its own small scene
  const ov = new THREE.Scene();
  const ovCam = new THREE.PerspectiveCamera(30, 1, 1, 10000);
  const root = new THREE.Group(), swing = new THREE.Group(), mount = new THREE.Group();
  root.add(mount, swing); ov.add(root);
  const hingeCut = new THREE.Plane();                        // the swinging parts are cut at the hinge's line on the screen
  /** @type {THREE.WebGLRenderTarget|null} */
  let envRT = null;
  const foil = foilMaterial(), gold = foil.color.clone();
  foil.side = THREE.FrontSide;
  foil.toneMapped = false;                                   // no film curve: it greys gold (view/foil.js)
  foil.clippingPlanes = [hingeCut];
  const foilFixed = foil.clone();                            // the hinge's mount: never cut
  foilFixed.clippingPlanes = [];
  /** The gold's numbers from the data (again after a test changes them). */
  function setFoil() {
    for (const m of [foil, foilFixed]) { m.roughness = fo.roughness; m.envMapIntensity = fo.intensity; m.color.copy(gold).multiplyScalar(fo.colour); }
  }
  setFoil();
  const parts = [];                                          // geometries and materials to dispose

  const frameGeo = frameGeometry(ghw, ghh, gr, F);
  const frameMesh = new THREE.Mesh(frameGeo, foil);
  frameMesh.position.y = frameCy;
  // the glass: the picture with a faint cool silver, a little less contrast, darker at its edges, a thin bright bevel
  // just inside the frame and one soft glare streak (tone mapping and colour space done here: three does not tone-map
  // into a render target)
  const glassMat = new THREE.ShaderMaterial({
    clipping: true, clippingPlanes: [hingeCut],
    uniforms: { map: { value: null }, flip: { value: cfg.flip ? 1 : 0 }, size: { value: new THREE.Vector2(REF_W, REF_H) },
      halfS: { value: new THREE.Vector2(ghw - 1.1, ghh - 1.1) }, rad: { value: Math.max(1, gr - 1.1) }, bright: { value: 0 },
      tint: { value: new THREE.Vector3(...gl.tint) }, contrast: { value: gl.contrast }, lift: { value: gl.lift },
      vignette: { value: gl.vignette }, vigWidth: { value: gl.vignetteWidth }, bevel: { value: gl.bevel },
      glare: { value: gl.glare }, glareAt: { value: 0 }, sheen: { value: gl.sheen } },
    vertexShader: `
      #include <clipping_planes_pars_vertex>
      varying vec2 vP;
      void main() {
        vP = position.xy;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
      }`,
    fragmentShader: `
      #include <clipping_planes_pars_fragment>
      uniform sampler2D map; uniform float flip, rad, bright, contrast, lift, vignette, vigWidth, bevel, glare, glareAt, sheen;
      uniform vec2 size, halfS; uniform vec3 tint; varying vec2 vP;
      ${SDF}
      void main() {
        #include <clipping_planes_fragment>
        vec2 uv = clamp(vP / size + 0.5, 0.0, 1.0);
        if (flip > 0.5) uv.x = 1.0 - uv.x;                    // a real mirror: left and right swapped
        gl_FragColor = vec4(texture2D(map, uv).rgb, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        vec3 c = gl_FragColor.rgb;
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(l), c, 0.9) * tint;                      // a touch less colour, a faint cool silver
        c = c * contrast + lift;                              // a mirror loses a little: softer darks, softer lights
        c += sheen * vec3(0.85, 0.9, 1.0) * smoothstep(-0.2, 0.5, vP.y / size.y);   // the glass itself: faintly lighter toward its top
        float d = -rr(vP, halfS, rad);                         // reference px inside the glass's edge
        c *= mix(1.0 - vignette, 1.0, smoothstep(0.0, vigWidth, d)) * mix(0.9, 1.0, smoothstep(0.0, size.y * 0.5, d));
        c += bevel * vec3(0.92, 0.95, 1.0) * (smoothstep(0.4, 1.2, d) - smoothstep(1.4, 2.6, d));   // the bright bevel line
        float q = (vP.x + vP.y * 1.9) / size.x - glareAt;     // one soft diagonal glare streak, and a faint wide sheen
        c += glare * (exp(-q * q / 0.0035) + 0.35 * exp(-q * q / 0.05)) * vec3(0.95, 0.97, 1.0);
        gl_FragColor = vec4(c * bright, 1.0);
      }`,
  });
  const glassGeo = new THREE.ShapeGeometry(roundedShape(ghw + 0.4, ghh + 0.4, gr + 0.4), 12);
  const glass = new THREE.Mesh(glassGeo, glassMat);
  glass.position.set(0, frameCy, -0.25);
  // a soft dark shadow under the frame, so it reads against the dark space
  const shadowMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, clipping: true, clippingPlanes: [hingeCut],
    uniforms: { halfS: { value: new THREE.Vector2(ghw + F, ghh + F) }, rad: { value: gr + F }, blur: { value: sh.blur }, opacity: { value: 0 } },
    vertexShader: `
      #include <clipping_planes_pars_vertex>
      varying vec2 vP;
      void main() { vP = position.xy; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
      }`,
    fragmentShader: `
      #include <clipping_planes_pars_fragment>
      uniform vec2 halfS; uniform float rad, blur, opacity; varying vec2 vP;
      ${SDF}
      void main() {
        #include <clipping_planes_fragment>
        float d = rr(vP, halfS, rad);
        float a = 1.0 - smoothstep(-blur * 0.6, blur, d);
        gl_FragColor = vec4(0.0, 0.0, 0.0, a * a * opacity);
      }`,
  });
  const shadowGeo = new THREE.PlaneGeometry(REF_W + 2 * F + 4 * sh.blur, REF_H + 2 * F + 4 * sh.blur);
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.position.set(0, frameCy - sh.drop, -5);
  shadow.renderOrder = -1;
  // the stalk from the hinge down to a ball joint on the frame's top, and the hinge's mount (a barrel and a short neck up)
  const stalkGeo = new THREE.CylinderGeometry(cfg.stalkRadius, cfg.stalkRadius * 1.15, STALK + F, 20);
  const stalk = new THREE.Mesh(stalkGeo, foil);
  stalk.position.set(0, -(STALK + F) / 2, -2.2);
  const jointGeo = new THREE.SphereGeometry(cfg.stalkRadius * 1.7, 24, 16);
  const joint = new THREE.Mesh(jointGeo, foil);
  joint.position.set(0, -STALK + 0.5, -1.8);
  const barrelGeo = new THREE.CapsuleGeometry(cfg.stalkRadius * 1.35, cfg.mountWidth, 6, 16);
  barrelGeo.rotateZ(Math.PI / 2);
  const barrel = new THREE.Mesh(barrelGeo, foilFixed);
  barrel.position.set(0, 0, -2.2);
  const neckGeo = new THREE.CylinderGeometry(cfg.stalkRadius * 0.9, cfg.stalkRadius * 1.2, 7, 16);
  const neck = new THREE.Mesh(neckGeo, foilFixed);
  neck.position.set(0, 3.5, -2.6);
  swing.add(shadow, stalk, joint, frameMesh, glass);
  mount.add(barrel, neck);
  parts.push(frameGeo, glassGeo, shadowGeo, stalkGeo, jointGeo, barrelGeo, neckGeo, foil, foilFixed, glassMat, shadowMat);

  // ---------------------------------------------------------------- where it sits
  let W = 1, H = 1, s = 1, gw = REF_W, gh = REF_H;
  let topWant = cfg.defaultTop, hinge = -1;                 // the lowest top HUD part's bottom (from the table's layout); the hinge's y now
  /** @param {number} w @param {number} h  the canvas in CSS px */
  function layout(w, h) {
    W = w; H = h;
    gw = Math.round(Math.max(cfg.minWidth, Math.min(cfg.maxWidth, W * cfg.widthShare)));
    gh = Math.round(gw * REF_H / REF_W);
    s = gw / REF_W;
    if (rt) sizeTarget();
  }
  function sizeTarget() {
    const pr = renderer.getPixelRatio(), rw = Math.max(1, Math.round(gw * pr)), rh = Math.max(1, Math.round(gh * pr));
    const samples = (cfg.samples && cfg.samples[quality]) || 0;
    if (rt && rt.samples !== samples) { rt.dispose(); rt = null; }
    if (!rt) { rt = new THREE.WebGLRenderTarget(rw, rh, { type: THREE.HalfFloatType, samples }); glassMat.uniforms.map.value = rt.texture; }
    else if (rt.width !== rw || rt.height !== rh) rt.setSize(rw, rh);
  }

  // ---------------------------------------------------------------- the swing and when it is wanted
  let pinned = keptDown;      // the player put it down (Q or the button)
  let autoDown = false;       // it swung down by itself during this roll
  let veto = false;           // the player folded it during this roll: no swinging down by itself until the roll ends
  let warmMs = 0;             // how long building everything held up the page, in ms (info)
  let warmStage = 0;          // 0: not started, 1: the shaders are being built in the background, 2: built
  let gone = false;           // disposed
  let warmGen = 0;            // a new start of the background build makes an older one stop quietly
  let behindFor = 0;          // seconds a moving ball has been where the mirror would show it
  let stoppedFor = 99;        // seconds since the balls stopped
  let wasRolling = false, available = false;
  let p = 0, v = 0;           // the swing: 0 folded up, 1 hanging down (a little past 1 in the settle)
  let hold = null;            // test only: the swing held at this point
  let warm = false, frames = 0, drawn = 0, lastDt = 0;
  // the spring's stiffness for each way, so that it is 97% of the way after the given seconds
  const t97 = zeta => { let y = 0, vv = 0, t = 0; const dt = 1 / 2000; while (y < 0.97 && t < 30) { vv += ((1 - y) - 2 * zeta * vv) * dt; y += vv * dt; t += dt; } return t; };
  const wDown = t97(sw.downDamping) / sw.downSec, wUp = t97(1) / sw.upSec, wQuick = t97(1) / sw.quickSec;

  /** Q or the button: down if it is up (or folding), up if it is down. Only while it can show. */
  function toggle() {
    if (!available) return false;
    const down = pinned || autoDown;
    if (down) { pinned = false; autoDown = false; if (wasRolling) veto = true; }
    else pinned = true;
    keptDown = pinned;
    return true;
  }

  /**
   * Each picture, after the main picture is drawn.
   * @param {{dt:number, state:any, balls:THREE.Object3D[], peek?:number, behind:boolean, title:boolean}} f  (peek: the Space peek, 0 to 1, eased)
   *   behind: the view behind the ball on this player's own turn, the game's own camera (not from above, not the side
   *   view while others play, not the test camera); title: the title's game (never shown, never warmed)
   */
  function step(f) {
    const dt = Math.max(0, Math.min(0.1, f.dt || 0)), st = f.state;
    lastDt = dt;
    frames++;
    const phase = st.phase, rolling = phase === 'rolling';
    // the cue ball as drawn, kept while it is off the table (potted, in hand) so the front eye stays where it was
    if (f.balls && f.balls[0] && st.balls[0] && st.balls[0].where === 'table' && f.balls[0].visible) (cueAt || (cueAt = new THREE.Vector3())).copy(f.balls[0].position);
    peekAt = f.peek || 0;
    available = !!f.behind && !f.title && (phase === 'aim' || rolling || phase === 'place');
    // the heading behind you, from the main camera as just drawn (kept while it cannot show, so a fold keeps its picture)
    if (available) {
      camera.getWorldDirection(fwd);
      const l = Math.hypot(fwd.x, fwd.z);
      if (l > 1e-3) { fwd.x /= l; fwd.z /= l; yaw = Math.atan2(fwd.x, fwd.z); }
    }
    // Item 149 (Jon, 2026-12-03: "the mirror should not follow the cue ball, it should stay with the cue stick", then
    // "mounted to where the players camera is", "dont change that view just keep that distance"): while aiming the front
    // eye is measured from the cue ball as before; once the shot rolls it keeps that same place from the main camera
    // (turning with the camera's heading), so it stays with the player and never chases the rolling cue ball.
    // data/controls.json camera.mirror.front.withCamera (false: it follows the cue ball as before).
    // When the balls stop it hands back to the cue ball smoothly over front.rejoinSec while the camera glides home.
    if (cueAt) {
      const fx = Math.sin(yaw), fz = Math.cos(yaw), cp = camera.position, on = !!(fr && fr.withCamera);
      if (on && rolling && held) rejoin = 0;
      else if (rejoin < 1) rejoin = fr && fr.rejoinSec > 0 ? Math.min(1, rejoin + dt / fr.rejoinSec) : 1;
      if (!on || (!rolling && rejoin >= 1) || !held) {
        const dx = cueAt.x - cp.x, dz = cueAt.z - cp.z;
        held = { along: dx * fx + dz * fz, across: dx * fz - dz * fx, up: cueAt.y - cp.y };
        eyeAt = null; rejoin = 1;
      } else {
        const k = rejoin * rejoin * (3 - 2 * rejoin);
        const mx = cp.x + fx * held.along + fz * held.across, my = cp.y + held.up, mz = cp.z + fz * held.along - fx * held.across;
        (eyeAt || (eyeAt = new THREE.Vector3())).set(mx + (cueAt.x - mx) * k, my + (cueAt.y - my) * k, mz + (cueAt.z - mz) * k);
      }
    }
    // a roll starts: the player's fold from the last one no longer counts
    if (rolling && !wasRolling) { veto = false; behindFor = 0; }
    if (rolling) stoppedFor = 0; else stoppedFor += dt;
    // (Jon, 2026-12-03: "take away the mirror dropping down on its own please": camera.mirror.auto.enabled false)
    if (au.enabled !== false && rolling && available && !veto && !autoDown) {
      // a moving ball where the mirror would show it (inside its picture by auto.margin), now or auto.leadSec from now
      // (that place kept on the felt), so it is down in time to see the ball, and never for a ball it could not show
      poseEye(probe, pitchWanted());
      const ld = au.leadSec, lim = 1 - au.margin, hw = tbl.hw, hl = tbl.hl;
      let any = false;
      for (let i = 0; i < st.balls.length && !any; i++) {
        const b = st.balls[i], m = f.balls[i];
        if (!b || !b.moving || b.where !== 'table' || !m || !m.visible) continue;
        for (let k = 0; k < 2 && !any; k++) {
          const x = k ? Math.max(-hw, Math.min(hw, m.position.x + (b.vx || 0) * ld)) : m.position.x;
          const z = k ? Math.max(-hl, Math.min(hl, m.position.z + (b.vz || 0) * ld)) : m.position.z;
          seen.set(x, m.position.y, z).project(probe);
          if (seen.z > -1 && seen.z < 1 && Math.abs(seen.x) < lim && Math.abs(seen.y) < lim) any = true;
        }
      }
      behindFor = any ? behindFor + dt : 0;
      if (behindFor >= au.holdSec) autoDown = true;
    }
    if (!rolling && autoDown && stoppedFor >= au.foldAfterSec) autoDown = false;
    if (!available) behindFor = 0;
    wasRolling = rolling;

    // the swing: a spring toward down (1) or up (0); folding is quicker, and quicker still when the view goes away
    const want = available && (pinned || autoDown) ? 1 : 0;
    if (hold !== null) { p = hold; v = 0; }
    else if (!(p <= 0 && v === 0 && want === 0)) {
      const w = want ? wDown : available ? wUp : wQuick, z = want ? sw.downDamping : 1;
      const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
      for (let k = 0; k < n; k++) { v += (w * w * (want - p) - 2 * z * w * v) * h; p += v * h; }
      if (want === 0 && p <= 0.002) { p = 0; v = 0; }
      if (want === 1 && Math.abs(p - 1) < 1e-4 && Math.abs(v) < 1e-3) { p = 1; v = 0; }
    }
    if (els.button) {
      els.button.classList.toggle('on', want === 1);
      els.button.classList.toggle('idle', !available);
    }
    // where the top HUD ends (the table's layout), glided to so a mirror that is down never jumps
    const target = topWant + cfg.below;
    if (hinge < 0 || p === 0) hinge = target;
    else hinge += (target - hinge) * (1 - Math.exp(-dt * 12));
    if (els.glass) {
      const on = p > 0.6, gs = els.glass.style;
      if (on) {
        gs.left = Math.round(W / 2 - (ghw + F) * s) + 'px'; gs.top = Math.round(hinge) + 'px';
        gs.width = Math.round((REF_W + 2 * F) * s) + 'px'; gs.height = Math.round((STALK + REF_H + 2 * F) * s) + 'px';
      }
      if ((gs.display !== 'none') !== on) gs.display = on ? 'block' : 'none';
    }
    // build the shaders and the foil's room early, so the first swing does not stutter (not on the title's game)
    // (the graphics card builds them in the background first, so the table does not freeze for a moment as it opens)
    if (!warm && !f.title && frames >= 3) {
      if (warmStage === 0) startWarm();
      else if (warmStage === 2) { const t0 = performance.now(); draw(true); warm = true; warmMs += performance.now() - t0; }
    }
    if (p > 0) draw(false);
  }

  /** Starts building the mirror's shaders without waiting for them (renderer.compileAsync); warmStage 2 once built. */
  function startWarm() {
    warmStage = 1;
    const t0 = performance.now();
    if (!envRT) { envRT = foilEnvironment(renderer); foil.envMap = envRT.texture; foilFixed.envMap = envRT.texture; }
    if (!rt) sizeTarget();
    poseEye(eye, pitchWanted());
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);                            // the table's materials as drawn into the mirror's picture
    const gen = ++warmGen, stale = () => gone || gen !== warmGen;
    let left = 2;
    const one = () => { if (--left === 0 && !stale()) warmStage = 2; };
    warmShaders(renderer, scene, eye, stale, one);           // three's compile runs at once, so the target applies
    renderer.setRenderTarget(was);
    warmShaders(renderer, ov, ovCam, stale, one);
    warmMs = performance.now() - t0;
  }
  /** The picture behind you, then the mirror over it. @param {boolean} warming  draw once to build everything, unseen */
  function draw(warming) {
    if (!envRT) { envRT = foilEnvironment(renderer); foil.envMap = envRT.texture; foilFixed.envMap = envRT.texture; }
    if (!rt) sizeTarget();
    // the camera: at the main camera's place, looking back and down at the table behind you, its tilt glided to
    // (while the view behind the ball is gone, a folding mirror keeps its last picture: never one from the new view)
    if (available || warming) {
    const want = pitchWanted();
    if (pitch < 0 || warming || p === 0) pitch = want;
    else pitch += (want - pitch) * (1 - Math.exp(-Math.min(0.1, lastDt) * ey.follow));
    poseEye(eye, pitch);
    occ.uniforms.occInvView.value = eye.matrixWorld;       // the soft shadows find the lamps through the camera drawing
    // the cue is never drawn behind the main camera (gameView.js cuts it there), so its shadow is left out here too
    const cueR = occ.uniforms.occCueR.value, cueWas = cueR.x;
    cueR.x = 0;
    renderer.setRenderTarget(rt);
    renderer.render(scene, eye);
    renderer.setRenderTarget(null);
    cueR.x = cueWas;
    occ.uniforms.occInvView.value = camera.matrixWorld;
    }

    // the mirror in its own scene: one unit a CSS pixel at depth 0, y up, the eye in the middle of the window
    const D = sw.perspective * H;
    ovCam.fov = 2 * Math.atan(H / 2 / D) * 180 / Math.PI; ovCam.aspect = W / H;
    ovCam.near = Math.max(1, D - 600);   // short windows: D under 600 would clip the whole mirror ovCam.far = D + 600;
    ovCam.position.set(W / 2, -H / 2, D); ovCam.lookAt(W / 2, -H / 2, 0);
    ovCam.updateProjectionMatrix(); ovCam.updateMatrixWorld();
    const pv = warming ? 1 : p;
    root.position.set(W / 2, -hinge, 0);
    root.scale.setScalar(s);
    // folded is swung up toward you past level (out of sight above the hinge); down hangs tilted a little toward you
    swing.rotation.x = -(sw.foldDeg + (sw.tiltDeg - sw.foldDeg) * pv) * Math.PI / 180;
    const ms = smooth(0, 0.3, pv);
    mount.scale.set(1, Math.max(1e-3, ms), Math.max(1e-3, ms));
    // the cut: the plane through the eye and the hinge's line, so nothing that swings shows above the hinge on screen
    const n = new THREE.Vector3(0, -D, hinge - H / 2).normalize();
    hingeCut.setFromNormalAndCoplanarPoint(n, new THREE.Vector3(0, -hinge, 0));
    // the gold catches the light differently as you turn; the glare slides across the glass
    foil.envMapRotation.set(fo.tiltDeg * Math.PI / 180, fo.turnDeg * Math.PI / 180 + yaw * fo.drift, 0);
    foilFixed.envMapRotation.copy(foil.envMapRotation);
    const u = glassMat.uniforms;
    u.bright.value = warming ? 1 : smooth(0.25, 0.95, Math.min(1, pv));
    u.glareAt.value = gl.glareAt + gl.glareDrift * Math.sin(yaw * 0.7);
    shadowMat.uniforms.opacity.value = sh.opacity * smooth(0.35, 1, Math.min(1, pv));

    const auto = renderer.autoClear;
    renderer.autoClear = false;
    const hw = (ghw + F + 3 * sh.blur) * s * 1.3, top = hinge - 14 * s, bottom = hinge + (STALK + REF_H + 2 * F + 3 * sh.blur) * s * 1.25;
    const x0 = Math.max(0, Math.floor(W / 2 - hw)), y0 = Math.max(0, Math.floor(H - bottom)), x1 = Math.min(W, Math.ceil(W / 2 + hw)), y1 = Math.min(H, Math.ceil(H - top));
    renderer.setScissor(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
    renderer.setScissorTest(true);
    if (warming) { renderer.compile(ov, ovCam); }
    else { renderer.clearDepth(); renderer.render(ov, ovCam); drawn++; }
    renderer.setScissorTest(false);
    renderer.autoClear = auto;
  }

  return {
    layout,
    step,
    toggle,
    /** The bottom of the lowest part of the HUD at the top of the window (CSS px): the mirror hangs below it. @param {number} y */
    setTop(y) { if (Number.isFinite(y)) topWant = Math.max(0, y); },
    /** Picture quality (the picture's smoothing). @param {string} q */
    setQuality(q) { quality = q; warm = false; warmStage = 0; warmGen++; if (rt) { rt.dispose(); rt = null; } },
    /** Test only: hold the swing at this point (0 folded to 1 down); null lets it move again. @param {number|null} x */
    hold(x) { hold = typeof x === 'number' ? Math.max(0, Math.min(1.05, x)) : null; },
    /**
     * Test only: try other numbers for the look at once (the same shape as data/controls.json camera.mirror: glass, foil,
     * shadow, eye); they last until the page is loaded again.
     * @param {Object} patch
     */
    /** Item 138 mock-ups, test only: see testEye above; null gives the normal mirror back. */
    testEye(t) { testEye = t || null; },
    tune(patch) {
      for (const k of ['glass', 'foil', 'shadow', 'eye', 'swing']) if (patch && patch[k]) Object.assign(cfg[k], patch[k]);
      if (patch && 'flip' in patch) glassMat.uniforms.flip.value = patch.flip ? 1 : 0;
      setFoil();
      const u = glassMat.uniforms;
      u.tint.value.set(...gl.tint); u.contrast.value = gl.contrast; u.lift.value = gl.lift; u.vignette.value = gl.vignette;
      u.vigWidth.value = gl.vignetteWidth; u.bevel.value = gl.bevel; u.glare.value = gl.glare; u.sheen.value = gl.sheen;
      shadowMat.uniforms.blur.value = sh.blur; shadow.position.y = frameCy - sh.drop;
      return JSON.parse(JSON.stringify(cfg));
    },
    /** Test only: the player's choice set directly (true down, false up), as Q would. @param {boolean} on */
    setDown(on) { pinned = !!on; keptDown = pinned; if (!on) autoDown = false; },
    /** Test only: what one mirror costs (its picture behind you and the mirror over it), in ms, waited out on the graphics card. @param {number} n */
    time(n) {
      const g = renderer.getContext(), px = new Uint8Array(4), sync = () => g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
      const was = p, k = Math.max(1, n | 0);
      p = 1; draw(false); sync();
      const t0 = performance.now();
      for (let i = 0; i < k; i++) draw(false);
      sync();
      p = was;
      return (performance.now() - t0) / k;
    },
    /** @returns {boolean} the mirror can show now (view behind the ball, own turn) */
    available() { return available; },
    /** For the view's info and window.GAME.debug. */
    info() {
      const glassTop = hinge + (STALK + F) * s;
      return { enabled: true, available, down: available && (pinned || autoDown), pinned, auto: autoDown, veto, swing: +p.toFixed(4), flip: glassMat.uniforms.flip.value === 1,
        rect: [Math.round(W / 2 - gw / 2), Math.round(glassTop), gw, gh], outer: [Math.round(W / 2 - (ghw + F) * s), Math.round(hinge), Math.round((REF_W + 2 * F) * s), Math.round((STALK + REF_H + 2 * F) * s)],
        behindFor: +behindFor.toFixed(3), camAt: camera.position.toArray().map(x => +x.toFixed(3)),
        top: topWant, hinge: +hinge.toFixed(1), target: rt ? [rt.width, rt.height] : null, samples: rt ? rt.samples : null, warm, warmMs: Math.round(warmMs), drawn,
        eye: { pos: eye.position.toArray().map(x => +x.toFixed(3)), yawDeg: +(yaw * 180 / Math.PI).toFixed(1), pitchDeg: +(pitch * 180 / Math.PI).toFixed(1), front: !!(fr && fr.enabled), peek: +peekAt.toFixed(3) } };
    },
    dispose() {
      gone = true;
      if (rt) rt.dispose();
      if (envRT) envRT.dispose();
      for (const x of parts) x.dispose();
      if (els.glass) els.glass.style.display = 'none';
      if (els.button) els.button.classList.remove('on', 'idle');
    },
  };
}
