// Item 166: the cue stick designs (Settings > Table and cue stick), each player's own, drawing only (never sent; the
// rules never read any of this). Ported from the item 161 mock-ups. Each design paints the same pictures as the game's
// own cue stick (view/textures.js cueTextures): the colour, the finish (R clear coat, G roughness, B metal), and a third
// picture of the relief for the wraps. The picture's height runs from the tip (top row) to the butt; its width runs
// once round the cue stick. The names, the colours and the picture sizes are in data/cue-sticks.json; the shapes are
// drawn here. All designs are our own: no maker's names, no logos, no copy of a real cue stick.
import * as THREE from '../lib/three.module.min.js';
import { makeNoise } from './textures.js';

const TAU = Math.PI * 2;
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const finCss = f => 'rgb(' + Math.round(f[0] * 255) + ',' + Math.round(f[1] * 255) + ',' + Math.round(f[2] * 255) + ')';
/** '#rrggbb' as [r, g, b], 0-255. @param {string} hex */
const hexRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const hash = (i, j, k) => { const h = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return h - Math.floor(h); };
/** A colour from three stops (dark, mid, light) by t, 0 to 1. */
function pal3(pal, t, o) {
  t = clamp01(t);
  const a = t < 0.5 ? pal[0] : pal[1], b = t < 0.5 ? pal[1] : pal[2], k = t < 0.5 ? t * 2 : t * 2 - 1;
  o.r = a[0] + (b[0] - a[0]) * k; o.g = a[1] + (b[1] - a[1]) * k; o.b = a[2] + (b[2] - a[2]) * k;
}

// ---------------------------------------------------------------- the data (data/cue-sticks.json)

/** @type {Promise<Object|null>|null} */
let loading = null;
/** @type {Object|null} */
let data = null;
/** Loads data/cue-sticks.json once (null if it cannot be loaded: every cue stick is then today's). @returns {Promise<Object|null>} */
export function preloadCueLooks() {
  if (!loading) {
    loading = fetch(new URL('../data/cue-sticks.json', import.meta.url))
      .then(r => { if (!r.ok) throw new Error('cue-sticks.json: ' + r.status); return r.json(); })
      .then(d => { data = d; return d; })
      .catch(e => { console.error('cue sticks:', e); return null; });
  }
  return loading;
}
/** data/cue-sticks.json once loaded, else null. */
export function cueLooksData() { return data; }

// ---------------------------------------------------------------- materials (colour, and the finish: clear coat, roughness, metal)

const mat = (fill, fin = [0.9, 0.27, 0], extra = {}) => ({ fill, fin, ...extra });
const EBONY = mat('#0d0b0a');
const BLACK = mat('#111010', [0.85, 0.25, 0]);
const IVORY = mat('#eadfc6', [0.85, 0.27, 0]);
const PEARL = mat('#eeeadf', [1, 0.15, 0], { pearl: true });
// brass under the lacquer: part metal, so it keeps its own gold under one lamp in a dark room (as the table's brass does)
const BRASS = mat('#c9a55c', [0.7, 0.26, 0.72]);
const RUBBER = mat('#151515', [0, 0.8, 0]);
const TIP = mat('#5b3a26', [0, 0.85, 0]);

// ---------------------------------------------------------------- the wood's figure: a value 0 to 1 for each point (a: turns round, s: metres from the tip)

/** Curly (flame) maple: soft bands across the grain that bend, swell, break up and fade, with fine long grain over them. */
function figureCurly(seed, wave = 9, depth = 1) {
  const n1 = makeNoise(seed, 4, 64), n2 = makeNoise(seed + 1, 8, 128), n3 = makeNoise(seed + 2, 3, 32), n4 = makeNoise(seed + 5, 5, 64), g1 = makeNoise(seed + 3, 128, 64), g2 = makeNoise(seed + 4, 32, 64);
  return (a, s) => {
    const ph = s * 1000 / wave + 2.6 * n1(a * 4, s * 9) + 0.8 * n2(a * 8, s * 46);
    let v = 0.6 * Math.sin(TAU * ph) + 0.4 * Math.sin(TAU * (ph * 0.617 + 1.9 * n4(a * 5, s * 6)));
    v = Math.pow(clamp01(0.5 + 0.5 * v), 1.5);
    const amp = smooth(0.18, 0.8, n3(a * 3, s * 6)) * 0.85 + 0.15;
    const grain = g1(a * 128, s * 9) * 0.6 + g2(a * 32, s * 4) * 0.4;
    return 0.42 + (v - 0.35) * 0.62 * amp * depth + (grain - 0.5) * 0.24;
  };
}
/** Straight grain: long streaks down the cue stick that wander a little. */
function figureStraight(seed, streak = 1) {
  const g1 = makeNoise(seed, 96, 64), g2 = makeNoise(seed + 1, 24, 64), g3 = makeNoise(seed + 2, 256, 64);
  return (a, s) => {
    const w = (g2(a * 24, s * 2.5) - 0.5) * 1.2;
    return 0.5 + (g1(a * 96 + w, s * 6) - 0.5) * 0.7 * streak + (g3(a * 256, s * 14) - 0.5) * 0.3 + (g2(a * 24, s * 3) - 0.5) * 0.4 * streak;
  };
}
/** Bird's-eye maple: soft clouds with small round "eyes", each a dark ring round a bright middle. */
function figureBirdseye(seed) {
  const base = figureStraight(seed, 0.45), cloud = makeNoise(seed + 5, 6, 64), NA = 14, pitch = 5.5;
  return (a, s) => {
    let t = 0.52 + (base(a, s) - 0.5) * 0.5 + (cloud(a * 6, s * 20) - 0.5) * 0.3;
    const ca = a * NA, cs = s * 1000 / pitch, i0 = Math.floor(ca), j0 = Math.floor(cs);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const i = i0 + di, j = j0 + dj, ii = ((i % NA) + NA) % NA;
      if (hash(ii, j, seed) > 0.4) continue;
      const ex = i + 0.2 + 0.6 * hash(ii, j, seed + 1), ey = j + 0.2 + 0.6 * hash(ii, j, seed + 2);
      const d = Math.hypot((ca - ex) * (78 / NA), (cs - ey) * pitch), rad = 0.4 + 0.45 * hash(ii, j, seed + 3);
      t += -0.17 * Math.exp(-(((d - rad) / 0.38) ** 2)) + 0.1 * Math.exp(-((d / (rad * 0.7)) ** 2));
    }
    return t;
  };
}
/**
 * Growth rings (item 173). A shaft is turned from a billet cut from a log, so its grain lines are where the tree's
 * yearly rings cross the shaft's surface. The pith lies far off to one side (pith mm away, toward pithAt turns round):
 * the rings cross the top as close, near-straight lines down the shaft and open into wider bands toward the sides.
 * The years differ in width (yearVary); the billet runs a touch off the shaft's line (runout mm per metre, so the lines
 * drift round and now and then end in a long thin point) and meanders a little (wander mm). Each year is pale earlywood
 * darkening into a band of latewood (of its own width) that ends sharply where the next year starts.
 * @param {Object} S  colours.shaft from data/cue-sticks.json  @param {number} seed  @param {(s:number) => number} radAt  mm radius at s
 * @returns {(a:number, s:number) => {year:number, f:number, late:number}}  year: which ring; f: how far through it, 0 to 1; late: its latewood, 0 to 1
 */
function growthRings(S, seed, radAt) {
  const ring = S.ring || 2.2, pith = S.pith || 110, vary = S.yearVary == null ? 1 : S.yearVary;
  const runout = (S.runout == null ? 6 : S.runout) / 1000, wander = S.wander == null ? 0.35 : S.wander;
  const ang = TAU * (S.pithAt == null ? 0.25 : S.pithAt), px = pith * Math.cos(ang), py = pith * Math.sin(ang);
  const nY = makeNoise(seed + 41, 64, 1), nW = makeNoise(seed + 42, 4, 64), nV = makeNoise(seed + 43, 8, 512), nL = makeNoise(seed + 44, 64, 1), nF = makeNoise(seed + 45, 64, 64);
  const out = { year: 0, f: 0, late: 0 };
  return (a, s) => {
    const r = radAt(s), th = TAU * a, mm = s * 1000;
    let d = Math.hypot(r * Math.cos(th) - px, r * Math.sin(th) - py) - pith + r;
    d += runout * mm + wander * ((nW(a * 4, mm / 140) - 0.5) * 1.6 + (nV(a * 8, mm / 25) - 0.5) * 0.5);
    // years of uneven width: a slow wobble in where each year reaches (gentle enough that no ring folds back)
    const y0 = d / ring, year = y0 + vary * 1.1 * (nY(y0 * 0.37, 0) - 0.5), yi = Math.floor(year), f = year - yi;
    const ls = 0.5 + 0.34 * nL(yi * 0.73, 0);   // where this year's latewood starts: a narrower or wider dark line
    // each line stronger in places and fainter in others along the shaft, as real grain comes and goes
    const show = 0.35 + 0.9 * smooth(0.2, 0.8, nF(yi * 0.9, mm / 70));
    out.late = show * smooth(ls, Math.min(0.97, ls + 0.24), f) * (1 - smooth(0.955, 1, f));
    out.year = yi; out.f = f;
    return out;
  };
}

