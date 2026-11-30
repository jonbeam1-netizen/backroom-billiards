// Every picture the table, balls and cue are painted with, made in code (no image files).
// Decoration only: a small seeded random keeps the look the same from run to run.
import * as THREE from '../lib/three.module.min.js';

/** A small seeded random generator (0 to 1), for decoration only. */
export function makeRandom(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Smooth value noise that wraps every px cells across and py cells down. Returns 0 to 1. */
export function makeNoise(seed, px, py = px) {
  const rnd = makeRandom(seed), g = new Float32Array(px * py);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  return function (x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const x0 = ((xi % px) + px) % px, y0 = ((yi % py) + py) % py, x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = g[y0 * px + x0], b = g[y0 * px + x1], c = g[y1 * px + x0], d = g[y1 * px + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

function dataTexture(data, w, h, srgb) {
  if (srgb) {
    // colour pictures go through a plain 8-bit canvas (flipped so row 0 stays at the bottom), the most dependable path on every graphics card
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'), img = g.createImageData(w, h);
    for (let j = 0; j < h; j++) img.data.set(data.subarray(j * w * 4, (j + 1) * w * 4), (h - 1 - j) * w * 4);
    g.putImageData(img, 0, 0);
    const ct = new THREE.CanvasTexture(c);
    ct.colorSpace = THREE.SRGBColorSpace;
    ct.wrapS = ct.wrapT = THREE.RepeatWrapping;
    return ct;
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Distance from (x, z) to the segment a-b. */
export function segDist(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? clamp01(((x - ax) * dx + (z - az) * dz) / l2) : 0;
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

/**
 * The cloth of the bed, covering the whole bed from rail edge to rail edge, as four plain fields (not a picture):
 * brightness (contact darkening at the cushions and holes, mottling, fine grain), wear, the white spot stickers,
 * and blue chalk dust. feltColourTexture turns them into the colour picture for one felt colour.
 * Pixel (i, j) is world x = -outerHalfW + (i + .5) / W * 2 outerHalfW, z = outerHalfL - (j + .5) / H * 2 outerHalfL.
 * @param {import('../rules/types.js').TableGeometry} geom
 * @param {number} W  across the table
 */
const PAINTED_MARKS = false;

export function feltSurfaceTexture(geom, W) {
  const H = W * 2, ox = geom.outerHalfW, oz = geom.outerHalfL, R = geom.ballRadius || 0.028575;
  const data = new Uint8Array(W * H * 4);
  const rnd = makeRandom(7731);
  const n1 = makeNoise(11, 64), n2 = makeNoise(23, 64), n3 = makeNoise(37, 64), n4 = makeNoise(41, 64);
  const noses = geom.cushions.filter(c => c.kind === 'nose');
  const jaws = geom.cushions.filter(c => c.kind === 'jaw');

  // chalk marks: mostly near the cushions and pockets, where a cue is chalked and laid down
  const marks = [];
  for (let k = 0; k < 9; k++) {
    let x, z;
    const r = rnd() * 0.85;
    if (r < 0.65) {          // along a cushion, a few centimetres out
      const c = noses[Math.floor(rnd() * noses.length)], t = 0.08 + rnd() * 0.84, out = 0.015 + rnd() * 0.05;
      x = c.ax + (c.bx - c.ax) * t + c.nx * out; z = c.az + (c.bz - c.az) * t + c.nz * out;
    } else if (r < 0.85) {   // by a pocket
      const p = geom.pockets[Math.floor(rnd() * 6)];
      x = p.x * 0.93 + (rnd() - 0.5) * 0.08; z = p.z * (p.kind === 'side' ? 1 : 0.95) + (rnd() - 0.5) * 0.12;
      if (p.kind === 'side') x = Math.sign(p.x) * (geom.halfW - 0.03 - rnd() * 0.05);
    } else {                 // out on the cloth
      x = (rnd() - 0.5) * geom.width * 0.7; z = (rnd() - 0.5) * geom.length * 0.8;
    }
    const ang = rnd() * Math.PI, big = rnd() < 0.3;
    marks.push({ x, z, ca: Math.cos(ang), sa: Math.sin(ang), su: (big ? 0.022 : 0.009) + rnd() * 0.012, sv: 0.003 + rnd() * 0.006,
      peak: 1.25 * (0.06 + rnd() * (big ? 0.08 : 0.14)), seed: rnd() * 50 });
  }

  for (let j = 0; j < H; j++) {
    const z = oz - (j + 0.5) / H * 2 * oz;
    for (let i = 0; i < W; i++) {
      const x = -ox + (i + 0.5) / W * 2 * ox;
      // brightness: large soft mottling, smaller cloudiness, a fine grain
      let b = 0.80 + (n1(x * 3.2 + 20, z * 3.2 + 20) - 0.5) * 0.05 + (n2(x * 18 + 5, z * 18 + 5) - 0.5) * 0.03 + (rnd() - 0.5) * 0.028;
      // contact darkening where the cloth runs under a cushion
      let ao = 1;
      for (const c of noses) {
        const d = segDist(x, z, c.ax, c.az, c.bx, c.bz);
        const side = (x - c.ax) * c.nx + (z - c.az) * c.nz;   // > 0 on the playing side
        if (d < 0.05) ao *= 1 - (side > 0 ? 0.42 * Math.exp(-d / 0.007) + 0.08 * Math.exp(-d / 0.03) : 0.5);
      }
      for (const c of jaws) {
        const d = segDist(x, z, c.ax, c.az, c.bx, c.bz);
        if (d < 0.03) ao *= 1 - 0.3 * Math.exp(-d / 0.006);
      }
      // the cloth darkens as it rolls into each hole
      for (const p of geom.pockets) {
        const d = Math.hypot(x - p.x, z - p.z) - p.r;
        if (d < 0.04) ao *= 1 - 0.55 * Math.exp(-Math.max(0, d) / 0.006);
      }
      b *= ao;

      // wear: the break area, the rack area, the lane between, the pocket mouths and the cushion lines
      const wn = n3(x * 9 + 3, z * 9 + 3);
      let wear = 0;
      wear += 0.55 * Math.exp(-((x * x) / 0.012 + ((z - geom.lineZ) ** 2) / 0.02));
      wear += 0.6 * Math.exp(-((x * x) / 0.016 + ((z - geom.rackZ + 0.08) ** 2) / 0.03));
      wear += 0.18 * Math.exp(-(x * x) / 0.02) * smooth(-geom.halfL, geom.rackZ, z) * (1 - smooth(geom.lineZ, geom.halfL, z));
      for (const p of geom.pockets) wear += 0.35 * Math.exp(-((x - p.x) ** 2 + (z - p.z) ** 2) / 0.012);
      const edge = Math.min(geom.halfW - Math.abs(x), geom.halfL - Math.abs(z));
      if (edge > 0) wear += 0.22 * Math.exp(-((edge - R) ** 2) / 0.0002);
      wear *= 0.55 + 0.9 * wn;
      wear = clamp01(wear);
      b += wear * 0.05;

      // the spot stickers: the foot spot (where the rack's front ball sits) and the head spot
      let spot = 0;
      const fs = Math.hypot(x, z - geom.rackZ), hs = Math.hypot(x, z - geom.lineZ);
      spot = Math.max(clamp01((0.0062 - fs) / 0.0007 + 0.5), clamp01((0.0045 - hs) / 0.0007 + 0.5) * 0.9);

      // chalk
      let chalk = 0;
      // Jon, item 35: no painted-on marks. The marks are still worked out above (so the cloth's grain stays the
      // same) but none is drawn. Marks that come from play are item 36.
      if (PAINTED_MARKS) for (const m of marks) {
        const dx = x - m.x, dz = z - m.z;
        if (dx * dx + dz * dz > 0.004) continue;
        const u = dx * m.ca + dz * m.sa, v = -dx * m.sa + dz * m.ca;
        const g = Math.exp(-((u / m.su) ** 2 + (v / m.sv) ** 2));
        if (g < 0.01) continue;
        const streak = 0.75 + 0.35 * n4(u * 120 + m.seed, v * 40 + m.seed);
        chalk += m.peak * g * streak;
      }
      chalk = clamp01(chalk);

      const o = (j * W + i) * 4;
      data[o] = Math.round(clamp01(b) * 255);
      data[o + 1] = Math.round(wear * 255);
      data[o + 2] = Math.round(spot * 255);
      data[o + 3] = Math.round(chalk * 255);
    }
  }
  return { data, W, H };
}

const toLin = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
const toSRGB = v => v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;

/**
 * The cloth's colour picture for one felt colour: a plain 8-bit sRGB canvas texture, so it draws the same on
 * every graphics card. Made from the fields of feltSurfaceTexture (brightness, wear, spots, chalk).
 * @param {{data:Uint8Array, W:number, H:number}} fields
 * @param {number} hex  the felt colour, sRGB
 * @param {HTMLCanvasElement} [canvas]  reuse this canvas (when the colour changes)
 */
export function feltColourTexture(fields, hex, canvas) {
  const { data, W, H } = fields;
  const c = canvas || document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H), out = img.data;
  const base = [toLin(((hex >> 16) & 255) / 255), toLin(((hex >> 8) & 255) / 255), toLin((hex & 255) / 255)];
  const luma = base[0] * 0.2126 + base[1] * 0.7152 + base[2] * 0.0722;
  const spotC = [toLin(0.85), toLin(0.83), toLin(0.77)], chalkC = [toLin(0.9), toLin(0.9), toLin(0.86)];   // white marks (Jon, item 35; was blue)
  // a lookup from 8-bit linear-ish value to sRGB byte, for speed
  const lut = new Uint8Array(4096); for (let i = 0; i < 4096; i++) lut[i] = Math.round(toSRGB(i / 4095) * 255);
  for (let j = 0; j < H; j++) {
    const row = (H - 1 - j) * W;   // the canvas's top row is the far end (texture v = 1)
    for (let i = 0; i < W; i++) {
      const o = (j * W + i) * 4, p = (row + i) * 4;
      const b = data[o] / 255 * 1.22, w = data[o + 1] / 255 * 0.14, s = data[o + 2] / 255, k = data[o + 3] / 255;
      for (let ch = 0; ch < 3; ch++) {
        let v = (base[ch] + (luma - base[ch]) * w) * b * (1 + w * 0.5);
        v += (spotC[ch] - v) * s;
        v += (chalkC[ch] - v) * k;
        out[p + ch] = lut[Math.max(0, Math.min(4095, Math.round(v * 4095)))];
      }
      out[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * The fine weave and nap of the cloth, as a repeating normal map. The fibres lie along the table (the nap).
 * @param {number} S  size in pixels (square, repeats)
 */
export function feltDetailNormal(S) {
  const hgt = new Float32Array(S * S);
  const fib = makeNoise(5, 32, 4), fib2 = makeNoise(9, 64, 8), pill = makeNoise(13, 16);
  const weave = S / 10;   // threads per tile
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    const w = Math.sin(2 * Math.PI * (u * weave + v * weave * 0.5)) * 0.5 + Math.sin(2 * Math.PI * u * weave * 2) * 0.15;
    const f = (fib(u * 32, v * 4) - 0.5) * 1.3 + (fib2(u * 64, v * 8) - 0.5) * 0.8 + (pill(u * 16, v * 16) - 0.5) * 0.5;
    hgt[y * S + x] = w * 0.35 + f;
  }
  const data = new Uint8Array(S * S * 4), k = 1.2;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const l = hgt[y * S + ((x - 1 + S) % S)], r = hgt[y * S + ((x + 1) % S)];
    const d = hgt[((y - 1 + S) % S) * S + x], u = hgt[((y + 1) % S) * S + x];
    let nx = (l - r) * k, ny = (d - u) * k, nz = 1;
    const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    const o = (y * S + x) * 4;
    data[o] = (nx * 0.5 + 0.5) * 255; data[o + 1] = (ny * 0.5 + 0.5) * 255; data[o + 2] = (nz * 0.5 + 0.5) * 255; data[o + 3] = 255;
  }
  return dataTexture(data, S, S, false);
}

/**
 * Wood with a varnished, flat-sawn grain: long streaks along the texture's width.
 * The picture covers about 1.6 m along the grain and 0.25 m across.
 * @param {number} W  @param {number} H  @param {number} seed
 * @param {number[][]} pal  [dark, mid, light] colours, sRGB 0 to 255
 */
export function woodTexture(W, H, seed, pal) {
  const data = new Uint8Array(W * H * 4);
  const warp = makeNoise(seed + 1, 3, 4), warp2 = makeNoise(seed + 2, 12, 24), pores = makeNoise(seed + 3, 384, 96);
  const fig = makeNoise(seed + 4, 6, 6), rnd = makeRandom(seed + 5);
  const [dk, md, lt] = pal;
  for (let j = 0; j < H; j++) {
    const v = j / H;
    for (let i = 0; i < W; i++) {
      const u = i / W;
      // growth rings: long straight lines along the board, drifting gently, as in a quarter-sawn rail
      const f = v * 22 + warp(u * 3, v * 4) * 3.2 + warp2(u * 12, v * 24) * 0.35;
      const ring = f - Math.floor(f);
      const late = smooth(0.55, 0.85, ring) * (1 - smooth(0.9, 1, ring));
      // open pores: short dark dashes along the grain
      const p = pores(u * 384, v * 96);
      const pore = p < 0.2 ? (0.2 - p) * 2.5 : 0;
      const figure = (fig(u * 6, v * 6) - 0.5) * 0.3;
      let t = 0.55 + figure - late * 0.4 - pore * 0.3 + (rnd() - 0.5) * 0.04;
      t = clamp01(t);
      const a = t < 0.5 ? dk : md, b = t < 0.5 ? md : lt, s = t < 0.5 ? t * 2 : (t - 0.5) * 2;
      const o = (j * W + i) * 4;
      data[o] = a[0] + (b[0] - a[0]) * s; data[o + 1] = a[1] + (b[1] - a[1]) * s; data[o + 2] = a[2] + (b[2] - a[2]) * s; data[o + 3] = 255;
    }
  }
  return dataTexture(data, W, H, true);
}

// ---------------------------------------------------------------- balls

const IVORY = [246, 240, 224];
const IVORY0 = IVORY;   // the ivory before item 79 (the worn look brings its own)
/** Ball colours, sRGB. 0 is the cue ball; 1 to 8 are the solids (and the stripes 9 to 15 reuse 1 to 7). */
export const BALL_RGB = [IVORY, [245, 184, 0], [28, 62, 166], [212, 35, 31], [78, 44, 138], [242, 102, 28], [14, 122, 70], [124, 29, 36], [16, 16, 18]];
const STRIPE_LAT = 38 * Math.PI / 180;   // the stripe covers 38 degrees either side of the middle
const CIRCLE_ANG = 24 * Math.PI / 180;   // the number circle's angular radius

let glyphCanvas = null;
/** The number, black on clear, drawn once on a small canvas. */
function glyph(id) {
  const S = 256;
  if (!glyphCanvas) { glyphCanvas = document.createElement('canvas'); glyphCanvas.width = glyphCanvas.height = S; }
  const g = glyphCanvas.getContext('2d', { willReadFrequently: true });
  g.clearRect(0, 0, S, S);
  g.fillStyle = '#000';
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  const two = id >= 10;
  g.font = 'bold ' + (two ? 150 : 168) + 'px "Arial", "Helvetica", sans-serif';
  g.save();
  g.translate(S / 2, S / 2);
  g.scale(two ? 0.78 : 0.92, 1);
  const m = g.measureText(String(id));
  const asc = m.actualBoundingBoxAscent || 120, desc = m.actualBoundingBoxDescent || 0;
  g.fillText(String(id), 0, (asc - desc) / 2);
  g.restore();
  if (id === 6 || id === 9) { g.fillRect(S / 2 - 34, S / 2 + 70, 68, 13); }   // the bar under 6 and 9
  return g.getImageData(0, 0, S, S).data;
}

/**
 * This player's own look for the balls (items 52 and 55; never sent to other players).
 * @typedef {Object} BallLook
 * @property {'classic'|'spots'} [solids]     balls 1 to 7: today's solids, or the white spots look (2 kinds of ball only)
 * @property {'classic'|'checker'} [stripes]  balls 9 to 15: today's stripes, or the checker look (2 kinds of ball only)
 * @property {number[][]|null} [colours]      item 55: seven colours (sRGB) for the seven places (balls 1 to 7, and every
 *                                            other kind's ball in the same place), or null for the normal colours
 * @property {string|null} [wear]             item 79: the ball wear's name (data/table.json ballWear.strengths), or null
 *                                            for the data file's default
 */
/**
 * The look as it applies in a game with this many balls (the cue ball included): the solids and stripes looks only in
 * games with two kinds of ball (16 balls); with three or four kinds (23 or 30) those looks are other players' kinds.
 * @param {BallLook|null|undefined} look  @param {number} ballCount
 * @returns {BallLook}
 */
export function lookForGame(look, ballCount) {
  const l = look || {};
  const colours = Array.isArray(l.colours) && l.colours.length === 7 ? l.colours : null;
  const wear = typeof l.wear === 'string' ? l.wear : null;   // item 79: the ball wear's name (any game size)
  if (ballCount !== 16) return { solids: 'classic', stripes: 'classic', colours, wear };
  return { solids: l.solids === 'spots' ? 'spots' : 'classic', stripes: l.stripes === 'checker' ? 'checker' : 'classic', colours, wear };
}
/**
 * How ball `id` is painted with a look: its painter and its colour (sRGB). The 8 and the cue ball never change.
 * With no look (or the defaults) this is exactly how every ball was painted before items 52 and 55.
 * @param {number} id  @param {BallLook|null} [look]
 * @returns {{painter:'cue'|'solid'|'stripe'|'spots'|'checker', col:number[]}}
 */
export function ballPaint(id, look) {
  if (id === 0) return { painter: 'cue', col: BALL_RGB[0] };
  if (id === 8) return { painter: 'solid', col: BALL_RGB[8] };
  const place = id <= 7 ? id : id <= 15 ? id - 8 : id <= 22 ? id - 15 : id - 22;   // 1 to 7: yellow ... maroon
  let painter = id <= 7 ? 'solid' : id <= 15 ? 'stripe' : id <= 22 ? 'spots' : 'checker';
  if (painter === 'solid' && look && look.solids === 'spots') painter = 'spots';
  if (painter === 'stripe' && look && look.stripes === 'checker') painter = 'checker';
  const set = look && Array.isArray(look.colours) && look.colours.length === 7 ? look.colours : null;
  // the white spots and checker looks keep their own deeper yellow (item 42 stage 2); a colour-blind set is one set for all
  const col = set ? set[place - 1].slice(0, 3) : painter === 'spots' || painter === 'checker' ? BIG_RGB[place] : BALL_RGB[place];
  return { painter, col };
}
/**
 * A short name for how ball `id` is painted with a look, '' when it is painted as with no look at all (so the
 * pictures of the default look keep their old names in the picture store).
 * @param {number} id  @param {BallLook|null} [look]
 */
export function ballPaintKey(id, look) {
  const a = ballPaint(id, null), b = ballPaint(id, look);
  return a.painter === b.painter && a.col.join(',') === b.col.join(',') ? '' : b.painter + ':' + b.col.join(',');
}

// ---------------------------------------------------------------- item 79: balls that have been played with
// A few years in a decent bar: clean and cared for, not factory new. Three strengths (data/table.json ballWear).
// In the colour picture: the ivory a touch warmer, the number's ink a hair greyer and less even (ballTexture).
// In the finish (ballWearTexture): the gloss a little softer overall, very fine hairline scuffs and polishing swirls,
// and a few tiny duller spots where balls meet. These change only how shiny the clear coat is (its roughness and
// strength), so they show where the lamp's highlight falls, not as painted lines.

/**
 * One strength of the worn look, as data/table.json ballWear.strengths gives it (the numbers are explained there).
 * @typedef {Object} BallWear
 * @property {string} name  @property {number[]} ivory  @property {number} ink  @property {number} inkFade  @property {number} inkSoft
 * @property {number} ccRough  @property {number} rough  @property {number} lowRough  @property {number} polish
 * @property {number} hairlines  @property {number} hairRough  @property {number} swirls  @property {number} swirlRough
 * @property {number} spots  @property {number} spotRough  @property {number} spotCoat  @property {number} cueExtra
 */

/**
 * The number's ink with wear: how much ink there is at glyph pixel (gx, gy) of 0 to 255, softened and a little uneven.
 * @param {Uint8ClampedArray} g  the glyph  @param {number} gx  @param {number} gy  @param {BallWear} w  @param {(x:number,y:number)=>number} n
 */
function wornInk(g, gx, gy, w, n) {
  const A = (yy, xx) => (xx < 0 || yy < 0 || xx > 255 || yy > 255 ? 0 : g[(yy * 256 + xx) * 4 + 3] / 255);
  const at = (x, y) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    return (A(y0, x0) * (1 - fx) + A(y0, x0 + 1) * fx) * (1 - fy) + (A(y0 + 1, x0) * (1 - fx) + A(y0 + 1, x0 + 1) * fx) * fy;
  };
  const s = 2.2, al = at(gx, gy);
  const soft = (at(gx - s, gy) + at(gx + s, gy) + at(gx, gy - s) + at(gx, gy + s)) / 4;
  const k = al + (soft - al) * w.inkSoft;
  return k * (1 - w.inkFade * n(gx / 40, gy / 40));
}

const CHALK = [62, 140, 218];   // cue chalk blue, sRGB (a powdery mid blue)
/**
 * Item 79 round 2: what the years do to the colour of ball `id`, as one function applied to every pixel at the end:
 * gentle warm, slightly darker clouds over the whole ball (the resin toning unevenly), and on the cue ball only a few
 * smudges and short streaks of blue chalk from the tip. Fixed for each ball (seeded by its number). Null when the
 * strength has neither.
 * @param {number} id  @param {BallWear} w
 * @returns {((x:number, y:number, z:number, c:number[]) => void)|null}  changes c (r, g, b) in place
 */
function wornSurface(id, w) {
  const tone = w.tone || 0;
  let chalkN = id === 0 ? (w.chalk || 0) : 0, chalkAmt = 1;
  // beat-up: faint chalk carried onto some of the other balls by the cue ball
  if (id !== 0 && w.chalkObj) { const r0 = makeRandom(4447 + id * 131)(); if (r0 < w.chalkObj) { chalkN = r0 < w.chalkObj / 2 ? 2 : 1; chalkAmt = 0.4; } }
  if (!tone && !chalkN) return null;
  const rnd = makeRandom(2203 + id * 613);
  const randDir = () => { const y = rnd() * 2 - 1, a = rnd() * 2 * Math.PI, r = Math.sqrt(1 - y * y); return [r * Math.cos(a), y, r * Math.sin(a)]; };
  const clouds = [];
  for (let k = 0; tone && k < 9; k++) { const rad = 0.45 + rnd() * 0.6; clouds.push({ p: randDir(), inv: 1 / (rad * rad), w: 0.35 + rnd() * 0.65 }); }
  // chalk: a few smudges (round-ish, broken up) and one or two short streaks, away from the six red dots
  const marks = [];
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  let tries = 0;
  while (marks.length < chalkN && tries++ < 200) {
    const p = randDir();
    if (axes.some(a => a[0] * p[0] + a[1] * p[1] + a[2] * p[2] > Math.cos(0.22))) continue;
    if (marks.some(m => m.p[0] * p[0] + m.p[1] * p[1] + m.p[2] * p[2] > Math.cos(w.chalkGap || 0.5))) continue;   // sparse
    const t = vNorm(Math.abs(p[1]) < 0.9 ? vCross(p, [0, 1, 0]) : vCross(p, [1, 0, 0])), u = vCross(p, t);
    const turn = rnd() * Math.PI, ct = Math.cos(turn), stt = Math.sin(turn);
    const a = [t[0] * ct + u[0] * stt, t[1] * ct + u[1] * stt, t[2] * ct + u[2] * stt], b = vCross(p, a);
    const streak = marks.length < Math.min(2, Math.round(chalkN / 3));
    const len = (streak ? 0.11 + rnd() * 0.08 : 0.05 + rnd() * 0.04) * (w.chalkSize || 1), wid = streak ? (0.016 + rnd() * 0.01) * (w.chalkSize || 1) : len * (w.chalkSmear ? 0.25 + rnd() * 0.25 : 0.35 + rnd() * 0.3);
    marks.push({ p, a, b, len, wid, amt: ((streak ? 0.5 : 0.6) + rnd() * 0.3) * chalkAmt, seed: rnd() * 40 });
  }
  const smudge = makeNoise(77 + id, 16);
  return (x, y, z, c) => {
    if (tone) {
      let s = 0;
      for (const cl of clouds) { const d = cl.p[0] * x + cl.p[1] * y + cl.p[2] * z; if (d > 0.2) s += cl.w * Math.exp(-2 * (1 - d) * cl.inv); }
      const t = tone * Math.min(1, s);
      c[0] *= 1 - t * 0.25; c[1] *= 1 - t * 0.45; c[2] *= 1 - t * 0.95;   // warmer more than darker
    }
    for (const m of marks) {
      const d = m.p[0] * x + m.p[1] * y + m.p[2] * z;
      if (d < 0.88) continue;
      const u = m.a[0] * x + m.a[1] * y + m.a[2] * z, v = m.b[0] * x + m.b[1] * y + m.b[2] * z;   // across the mark, in radians near enough
      const e = (u / m.len) ** 2 + (v / m.wid) ** 2;
      if (e > 4) continue;
      // a smudge with a ragged edge and uneven inside, not a round dot
      const n1 = smudge(u * 120 + m.seed, v * 120 + m.seed), n2 = smudge(u * 240 + m.seed * 2, v * 240 + m.seed);
      const k = m.amt * clamp01((1.1 - e + (n1 - 0.5) * 1.2) * 1.3) * (0.75 + 0.25 * n2);
      c[0] += (CHALK[0] - c[0]) * k; c[1] += (CHALK[1] - c[1]) * k; c[2] += (CHALK[2] - c[2]) * k;
    }
  };
}
/**
 * Item 79 round 2: a ball's colour with the polish worn off: a little less saturated and a little deeper.
 * @param {number[]} col  sRGB  @param {BallWear|null} w
 */
function wornColour(col, w) {
  if (!w || !(w.desat || w.deepen)) return col;
  const l = col[0] * 0.3 + col[1] * 0.59 + col[2] * 0.11, s = w.desat || 0, k = 1 - (w.deepen || 0);
  return col.map(v => (v + (l - v) * s) * k);
}

/**
 * Item 79: soft round marks laid on a ball picture of W x W/2 pixels (the sphere's own UV layout), worked out on the
 * sphere so they stay round at the poles. splat(p, rad, fn): fn(pixel index, weight 0 to 1) for every pixel within
 * reach of the mark of angular radius `rad` at direction p. texel: one pixel as an angle on the ball.
 * @param {number} W
 */
function makeSplatter(W) {
  const H = W / 2;
  const rowS = new Float32Array(H), rowC = new Float32Array(H), colC = new Float32Array(W), colS = new Float32Array(W);
  for (let j = 0; j < H; j++) { const th = Math.PI * (1 - (j + 0.5) / H); rowS[j] = Math.sin(th); rowC[j] = Math.cos(th); }
  for (let i = 0; i < W; i++) { const ph = 2 * Math.PI * (i + 0.5) / W; colC[i] = -Math.cos(ph); colS[i] = Math.sin(ph); }
  const texel = Math.PI / H;
  /** @param {number[]} p  @param {number} rad  @param {(o:number, f:number) => void} fn */
  function splat(p, rad, fn) {
    const th = Math.acos(Math.max(-1, Math.min(1, p[1])));
    const jc = (1 - th / Math.PI) * H - 0.5;
    const ph = Math.atan2(p[2], -p[0]);
    const ic = ((ph < 0 ? ph + 2 * Math.PI : ph) / (2 * Math.PI)) * W - 0.5;
    const reach = rad * 2.2, rj = Math.ceil(reach / texel) + 1;
    const cosR = Math.cos(reach), inv = 1 / (rad * rad);
    for (let j = Math.max(0, Math.floor(jc - rj)); j <= Math.min(H - 1, Math.ceil(jc + rj)); j++) {
      const sj = rowS[j];
      const ri = sj * W < 2 * rj ? W / 2 : Math.min(W / 2, Math.ceil(rj / Math.max(sj, 1e-3)) + 1);
      for (let di = -ri; di <= ri; di++) {
        const i = ((Math.round(ic) + di) % W + W) % W;
        const d = colC[i] * sj * p[0] + rowC[j] * p[1] + colS[i] * sj * p[2];
        if (d < cosR) continue;
        fn(j * W + i, Math.exp(-2 * (1 - d) * inv));
      }
    }
  }
  return { splat, texel };
}

/**
 * Item 79, the beat-up level: the marks of bar-room abuse on ball `id`'s colour picture, as two layers (0 to 1 per
 * pixel): `pale`, where the surface is scuffed, scratched or dinged (it shows lighter on colour, greyer on ivory),
 * and `rub`, where the colour has worn thin (paler, less saturated). Each ball its own (seeded by its number).
 * Null when the strength has no marks.
 * @param {number} id  @param {BallWear} w  @param {number} W
 * @returns {{pale: Float32Array, rub: Float32Array}|null}
 */
function wornMarks(id, w, W) {
  if (!w.scuffs && !w.scratches && !w.dings && !w.rubs) return null;
  const N = W * W / 2, pale = new Float32Array(N), rub = new Float32Array(N);
  const { splat, texel } = makeSplatter(W);
  const rnd = makeRandom(9001 + id * 7919);
  const randDir = () => { const y = rnd() * 2 - 1, a = rnd() * 2 * Math.PI, r = Math.sqrt(1 - y * y); return [r * Math.cos(a), y, r * Math.sin(a)]; };
  const perp = v => vNorm(Math.abs(v[1]) < 0.9 ? vCross(v, [0, 1, 0]) : vCross(v, [1, 0, 0]));
  const k = 1024 / W;   // line widths as on the 1024 picture, so a mark is the same size on the ball at every picture size
  const put = (arr, amt) => (o, f) => { const v = amt * f; if (v > arr[o]) arr[o] = v; };
  /** A path along a great circle through p in a random direction: points every half pixel, with fn(t 0 to 1) per point. */
  function line(len, each) {
    const p = randDir(), t = perp(p), turn = rnd() * 2 * Math.PI, u = vCross(p, t);
    const dir = [t[0] * Math.cos(turn) + u[0] * Math.sin(turn), t[1] * Math.cos(turn) + u[1] * Math.sin(turn), t[2] * Math.cos(turn) + u[2] * Math.sin(turn)];
    const side = vCross(p, dir), bend = (rnd() - 0.5) * 0.6;   // a slight curve
    for (let s = -len / 2; s <= len / 2; s += texel * 0.5) {
      const c = Math.cos(s), sn = Math.sin(s), off = bend * s * s;
      const q = vNorm([p[0] * c + dir[0] * sn + side[0] * off, p[1] * c + dir[1] * sn + side[1] * off, p[2] * c + dir[2] * sn + side[2] * off]);
      each(q, (s + len / 2) / len, side);
    }
  }
  // scuffs: short bands of a few rough parallel lines, as from a ball dragged across another or the rail
  for (let n = 0; n < (w.scuffs || 0); n++) {
    const len = 0.12 + rnd() * 0.3, lines = 3 + Math.floor(rnd() * 4), spread = 0.012 + rnd() * 0.02, amt = (0.45 + rnd() * 0.45) * (w.scuffAmt || 1);
    const offs = Array.from({ length: lines }, () => [(rnd() - 0.5) * spread * 2, 0.4 + rnd() * 0.6, rnd() * 0.3, 0.7 + rnd() * 0.3]);
    line(len, (q, t, side) => {
      for (const [o, a, t0, t1] of offs) {
        if (t < t0 || t > t1) continue;
        const e = Math.sin(Math.PI * (t - t0) / (t1 - t0));
        splat(vNorm([q[0] + side[0] * o, q[1] + side[1] * o, q[2] + side[2] * o]), texel * 1.3 * k, put(pale, amt * a * e));
      }
      splat(q, spread * 0.9, put(pale, amt * 0.32 * Math.sin(Math.PI * t)));   // the haze between the lines
    });
  }
  // scratches: single fine long lines
  for (let n = 0; n < (w.scratches || 0); n++) {
    const len = 0.2 + rnd() * 0.6, amt = (0.4 + rnd() * 0.5) * (w.scuffAmt || 1);
    line(len, (q, t) => splat(q, texel * 1.0 * k, put(pale, amt * Math.min(1, Math.sin(Math.PI * t) * 2))));
  }
  // dings: small knocks, a pale centre with a softer ring
  for (let n = 0; n < (w.dings || 0); n++) {
    const p = randDir(), r = 0.018 + rnd() * 0.03, amt = 0.35 + rnd() * 0.25;
    splat(p, r, put(pale, amt));
    splat(p, r * 2.2, put(pale, amt * 0.25));
  }
  // rubs: patches where the colour is worn thin, ragged at the edge
  const rag = makeNoise(31 + id, 24);
  for (let n = 0; n < (w.rubs || 0); n++) {
    const p = randDir(), r = 0.1 + rnd() * 0.16, amt = (0.5 + rnd() * 0.5) * (w.rubAmt || 0.3), sx = rnd() * 50;
    splat(p, r, (o, f) => { const g = clamp01((f - 0.35 + (rag((o % W) / 12 + sx, Math.floor(o / W) / 12) - 0.5) * 0.5) * 2.5) * amt; if (g > rub[o]) rub[o] = g; });
  }
  return { pale, rub };
}
/** How a beat-up mark changes one pixel's colour (c, sRGB, in place): pale (scuffed) and rub (worn thin), 0 to 1. */
function markPixel(c, pale, rub) {
  const l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
  if (rub > 0) { const t = l * 1.12 + 22; for (let i = 0; i < 3; i++) c[i] += (t - c[i]) * rub; }
  if (pale > 0) {
    // on colour a scuff shows as pale resin; on ivory as a greyer line (the light catches the groove's edge)
    const onLight = clamp01((l - 150) / 60), p = Math.min(1, pale);
    for (let i = 0; i < 3; i++) {
      const target = [224, 216, 200][i] * (1 - onLight) + c[i] * 0.76 * onLight;
      c[i] += (target - c[i]) * p;
    }
  }
}

/**
 * The finish of a played-with ball, one picture shared by every ball (each ball turns and mirrors it its own way,
 * models.js): R the clear coat's strength (1 = full), G its roughness as a share of `ccMax` (the material's
 * clearcoatRoughness). Worked out on the sphere (round spots stay round, lines do not pinch at the poles).
 * @param {number} W  width (height is half)  @param {BallWear} w  @param {number} seed
 * @returns {THREE.DataTexture & {userData:{ccMax:number}}}
 */
export function ballWearTexture(W, w, seed) {
  const H = W / 2, N = W * H;
  const rough = new Float32Array(N).fill(w.ccRough), coat = new Float32Array(N).fill(1);
  const rnd = makeRandom(seed);
  const { splat, texel } = makeSplatter(W);   // texel: one pixel, as an angle on the ball
  const randDir = () => { const y = rnd() * 2 - 1, a = rnd() * 2 * Math.PI, r = Math.sqrt(1 - y * y); return [r * Math.cos(a), y, r * Math.sin(a)]; };
  const perp = v => vNorm(Math.abs(v[1]) < 0.9 ? vCross(v, [0, 1, 0]) : vCross(v, [1, 0, 0]));
  // the polish: broad, faint unevenness of the gloss (a ball is never polished perfectly evenly)
  for (let k = 0; k < 14; k++) {
    const p = randDir(), rad = 0.35 + rnd() * 0.45, amt = (rnd() - 0.4) * w.polish * w.ccRough;
    splat(p, rad, (o, f) => { rough[o] += amt * f; });
  }
  // a line of marks along a path on the ball: the hairlines are straight (great circles), the swirls are small arcs
  // (a mark only raises the roughness to its own level, so where marks overlap along a line it stays even)
  const scratch = (pts, width) => {
    for (const [p, amt] of pts) splat(p, width, (o, f) => { const v = w.ccRough + amt * f; if (v > rough[o]) rough[o] = v; });
  };
  const width = texel * 0.75, step = texel * 0.5;
  for (let k = 0; k < w.hairlines; k++) {
    const p = randDir(), t = perp(p), turn = rnd() * 2 * Math.PI;
    const u = vCross(p, t), dir = [t[0] * Math.cos(turn) + u[0] * Math.sin(turn), t[1] * Math.cos(turn) + u[1] * Math.sin(turn), t[2] * Math.cos(turn) + u[2] * Math.sin(turn)];
    const len = 0.08 + rnd() * rnd() * 0.5, amt = w.hairRough * (0.35 + rnd() * 0.65), pts = [];
    for (let s = -len / 2; s <= len / 2; s += step) {
      // the ends fade out, as a light scuff does
      const c = Math.cos(s), sn = Math.sin(s), fade = 1 - Math.pow(Math.abs(s) / (len / 2), 2);
      pts.push([[p[0] * c + dir[0] * sn, p[1] * c + dir[1] * sn, p[2] * c + dir[2] * sn], amt * fade]);
    }
    scratch(pts, width);
  }
  for (let k = 0; k < w.swirls; k++) {
    // a polishing swirl: a short arc of a small circle round a centre
    const c = randDir(), a = perp(c), b = vCross(c, a), rho = 0.05 + rnd() * 0.25;
    const a0 = rnd() * 2 * Math.PI, span = 0.3 + rnd() * 1.2, amt = w.swirlRough * (0.3 + rnd() * 0.7), pts = [];
    const sr = Math.sin(rho), cr = Math.cos(rho), dA = step / sr;
    for (let s = 0; s <= span; s += dA) {
      const ca = Math.cos(a0 + s), sa = Math.sin(a0 + s), fade = Math.sin(Math.PI * s / span);
      pts.push([[c[0] * cr + (a[0] * ca + b[0] * sa) * sr, c[1] * cr + (a[1] * ca + b[1] * sa) * sr, c[2] * cr + (a[2] * ca + b[2] * sa) * sr], amt * fade]);
    }
    scratch(pts, width * 0.8);
  }
  // tiny dull spots where balls have met: a little rougher, the clear coat a little thinner
  for (let k = 0; k < w.spots; k++) {
    const p = randDir(), rad = (0.025 + rnd() * rnd() * 0.06), amt = 0.5 + rnd() * 0.5;   // about 1 to 3 mm across
    splat(p, rad, (o, f) => { rough[o] += w.spotRough * amt * f; coat[o] *= 1 - (1 - w.spotCoat) * amt * f; });
  }
  // round 2: soft-edged matte clouds, each a few overlapping blobs so the outline is irregular; a share of the ball
  // big enough to see from the game camera as the ball turns. Rougher, and less clear coat.
  const patch = new Float32Array(w.patches ? N : 0);
  for (let k = 0; k < (w.patches || 0); k++) {
    const p = randDir(), t = perp(p), u = vCross(p, t), size = w.patchSize * (0.7 + rnd() * 0.6);
    for (let m = 0; m < 4; m++) {
      const ox = (rnd() - 0.5) * size * 1.2, oy = (rnd() - 0.5) * size * 1.2;
      const q = vNorm([p[0] + t[0] * ox + u[0] * oy, p[1] + t[1] * ox + u[1] * oy, p[2] + t[2] * ox + u[2] * oy]);
      const amt = 0.6 + rnd() * 0.4;
      splat(q, size * (0.45 + rnd() * 0.35), (o, f) => { const v = amt * f; if (v > patch[o]) patch[o] = v; });
    }
  }
  const coatAll = w.coat === undefined ? 1 : w.coat;
  for (let o = 0; o < N; o++) {
    const f = patch.length ? Math.min(1, patch[o] * 1.4) : 0;
    rough[o] += (w.patchRough || 0) * f;
    coat[o] *= coatAll * (1 - (1 - (w.patchCoat === undefined ? 1 : w.patchCoat)) * f);
  }
  let ccMax = 0;
  for (let o = 0; o < N; o++) if (rough[o] > ccMax) ccMax = rough[o];
  ccMax = Math.min(1, ccMax * 1.02);
  const data = new Uint8Array(N * 4);
  for (let o = 0; o < N; o++) {
    data[o * 4] = Math.round(clamp01(coat[o]) * 255);
    data[o * 4 + 1] = Math.round(clamp01(rough[o] / ccMax) * 255);
    data[o * 4 + 2] = 0; data[o * 4 + 3] = 255;
  }
  const t = dataTexture(data, W, H, false);
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.userData.ccMax = ccMax;
  return t;
}

/**
 * The picture wrapped round a ball (the sphere's own UV layout): colour, stripe, number circles, numbers.
 * Worked out per pixel on the sphere, so the circles are round on the ball and the edges are smooth.
 * @param {number} id  @param {number} W  width (height is half)
 * @param {BallLook|null} [look]  this player's look (items 52 and 55); none: the default look
 * @param {BallWear|null} [wear]  item 79: the worn look; none: exactly the picture from before item 79
 */
export function ballTexture(id, W, look, wear) {
  const paint = ballPaint(id, look);
  // item 42: white spots 16 to 22, checker 23 to 29; item 52: balls 1 to 7 and 9 to 15 can take those looks too
  if (paint.painter === 'spots' || paint.painter === 'checker') return bigTableBallTexture(id, W, paint.painter, paint.col, wear);
  const IVORY = wear ? wear.ivory : IVORY0;
  const inkNoise = wear ? makeNoise(1009 + id * 31, 8) : null;
  const surface = wear ? wornSurface(id, wear) : null, pc = [0, 0, 0], marks = wear ? wornMarks(id, wear, W) : null;
  const H = W / 2, data = new Uint8Array(W * H * 4);
  const solid = id >= 1 && id <= 8, stripe = id >= 9;
  const col = id === 0 ? IVORY : wornColour(paint.col, wear);
  const g = id > 0 ? glyph(id) : null;
  const aa = Math.PI / H * 1.2;
  const tanC = Math.tan(CIRCLE_ANG) * 1.02;
  const ink = wear ? [wear.ink, wear.ink, wear.ink + 2] : [22, 22, 24];
  // cue ball: six small dots on the three axes, so its spin shows
  const dots = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], dotAng = 4.2 * Math.PI / 180, dotCol = [168, 38, 40];
  for (let j = 0; j < H; j++) {
    const th = Math.PI * (1 - (j + 0.5) / H), st = Math.sin(th), dy = Math.cos(th);
    for (let i = 0; i < W; i++) {
      const ph = 2 * Math.PI * (i + 0.5) / W;
      const dx = -Math.cos(ph) * st, dz = Math.sin(ph) * st;
      let r = col[0], gg = col[1], b = col[2];
      if (stripe) {
        const lat = Math.asin(Math.max(-1, Math.min(1, dy)));
        const cover = clamp01((STRIPE_LAT - Math.abs(lat)) / aa + 0.5);
        r = IVORY[0] + (col[0] - IVORY[0]) * cover; gg = IVORY[1] + (col[1] - IVORY[1]) * cover; b = IVORY[2] + (col[2] - IVORY[2]) * cover;
      }
      if (id === 0) {
        for (const d of dots) {
          const a = Math.acos(Math.max(-1, Math.min(1, dx * d[0] + dy * d[1] + dz * d[2])));
          const c = clamp01((dotAng - a) / aa + 0.5);
          if (c > 0) { r += (dotCol[0] - r) * c; gg += (dotCol[1] - gg) * c; b += (dotCol[2] - b) * c; }
        }
      } else {
        // the two number circles face +z and -z
        for (const s of [1, -1]) {
          const cd = dz * s;
          if (cd < Math.cos(CIRCLE_ANG) - 0.05) continue;
          const a = Math.acos(Math.min(1, cd));
          const c = clamp01((CIRCLE_ANG - a) / aa + 0.5);
          if (c <= 0) continue;
          r += (IVORY[0] - r) * c; gg += (IVORY[1] - gg) * c; b += (IVORY[2] - b) * c;
          // the number: flatten the sphere onto the circle's tangent plane and read the drawn digit
          const px = (dx * s) / cd, py = dy / cd;   // right is +x seen from +z, and -x seen from -z
          const gx = (px / tanC * 0.5 + 0.5) * 255, gy = (0.5 - py / tanC * 0.5) * 255;
          if (gx >= 0 && gx < 255 && gy >= 0 && gy < 255) {
            const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
            const A = (yy, xx) => g[(yy * 256 + xx) * 4 + 3] / 255;
            const al = wear ? wornInk(g, gx, gy, wear, inkNoise)
              : (A(y0, x0) * (1 - fx) + A(y0, x0 + 1) * fx) * (1 - fy) + (A(y0 + 1, x0) * (1 - fx) + A(y0 + 1, x0 + 1) * fx) * fy;
            const k = al * c;
            r += (ink[0] - r) * k; gg += (ink[1] - gg) * k; b += (ink[2] - b) * k;
          }
        }
      }
      if (id === 8 && solid) { /* the 8 is a solid with black ground: already handled by its colour */ }
      if (marks) { const o = j * W + i; if (marks.pale[o] > 0 || marks.rub[o] > 0) { pc[0] = r; pc[1] = gg; pc[2] = b; markPixel(pc, marks.pale[o], marks.rub[o]); r = pc[0]; gg = pc[1]; b = pc[2]; } }
      if (surface) { pc[0] = r; pc[1] = gg; pc[2] = b; surface(dx, dy, dz, pc); r = pc[0]; gg = pc[1]; b = pc[2]; }
      const o = (j * W + i) * 4;
      data[o] = r; data[o + 1] = gg; data[o + 2] = b; data[o + 3] = 255;
    }
  }
  const t = dataTexture(data, W, H, true);
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// ---------------------------------------------------------------- the big table's two new kinds (item 42)
// The two looks Jon picked from the look test (tools/ball-looks.js, looks F and E) on 2026-11-28, finished in stage 2:
// - every edge between the colour and the ivory has a thin dark rim on the colour side (a deep shade of the ball's
//   own colour, like a printed edge), so the ivory parts stand out from a colour that is close to ivory;
// - the yellow of the new kinds is a deeper golden yellow than the 1's, so yellow and ivory stay apart far away and
//   from above (the solids and stripes keep their yellow);
// - on the white spots, the two spots that carry the number are a little bigger and the number a little smaller,
//   so the number sits inside its spot with room round it, like the number circle on a solid.
// Each ball takes the colour of the solid with the same place in its kind: 16 and 23 are yellow like the 1, ... 22 and
// 29 maroon like the 7.

const BIG_INK0 = [22, 22, 24];
/** The colours of the new kinds (index 1 to 7, like BALL_RGB): the solids' colours with a deeper yellow. */
export const BIG_RGB = BALL_RGB.slice(0, 8).map((c, i) => (i === 1 ? [220, 166, 0] : c));
/**
 * The colour of ball `id` as drawn (sRGB), for any ball: the cue ball, solids, stripes, the 8 and the new kinds.
 * @param {number} id  @param {BallLook|null} [look]  this player's look (items 52 and 55)
 */
export function ballColour(id, look) {
  return ballPaint(id, look).col;
}
const RIM_ANG = 2.0 * Math.PI / 180;    // the dark rim's width on the ball (an angle)
const RIM_SHADE = 0.34;                 // the rim is the ball's colour times this
const SPOT_ANG = 18 * Math.PI / 180;    // a white spot's radius
const NUM_SPOT_ANG = 22 * Math.PI / 180;  // the two spots that carry the number
const NUM_SPOT_GLYPH = 0.9;             // the number in a spot, as a share of its size on a solid
const vNorm = v => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
const vCross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/**
 * A turned frame for a look's pattern: the pattern point `toZ` is brought to the number circle at +z (and `up` to
 * the circle's up), so on every look the numbers sit at +z and -z, as on the solids and stripes.
 */
function patternFrame(toZ, up) {
  const c = vNorm(toZ), u0 = vNorm(up), d = u0[0] * c[0] + u0[1] * c[1] + u0[2] * c[2];
  const u = vNorm([u0[0] - d * c[0], u0[1] - d * c[1], u0[2] - d * c[2]]), r = vCross(u, c);
  return (x, y, z) => [r[0] * x + u[0] * y + c[0] * z, r[1] * x + u[1] * y + c[1] * z, r[2] * x + u[2] * y + c[2] * z];
}
// the twelve corners of an icosahedron: points spread evenly over the ball
const PHI = (1 + Math.sqrt(5)) / 2;
const ICO = [];
for (const a of [-1, 1]) for (const b of [-PHI, PHI]) ICO.push(vNorm([0, a, b]), vNorm([a, b, 0]), vNorm([b, 0, a]));
const toIco = patternFrame(ICO[0], [0, 1, 0]);   // white spots: the numbers sit in two of the spots (ICO[0] and its opposite)
const absLat = y => Math.asin(Math.min(1, Math.abs(y)));
/**
 * The two looks: sd(x, y, z) is the signed angle (radians) to the nearest edge of the coloured part, positive inside
 * the colour; the number circles and number spots are part of the ivory, so the dark rim also runs round them.
 * numberScale: the number's size as a share of its size on a solid.
 */
const BIG_LOOKS = {
  // F, white spots: a colour ball with twelve round ivory spots spread evenly; two of them (at +z and -z) carry the
  // number and are a little bigger
  spots: { numberScale: NUM_SPOT_GLYPH, sd: (x, y, z) => {
    const p = toIco(x, y, z), n = ICO[0];
    let m = -1;
    for (const v of ICO) { if (v === n || (v[0] === -n[0] && v[1] === -n[1] && v[2] === -n[2])) continue; const d = v[0] * p[0] + v[1] * p[1] + v[2] * p[2]; if (d > m) m = d; }
    return Math.min(Math.acos(Math.min(1, m)) - SPOT_ANG, Math.acos(Math.min(1, Math.abs(z))) - NUM_SPOT_ANG);
  } },
  // E, checker: eight patches, colour and ivory in turn (four quarters from any side); an ivory number circle at +z and -z
  checker: { numberScale: 1, sd: (x, y, z) => Math.min(Math.sign(x * y * z || 1) * Math.min(absLat(x), absLat(y), absLat(z)),
    Math.acos(Math.min(1, Math.abs(z))) - CIRCLE_ANG) },
};

/**
 * The picture wrapped round a ball of the big table's new kinds (16 to 29), worked out per pixel on the sphere like
 * ballTexture: ivory and colour, a dark rim along every edge between them, and the number at +z and -z.
 * Item 52: also balls 1 to 7 (white spots) and 9 to 15 (checker) when this player picked those looks.
 * @param {number} id  the number on the ball  @param {number} W  width (height is half)
 * @param {'spots'|'checker'} painter  @param {number[]} col  the colour, sRGB
 * @param {BallWear|null} [wear]  item 79: the worn look
 */
function bigTableBallTexture(id, W, painter, col, wear) {
  const look = painter === 'checker' ? BIG_LOOKS.checker : BIG_LOOKS.spots;
  const IVORY = wear ? wear.ivory : IVORY0, BIG_INK = wear ? [wear.ink, wear.ink, wear.ink + 2] : BIG_INK0;
  const inkNoise = wear ? makeNoise(1009 + id * 31, 8) : null;
  const surface = wear ? wornSurface(id, wear) : null, pc = [0, 0, 0], marks = wear ? wornMarks(id, wear, W) : null;
  col = wornColour(col, wear);
  const H = W / 2, data = new Uint8Array(W * H * 4);
  const rim = col.map(v => v * RIM_SHADE), g = glyph(id);
  const aa = Math.PI / H * 1.2, tanC = Math.tan(CIRCLE_ANG) * 1.02 / look.numberScale, cosLim = Math.cos(CIRCLE_ANG) - 0.05;
  const A = (yy, xx) => g[(yy * 256 + xx) * 4 + 3] / 255;
  for (let j = 0; j < H; j++) {
    const th = Math.PI * (1 - (j + 0.5) / H), st = Math.sin(th), dy = Math.cos(th);
    for (let i = 0; i < W; i++) {
      const ph = 2 * Math.PI * (i + 0.5) / W;
      const dx = -Math.cos(ph) * st, dz = Math.sin(ph) * st;
      const sd = look.sd(dx, dy, dz);
      const cover = clamp01(sd / aa + 0.5), inner = clamp01((sd - RIM_ANG) / aa + 0.5), edge = cover - inner;
      let r = IVORY[0] * (1 - cover) + rim[0] * edge + col[0] * inner;
      let gg = IVORY[1] * (1 - cover) + rim[1] * edge + col[1] * inner;
      let b = IVORY[2] * (1 - cover) + rim[2] * edge + col[2] * inner;
      // the number, at +z and -z (seen from +z right is +x, seen from -z right is -x)
      const cd = Math.abs(dz);
      if (cd >= cosLim) {
        const s = dz >= 0 ? 1 : -1, px = (dx * s) / cd, py = dy / cd;
        const gx = (px / tanC * 0.5 + 0.5) * 255, gy = (0.5 - py / tanC * 0.5) * 255;
        if (gx >= 0 && gx < 255 && gy >= 0 && gy < 255) {
          const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
          const al = wear ? wornInk(g, gx, gy, wear, inkNoise)
            : (A(y0, x0) * (1 - fx) + A(y0, x0 + 1) * fx) * (1 - fy) + (A(y0 + 1, x0) * (1 - fx) + A(y0 + 1, x0 + 1) * fx) * fy;
          const kk = al * (1 - cover);
          r += (BIG_INK[0] - r) * kk; gg += (BIG_INK[1] - gg) * kk; b += (BIG_INK[2] - b) * kk;
        }
      }
      if (marks) { const o = j * W + i; if (marks.pale[o] > 0 || marks.rub[o] > 0) { pc[0] = r; pc[1] = gg; pc[2] = b; markPixel(pc, marks.pale[o], marks.rub[o]); r = pc[0]; gg = pc[1]; b = pc[2]; } }
      if (surface) { pc[0] = r; pc[1] = gg; pc[2] = b; surface(dx, dy, dz, pc); r = pc[0]; gg = pc[1]; b = pc[2]; }
      const o = (j * W + i) * 4;
      data[o] = r; data[o + 1] = gg; data[o + 2] = b; data[o + 3] = 255;
    }
  }
  const t = dataTexture(data, W, H, true);
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// ---------------------------------------------------------------- the cue

/**
 * The cue's paint, laid out along its length (texture height = tip to butt) and round it (width).
 * Returns the colour picture and a second picture of the finish: R clearcoat, G roughness, B metal.
 * @param {number} length metres  @param {number} H pixels along
 * @param {{z:number, name:string}[]} marks  where each part starts, metres from the tip
 */
export function cueTextures(length, H, marks) {
  const W = 128;
  const col = document.createElement('canvas'); col.width = W; col.height = H;
  const fin = document.createElement('canvas'); fin.width = W; fin.height = H;
  const c = col.getContext('2d'), f = fin.getContext('2d');
  const at = z => z / length * H;   // canvas row for a distance from the tip (row 0 = tip; flipY puts it at v = 1, fixed in the geometry)
  const band = (z0, z1, colour, cc, rough, metal) => {
    c.fillStyle = colour; c.fillRect(0, at(z0), W, Math.max(1, at(z1) - at(z0)));
    f.fillStyle = 'rgb(' + Math.round(cc * 255) + ',' + Math.round(rough * 255) + ',' + Math.round(metal * 255) + ')';
    f.fillRect(0, at(z0), W, Math.max(1, at(z1) - at(z0)));
  };
  const M = {}; for (const m of marks) M[m.name] = m.z;
  const rnd = makeRandom(99);

  band(0, M.ferrule, '#5b3a26', 0, 0.85, 0);                    // the leather tip
  band(0, 0.0025, '#6e4a33', 0, 0.95, 0);                       // its face: scuffed leather, a little paler (no blue chalk: Jon, 2026-11-29)
  band(M.ferrule, M.shaft, '#f1ead8', 0.6, 0.3, 0);             // ferrule
  band(M.shaft, M.joint, '#e9d3a6', 0.7, 0.35, 0);              // maple shaft
  // faint maple grain on the shaft
  for (let k = 0; k < 90; k++) {
    const x = rnd() * W, z0 = M.shaft + rnd() * (M.joint - M.shaft), len = 0.05 + rnd() * 0.25;
    c.strokeStyle = 'rgba(150,105,50,' + (0.05 + rnd() * 0.08) + ')'; c.lineWidth = 0.6 + rnd();
    c.beginPath(); c.moveTo(x, at(z0)); c.lineTo(x + (rnd() - 0.5) * 3, at(Math.min(M.joint, z0 + len))); c.stroke();
  }
  // shaft darkens a touch toward the tip from hands and chalk
  const grd = c.createLinearGradient(0, at(M.shaft), 0, at(M.shaft + 0.3));
  grd.addColorStop(0, 'rgba(120,100,70,0.18)'); grd.addColorStop(1, 'rgba(120,100,70,0)');
  c.fillStyle = grd; c.fillRect(0, at(M.shaft), W, at(M.shaft + 0.3) - at(M.shaft));
  // the joint: ivory collar between two black rings, with a steel ring in the middle
  band(M.joint, M.joint + 0.003, '#121212', 0.8, 0.25, 0);
  band(M.joint + 0.003, M.joint + 0.017, '#efe7d2', 0.8, 0.25, 0);
  band(M.joint + 0.008, M.joint + 0.012, '#b8b4ac', 0, 0.25, 1);
  band(M.joint + 0.017, M.forearm, '#121212', 0.8, 0.25, 0);
  // forearm: dark rosewood with four long points of pale maple, edged in black and red
  band(M.forearm, M.wrap, '#3a1a0e', 0.9, 0.3, 0);
  for (let k = 0; k < 60; k++) {
    const x = rnd() * W, z0 = M.forearm + rnd() * (M.wrap - M.forearm);
    c.strokeStyle = 'rgba(15,5,2,' + (0.15 + rnd() * 0.25) + ')'; c.lineWidth = 0.5 + rnd() * 1.5;
    c.beginPath(); c.moveTo(x, at(z0)); c.lineTo(x + (rnd() - 0.5) * 4, at(Math.min(M.wrap, z0 + 0.04 + rnd() * 0.12))); c.stroke();
  }
  const pointTop = M.forearm + (M.wrap - M.forearm) * 0.22;
  const point = (cx, half, colour) => {
    c.fillStyle = colour; c.beginPath();
    c.moveTo(cx - half, at(M.wrap)); c.lineTo(cx, at(pointTop) - half * 2.2); c.lineTo(cx + half, at(M.wrap)); c.closePath(); c.fill();
  };
  for (let k = 0; k < 4; k++) {
    const cx = (k + 0.5) * W / 4;
    point(cx, 12.5, '#0c0c0c'); point(cx, 11, '#8e1f1c'); point(cx, 9.5, '#0c0c0c'); point(cx, 8.5, '#e6cf9c');
    // a small pearl diamond floating ahead of each point
    const dz = at(pointTop) - 46;
    c.fillStyle = '#efe9dc'; c.beginPath(); c.moveTo(cx, dz - 9); c.lineTo(cx + 4, dz); c.lineTo(cx, dz + 9); c.lineTo(cx - 4, dz); c.closePath(); c.fill();
  }
  // rings and the wrap
  band(M.wrap - 0.004, M.wrap, '#d9d2c2', 0.8, 0.25, 0);
  band(M.wrap - 0.0025, M.wrap - 0.0015, '#151515', 0.8, 0.25, 0);
  band(M.wrap, M.sleeve, '#1a1714', 0, 0.92, 0);
  for (let y = Math.floor(at(M.wrap)); y < at(M.sleeve); y += 2) {   // linen: fine crossing threads
    for (let x = 0; x < W; x += 2) {
      const v = ((x + y) >> 1) % 2 ? 0.06 : 0.0;
      c.fillStyle = 'rgba(200,190,170,' + (v + rnd() * 0.05) + ')'; c.fillRect(x, y, 2, 2);
    }
  }
  band(M.sleeve, M.sleeve + 0.004, '#d9d2c2', 0.8, 0.25, 0);
  band(M.sleeve + 0.0015, M.sleeve + 0.0025, '#151515', 0.8, 0.25, 0);
  // butt sleeve: the same dark wood, a band of pearl diamonds between two thin rings
  band(M.sleeve + 0.004, M.cap, '#30150b', 0.9, 0.3, 0);
  const mid = (M.sleeve + M.cap) / 2;
  band(mid - 0.02, mid - 0.018, '#d9d2c2', 0.8, 0.25, 0); band(mid + 0.018, mid + 0.02, '#d9d2c2', 0.8, 0.25, 0);
  for (let k = 0; k < 6; k++) {
    const cx = (k + 0.5) * W / 6, cz = at(mid);
    c.fillStyle = '#efe9dc'; c.beginPath(); c.moveTo(cx, cz - 16); c.lineTo(cx + 6, cz); c.lineTo(cx, cz + 16); c.lineTo(cx - 6, cz); c.closePath(); c.fill();
  }
  band(M.cap, M.bumper, '#0e0e0e', 0.9, 0.25, 0);
  band(M.bumper, length, '#161616', 0, 0.8, 0);

  const ct = new THREE.CanvasTexture(col); ct.colorSpace = THREE.SRGBColorSpace; ct.anisotropy = 4;
  const ft = new THREE.CanvasTexture(fin); ft.colorSpace = THREE.NoColorSpace;
  return { map: ct, finish: ft };
}

/** A soft round dark-to-clear spot, for the faint glow on the floor and similar. */
export function radialTexture(size, stops) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
