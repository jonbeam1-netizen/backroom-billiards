// Item 165 (Jon, 2026-12-04: "when i press Q a nicely styled arrowhead points down at all of your balls on the table,
// kind of jumping/bouncing above the ball for like 3 seconds"): small brass arrowheads over the balls this player may
// hit first. Drawing only, on this PC only: it reads where the balls are drawn and never touches the game.
//
// Each arrowhead is a flat picture turned to face the camera, standing on the screen just above its ball and pointing
// down at it, so it reads the same from behind the ball, from above and from the side view. Its size is set in screen
// pixels (with the ball's own drawn size as a guide), so it stays readable far away and never grows over other balls
// close by. It fades in while settling down onto its place, bobs gently (an eased up and down, not a bounce), and
// fades out at the end, or early when Q is pressed again; a ball that drops into a pocket loses its arrowhead softly.
// Numbers: data/controls.json ballMarks.
import * as THREE from '../lib/three.module.min.js';

/**
 * @typedef {Object} BallMarksCfg
 * @property {number} sec          how long they show after a press
 * @property {number} fadeInSec
 * @property {number} fadeOutSec
 * @property {number} ballShare    the arrowhead's height as a share of the ball's drawn width
 * @property {number} minPx        never shorter than this on the screen (CSS pixels)
 * @property {number} maxPx        never taller than this
 * @property {number} gapPx        from the top of the ball to the arrowhead's tip
 * @property {number} bobPx        how far it rises and falls
 * @property {number} bobHz        rises and falls a second
 * @property {number} settlePx     it comes down this far onto its place while it fades in
 * @property {number} opacity      at full strength
 */

const DEFAULTS = { sec: 3, fadeInSec: 0.35, fadeOutSec: 0.5, ballShare: 0.9, minPx: 14, maxPx: 26, gapPx: 5, bobPx: 3.5, bobHz: 0.9, settlePx: 9, opacity: 0.96 };

/**
 * The arrowhead's picture: pointing down, brass with a light upper face, a thin dark edge and a soft shadow under it
 * (so it reads on the felt, on a ball and on the dark around the table). Drawn once.
 * @returns {THREE.CanvasTexture}
 */
