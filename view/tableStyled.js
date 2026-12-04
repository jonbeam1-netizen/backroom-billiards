// Item 78: the table in a style (data/table-styles.json), here the "Classic bar table". Built by its own function that
// needs no game state (build rule 11), from the same measurements the rules use (build rule 7): the cloth, the cushion
// noses, the pocket holes and the jaws are made exactly as in view/models.js buildTableModel; only the wood, the cloth's
// finish, the metal, the liners, the sights and the trim round them change. The style's surface pictures were baked
// in Blender (tools/blender/bake_classic.py) and are loaded by view/tableStyle.js before the first picture.
import * as THREE from '../lib/three.module.min.js';
import { QUALITY, freeGpuCopies, mergeGeometries, heightShade, arc, bedOutline, revolve, patchFeltMarks } from './models.js';
import { makeNoise, segDist, makeRandom, radialTexture } from './textures.js';
import { styleTextures } from './tableStyle.js';
import { tableLookDef, lookTextures, drawFeltDesign, hasFeltDesign, feltDesignSize } from './tableLooks.js';
import { roundedCushion, pocketParts } from './pocketParts.js';

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const toLin = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toSRGB = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const linColour = rgb => new THREE.Color(toLin(rgb[0] / 255), toLin(rgb[1] / 255), toLin(rgb[2] / 255));

// pictures made from the table's shape, once per table size and picture quality
const cache = new Map();
function cached(key, make) { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); }
/** Frees the card's copies of the stored table pictures (models.js freeGpuCopies); called when a stage closes. */
export function freeStyledGpuCopies() { freeGpuCopies(cache); }

// ---------------------------------------------------------------- the cloth of the bed

/**
 * The bed's cloth as four fields over the whole bed (rail edge to rail edge), the same layout as models.js's felt:
 * R brightness (contact shading at the cushions and holes, soft cloudiness, the faint brushing of the nap), G wear
 * (the lanes balls roll along most), B the spot stickers, A the fresh cloth along the cushions. No pixel noise: the
 * fine grain comes from the repeating cloth picture, so nothing here can shimmer from above.
 * Pixel (i, j) is world x = -outerHalfW + (i + .5) / W * 2 outerHalfW, z = outerHalfL - (j + .5) / H * 2 outerHalfL.
 * @param {import('../rules/types.js').TableGeometry} geom  @param {number} W  @param {{mottle:number}} f
 */
function feltFields(geom, W, f) {
  const H = W * 2, ox = geom.outerHalfW, oz = geom.outerHalfL, R = geom.ballRadius || 0.028575;
  const data = new Uint8Array(W * H * 4);
  const n1 = makeNoise(11, 64), n2 = makeNoise(23, 64), n3 = makeNoise(37, 64), nb = makeNoise(53, 128, 32), ns = makeNoise(61, 128, 32);
  const noses = geom.cushions.filter(c => c.kind === 'nose'), jaws = geom.cushions.filter(c => c.kind === 'jaw');
  for (let j = 0; j < H; j++) {
    const z = oz - (j + 0.5) / H * 2 * oz;
    for (let i = 0; i < W; i++) {
      const x = -ox + (i + 0.5) / W * 2 * ox;
      // soft cloudiness, and the nap brushed along the table (long faint streaks)
      let b = 1 + (n1(x * 3.2 + 20, z * 3.2 + 20) - 0.5) * 1.2 * f.mottle + (n2(x * 14 + 5, z * 14 + 5) - 0.5) * 0.8 * f.mottle
        + (nb(x * 40 + 9, z * 5 + 9) - 0.5) * 0.5 * f.mottle;
      // contact shading where the cloth runs under a cushion, and into each hole
      let ao = 1;
      for (const c of noses) {
        const d = segDist(x, z, c.ax, c.az, c.bx, c.bz), side = (x - c.ax) * c.nx + (z - c.az) * c.nz;
        // behind the nose line the cloth is dark only under the cushion itself: not past its end, on the shelf in front
        // of a pocket, where it drew a hard dark wedge from each cushion tip (Jon: "should flow into the pocket")
        const cl = Math.hypot(c.bx - c.ax, c.bz - c.az), cu = ((x - c.ax) * (c.bx - c.ax) + (z - c.az) * (c.bz - c.az)) / cl;
        const under = cu >= 0 && cu <= cl;
        if (d < 0.05) ao *= 1 - (side > 0 ? 0.42 * Math.exp(-d / 0.007) + 0.08 * Math.exp(-d / 0.03) : under ? 0.5 : 0.3 * Math.exp(-d / 0.006));
      }
      for (const c of jaws) {
        const d = segDist(x, z, c.ax, c.az, c.bx, c.bz);
        if (d < 0.03) ao *= 1 - 0.3 * Math.exp(-d / 0.006);
      }
      for (const p of geom.pockets) {
        const d = Math.hypot(x - p.x, z - p.z) - p.r;
        if (d < 0.05) ao *= 1 - 0.6 * Math.exp(-Math.max(0, d) / 0.011);   // the cloth darkens as it rolls over the slate's edge
      }
      b *= ao;
      // wear: where the cue ball is put down and the break is played, the rack, the lane between, the pocket mouths,
      // and the line a ball rolls along each cushion; streaky along the nap
      const streak = ns(x * 30 + 2, z * 3 + 2);
      let wear = 0.6 * Math.exp(-((x * x) / 0.02 + ((z - geom.lineZ) ** 2) / 0.04));
      wear += 0.65 * Math.exp(-((x * x) / 0.02 + ((z - geom.rackZ + 0.06) ** 2) / 0.035));
      wear += 0.22 * Math.exp(-(x * x) / 0.05) * smooth(-geom.halfL, geom.rackZ, z) * (1 - smooth(geom.lineZ, geom.halfL, z));
      for (const p of geom.pockets) wear += 0.4 * Math.exp(-((x - p.x) ** 2 + (z - p.z) ** 2) / 0.014);
      const edge = Math.min(geom.halfW - Math.abs(x), geom.halfL - Math.abs(z));
      if (edge > 0) wear += 0.25 * Math.exp(-((edge - R) ** 2) / 0.00025);
      wear *= (0.45 + 1.0 * n3(x * 9 + 3, z * 9 + 3)) * (0.75 + 0.5 * streak);
      // the fresh cloth: a hand's width along the cushions, past the ball's line, where balls seldom roll
      const fresh = edge <= 0 ? 1 : smooth(0.0, R * 2.2, edge) * Math.exp(-Math.max(0, edge - R * 2.2) / 0.07) * (1 - clamp01(wear));
      // the spot stickers: the foot spot (where the rack's front ball sits) and the head spot
      const fs = Math.hypot(x, z - geom.rackZ), hs = Math.hypot(x, z - geom.lineZ);
      const spot = Math.max(clamp01((0.0062 - fs) / 0.0007 + 0.5), clamp01((0.0045 - hs) / 0.0007 + 0.5) * 0.9);
      const o = (j * W + i) * 4;
      data[o] = Math.round(clamp01(b / 1.5) * 255);
      data[o + 1] = Math.round(clamp01(wear) * 255);
      data[o + 2] = Math.round(spot * 255);
      data[o + 3] = Math.round(clamp01(fresh) * 255);
    }
  }
  return { data, W, H };
}

/**
 * The bed's colour picture for one felt colour, from feltFields: worn lanes lighter and a little greyer, the fresh cloth
 * by the cushions a little darker and richer. The felt colour is only a tint: the same fields serve every colour.
 * @param {{data:Uint8Array, W:number, H:number}} fields  @param {number} hex  @param {Object} f  @param {HTMLCanvasElement} [canvas]
 */