/**
 * A shaft's figure (items 170, 173), in millimetres so it keeps its size as the shaft swells toward the joint: for each
 * point t, 0 to 1 (dark to light), and sh, about -0.5 to 0.5, how the point's lacquer catches the light (used by curly).
 * Every figure grows from the growth rings (see growthRings), with fine fibre, a soft long colour drift (drift) and each
 * year its own shade (yearTone); late: how dark the latewood lines are.
 *  straight: the rings alone.  curly: ripples across the shaft every `wave` mm that lean, bend and grow stronger and
 *  fainter along it (curly maple).  birdseye: small pale-centred eyes with soft darker rims (eyesRound, eyePitch mm,
 *  eyeShare, eyeSize), the grain bending round them.  open: the rings with a band of open pores (short dark dashes) at
 *  the start of each year (an open-grained wood).
 * @param {Object} S  colours.shaft from data/cue-sticks.json  @param {number} seed  @param {(s:number) => number} radAt  mm radius at s
 * @returns {(a:number, s:number) => {t:number, sh:number}}
 */
function shaftFigure(S, seed, radAt) {
  const out = { t: 0.5, sh: 0 }, kind = S.figure || 'straight', depth = S.depth == null ? 1 : S.depth;
  const late = S.late == null ? 0.4 : S.late, yearTone = S.yearTone == null ? 0.1 : S.yearTone, drift = S.drift == null ? 0.12 : S.drift;
  const rings = growthRings(S, seed, radAt);
  const fib = makeNoise(seed + 51, 192, 256), mot = makeNoise(seed + 52, 3, 64);
  /** The plain wood at a point (a may be pushed round a little by a bird's eye). */
  const grain = (a, s) => {
    const R = rings(a, s), mm = s * 1000;
    return 0.6 - late * R.late + (hash(R.year, 7, seed) - 0.5) * yearTone
      + (fib(a * 192, mm / 3) - 0.5) * 0.07 + (mot(a * 3, mm / 60) - 0.5) * drift;
  };
  if (kind === 'curly') {
    const wave = S.wave || 7, lean = S.lean == null ? 0.35 : S.lean;
    const cw = makeNoise(seed + 61, 2, 64), ca = makeNoise(seed + 62, 64, 1), cx = makeNoise(seed + 63, 3, 64), cs = makeNoise(seed + 64, 64, 1);
    return (a, s) => {
      const mm = s * 1000;
      // each ripple leans round the shaft (a slanted plane cut by a cylinder: a sine round it) and bends; the spacing
      // swells and closes slowly along it, so no two ripples sit the same distance apart
      const ph = mm / wave + lean * Math.sin(TAU * (a + 0.13)) + 2.8 * (cw(a * 2, mm / 90) - 0.5) + 0.9 * (cs(mm / 28, 0) - 0.5);
      const ri = Math.floor(ph);
      let f = ph - ri; f += 0.1 * Math.sin(TAU * f);   // a slightly steeper edge on one side
      const v = 0.5 - 0.5 * Math.cos(TAU * f);
      // each ripple its own strength (blended into the next, so never a hard step), stronger and fainter stretches
      // along the shaft (smoothly, never in blotches), a little uneven round it
      const own = 0.45 + 0.55 * (hash(ri, 3, seed) + (hash(ri + 1, 3, seed) - hash(ri, 3, seed)) * smooth(0.3, 1, f));
      const amp = own * (0.45 + 0.55 * smooth(0.25, 0.75, ca(mm / 80, 0))) * (0.88 + 0.24 * (cx(a * 3, mm / 50) - 0.5));
      out.t = grain(a, s) + (v - 0.5) * depth * amp * 0.5; out.sh = (v - 0.5) * amp;
      return out;
    };
  }
  if (kind === 'birdseye') {
    const NA = S.eyesRound || 9, pitch = S.eyePitch || 6, share = S.eyeShare == null ? 0.5 : S.eyeShare, size = S.eyeSize || 1;
    return (a, s) => {
      const mm = s * 1000, circ = TAU * radAt(s), ca = a * NA, cs = mm / pitch, i0 = Math.floor(ca), j0 = Math.floor(cs);
      let push = 0, eye = 0;
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        const i = i0 + di, j = j0 + dj, ii = ((i % NA) + NA) % NA;
        if (hash(ii, j, seed) > share) continue;
        const ex = i + 0.1 + 0.8 * hash(ii, j, seed + 1), ey = j + 0.1 + 0.8 * hash(ii, j, seed + 2);
        const dx = (ca - ex) * circ / NA, dz = (cs - ey) * pitch / 1.35;   // a touch longer along the grain
        const d = Math.hypot(dx, dz), rad = (0.55 + 0.5 * hash(ii, j, seed + 3)) * size;
        // the grain lines bow out round the eye
        push += Math.sign(dx) * rad * 0.45 * Math.exp(-((d / (rad * 2.2)) ** 2));
        // the eye: a small pale middle, a little off centre, in a soft darker rim that is heavier on one side and
        // trails a touch along the grain (an even ring all round reads as a bubble)
        const ox = (hash(ii, j, seed + 4) - 0.5) * rad * 0.6, side = 0.55 + 0.45 * Math.cos(Math.atan2(dz, dx) - TAU * hash(ii, j, seed + 5));
        const tail = Math.exp(-((dx / (rad * 0.5)) ** 2)) * Math.exp(-((Math.max(0, Math.abs(dz) - rad) / (rad * 1.6)) ** 2));
        eye += 0.15 * Math.exp(-((Math.hypot(dx - ox, dz) / (rad * 0.5)) ** 2)) - 0.2 * side * Math.exp(-(((d - rad) / (rad * 0.36)) ** 2)) - 0.05 * tail;
      }
      out.t = grain(a - push / circ, s) + depth * eye; out.sh = 0;
      return out;
    };
  }
  if (kind === 'open') {
    const pr = makeNoise(seed + 32, 160, 512);
    return (a, s) => {
      const R = rings(a, s), mm = s * 1000;
      // the open pores of each year's earlywood: a band just after the sharp line, flecked with short dark dashes
      const band = smooth(0, 0.05, R.f) * (1 - smooth(0.12, 0.3, R.f));
      const pore = band * smooth(0.52, 0.72, pr(a * 160, mm / 1.4));
      out.t = grain(a, s) - depth * (0.12 * band + 0.24 * pore); out.sh = 0;
      return out;
    };
  }
  return (a, s) => { out.t = grain(a, s); out.sh = 0; return out; };
}
/** A wood: its three colours, its figure, and its lacquer. */
const wood = (pal, fig, fin = [0.9, 0.27]) => (a, s, o) => { pal3(pal, fig(a, s), o); o.cc = fin[0]; o.ro = fin[1]; };

// ---------------------------------------------------------------- the wraps (colour, finish and relief for each point)

