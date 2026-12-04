// The lit table in its dark space: the lamps, what the shiny things reflect, the table, the balls and the cue.
// Shared by the game view and the title screen. Picture quality and felt colour are switched here.
import * as THREE from '../lib/three.module.min.js';
import { buildTableModel, buildBallModel, buildCueModel, ballMap, freeUnusedBallMaps, freeModelGpuCopies, FELT_COLOURS, QUALITY } from './models.js';
import { lookForGame, makeRandom } from './textures.js';
import { createOcclusion } from './occlusion.js';
import { loadedTableStyle, freeStyleGpuCopies } from './tableStyle.js';
import { clothFor, freeLookGpuCopies } from './tableLooks.js';
import { cueLookTextures, applyCueLook, freeCueLookGpuCopies } from './cueLooks.js';
import { buildStyledTableModel, freeStyledGpuCopies } from './tableStyled.js';

/**
 * Item 79: the worn look of the balls, from data/table.json ballWear: the strength it names in "use", or `asked`
 * (the test switch ?wear=subtle|medium|strong|off). Null: no wear, the balls exactly as before item 79.
 * @param {Object} table  data/table.json  @param {string|null} [asked]
 * @returns {import('./textures.js').BallWear|null}
 */
export function ballWearFor(table, asked) {
  const cfg = table && table.ballWear;
  if (!cfg || !cfg.strengths) return null;
  const name = asked || cfg.use;
  const s = Object.prototype.hasOwnProperty.call(cfg.strengths, name) ? cfg.strengths[name] : null;
  return s && Array.isArray(s.ivory) ? { name, ...s } : null;
}
/** The test switch ?wear=subtle|medium|strong|off, or null. Never saved. */
function wearAsked() {
  try { return new URLSearchParams(location.search).get('wear'); } catch (e) { return null; }
}

/** The lamp: a long shade over the table with three bulbs, this high above the cloth (the 7, 8 and 9-foot tables). */
export const LAMP = { height: 1.0, spread: 0.32, colour: 0xffd3a0, intensity: 4.4, lightRadius: 0.09, bulbs: 3, cone: 1.05 };

/**
 * The lamp over a table of this size: data/table.json "lamps" (the size's own entry over "default"), else LAMP.
 * Item 42 stage 2: the 12-foot table hangs its lamp higher and brighter, so it is lit as evenly as the 9-foot one.
 * @param {Object} table  data/table.json  @param {string} size
 * @returns {typeof LAMP}
 */
export function lampFor(table, size) {
  const l = (table && table.lamps) || {};
  return { ...LAMP, ...(l.default || {}), ...(l[size] || {}) };
}
/** Where the bulbs hang along the table, as shares of its length: evenly from -spread to +spread. */
function bulbsOf(lamp) {
  const n = Math.max(1, Math.round(lamp.bulbs)), out = [];
  for (let i = 0; i < n; i++) out.push(n === 1 ? 0 : -lamp.spread + 2 * lamp.spread * i / (n - 1));
  return out;
}

/**
 * What the balls, the varnish and the brass reflect: a dark space, the long lamp shade glowing above, and the
 * lit cloth below (that is also the soft bounce light that tints the balls' undersides).
 */
function buildEnvironment(renderer, geom, feltHex, lamp) {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x050403);
  const keep = [];
  const add = (geo, colour, setup) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide })); setup(m); env.add(m); keep.push(geo, m.material); };
  const L = geom.length, y = lamp.height - 0.03;
  // the shade's open underside: a warm glow, brightest at the bulbs
  add(new THREE.PlaneGeometry(0.3, L * 0.78), new THREE.Color(1.0, 0.78, 0.52).multiplyScalar(2.2), m => { m.rotation.x = Math.PI / 2; m.position.y = y; });
  for (const z of bulbsOf(lamp)) {
    add(new THREE.CircleGeometry(0.075, 24), new THREE.Color(1.0, 0.84, 0.62).multiplyScalar(22), m => { m.rotation.x = Math.PI / 2; m.position.set(0, y - 0.005, z * L); });
  }
  // the shade's dark outside, catching a little light at its rim
  add(new THREE.BoxGeometry(0.36, 0.14, L * 0.82), new THREE.Color(0.035, 0.03, 0.022), m => { m.position.y = y + 0.075; });
  // the lit cloth below, the rails round it, then dark
  const fc = new THREE.Color(feltHex);
  add(new THREE.PlaneGeometry(geom.width, geom.length), fc.clone().multiplyScalar(0.55), m => { m.rotation.x = -Math.PI / 2; m.position.y = -0.03; });
  add(new THREE.PlaneGeometry(geom.outerHalfW * 2, geom.outerHalfL * 2), new THREE.Color(0.06, 0.03, 0.015), m => { m.rotation.x = -Math.PI / 2; m.position.y = -0.032; });
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0.015, 0.01, 30);
  pm.dispose();
  for (const k of keep) k.dispose();
  return rt;
}

