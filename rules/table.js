// Builds the table's hit shapes from data/table.json for one size. No trig: only sqrt.
//
// Pocket order (index into TableGeometry.pockets):
//   0 rack end, left (-X, -Z)    1 rack end, right (+X, -Z)
//   2 side, left (-X, Z 0)       3 side, right (+X, Z 0)
//   4 break end, left (-X, +Z)   5 break end, right (+X, +Z)
// "Left" and "right" as seen standing at the break end looking down the table.

/** @typedef {import('./types.js').TableGeometry} TableGeometry */

/**
 * One straight cushion piece, with extra fields the rules use.
 * @typedef {Object} CushionPiece
 * @property {number} ax @property {number} az @property {number} bx @property {number} bz
 * @property {number} nx @property {number} nz   unit normal into the playing area
 * @property {number} ux @property {number} uz   unit direction from a to b
 * @property {number} len
 * @property {'nose'|'jaw'} kind
 */

/** Built tables, per table data object, size and ball size. The result depends only on the data, so caching cannot change results. */
const cache = new WeakMap();

/**
 * Item 62: how big the balls are in a game with this ball size, as a share of the normal ball
 * (data/table.json ball.sizes: normal 1, small 0.75, tiny 0.5, big 1.25, huge 1.5; item 66 added big and huge).
 * A missing or unknown ball size is the normal ball (1).
 * @param {Object} data  either the GameData ({table, physics}) or data/table.json itself
 * @param {string} [ballSize]  'normal', 'small', 'tiny', 'big' or 'huge' (a game's state.ballSize; missing means normal)
 * @returns {number}
 */
export function ballScale(data, ballSize) {
  const t = data.table ? data.table : data;
  const sizes = t.ball.sizes;
  if (!sizes || typeof ballSize !== 'string' || typeof sizes[ballSize] !== 'number' || !(sizes[ballSize] > 0)) return 1;
  return sizes[ballSize];
}

/**
 * Builds the table for one size.
 * Item 62: with a ball size other than normal, the ball radius and the cushion's nose height (the height where a
 * resting ball meets the cushion) are scaled by ballScale, so a small ball meets the cushion at the same point of the
 * ball as a normal one. The playing area, the pockets, the jaws and the rail stay exactly as they are.
 * Item 66: with a ball bigger than normal the nose would end up above the rail top (a huge ball's nose is 54 mm, the
 * rail top 42 mm), so for those sizes the rail top's height is scaled too: the cushion and the rail are the same shape
 * in balls. For the normal ball and the smaller ones the rail top is untouched. The pockets, the jaws and the playing
 * area keep their size for every ball size.
 * @param {Object} data  either the GameData ({table, physics}) or data/table.json itself
 * @param {string} size  '7', '8', '9' or '12'
 * @param {string} [ballSize]  'normal' (or missing), 'small', 'tiny', 'big' or 'huge'
 * @returns {TableGeometry}
 */
export function buildTable(data, size, ballSize) {
  const t = data.table ? data.table : data;
  let bySize = cache.get(t);
  if (!bySize) { bySize = {}; cache.set(t, bySize); }
  const scale = ballScale(t, ballSize);
  const key = scale === 1 ? String(size) : String(size) + '|' + ballSize;
  if (bySize[key]) return bySize[key];
  const geo = makeTable(t, String(size), scale);
  bySize[key] = geo;
  return geo;
}

/**
 * @param {number} ax @param {number} az @param {number} bx @param {number} bz
 * @param {number} towardX @param {number} towardZ  a point on the side the normal must face
 * @param {'nose'|'jaw'} kind
 * @returns {CushionPiece}
 */
function makePiece(ax, az, bx, bz, towardX, towardZ, kind) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.sqrt(dx * dx + dz * dz);
  const ux = dx / len, uz = dz / len;
  let nx = -uz, nz = ux;
  const mx = (ax + bx) / 2, mz = (az + bz) / 2;
  if (nx * (towardX - mx) + nz * (towardZ - mz) < 0) { nx = -nx; nz = -nz; }
  return { ax, az, bx, bz, nx, nz, ux, uz, len, kind };
}