/** Pressed linen thread wound round the butt, flecked here and there with a second colour. */
function wrapLinen(base, speck, seed, share = 0.1) {
  return (a, s, o) => {
    const row = s * 1000 / 0.5, j = Math.floor(row), fr = row - j, dome = 1 - Math.abs(fr - 0.5) * 2;
    const tw = 0.5 + 0.5 * Math.sin(TAU * (a * 230 + j * 0.37));
    const cell = a * 64 + hash(j, 1, seed), ci = Math.floor(cell), fc = cell - ci;
    const sp = hash(((ci % 64) + 64) % 64, j, seed) < share ? smooth(0, 0.18, fc) * smooth(0, 0.18, 1 - fc) * 0.75 : 0;
    const k = 0.6 + 0.32 * dome + 0.08 * tw;
    o.r = (base[0] + (speck[0] - base[0]) * sp) * k; o.g = (base[1] + (speck[1] - base[1]) * sp) * k; o.b = (base[2] + (speck[2] - base[2]) * sp) * k;
    o.cc = 0.05; o.ro = 0.86; o.h = 0.4 + 0.2 * dome;
  };
}
/** Leather with a fine pebble grain and a hand-stitched seam down one side. */
function wrapLeather(pal, seed, seamAt = 0.58, thread = [150, 112, 70], circ = 82) {
  const p1 = makeNoise(seed, 128, 128), p2 = makeNoise(seed + 1, 64, 128), p3 = makeNoise(seed + 2, 5, 64), pitch = 2.7, reach = 1.7;
  return (a, s, o) => {
    const g = p1(a * 128, s * 1400), g2 = p2(a * 64, s * 700);
    const t = 0.5 + (g - 0.5) * 0.14 + (g2 - 0.5) * 0.12 + (p3(a * 5, s * 12) - 0.5) * 0.4;
    pal3(pal, t, o); o.cc = 0.15; o.ro = 0.5 + (1 - g) * 0.2; o.h = 0.42 + (g - 0.5) * 0.4 + (g2 - 0.5) * 0.25;
    let da = a - seamAt; da -= Math.round(da); const x = da * circ, ax = Math.abs(x);
    if (ax < reach + 0.8) {
      if (ax < 0.28) { const k = 0.5 + ax; o.r *= k; o.g *= k; o.b *= k; o.h = 0.2 + ax; }
      const q = s * 1000 / pitch, y = (q - Math.floor(q)) * pitch;
      const ex = reach, ey = pitch * 0.6, l2 = ex * ex + ey * ey;
      const k = clamp01((ax * ex + y * ey) / l2), d = Math.hypot(ax - ex * k, y - ey * k);
      if (d < 0.24) { const sh = 0.7 + 0.3 * (1 - d / 0.24); o.r = thread[0] * sh; o.g = thread[1] * sh; o.b = thread[2] * sh; o.h = 0.72; o.ro = 0.8; o.cc = 0; }
      else if (Math.hypot(ax - ex, y - ey) < 0.36) { o.r *= 0.45; o.g *= 0.45; o.b *= 0.45; o.h = 0.22; }
    }
  };
}
/** A snakeskin look: small diamond scales, each one colour, in bone and tan with dark saddles (nature's pattern). */
function wrapSnake(col, seed, NA = 36, pitch = 2.5) {
  const nb = makeNoise(seed, 5, 64), nc = makeNoise(seed + 1, 9, 64);
  return (a, s, o) => {
    const ca = a * NA, cs = s * 1000 / pitch;
    let ci = Math.round(ca), cj = Math.round(cs), du = ca - ci, dv = cs - cj, d = Math.abs(du) + Math.abs(dv);
    const ci2 = Math.round(ca - 0.5) + 0.5, cj2 = Math.round(cs - 0.5) + 0.5, du2 = ca - ci2, dv2 = cs - cj2, d2 = Math.abs(du2) + Math.abs(dv2);
    if (d2 < d) { ci = ci2; cj = cj2; du = du2; dv = dv2; d = d2; }
    const u = (((ci / NA) % 1) + 1) % 1, v = nb(u * 5, cj * 0.06) * 0.72 + nc(u * 9, cj * 0.15) * 0.28;
    const jit = hash(Math.round(ci * 2), Math.round(cj * 2), seed);
    const c = v > 0.585 ? col.saddle : v > 0.545 ? col.edge : v < 0.34 ? col.pale : col.mid;
    const e = smooth(0.34, 0.5, d), k = (0.86 + 0.2 * jit) * (1 - 0.5 * e) * (1 - 0.35 * dv);
    o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
    o.cc = 0.3 * (1 - e); o.ro = 0.42 + 0.3 * e; o.h = 0.5 + 0.3 * (1 - d * 2) - 0.25 * e - 0.25 * dv;
  };
}
/** A crocodile look: rows of big rounded tiles of uneven width, glossy on the tiles and dull in the fine creases. */
function wrapCroc(pal, seed, NA = 8, pitch = 9, circ = 82) {
  const g = makeNoise(seed, 128, 128), wv = makeNoise(seed + 1, 4, 64), tw = circ / NA;
  const jit = (i, j) => (hash(((i % NA) + NA) % NA, j, seed) - 0.5) * 0.56;
  return (a, s, o) => {
    const cs = s * 1000 / pitch + 0.55 * (wv(a * 4, s * 30) - 0.5), j = Math.floor(cs), fv = cs - j;
    const ca = a * NA + Math.floor(hash(j, 7, seed) * NA) + hash(j, 3, seed);
    let i = Math.floor(ca), e0 = i + jit(i, j), e1 = i + 1 + jit(i + 1, j);
    if (ca < e0) { i--; e1 = e0; e0 = i + jit(i, j); } else if (ca > e1) { i++; e0 = e1; e1 = i + 1 + jit(i + 1, j); }
    const dx = Math.min((ca - e0) * tw, (e1 - ca) * tw), dz = Math.min(fv * pitch, (1 - fv) * pitch);
    const rc = 1.6, dm = dx < rc && dz < rc ? rc - Math.hypot(rc - dx, rc - dz) : Math.min(dx, dz);
    const h = smooth(0.05, 1.0, dm), fine = g(a * 128, s * 1300), big = hash(((i % NA) + NA) % NA, j, seed + 9);
    pal3(pal, 0.1 + (0.66 + 0.16 * big) * h + (fine - 0.5) * 0.12, o);
    o.cc = h; o.ro = 0.26 + 0.5 * (1 - h); o.h = 0.34 + 0.2 * h + 0.14 * smooth(0, 4.5, dm) + (fine - 0.5) * 0.04;
  };
}

// ---------------------------------------------------------------- the painter

