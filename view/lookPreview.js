// Item 166: the picture at the top of Settings > Table and cue stick: this player's table seen from straight above
// and their cue stick lying in front of it, drawn on a plain 2D canvas from the game's own pictures and drawings (the
// rail wood and its stain and design, the cloth design, the painted cue stick). Drawing only; no 3D, so it costs
// nothing while the table or the title is drawn behind the settings. The table is drawn a little larger than true
// against the cue stick, and fine lines are kept at least a pixel wide, so every design can be seen at this size.
import { buildTable } from '../rules/table.js';
import { preloadTableStyle, loadedTableStyle, loadedLooks } from './tableStyle.js';
import { tableLookDef, clothFor, drawFeltDesign, paintRailWood } from './tableLooks.js';
import { cueLookDef, cueLookPicture, cueLooksData } from './cueLooks.js';
import { cueMarks, cueRadiusAt, classicCuePicture } from './models.js';

/** @type {Promise<{geom:Object, L:number, table:Object}>|null} */
let ready = null;
/** The table's measurements and the cue stick's length, once. */
function prepare() {
  if (!ready) {
    const get = n => fetch(new URL('../data/' + n + '.json', import.meta.url)).then(r => { if (!r.ok) throw new Error(n + '.json: ' + r.status); return r.json(); });
    ready = Promise.all([get('table'), get('controls'), preloadTableStyle()]).then(([table, controls]) => ({ table, geom: buildTable({ table }, String(table.defaultSize)), L: controls.cue.length }));
  }
  return ready;
}

const rgb = (c, k = 1) => 'rgb(' + Math.round(Math.min(255, c[0] * k)) + ',' + Math.round(Math.min(255, c[1] * k)) + ',' + Math.round(Math.min(255, c[2] * k)) + ')';
const hexRgb = h => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

/** A small square of soft cloth grain, made once, laid over the cloth as a pattern. */
let grain = null;
function clothGrain() {
  if (grain) return grain;
  const n = 96, c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d'), img = g.createImageData(n, n);
  let s = 12345; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n * n; i++) { const v = 128 + (rnd() - 0.5) * 34; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
  g.putImageData(img, 0, 0);
  return (grain = c);
}

/**
 * The cue stick seen from the side, lit from above: a picture `len` pixels long showing it from s0 metres from the tip
 * to the butt, K pixels a metre, butt to the right. Made from the cue stick's painted colour picture.
 * @param {HTMLCanvasElement} pic  the painted colour picture (W round, H along, tip at the top)
 */
function cueSide(pic, L, s0, K) {
  const radiusAt = cueRadiusAt(L), len = Math.ceil((L - s0) * K), rMax = 0.0148 * K, h = Math.ceil(rMax * 2) + 2;
  const out = document.createElement('canvas'); out.width = len; out.height = h;
  const src = pic.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, pic.width, pic.height).data;
  const W = pic.width, H = pic.height, g = out.getContext('2d'), img = g.createImageData(len, h), d = img.data, mid = h / 2;
  for (let x = 0; x < len; x++) {
    const s = s0 + (x + 0.5) / K;
    // the turned ends: the bumper rounds off at the very butt
    let r = radiusAt(s) * K;
    if (s > L - 0.002) r *= Math.max(0, (L - s) / 0.002) ** 0.5;
    const row = Math.min(H - 1, Math.max(0, Math.floor(s / L * H)));
    for (let y = 0; y < h; y++) {
      const t = (y + 0.5 - mid) / r;
      if (t <= -1 || t >= 1) continue;
      const th = Math.asin(t), u = ((0.5 + th / (2 * Math.PI)) % 1 + 1) % 1, col = Math.min(W - 1, Math.floor(u * W));
      const p = (row * W + col) * 4;
      // lit from above and in front: soft fall-off to the lower edge, a lacquer streak along the top
      const k = (0.42 + 0.66 * Math.cos(th) * (0.75 - 0.25 * t)) * (t > 0.85 ? 1 - (t - 0.85) * 2.5 : 1);
      const spec = 70 * Math.exp(-(((t + 0.52) / 0.13) ** 2));
      const o = (y * len + x) * 4;
      const edge = Math.min(1, (1 - Math.abs(t)) * r * 1.4);   // a soft edge, one pixel wide
      d[o] = Math.min(255, src[p] * k + spec); d[o + 1] = Math.min(255, src[p + 1] * k + spec); d[o + 2] = Math.min(255, src[p + 2] * k + spec * 0.92); d[o + 3] = 255 * edge;
    }
  }
  g.putImageData(img, 0, 0);
  return out;
}
const sides = new Map();