function paintFelt(fields, hex, f, canvas) {
  const { data, W, H } = fields;
  const c = canvas || document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), out = img.data;
  const base = [toLin(((hex >> 16) & 255) / 255), toLin(((hex >> 8) & 255) / 255), toLin((hex & 255) / 255)];
  const luma = base[0] * 0.2126 + base[1] * 0.7152 + base[2] * 0.0722;
  const spotC = [toLin(0.85), toLin(0.83), toLin(0.77)];
  const lut = new Uint8Array(4096); for (let i = 0; i < 4096; i++) lut[i] = Math.round(toSRGB(i / 4095) * 255);
  for (let j = 0; j < H; j++) {
    const row = (H - 1 - j) * W;   // the canvas's top row is the far end (texture v = 1)
    for (let i = 0; i < W; i++) {
      const o = (j * W + i) * 4, p = (row + i) * 4;
      const b = data[o] / 255 * 1.5 * 0.98, w = data[o + 1] / 255 * f.wear, s = data[o + 2] / 255, e = data[o + 3] / 255 * f.edge;
      for (let ch = 0; ch < 3; ch++) {
        let v = base[ch];
        v += (luma - v) * w * 1.6;          // worn: greyer
        v *= 1 + w * 2.6;                  // and lighter
        v += (v - luma) * e * 0.6;         // fresh: richer
        v *= 1 - e;                        // and darker
        v *= b;
        v += (spotC[ch] - v) * s;
        out[p + ch] = lut[Math.max(0, Math.min(4095, Math.round(v * 4095)))];
      }
      out[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * The cloth's fine colour variation (the A of the cloth picture, see tableStyle.js), laid twice at two sizes and turned
 * a quarter, so its repeat never shows; multiplies the cloth's colour. Uses the material's map coordinates (vMapUv).
 */
function patchFeltDetail(m, tex, scale, amt, mix2, steep = 1) {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey();
  const u = { feltVar: { value: tex }, feltVarScale: { value: scale }, feltVarAmt: { value: amt }, feltMix2: { value: mix2 }, feltSteep: { value: steep } };
  m.onBeforeCompile = (shader, r) => {
    before.call(m, shader, r);
    Object.assign(shader.uniforms, u);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D feltVar;\nuniform vec2 feltVarScale;\nuniform float feltVarAmt;\nuniform float feltMix2;\nuniform float feltSteep;')
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    vec2 fvUv = vMapUv * feltVarScale;
    float fv = texture2D( feltVar, fvUv ).a + texture2D( feltVar, vec2( fvUv.y, - fvUv.x ) * feltMix2 + vec2( 0.37, 0.61 ) ).a;
    diffuseColor.rgb *= 1.0 + ( fv - 1.0 ) * feltVarAmt;
  }`)
      // on cloth that stands upright (a cushion's end face, the face under its nose) the lamp grazes the weave and it
      // read as a coarse, rough material: there the weave shades only feltSteep as strongly as on the flat cloth
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    vec3 fUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
    float fFlat = smoothstep( 0.2, 0.8, dot( nonPerturbedNormal, fUp ) );
    normal = normalize( mix( nonPerturbedNormal, normal, mix( feltSteep, 1.0, fFlat ) ) );
  }`);
  };
  m.customProgramCacheKey = () => key + 'FV';
  m.needsUpdate = true;
}

// ---------------------------------------------------------------- shapes

/**
 * Extrude a flat outline (world x, z points) upward between y0 and y1, every edge rounded with radius r, the outline
 * itself kept where it is (the rounding cuts into the edge instead of growing the shape).
 */
function roundSlab(pts, y0, y1, r, segs = 5, curveSegs = 8, rUp = r, holes = []) {
  // rUp: the rounding's height, when it is not round (a broad, low shoulder). holes: outlines cut right through.
  // no point twice in a row (nor the first again at the end): a doubled point can make the cap's triangles go wrong
  const clean = list => list.filter((p, i) => { const q = list[(i + 1) % list.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
  // With a hole in it, a long straight edge is given points every few centimetres: with none, the cap's triangles ran
  // as metre-long slivers from a far corner, and one lay across the hole (the wood Jon saw over the chalk cup).
  const dense = list => !holes.length ? list : list.flatMap((p, i) => { const q = list[(i + 1) % list.length], n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.03);
    return Array.from({ length: n }, (_, k) => [p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]); });
  const shape = new THREE.Shape(dense(clean(pts)).map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const h of holes) shape.holes.push(new THREE.Path(clean(h).map(([x, z]) => new THREE.Vector2(x, -z))));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0 - 2 * rUp, bevelEnabled: true, bevelThickness: rUp, bevelSize: r, bevelOffset: -r, bevelSegments: segs, curveSegments: curveSegs });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0 + rUp, 0);
  return geo;
}

/**
 * A moulding: the profile [[out, y], ...] swept round a closed outline of (x, z) points, `out` metres outward from it.
 * u runs along the outline (metres / uLen), v down the profile (metres / vLen + v0).
 */
