// Item 136 (Jon, 2026-12-03): "make our power meter have a real 3D look instead of how it is now. i'd like to see you
// make it look awesome." Item 142, the same night, after seeing it: "it looks like a 2D drawing still and take away
// its border and outline its too much", "make it a real 3D object", "put the measuring lines on the tube", "i like the
// design we have for the meter with the golden caps, take away the diamond on the top though".
// A real 3D power gauge, drawn with three.js into the flat gauge's own box (#power .gauge), so every layout rule that
// places and sizes that box still works. Drawing only: it reads the pull practice.js shows and never changes the game.
//
// - One object, no plate and no frame: an upright glass tube in polished gold end caps (turned like a ferrule; the
//   top cap closed with a low rounded boss), seen as a real object is: from a little above and turned a little, with
//   perspective, so the round tops of the caps and the curve of the tube show. A soft shadow under it on the felt.
// - Lit as a real object: the gold reflects the room of view/foil.js (and a key light from the upper left); the glass
//   and the gold fill catch two tall studio lights (worked out from the real reflection off a cylinder, so the bright
//   streak runs down the left side and moves round the curve correctly), the right side falls into shade.
// - The glass has thickness: smoked, darker toward its edges (the thick wall bends the light), a thin bright line at
//   each outer edge and a fainter one where the inner wall is, a bright lip where the glass goes into each cap, and a
//   soft dark shade (contact shadow) on the glass and the fill right by the caps.
// - The measuring lines are engraved in the glass and wrap round the front of the tube (their curve shows its
//   roundness): every tenth, longer at the quarters. Gold over the empty tube, dark over the gold fill.
// - The fill: molten gold, a liquid cylinder inside the glass, deep amber low down and bright gold higher up, lit and
//   round, with a rounded (convex, as molten metal) bright surface at its top. It rises exactly with the pull (no lag:
//   the level is never smoothed). A warm glow at the surface lights the inside of the tube above it and a little round
//   the tube; only the glow is smoothed. While the power changes the fill shimmers slowly and the light drifts over the
//   gold; held still, the picture stands still.
// - When the shot is fired (fired()) the fill drains smoothly and quickly and the gauge fades, though the table has
//   already hidden #power for the roll.
// - Its own small see-through WebGL canvas inside .gauge (one for the page's life, kept between tables), a little wider
//   than the box (data: bleed), drawn only while it shows and only when something changed (the pull, the size, the glow
//   settling, the drain): nothing at all when hidden or still. Its shaders are built in the background as the table
//   opens (view/warmShaders.js).
// - The DOM gauge stays (#power, #powerFill: the layout and the checks read them); the class g3d on #power hides only
//   its flat look (hud.css). The word "Power" stays DOM text. If WebGL cannot start, the flat gauge simply stays.
// Numbers: data/controls.json power3d. enabled false: none of this is made, the flat gauge exactly as before.
import * as THREE from '../lib/three.module.min.js';
import { foilMaterial, foilEnvironment } from './foil.js';
import { warmShaders } from './warmShaders.js';

/** The page's one renderer for the gauge (kept between tables, so no WebGL context is made twice). */
/** @type {{canvas:HTMLCanvasElement, renderer:THREE.WebGLRenderer, env:THREE.WebGLRenderTarget|null, size?:{w:number, h:number, pr:number}}|null} */
let kept = null;   // (and size: the drawing buffer's size and sharpness as last set)

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const D2R = Math.PI / 180;

// ---------------------------------------------------------------- shader parts shared by the glass and the fill
// The view (camera) space: x right, y up, the camera looking down -z. The two tall studio lights, seen in a reflection:
// R is the reflected view direction; a tall strip light at the side angle `at` (radians round from the viewer, minus
// to the left) is seen where R points at it. Mirror-like surfaces (the glass, the liquid gold) show it as a crisp
// streak down the cylinder, in the right place for its curve.
const STUDIO = `
  uniform vec3 keyDir;                 // toward the key light (view space)
  uniform vec4 strip1, strip2, soft;   // (side angle, width, strength, -)
  float stripLight(vec3 R, vec4 s) {
    float az = atan(R.x, R.z);
    float up = smoothstep(-0.98, -0.6, R.y) * (1.0 - smoothstep(0.75, 0.98, R.y));
    float d = (az - s.x) / s.y;                                     // (never pow() of a negative number: undefined in GLSL)
    return s.z * exp(-d * d) * up;
  }
  float studio(vec3 R) { return stripLight(R, strip1) + stripLight(R, strip2) + stripLight(R, soft); }
`;