/**
 * Item 123: the pixel ratio to draw a picture w by h CSS pixels at this quality: the screen's own, at most the quality's,
 * and on low no more pixels than maxPixels.
 * @param {{pixelRatio:number, maxPixels?:number}} q  @param {number} w  @param {number} h
 * @returns {number}
 */
export function pixelRatioFor(q, w, h) {
  let pr = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
  if (q.maxPixels && w * h * pr * pr > q.maxPixels) pr = Math.sqrt(q.maxPixels / (w * h));
  return pr;
}

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {import('../rules/types.js').TableGeometry} geom
 * @param {Object} table  data/table.json
 * @param {{cueLength:number, quality?:string, felt?:string, tableLook?:string, cueLook?:string, marks?:Object, ballCount?:number}} opts   marks: the tracks from play on the cloth (game view only).
 *        tableLook, cueLook (item 166): this player's table look and cue stick ('classic': today's); felt may be 'matching' (the look's own cloth)
 *        ballCount: how many balls (the cue ball included): 16, or 23 or 30 on the big table (item 42)
 */
export function createStage(renderer, geom, table, opts) {
  const R = geom.ballRadius || table.ball.radius;   // item 62: the game's ball size (the table is built for it)
  const scene = new THREE.Scene();
  const ballCount = opts.ballCount === 23 || opts.ballCount === 30 ? opts.ballCount : 16;
  const lamp = lampFor(table, geom.size);
  const occ = createOcclusion(ballCount);
  occ.uniforms.occLampR.value = lamp.lightRadius;
  let q = QUALITY[opts.quality] || QUALITY.high;
  let feltName = FELT_COLOURS[opts.felt] !== undefined || opts.felt === 'matching' ? opts.felt : 'green';
  // item 166: this player's table look and cue stick; the cue stick shown is their own on their shots, today's otherwise
  let tableLook = opts.tableLook || 'classic', cueLook = opts.cueLook || 'classic', cueOwn = true;
  /** The cloth colour now: the felt choice, or with 'matching' the table look's own cloth. */
  const feltHex = () => clothFor(feltName, tableLook);
  // items 52 and 55: this player's look for the balls, fitted to this game (the solids and stripes looks only with two kinds)
  let look = lookForGame(opts.look, ballCount);
  // item 79: how worn the balls look: this player's setting (in the look), else data/table.json ballWear.use; the test
  // switch ?wear= wins over both
  const asked = wearAsked();
  let wear = ballWearFor(table, asked || look.wear);

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(0x020101);
  renderer.shadowMap.enabled = false;   // shadows are worked out in the shaders (occlusion.js)

  // the bulbs in the long shade (data/table.json lamps)
  const lamps = [];
  for (const z of bulbsOf(lamp)) {
    const l = new THREE.SpotLight(lamp.colour, lamp.intensity, 0, lamp.cone, 1.0, 2);
    l.position.set(0, lamp.height, z * geom.length);
    l.target.position.set(0, 0, z * geom.length);
    scene.add(l, l.target); lamps.push(l);
  }

  let envRT = null;
  function setEnvironment() {
    if (envRT) envRT.dispose();
    envRT = buildEnvironment(renderer, geom, feltHex(), lamp);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.75;
  }

  /** @type {ReturnType<typeof buildTableModel>|null} */
  let tableModel = null;
  /** @type {THREE.Mesh[]} */
  let balls = [];
  /** @type {THREE.Group|null} */
  let cue = null;
  /** @type {THREE.Mesh|null} */
  let ghost = null;
  // each ball starts turned its own way, so the numbers do not all face the same direction (decoration only).
  // Test runs with ?wear= (item 79's pictures) turn them the same way every time, so pictures can be compared.
  const base = [], turn = asked ? makeRandom(5309) : Math.random;
  for (let id = 0; id < ballCount; id++) base.push(new THREE.Quaternion().setFromEuler(new THREE.Euler(turn() * 6.3, turn() * 6.3, turn() * 6.3)));

  function build() {
    const old = { tableModel, balls, cue, ghost };
    if (old.tableModel) { scene.remove(old.tableModel.group); old.tableModel.dispose(); }
    for (const b of old.balls) { scene.remove(b); b.material.dispose(); }
    if (old.cue) { scene.remove(old.cue); old.cue.userData.dispose(); }
    if (old.ghost) { scene.remove(old.ghost); old.ghost.material.dispose(); }
    const cv = renderer.domElement;
    renderer.setPixelRatio(pixelRatioFor(q, cv.clientWidth || 1, cv.clientHeight || 1));
    // item 78: the table's style, when one other than today's is loaded (view/tableStyle.js); else today's table
    const style = loadedTableStyle();
    tableModel = style
      ? buildStyledTableModel(geom, table, feltHex(), style, { quality: q, occlusion: occ, marks: opts.marks, look: tableLook })
      : buildTableModel(geom, table, feltHex(), { quality: q, occlusion: occ, marks: opts.marks });
    scene.add(tableModel.group);
    cue = buildCueModel(opts.cueLength, { quality: q });
    cue.visible = false;
    scene.add(cue);
    dressCue();
    buildBalls(old);
  }
  /**
   * The balls and the cue ball in hand, built again where the old ones were (a new quality, or item 79: a new wear,
   * which needs a new finish, not only a new picture).
   * @param {{balls:THREE.Mesh[], ghost:THREE.Mesh|null}} old  the ones to replace (already taken out of the scene)
   */
  function buildBalls(old) {
    balls = [];
    for (let id = 0; id < ballCount; id++) {
      const m = buildBallModel(id, R, { quality: q, occlusion: occ, look, wear });
      m.userData.base = base[id];
      if (old.balls[id]) { m.position.copy(old.balls[id].position); m.quaternion.copy(old.balls[id].quaternion); m.visible = old.balls[id].visible; }
      balls.push(m); scene.add(m);
    }
    ghost = buildBallModel(0, R, { quality: q, occlusion: occ, wear });
    ghost.material.transparent = true; ghost.material.opacity = 0.55; ghost.material.depthWrite = false;
    ghost.visible = old.ghost ? old.ghost.visible : false;
    if (old.ghost) { ghost.position.copy(old.ghost.position); ghost.quaternion.copy(old.ghost.quaternion); }
    scene.add(ghost);
    freeUnusedBallMaps(new Set(balls.map(b => b.userData.mapKey)));
  }
  /** Item 166: the cue stick's pictures: this player's design on their own shots, today's for everyone else. */
  function dressCue() {
    if (!cue) return;
    const id = cueOwn ? cueLook : 'classic';
    if (id === 'classic' && !cue.getObjectByName('cue').material.userData.own) return;   // today's cue stick, never dressed
    applyCueLook(cue, cueLookTextures(id, q.name, opts.cueLength, cue.userData.marks, cue.userData.radiusAt, q.anisotropy));
  }
  setEnvironment();
  build();

  return {
    scene, occ, lamps, lamp,
    get balls() { return balls; },
    get cue() { return cue; },
    get ghost() { return ghost; },
    get quality() { return q.name; },
    /** Item 78: the table's style in use ('old': today's table). */
    get tableStyle() { const s = loadedTableStyle(); return s ? s.name : 'old'; },
    /** Item 79: the worn look's strength in use ('off' when none). */
    get wear() { return wear ? wear.name : 'off'; },
    get felt() { return feltName; },
    /** Item 166: the table look, the player's cue stick, and the cue stick drawn now ('classic' on another player's turn). */
    get tableLook() { return tableModel && tableModel.look ? tableModel.look : tableLook; },
    get cueLook() { return cueLook; },
    get cueShown() { return cueOwn ? cueLook : 'classic'; },
    /** Test only (item 166): the sizes of the look's pictures now: the cloth, the rails' wood and the cue stick, [width, height]. */
    lookMaps() {
      const t = tableModel && tableModel.lookMaps ? tableModel.lookMaps() : {}, m = cue && cue.getObjectByName('cue').material.map;
      return { felt: t.felt || null, wood: t.wood || null, cue: m && m.image ? [m.image.width, m.image.height] : null };
    },
    /** Item 166: this player's table look, at once (its pictures swapped onto the table; a 'matching' cloth follows it). @param {string} id */
    setTableLook(id) {
      if (typeof id !== 'string' || id === tableLook) return;
      const before = feltHex();
      tableLook = id;
      if (tableModel.setLook) tableModel.setLook(id);
      if (feltHex() !== before) { tableModel.setFelt(feltHex()); setEnvironment(); }
    },
    /** Item 166: this player's cue stick, at once. @param {string} id */
    setCueLook(id) { if (typeof id !== 'string' || id === cueLook) return; cueLook = id; dressCue(); },
    /** Item 166: whether the cue stick now is this player's own (their design) or another player's (today's). @param {boolean} own */
    useOwnCue(own) { own = !!own; if (own === cueOwn) return; cueOwn = own; dressCue(); },
    /** @param {'low'|'medium'|'high'} name */
    setQuality(name) {
      const nq = QUALITY[name];
      if (!nq || nq === q) return;
      q = nq; build();
    },
    /** Item 88: a nudge shoves the chalk cubes in their holders (a table look that has them; drawing only). */
    nudgeChalk(dirX, dirZ) { if (tableModel && tableModel.nudgeChalk) tableModel.nudgeChalk(dirX, dirZ); },
    /** Item 88: moves the chalk cubes on by dt seconds. */
    stepChalk(dt) { if (tableModel && tableModel.stepChalk) tableModel.stepChalk(dt); },
    /** Test only: where the chalk cubes lie in their holders. */
    chalkInfo() { return tableModel && tableModel.chalkInfo ? tableModel.chalkInfo() : []; },
    /** @param {'green'|'blue'|'red'} name */
    setFelt(name) {
      if ((FELT_COLOURS[name] === undefined && name !== 'matching') || name === feltName) return;
      const before = feltHex();
      feltName = name;
      if (feltHex() === before) return;
      tableModel.setFelt(feltHex());
      setEnvironment();
    },
    /** Items 52 and 55: the balls' look, at once (each ball gets its new picture; nothing else is built again). */
    get look() { return look; },
    /** @param {import('./textures.js').BallLook|null} next  this player's look, before it is fitted to the game */
    setBallLook(next) {
      const nl = lookForGame(next, ballCount);
      if (JSON.stringify(nl) === JSON.stringify(look)) return;
      look = nl;
      // item 79: another wear builds the balls again (a new finish), where they are
      const nw = ballWearFor(table, asked || look.wear);
      if ((nw ? nw.name : 'off') !== (wear ? wear.name : 'off')) {
        wear = nw;
        const old = { balls, ghost };
        for (const b of old.balls) { scene.remove(b); b.material.dispose(); }
        if (old.ghost) { scene.remove(old.ghost); old.ghost.material.dispose(); }
        buildBalls(old);
        return;
      }
      for (let id = 0; id < balls.length; id++) {
        const { map, key } = ballMap(id, q, look, wear);
        const mat = /** @type {THREE.MeshStandardMaterial} */ (balls[id].material);
        mat.map = map;   // a picture for a picture: the same shader, nothing to build again
        balls[id].userData.mapKey = key;
      }
      freeUnusedBallMaps(new Set(balls.map(b => b.userData.mapKey)));
    },
    dispose() {
      if (tableModel) tableModel.dispose();
      for (const b of balls) b.material.dispose();
      if (cue) cue.userData.dispose();
      if (ghost) ghost.material.dispose();
      if (envRT) envRT.dispose();
      // the stored pictures stay, but this renderer's copies of them on the graphics card go (the next one uploads its own)
      freeModelGpuCopies(); freeStyleGpuCopies(); freeStyledGpuCopies(); freeLookGpuCopies(); freeCueLookGpuCopies();
    },
  };
}