function sweep(outline, profile, uLen, vLen, v0) {
  const n = outline.length, m = profile.length, pos = [], uv = [], idx = [];
  // outward direction at each outline point (the outline is convex and round the table's middle)
  const dirs = outline.map((p, i) => {
    const a = outline[(i - 1 + n) % n], b = outline[(i + 1) % n];
    let dx = b[1] - a[1], dz = -(b[0] - a[0]);
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    if (dx * p[0] + dz * p[1] < 0) { dx = -dx; dz = -dz; }
    return [dx, dz];
  });
  const vAt = [0]; for (let k = 1; k < m; k++) vAt.push(vAt[k - 1] + Math.hypot(profile[k][0] - profile[k - 1][0], profile[k][1] - profile[k - 1][1]));
  let along = 0;
  for (let i = 0; i <= n; i++) {
    const p = outline[i % n], d = dirs[i % n];
    if (i) along += Math.hypot(p[0] - outline[i - 1][0], p[1] - outline[i - 1][1]);
    for (let k = 0; k < m; k++) {
      pos.push(p[0] + d[0] * profile[k][0], profile[k][1], p[1] + d[1] * profile[k][0]);
      uv.push(along / uLen, v0 + vAt[k] / vLen);
    }
  }
  for (let i = 0; i < n; i++) for (let k = 0; k < m - 1; k++) {
    const a = i * m + k, b = (i + 1) * m + k;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/** Planar texture coordinates for metal: tops from above, sides wrapped round, `tile` metres a repeat. */
function metalUV(g, tile) {
  const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
  for (let i = 0; i < P.count; i++) {
    if (Math.abs(N.getY(i)) > 0.5) U.setXY(i, P.getX(i) / tile, P.getZ(i) / tile);
    else U.setXY(i, (P.getX(i) + P.getZ(i)) / tile, P.getY(i) / tile);
  }
  return g;
}

// ---------------------------------------------------------------- the table

/**
 * The pocket net's picture: knotted strings in a diamond pattern on a dark ground. Tileable.
 * @param {{string:number[], ground:number[], cells:number, thick:number}} N  colours in sRGB, cells across the picture,
 *        the string's thickness as a share of a cell
 * @returns {THREE.CanvasTexture}
 */
function netTexture(N) {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d'), cell = S / N.cells;
  x.fillStyle = 'rgb(' + N.ground.join(',') + ')'; x.fillRect(0, 0, S, S);
  x.lineCap = 'round';
  const stroke = (w, col) => {
    x.lineWidth = w; x.strokeStyle = col;
    for (let k = -N.cells; k <= N.cells * 2; k++) {
      x.beginPath(); x.moveTo(k * cell, 0); x.lineTo(k * cell + S, S); x.stroke();
      x.beginPath(); x.moveTo(k * cell + S, 0); x.lineTo(k * cell, S); x.stroke();
    }
  };
  const [r, g, b] = N.string;
  stroke(cell * N.thick * 1.5, 'rgba(0,0,0,0.55)');                                  // a soft shadow under the string
  stroke(cell * N.thick, 'rgb(' + Math.round(r * 0.72) + ',' + Math.round(g * 0.72) + ',' + Math.round(b * 0.72) + ')');
  stroke(cell * N.thick * 0.5, 'rgb(' + r + ',' + g + ',' + b + ')');               // the string's lit middle
  // the knots where strings cross
  x.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
  for (let i = 0; i <= N.cells * 2; i++) for (let j = 0; j <= N.cells * 2; j++) {
    if ((i + j) % 2) continue;
    x.beginPath(); x.arc(i * cell / 2, j * cell / 2, cell * N.thick * 0.75, 0, Math.PI * 2); x.fill();
  }
  return new THREE.CanvasTexture(c);
}

/** A rounded rectangle (a stadium when r is half its width) as points [x, z] round (0, 0): len along z, wid along x. */
function stadiumPts(len, wid, r, seg = 6) {
  const hx = wid / 2, hz = len / 2, rr = Math.max(0.0005, Math.min(r, hx, hz)), pts = [];
  const corner = (cx, cz, a0) => { for (let i = 0; i <= seg; i++) { const a = a0 + i / seg * Math.PI / 2; pts.push([cx + rr * Math.cos(a), cz + rr * Math.sin(a)]); } };
  corner(hx - rr, hz - rr, 0); corner(-hx + rr, hz - rr, Math.PI / 2); corner(-hx + rr, -hz + rr, Math.PI); corner(hx - rr, -hz + rr, Math.PI * 1.5);
  return pts;
}

const rgb = (c, k = 1) => 'rgb(' + c.map(v => Math.round(Math.max(0, Math.min(255, v * k)))).join(',') + ')';

/**
 * The worn bottoms of the chalk cups, one cup beside the next: dulled brass, scratched where chalk cubes were dragged
 * and dropped, a ring where one stood for long, chalk dust in the corners. Each cup from its own seed.
 */
function chalkFloorTexture(K, cups) {
  const W = 256, c = document.createElement('canvas'); c.width = W * cups.length; c.height = W * 2;
  const x = c.getContext('2d');
  cups.forEach((cup, n) => {
    const r = makeRandom(900 + cup.seed * 7), x0 = n * W, H = W * 2;
    x.save(); x.beginPath(); x.rect(x0, 0, W, H); x.clip();
    const g = x.createLinearGradient(x0, 0, x0 + W, H);
    g.addColorStop(0, rgb(K.floor, 0.95)); g.addColorStop(0.5, rgb(K.floor, 1.12)); g.addColorStop(1, rgb(K.floor, 0.9));
    x.fillStyle = g; x.fillRect(x0, 0, W, H);
    // dull tarnished clouds
    for (let i = 0; i < 26; i++) {
      const cx = x0 + r() * W, cy = r() * H, rad = 20 + r() * 60, gg = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
      const dk = r() < 0.6; gg.addColorStop(0, dk ? 'rgba(40,26,10,' + (0.1 + r() * 0.16) + ')' : 'rgba(255,225,150,' + (0.05 + r() * 0.08) + ')'); gg.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gg; x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    // scratches: many fine, a few deep; mostly along the cup, where a cube is slid in and out
    const lines = 70 + Math.floor(cup.scratches * 160);
    for (let i = 0; i < lines; i++) {
      const deep = r() < 0.12, a = (r() - 0.5) * (r() < 0.75 ? 0.5 : 3) + Math.PI / 2, len = (deep ? 40 : 14) + r() * (deep ? 120 : 60);
      const cx = x0 + r() * W, cy = r() * H;
      x.strokeStyle = r() < 0.55 ? 'rgba(255,236,170,' + (deep ? 0.5 : 0.22 + r() * 0.2) + ')' : 'rgba(30,18,6,' + (deep ? 0.45 : 0.18 + r() * 0.18) + ')';
      x.lineWidth = deep ? 1.2 + r() : 0.6 + r() * 0.5;
      x.beginPath(); x.moveTo(cx - Math.cos(a) * len / 2, cy - Math.sin(a) * len / 2);
      x.quadraticCurveTo(cx + (r() - 0.5) * 10, cy + (r() - 0.5) * 10, cx + Math.cos(a) * len / 2, cy + Math.sin(a) * len / 2); x.stroke();
    }
    // where the chalk stands: a worn brighter square with a dark edge of packed dust, and dust smeared round it
    const px = x0 + W * (0.5 + cup.chalkAt[0] / cup.width * 0.92), py = H * (0.5 + cup.chalkAt[1] / cup.length * 0.92);
    const dust = [K.colour[0], K.colour[1], K.colour[2]];
    for (let i = 0; i < 16 + Math.floor(cup.worn * 30); i++) {
      const cx = px + (r() - 0.5) * W * 0.9, cy = py + (r() - 0.5) * H * 0.5, rad = 6 + r() * 26, gg = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
      gg.addColorStop(0, 'rgba(' + dust.join(',') + ',' + (0.1 + r() * 0.22) + ')'); gg.addColorStop(1, 'rgba(' + dust.join(',') + ',0)');
      x.fillStyle = gg; x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    x.restore();
  });
  return new THREE.CanvasTexture(c);
}

/**
 * A smooth skin over loops of points [x, y, z] (each loop the same number of points, one after the next down a shape):
 * the cup's brass. Faces the way that looks up out of the cup.
 */
function loft(loops) {
  const m = loops[0].length, pos = [], idx = [];
  for (const L of loops) for (const p of L) pos.push(p[0], p[1], p[2]);
  for (let k = 0; k + 1 < loops.length; k++) for (let i = 0; i < m; i++) {
    const j = (i + 1) % m, A = k * m + i, B = k * m + j, C = (k + 1) * m + j, D = (k + 1) * m + i;
    idx.push(A, D, B, B, D, C);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // the flattest ring of faces must look up: if it looks down, turn every face round
  let ySum = 0; const N = g.attributes.normal;
  for (let i = 0; i < N.count; i++) ySum += N.getY(i);
  if (ySum < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
  return g.toNonIndexed();
}

/**
 * One cube of chalk for a holder: its top carved into the dish a cue tip wears (a real hollow, deeper and wider the
 * more it is used), its edges crumbled, then stood or laid in the cup the way this holder's entry says.
 * Its picture is one row of the chalk atlas: four side tiles (the wrapper painted on), one tile of bare chalk and one of the wrapper's folded underside.
 * @param {Object} c   the holder (cube, worn, turn, lying, tilt, chalkAt, seed, x, z, i)
 * @param {number} rows  holders in the atlas
 * @param {number} yFloor  the cup's bottom
 */
function chalkCube(c, rows, yFloor) {
  const a = c.cube, h0 = a * (1 - 0.34 * c.worn), R = a * (0.36 + 0.11 * c.worn), D = a * (0.1 + 0.26 * c.worn), G = 16;
  const r = makeRandom(500 + c.seed * 31);
  const yAt = [];
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
    const x = (i / G - 0.5) * a, z = (j / G - 0.5) * a, rad = Math.hypot(x, z);
    let y = h0 - (rad < R ? D * Math.pow(Math.cos(rad / R * Math.PI / 2), 1.25) : 0);
    const edge = Math.min(i, j, G - i, G - j);
    if (edge === 0) y -= a * (0.012 + 0.05 * c.worn) * r();                       // the rim, crumbled
    else if (edge === 1) y -= a * 0.012 * c.worn * r();
    if ((i === 0 || i === G) && (j === 0 || j === G)) y -= a * (0.03 + 0.1 * c.worn) * r();   // the corners, knocked off
    yAt.push(y);
  }
  const U = (tile, u, v) => [(tile + u) / 6, (c.i + v) / rows];
  const pos = [], uv = [], tri = (P, Q, S, tp, tq, ts) => { pos.push(...P, ...Q, ...S); uv.push(...tp, ...tq, ...ts); };
  const top = (i, j) => [(i / G - 0.5) * a, yAt[j * (G + 1) + i], (j / G - 0.5) * a];
  // the top (tile 4: bare chalk)
  const topGeo = (() => {
    const p = [], t = [], ix = [];
    for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) { p.push(...top(i, j)); t.push(...U(4, i / G, j / G)); }
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const A = j * (G + 1) + i, B = A + 1, C = A + G + 1, E = C + 1; ix.push(A, C, B, B, C, E); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2)); g.setIndex(ix);
    g.computeVertexNormals();
    return g.toNonIndexed();
  })();
  // the four sides (tiles 0 to 3), following the crumbled rim; v runs up the cube as it was when new
  const sides = [[(k) => [k, 0], 0], [(k) => [G, k], 1], [(k) => [G - k, G], 2], [(k) => [0, G - k], 3]];
  for (const [at, tile] of sides) for (let k = 0; k < G; k++) {
    const [i0, j0] = at(k), [i1, j1] = at(k + 1), T0 = top(i0, j0), T1 = top(i1, j1), B0 = [T0[0], 0, T0[2]], B1 = [T1[0], 0, T1[2]];
    const u0 = k / G, u1 = (k + 1) / G;
    tri(T0, T1, B0, U(tile, u0, T0[1] / a), U(tile, u1, T1[1] / a), U(tile, u0, 0));
    tri(T1, B1, B0, U(tile, u1, T1[1] / a), U(tile, u1, 0), U(tile, u0, 0));
  }
  // the bottom (tile 5: the wrapper's folded underside)
  { const h = a / 2, P = [[-h, 0, -h], [h, 0, -h], [h, 0, h], [-h, 0, h]], t = [U(5, 0, 0), U(5, 1, 0), U(5, 1, 1), U(5, 0, 1)]; tri(P[0], P[1], P[2], t[0], t[1], t[2]); tri(P[0], P[2], P[3], t[0], t[2], t[3]); }
  const sideGeo = new THREE.BufferGeometry();
  sideGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); sideGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  sideGeo.computeVertexNormals();
  // the sides must face out: check the first face against its place, and turn all round if not
  { const N = sideGeo.attributes.normal, P = sideGeo.attributes.position; if (N.getZ(0) * P.getZ(0) + N.getX(0) * P.getX(0) < 0) { const A = P.array, V = sideGeo.attributes.uv.array;
      for (let i = 0; i < A.length; i += 9) for (let k = 0; k < 3; k++) { const t = A[i + 3 + k]; A[i + 3 + k] = A[i + 6 + k]; A[i + 6 + k] = t; }
      for (let i = 0; i < V.length; i += 6) for (let k = 0; k < 2; k++) { const t = V[i + 2 + k]; V[i + 2 + k] = V[i + 4 + k]; V[i + 4 + k] = t; }
      sideGeo.computeVertexNormals(); } }
  const g = mergeGeometries([topGeo, sideGeo]);
  // stood or laid in the cup
  g.translate(0, -h0 / 2, 0);                                  // about its own middle
  if (c.lying) g.rotateZ(Math.PI / 2);
  if (c.tilt) g.rotateX(c.tilt * Math.PI / 180);
  if (c.lean) g.rotateZ(c.lean * Math.PI / 180);
  g.rotateY(c.turn * Math.PI / 180);
  g.computeBoundingBox();
  g.translate(c.x + c.chalkAt[0], yFloor - g.boundingBox.min.y + 0.0002, c.z + c.chalkAt[1]);
  return g;
}

/**
 * The chalks' picture, a row for each holder: four side tiles with the paper wrapper painted on (our own plain
 * design: a coloured paper, two thin gold lines, a small gold diamond), thin, its top edge torn and ragged, ripped
 * down in places, rubbed through at the cube's corners, dusted with chalk; then one tile of bare powdery chalk.
 */
function chalkAtlas(K, cups) {
  const T = 128, W = T * 6, c = document.createElement('canvas'); c.width = W; c.height = T * cups.length;
  const x = c.getContext('2d');
  cups.forEach(cup => {
    const r = makeRandom(300 + cup.seed * 13), yB = c.height - cup.i * T, Y = v => yB - v * T;   // v: 0 at the cube's foot, 1 at its top when new
    x.save(); x.beginPath(); x.rect(0, yB - T, W, T); x.clip();
    // bare chalk everywhere first
    x.fillStyle = rgb(K.colour); x.fillRect(0, yB - T, W, T);
    for (let i = 0; i < 5200; i++) { x.fillStyle = r() < 0.5 ? 'rgba(255,255,255,' + r() * 0.08 + ')' : 'rgba(0,0,0,' + r() * 0.1 + ')'; x.fillRect(r() * W, yB - r() * T, 1 + r() * 2, 1 + r() * 2); }
    // the top tile: the dish is real, here only the packed, slightly darker and smoother middle and a few turning marks
    { const cx = T * 4.5, cy = yB - T / 2, rad = T * (0.36 + 0.11 * cup.worn), g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, 'rgba(0,0,0,' + (0.1 + 0.14 * cup.worn) + ')'); g.addColorStop(0.8, 'rgba(0,0,0,' + (0.05 + 0.08 * cup.worn) + ')'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.beginPath(); x.arc(cx, cy, rad, 0, Math.PI * 2); x.fill();
      x.strokeStyle = 'rgba(255,255,255,0.09)'; x.lineWidth = 1;
      for (let i = 0; i < 9; i++) { x.beginPath(); x.arc(cx + (r() - 0.5) * 4, cy + (r() - 0.5) * 4, rad * (0.2 + r() * 0.75), r() * 6, r() * 6 + 1 + r() * 2); x.stroke(); } }
    // the paper: a band round the four sides, its top edge torn
    const SW = T * 4, hp = (1 - 0.34 * cup.worn) * (0.9 - 0.14 * cup.worn), edge = [];
    let jag = 0;
    for (let px = 0; px <= SW; px += 3) { jag += (r() - 0.5) * 0.03; jag *= 0.9; edge.push(hp + jag + (r() - 0.5) * 0.012); }
    const rips = 3 + Math.floor(cup.worn * 8 + r() * 2);
    for (let k = 0; k < rips; k++) {            // rips: a V torn down from the edge, some nearly to the foot
      const at = Math.floor(r() * edge.length), wide = 3 + Math.floor(r() * (5 + cup.worn * 9)), deep = (0.1 + r() * (0.25 + 0.4 * cup.worn)) * hp;
      for (let i = -wide; i <= wide; i++) { const q = (at + i + edge.length) % edge.length; edge[q] = Math.min(edge[q], hp - deep * (1 - Math.abs(i) / (wide + 1)) + (r() - 0.5) * 0.02); }
    }
    for (let i = 0; i < edge.length; i++) edge[i] = Math.max(0.05, edge[i]);
    const paperPath = () => { x.beginPath(); x.moveTo(0, Y(0)); edge.forEach((v, i) => x.lineTo(i * 3, Y(v))); x.lineTo(SW, Y(0)); x.closePath(); };
    paperPath(); x.fillStyle = rgb(K.paper); x.fill();
    x.save(); paperPath(); x.clip();
    for (let i = 0; i < 2600; i++) { x.fillStyle = r() < 0.5 ? 'rgba(255,255,255,' + r() * 0.06 + ')' : 'rgba(0,0,0,' + r() * 0.12 + ')'; x.fillRect(r() * SW, yB - r() * T, 1 + r() * 3, 1); }
    // the print: two thin gold lines round the cube and a small diamond on each face
    x.strokeStyle = rgb(K.gilt); x.lineWidth = 2.2; x.beginPath(); x.moveTo(0, Y(0.1)); x.lineTo(SW, Y(0.1)); x.stroke();
    x.lineWidth = 1.2; x.beginPath(); x.moveTo(0, Y(0.15)); x.lineTo(SW, Y(0.15)); x.stroke();
    x.fillStyle = rgb(K.gilt);
    for (let f = 0; f < 4; f++) { const cx = f * T + T / 2, cy = Y(0.36), dw = T * 0.09, dh = T * 0.13; x.beginPath(); x.moveTo(cx, cy - dh); x.lineTo(cx + dw, cy); x.lineTo(cx, cy + dh); x.lineTo(cx - dw, cy); x.closePath(); x.fill(); }
    // creases, and the paper rubbed pale at the cube's four corners
    x.strokeStyle = 'rgba(0,0,0,0.22)'; x.lineWidth = 1;
    for (let i = 0; i < 10 + cup.worn * 16; i++) { const px = r() * SW, py = Y(r() * hp); x.beginPath(); x.moveTo(px, py); x.lineTo(px + (r() - 0.5) * 30, py + (r() - 0.5) * 24); x.stroke(); }
    for (let f = 0; f <= 4; f++) { const g = x.createLinearGradient(f * T - 7, 0, f * T + 7, 0); g.addColorStop(0, 'rgba(255,240,220,0)'); g.addColorStop(0.5, 'rgba(255,240,220,' + (0.25 + 0.3 * cup.worn) + ')'); g.addColorStop(1, 'rgba(255,240,220,0)'); x.fillStyle = g; x.fillRect(f * T - 7, yB - T, 14, T); }
    // patches where the paper is worn right through to the chalk, a pale torn edge round each
    for (let i = 0; i < Math.floor(cup.worn * 7); i++) { const px = r() * SW, py = Y(r() * hp * 0.9), n = 7 + Math.floor(r() * 4), rad = 3 + r() * (4 + 9 * cup.worn);
      x.beginPath(); for (let k = 0; k < n; k++) { const an = k / n * Math.PI * 2, rr = rad * (0.55 + r() * 0.8); k ? x.lineTo(px + Math.cos(an) * rr * 1.5, py + Math.sin(an) * rr) : x.moveTo(px + rr * 1.5, py); } x.closePath();
      x.fillStyle = rgb(K.colour, 0.94); x.fill(); x.strokeStyle = 'rgba(250,236,214,0.8)'; x.lineWidth = 1.2; x.stroke(); }
    // chalk dust on the paper
    for (let i = 0; i < 26 + cup.worn * 50; i++) { const px = r() * SW, py = Y(r() * hp), rad = 4 + r() * 16, g = x.createRadialGradient(px, py, 0, px, py, rad); g.addColorStop(0, 'rgba(' + K.colour.join(',') + ',' + (0.16 + r() * 0.3) + ')'); g.addColorStop(1, 'rgba(' + K.colour.join(',') + ',0)'); x.fillStyle = g; x.fillRect(px - rad, py - rad, rad * 2, rad * 2); }
    x.restore();
    // the torn edge: the paper's pale fibre showing along it
    x.strokeStyle = 'rgba(250,236,214,0.75)'; x.lineWidth = 1.4; x.beginPath(); edge.forEach((v, i) => (i ? x.lineTo(i * 3, Y(v)) : x.moveTo(0, Y(v)))); x.stroke();
    // the underside (tile 5): the wrapper folded over like an envelope, four flaps meeting off-centre, the last one
    // stuck down with a small round gold seal; scuffed pale where the cube is slid about, chalk dust in the folds
    { const x0 = T * 5, y0 = yB - T, mx = x0 + T * (0.5 + (r() - 0.5) * 0.12), my = y0 + T * (0.5 + (r() - 0.5) * 0.12);
      x.save(); x.beginPath(); x.rect(x0, y0, T, T); x.clip();
      x.fillStyle = rgb(K.paper); x.fillRect(x0, y0, T, T);
      const cs = [[x0, y0], [x0 + T, y0], [x0 + T, y0 + T], [x0, y0 + T]];
      for (let f = 0; f < 4; f++) {                       // each flap a slightly different shade
        const p = cs[f], q = cs[(f + 1) % 4];
        x.beginPath(); x.moveTo(p[0], p[1]); x.lineTo(q[0], q[1]); x.lineTo(mx, my); x.closePath();
        x.fillStyle = rgb(K.paper, 0.86 + f * 0.07); x.fill();
      }
      for (let f = 0; f < 4; f++) { const p = cs[f];
        x.strokeStyle = 'rgba(0,0,0,0.42)'; x.lineWidth = 2.4; x.beginPath(); x.moveTo(p[0], p[1]); x.lineTo(mx, my); x.stroke();
        x.strokeStyle = 'rgba(255,225,205,0.4)'; x.lineWidth = 1; x.beginPath(); x.moveTo(p[0] + 1.5, p[1]); x.lineTo(mx + 1.5, my); x.stroke(); }
      for (let i = 0; i < 700; i++) { x.fillStyle = r() < 0.5 ? 'rgba(255,255,255,' + r() * 0.07 + ')' : 'rgba(0,0,0,' + r() * 0.12 + ')'; x.fillRect(x0 + r() * T, y0 + r() * T, 1 + r() * 3, 1); }
      // a thin gold line round the edge and the seal
      x.strokeStyle = rgb(K.gilt); x.lineWidth = 1.6; x.strokeRect(x0 + T * 0.1, y0 + T * 0.1, T * 0.8, T * 0.8);
      x.fillStyle = rgb(K.gilt); x.beginPath(); x.arc(mx, my, T * 0.13, 0, Math.PI * 2); x.fill();
      x.strokeStyle = rgb(K.paper, 0.8); x.lineWidth = 1.5; x.beginPath(); x.arc(mx, my, T * 0.09, 0, Math.PI * 2); x.stroke();
      x.fillStyle = rgb(K.paper, 0.8); x.beginPath(); x.moveTo(mx, my - T * 0.06); x.lineTo(mx + T * 0.04, my); x.lineTo(mx, my + T * 0.06); x.lineTo(mx - T * 0.04, my); x.closePath(); x.fill();
      // scuffs, worn corners and edges, dust
      x.strokeStyle = 'rgba(255,236,214,0.3)'; x.lineWidth = 1;
      for (let i = 0; i < 14 + cup.worn * 40; i++) { const px = x0 + r() * T, py = y0 + r() * T, an = r() * 6, len = 6 + r() * 30; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(an) * len, py + Math.sin(an) * len); x.stroke(); }
      for (const p of cs) { const rad = T * (0.1 + 0.22 * cup.worn * r() + 0.06 * r()), g = x.createRadialGradient(p[0], p[1], 0, p[0], p[1], rad); g.addColorStop(0, 'rgba(' + K.colour.join(',') + ',0.95)'); g.addColorStop(0.6, 'rgba(250,236,214,0.6)'); g.addColorStop(1, 'rgba(250,236,214,0)'); x.fillStyle = g; x.fillRect(x0, y0, T, T); }
      x.strokeStyle = 'rgba(255,240,220,' + (0.3 + 0.3 * cup.worn) + ')'; x.lineWidth = 5; x.strokeRect(x0, y0, T, T);
      for (let i = 0; i < 8 + cup.worn * 16; i++) { const px = x0 + r() * T, py = y0 + r() * T, rad = 5 + r() * 16, g = x.createRadialGradient(px, py, 0, px, py, rad); g.addColorStop(0, 'rgba(' + K.colour.join(',') + ',' + (0.15 + r() * 0.3) + ')'); g.addColorStop(1, 'rgba(' + K.colour.join(',') + ',0)'); x.fillStyle = g; x.fillRect(px - rad, py - rad, rad * 2, rad * 2); }
      x.restore(); }
    x.restore();
  });
  return new THREE.CanvasTexture(c);
}