class CuePainter {
  /**
   * @param {number} L  the cue stick's length, metres  @param {{name:string, z:number}[]} marks  where each part starts
   * @param {(s:number) => number} radiusAt  its radius s metres from the tip  @param {number} W  @param {number} H
   * @param {boolean} [colourOnly]  only the colour picture (the Settings preview)
   */
  constructor(L, marks, radiusAt, W, H, colourOnly = false) {
    this.L = L; this.W = W; this.H = H; this.r = radiusAt;
    this.M = {}; for (const m of marks) this.M[m.name] = m.z;
    const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
    this.colC = mk(); this.finC = colourOnly ? null : mk(); this.bmpC = colourOnly ? null : mk();
    this.c = this.colC.getContext('2d', { willReadFrequently: true });
    this.f = this.finC ? this.finC.getContext('2d', { willReadFrequently: true }) : null;
    this.b = this.bmpC ? this.bmpC.getContext('2d', { willReadFrequently: true }) : null;
    if (this.f) { this.f.fillStyle = finCss([0.8, 0.3, 0]); this.f.fillRect(0, 0, W, H); }
    if (this.b) { this.b.fillStyle = 'rgb(128,128,128)'; this.b.fillRect(0, 0, W, H); }
    this.al = H / (L * 1000);   // pixels per millimetre along the cue stick
  }
  /** The picture row for a distance from the tip. */
  y(z) { return z / this.L * this.H; }
  /** Pixels per millimetre round the cue stick, z metres from the tip. */
  ax(z) { return this.W / (TAU * this.r(z) * 1000); }
  /** The pictures to paint a material on: [context, style]. */
  _layers(m) {
    const L = [[this.c, m.fill]];
    if (this.f && m.fin) L.push([this.f, finCss(m.fin)]);
    if (this.b) L.push([this.b, 'rgb(128,128,128)']);
    return L;
  }
  /** Fills a path (in picture pixels) on all the pictures, three times across so it wraps round the cue stick. */
  _fill(path, m, box) {
    const W = this.W;
    for (const [g, style] of this._layers(m)) {
      for (const dx of [-W, 0, W]) {
        g.save(); g.translate(dx, 0); g.beginPath(); path(g); g.fillStyle = style; g.fill();
        if (g === this.c && m.pearl && box) {   // mother of pearl: faint bands of green, rose and blue across the shell
          g.clip();
          const gr = g.createLinearGradient(box[0], box[1], box[2], box[1] + (box[3] - box[1]) * 0.8 + 6);
          gr.addColorStop(0, 'rgba(255,255,255,0.25)'); gr.addColorStop(0.18, 'rgba(160,214,202,0.5)'); gr.addColorStop(0.36, 'rgba(255,250,240,0.1)');
          gr.addColorStop(0.55, 'rgba(232,186,206,0.45)'); gr.addColorStop(0.74, 'rgba(250,246,230,0.15)'); gr.addColorStop(0.9, 'rgba(170,196,232,0.42)'); gr.addColorStop(1, 'rgba(255,255,255,0.2)');
          g.fillStyle = gr; g.fillRect(box[0] - 2, box[1] - 2, box[2] - box[0] + 4, box[3] - box[1] + 4);
        }
        g.restore();
      }
    }
  }
  /** A shape from points [mm round, mm along] about the place (u turns round, z metres from the tip). */
  polyMM(u, z, pts, m) {
    const P = pts.map(([dx, dz]) => { const zz = z + dz / 1000; return [u * this.W + dx * this.ax(zz), this.y(zz)]; });
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    this._fill(g => { g.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) g.lineTo(P[i][0], P[i][1]); g.closePath(); }, m, [x0, y0, x1, y1]);
  }
  /** A whole ring between two distances from the tip. */
  band(z0, z1, m) {
    const y0 = this.y(z0), h = Math.max(1, this.y(z1) - y0);
    for (const [g, style] of this._layers(m)) { g.fillStyle = style; g.fillRect(0, y0, this.W, h); }
  }
  /** Part of a ring: from u0 to u1 turns round. */
  block(u0, u1, z0, z1, m) {
    const W = this.W, y0 = this.y(z0), y1 = this.y(z1);
    this._fill(g => g.rect(u0 * W, y0, (u1 - u0) * W, y1 - y0), m, [u0 * W, y0, u1 * W, y1]);
  }
  /** A four-sided shape from [turns round, metres from the tip] corners. */
  quad(pts, m) {
    const P = pts.map(([u, z]) => [u * this.W, this.y(z)]);
    this._fill(g => { g.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) g.lineTo(P[i][0], P[i][1]); g.closePath(); }, m, null);
  }
  /** A diamond len long (along) and wid wide; notch above 0 pulls its sides inward (a four-point star). */
  diamond(u, z, len, wid, m, notch = 0) {
    const a = len / 2, b = wid / 2;
    if (!notch) { this.polyMM(u, z, [[0, -a], [b, 0], [0, a], [-b, 0]], m); return; }
    const X = (dx, dz) => u * this.W + dx * this.ax(z + dz / 1000), Y = dz => this.y(z + dz / 1000), k = (1 - notch) / 2;
    this._fill(g => {
      g.moveTo(X(0, -a), Y(-a));
      g.quadraticCurveTo(X(b * k, -a * k), Y(-a * k), X(b, 0), Y(0)); g.quadraticCurveTo(X(b * k, a * k), Y(a * k), X(0, a), Y(a));
      g.quadraticCurveTo(X(-b * k, a * k), Y(a * k), X(-b, 0), Y(0)); g.quadraticCurveTo(X(-b * k, -a * k), Y(-a * k), X(0, -a), Y(-a));
    }, m, [X(-b, 0), Y(-a), X(b, 0), Y(a)]);
  }
  /** A diamond set in a thin border of another material. */
  inlay(u, z, len, wid, m, rim = BLACK, t = 0.4, notch = 0) {
    this.diamond(u, z, len + t * 2 * (len / wid) * 0.55, wid + t * 2, rim, notch);
    this.diamond(u, z, len, wid, m, notch);
  }
  /** A round dot, r millimetres. */
  dot(u, z, r, m, rim = null, t = 0.35) {
    const cx = u * this.W, cy = this.y(z), kx = this.ax(z), ky = this.al;
    if (rim) this._fill(g => g.ellipse(cx, cy, (r + t) * kx, (r + t) * ky, 0, 0, TAU), rim, null);
    this._fill(g => g.ellipse(cx, cy, r * kx, r * ky, 0, 0, TAU), m, [cx - r * kx, cy - r * ky, cx + r * kx, cy + r * ky]);
  }
  /** A classic point: a long thin triangle, base at zBase and tip at zTip, hb mm half wide at the base, built from veneers. */
  point(u, zBase, zTip, hb, layers) {
    const len = Math.abs(zTip - zBase) * 1000, dir = zTip < zBase ? -1 : 1, sinA = hb / Math.hypot(hb, len);
    for (const [m, t] of layers) {
      const h = hb - t, back = t / sinA;
      if (h <= 0.05 || back >= len) continue;
      this.polyMM(u, zBase, [[-h, 0], [0, dir * (len - back)], [h, 0]], m);
    }
  }
  /**
   * A long blade (a lens that swells and tapers to a hair at both ends) from z0 to z1, half mm half wide at its fullest,
   * built from veneers. peak: where it is fullest, 0 to 1; power: how blunt its ends; twist: how far it winds round, in turns.
   */
  blade(u, z0, z1, half, layers, peak = 0.5, power = 0.6, twist = 0) {
    const N = 96, len = z1 - z0, W = this.W;
    const X = (k, dx) => (u + twist * (k - 0.5)) * W + dx * this.ax(z0 + k * len), Y = k => this.y(z0 + k * len);
    for (const [m, t] of layers) {
      const ks = [], ws = [];
      for (let i = 0; i <= N; i++) {
        const k = i / N, kk = k < peak ? 0.5 * k / peak : 0.5 + 0.5 * (k - peak) / (1 - peak);
        const w = half * Math.pow(Math.sin(Math.PI * kk), power) - t;
        if (w > 0) { ks.push(k); ws.push(w); }
      }
      if (ks.length < 2) continue;
      const ka = Math.max(0, ks[0] - 0.7 / N), kb = Math.min(1, ks[ks.length - 1] + 0.7 / N);
      this._fill(g => {
        g.moveTo(X(ka, 0), Y(ka));
        for (let i = 0; i < ks.length; i++) g.lineTo(X(ks[i], ws[i]), Y(ks[i]));
        g.lineTo(X(kb, 0), Y(kb));
        for (let i = ks.length - 1; i >= 0; i--) g.lineTo(X(ks[i], -ws[i]), Y(ks[i]));
        g.closePath();
      }, m, null);
    }
  }
  /** Part of a circle's outline: radius r, w wide, from angle a0 to a1 (0 = round the cue stick, a quarter turn = toward the butt). */
  arc(u, z, r, a0, a1, w, m) {
    const N = 28, O = [], I = [];
    for (let i = 0; i <= N; i++) { const a = a0 + (a1 - a0) * i / N; O.push([r * Math.cos(a), r * Math.sin(a)]); I.push([(r - w) * Math.cos(a), (r - w) * Math.sin(a)]); }
    this.polyMM(u, z, [...O, ...I.reverse()], m);
  }
  /** A straight line between two points given in millimetres about (u, z), w wide. */
  line(u, z, x0, z0, x1, z1, w, m) {
    const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz) || 1, nx = -dz / l * w / 2, nz = dx / l * w / 2;
    this.polyMM(u, z, [[x0 + nx, z0 + nz], [x1 + nx, z1 + nz], [x1 - nx, z1 - nz], [x0 - nx, z0 - nz]], m);
  }
  /** Paints every point between two distances from the tip with fn(a, s, o): a turns round, s metres from the tip. */
  pixels(z0, z1, fn) {
    const W = this.W, y0 = Math.max(0, Math.round(this.y(z0))), y1 = Math.min(this.H, Math.round(this.y(z1))), n = y1 - y0;
    if (n <= 0) return;
    const ci = this.c.getImageData(0, y0, W, n), fi = this.f ? this.f.getImageData(0, y0, W, n) : null, bi = this.b ? this.b.getImageData(0, y0, W, n) : null;
    const o = { r: 0, g: 0, b: 0, cc: 0.9, ro: 0.27, me: 0, h: 0.5 };
    for (let j = 0; j < n; j++) {
      const s = (y0 + j + 0.5) / this.H * this.L;
      for (let i = 0; i < W; i++) {
        o.cc = 0.9; o.ro = 0.27; o.me = 0; o.h = 0.5;
        fn((i + 0.5) / W, s, o);
        const p = (j * W + i) * 4;
        ci.data[p] = o.r; ci.data[p + 1] = o.g; ci.data[p + 2] = o.b; ci.data[p + 3] = 255;
        if (fi) { fi.data[p] = o.cc * 255; fi.data[p + 1] = o.ro * 255; fi.data[p + 2] = o.me * 255; fi.data[p + 3] = 255; }
        if (bi) { const h = clamp01(o.h) * 255; bi.data[p] = h; bi.data[p + 1] = h; bi.data[p + 2] = h; bi.data[p + 3] = 255; }
      }
    }
    this.c.putImageData(ci, 0, y0); if (fi) this.f.putImageData(fi, 0, y0); if (bi) this.b.putImageData(bi, 0, y0);
  }
  /**
   * Rings one after another from z on: [[mm, kind, ...], ...]. Kinds: 'line' material; 'dash' n, A, B; 'check' n, rows, A, B;
   * 'chevron' n, A, B (herringbone); 'dots' n, ground, dot, r; 'diamonds' n, ground, diamond, wid. Returns where the last ring ends.
   */
  rings(z, list) {
    for (const [mm, kind, ...A] of list) {
      const z1 = z + mm / 1000;
      if (kind === 'line') this.band(z, z1, A[0]);
      else if (kind === 'dash') {
        const [n, a, b] = A; this.band(z, z1, BLACK);
        const gap = 0.3 * this.ax(z) / this.W;
        for (let k = 0; k < 2 * n; k++) this.block(k / (2 * n) + gap / 2, (k + 1) / (2 * n) - gap / 2, z, z1, k % 2 ? b : a);
      } else if (kind === 'check') {
        const [n, rows, a, b] = A; this.band(z, z1, a);
        for (let r = 0; r < rows; r++) for (let k = 0; k < 2 * n; k++) if ((k + r) % 2) this.block(k / (2 * n), (k + 1) / (2 * n), z + (z1 - z) * r / rows, z + (z1 - z) * (r + 1) / rows, b);
      } else if (kind === 'chevron') {
        const [n, a, b] = A, zm = (z + z1) / 2, w = 1 / (2 * n); this.band(z, z1, a);
        for (let k = 0; k < 2 * n + 1; k += 2) {
          this.quad([[k * w, z], [(k + 1) * w, z], [(k + 2) * w, zm], [(k + 1) * w, zm]], b);
          this.quad([[(k + 1) * w, zm], [(k + 2) * w, zm], [(k + 1) * w, z1], [k * w, z1]], b);
        }
      } else if (kind === 'dots') {
        const [n, ground, d, r] = A; this.band(z, z1, ground);
        for (let k = 0; k < n; k++) this.dot((k + 0.5) / n, (z + z1) / 2, r, d);
      } else if (kind === 'diamonds') {
        const [n, ground, d, wid] = A; this.band(z, z1, ground);
        for (let k = 0; k < n; k++) this.diamond((k + 0.5) / n, (z + z1) / 2, mm * 0.84, wid, d);
      }
      z = z1;
    }
    return z;
  }
  /**
   * The leather tip and the ivory ferrule (items 171, 174), from the design's colours: tip (its leather: dark, mid,
   * light) and ferrule (its ivory's colour); how they are drawn is in data/cue-sticks.json tipLeather and ivory.
   * @param {Object} C  the design's colours  @param {number} seed
   */
  front(C, seed) {
    this.tip(C.tip, seed);
    this.ivory(C.ferrule || IVORY.fill, seed + 1);
  }
  /**
   * Dyed leather pressed in layers: each layer a slightly different shade with a fine darker seam between, a fine
   * fibre over it, matte; the domed face a little paler, greyer and duller from chalk and play.
   * @param {number[][]|undefined} pal  dark, mid, light (0-255); none: the brown of today's tip  @param {number} seed
   */
  tip(pal, seed) {
    const M = this.M, T = (data && data.tipLeather) || {};
    if (!pal) { this.band(0, M.ferrule, TIP); this.band(0, 0.0025, mat('#6e4a33', [0, 0.95, 0])); return; }
    const layer = T.layer || 1.2, seam = T.seam == null ? 0.3 : T.seam, tone = T.layerTone == null ? 0.16 : T.layerTone;
    const wear = T.face == null ? 0.35 : T.face, fibre = makeNoise(seed + 71, 96, 64), wob = makeNoise(seed + 72, 3, 64), thick = makeNoise(seed + 73, 64, 1);
    this.pixels(0, M.ferrule, (a, s, o) => {
      // the layers differ a little in thickness and are not quite level round the tip
      const mm = s * 1000, q0 = mm / layer, q = q0 + 0.7 * (thick(q0 * 0.6, 0) - 0.5) + 0.3 * (wob(a * 3, mm * 0.4) - 0.5), li = Math.floor(q), f = q - li;
      const sm = Math.max(Math.exp(-((f / 0.09) ** 2)), Math.exp(-(((1 - f) / 0.09) ** 2)));   // the seam between two layers
      const fb = fibre(a * 96, mm * 3) - 0.5;
      pal3(pal, 0.55 + (hash(li, 5, seed) - 0.5) * tone + fb * 0.14 - seam * sm, o);
      // the face (the dome, the first 3 mm): chalk and wear take some of the dye's depth
      const w = wear * (1 - smooth(1.8, 3.2, mm));
      if (w > 0) {
        const y = 0.3 * o.r + 0.59 * o.g + 0.11 * o.b + 18;
        o.r += (y - o.r) * w; o.g += (y - o.g) * w; o.b += (y - o.b) * w;
      }
      o.cc = 0; o.ro = 0.84 + 0.1 * w + fb * 0.06; o.me = 0; o.h = 0.5 - 0.22 * sm + fb * 0.1;
    });
  }
  /**
   * The ferrule: its own shade of ivory with a faint natural texture, very fine streaks down its length and a soft
   * unevenness (data/cue-sticks.json ivory: streak, mottle, how strong). @param {string} hex  @param {number} seed
   */
  ivory(hex, seed) {
    const M = this.M, I = (data && data.ivory) || {}, [r, g, b] = hexRgb(hex);
    const streak = I.streak == null ? 0.03 : I.streak, mottle = I.mottle == null ? 0.02 : I.mottle;
    const ns = makeNoise(seed + 81, 160, 16), nf = makeNoise(seed + 82, 48, 16), nm = makeNoise(seed + 83, 4, 16);
    this.pixels(M.ferrule, M.shaft, (a, s, o) => {
      const mm = s * 1000;
      const k = 1 + streak * ((ns(a * 160, mm / 9) - 0.5) * 0.7 + (nf(a * 48, mm / 14) - 0.5) * 1.3) + mottle * (nm(a * 4, mm / 8) - 0.5) * 2;
      // a darker streak is a touch more yellow, as old ivory is
      o.r = r * k; o.g = g * k; o.b = b * Math.pow(k, 1.6);
      o.cc = 0.6; o.ro = 0.3 + (k - 1) * 0.4; o.me = 0;
    });
  }
  /**
   * The ring just behind the ferrule (items 169, 172): the design's rings, each one wider by frontRing.width and its
   * colours a touch brighter and shinier by frontRing.lift (data/cue-sticks.json; width 1 and lift 0: as in 0.506).
   * Black hairlines keep their colour. @param {Array} list  rings as for rings()
   */
  frontRing(list) {
    const F = (data && data.frontRing) || {}, w = F.width || 1, lift = F.lift || 0;
    const up = m => {
      if (!lift || m === BLACK || m === EBONY) return m;
      // a little richer (further from its own grey) and a little brighter
      const c = hexRgb(m.fill), y = (c[0] + c[1] + c[2]) / 3, k = 1 + 0.35 * lift;
      const v = c.map(x => Math.round(Math.max(0, Math.min(255, (y + (x - y) * (1 + 0.6 * lift)) * k))));
      const fin = m.fin || [0.9, 0.27, 0];
      return mat('rgb(' + v.join(',') + ')', [Math.min(1, fin[0] + 0.1 * lift), fin[1] * (1 - 0.4 * lift), fin[2]]);
    };
    return this.rings(this.M.shaft, list.map(([mm, kind, ...A]) => [mm * w, kind, ...A.map(x => (x && x.fill ? up(x) : x))]));
  }
  /**
   * The shaft (items 170, 173): each design's own wood, from its colours.shaft in data/cue-sticks.json: wood (dark, mid,
   * light), its growth rings and figure ('straight', 'curly', 'birdseye' or 'open'; see growthRings and shaftFigure),
   * contrast, finish [clear coat, roughness], and
   * tipShade [r, g, b, strength]: the touch of hands and chalk toward the tip (none for a black shaft). A design
   * without one gets plain pale maple.
   */
  shaft(spec, seed = 5) {
    const M = this.M, S = spec || {};
    const P = S.wood || [[211, 182, 132], [232, 209, 163], [243, 227, 191]], fin = S.finish || [0.7, 0.35], k = S.contrast == null ? 0.7 : S.contrast;
    const fig = shaftFigure(S, seed, s => this.r(s) * 1000), sheen = S.sheen || 0;
    this.pixels(M.shaft, M.joint, (a, s, o) => {
      const f = fig(a, s);
      pal3(P, 0.5 + (f.t - 0.5) * k, o);
      // the figure catches the light a little differently band to band (curly maple's shimmer): a touch of roughness
      o.cc = fin[0]; o.ro = fin[1] + f.sh * sheen;
    });
    const T = S.tipShade === undefined ? [120, 100, 70, 0.18] : S.tipShade;
    if (T) {   // it darkens a touch toward the tip from hands and chalk, as the game's does
      const g = this.c.createLinearGradient(0, this.y(M.shaft), 0, this.y(M.shaft + 0.3)), c = 'rgba(' + T[0] + ',' + T[1] + ',' + T[2] + ',';
      g.addColorStop(0, c + T[3] + ')'); g.addColorStop(1, c + '0)');
      this.c.fillStyle = g; this.c.fillRect(0, this.y(M.shaft), this.W, this.y(M.shaft + 0.3) - this.y(M.shaft));
    }
  }
  /** The butt cap and the rubber bumper. */
  back(cap = BLACK) { const M = this.M; this.band(M.cap, M.bumper, cap); this.band(M.bumper, this.L, RUBBER); }
}

