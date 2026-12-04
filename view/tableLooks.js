// Item 166: the table looks (Settings > Table and cue stick), each player's own, drawing only (never sent; the rules
// never read any of this). Ported from the item 161 mock-ups. A look recolours the style's finished table
// (view/tableStyled.js): the rail wood's stain, the metal, the pocket leather, and ONE design, on the cloth OR on the
// rails, never both (Jon, 2026-12-04). The looks' names, colours and picture sizes are in data/table-styles.json
// ("looks", "felts"); the designs are drawn here, in metres, so the same drawing serves the game and the Settings
// preview at any size.
import * as THREE from '../lib/three.module.min.js';
import { FELT_COLOURS } from './models.js';
import { loadedLooks } from './tableStyle.js';

const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// ---------------------------------------------------------------- the data

/**
 * A look's definition, or null for today's table (classic, an unknown name, or the data not loaded).
 * @param {string} id
 * @returns {{name:string, cloth:string, wood:number[][]|null, metal:number[]|null, liner:number[]|null, design:{where:string, kind:string, colour?:string}|null}|null}
 */
export function tableLookDef(id) {
  const L = loadedLooks();
  const d = L && L.looks && L.looks.list && L.looks.list[id];
  return d && (d.wood || d.metal || d.liner || d.design) ? d : null;
}

/**
 * The cloth colour for a felt choice: 'matching' is the table look's own cloth (today's green for Classic).
 * @param {string} felt  @param {string} lookId
 * @returns {number}  sRGB hex
 */
export function clothFor(felt, lookId) {
  const L = loadedLooks();
  if (felt === 'matching') {
    const d = L && L.looks && L.looks.list && L.looks.list[lookId];
    const c = d && d.cloth && FELT_COLOURS[d.cloth] !== undefined ? d.cloth : 'green';
    return FELT_COLOURS[c];
  }
  return FELT_COLOURS[felt] !== undefined ? FELT_COLOURS[felt] : FELT_COLOURS.green;
}

// ---------------------------------------------------------------- colouring

/** Stains a picture of the rail wood: its light and dark keep their place, its colours become the three given (dark, mid, light). */
export function stain(g, W, H, stops) {
  const img = g.getImageData(0, 0, W, H), d = img.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4 * 97) { const l = lum(d[i], d[i + 1], d[i + 2]); if (l < lo) lo = l; if (l > hi) hi = l; }
  const lut = new Uint8Array(256 * 3);
  for (let v = 0; v < 256; v++) {
    const t = Math.max(0, Math.min(1, (v - lo) / Math.max(1, hi - lo))), a = t < 0.5 ? stops[0] : stops[1], b = t < 0.5 ? stops[1] : stops[2], k = t < 0.5 ? t * 2 : t * 2 - 1;
    for (let c = 0; c < 3; c++) lut[v * 3 + c] = a[c] + (b[c] - a[c]) * k;
  }
  for (let i = 0; i < d.length; i += 4) { const v = Math.round(lum(d[i], d[i + 1], d[i + 2])); d[i] = lut[v * 3]; d[i + 1] = lut[v * 3 + 1]; d[i + 2] = lut[v * 3 + 2]; }
  g.putImageData(img, 0, 0);
}