/**
 * Draws the preview for these choices on the canvas (sized to its box on the page). Resolves once drawn.
 * @param {HTMLCanvasElement} canvas  @param {{table:string, felt:string, cue:string}} pick
 */
export async function drawLookPreview(canvas, pick) {
  const env = await prepare();
  // painted after the panel has shown the choice, so the click answers at once
  await new Promise(r => (document.hidden ? setTimeout(r, 0) : requestAnimationFrame(() => setTimeout(r, 0))));
  const box = canvas.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  const Wc = Math.max(1, Math.round(box.width * dpr)), Hc = Math.max(1, Math.round(box.height * dpr));
  if (box.width < 4 || box.height < 4) return;
  if (canvas.width !== Wc || canvas.height !== Hc) { canvas.width = Wc; canvas.height = Hc; }
  const g = canvas.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, Wc, Hc);
  const { geom, table, L } = env, style = loadedTableStyle(), cfg = style ? style.cfg : null;
  const def = tableLookDef(pick.table), looks = loadedLooks();
  const ld = looks && looks.looks && looks.looks.list && looks.looks.list[pick.table];

  // ---- layout: the table on the left, the cue stick lying on the dark beside it, rising to the right
  const EX = (cfg && cfg.rails && cfg.rails.extraWidth) || 0, d = table.cushion.depth;
  const ox = geom.outerHalfW + EX, oz = geom.outerHalfL + EX, hw = geom.halfW, hl = geom.halfL, Ain = hw + d, Bin = hl + d;
  const m = Hc * 0.09;
  const S = Math.min((Hc - 2 * m) / (2 * ox), Wc * 0.5 / (2 * oz));   // pixels a metre for the table
  const cx = Wc * 0.04 + m + oz * S, cy = Hc / 2;
  /** (x across, z along) in metres -> canvas: the table lies along the picture */
  const P = (x, z) => [cx + z * S, cy + x * S];

  // a soft pool of lamp light and the table's shadow
  g.save();
  const pool = g.createRadialGradient(cx, cy, 0, cx, cy, oz * S * 1.25);
  pool.addColorStop(0, 'rgba(255,190,120,0.10)'); pool.addColorStop(1, 'rgba(255,190,120,0)');
  g.fillStyle = pool; g.fillRect(0, 0, Wc, Hc);
  g.shadowColor = 'rgba(0,0,0,0.75)'; g.shadowBlur = 14 * dpr; g.shadowOffsetY = 5 * dpr;
  g.fillStyle = '#120a06';
  roundRect(g, cx - oz * S, cy - ox * S, 2 * oz * S, 2 * ox * S, 0.05 * S); g.fill();
  g.restore();

  // ---- the rails: the game's own wood picture (stained, with a rail design) laid along each rail
  const railW = Math.max(64, Math.round(2.4 * S)), railH = Math.max(8, Math.round(0.3 * S));
  let wood = null;
  if (style && style.images && style.images.wood) wood = paintRailWood(style.images.wood, def || { wood: null, design: null }, railW, railH, Math.max(1, dpr * 0.9)).canvas;
  const rails = [
    { pts: [[ox, -oz], [ox, oz], [Ain, Bin], [Ain, -Bin]], m: [1, 0, 0, -1, cx - 1.2 * S, cy + (Ain + 0.2) * S] },
    { pts: [[-ox, -oz], [-ox, oz], [-Ain, Bin], [-Ain, -Bin]], m: [1, 0, 0, 1, cx - 1.2 * S, cy - (Ain + 0.2) * S] },
    { pts: [[-ox, oz], [ox, oz], [Ain, Bin], [-Ain, Bin]], m: [0, 1, -1, 0, cx + (Bin + 0.2) * S, cy - 1.2 * S] },
    { pts: [[-ox, -oz], [ox, -oz], [Ain, -Bin], [-Ain, -Bin]], m: [0, 1, 1, 0, cx - (Bin + 0.2) * S, cy - 1.2 * S] },
  ];
  for (const r of rails) {
    g.save();
    g.beginPath(); r.pts.forEach(([x, z], i) => { const [X, Y] = P(x, z); if (i) g.lineTo(X, Y); else g.moveTo(X, Y); }); g.closePath(); g.clip();
    if (wood) { g.setTransform(...r.m); for (const k of [-1, 0, 1]) g.drawImage(wood, k * railW, 0); }
    else { g.fillStyle = rgb((ld && ld.swatch && ld.swatch.wood) || [92, 42, 22]); g.fill(); }
    g.restore();
  }
  // the varnish: light along the rails' top, shade toward the outer edge
  g.save();
  g.beginPath(); roundRect(g, cx - oz * S, cy - ox * S, 2 * oz * S, 2 * ox * S, 0.05 * S); g.rect(cx - Bin * S, cy - Ain * S, 2 * Bin * S, 2 * Ain * S); g.clip('evenodd');
  const sheen = g.createLinearGradient(0, cy - ox * S, 0, cy + ox * S);
  sheen.addColorStop(0, 'rgba(255,225,180,0.16)'); sheen.addColorStop(0.5, 'rgba(255,225,180,0.02)'); sheen.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = sheen; g.fillRect(cx - oz * S, cy - ox * S, 2 * oz * S, 2 * ox * S);
  g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = Math.max(1, dpr);
  roundRect(g, cx - oz * S + 0.5, cy - ox * S + 0.5, 2 * oz * S - 1, 2 * ox * S - 1, 0.05 * S); g.stroke();
  g.restore();

  // ---- the cloth: its colour, a fine grain, the lamp's light; the cushions a touch lighter at their noses
  const cloth = hexRgb(clothFor(pick.felt, pick.table));
  g.save();
  g.beginPath(); g.rect(cx - Bin * S, cy - Ain * S, 2 * Bin * S, 2 * Ain * S); g.clip();
  g.fillStyle = rgb(cloth); g.fillRect(cx - Bin * S, cy - Ain * S, 2 * Bin * S, 2 * Ain * S);
  g.globalAlpha = 0.16; g.globalCompositeOperation = 'overlay';
  g.fillStyle = g.createPattern(clothGrain(), 'repeat'); g.fillRect(cx - Bin * S, cy - Ain * S, 2 * Bin * S, 2 * Ain * S);
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  const lamp = g.createRadialGradient(cx, cy, 0, cx, cy, Bin * S * 1.05);
  lamp.addColorStop(0, 'rgba(255,236,200,0.16)'); lamp.addColorStop(0.6, 'rgba(255,236,200,0.04)'); lamp.addColorStop(1, 'rgba(0,0,0,0.32)');
  g.fillStyle = lamp; g.fillRect(cx - Bin * S, cy - Ain * S, 2 * Bin * S, 2 * Ain * S);
  // the cloth design, drawn by the game's own drawing (lines kept a pixel wide, the faint trellis a little stronger)
  if (def) {
    g.save(); g.setTransform(0, S, S, 0, cx, cy);
    drawFeltDesign(g, def, { ox: Ain, oz: Bin, hw, hl, minW: dpr / S, boost: 2.2 });
    g.restore();
  }
  // the cushions: a thin lighter line at each nose, shade behind it
  g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = Math.max(1, dpr);
  g.strokeRect(cx - hl * S, cy - hw * S, 2 * hl * S, 2 * hw * S);
  g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = d * S;
  g.strokeRect(cx - (hl + d / 2) * S, cy - (hw + d / 2) * S, 2 * (hl + d / 2) * S, 2 * (hw + d / 2) * S);
  g.restore();

  // ---- the pockets: leather round a dark hole, the metal round it on the rails
  const metal = (def && def.metal) || (cfg && cfg.metal && cfg.metal.colour) || [222, 172, 92];
  const liner = (def && def.liner) || (cfg && cfg.liners && cfg.liners.colour) || [96, 38, 40];
  for (const p of geom.pockets) {
    const [X, Y] = P(p.x, p.z), r = p.r * S, corner = p.kind === 'corner';
    const plate = g.createRadialGradient(X - r * 0.4, Y - r * 0.6, r * 0.2, X, Y, r * 2.1);
    plate.addColorStop(0, rgb(metal, 1.25)); plate.addColorStop(0.55, rgb(metal, 0.95)); plate.addColorStop(1, rgb(metal, 0.55));
    g.save();
    g.beginPath(); roundRect(g, cx - oz * S, cy - ox * S, 2 * oz * S, 2 * ox * S, 0.05 * S); g.clip();
    g.fillStyle = plate;
    g.beginPath(); g.arc(X, Y, corner ? r * 1.95 : r * 1.7, 0, Math.PI * 2); g.fill();
    g.fillStyle = rgb(liner, 0.85); g.beginPath(); g.arc(X, Y, r * 1.18, 0, Math.PI * 2); g.fill();
    const hole = g.createRadialGradient(X, Y, 0, X, Y, r);
    hole.addColorStop(0, '#000'); hole.addColorStop(0.8, '#060403'); hole.addColorStop(1, '#1a0e09');
    g.fillStyle = hole; g.beginPath(); g.arc(X, Y, r, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  // the pearl sights on the rails
  if (cfg && cfg.sights) {
    const railMid = d + (table.cushion.railWidth + EX) * 0.5, l = Math.max(cfg.sights.length * S / 2, 1.6 * dpr), w = Math.max(cfg.sights.width * S / 2, 0.9 * dpr);
    const dia = (x, z, alongX) => { const [X, Y] = P(x, z); g.beginPath();
      if (alongX) { g.moveTo(X, Y - l); g.lineTo(X + w, Y); g.lineTo(X, Y + l); g.lineTo(X - w, Y); }
      else { g.moveTo(X - l, Y); g.lineTo(X, Y - w); g.lineTo(X + l, Y); g.lineTo(X, Y + w); }
      g.closePath(); g.fill(); };
    g.fillStyle = 'rgba(242,236,222,0.9)';
    for (let i = 1; i <= 7; i++) { if (i === 4) continue; const z = -hl + geom.length * i / 8; dia(hw + railMid, z, false); dia(-hw - railMid, z, false); }
    for (let i = 1; i <= 3; i++) { const x = -hw + geom.width * i / 4; dia(x, hl + railMid, true); dia(x, -hl - railMid, true); }
  }

  // ---- the cue stick, lying in front of the table: from a little before the joint to the butt, butt to the right
  const marks = cueMarks(L), joint = marks.find(m => m.name === 'joint').z;
  const pic = cueLookDef(pick.cue) ? cueLookPicture(pick.cue, L, marks, cueRadiusAt(L)) : classicCuePicture(L, 2048);
  // it runs from low beside the table to high at the right
  const xa = cx + oz * S + Wc * 0.035, ya = Hc - m * 1.3, xb = Wc - m * 0.9, yb = m * 1.3;
  const run = Math.hypot(xb - xa, ya - yb), tilt = -Math.atan2(ya - yb, xb - xa);
  const s0 = joint - 0.07, K = run / (L - s0), key = pick.cue + ':' + Math.round(K * 100);
  let side = sides.get(key);
  if (!side) { side = cueSide(pic, L, s0, K); sides.set(key, side); if (sides.size > 16) sides.delete(sides.keys().next().value); }
  g.save();
  g.translate(xa, ya); g.rotate(tilt);
  // its shadow on the dark below, then the stick; its cut end fades away
  g.shadowColor = 'rgba(0,0,0,0.8)'; g.shadowBlur = 7 * dpr; g.shadowOffsetY = 4 * dpr;
  const fadeC = document.createElement('canvas'); fadeC.width = side.width; fadeC.height = side.height;
  const fg = fadeC.getContext('2d'); fg.drawImage(side, 0, 0);
  fg.globalCompositeOperation = 'destination-in';
  const fade = fg.createLinearGradient(0, 0, side.width * 0.16, 0); fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, 'rgba(0,0,0,1)');
  fg.fillStyle = fade; fg.fillRect(0, 0, side.width, side.height);
  g.drawImage(fadeC, 0, -side.height / 2);
  g.restore();
}

/** A rounded rectangle path. */
function roundRect(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r); g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r); g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
}

/** Item 166: the looks' data for the lists' swatches, once loaded: {looks, felts} (data/table-styles.json) and cues (data/cue-sticks.json). */
export async function lookSwatches() {
  await prepare();
  return { ...(loadedLooks() || {}), cues: cueLooksData() };
}
