// Item 78: the table's look (its style), from data/table-styles.json and the pictures it names in view/img/table/.
// The style is loaded once, before the first picture of the table is drawn (main.js and the title screen wait for
// preloadTableStyle). If it cannot be loaded the table is drawn as before (the 'old' style), so a slow or missing
// file never leaves the table bare. Drawing only: the rules never read any of this.
import * as THREE from '../lib/three.module.min.js';
import { freeGpuCopies, FELT_COLOURS } from './models.js';
import { preloadCueLooks } from './cueLooks.js';

/**
 * A loaded style.
 * @typedef {{name:string, cfg:Object, images:Object<string, HTMLImageElement>}} TableStyle
 */

/** @type {Promise<TableStyle|null>|null} */
let loading = null;
/** @type {TableStyle|null} */
let loaded = null;

/** The test switch ?table=<name> (item 78), or null. Never saved. */
export function tableStyleAsked() {
  try { return new URLSearchParams(location.search).get('table'); } catch (e) { return null; }
}

/** @param {URL} url @returns {Promise<HTMLImageElement>} */
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('could not load ' + url));
    img.src = url.href;
  });
}

/**
 * Loads the style in use (the test switch ?table=, else data/table-styles.json "default") and its pictures, once.
 * Resolves to null for a style without pictures ('old': today's table) or when anything fails to load.
 * @returns {Promise<TableStyle|null>}
 */
export function preloadTableStyle() {
  if (loading) return loading;
  // item 166: the cue stick designs' file loads alongside, so everything that waits for the table's look waits for both
  const cues = preloadCueLooks();
  loading = fetch(new URL('../data/table-styles.json', import.meta.url))
    .then(r => { if (!r.ok) throw new Error('table-styles.json: ' + r.status); return r.json(); })
    .then(all => cues.then(() => all))
    .then(all => {
      // item 166: the table looks and the felt colours (the new cloths join the felt colours by name)
      looks = { looks: all.looks || null, felts: all.felts || null };
      if (all.felts && all.felts.list) {
        for (const [k, f] of Object.entries(all.felts.list)) if (f && typeof f.hex === 'string' && FELT_COLOURS[k] === undefined) FELT_COLOURS[k] = parseInt(f.hex.slice(1), 16);
      }
      const asked = tableStyleAsked();
      const name = asked && all.styles && all.styles[asked] ? asked : all.default;
      const cfg = all.styles && all.styles[name];
      if (!cfg || !cfg.images) return null;
      const keys = Object.keys(cfg.images);
      return Promise.all(keys.map(k => loadImage(new URL('./img/table/' + cfg.images[k], import.meta.url)))).then(imgs => {
        const images = {};
        keys.forEach((k, i) => { images[k] = imgs[i]; });
        loaded = { name, cfg, images };
        return loaded;
      });
    })
    .catch(e => { console.error('table style:', e); return null; });
  return loading;
}

/** The style loaded by preloadTableStyle, or null (today's table) if none is loaded (yet). @returns {TableStyle|null} */
export function loadedTableStyle() { return loaded; }

/** @type {{looks:Object|null, felts:Object|null}|null} item 166: the table looks and felt colours of data/table-styles.json */
let looks = null;
/** Item 166: the table looks and the felt colours (data/table-styles.json "looks" and "felts"), once loaded, else null. */
export function loadedLooks() { return looks; }

// ---------------------------------------------------------------- the pictures, made ready for one picture quality

/** Draws a picture at w x h and returns its pixels (row 0 at the top). */
function pixels(img, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

/** A repeating texture from RGBA bytes given with row 0 at the top of the picture. */
function dataTex(src, w, h, colour) {
  const data = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) data.set(src.subarray((h - 1 - j) * w * 4, (h - j) * w * 4), j * w * 4);
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/**
 * A packed picture (R, G a normal's x and y, B a value) as a normal map: RGB the full normal, A the value.
 * @returns {{tex: THREE.DataTexture, value: Uint8Array, w:number, h:number}}  value: B, row 0 at the top
 */
function packedNormal(img, w, h) {
  const px = pixels(img, w, h), out = new Uint8ClampedArray(w * h * 4), value = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const x = px[i * 4] / 127.5 - 1, y = px[i * 4 + 1] / 127.5 - 1, z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    const l = Math.hypot(x, y, z) || 1;
    out[i * 4] = (x / l * 0.5 + 0.5) * 255; out[i * 4 + 1] = (y / l * 0.5 + 0.5) * 255; out[i * 4 + 2] = (z / l * 0.5 + 0.5) * 255;
    out[i * 4 + 3] = px[i * 4 + 2];
    value[i] = px[i * 4 + 2];
  }
  return { tex: dataTex(out, w, h, false), value, w, h };
}