/** A copy of a small colour picture (a DataTexture) in another colour: its light and dark kept, its colour replaced. */
function retint(tex, rgb, gain = 1) {
  const src = tex.image.data, w = tex.image.width, h = tex.image.height, out = new Uint8Array(src.length);
  let sum = 0; for (let i = 0; i < src.length; i += 4) sum += lum(src[i], src[i + 1], src[i + 2]);
  const mean = sum / (src.length / 4) || 1;
  for (let i = 0; i < src.length; i += 4) {
    const k = lum(src[i], src[i + 1], src[i + 2]) / mean * gain;
    out[i] = Math.min(255, rgb[0] * k); out[i + 1] = Math.min(255, rgb[1] * k); out[i + 2] = Math.min(255, rgb[2] * k); out[i + 3] = 255;
  }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace; t.repeat.copy(tex.repeat); t.offset.copy(tex.offset); t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- designs on the rails
// The rail wood's picture is 2.4 m along the grain by 0.3 m across, wrapping along. A line across at a fixed distance
// from the cushion's back runs the whole length of every rail. R.y(c): the picture row c metres out from the cushion's
// back; R.mm: pixels per millimetre; R.line(c, mm, colour, metal): a line the whole length (R.min: its least width in pixels).

/** Twin inlaid brass lines framing each rail, each between two hairlines of ebony. */
function railStringing(R) {
  for (const c of [0.0235, 0.1175]) {
    R.line(c, 4.6, '#0d0a08', 0);
    R.line(c, 3.2, '#cfa95c', 0.7);
  }
  R.line(0.0325, 0.9, '#cfa95c', 0.7); R.line(0.1085, 0.9, '#cfa95c', 0.7);   // a hair of brass inside each
}

/** A rope banding in maple and ebony along both edges of each rail (two rows of slanted blocks, a herringbone). */
function railBanding(R) {
  const period = 6, n = Math.round(2400 / period), wide = 6.4;
  for (const c of [0.0245, 0.1165]) {
    R.line(c, wide + 1.8, '#0b0807', 0);
    R.line(c, wide + 0.9, '#d9bc82', 0);
    R.line(c, wide, '#0b0807', 0);
    const half = Math.max(wide * R.mm, R.min * 3) / 2, y0 = R.y(c) - half, ym = R.y(c), y1 = R.y(c) + half, w = R.W / n;
    R.g.fillStyle = '#dcc08a';
    for (let k = -1; k <= n; k++) {
      const x = k * w;
      R.g.beginPath(); R.g.moveTo(x, y0); R.g.lineTo(x + w * 0.5, y0); R.g.lineTo(x + w, ym); R.g.lineTo(x + w * 0.5, ym); R.g.closePath(); R.g.fill();
      R.g.beginPath(); R.g.moveTo(x + w * 0.5, ym); R.g.lineTo(x + w, ym); R.g.lineTo(x + w * 0.5, y1); R.g.lineTo(x, y1); R.g.closePath(); R.g.fill();
    }
    R.line(c, 0.35, '#0b0807', 0);
  }
}

// ---------------------------------------------------------------- designs on the cloth
// F.g draws in metres with the middle of the table at 0, 0 (x across, z along); F.hw, F.hl: half the playing surface
// (cushion nose to cushion nose); F.ox, F.oz: half the cloth picture; F.lw(w): a line width, at least F.minW.

/** A fine double border line round the playing surface, stepped in at each corner, with a small diamond in each step. */
function feltBorder(F, colour) {
  const g = F.g, inset = 0.095, a = F.hw - inset, b = F.hl - inset, st = 0.085;
  const frame = (a2, b2, s) => {
    g.beginPath();
    g.moveTo(-a2 + s, -b2); g.lineTo(a2 - s, -b2); g.lineTo(a2 - s, -b2 + s); g.lineTo(a2, -b2 + s);
    g.lineTo(a2, b2 - s); g.lineTo(a2 - s, b2 - s); g.lineTo(a2 - s, b2); g.lineTo(-a2 + s, b2);
    g.lineTo(-a2 + s, b2 - s); g.lineTo(-a2, b2 - s); g.lineTo(-a2, -b2 + s); g.lineTo(-a2 + s, -b2 + s); g.closePath(); g.stroke();
  };
  g.strokeStyle = colour; g.lineJoin = 'miter';
  g.globalAlpha = 0.5; g.lineWidth = F.lw(0.0034); frame(a, b, st);
  g.globalAlpha = 0.42; g.lineWidth = F.lw(0.0013); frame(a - 0.011, b - 0.011, st);
  g.fillStyle = colour; g.globalAlpha = 0.5;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const cx = sx * (a - st * 0.5 + 0.006), cz = sz * (b - st * 0.5 + 0.006), r = 0.016;
    g.beginPath(); g.moveTo(cx, cz - r); g.lineTo(cx + r, cz); g.lineTo(cx, cz + r); g.lineTo(cx - r, cz); g.closePath(); g.fill();
  }
  g.globalAlpha = 1;
}