const VERT = `
  varying vec3 vN, vV, vP;
  void main() {
    vP = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;

/**
 * The gold caps' lathe with a darker band (vertex colours) where the glass goes in: the contact shadow.
 * @param {number[][]} pts  [radius, height] from the outer end
 * @param {number} dark  how dark at the glass (0 to 1)
 * @param {number} glassY  the height where the glass goes in
 * @param {number} reach  how far the shade reaches, px
 */
function capGeometry(pts, dark, glassY, reach) {
  const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 48);
  const P = g.attributes.position, col = [];
  for (let i = 0; i < P.count; i++) {
    const d = Math.abs(P.getY(i) - glassY), k = 1 - dark * Math.exp(-d / reach);
    col.push(k, k, k);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/**
 * @param {{root:HTMLElement, cfg:Object, quality?:string}} o
 *   root: #power (its .gauge is the box the gauge is drawn into, its .plbl the word "Power"). cfg: data/controls.json power3d.
 */
export function createPowerGauge3d(o) {
  const { root, cfg } = o;
  const box = /** @type {HTMLElement} */ (root.querySelector('.gauge'));
  const label = /** @type {HTMLElement|null} */ (root.querySelector('.plbl'));
  let quality = o.quality || 'high';
  const B = cfg.bleed, T = cfg.tube, G = cfg.glow, F = cfg.fill, GL = cfg.glass, GO = cfg.gold, TK = cfg.ticks, LT = cfg.light, V = cfg.view;

  // ---------------------------------------------------------------- the canvas, laid over .gauge with a margin round it
  let canvas = kept ? kept.canvas : /** @type {HTMLCanvasElement} */ (document.createElement('canvas'));
  canvas.className = 'g3d';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = `position:absolute;left:${-B.side}px;top:${-B.top}px;width:calc(100% + ${2 * B.side}px);height:calc(100% + ${B.top + B.bottom}px);`
    + 'pointer-events:none;opacity:0;';
  if (canvas.parentNode !== box) box.appendChild(canvas);

  /** @type {THREE.WebGLRenderer|null} */
  let renderer = kept ? kept.renderer : null;
  let failed = false, ready = false, warmStage = 0, warmMs = 0, gone = false;
  // the graphics card took the gauge's canvas away (a driver reset): the flat gauge comes back for this table, and the
  // next table makes a new canvas
  const onLost = () => {
    failed = true; root.classList.remove('g3d'); canvas.style.display = 'none';
    if (label) { label.style.visibility = ''; label.style.opacity = ''; }
    if (kept && kept.canvas === canvas) kept = null;
  };
  canvas.addEventListener('webglcontextlost', onLost);
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(15, 1, 1, 10000);
  const model = new THREE.Group();          // the gauge itself, turned a little (view.turnDeg)
  scene.add(model);
  // the key light from the upper left, in front (it moves with the camera: a studio light)
  const key = new THREE.DirectionalLight(0xfff0dc, LT.key);
  const ambient = new THREE.AmbientLight(0xffe8d0, LT.ambient);
  scene.add(key, ambient, cam);
  key.position.set(...LT.keyDir); cam.add(key); key.target = cam;   // placed in the camera's frame (see size())

  // ---------------------------------------------------------------- the materials (made once; the shapes are made for each size)
  const foil = foilMaterial();
  foil.side = THREE.FrontSide;
  foil.toneMapped = false;                                   // no film curve: it greys gold (view/foil.js)
  foil.vertexColors = true;                                  // the contact shade where the glass goes in
  const gold = foil.color.clone();
  const bossGold = foil.clone();
  bossGold.vertexColors = false;
  /** The gold's numbers from the data. */
  function setGold() {
    foil.roughness = GO.roughness; foil.envMapIntensity = GO.intensity; foil.color.copy(gold).multiplyScalar(GO.colour);
    bossGold.roughness = GO.bossRoughness; bossGold.envMapIntensity = GO.intensity; bossGold.color.copy(gold).multiplyScalar(GO.colour);
  }
  setGold();
  const lightUniforms = () => ({
    keyDir: { value: new THREE.Vector3(...LT.keyDir).normalize() },
    strip1: { value: new THREE.Vector4(LT.strip1[0] * D2R, LT.strip1[1] * D2R, LT.strip1[2], 0) },
    strip2: { value: new THREE.Vector4(LT.strip2[0] * D2R, LT.strip2[1] * D2R, LT.strip2[2], 0) },
    soft: { value: new THREE.Vector4(LT.soft[0] * D2R, LT.soft[1] * D2R, LT.soft[2], 0) },
  });

  // the inside of the tube (its back wall and its floor, seen through the glass): smoked dark, darker by the caps,
  // lit warm just above the fill as the power grows
  const inside = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { surf: { value: 0 }, glow: { value: 0 }, L: { value: 100 }, col: { value: new THREE.Vector3(...cfg.inside.colour) }, lit: { value: cfg.inside.lit },
      ao: { value: GL.ao }, aoReach: { value: GL.aoReach } },
    vertexShader: VERT,
    fragmentShader: `uniform float surf, glow, lit, L, ao, aoReach; uniform vec3 col; varying vec3 vN, vV, vP;
      void main() {
        float f = abs(dot(normalize(vN), normalize(vV)));          // the back wall straight behind is lit, its sides darker
        vec3 c = col * (0.45 + 0.75 * f);
        float above = vP.y - surf;
        c += glow * lit * vec3(1.0, 0.55, 0.16) * exp(-max(above, 0.0) / 16.0) * step(0.0, above) * (0.35 + 0.65 * f);
        float end = min(vP.y, L - vP.y);
        c *= 1.0 - ao * exp(-max(end, 0.0) / aoReach);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const floorMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(...cfg.inside.colour).multiplyScalar(0.5) });

  // the molten gold's side: deep amber low down to bright gold high up, lit and round (a liquid mirror catches the
  // studio lights as streaks), slow bands moving through it while it changes, warm near its surface as the power grows
  const fillMat = new THREE.ShaderMaterial({
    uniforms: { level: { value: 0 }, L: { value: 100 }, clock: { value: 0 }, glow: { value: 0 }, shimmer: { value: F.shimmer },
      deep: { value: new THREE.Vector3(...F.deep) }, mid: { value: new THREE.Vector3(...F.mid) }, high: { value: new THREE.Vector3(...F.high) },
      surface: { value: new THREE.Vector3(...F.surface) }, band: { value: F.band }, shine: { value: F.shine }, ao: { value: GL.ao }, aoReach: { value: GL.aoReach },
      ...lightUniforms() },
    vertexShader: VERT,
    fragmentShader: `uniform float level, L, clock, glow, shimmer, band, shine, ao, aoReach; uniform vec3 deep, mid, high, surface; varying vec3 vN, vV, vP;
      ${STUDIO}
      void main() {
        vec3 N = normalize(vN), Vv = normalize(vV);
        float y = vP.y * level * L, under = level * L - y;         // px above the tube's floor; px under the surface
        float h = y / L;                                            // height in the tube, 0 to 1
        vec3 c = mix(deep, mid, smoothstep(0.0, 0.45, h));
        c = mix(c, high, smoothstep(0.35, 1.0, h) * 0.8);
        float nv = max(dot(N, Vv), 0.0);
        float dif = max(dot(N, keyDir), 0.0);
        c *= 0.14 + 0.95 * dif + 0.22 * nv;                          // round: lit from the left, shade to the right
        float s = sin(y * 0.33 - clock * 2.1 + vP.x * 0.9) * sin(y * 0.105 + clock * 1.3);
        c *= 1.0 + shimmer * s;
        vec3 R = reflect(-Vv, N);
        c += shine * studio(R) * vec3(1.0, 0.9, 0.7) * (0.5 + 0.5 * smoothstep(0.0, 0.5, h + 0.2));
        c += glow * vec3(1.0, 0.62, 0.2) * 0.25 * exp(-under / (L * 0.22));
        c = mix(c, surface, exp(-under * under / (band * band)) * 0.75);   // the bright rim of the surface
        c *= 1.0 - ao * exp(-max(y, 0.0) / aoReach);                // the shade by the bottom cap
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  // its surface, rounded up a little (molten metal), seen from a little above: bright, the key light's spot on it
  const surfMat = new THREE.ShaderMaterial({
    uniforms: { surface: { value: new THREE.Vector3(...F.surface) }, mid: { value: new THREE.Vector3(...F.high) }, shine: { value: F.shine }, ...lightUniforms() },
    vertexShader: VERT,
    fragmentShader: `uniform vec3 surface, mid; uniform float shine; varying vec3 vN, vV, vP;
      ${STUDIO}
      void main() {
        vec3 N = normalize(vN), Vv = normalize(vV);
        float dif = max(dot(N, keyDir), 0.0);
        vec3 c = mix(mid * 0.8, surface, 0.35 + 0.65 * dif);
        vec3 H = normalize(keyDir + Vv);
        c += vec3(1.0, 0.95, 0.85) * pow(max(dot(N, H), 0.0), 40.0) * 0.8;
        c += shine * 0.5 * studio(reflect(-Vv, N)) * vec3(1.0, 0.92, 0.75);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });

  // the glass in front (premultiplied: the colour is added, the alpha darkens what is behind): smoked, darker toward
  // its edges (the thick wall), a bright line at each outer edge and a fainter one at the inner wall, the studio
  // lights' streaks, a bright lip where the glass goes into each cap and a shade right by the caps, and the engraved
  // measuring lines wrapping round its front (gold over the empty tube, dark over the fill)
  const glassMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, premultipliedAlpha: true,
    uniforms: { L: { value: 100 }, rad: { value: 10 }, wall: { value: 1.2 }, surf: { value: 0 },
      smoke: { value: GL.smoke }, edgeDark: { value: GL.edgeDark }, rim: { value: GL.rim }, innerLine: { value: GL.innerLine }, refl: { value: GL.reflect },
      lip: { value: GL.lip }, ao: { value: GL.ao }, aoReach: { value: GL.aoReach },
      tickAt: { value: TK.centreDeg * D2R }, tenth: { value: new THREE.Vector2(TK.tenthDeg * D2R, TK.tenthPx) }, quarter: { value: new THREE.Vector2(TK.quarterDeg * D2R, TK.quarterPx) },
      tickGold: { value: new THREE.Vector3(...TK.gold) }, tickDark: { value: new THREE.Vector3(...TK.dark) }, tickDarkA: { value: TK.darkAlpha }, cut: { value: TK.cut },
      ...lightUniforms() },
    vertexShader: VERT,
    fragmentShader: `uniform float L, rad, wall, surf, smoke, edgeDark, rim, innerLine, refl, lip, ao, aoReach, tickDarkA, cut, tickAt;
      uniform vec2 tenth, quarter; uniform vec3 tickGold, tickDark; varying vec3 vN, vV, vP;
      ${STUDIO}
      /** One engraved line: 1 on it (soft over one screen pixel), its width w px, round the tube from angle a0 for +-span. */
      float line(float dy, float w, float ang, float span, float aa) {
        float across = 1.0 - smoothstep(w * 0.5 - aa * 0.5, w * 0.5 + aa * 0.5, abs(dy));
        float along = 1.0 - smoothstep(span - 0.12, span, abs(ang));
        return across * along;
      }
      void main() {
        vec3 N = normalize(vN), Vv = normalize(vV);
        float nv = clamp(dot(N, Vv), 0.0, 1.0), side = sqrt(1.0 - nv * nv);   // 0 facing you, 1 at the outline
        float a = smoke + edgeDark * pow(side, 3.0);                // darker toward the edges: the thick wall
        vec3 c = vec3(0.0);
        c += rim * vec3(1.0, 0.95, 0.86) * smoothstep(0.93, 0.995, side) * (0.35 + max(dot(N, keyDir), 0.0));   // the outer edge catching light
        float k = (rad - wall) / rad;                                                   // where the inner wall shows
        c += innerLine * vec3(1.0, 0.93, 0.8) * exp(-(side - k) * (side - k) / 0.0012) * (0.4 + 0.6 * max(dot(N, keyDir), 0.0));
        vec3 R = reflect(-Vv, N);
        float fres = 0.25 + 0.75 * pow(1.0 - nv, 3.0);
        c += refl * studio(R) * vec3(1.0, 0.97, 0.92) * (0.55 + 0.45 * fres);
        // by the caps: a soft shade on the glass, then a thin bright lip where it goes in
        float end = min(vP.y, L - vP.y);
        a += ao * exp(-max(end, 0.0) / aoReach) * (1.0 - a);
        c += lip * vec3(1.0, 0.92, 0.75) * exp(-pow(max(end, 0.0) / 0.9, 2.0)) * (0.3 + 0.7 * nv);
        // the measuring lines: every tenth, longer at the quarters, round the front of the tube
        float ang = atan(vP.x, vP.z) - tickAt;
        float aa = max(fwidth(vP.y), 0.35);
        float u = vP.y / L;
        float mT = floor(u * 10.0 + 0.5), mQ = floor(u * 4.0 + 0.5);
        float lT = (mT >= 1.0 && mT <= 9.0) ? line(vP.y - mT * 0.1 * L, tenth.y, ang, tenth.x, aa) : 0.0;
        float lQ = (mQ >= 1.0 && mQ <= 3.0) ? line(vP.y - mQ * 0.25 * L, quarter.y, ang, quarter.x, aa) : 0.0;
        float t = max(lT, lQ);
        // the cut's lower edge in shadow (engraved): a faint dark line just under each line
        float sT = (mT >= 1.0 && mT <= 9.0) ? line(vP.y - mT * 0.1 * L + tenth.y * 0.5 + 0.6, 1.0, ang, tenth.x, aa) : 0.0;
        float sQ = (mQ >= 1.0 && mQ <= 3.0) ? line(vP.y - mQ * 0.25 * L + quarter.y * 0.5 + 0.6, 1.0, ang, quarter.x, aa) : 0.0;
        float sh = max(sT, sQ) * (1.0 - t) * cut;
        bool over = vP.y < surf;                                     // over the fill: dark; over the empty tube: gold
        float lit = 0.45 + 0.75 * max(dot(N, keyDir), 0.0) + 0.5 * stripLight(R, strip1);
        vec3 tc = over ? tickDark : tickGold * lit;
        float ta = over ? tickDarkA : 1.0;
        c = mix(c, tc, t * ta) ; a = mix(a, 1.0, t * ta);
        a = mix(a, 1.0, sh * (over ? 0.0 : 0.6));
        c *= 1.0 - sh * (over ? 0.0 : 0.6);
        gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
      }`,
  });

  // the glow round the surface: a soft warm light just round the tube at the fill's surface (only that: no frame)
  const glowMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, premultipliedAlpha: true,
    uniforms: { amt: { value: 0 }, sx: { value: 14 }, sy: { value: 20 }, col: { value: new THREE.Vector3(...G.colour) }, halo: { value: G.halo } },
    vertexShader: `varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float amt, sx, sy, halo; uniform vec3 col; varying vec2 vP;
      void main() {
        vec2 d = vec2(vP.x / sx, vP.y / sy);
        float k = amt * exp(-dot(d, d));
        gl_FragColor = vec4(col * k, k * halo);
      }`,
  });

  // the soft shadow under the gauge on the felt
  const shadowMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { halfS: { value: new THREE.Vector2(14, 100) }, rad: { value: 12 }, blur: { value: cfg.shadow.blur }, opacity: { value: cfg.shadow.opacity } },
    vertexShader: `varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec2 halfS; uniform float rad, blur, opacity; varying vec2 vP;
      float rr(vec2 p, vec2 h, float r) { vec2 q = abs(p) - h + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
      void main() { float d = rr(vP, halfS, rad); float a = 1.0 - smoothstep(-blur * 0.7, blur, d); gl_FragColor = vec4(0.0, 0.0, 0.0, a * a * opacity); }`,
  });

  const mats = [foil, bossGold, inside, floorMat, fillMat, surfMat, glassMat, glowMat, shadowMat];

  // ---------------------------------------------------------------- the shapes, for a box of W x H CSS px
  /** @type {THREE.BufferGeometry[]} */
  let geos = [];
  let W = 0, H = 0, cw = 0, ch = 0;
  let yB = 0, L = 1, rT = 10, rF = 8;                        // the tube: its inside's floor, length, glass and fill radii
  /** @type {THREE.Mesh} */ let fill, surf, glowMesh, shadow;
  /**
   * Builds the gauge for a box of w x h CSS px (the middle of the box at 0, y up, one unit a CSS px, the tube's axis
   * at x 0, z 0).
   * @param {number} w @param {number} h
   */
  function build(w, h) {
    for (const g of geos) g.dispose();
    geos = [];
    model.clear();
    if (shadow) scene.remove(shadow);
    if (glowMesh) scene.remove(glowMesh);
    W = w; H = h;
    const add = (geo, mat, x = 0, y = 0, z = 0, parent = model) => { geos.push(geo); const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
    const hh = H / 2;
    const capH = Math.max(5, Math.min(T.capHeight, Math.round(H * T.capShare)));
    // the tube keeps its slim shape in a shorter box (a small window): no wider than heightShare of the height
    rT = Math.max(5, Math.round(Math.min(W * T.share, H * T.heightShare) * 2) / 2); rF = rT - T.wall - T.gap;
    yB = -hh + T.pad + capH; L = Math.max(1, H - 2 * (T.pad + capH));
    // the soft shadow on the felt (in the picture's own plane, behind the gauge)
    const sb = cfg.shadow.blur, r0 = rT + T.capOver;
    shadow = add(new THREE.PlaneGeometry(2 * r0 + 4 * sb, H + 4 * sb), shadowMat, cfg.shadow.dx, -cfg.shadow.drop, -r0 - 4, scene);
    shadow.renderOrder = -2;
    shadowMat.uniforms.halfS.value.set(r0 - 1, hh - T.pad - 1); shadowMat.uniforms.rad.value = r0 - 1;
    // the inside of the tube (back wall and floor), the fill and its rounded surface, the glass
    const inG = new THREE.CylinderGeometry(rT - T.wall, rT - T.wall, L, 48, 1, true); inG.translate(0, L / 2, 0);
    add(inG, inside, 0, yB, 0);
    inside.uniforms.L.value = L;
    const flG = new THREE.CircleGeometry(rT - T.wall, 40); flG.rotateX(-Math.PI / 2);
    add(flG, floorMat, 0, yB + 0.05, 0);
    const fG = new THREE.CylinderGeometry(rF, rF, 1, 48, 1, true); fG.translate(0, 0.5, 0);
    fill = add(fG, fillMat, 0, yB, 0);
    fillMat.uniforms.L.value = L; fillMat.uniforms.aoReach.value = GL.aoReach;
    // the surface: a disc rounded up by `dome` px in the middle, down to the level at the glass
    const sG = new THREE.CircleGeometry(rF, 40, 0, Math.PI * 2); sG.rotateX(-Math.PI / 2);
    { const P = sG.attributes.position, dome = Math.min(F.dome, rF * 0.4);
      for (let i = 0; i < P.count; i++) { const q = Math.min(1, Math.hypot(P.getX(i), P.getZ(i)) / rF); P.setY(i, dome * (1 - q * q)); }
      sG.computeVertexNormals(); }
    surf = add(sG, surfMat, 0, yB, 0);
    const gG = new THREE.CylinderGeometry(rT, rT, L, 64, 1, true); gG.translate(0, L / 2, 0);
    const glass = add(gG, glassMat, 0, yB, 0);
    glass.renderOrder = 2;
    glassMat.uniforms.L.value = L; glassMat.uniforms.rad.value = rT; glassMat.uniforms.wall.value = T.wall;
    glassMat.uniforms.cut.value = TK.cut * smooth(TK.cutFrom, TK.cutFull, H);   // a small gauge: plain lines (the cuts' shade would crowd them)
    // the gold end caps (turned like a ferrule: a rounded foot, a waist, a bead, a collar where the glass goes in)
    /** @type {number[][]} */
    const prof = [[0, 0], [r0 - 1.0, 0], [r0 - 0.15, 0.55], [r0, 1.3], [r0 - 0.2, 2.0], [r0 - 0.8, 2.5],
      [r0 - 0.8, capH - 2.6], [r0 - 0.1, capH - 1.9], [r0 - 0.1, capH - 1.2], [r0 - 0.7, capH - 0.7], [rT + 0.35, capH - 0.4], [rT + 0.35, capH + 0.6]];
    add(capGeometry(prof, T.capShade, capH, T.capShadeReach), foil, 0, yB - capH, 0);
    const top = prof.map(([r, y]) => [r, capH - y]).reverse();
    add(capGeometry(top, T.capShade, 0, T.capShadeReach), foil, 0, yB + L, 0);
    // the top closed with a low rounded boss (where the diamond was)
    const br = Math.min(T.boss, r0 * 0.55), bh = T.bossRise;
    /** @type {number[][]} */
    const bp = [];
    for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI / 2; bp.push([br * Math.cos(a), bh * Math.sin(a)]); }
    const bossG = new THREE.LatheGeometry(bp.map(([r, y]) => new THREE.Vector2(r, y)), 40);
    add(bossG, bossGold, 0, yB + L + capH - 0.01, 0);
    // the glow at the surface (a camera-facing card, moved with the level)
    glowMesh = add(new THREE.PlaneGeometry(2 * (rT + G.reach), 2 * G.height + 20), glowMat, 0, 0, 0, scene);
    glowMesh.renderOrder = 3;
    glowMat.uniforms.sx.value = rT + G.reach * 0.35; glowMat.uniforms.sy.value = G.height;
    // turned a little, so the lines' curve and the light round the tube show
    model.rotation.y = V.turnDeg * D2R;
  }

  /** How many times sharper than CSS pixels it is drawn (the screen's own, at least the data's for the quality). */
  function pixelRatio() { return Math.min(3, Math.max(window.devicePixelRatio || 1, (cfg.pixelRatio && cfg.pixelRatio[quality]) || 2)); }
  /**
   * The canvas's drawing buffer for a canvas of w x h CSS px drawn pr times sharper. It only ever grows (and is made
   * again only for a new sharpness): remaking a WebGL canvas's buffer can wait for the graphics card for 60+ ms (seen
   * on the table's second picture in a 1280 x 720 window). A buffer taller or wider than the canvas simply holds the
   * picture at a little more sharpness that way; the camera keeps the canvas's own shape (size()).
   */
  function setBuffer(w, h, pr) {
    const old = kept.size, bw = old && old.pr === pr ? Math.max(w, old.w) : w, bh = old && old.pr === pr ? Math.max(h, old.h) : h;
    if (old && old.w === bw && old.h === bh && old.pr === pr) return;
    kept.size = { w: bw, h: bh, pr };
    renderer.setDrawingBufferSize(bw, bh, pr);
  }
  /** The canvas's size in CSS px, the camera to fit (from a little above, with perspective), the drawing size. */
  function size() {
    cw = W + 2 * B.side; ch = H + B.top + B.bottom;
    const pr = pixelRatio();
    // (the drawing buffer only when its size really changes: setting a WebGL canvas's size, even to the same, makes a
    // new buffer, and that can wait for the graphics card for tens of milliseconds)
    if (renderer) setBuffer(cw, ch, pr);
    const D = V.perspective * ch, cy = (B.top - B.bottom) / 2, p = V.downDeg * D2R;
    cam.fov = 2 * Math.atan(ch / 2 / D) / D2R; cam.aspect = cw / ch;
    cam.near = Math.max(1, D - 300); cam.far = D + 300;   // short windows: never so near that it clips the gauge
    cam.position.set(0, cy + D * Math.sin(p), D * Math.cos(p)); cam.lookAt(0, cy, 0); cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    // the studio lights are fixed to the camera: the key light's direction in view space for the shaders
    const kd = new THREE.Vector3(...LT.keyDir).normalize();
    for (const m of [fillMat, surfMat, glassMat]) m.uniforms.keyDir.value.copy(kd);
    // the shadow card faces the camera
    if (shadow) shadow.quaternion.copy(cam.quaternion);
    if (glowMesh) glowMesh.quaternion.copy(cam.quaternion);
  }

  // ---------------------------------------------------------------- what is shown
  let level = 0;            // the fill now, 0 to 1 (exactly the pull while it shows)
  let glow = 0;             // the glow, smoothed toward the level
  let clock = 0;            // the shimmer's clock: runs only while something moves
  let shownWas = false, drawnLevel = -1, drawnGlow = -1, dirty = true;
  let drain = null;         // { from, t } while the fill drains after a shot
  let fade = 0;             // seconds left of the fade after the drain
  let draws = 0, frames = 0;
  let boxW = 0, boxH = 0;
  let shownEver = false;    // the gauge has shown on this table (before the 3D one was ready, the flat one showed)
  let fadeIn = 0;           // seconds left of the 3D gauge fading in over the flat one (when the flat one showed first)
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { dirty = true; }) : null;
  if (ro) ro.observe(box);

  /**
   * The start (the times are kept for info): the renderer and the gold's room at once, while the table opens (a new
   * WebGL canvas can take a moment to start: then, not in the middle of the rack's show); then, on the table's second
   * picture, the shapes and the shaders (built by the graphics card in the background; warmStage 2 when done).
   */
  const warmTimes = [];
  const warmSteps = [
    () => {
      if (renderer) return;
      // no multisampling (its buffer is the slow part to make): drawn 2 to 3 times sharper instead (data: pixelRatio),
      // which smooths the edges as well
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
      renderer.setClearColor(0x000000, 0);
      renderer.toneMapping = THREE.NoToneMapping;
      kept = { canvas, renderer, env: null };
      // the drawing buffer at the box's size now, while the table opens (see size())
      measure(); setBuffer((boxW || 34) + 2 * B.side, (boxH || 200) + B.top + B.bottom, pixelRatio());
    },
    () => { if (!kept.env) kept.env = foilEnvironment(renderer); },
    () => {
      for (const m of [foil, bossGold]) m.envMap = kept.env.texture;
      measure(); build(boxW || 34, boxH || 200); size();
      warmStage = 1;
      warmShaders(renderer, scene, cam, () => gone, () => { warmStage = 2; });
    },
  ];
  let warmStep = 0;
  /** The next piece of the start. */
  function warmNext() {
    const t0 = performance.now();
    try { warmSteps[warmStep++](); } catch (e) {
      failed = true; root.classList.remove('g3d'); canvas.style.display = 'none';
      return;
    }
    const ms = performance.now() - t0;
    warmTimes.push(Math.round(ms)); warmMs += ms;
  }
  warmNext(); if (!failed) warmNext();
  function measure() { boxW = Math.round(box.offsetWidth) || 0; boxH = Math.round(box.offsetHeight) || 0; }

  /** Draws the gauge as it stands now. */
  function draw() {
    if (!renderer) return;
    const top = yB + level * L, on = level * L > 0.4;
    fill.visible = surf.visible = on;
    fill.scale.y = Math.max(1e-3, level * L);
    surf.position.y = top;
    fillMat.uniforms.level.value = level; fillMat.uniforms.clock.value = clock; fillMat.uniforms.glow.value = glow;
    inside.uniforms.surf.value = on ? level * L : -1e3; inside.uniforms.glow.value = glow;
    glassMat.uniforms.surf.value = on ? level * L : -1e3;
    glowMat.uniforms.amt.value = on ? G.strength * Math.pow(glow, G.curve) : 0;
    glowMesh.position.y = top;
    // the light drifts over the gold as the power changes
    foil.envMapRotation.set(GO.tiltDeg * D2R, (GO.turnDeg + GO.drift * level) * D2R, 0);
    bossGold.envMapRotation.set(GO.bossTiltDeg * D2R, foil.envMapRotation.y, 0);
    renderer.render(scene, cam);
    draws++;
    drawnLevel = level; drawnGlow = glow; dirty = false;
  }

  /**
   * Each frame, after the table has set the flat gauge.
   * @param {number} dt  seconds
   * @param {number} pull  the pull shown now, 0 to 1
   * @param {boolean} shown  the gauge shows now (#power visible: this player's own aim)
   */
  function frame(dt, pull, shown) {
    frames++;
    dt = Math.max(0, Math.min(0.1, dt || 0));
    if (failed || gone) return;
    if (warmStage === 0) { if (frames >= 2) warmNext(); if (failed) return; }
    if (shown) shownEver = true;
    if (warmStage === 1) return;
    if (!ready) {
      ready = true; dirty = true;
      // ready before the gauge first shows (as usual: the table opens with the rack): the 3D gauge at once; else it
      // fades in over the flat one, which then goes
      if (shownEver) fadeIn = cfg.fadeInSec; else root.classList.add('g3d');
      if (!shown) { const t0 = performance.now(); draw(); warmTimes.push(Math.round(performance.now() - t0)); }   // the first drawing (uploads) now, unseen
    }
    if (fadeIn > 0 && (fadeIn -= dt) <= 0) { fadeIn = 0; root.classList.add('g3d'); }
    const p = Math.max(0, Math.min(1, pull || 0));
    // the drain after a shot: smooth and quick; a new pull above it takes over
    if (drain) {
      drain.t += dt;
      const k = smooth(0, 1, drain.t / cfg.drainSec);
      level = drain.from * (1 - k);
      if (shown && p > level) { drain = null; level = p; }
      else if (drain.t >= cfg.drainSec) { drain = null; level = 0; fade = shown ? 0 : cfg.fadeSec; }
    } else level = shown ? p : (fade > 0 ? 0 : level);
    if (fade > 0) { fade = shown ? 0 : Math.max(0, fade - dt); }
    const visible = shown || !!drain || fade > 0;
    // the canvas shows with the gauge; while it drains or fades after the shot it outlives #power's hiding (and so
    // does the word "Power")
    const after = !shown && visible;
    const vis = after ? 'visible' : '';
    if (canvas.style.visibility !== vis) { canvas.style.visibility = vis; if (label) label.style.visibility = vis; }
    const op = (after && fade > 0 && !drain ? fade / cfg.fadeSec : 1) * (fadeIn > 0 ? smooth(0, 1, 1 - fadeIn / cfg.fadeInSec) : 1);
    const ops = op >= 1 ? '' : op.toFixed(3);
    if (canvas.style.opacity !== ops) canvas.style.opacity = ops;
    if (label) { const lo = after && fade > 0 && !drain ? ops : ''; if (label.style.opacity !== lo) label.style.opacity = lo; }
    if (!visible) { shownWas = false; glow = level = 0; return; }   // hidden: nothing drawn, nothing measured
    if (!shownWas) { dirty = true; shownWas = true; }
    // the size of the box (when the layout changed it)
    if (dirty) {
      const w0 = boxW, h0 = boxH; measure();
      if (boxW > 0 && boxH > 0 && (boxW !== W || boxH !== H || w0 !== boxW || h0 !== boxH)) { build(boxW, boxH); size(); }
    }
    // the glow follows the level smoothly; the level itself never waits
    const target = level;
    glow += (target - glow) * (1 - Math.exp(-dt * G.rate));
    if (Math.abs(target - glow) < 0.002) glow = target;
    const moving = level !== drawnLevel || glow !== drawnGlow;
    if (moving) clock += dt;
    if (moving || dirty) draw();
  }

  /** The shot was fired with the fill at this pull: it drains smoothly and quickly. @param {number} pull */
  function fired(pull) {
    const from = Math.max(level, Math.max(0, Math.min(1, pull || 0)));
    if (from > 0.002 && ready) drain = { from, t: 0 };
  }

  return {
    frame,
    fired,
    /** Picture quality (the drawing's sharpness). @param {string} q */
    setQuality(q) { quality = q; if (renderer && W) { size(); dirty = true; } },
    /** Test only: milliseconds for one drawing of the gauge, waited out on the graphics card. @param {number} n */
    time(n) {
      if (!renderer || !ready) return null;
      const g = renderer.getContext(), px = new Uint8Array(4), sync = () => g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
      const k = Math.max(1, n | 0);
      draw(); sync();
      const t0 = performance.now();
      for (let i = 0; i < k; i++) draw();
      sync();
      return (performance.now() - t0) / k;
    },
    /** For window.GAME.debug. */
    info() {
      return { enabled: true, failed, ready, warmMs: Math.round(warmMs), warmTimes: warmTimes.slice(), level: +level.toFixed(4), glow: +glow.toFixed(4), draining: !!drain, fade: +fade.toFixed(3),
        draws, box: [W, H], canvas: [cw, ch], drawn: renderer ? [renderer.domElement.width, renderer.domElement.height] : null,
        pixelRatio: renderer ? renderer.getPixelRatio() : null, tube: { radius: rT, length: L, bottom: yB }, visible: canvas.style.visibility || 'inherit', opacity: canvas.style.opacity || '1' };
    },
    /** The table closed: the gauge hidden, its shapes freed (the canvas and its renderer kept for the next table). */
    dispose() {
      gone = true;
      canvas.removeEventListener('webglcontextlost', onLost);
      if (ro) ro.disconnect();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      model.clear();
      if (shadow) scene.remove(shadow);
      if (glowMesh) scene.remove(glowMesh);
      canvas.style.visibility = ''; canvas.style.opacity = '0';
      if (label) { label.style.visibility = ''; label.style.opacity = ''; }
      if (renderer && ready) { renderer.setClearColor(0x000000, 0); renderer.clear(); }
      root.classList.remove('g3d');
    },
  };
}