/**
 * The whole table in a style.
 * @param {import('../rules/types.js').TableGeometry} geom
 * @param {Object} table   data/table.json
 * @param {number} feltColour
 * @param {import('./tableStyle.js').TableStyle} style
 * @param {{quality?: import('./models.js').Quality, occlusion?: ReturnType<import('./occlusion.js').createOcclusion>, marks?: Object}} [opts]
 * @returns {{group: THREE.Group, feltMaterials: THREE.Material[], setFelt: (hex:number) => void, dispose: () => void}}
 */
export function buildStyledTableModel(geom, table, feltColour, style, opts = {}) {
  const q = opts.quality || QUALITY.high, occ = opts.occlusion, cfg = style.cfg;
  const tx = styleTextures(style, q.name);
  const group = new THREE.Group();
  const d = table.cushion.depth, hT = typeof geom.railTopHeight === 'number' ? geom.railTopHeight : table.cushion.railTopHeight;
  const ox = geom.outerHalfW, oz = geom.outerHalfL, hw = geom.halfW, hl = geom.halfL;
  // The wood is DRAWN wider than the rules' rail by cfg.rails.extraWidth (Jon, 2026-11-29: "make the wood border thicker").
  // Drawing only: the rules' outer edge (where a ball on the rail top falls off) stays at geom.outerHalfW, so on the
  // extra wood the picture and the rules differ; see HANDOFF item 78.
  const EX = (cfg.rails && cfg.rails.extraWidth) || 0, oxW = ox + EX, ozW = oz + EX;
  const geomW = EX ? { ...geom, outerHalfW: oxW, outerHalfL: ozW } : geom;
  const lip = 0.004, railThick = 0.07;
  const disposables = [];
  const keep = x => { disposables.push(x); return x; };
  const rnd = makeRandom(4242);
  const F = cfg.felt, PK = cfg.pockets;

  // ---- item 166: this player's table look (view/tableLooks.js; null: today's table)
  let lookId = opts.look || 'classic', lookDef = tableLookDef(lookId);
  /** @type {THREE.Material|null} */ let throatMat = null;
  /** @type {THREE.MeshStandardMaterial|null} */ let insideMat = null;

  // ---- the cloth
  const fields = cached('felt:' + style.name + ':' + q.feltW + ':' + geom.size + ':' + (geom.ballRadius || 0), () => feltFields(geom, q.feltW, F));
  const feltCanvas = paintFelt(fields, feltColour, F);
  // item 166: a look's cloth design is drawn over the cloth on a finer picture (its lines are a millimetre or two)
  /** @type {HTMLCanvasElement|null} */ let designCanvas = null;
  /** The bed's cloth picture: the painted cloth, or with a design the cloth scaled up and the design drawn over it. */
  const bedCanvas = () => {
    if (!hasFeltDesign(lookDef)) return feltCanvas;
    const W = Math.max(feltDesignSize(q.name), fields.W), H = W * 2;
    if (!designCanvas || designCanvas.width !== W) { designCanvas = document.createElement('canvas'); designCanvas.width = W; designCanvas.height = H; }
    const g = designCanvas.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.imageSmoothingQuality = 'high';
    g.drawImage(feltCanvas, 0, 0, W, H);
    g.setTransform(W / (2 * ox), 0, 0, H / (2 * oz), W / 2, H / 2);   // draw in metres, the table's middle at 0, 0
    drawFeltDesign(g, lookDef, { ox, oz, hw, hl });
    g.setTransform(1, 0, 0, 1, 0, 0);
    return designCanvas;
  };
  const makeFeltTex = canvas => { const t = keep(new THREE.CanvasTexture(canvas)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = q.anisotropy; return t; };
  let feltTex = makeFeltTex(bedCanvas());
  const bedDetail = keep(tx.felt.clone()); bedDetail.repeat.set(ox * 2 / F.tile, oz * 2 / F.tile); bedDetail.anisotropy = q.anisotropy; bedDetail.needsUpdate = true;
  const cushDetail = keep(tx.felt.clone()); cushDetail.repeat.set(1 / F.tile, 1 / F.tile); cushDetail.anisotropy = q.anisotropy; cushDetail.needsUpdate = true;
  const fc = new THREE.Color(feltColour);
  const sheenOf = c => {
    const dark = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722 < 0.02;
    return c.clone().multiplyScalar(1.6).lerp(dark ? new THREE.Color(0.28, 0.5, 1) : new THREE.Color(1, 1, 1), dark ? 0.03 : 0.06);
  };
  const Felt = q.physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const feltProps = q.physical ? { sheen: F.sheen, sheenRoughness: F.sheenRoughness, sheenColor: sheenOf(fc) } : {};
  const ns = new THREE.Vector2(F.normal, F.normal);
  const felt = keep(new Felt({ color: 0xffffff, roughness: F.roughness, metalness: 0, map: feltTex, normalMap: bedDetail, normalScale: ns, ...feltProps }));
  const cushionFelt = keep(new Felt({ color: fc.clone().multiplyScalar(F.cushion), vertexColors: true, roughness: F.roughness, metalness: 0, map: tx.white, normalMap: cushDetail, normalScale: ns, ...feltProps,
    // (item 89: no draw-order pull any more; it changed with the camera's angle, so lines came and went while the camera
    // moved. The cushion's back edge now really lies 0.4 mm above the rail it meets: roundedCushion in pocketParts.js)
  }));
  if (occ) {
    occ.patch(felt, { balls: true, cue: true, ambient: true });
    occ.patch(cushionFelt, { balls: true, cue: true, ambient: true });
  }
  patchFeltDetail(felt, tx.felt, new THREE.Vector2(ox * 2 / F.tile, oz * 2 / F.tile), F.colour, F.mix2);
  patchFeltDetail(cushionFelt, tx.felt, new THREE.Vector2(1 / F.tile, 1 / F.tile), F.colour, F.mix2, F.steepNormal === undefined ? 1 : F.steepNormal);
  if (opts.marks) patchFeltMarks(felt, opts.marks);

  // ---- the other materials
  const Rl = cfg.rails, Wood = q.physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  tx.wood.anisotropy = q.anisotropy;
  // the finish picture's roughness is about 0.3 over most of the wood (more in the open pores): scaled round Rl.roughness
  const wood = keep(new Wood({ map: tx.wood, color: linColour(Rl.tint), roughness: tx.woodFinish ? Rl.roughness / 0.3 : Rl.roughness, roughnessMap: tx.woodFinish || null, metalness: 0,
    envMapIntensity: Rl.envMapIntensity, ...(q.physical ? { clearcoat: Rl.clearcoat, clearcoatRoughness: Rl.clearcoatRoughness } : {}) }));
  if (occ) occ.patch(wood, { balls: true, cue: true, ambient: true });
  // drawn from both sides: seen from low outside the table the cabinet must be solid, not see-through (Jon, 2026-11-29)
  const body = keep(new THREE.MeshStandardMaterial({ map: tx.wood, color: linColour(cfg.apron.tint), roughness: 0.5, vertexColors: true, envMapIntensity: Rl.envMapIntensity, side: THREE.DoubleSide }));
  const L = cfg.liners;
  const leatherN = keep(tx.leatherNormal.clone()); leatherN.repeat.set(1 / 0.06, 1 / 0.06); leatherN.needsUpdate = true;
  const leatherC = keep(tx.leatherColour.clone()); leatherC.repeat.set(1 / 0.06, 1 / 0.06); leatherC.needsUpdate = true;
  const liner = keep(new THREE.MeshStandardMaterial({ map: leatherC, roughness: L.roughness, normalMap: leatherN, normalScale: new THREE.Vector2(L.normal, L.normal), vertexColors: true, side: THREE.DoubleSide,
    // (item 89: no draw-order pull; the leather is drawn where it really is)
  }));
  const Mt = cfg.metal;
  // The brass. A pure mirror metal only shows the room, and the room is dark: it came out black from the play camera
  // (Jon, 2026-11-29: "in play view the brass is just black"). So it is part metal (Mt.metalness), which keeps its own
  // gold under the lamp from every angle, under a clear polished coat (Mt.clearcoat) that gives the sharp shine.
  const Metal = q.physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const metal = keep(new Metal({ map: tx.metalColour, roughnessMap: tx.metalFinish, metalnessMap: tx.metalFinish, roughness: 1,
    metalness: Mt.metalness === undefined ? 1 : Mt.metalness,
    normalMap: tx.metalNormal, normalScale: new THREE.Vector2(Mt.brushing, Mt.brushing), envMapIntensity: Mt.envMapIntensity,
    ...(q.physical && Mt.clearcoat ? { clearcoat: Mt.clearcoat, clearcoatRoughness: Mt.clearcoatRoughness } : {}) }));
  const S = cfg.sights, Pearl = q.physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const pearl = keep(new Pearl({ color: linColour(S.colour), roughness: 0.28, ...(q.physical ? { iridescence: 0.6, iridescenceIOR: 1.5, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 0.4, sheenColor: new THREE.Color(0.9, 0.95, 1) } : {}),
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const inlayRim = keep(new THREE.MeshStandardMaterial({ color: linColour(S.rimColour), roughness: 0.45, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));

  // ---- the bed: cloth from rail edge to rail edge, with the six holes (as models.js)
  {
    const s = new THREE.Shape(bedOutline(geom, d + 0.012, Math.max(lip + 0.003, PK.drop + 0.005)));
    for (const p of geom.pockets) { const h = new THREE.Path(); h.absarc(p.x, -p.z, p.r + PK.drop, 0, Math.PI * 2, true); s.holes.push(h); }
    const g = new THREE.ShapeGeometry(s, 40);
    g.rotateX(-Math.PI / 2);
    const P = g.attributes.position, U = g.attributes.uv;
    for (let i = 0; i < P.count; i++) U.setXY(i, (P.getX(i) + ox) / (2 * ox), (oz - P.getZ(i)) / (2 * oz));
    const bed = new THREE.Mesh(keep(g), felt);
    bed.name = 'bed';
    group.add(bed);
  }

  // ---- cushions (their pocket ends rounded, the facings a little darker) and the cloth rolling over the slate's
  // rounded edge into each hole, darkening as it goes (round 2: the "pocket drop", PK.drop wide)
  {
    const parts = [];
    for (const seg of geom.cushions) if (seg.kind === 'nose') parts.push(roundedCushion(seg, table, table.pockets, geom.noseHeight, geom.railTopHeight, PK.cushionTip, PK.cushionTipSide));
    const dr = PK.drop;
    for (const p of geom.pockets) {
      // the hole cut in the bed's cloth is a little wider than where this roll used to start: a thin open ring showed as a
      // black line round the hole from low down (Jon, 2026-11-29: "will this thin black line be seen in play?"). The roll
      // now starts under the bed's edge, and is shaded like the bed's cloth is there (it was brighter: a green hairline).
      const prof = [[p.r + dr + 0.0016, -0.0014], [p.r + dr, -0.0002], [p.r + dr * 0.55, -0.0009], [p.r + dr * 0.22, -0.0028], [p.r - 0.0002, -0.0055], [p.r - 0.001, -0.0095], [p.r - 0.001, -0.013]];
      const g = revolve(p.x, p.z, prof, 0, Math.PI * 2, 128, 1);
      // item 99: revolve() faces this roll down and outward, so seen from above it was not drawn at all and the dark
      // throat behind it showed as a dark rim between the cloth and the net; turned the right way round here
      const ix = g.index.array;
      for (let t = 0; t < ix.length; t += 3) { const s = ix[t + 1]; ix[t + 1] = ix[t + 2]; ix[t + 2] = s; }
      g.computeVertexNormals();
      heightShade(g, 0, -0.0095, 0.7, 0.3);
      parts.push(g.toNonIndexed());
    }
    const m = new THREE.Mesh(keep(mergeGeometries(parts)), cushionFelt);
    m.name = 'cushions';
    group.add(m);
  }

  // ---- round the pockets (round 2): the leather lip and liner, the brass, and the shadow line where brass meets wood or cloth
  const parts2 = pocketParts(geomW, table, { hT, railThick, corner: PK.corner, side: PK.side, lip: PK.lip, shadow: PK.shadow, rise: PK.rise, pins: PK.pins, over: PK.over, plateDeep: PK.plateDeep, pinInset: PK.pinInset, lipLead: PK.lipLead });

  // ---- the cloth pulled back to the brass behind each cushion's back corner (pocketParts: felt), in the cushions' cloth
  if (parts2.felt && parts2.felt.length) {
    const m = new THREE.Mesh(keep(mergeGeometries(parts2.felt)), cushionFelt);
    m.name = 'cushionFill';
    group.add(m);
  }

  // ---- pocket liners: the leather lip and liner round the back of each opening, and the dark cup below the hole
  {
    const parts = [], throats = [];
    for (const p of geom.pockets) {
      if (cfg.net) {
        // with a net: the hole's throat, dark leather from just under the cloth's rolled edge down past the whole net,
        // closed at the bottom. Without it there was nothing between the cloth's edge and the net's top ring: a hollow
        // ring you could see through, and the liner's lower edge hung in mid air (Jon, 2026-11-29: "no hollow spots").
        // Its top is a collar lying just behind the cloth's rolled edge, from under the bed's surface down: at a low angle
        // you could see between the cloth's edge and the throat into the space under the table (the rail's wood, the dark).
        const throat = revolve(p.x, p.z, [[p.r + 0.0068, -0.0007], [p.r + 0.004, -0.0017], [p.r + 0.002, -0.0036], [p.r + 0.0005, -0.0063], [p.r - 0.0003, -0.0099], [p.r - 0.0004, -0.0128], [p.r - 0.0022, -0.014], [p.r - 0.003, -0.03], [p.r * 0.955, -0.08], [p.r * 0.93, -0.185], [0, -0.19]], 0, Math.PI * 2, 128);
        heightShade(throat, -0.004, -0.05, 0.1, 0.0);   // nearly black: it reads as the dark behind the net, as before
        throats.push(throat.toNonIndexed());
        continue;
      }
      const cup = revolve(p.x, p.z, [[p.r - 0.001, -0.0065], [p.r - 0.0035, -0.02], [p.r * 0.95, -0.075], [p.r * 0.9, -0.13], [0, -0.135]], 0, Math.PI * 2, 64);
      heightShade(cup, -0.006, -0.11, 0.55, 0.0);
      parts.push(cup.toNonIndexed());
    }
    parts.push(...parts2.leather);
    const m = new THREE.Mesh(keep(mergeGeometries(parts)), liner);
    m.name = 'liners';
    group.add(m);
    if (throats.length) {
      // the same leather, but NOT drawn in front of what it lies behind: as part of the liners its top edge showed as a
      // thin black line in front of the cloth's rolled rim (Jon, 2026-11-29: "theres a black line very thin")
      throatMat = keep(liner.clone()); throatMat.polygonOffset = false;
      const t = new THREE.Mesh(keep(mergeGeometries(throats)), throatMat);
      t.name = 'throats';
      group.add(t);
    }
  }

  // ---- the pocket nets (Jon, 2026-11-29: "i want to see the net inside the pocket too not just darkness"): a knotted
  // string basket hanging in each hole, its top ring under the leather lip. One small painted picture (strings on
  // dark), brighter near the top where the lamp reaches and fading with depth, never fully black.
  if (cfg.net) {
    const N = cfg.net, parts = [];
    const tex = keep(netTexture(N));
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(N.around, N.down); tex.anisotropy = q.anisotropy; tex.colorSpace = THREE.SRGBColorSpace;
    for (const p of geom.pockets) {
      const r = p.r, pts = N.profile.map(([k, y]) => new THREE.Vector2(Math.max(0.0005, r * k), y));
      const g = new THREE.LatheGeometry(pts, 48);
      g.translate(p.x, 0, p.z);
      const P = g.attributes.position, col = new Float32Array(P.count * 3);
      for (let i = 0; i < P.count; i++) {
        const t = Math.max(0, Math.min(1, (P.getY(i) - N.darkAt) / (N.brightAt - N.darkAt)));
        const c = N.dark + (1 - N.dark) * t * t;
        col[i * 3] = c; col[i * 3 + 1] = c; col[i * 3 + 2] = c;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      parts.push(g.toNonIndexed());
    }
    const mat = keep(new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide,
      emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: N.glow }));
    const m = new THREE.Mesh(keep(mergeGeometries(parts)), mat);
    m.name = 'nets';
    group.add(m);
  }

  // ---- the wooden rails: six boards between the pockets, the outer edge rounded. The inner edge sits under the
  // cushion's back (moved in by the rounding), so the cloth meets the wood in a clean line.
  const corners = geom.pockets.filter(p => p.kind === 'corner'), sides = geom.pockets.filter(p => p.kind === 'side');
  // the chalk cups (cfg.chalk.holders): each on a long rail, in the middle of the wood as drawn
  const chalkCups = cfg.chalk ? cfg.chalk.holders.map((h, i) => ({ ...cfg.chalk, ...h, i,
    x: h.side * (hw + d + (table.cushion.railWidth + EX) / 2), z: h.along * hl })) : [];
  const Ain = hw + d, Bin = hl + d;
  const c0 = corners[0], ca = Math.abs(c0.x), cb = Math.abs(c0.z), Rc = c0.r + lip, Ro = oxW - ca;
  const s0 = sides[0], sa = Math.abs(s0.x), Rs = s0.r + lip;
  const D45 = Math.PI / 4;
  {
    const parts = [], r = Rl.edgeRound, AinR = Ain - r, BinR = Bin - r, A = 0.3, uLen = 2.4;
    const addPiece = (pts, alongX, offset, holes = []) => {
      const g = roundSlab(pts, hT - railThick, hT, r, 5, 8, r, holes);
      const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
      for (let i = 0; i < P.count; i++) {
        const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
        const along = alongX ? x : z, c = alongX ? Math.abs(z) - Bin : Math.abs(x) - Ain, dy = hT - y;
        const v = N.getY(i) > 0.6 ? 0.5 + (c - 0.05) / A : c > 0.05 ? 0.5 + (c - 0.05 + dy) / A : 0.5 + (c - 0.05 - dy) / A;
        U.setXY(i, along / uLen + offset, v);
      }
      parts.push(g);
    };
    // each long rail is ONE board from corner to corner, the side pocket a notch in it: two boards meeting at the
    // pocket left a rounded seam across the wood beyond the brass (Jon, 2026-11-29: "theres a line in the middle here
    // make it flush")
    for (const sx of [-1, 1]) {
      const thS = Math.acos((AinR - sa) / Rs);
      const bc = cb - Math.sqrt(Rc * Rc - (AinR - ca) ** 2), ph0 = Math.atan2(bc - cb, AinR - ca);
      const half = [...arc(sa, 0, Rs, 0, thS), ...arc(ca, cb, Rc, ph0, D45),
        [ca + Ro * Math.cos(D45), cb + Ro * Math.sin(D45)], ...arc(ca, cb, Ro, D45, 0)];
      const loc = [...half.slice().reverse().map(([a, b]) => [a, -b]), ...half.slice(1)];
      // a hole right through the board for each chalk cup on this rail (the cup's brass flange covers its rounded edge)
      const cupHoles = chalkCups.filter(c => c.side === sx).map(c => stadiumPts(c.length - 2 * c.rim + 0.002, c.width - 2 * c.rim + 0.002, c.round - c.rim + 0.001).map(([x, z]) => [c.x + x, c.z + z]));
      // both boards are given the same way round (the mirrored one turned back), so the holes' rounded edges come out
      // the same on both: on the mirrored board the hole's top edge closed in over the cup instead of opening out
      const pts = loc.map(([a, b]) => [sx * a, b]);
      if (sx < 0) pts.reverse();
      addPiece(pts, false, rnd(), cupHoles);
    }
    // The end rails meet the long rails at the corners. Two boards butting there left a rounded seam on the table's outer
    // edge under the brass (Jon: "make sure everything is solid"): each end rail now runs a little past the corner's
    // diagonal (LAP) and lies a hair higher (LIFT, a seventh of a millimetre), so it covers the long rail's end.
    const LAP = 14 * Math.PI / 180, LIFT = 0.00015;
    for (const sz of [-1, 1]) {
      const ph1 = Math.PI - Math.asin((BinR - cb) / Rc);
      const loc = [...arc(ca, cb, Rc, D45 - LAP, ph1), ...arc(-ca, cb, Rc, Math.PI - ph1, 3 * D45 + LAP),
        [-ca + Ro * Math.cos(3 * D45 + LAP), cb + Ro * Math.sin(3 * D45 + LAP)], ...arc(-ca, cb, Ro, 3 * D45 + LAP, Math.PI / 2), ...arc(ca, cb, Ro, Math.PI / 2, D45 - LAP)];
      addPiece(loc.map(([a, b]) => [a, sz * b]), true, rnd());
      parts[parts.length - 1].translate(0, LIFT, 0);
    }
    const m = new THREE.Mesh(keep(mergeGeometries(parts)), wood);
    m.name = 'rails';
    group.add(m);
  }

  // ---- the chalk holders (Jon's photos, 2026-11-29): a pressed brass cup sunk into a long rail. ONE smooth piece of
  // brass from its outer edge over a rolled lip, down the wall and round a soft bend into the bottom, so no wood can
  // show; a tack in each corner of its flange; the inside dulled and scratched from use. In it a cube of chalk with a
  // real dish worn into it and a thin torn paper wrapper painted on. Each holder is its own (scratches, where the chalk
  // is, how it lies, how worn it is). Drawing only. Our own wrapper (no real maker's name). No blue chalk (Jon).
  const chalkBrass = [];
  /** Item 88: the chalk cubes, each its own mesh, with where it lies in its cup and how it is moving (drawing only). */
  const chalkMoves = [];
  if (chalkCups.length) {
    const K = cfg.chalk, n = chalkCups.length, insides = [], chalks = [];
    for (const c of chalkCups) {
      const yt = hT + c.rise, yf = hT - c.depth, Lr = c.lip, Fr = c.bend;
      const loopAt = (ins, y) => stadiumPts(c.length - 2 * ins, c.width - 2 * ins, c.round - ins, 8).map(([x, z]) => [c.x + x, y, c.z + z]);
      // the flange and its rolled lip: the plates' brass
      const outerLoops = [loopAt(0, hT + 0.0002), loopAt(0, yt - 0.0003), loopAt(0.0004, yt), loopAt(c.rim - Lr, yt)];
      for (let k = 1; k <= 6; k++) { const t = k / 6 * Math.PI / 2; outerLoops.push(loopAt(c.rim - Lr + Lr * Math.sin(t), yt - Lr + Lr * Math.cos(t))); }
      chalkBrass.push(loft(outerLoops));
      // the wall, the soft bend and the bottom: the worn brass, each holder its own part of the picture
      const innerLoops = [loopAt(c.rim, yt - Lr)];
      for (let k = 1; k <= 3; k++) innerLoops.push(loopAt(c.rim + c.slope * k / 3, yt - Lr + (yf + Fr - (yt - Lr)) * k / 3));
      for (let k = 1; k <= 7; k++) { const t = k / 7 * Math.PI / 2; innerLoops.push(loopAt(c.rim + c.slope + Fr * (1 - Math.cos(t)), yf + Fr - Fr * Math.sin(t))); }
      const floorIns = c.rim + c.slope + Fr;
      const bowl = loft(innerLoops);
      const fl = new THREE.ShapeGeometry(new THREE.Shape(stadiumPts(c.length - 2 * floorIns, c.width - 2 * floorIns, c.round - floorIns, 8).map(([x, z]) => new THREE.Vector2(x, -z))));
      fl.rotateX(-Math.PI / 2); fl.translate(c.x, yf, c.z);
      const flat = fl.toNonIndexed();
      for (const g of [bowl, flat]) {
        const P = g.attributes.position, uvw = new Float32Array(P.count * 2);
        for (let i = 0; i < P.count; i++) { uvw[i * 2] = (c.i + 0.5 + (P.getX(i) - c.x) / c.width * 0.92) / n; uvw[i * 2 + 1] = 0.5 - (P.getZ(i) - c.z) / c.length * 0.92; }
        g.setAttribute('uv', new THREE.BufferAttribute(uvw, 2));
        insides.push(g);
      }
      // a tack in each corner of the flange
      const e = c.round - c.rim * 0.5 > 0 ? (c.round - (c.round - c.rim * 0.5) * Math.SQRT1_2) : c.rim * 0.5;
      for (const sx2 of [-1, 1]) for (const sz2 of [-1, 1]) {
        const g = new THREE.SphereGeometry(c.tack, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2);
        g.scale(1, 0.55, 1); g.translate(c.x + sx2 * (c.width / 2 - e), yt - 0.0001, c.z + sz2 * (c.length / 2 - e));
        const t = g.toNonIndexed(); t.deleteAttribute('uv');
        chalkBrass.push(t);
      }
      // the chalk
      {
        // item 88: each cube is its own mesh, built round its own middle, so a nudge can slide and turn it in its cup
        const g = chalkCube(c, n, yf), bx = c.x + c.chalkAt[0], bz = c.z + c.chalkAt[1];
        g.translate(-bx, 0, -bz);
        // how far its middle may go from the cup's middle: the cup's flat floor less the cube's own footprint (taken
        // generously, as a circle round the cube), so no part of it ever climbs the wall or leaves the cup
        const foot = c.cube * 0.66, inset = c.rim + c.slope + c.bend;
        const maxX = Math.max(Math.abs(c.chalkAt[0]), c.width / 2 - inset - foot), maxZ = Math.max(Math.abs(c.chalkAt[1]), c.length / 2 - inset - foot);
        chalks.push({ g, cx: c.x, cz: c.z, x: c.chalkAt[0], z: c.chalkAt[1], maxX, maxZ });
      }
    }
    const insideTex = keep(chalkFloorTexture(K, chalkCups)); insideTex.colorSpace = THREE.SRGBColorSpace; insideTex.anisotropy = q.anisotropy;
    insideMat = keep(new THREE.MeshStandardMaterial({ map: insideTex, roughness: 0.42, metalness: 0.5, envMapIntensity: 1.3 }));
    const chalkTex = keep(chalkAtlas(K, chalkCups)); chalkTex.colorSpace = THREE.SRGBColorSpace; chalkTex.anisotropy = q.anisotropy;
    const chalkMat = keep(new THREE.MeshStandardMaterial({ map: chalkTex, roughness: 0.95, metalness: 0, emissive: 0xffffff, emissiveMap: chalkTex, emissiveIntensity: K.ownLight }));
    {
      const m = new THREE.Mesh(keep(mergeGeometries(insides)), insideMat);
      m.name = 'chalkCupInsides';
      group.add(m);
    }
    for (const ch of chalks) {
      const m = new THREE.Mesh(keep(ch.g), chalkMat);
      m.name = 'chalk';
      m.position.set(ch.cx + ch.x, 0, ch.cz + ch.z);
      group.add(m);
      chalkMoves.push({ mesh: m, cx: ch.cx, cz: ch.cz, x: ch.x, z: ch.z, maxX: ch.maxX, maxZ: ch.maxZ, vx: 0, vz: 0, yaw: 0, w: 0 });
    }
  }

  // ---- castings (round 2): brass round each pocket, set round the leather lip: at a corner a quarter round with an arm
  // along each rail, cut square at its end; at a side pocket a horseshoe whose feet come down square on the cushion's back
  {
    const parts = [...parts2.brass, ...chalkBrass].map(g => { g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return metalUV(g, Mt.tile); });
    const m = new THREE.Mesh(keep(mergeGeometries(parts)), metal);
    m.name = 'castings';
    group.add(m);
  }

  // ---- sights: pearl diamonds inlaid in the rails, each in a thin dark border
  {
    const railMid = d + (table.cushion.railWidth + EX) * 0.5;   // the middle of the wood as drawn
    const diamond = (x, z, alongX, l, w, y) => {
      const pts = alongX ? [[x - l, z], [x, z - w], [x + l, z], [x, z + w]] : [[x, z - l], [x + w, z], [x, z + l], [x - w, z]];
      const s = new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, -b)));
      const g = new THREE.ShapeGeometry(s); g.rotateX(-Math.PI / 2); g.translate(0, y, 0);
      return g;
    };
    const P = [], Rm = [], l = S.length / 2, w = S.width / 2;
    const add = (x, z, alongX) => { P.push(diamond(x, z, alongX, l, w, hT + 0.0003)); Rm.push(diamond(x, z, alongX, l + S.rim * 1.6, w + S.rim, hT + 0.00015)); };
    for (let i = 1; i <= 7; i++) {
      if (i === 4) continue;
      const z = -hl + (geom.length * i) / 8;
      add(hw + railMid, z, false); add(-hw - railMid, z, false);
    }
    for (let i = 1; i <= 3; i++) {
      const x = -hw + (geom.width * i) / 4;
      add(x, hl + railMid, true); add(x, -hl - railMid, true);
    }
    Rm.push(...parts2.shadow.filter(g => g.attributes.position.count));   // the brass's shadow lines: the same dark, one draw
    group.add(new THREE.Mesh(keep(mergeGeometries(P)), pearl), new THREE.Mesh(keep(mergeGeometries(Rm)), inlayRim));
  }

  // ---- the cabinet: ONE plain dark wall straight down from the rail's outer face to the floor (Jon, 2026-11-29: "just
  // make this all one wall/panel why is it three layers ... its supposed to be just darkness anyway"). It is not lit
  // (a flat, near-black colour), so nothing behind it can show and no edge of it catches the lamp.
  {
    const top = hT - railThick, floor = table.floorY, loc = [];
    for (const [sx, sz, a0] of [[1, 1, 0], [-1, 1, Math.PI / 2], [-1, -1, Math.PI], [1, -1, 3 * Math.PI / 2]]) {
      loc.push(...arc(sx * ca, sz * cb, Ro - 0.001, a0, a0 + Math.PI / 2, 0.01));
    }
    // it starts a little above the rail's underside, behind the rail's face, so no gap shows under the rail's rounded edge
    const wall = sweep(loc, [[0, top + Rl.edgeRound + 0.003], [0, floor]], 2.4, 0.4, 0.05);
    const dark = keep(new THREE.MeshBasicMaterial({ color: linColour(cfg.apron.wall || [6, 4, 3]), side: THREE.DoubleSide }));
    const m = new THREE.Mesh(keep(wall), dark);
    m.name = 'cabinet';
    group.add(m);
  }

  // ---- a faint pool of lamp light on the floor, so the dark has depth (as models.js)
  {
    const tex = cached('floor', () => radialTexture(256, [[0, 'rgba(8,6,4,1)'], [0.22, 'rgba(22,16,10,1)'], [0.42, 'rgba(12,9,6,1)'], [0.75, 'rgba(3,2,1,1)'], [1, 'rgba(0,0,0,1)']]));
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(7, 7)), keep(new THREE.MeshBasicMaterial({ map: tex, depthWrite: false })));
    m.rotation.x = -Math.PI / 2; m.position.y = table.floorY; m.renderOrder = -1;
    m.name = 'floor';
    group.add(m);
  }

  /**
   * Item 166: puts the look's pictures on the finished table's materials (the rails' stain and design, the metal, the
   * leather, the chalk cups' worn brass), or the style's own back for today's table. Pictures only: nothing is built again.
   */
  function applyLook() {
    const lt = lookDef ? lookTextures(style, tx, lookId, lookDef, q.name, q.anisotropy, leatherC) : null;
    wood.map = (lt && lt.wood) || tx.wood;
    const wm = (lt && lt.woodMetal) || null;
    if (!!wood.metalnessMap !== !!wm) wood.needsUpdate = true;
    wood.metalnessMap = wm; wood.metalness = wm ? 1 : 0;
    metal.map = (lt && lt.metal) || tx.metalColour;
    liner.map = (lt && lt.liner) || leatherC;
    if (throatMat) throatMat.map = liner.map;
    if (insideMat) {
      const m = lookDef && lookDef.metal;
      if (m) insideMat.color.setRGB(Math.pow(m[0] / 176, 2.2), Math.pow(m[1] / 136, 2.2), Math.pow(m[2] / 70, 2.2)); else insideMat.color.setRGB(1, 1, 1);
    }
  }
  if (lookDef) applyLook();

  return {
    group,
    feltMaterials: [felt, cushionFelt],
    /** Item 166: the table look in use ('classic': today's table). */
    get look() { return lookId; },
    /**
     * Item 166: another table look, at once: the materials take its pictures in the same frame, so no wrong table shows.
     * The cloth's colour is set apart (setFelt); a cloth design is drawn over whatever colour it has.
     * @param {string} id
     */
    setLook(id) {
      if (id === lookId) return;
      lookId = id; lookDef = tableLookDef(id);
      applyLook();
      const canvas = bedCanvas();
      if (canvas !== feltTex.image) { const old = feltTex; feltTex = makeFeltTex(canvas); felt.map = feltTex; old.dispose(); }
      else feltTex.needsUpdate = true;
    },
    /** Test only (item 166): the sizes of the pictures a look paints: the cloth's and the rails' wood, [width, height]. */
    lookMaps() {
      const size = t => (t && t.image ? [t.image.width, t.image.height] : null);
      return { felt: size(felt.map), wood: size(wood.map) };
    },
    /** Change the cloth colour. */
    setFelt(hex) {
      const c = new THREE.Color(hex);
      paintFelt(fields, hex, F, feltCanvas);
      if (bedCanvas() !== feltTex.image) { const old = feltTex; feltTex = makeFeltTex(bedCanvas()); felt.map = feltTex; old.dispose(); }
      feltTex.needsUpdate = true;
      cushionFelt.color.copy(c).multiplyScalar(F.cushion);
      for (const m of [felt, cushionFelt]) if (m.sheenColor) m.sheenColor.copy(sheenOf(c));
    },
    /**
     * Item 88 (Jon, 2026-11-30: "make the chalk cubes physics based so when you nudge they move around in the holder",
     * "i want them to move a little it can be client side", "make sure they dont fall out"). Drawing only, each player
     * their own: a nudge the way (dirX, dirZ) the balls were kicked gives each cube a small shove that way.
     */
    nudgeChalk(dirX, dirZ) {
      const S = (cfg.chalk && cfg.chalk.slide) || {};
      const speed = S.speed === undefined ? 0.16 : S.speed, spin = S.spin === undefined ? 2 : S.spin;
      for (const m of chalkMoves) {
        const k = speed * (0.6 + 0.4 * Math.random()), side = (Math.random() - 0.5) * 0.5 * k;
        m.vx += dirX * k - dirZ * side;
        m.vz += dirZ * k + dirX * side;
        m.w += (Math.random() - 0.5) * 2 * spin;
      }
    },
    /**
     * Item 88: moves the chalk cubes on by dt seconds: they slide on the cup's brass floor, slow down, turn a little and
     * tap softly off the cup's walls. A cube's middle is kept inside its cup's floor at every step and its height never
     * changes, so it cannot climb out or fall out.
     */
    stepChalk(dt) {
      const S = (cfg.chalk && cfg.chalk.slide) || {};
      const slow = S.slow === undefined ? 2.2 : S.slow, bounce = S.bounce === undefined ? 0.3 : S.bounce;
      const h = Math.min(Math.max(dt || 0, 0), 0.05);
      for (const m of chalkMoves) {
        if (m.vx === 0 && m.vz === 0 && m.w === 0) continue;
        m.x += m.vx * h; m.z += m.vz * h;
        if (m.x > m.maxX) { m.x = m.maxX; m.vx = -Math.abs(m.vx) * bounce; } else if (m.x < -m.maxX) { m.x = -m.maxX; m.vx = Math.abs(m.vx) * bounce; }
        if (m.z > m.maxZ) { m.z = m.maxZ; m.vz = -Math.abs(m.vz) * bounce; } else if (m.z < -m.maxZ) { m.z = -m.maxZ; m.vz = Math.abs(m.vz) * bounce; }
        const sp = Math.hypot(m.vx, m.vz), cut = slow * h;
        if (sp <= cut) { m.vx = 0; m.vz = 0; } else { m.vx *= (sp - cut) / sp; m.vz *= (sp - cut) / sp; }
        m.yaw += m.w * h;
        m.w *= Math.exp(-7 * h);
        if (Math.abs(m.w) < 0.03 || sp <= cut) m.w = 0;
        m.mesh.position.set(m.cx + m.x, 0, m.cz + m.z);
        m.mesh.rotation.y = m.yaw;
      }
    },
    /** Test only: where each chalk cube lies in its cup (metres from the cup's middle), its limits, and whether it moves. */
    chalkInfo() { return chalkMoves.map(m => ({ x: m.x, z: m.z, maxX: m.maxX, maxZ: m.maxZ, yaw: m.yaw, moving: m.vx !== 0 || m.vz !== 0 || m.w !== 0 })); },
    dispose() { for (const x of disposables) x.dispose(); },
  };
}