/**
 * @param {Object} t     data/table.json
 * @param {string} size
 * @param {number} scale  the ball size as a share of the normal ball (1 for the normal ball)
 * @returns {TableGeometry}
 */
function makeTable(t, size, scale) {
  const dims = t.sizes[size];
  if (!dims) throw new Error('table.json has no size ' + size);
  const length = dims.length, width = dims.width;
  const halfL = length / 2, halfW = width / 2;
  const p = t.pockets, c = t.cushion;
  const depth = c.depth;
  const ct = p.cornerMouth / Math.sqrt(2);        // corner tip distance from the corner point, along each rail
  const sm = p.sideMouth / 2;
  const cornerOut = (p.cornerShelf + p.cornerHoleRadius) / Math.sqrt(2);  // per axis, along the diagonal
  /** @type {CushionPiece[]} */
  const cushions = [];
  /** @type {{x:number, z:number, r:number, kind:'corner'|'side', quad:number[]}[]} */
  const pockets = [];

  /** @param {number} sx @param {number} sz */
  function corner(sx, sz) {
    const t1x = sx * halfW, t1z = sz * (halfL - ct);                  // tip on the long rail
    const t2x = sx * (halfW - ct), t2z = sz * halfL;                  // tip on the short rail
    const j1x = sx * (halfW + depth), j1z = sz * (halfL - ct + p.cornerJawRun);
    const j2x = sx * (halfW - ct + p.cornerJawRun), j2z = sz * (halfL + depth);
    const hx = sx * (halfW - ct / 2) + sx * cornerOut;
    const hz = sz * (halfL - ct / 2) + sz * cornerOut;
    cushions.push(makePiece(t1x, t1z, j1x, j1z, hx, hz, 'jaw'));
    cushions.push(makePiece(t2x, t2z, j2x, j2z, hx, hz, 'jaw'));
    pockets.push({ x: hx, z: hz, r: p.cornerHoleRadius, kind: 'corner', quad: [t1x, t1z, j1x, j1z, j2x, j2z, t2x, t2z] });
  }
  /** @param {number} sx */
  function side(sx) {
    const tx = sx * halfW;
    const jx = sx * (halfW + depth), jz = sm - p.sideJawRun;
    const hx = sx * (halfW + p.sideShelf + p.sideHoleRadius);
    cushions.push(makePiece(tx, sm, jx, jz, hx, 0, 'jaw'));
    cushions.push(makePiece(tx, -sm, jx, -jz, hx, 0, 'jaw'));
    pockets.push({ x: hx, z: 0, r: p.sideHoleRadius, kind: 'side', quad: [tx, sm, jx, jz, jx, -jz, tx, -sm] });
  }

  corner(-1, -1); corner(1, -1); side(-1); side(1); corner(-1, 1); corner(1, 1);

  // Noses: two on each long rail (split by the side pocket), one on each short rail.
  for (const sx of [-1, 1]) {
    cushions.push(makePiece(sx * halfW, -(halfL - ct), sx * halfW, -sm, 0, 0, 'nose'));
    cushions.push(makePiece(sx * halfW, sm, sx * halfW, halfL - ct, 0, 0, 'nose'));
  }
  for (const sz of [-1, 1]) {
    cushions.push(makePiece(-(halfW - ct), sz * halfL, halfW - ct, sz * halfL, 0, 0, 'nose'));
  }

  // the ball, and the cushion's nose at the same point of the ball for every ball size (item 62); for a bigger ball the
  // rail top rises with it (item 66), so the nose stays below the rail top
  const R = t.ball.radius * scale;
  const nose = c.noseHeight * scale;
  const lift = nose - R;
  return {
    size, length, width, halfL, halfW,
    cushions, pockets,
    lineZ: t.spots.lineZ * length,
    rackX: 0,
    rackZ: -t.spots.rackZ * length,
    outerHalfL: halfL + depth + c.railWidth,
    outerHalfW: halfW + depth + c.railWidth,
    // Extra fields (not in types.js) the rules and view may use:
    ballRadius: R,
    noseHeight: nose,
    railTopHeight: scale > 1 ? c.railTopHeight * scale : c.railTopHeight,
    floorY: t.floorY,
    noseReach: Math.sqrt(R * R - lift * lift),   // flat distance from a resting ball's centre to the nose line when touching
  };
}