/** A faint woven trellis over the whole cloth: fine diagonal lines with a small four-leaf knot where they cross. */
function feltTrellis(F, colour) {
  const g = F.g, cell = 0.0635, ox = F.ox, oz = F.oz, reach = ox + oz + cell;
  const boost = F.boost || 1;
  g.save(); g.beginPath(); g.rect(-ox, -oz, 2 * ox, 2 * oz); g.clip();
  g.strokeStyle = colour; g.lineWidth = F.lw(0.0014); g.globalAlpha = Math.min(1, 0.085 * boost);
  for (let k = -Math.ceil(reach / cell); k <= Math.ceil(reach / cell); k++) {
    const d = k * cell * Math.SQRT2 / 2 * 2;
    g.beginPath(); g.moveTo(-reach + d, -reach); g.lineTo(reach + d, reach); g.stroke();
    g.beginPath(); g.moveTo(reach + d, -reach); g.lineTo(-reach + d, reach); g.stroke();
  }
  g.fillStyle = colour; g.globalAlpha = Math.min(1, 0.12 * boost);
  const h = cell * Math.SQRT2 / 2;
  for (let i = -Math.ceil(ox / h) - 1; i <= Math.ceil(ox / h) + 1; i++) for (let j = -Math.ceil(oz / h) - 1; j <= Math.ceil(oz / h) + 1; j++) {
    if ((i + j) % 2) continue;
    const cx = i * h, cz = j * h, r = 0.0034;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.beginPath(); g.ellipse(cx + dx * r * 0.9, cz + dz * r * 0.9, r * (dx ? 1 : 0.55), r * (dz ? 1 : 0.55), 0, 0, Math.PI * 2); g.fill(); }
  }
  g.restore(); g.globalAlpha = 1;
}

/** A round medallion woven into the middle of the cloth: rings, a ring of small leaves and a twelve-point star. */
function feltMedallion(F, colour) {
  const g = F.g, R = 0.2;
  g.strokeStyle = colour; g.fillStyle = colour;
  const ring = (r, w, al) => { g.globalAlpha = al; g.lineWidth = F.lw(w); g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); };
  ring(R, 0.0036, 0.42); ring(R - 0.009, 0.0012, 0.36); ring(R * 0.62, 0.0022, 0.38); ring(R * 0.62 - 0.007, 0.001, 0.32); ring(R * 0.2, 0.002, 0.38);
  g.globalAlpha = 0.32;
  for (let k = 0; k < 24; k++) {
    const a = k / 24 * Math.PI * 2, r0 = R * 0.66, r1 = R - 0.016, w = 0.011;
    g.save(); g.rotate(a); g.beginPath(); g.moveTo(r0, 0); g.quadraticCurveTo((r0 + r1) / 2, w, r1, 0); g.quadraticCurveTo((r0 + r1) / 2, -w, r0, 0); g.fill(); g.restore();
  }
  g.globalAlpha = 0.36;
  for (let k = 0; k < 12; k++) {
    const a = k / 12 * Math.PI * 2, r0 = R * 0.22, r1 = R * (k % 2 ? 0.44 : 0.58), w = 0.0085;
    g.save(); g.rotate(a); g.beginPath(); g.moveTo(r0, 0); g.lineTo(r0 + (r1 - r0) * 0.3, w); g.lineTo(r1, 0); g.lineTo(r0 + (r1 - r0) * 0.3, -w); g.closePath(); g.fill(); g.restore();
  }
  g.globalAlpha = 1;
}

const RAIL_DESIGNS = { stringing: railStringing, banding: railBanding };
const FELT_DESIGNS = { border: feltBorder, trellis: feltTrellis, medallion: feltMedallion };

/**
 * Draws a look's cloth design (if it has one) on a 2D context already set to metres (the table's middle at 0, 0).
 * @param {CanvasRenderingContext2D} g  @param {Object|null} def  a look (tableLookDef)
 * @param {{ox:number, oz:number, hw:number, hl:number, minW?:number, boost?:number}} at  the cloth picture's half size and the playing surface's
 */
export function drawFeltDesign(g, def, at) {
  const d = def && def.design;
  if (!d || d.where !== 'felt' || !FELT_DESIGNS[d.kind]) return;
  const minW = at.minW || 0;
  FELT_DESIGNS[d.kind]({ g, ox: at.ox, oz: at.oz, hw: at.hw, hl: at.hl, boost: at.boost || 1, lw: w => Math.max(w, minW) }, d.colour || '#d8b46a');
}
/** Whether a look puts its design on the cloth. @param {Object|null} def */
export const hasFeltDesign = def => !!(def && def.design && def.design.where === 'felt' && FELT_DESIGNS[def.design.kind]);

