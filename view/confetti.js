// Item 106 (Jon, 2026-11-30): "if you win on your screen there should be lots of shiny gold confetti that drops from
// the top of the screen, that goes behind the UI though", "make it a lot and satisfying looking", then "make the
// confetti perfect flat rectangles and make them real foil ... go back to the start but with the new rectangle shape".
// The round-2 fall he liked (a thick first sheet from just above the window, then rain for a few seconds; nearer
// pieces bigger and faster; each sways and tumbles), with every piece a flat rectangle of real 3D gold foil
// (view/foil.js: polished gold metal reflecting a lit room, so it flashes, glows and darkens as it turns).
// Drawing only (decoration may use Math.random). Its own see-through WebGL canvas, made on the first win, over the
// table and under every button and card (practice.js puts it last in #hud with z-index -1: above the dimming behind
// the end-of-game card, below everything else). The old flat version is in archive/confetti-2d-2026-11-30.
import * as THREE from '../lib/three.module.min.js';
import { foilMaterial, foilEnvironment } from './foil.js';

/**
 * @param {HTMLElement} host   the element the canvas goes into (it fills the window)
 * @param {{count?:number}} [opts]   count: pieces in the whole fall (fewer on a slower PC)
 */
export function createConfetti(host, opts = {}) {
  const cv = document.createElement('canvas');
  cv.id = 'confetti';
  cv.setAttribute('aria-hidden', 'true');
  cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none;display:none;';
  host.appendChild(cv);
  let count = opts.count || 550;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const RAIN_SEC = 5;   // after the first sheet, pieces keep coming from the top for this long

  /** @type {THREE.WebGLRenderer|null} */
  let renderer = null;
  let scene = null, camera = null, mesh = null, envRT = null, geo = null, mat = null, cap = 0;
  /** @type {any[]} */
  let pieces = [];
  let running = false, raf = 0, last = 0, t = 0, toSpawn = 0, spawnLeft = 0, W = 0, H = 0;
  const m4 = new THREE.Matrix4(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), v3 = new THREE.Vector3(), sc = new THREE.Vector3(), ax = new THREE.Vector3();
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

  /** The 3D side, made once on the first win (a second WebGL canvas is only made if someone wins). */
  function build() {
    renderer = new THREE.WebGLRenderer({ canvas: cv, alpha: true, antialias: true, powerPreference: 'high-performance' });
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.NoToneMapping;   // no film curve: it greys gold (view/foil.js)
    scene = new THREE.Scene();
    envRT = foilEnvironment(renderer);
    scene.environment = envRT.texture;
    camera = new THREE.PerspectiveCamera(30, 1, 1, 20000);
    geo = new THREE.PlaneGeometry(1, 1);
    mat = foilMaterial();
  }
  /** Room for n pieces. @param {number} n */
  function room(n) {
    if (mesh && cap >= n) return;
    if (mesh) { scene.remove(mesh); mesh.dispose(); }
    cap = n;
    mesh = new THREE.InstancedMesh(geo, mat, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  /** The camera sees exactly the window at depth 0, one unit a CSS pixel (y up). */
  function size() {
    W = cv.clientWidth || window.innerWidth; H = cv.clientHeight || window.innerHeight;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.position.set(0, 0, (H / 2) / Math.tan(15 * Math.PI / 180));
    camera.updateProjectionMatrix();
  }

  /** A new piece. depth 0 (far: small, slow) to 1 (near: big, fast). @param {number} y0  pixels from the top */
  function piece(y0) {
    const depth = Math.pow(Math.random(), 1.6), scale = Math.max(0.7, Math.min(1.5, Math.min(W, H) / 900));
    const w = (6 + depth * 15 + Math.random() * 4) * scale;   // a flat rectangle, longer than it is wide
    const axis = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    return {
      x: Math.random() * W, y: y0, w, h: w * (1.35 + Math.random() * 0.6), depth,
      vy: (130 + depth * 230 + Math.random() * 60) * scale,   // nearer pieces fall faster
      sway: (12 + Math.random() * 30) * scale, swayW: 1.2 + Math.random() * 2.4, swayP: Math.random() * 6.3,
      axis, flipW: 3 + Math.random() * 8, flip: Math.random() * 6.3,   // the tumble: about its own axis, this fast
      spin: (Math.random() - 0.5) * 3, rot: Math.random() * 6.3,       // and a slower turn in its own plane
    };
  }

  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now; t += dt;
    if (cv.clientWidth !== W || cv.clientHeight !== H) size();
    if (spawnLeft > 0 && t < RAIN_SEC) {
      toSpawn += spawnLeft / Math.max(0.1, RAIN_SEC - t) * dt;
      while (toSpawn >= 1 && spawnLeft > 0) { pieces.push(piece(-20 - Math.random() * 40)); toSpawn--; spawnLeft--; }
    }
    const keep = [];
    for (const p of pieces) {
      p.y += p.vy * dt; p.flip += p.flipW * dt; p.rot += p.spin * dt;
      if (p.y <= H + 40) keep.push(p);
    }
    pieces = keep;
    draw();
    if (!pieces.length && spawnLeft <= 0) { stop(); return; }
    raf = requestAnimationFrame(frame);
  }
  /** Puts every piece in place and draws the picture. */
  function draw() {
    let i = 0;
    for (const p of pieces) {
      if (i >= cap) break;
      const x = p.x + Math.sin(t * p.swayW + p.swayP) * p.sway;
      qa.setFromAxisAngle(ax.set(0, 0, 1), p.rot);
      qb.setFromAxisAngle(p.axis, p.flip);
      qa.premultiply(qb);
      m4.compose(v3.set(x - W / 2, H / 2 - p.y, (p.depth - 0.5) * 60), qa, sc.set(p.w, p.h, 1));
      mesh.setMatrixAt(i++, m4);
    }
    for (let j = i; j < cap; j++) mesh.setMatrixAt(j, ZERO);
    mesh.instanceMatrix.needsUpdate = true;
    renderer.render(scene, camera);
  }

  /** Starts a fall: a thick first sheet already coming in from above the window, then rain for a few seconds. */
  function start() {
    stop();
    if (!renderer) build();
    cv.style.display = 'block';
    size();
    const total = Math.max(40, Math.round((reduced ? 0.4 : 1) * count));
    room(total);
    const sheet = Math.round(total * 0.45);
    pieces = [];
    for (let i = 0; i < sheet; i++) pieces.push(piece(-Math.random() * H * 0.6 - 20));
    spawnLeft = total - sheet; toSpawn = 0; t = 0; last = 0;
    running = true;
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0; pieces = []; spawnLeft = 0;
    if (renderer) renderer.clear();
    cv.style.display = 'none';
  }

  return {
    start, stop,
    /** Pieces in the fall (fewer on a slower PC). @param {number} n */
    setCount(n) { count = Math.max(40, Math.round(n)); },
    /** Stops it and lets go of the canvas and its 3D side (the table is left). */
    dispose() {
      stop();
      if (mesh) mesh.dispose();
      if (geo) geo.dispose(); if (mat) mat.dispose(); if (envRT) envRT.dispose();
      if (renderer) renderer.dispose();
      cv.remove();
    },
    /** Test only: freeze the fall where it is (the picture stays), for a still picture of one moment. */
    hold() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; },
    /** Test only: what is falling now. */
    info: () => ({ running, pieces: pieces.length, left: spawnLeft, t, count }),
  };
}