/** n places evenly round the cue stick, the first on top (where the camera looks down on it). */
const round = (n, fn, turn = 0) => { for (let k = 0; k < n; k++) fn((((0.5 + (k + turn) / n) % 1) + 1) % 1, k); };

// ---------------------------------------------------------------- the designs (C: the design's colours from data/cue-sticks.json)

/** Teal Flame: teal-stained flame maple, four long ebony points with ivory and gold veneers, black linen. */
function tealFlame(p, C) {
  const M = p.M, teal = C.wood, TEAL = mat(C.accent), GOLD = mat(C.gold);
  const pack = [[0.5, 'line', BRASS], [0.4, 'line', BLACK], [0.9, 'line', IVORY], [0.4, 'line', BLACK], [3.2, 'dash', 12, TEAL, IVORY], [0.4, 'line', BLACK], [0.9, 'line', IVORY], [0.4, 'line', BLACK], [0.5, 'line', BRASS]];   // 7.6 mm
  const veneers = [[BLACK, 0], [IVORY, 0.35], [BLACK, 0.85], [GOLD, 1.1], [EBONY, 1.6]];
  p.front(C, 5); p.shaft(C.shaft, 5);
  p.frontRing([[0.4, 'line', BLACK], [1.2, 'line', TEAL], [0.4, 'line', BRASS], [0.4, 'line', BLACK]]);
  p.rings(M.joint, [[3, 'line', BLACK], [0.6, 'line', BRASS], [6.4, 'line', IVORY], [0.6, 'line', BRASS], ...pack, [5.8, 'line', BLACK]]);
  p.pixels(M.forearm, M.wrap, wood(teal, figureCurly(11, 9)));
  round(4, u => p.blade(u, M.forearm + 0.02, M.wrap - 0.006, 1.5, [[BLACK, 0], [IVORY, 0.3], [BLACK, 0.85]], 0.72, 0.5), 0.5);
  round(4, u => {
    p.point(u, M.wrap, M.forearm + 0.05, 8.8, veneers);
    p.inlay(u, M.wrap - 0.062, 24, 5.6, PEARL, IVORY, 0.3, 0.45);
    p.dot(u, M.wrap - 0.088, 1.0, PEARL);
    p.dot(u, M.wrap - 0.02, 1.3, PEARL);
    p.inlay(u, M.forearm + 0.034, 13, 3.6, IVORY, BLACK, 0.4, 0.3);
  });
  p.rings(M.wrap - 0.0076, pack);
  p.pixels(M.wrap, M.sleeve, wrapLinen(C.wrap, C.fleck, 3, 0.1));
  const z0 = p.rings(M.sleeve, pack), z1 = M.cap - 0.0076, zm = (z0 + z1) / 2;
  p.pixels(z0, z1, wood(teal, figureCurly(19, 9)));
  round(4, u => {
    p.blade(u, z0 + 0.012, z1 - 0.012, 6.6, veneers, 0.5, 0.75);
    p.inlay(u, zm, 26, 5.6, PEARL, IVORY, 0.3, 0.45);
    p.dot(u, zm - 0.024, 1.0, PEARL); p.dot(u, zm + 0.024, 1.0, PEARL);
  });
  round(4, u => { p.blade(u, z0 + 0.03, z1 - 0.03, 1.2, [[BLACK, 0], [IVORY, 0.3]], 0.5, 0.5); p.inlay(u, zm, 9, 3.4, IVORY, BLACK, 0.4, 0.3); }, 0.5);
  p.rings(z1, pack);
  p.back(BLACK); p.rings(M.cap + 0.004, [[0.5, 'line', BRASS]]);
}