function arrowTexture() {
  const W = 128, H = 160, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  // the outline: a slim arrowhead with a shallow notch at the back (an elegant "dart"), tip at the bottom
  const tipY = H - 18, backY = 18, notchY = 52, half = 50, mid = W / 2;
  const shape = () => {
    g.beginPath();
    g.moveTo(mid, tipY);
    g.lineTo(mid + half, backY);
    g.quadraticCurveTo(mid + half * 0.42, backY + 6, mid, notchY);
    g.quadraticCurveTo(mid - half * 0.42, backY + 6, mid - half, backY);
    g.closePath();
  };
  // the soft shadow
  g.save(); g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 10; g.shadowOffsetY = 4;
  shape(); g.fillStyle = '#6b4a18'; g.fill(); g.restore();
  // the brass: lighter where the lamp catches the back, deeper toward the tip
  const fill = g.createLinearGradient(0, backY, 0, tipY);
  fill.addColorStop(0, '#fbe6a0'); fill.addColorStop(0.3, '#ecc252'); fill.addColorStop(0.7, '#c38d28'); fill.addColorStop(1, '#8c5914');
  shape(); g.fillStyle = fill; g.fill();
  // the ridge down the middle: the left face a touch lighter than the right, so it reads as a solid piece
  g.save(); shape(); g.clip();
  g.beginPath(); g.moveTo(mid, notchY); g.lineTo(mid, tipY); g.lineTo(mid - half, backY - 4); g.closePath();
  g.fillStyle = 'rgba(255,240,200,0.16)'; g.fill();
  g.beginPath(); g.moveTo(mid, notchY); g.lineTo(mid, tipY);
  g.strokeStyle = 'rgba(255,248,225,0.45)'; g.lineWidth = 2; g.stroke();
  g.restore();
  // the edge
  shape(); g.lineJoin = 'round'; g.strokeStyle = 'rgba(34,14,2,0.95)'; g.lineWidth = 7; g.stroke();
  shape(); g.strokeStyle = 'rgba(255,232,165,0.5)'; g.lineWidth = 1.5; g.stroke();
  const t = new THREE.CanvasTexture(c);
  if ('colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/**
 * @param {THREE.Scene} scene
 * @param {Partial<BallMarksCfg>|undefined} cfgIn   data/controls.json ballMarks
 * @param {number} R     the ball radius as drawn
 * @param {number} n     how many balls the table draws (the cue ball included)
 */
export function createBallMarks(scene, cfgIn, R, n) {
  const cfg = Object.assign({}, DEFAULTS, cfgIn || {});
  const tex = arrowTexture();
  const aspect = 128 / 160;   // the picture's width over its height
  const geo = new THREE.PlaneGeometry(1, 1);
  /** @type {{mesh:THREE.Mesh, mat:THREE.MeshBasicMaterial, k:number}[]} */
  const marks = [];
  const group = new THREE.Group();
  group.name = 'ballMarks';
  scene.add(group);
  /** @type {Set<number>} the balls (their places in the game's list) the arrowheads were asked for */
  let chosen = new Set();
  let t = 0, on = false;
  const up = new THREE.Vector3(), fwd = new THREE.Vector3(), d = new THREE.Vector3();
  const ease = x => x * x * (3 - 2 * x);

  function mark(i) {
    while (marks.length <= i) {
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 20; mesh.visible = false; mesh.frustumCulled = false;
      group.add(mesh);
      marks.push({ mesh, mat, k: 0 });
    }
    return marks[i];
  }

  return {
    /** Show the arrowheads over these balls (places in the game's ball list) for cfg.sec seconds. @param {number[]} list */
    show(list) {
      chosen = new Set(list.filter(i => i > 0 && i < n));
      if (!chosen.size) return false;
      t = 0; on = true;
      return true;
    },
    /** End them early (they fade out). */
    hide() { on = false; },
    /** They are showing (or still fading in): a press now ends them. */
    get on() { return on; },
    /**
     * Every picture, once the camera is placed.
     * @param {number} dt
     * @param {THREE.PerspectiveCamera} camera
     * @param {THREE.Object3D[]} balls        the drawn balls
     * @param {{where:string}[]} state        the game's balls (an arrowhead leaves a ball that is no longer on the table)
     * @param {number} viewH                  the picture's height in CSS pixels
     */
    update(dt, camera, balls, state, viewH) {
      if (on) { t += dt; if (t >= cfg.sec) on = false; }
      let any = false;
      for (const m of marks) if (m.k > 0) any = true;
      if (!on && !any) return;
      up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
      const tanH = Math.tan((camera.fov * Math.PI / 180) / 2);
      // the gentle bob: an eased rise and fall that starts at rest, the same for every arrowhead (calm, together)
      const bob = cfg.bobPx * 0.5 * (1 - Math.cos(2 * Math.PI * cfg.bobHz * t));
      for (let i = 1; i < n; i++) {
        const b = state[i], ball = balls[i];
        const want = on && chosen.has(i) && !!b && b.where === 'table' && !!ball && ball.visible ? 1 : 0;
        if (!want && i >= marks.length) continue;
        const m = mark(i);
        const sec = want ? cfg.fadeInSec : cfg.fadeOutSec;
        m.k = sec > 0 ? Math.max(0, Math.min(1, m.k + (want ? dt : -dt) / sec)) : want;
        if (m.k <= 0 || !ball) { m.mesh.visible = false; m.mat.opacity = 0; continue; }
        // pixels a metre at the ball (the view from above keeps its scale with its view offset)
        d.subVectors(ball.position, camera.position);
        const depth = d.dot(fwd);
        if (depth <= camera.near * 2) { m.mesh.visible = false; continue; }
        const ppm = viewH / (2 * depth * tanH);
        const ballPx = 2 * R * ppm;
        const hPx = Math.max(cfg.minPx, Math.min(cfg.maxPx, ballPx * cfg.ballShare));
        const e = ease(m.k);
        const tipPx = R * ppm + cfg.gapPx + bob + cfg.settlePx * (1 - e);
        const lift = (tipPx + hPx / 2) / ppm, h = hPx / ppm;
        m.mesh.position.copy(ball.position).addScaledVector(up, lift);
        m.mesh.quaternion.copy(camera.quaternion);
        m.mesh.scale.set(h * aspect, h, 1);
        m.mat.opacity = cfg.opacity * e;
        m.mesh.visible = true;
      }
    },
    /** Test only: what is shown now. */
    info() {
      const shown = [];
      marks.forEach((m, i) => { if (m.mesh.visible && m.mat.opacity > 0.01) shown.push(i); });
      return { on, t: +t.toFixed(3), chosen: [...chosen], shown, alpha: marks.map(m => +m.mat.opacity.toFixed(3)) };
    },
    dispose() {
      scene.remove(group);
      for (const m of marks) m.mat.dispose();
      geo.dispose(); tex.dispose();
    },
  };
}