const toLin = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toSRGB = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

/** A colour picture mixed from two sRGB colours by a value picture (0 to 255, row 0 at the top), spread round `around`. */
function mixColours(value, w, h, a, b, spread, around = 0.5) {
  const out = new Uint8ClampedArray(w * h * 4), A = a.map(c => toLin(c / 255)), B = b.map(c => toLin(c / 255));
  for (let i = 0; i < w * h; i++) {
    const t = Math.max(0, Math.min(1, around + (value[i] / 255 - around) * spread));
    for (let k = 0; k < 3; k++) out[i * 4 + k] = toSRGB(A[k] + (B[k] - A[k]) * t) * 255;
    out[i * 4 + 3] = 255;
  }
  return dataTex(out, w, h, true);
}

/** A colour picture scaled to w x h, as a canvas texture (sRGB). */
function scaledColour(img, w, h) {
  if (img.naturalWidth === w && img.naturalHeight === h) {
    const t = new THREE.Texture(img);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
    return t;
  }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The textures of the style for each picture quality, made once and kept while that quality is in use. */
const made = new Map();
/** Frees the card's copies of the stored style textures (models.js freeGpuCopies); called when a stage closes. */
export function freeStyleGpuCopies() { freeGpuCopies(made); }

/**
 * The style's textures at one picture quality.
 * @param {TableStyle} style  @param {string} qName  'low', 'medium' or 'high'
 * @returns {{felt:THREE.Texture, wood:THREE.Texture, woodFinish:THREE.Texture|null, leatherNormal:THREE.Texture,
 *   leatherColour:THREE.Texture, metalNormal:THREE.Texture, metalColour:THREE.Texture, metalFinish:THREE.Texture, white:THREE.Texture}}
 */
export function styleTextures(style, qName) {
  const key = style.name + ':' + qName;
  if (made.has(key)) return made.get(key);
  // only one quality's textures are kept at a time
  for (const [k, set] of made) { for (const t of Object.values(set)) if (t) t.dispose(); made.delete(k); }
  const cfg = style.cfg, sz = cfg.sizes[qName] || cfg.sizes.high, im = style.images;
  const felt = packedNormal(im.felt, sz.felt, sz.felt).tex;
  const wood = scaledColour(im.wood, sz.wood, Math.round(sz.wood * im.wood.naturalHeight / im.wood.naturalWidth));
  let woodFinish = null;
  if (sz.woodFinish) {
    const w = sz.woodFinish, h = Math.round(w * im.woodFinish.naturalHeight / im.woodFinish.naturalWidth);
    woodFinish = dataTex(pixels(im.woodFinish, w, h), w, h, false);
  }
  const L = packedNormal(im.leather, sz.leather, sz.leather);
  const lc = cfg.liners.colour, leatherColour = mixColours(L.value, L.w, L.h, lc.map(c => c * 0.62), lc.map(c => Math.min(255, c * 1.3)), 1.2);
  const M = packedNormal(im.metal, sz.metal, sz.metal);
  const mc = cfg.metal, metalColour = mixColours(M.value, M.w, M.h, mc.colour, mc.tarnished, mc.tarnish, 0);
  // the metal's finish: G roughness (more where tarnished), B metalness (all metal)
  const fin = new Uint8ClampedArray(M.w * M.h * 4);
  for (let i = 0; i < M.w * M.h; i++) {
    fin[i * 4] = 0; fin[i * 4 + 1] = Math.min(1, mc.roughness + (M.value[i] / 255) * mc.tarnishRough) * 255; fin[i * 4 + 2] = 255; fin[i * 4 + 3] = 255;
  }
  const metalFinish = dataTex(fin, M.w, M.h, false);
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  white.needsUpdate = true;
  const set = { felt, wood, woodFinish, leatherNormal: L.tex, leatherColour, metalNormal: M.tex, metalColour, metalFinish, white };
  made.set(key, set);
  return set;
}