/**
 * Pinstripe: all black, with long blades that wind slowly round the butt; a plain black shaft; pearl stars. The mock-up's
 * first design with its lines changed on Jon's word (2026-12-04: "the stripes are too thin and just look brown now i
 * want the red/turquoise to stand out", then "you can add a white line too"): each blade is now a hair of gold at its
 * edge, a broad red stripe, a fine white line, a broad turquoise stripe (each stripe about twice the mock-up's), black
 * hairs between, the ebony core in the middle; neighbouring blades swap which colour leads, so red and turquoise take
 * turns all the way round. The mock-up's gold and ivory fill lines (which muddied the colours to brown) are gone.
 */
function pinstripe(p, C) {
  const M = p.M, GOLD = mat(C.gold, [0.8, 0.26, 0.5]), RED = mat(C.red, [0.95, 0.22, 0]), TURQ = mat(C.turquoise, [0.95, 0.22, 0]), ebony = C.wood;
  const WHITE = mat(C.white || '#f3eee2', [0.95, 0.2, 0]);
  // [material, how far in from the blade's edge, mm]: the gold hair, a broad stripe, a fine white line between black
  // hairs (Jon, 2026-12-04: "you can add a white line too"), the second broad stripe, then the ebony core
  const lines = (A, B) => [[GOLD, 0], [BLACK, 0.14], [A, 0.28], [BLACK, 1.46], [WHITE, 1.62], [BLACK, 2.0], [B, 2.16], [BLACK, 3.34], [EBONY, 3.5]];
  const lead = k => (k % 2 ? lines(TURQ, RED) : lines(RED, TURQ));
  const collar = [[0.5, 'line', BRASS], [1.2, 'line', IVORY], [0.5, 'line', BRASS]];
  p.front(C, 7); p.shaft(C.shaft, 7);
  // item 169: a thin ring of its own red, white and turquoise just behind the ferrule
  p.frontRing([[0.3, 'line', BLACK], [0.8, 'line', RED], [0.35, 'line', WHITE], [0.8, 'line', TURQ], [0.3, 'line', BLACK]]);
  p.rings(M.joint, [[2, 'line', BLACK], ...collar, [15.6, 'line', BLACK], ...collar, [2, 'line', BLACK]]);
  p.pixels(M.forearm, M.cap, wood(ebony, figureStraight(23, 0.8), [0.95, 0.22]));
  const T = 1 / 3, zA = M.forearm + 0.012, zB = M.sleeve + 0.022;
  const at = (u, z) => u + T * ((z - zA) / (zB - zA) - 0.5);   // where a line that is at u half way along has wound to at z
  round(6, (u, k) => p.blade(u, zA, zB, 4.6, lead(k), 0.6, 0.5, T));
  round(6, u => {
    const zs = M.forearm + 0.19;
    p.inlay(at(u, zs), zs, 11, 4.2, PEARL, BLACK, 0.45, 0.55);
    p.dot(at(u, zs - 0.011), zs - 0.011, 0.6, PEARL); p.dot(at(u, zs + 0.011), zs + 0.011, 0.6, PEARL);
  }, 0.5);
  const dots = [[0.5, 'line', BRASS], [0.4, 'line', BLACK], [2.8, 'dots', 18, BLACK, PEARL, 0.8], [0.4, 'line', BLACK], [0.5, 'line', BRASS]];   // 4.6 mm
  const z0 = p.rings(M.sleeve + 0.03, dots), z1 = M.cap - 0.0046;
  round(6, (u, k) => p.blade(u, z0 + 0.006, z1 - 0.006, 4.3, lead(k + 1), 0.5, 0.55, -T * 0.3), 0.5);
  round(6, u => p.inlay(u, (z0 + z1) / 2, 9, 3.6, PEARL, BLACK, 0.4, 0.55));
  p.rings(z1, dots);
  p.back(mat('#e6dcc4', [0.85, 0.27, 0])); p.rings(M.cap + 0.0045, [[0.5, 'line', BRASS]]);
}

/** Oxblood: deep red flame maple, ebony points from both ends, a stitched cognac leather wrap, brass rings. */
function oxblood(p, C) {
  const M = p.M, red = C.wood, RED = mat(C.accent), GOLD = mat(C.gold);
  const veneers = [[BLACK, 0], [IVORY, 0.35], [BLACK, 0.85], [GOLD, 1.1], [EBONY, 1.55]];
  const pack = [[0.4, 'line', BLACK], [2.4, 'line', BRASS], [0.4, 'line', BLACK], [1.0, 'line', IVORY], [0.4, 'line', BLACK], [3.0, 'dash', 10, IVORY, RED], [0.4, 'line', BLACK], [1.0, 'line', IVORY], [0.4, 'line', BLACK]];   // 9.4 mm
  const packBack = pack.slice().reverse();
  p.front(C, 9); p.shaft(C.shaft, 9);
  p.frontRing([[0.4, 'line', BLACK], [1.1, 'line', RED], [0.4, 'line', BLACK]]);
  p.rings(M.joint, [[2.6, 'line', BLACK], [4, 'line', BRASS], ...pack.slice(2), [0.4, 'line', BLACK], [2.4, 'line', BRASS], [8, 'line', BLACK]]);
  p.pixels(M.forearm, M.wrap, wood(red, figureCurly(31, 8.5)));
  round(4, u => {   // short points down from the joint, between the long ones
    p.point(u, M.forearm, M.forearm + 0.1, 5.4, [[BLACK, 0], [IVORY, 0.35], [EBONY, 0.85]]);
    p.inlay(u, M.forearm + 0.118, 10, 3.2, IVORY, BLACK, 0.4);
  }, 0.5);
  round(4, u => {
    p.point(u, M.wrap, M.forearm + 0.048, 8.6, veneers);
    p.inlay(u, M.wrap - 0.05, 18, 5.0, IVORY, GOLD, 0.35);
    p.dot(u, M.wrap - 0.072, 0.9, IVORY); p.dot(u, M.wrap - 0.084, 0.6, IVORY);
    p.inlay(u, M.forearm + 0.03, 10, 3.2, IVORY, BLACK, 0.4);
  });
  p.rings(M.wrap - 0.0094, packBack);
  p.pixels(M.wrap, M.sleeve, wrapLeather(C.leather, 41, 0.6));
  const z0 = p.rings(M.sleeve, pack), z1 = M.cap - 0.0094, zm = (z0 + z1) / 2;
  p.pixels(z0, z1, wood(red, figureCurly(37, 8.5)));
  p.rings(zm - 0.0235, [[0.5, 'line', BRASS], [0.4, 'line', BLACK], [0.9, 'line', IVORY], [43.4, 'line', EBONY], [0.9, 'line', IVORY], [0.4, 'line', BLACK], [0.5, 'line', BRASS]]);
  round(6, u => { p.inlay(u, zm, 30, 6.4, IVORY, GOLD, 0.35, 0.25); });
  round(6, u => { p.dot(u, zm, 1.1, IVORY); p.dot(u, zm - 0.013, 0.6, GOLD); p.dot(u, zm + 0.013, 0.6, GOLD); }, 0.5);
  p.rings(z1, packBack);
  p.back(BLACK); p.rings(M.cap + 0.004, [[0.6, 'line', BRASS]]);
}

