// Item 106: real gold foil (Jon, 2026-11-30: "make a real 3D bright gold foil that has a real reflection on it").
// A polished gold metal and the lit room it reflects. Shared by the win confetti and its test page. Drawing only.
import * as THREE from '../lib/three.module.min.js';

/**
 * Polished gold foil: a metal with gold's colour, nearly a mirror (a touch of roughness so the reflections are not
 * razor sharp), shining on both sides.
 * @returns {THREE.MeshStandardMaterial}
 */
export function foilMaterial() {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(1.0, 0.6, 0.09),    // a deep, saturated gold (linear): true gold reads pale on a screen
    metalness: 1, roughness: 0.08, side: THREE.DoubleSide, envMapIntensity: 1.0,
  });
}

/**
 * The room the foil reflects, made in code: a dim warm room (lighter above, dark below), a big soft light panel
 * and two strip lights on the viewer's side (so a flake turned toward you flashes bright gold), a warm lamp above,
 * and a few small panels round about (so a turning flake catches light at many angles).
 * @param {THREE.WebGLRenderer} renderer
 * @returns {THREE.WebGLRenderTarget}  its texture goes in scene.environment
 */
export function foilEnvironment(renderer) {
  const env = new THREE.Scene(), keep = [];
  // the room: a big sphere seen from inside, warm grey above to near black below
  const room = new THREE.SphereGeometry(20, 32, 16), col = [];
  const P = room.attributes.position;
  for (let i = 0; i < P.count; i++) {
    // a warm room, lit: bright above, mid round the sides, darker below (gold reflecting warm light stays rich gold)
    const y = P.getY(i) / 20, k = y > 0 ? 0.38 + 0.3 * y : 0.38 + 0.26 * y;
    col.push(k * 1.0, k * 0.88, k * 0.66);
  }
  room.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const roomMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  env.add(new THREE.Mesh(room, roomMat)); keep.push(room, roomMat);
  /** A glowing panel facing `at`. */
  // Jon: "can we have it reflect to near white to make it look shinier": the lights are much brighter than the room, so
  // a piece that catches one flashes near white (the gold's tint is overpowered), and in between it stays rich gold
  const HOT = 4;   // 7 flashed flat white (read as paper again); 4 gives a warm near-white
  const panel = (w, h, pos, at, colour, k) => {
    const g = new THREE.PlaneGeometry(w, h), m = new THREE.MeshBasicMaterial({ color: new THREE.Color(...colour).multiplyScalar(k > 1 ? k * HOT : k), side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, m); mesh.position.set(...pos); mesh.lookAt(...at); env.add(mesh); keep.push(g, m);
  };
  // white lights round the viewer's side, sharp-edged, with dark gaps between: a flake turning through them flashes
  // bright gold and drops to deep gold, like a mirror chip
  panel(4, 2.4, [0, 2.4, 7], [0, 0, 0], [1, 1, 1], 1.6);           // the big soft light behind the viewer
  panel(0.8, 6, [-5.5, 0, 4], [0, 0, 0], [1, 1, 1], 1.8);          // tall strips left and right
  panel(0.8, 6, [5.5, 0, 4], [0, 0, 0], [1, 1, 1], 1.5);
  panel(6, 0.7, [0, -4.5, 5], [0, 0, 0], [1, 1, 1], 1.0);           // a low strip
  panel(3, 0.8, [0, 6, 1], [0, 0, 0], [1, 0.95, 0.85], 2.2);       // the lamp above
  panel(1.6, 1.6, [-5, 4, -3], [0, 0, 0], [1, 1, 1], 1.2);         // small panels round about
  panel(1.4, 2.2, [5, 3.5, -3], [0, 0, 0], [1, 1, 1], 1.1);
  panel(1.5, 1.5, [-4, -3.5, 1], [0, 0, 0], [1, 1, 1], 0.9);
  panel(1.5, 1.5, [4, -3, -1], [0, 0, 0], [1, 1, 1], 0.9);
  // detail for the reflections to show: a ring of thin upright strip lights all round, and rows of small lights
  // overhead, with dark between; as a flake turns, bright and dark lines sweep across it like a real mirror
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * Math.PI * 2, r = 9;
    panel(0.35, 4.5, [Math.sin(a) * r, 0.5, Math.cos(a) * r], [0, 0.5, 0], [1, 0.97, 0.9], 1.3 + (i % 3) * 0.35);
  }
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
    if ((i + j) % 2) continue;
    panel(0.9, 0.9, [i * 2.2, 7, j * 2.2], [i * 2.2, 0, j * 2.2], [1, 0.92, 0.8], 1.6);
  }
  // and dark slats between the room's walls and the lights: a mirror chip shows hard dark edges too
  for (let i = 0; i < 8; i++) {
    const a = (i + 0.5) / 8 * Math.PI * 2, r = 8;
    panel(1.2, 7, [Math.sin(a) * r, 0, Math.cos(a) * r], [0, 0, 0], [0.04, 0.03, 0.02], 1);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0, 0.1, 50);
  pm.dispose();
  for (const k of keep) k.dispose();
  return rt;
}