/**
 * Paints a rail wood picture for a look: the style's wood drawn at W x H, stained, and its rail design (if any).
 * @param {HTMLImageElement|HTMLCanvasElement} woodImage  @param {Object} def  @param {number} W  @param {number} H
 * @param {number} [minPx]  the least width of a design line, pixels (the Settings preview draws tiny)
 * @returns {{canvas:HTMLCanvasElement, metal:HTMLCanvasElement|null}}  metal: B the metal of the design's brass lines (a quarter size)
 */
export function paintRailWood(woodImage, def, W, H, minPx = 0) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high'; g.drawImage(woodImage, 0, 0, W, H);
  if (def.wood) stain(g, W, H, def.wood);
  let metal = null;
  const d = def.design;
  if (d && d.where === 'rails' && RAIL_DESIGNS[d.kind]) {
    const mc = document.createElement('canvas'); mc.width = Math.max(1, W >> 2); mc.height = Math.max(1, H >> 2);
    const mg = mc.getContext('2d'); mg.fillStyle = '#000'; mg.fillRect(0, 0, mc.width, mc.height);
    let used = false;
    const R = { g, W, H, mm: H / 300, min: minPx, y: cc => H * (2 / 3 - cc / 0.3),
      line(cc, mm, colour, m) {
        const y = R.y(cc), h = Math.max(mm * R.mm, minPx);
        g.fillStyle = colour; g.fillRect(0, y - h / 2, W, h);
        if (m > 0) { used = true; mg.fillStyle = 'rgb(0,0,' + Math.round(m * 255) + ')'; mg.fillRect(0, (y - h / 2) / 4, mc.width, Math.max(1, h / 4)); }
      } };
    RAIL_DESIGNS[d.kind](R);
    if (used) metal = mc;
  }
  return { canvas: c, metal };
}

// ---------------------------------------------------------------- the game's textures for a look, kept while in use

/** The textures made for a look, by look, style and picture quality: only the one in use is kept. */
const made = new Map();
/** Frees the card's copies of the kept look textures (a stage closed); they are uploaded again when next drawn. */
export function freeLookGpuCopies() { for (const s of made.values()) for (const t of Object.values(s)) if (t && t.isTexture) t.dispose(); }

/**
 * A look's textures for the style's table at one picture quality (each null where the look keeps the style's own).
 * @param {import('./tableStyle.js').TableStyle} style  @param {Object} tx  the style's textures (tableStyle.js styleTextures)
 * @param {string} id  @param {Object} def  @param {string} qName  @param {number} anisotropy
 * @param {THREE.Texture} leather  the liners' own leather colour picture (laid at its size on the table)
 * @returns {{wood:THREE.Texture|null, woodMetal:THREE.Texture|null, metal:THREE.Texture|null, liner:THREE.Texture|null}}
 */
export function lookTextures(style, tx, id, def, qName, anisotropy, leather) {
  const key = id + ':' + style.name + ':' + qName;
  if (made.has(key)) return made.get(key);
  for (const [k, s] of made) { for (const t of Object.values(s)) if (t && t.isTexture) t.dispose(); made.delete(k); }
  const L = loadedLooks(), ds = (L && L.looks && L.looks.designSizes) || {};
  const set = { wood: null, woodMetal: null, metal: null, liner: null };
  const railDesign = def.design && def.design.where === 'rails';
  if (def.wood || railDesign) {
    // a rail design needs a finer picture than the wood alone (its lines are a millimetre or two)
    const W = railDesign ? ((ds[qName] && ds[qName].wood) || 4096) : tx.wood.image.width, H = Math.round(W / 8);
    const { canvas, metal } = paintRailWood(style.images.wood, def, W, H);
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy;
    set.wood = t;
    if (metal) { const m = new THREE.CanvasTexture(metal); m.wrapS = m.wrapT = THREE.RepeatWrapping; m.colorSpace = THREE.NoColorSpace; m.anisotropy = anisotropy; set.woodMetal = m; }
  }
  if (def.metal) set.metal = retint(tx.metalColour, def.metal, def.metalGain || 1);
  if (def.liner) set.liner = retint(leather, def.liner);
  made.set(key, set);
  return set;
}

/** Item 166: the size of the cloth picture when it carries a design, for a picture quality (0 when unknown). @param {string} qName */
export function feltDesignSize(qName) {
  const L = loadedLooks(), ds = L && L.looks && L.looks.designSizes;
  return (ds && ds[qName] && ds[qName].felt) || 0;
}