/** Parquet: honey bird's-eye maple and rosewood, banded with inlaid herringbone and chequer rings, pearl diamonds, cream linen. */
function parquet(p, C) {
  const M = p.M, honey = C.honey, rose = C.rose;
  const ROSE = mat(C.roseInlay), MAPLE = mat(C.maple);
  const pq = [[0.5, 'line', BRASS], [0.45, 'line', BLACK], [0.9, 'line', IVORY], [0.45, 'line', BLACK], [4.2, 'chevron', 14, ROSE, MAPLE], [0.45, 'line', BLACK],
    [3.0, 'check', 16, 2, EBONY, IVORY], [0.45, 'line', BLACK], [4.2, 'chevron', 14, MAPLE, ROSE], [0.45, 'line', BLACK], [0.9, 'line', IVORY], [0.45, 'line', BLACK], [0.5, 'line', BRASS]];   // 16.9 mm
  const pqLen = 0.0169;
  p.front(C, 13); p.shaft(C.shaft, 13);
  // item 169: a tiny two-tone ring of its rosewood and maple, like its inlay
  p.frontRing([[0.3, 'line', BLACK], [1.6, 'check', 12, 1, ROSE, MAPLE], [0.3, 'line', BLACK]]);
  p.rings(M.joint, [[2.6, 'line', BLACK], ...pq, [4.5, 'line', BLACK]]);
  p.pixels(M.forearm, M.wrap, wood(honey, figureBirdseye(47)));
  const fz = (M.forearm + M.wrap - pqLen) / 2;
  round(6, u => {
    p.blade(u, M.forearm + 0.022, M.wrap - pqLen - 0.02, 0.4, [[EBONY, 0]], 0.5, 0.35);
    p.inlay(u, fz, 26, 6.4, PEARL, EBONY, 0.5);
    p.inlay(u, fz - 0.045, 12, 3.4, EBONY, EBONY, 0); p.inlay(u, fz + 0.045, 12, 3.4, EBONY, EBONY, 0);
    p.dot(u, fz - 0.075, 0.9, EBONY); p.dot(u, fz + 0.075, 0.9, EBONY);
  });
  round(6, u => {
    p.inlay(u, fz - 0.024, 9, 2.8, EBONY, EBONY, 0); p.inlay(u, fz + 0.024, 9, 2.8, EBONY, EBONY, 0);
    p.dot(u, fz, 1.2, PEARL, EBONY, 0.4);
  }, 0.5);
  p.rings(M.wrap - pqLen, pq);
  p.pixels(M.wrap, M.sleeve, wrapLinen(C.wrap, C.fleck, 53, 0.08));
  const z0 = p.rings(M.sleeve, pq), z1 = M.cap - pqLen, zm = (z0 + z1) / 2;
  p.pixels(z0, z1, wood(rose, figureStraight(59, 1.1)));
  round(6, u => { p.inlay(u, zm, 38, 6.6, PEARL, EBONY, 0.45, 0.3); });
  round(6, u => { p.inlay(u, zm, 12, 2.8, IVORY, EBONY, 0.35); p.dot(u, zm - 0.018, 0.8, IVORY); p.dot(u, zm + 0.018, 0.8, IVORY); p.blade(u, zm - 0.05, zm - 0.024, 0.35, [[IVORY, 0]], 0.5, 0.35); p.blade(u, zm + 0.024, zm + 0.05, 0.35, [[IVORY, 0]], 0.5, 0.35); }, 0.5);
  p.rings(z1, pq);
  p.back(mat('#e6dcc4', [0.85, 0.27, 0]));
}

/** Brass & Snakeskin: dark walnut with slim inlaid brass spears, a snakeskin-look wrap, broad brass rings. */
function brassSnake(p, C) {
  const M = p.M, walnut = C.wood;
  const ring = [[0.4, 'line', BLACK], [3.2, 'line', BRASS], [0.4, 'line', BLACK]];   // 4 mm
  p.front(C, 17); p.shaft(C.shaft, 17);
  p.frontRing([[0.3, 'line', BLACK], [1.5, 'line', BRASS], [0.3, 'line', BLACK]]);
  p.rings(M.joint, [[1.5, 'line', BLACK], [3.2, 'line', BRASS], [0.4, 'line', BLACK], [1.0, 'line', BRASS], [0.4, 'line', BLACK], [11, 'line', BRASS], [0.4, 'line', BLACK], [1.0, 'line', BRASS], [0.4, 'line', BLACK], [3.2, 'line', BRASS], [1.5, 'line', BLACK]]);
  p.pixels(M.forearm, M.wrap, wood(walnut, figureStraight(61, 0.8)));
  round(6, (u, k) => {
    const top = M.forearm + (k % 2 ? 0.115 : 0.04), base = M.wrap - 0.012;
    p.blade(u, top, base, 0.55, [[BRASS, 0]], 0.5, 0.25);
    p.diamond(u, top + 0.004, 17, 3.8, BRASS, 0.2);
    p.diamond(u, base - 0.012, 11, 3.2, BRASS, 0.2);
    p.dot(u, top - 0.012, 0.95, IVORY, BLACK, 0.35);
    if (!(k % 2)) { p.diamond(u, (top + base) / 2, 22, 4.6, BRASS, 0.2); p.diamond(u, (top + base) / 2, 12, 2.2, EBONY, 0.2); }
    else { p.dot(u, top - 0.03, 0.8, IVORY, BLACK, 0.35); p.dot(u, top - 0.046, 0.6, BRASS); }
  });
  p.rings(M.wrap - 0.004, ring);
  p.pixels(M.wrap, M.sleeve, wrapSnake(C.snake, 67));
  const z0 = p.rings(M.sleeve, ring), z1 = M.cap - 0.004, zm = (z0 + z1) / 2;
  p.pixels(z0, z1, wood(walnut, figureStraight(71, 0.8)));
  p.rings(zm - 0.0135, [[0.6, 'line', BRASS]]); p.rings(zm + 0.0129, [[0.6, 'line', BRASS]]);
  round(8, u => { p.diamond(u, zm, 20, 5.2, BRASS, 0.2); p.diamond(u, zm, 9, 2.2, EBONY, 0.2); });
  round(8, u => { p.dot(u, zm, 0.9, IVORY, BLACK, 0.35); }, 0.5);
  round(8, u => { p.blade(u, z0 + 0.008, zm - 0.02, 0.5, [[BRASS, 0]], 0.5, 0.3); p.blade(u, zm + 0.02, z1 - 0.008, 0.5, [[BRASS, 0]], 0.5, 0.3); }, 0.5);
  p.rings(z1, ring);
  p.back(BLACK); p.rings(M.cap + 0.003, [[3, 'line', BRASS]]);
}

/** Green Room: bottle-green flame maple with stepped ebony towers, brass sunbursts and a band of fans; a crocodile-look wrap. */
function greenRoom(p, C) {
  const M = p.M, green = C.wood, GREEN = mat(C.accent);
  const deco = [[0.5, 'line', BRASS], [0.4, 'line', BLACK], [1.5, 'dash', 16, IVORY, BLACK], [0.4, 'line', BLACK], [2.4, 'line', IVORY], [0.4, 'line', BLACK], [1.5, 'dash', 16, BLACK, IVORY], [0.4, 'line', BLACK], [0.5, 'line', BRASS]];   // 8 mm
  p.front(C, 19); p.shaft(C.shaft, 19);
  p.frontRing([[0.4, 'line', BLACK], [1.1, 'line', GREEN], [0.4, 'line', BRASS], [0.4, 'line', BLACK]]);
  p.rings(M.joint, [[3, 'line', BLACK], ...deco, [7.8, 'line', BLACK], [0.5, 'line', BRASS], [4.7, 'line', BLACK]]);
  p.pixels(M.forearm, M.wrap, wood(green, figureCurly(73, 10)));
  const base = M.wrap - 0.008;
  /** A stepped tower from z, rising toward the tip (dir -1) or hanging toward the butt (dir 1). */
  const tower = (u, z, dir, steps, inset, m) => {
    const left = [[-(steps[0][0] - inset), -dir * 4]];
    for (const [hw, h] of steps) { const w = Math.max(0.05, hw - inset); if (left.length > 1) left.push([-w, left[left.length - 1][1]]); left.push([-w, dir * (h - inset)]); }
    p.polyMM(u, z, [...left, ...left.map(([x, zz]) => [-x, zz]).reverse()], m);
  };
  const big = [[8.2, 46], [6.3, 72], [4.4, 90], [2.6, 102], [1.1, 112]];
  round(4, u => {
    for (const [inset, m] of [[0, BLACK], [0.3, IVORY], [0.85, EBONY], [1.5, BRASS], [1.85, EBONY]]) tower(u, base, -1, big, inset, m);
    p.line(u, base, 0, -112, 0, -150, 0.5, IVORY);
    p.dot(u, base - 0.1535, 1.35, PEARL, BLACK, 0.4);
    p.inlay(u, base - 0.058, 13, 3.4, PEARL, EBONY, 0, 0.4); p.inlay(u, base - 0.08, 8, 2.2, IVORY, EBONY, 0);
    const rays = [[-6.3, 19], [-4.7, 29], [-2.5, 36], [0, 40], [2.5, 36], [4.7, 29], [6.3, 19]];
    rays.forEach(([x, l], i) => p.line(u, base, 0, -2.5, x, -2.5 - l, 0.5, i % 2 ? IVORY : BRASS));
    p.arc(u, base - 0.0025, 4.4, Math.PI, TAU, 0.6, BRASS);
    p.arc(u, base - 0.0025, 2.3, Math.PI, TAU, 2.3, PEARL);
  });
  const small = [[4.8, 15], [3.4, 26], [2.0, 35], [0.8, 43]];
  round(4, u => {
    for (const [inset, m] of [[0, BLACK], [0.3, IVORY], [0.85, EBONY]]) tower(u, M.forearm, 1, small, inset, m);
    p.line(u, M.forearm, 0, 3, 0, 22, 0.42, BRASS);
    p.blade(u, M.forearm + 0.043, M.forearm + 0.172, 0.42, [[IVORY, 0]], 0.5, 0.3);
    p.inlay(u, M.forearm + 0.076, 14, 4, IVORY, BLACK, 0.4); p.inlay(u, M.forearm + 0.106, 10.5, 3.1, IVORY, BLACK, 0.4); p.inlay(u, M.forearm + 0.13, 7.5, 2.4, IVORY, BLACK, 0.4);
    p.dot(u, M.forearm + 0.177, 0.9, BRASS);
    p.inlay(u, base - 0.07, 13, 3.8, PEARL, BLACK, 0.45, 0.4);
  }, 0.5);
  p.rings(M.wrap - 0.008, deco);
  p.pixels(M.wrap, M.sleeve, wrapCroc(C.croc, 79));
  const z0 = p.rings(M.sleeve, deco), z1 = M.cap - 0.008, zm = (z0 + z1) / 2;
  p.pixels(z0, z1, wood(green, figureCurly(83, 10)));
  // a band of fans (nested half circles), each row set between the fans of the row before and lying over their feet
  const Rf = TAU * p.r(zm) * 1000 / 12, bandLen = 0.04, b0 = zm - bandLen / 2;
  p.rings(b0 - 0.0018, [[0.5, 'line', BRASS], [0.4, 'line', BLACK], [0.9, 'line', IVORY], [bandLen * 1000, 'line', EBONY]]);
  const fan = (u, z) => {
    p.arc(u, z, Rf, Math.PI, TAU, Rf, EBONY);
    p.arc(u, z, Rf, Math.PI, TAU, 0.5, IVORY); p.arc(u, z, Rf - 1.6, Math.PI, TAU, 0.45, BRASS); p.arc(u, z, Rf - 3.1, Math.PI, TAU, 0.45, IVORY); p.arc(u, z, Rf - 4.5, Math.PI, TAU, 0.4, BRASS);
    p.arc(u, z, 1.1, Math.PI, TAU, 1.1, IVORY);
  };
  for (let row = 0; ; row++) {
    const zc = b0 + (Rf + 0.7 + row * Rf / 2) / 1000;
    if (zc > b0 + bandLen + 0.0004) break;
    round(6, u => fan(u, zc), row % 2 ? 0.5 : 0);
  }
  p.rings(b0 + bandLen, [[0.9, 'line', IVORY], [0.4, 'line', BLACK], [0.5, 'line', BRASS]]);
  p.pixels(b0 + bandLen + 0.0018, z1, wood(green, figureCurly(83, 10)));
  p.rings(z1, deco);
  p.back(BLACK); p.rings(M.cap + 0.004, [[0.5, 'line', IVORY]]);
}

/** The drawings by the name data/cue-sticks.json gives them ("design"). */
const DESIGNS = { tealFlame, pinstripe, oxblood, parquet, brassSnake, greenRoom };

// ---------------------------------------------------------------- the pictures, made once and kept

/** The definition of a look, or null for today's cue stick (classic, unknown, or the data not loaded). @param {string} id */
export function cueLookDef(id) {
  const d = data && data.list && data.list[id];
  return d && d.design && DESIGNS[d.design] ? d : null;
}

/** Painted pictures, by design and size: up to KEEP of them (the player's pick and the one before), the oldest freed. */
const made = new Map();
const KEEP = 2;
/** Frees the card's copies of the kept pictures (a stage closed); they are uploaded again when next drawn. */
export function freeCueLookGpuCopies() { for (const s of made.values()) for (const t of Object.values(s)) if (t && t.isTexture) t.dispose(); }

/**
 * The painted pictures of a design for one picture quality.
 * @param {string} id  @param {string} qName  'low', 'medium' or 'high'  @param {number} L  @param {{name:string, z:number}[]} marks
 * @param {(s:number) => number} radiusAt  @param {number} anisotropy
 * @returns {{map:THREE.Texture, finish:THREE.Texture, bump:THREE.Texture}|null}  null: today's cue stick
 */
export function cueLookTextures(id, qName, L, marks, radiusAt, anisotropy) {
  const def = cueLookDef(id);
  if (!def) return null;
  const sz = (data.sizes && (data.sizes[qName] || data.sizes.high)) || { W: 256, H: 4096 };
  const W = Math.round(sz.W * (def.wide || 1)), key = id + ':' + W + 'x' + sz.H + ':' + L;
  if (made.has(key)) { const s = made.get(key); made.delete(key); made.set(key, s); return s; }
  const p = new CuePainter(L, marks, radiusAt, W, sz.H);
  DESIGNS[def.design](p, def.colours || {});
  const map = new THREE.CanvasTexture(p.colC); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = anisotropy;
  const finish = new THREE.CanvasTexture(p.finC); finish.colorSpace = THREE.NoColorSpace; finish.anisotropy = anisotropy;
  const bump = new THREE.CanvasTexture(p.bmpC); bump.colorSpace = THREE.NoColorSpace; bump.anisotropy = anisotropy;
  const set = { map, finish, bump };
  made.set(key, set);
  while (made.size > KEEP) { const [k, old] = made.entries().next().value; for (const t of Object.values(old)) t.dispose(); made.delete(k); }
  return set;
}

/** Colour pictures for the Settings preview, by design (small: data/cue-sticks.json preview). */
const pictures = new Map();
/**
 * The colour picture of a design for the Settings preview (a canvas, W round by H along), or null for today's cue stick.
 * @param {string} id  @param {number} L  @param {{name:string, z:number}[]} marks  @param {(s:number) => number} radiusAt
 * @returns {HTMLCanvasElement|null}
 */
export function cueLookPicture(id, L, marks, radiusAt) {
  const def = cueLookDef(id);
  if (!def) return null;
  if (pictures.has(id)) return pictures.get(id);
  const sz = data.preview || { W: 128, H: 2048 };
  const p = new CuePainter(L, marks, radiusAt, Math.round(sz.W * (def.wide || 1)), sz.H, true);
  DESIGNS[def.design](p, def.colours || {});
  pictures.set(id, p.colC);
  return p.colC;
}

/**
 * Puts a design's pictures on a cue stick built by models.js buildCueModel (null: its own picture, today's cue stick).
 * The material keeps its shader; only its pictures change (a bump picture the first time asks for one new shader).
 * @param {THREE.Group} cue  @param {{map:THREE.Texture, finish:THREE.Texture, bump:THREE.Texture}|null} set
 */
export function applyCueLook(cue, set) {
  const mesh = cue && cue.getObjectByName('cue');
  if (!mesh) return;
  const m = /** @type {THREE.MeshStandardMaterial} */ (mesh.material);
  if (!m.userData.own) m.userData.own = { map: m.map, fin: m.roughnessMap };
  const map = set ? set.map : m.userData.own.map, fin = set ? set.finish : m.userData.own.fin;
  if (m.map === map) return;
  const hadBump = !!m.bumpMap;
  m.map = map; m.emissiveMap = map; m.roughnessMap = fin; m.metalnessMap = fin;
  if (m.isMeshPhysicalMaterial) m.clearcoatMap = fin;
  // once a design has been on it, today's picture gets a flat relief (no shading at all) instead of none, so switching
  // between your own cue stick and another player's (today's) never builds a new shader in the middle of a game
  m.bumpMap = set ? set.bump : hadBump ? flatBump() : null; m.bumpScale = (data && data.bump) || 1.2;
  if (hadBump !== !!m.bumpMap) m.needsUpdate = true;
}
/** @type {THREE.DataTexture|null} a 1 x 1 grey picture: a relief with no slope */
let flat = null;
function flatBump() {
  if (!flat) { flat = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat); flat.needsUpdate = true; }
  return flat;
}
