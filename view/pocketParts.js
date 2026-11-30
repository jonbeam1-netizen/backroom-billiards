// Item 78 round 2: the pockets of a styled table, drawn so the parts fit together on purpose: the cushion ends with a
// rounded edge and a slightly darker facing, a leather lip that carries on from each jaw facing round the back of the
// pocket's opening, the brass castings set round that lip, and a thin shadow line where the brass sits on the wood or
// on the cushion's cloth. Drawing only, built from the same table data the rules use: the cushion noses, the jaws and
// the holes stay where the rules have them (roundedCushion says by how little its rounding moves the drawn edge).
//
// The shapes are worked out once in a pocket's own flat frame: p across the table (outward +), q along it, the hole's
// middle at (0, 0); for a corner pocket q is outward too. Every table size has the same pockets and rails, so one
// shape fits all four; it is then mirrored onto each pocket.
import * as THREE from '../lib/three.module.min.js';

/** How bright a cushion's end face is drawn against its top (1 = the same; it was 0.74, a dark wedge from above). */
const FACING_SHADE = 0.94;

// ---------------------------------------------------------------- small 2D helpers

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, s) => [a[0] * s, a[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const len = a => Math.hypot(a[0], a[1]);
const unit = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
/** The normal to the right of a direction of travel. */
const right = a => [a[1], -a[0]];
const ang = a => Math.atan2(a[1], a[0]);
/** a1 - a0 brought into (-pi, pi]. */
function turn(a0, a1) { let d = a1 - a0; while (d <= -Math.PI) d += 2 * Math.PI; while (d > Math.PI) d -= 2 * Math.PI; return d; }

/** Points along an arc round c of radius r, from angle a0 through `sweep`, about every `step` metres; the end left out. */
function arcPts(c, r, a0, sweep, step = 0.0015) {
  const n = Math.max(2, Math.ceil(Math.abs(sweep) * r / step)), out = [];
  for (let i = 0; i < n; i++) { const a = a0 + sweep * i / n; out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); }
  return out;
}
/** Points along a straight line from a toward b, about every `step` metres; b left out. */
function linePts(a, b, step = 0.002) {
  const n = Math.max(1, Math.ceil(len(sub(b, a)) / step)), out = [];
  for (let i = 0; i < n; i++) out.push(add(a, mul(sub(b, a), i / n)));
  return out;
}
/** Tag points with the kind of edge they are on. */
const tag = (pts, kind) => pts.map(p => ({ p, kind }));

/**
 * The round fillet of radius f at corner I, arriving along direction D and leaving along E: the points from the first
 * tangent point (t1) toward the second (t2, left out).
 */
function cornerFillet(I, D, E, f) {
  const th = Math.acos(Math.max(-1, Math.min(1, dot(D, E))));
  if (th < 1e-4) return { pts: [], t1: I, t2: I };
  const td = f * Math.tan(th / 2), t1 = sub(I, mul(D, td)), t2 = add(I, mul(E, td));
  const leftTurn = D[0] * E[1] - D[1] * E[0] > 0;
  const c = add(t1, mul(leftTurn ? [-D[1], D[0]] : right(D), f));
  const a0 = ang(sub(t1, c)), a1 = ang(sub(t2, c));
  return { pts: arcPts(c, f, a0, turn(a0, a1), 0.001), t1, t2 };
}

/** Drop points that sit on the one before (and the last if it sits on the first). */
function dedupe(loop) {
  const out = [];
  for (const x of loop) if (!out.length || len(sub(x.p, out[out.length - 1].p)) > 1e-6) out.push(x);
  while (out.length > 2 && len(sub(out[0].p, out[out.length - 1].p)) <= 1e-6) out.pop();
  return out;
}

// ---------------------------------------------------------------- one pocket's opening

/**
 * The back edge of the pocket's opening as drawn: from a little way along one jaw's top edge (on the cushion) to the
 * cushion's back corner, where the facing ends and the leather begins: a rounded turn outward (turnDeg, radius rB),
 * then a smooth curve that meets the rail cut's circle tangentially, round the back of the hole, and the same out to
 * the other jaw. (The jaws aim across the hole and their back corners lie inside the cut's circle, so the edge has to
 * turn outward there, as on a real table where the facing meets the pocket liner.) Going round it this way the hole is
 * on the left, the brass on the right.
 * @param {number[]} tip   the first jaw's nose tip (pocket frame)
 * @param {number[]} back  the first jaw's back corner (where the jaw meets the cushion's back line)
 * @param {number} R       the rail cut's radius
 * @param {(p:number[]) => number[]} mirror  the pocket's mirror (the first jaw onto the second)
 */
function openingPath(tip, back, R, mirror, leadLen, turnDeg, rB) {
  const J = unit(sub(back, tip));
  const lead = linePts(add(back, mul(J, -leadLen)), back, 0.0015);
  // the rounded turn at the back corner: a fillet of radius rB, starting at the corner
  const a = ang(J) - turnDeg * Math.PI / 180, D0 = [Math.cos(a), Math.sin(a)];
  const c = add(back, mul(right(J), rB)), f0 = ang(sub(back, c)), sweepF = -turnDeg * Math.PI / 180;
  const fil = arcPts(c, rB, f0, sweepF, 0.0008);
  const F = add(c, mul([Math.cos(f0 + sweepF), Math.sin(f0 + sweepF)], rB));
  // the curve out to the circle: a cubic from F (along D0) to a point E on the circle (along its anticlockwise tangent),
  // E chosen where the straight from F to E runs half way between the two directions
  let best = null;
  for (let k = -120; k <= 30; k++) {
    const ph = ang(F) + k * Math.PI / 180, E = [R * Math.cos(ph), R * Math.sin(ph)], T = [-Math.sin(ph), Math.cos(ph)];
    const ch = sub(E, F); if (len(ch) < 0.008) continue;
    const want = ang(D0) + turn(ang(D0), ang(T)) / 2, err = Math.abs(turn(want, ang(ch)));
    if (turn(ang(D0), ang(T)) > 0 && (!best || err < best.err)) best = { ph, E, T, err, L: len(ch) };
  }
  if (!best) throw new Error('pocket opening: turn ' + turnDeg + ' degrees cannot join the round back; use a larger turn');
  const { ph: tA, E, T } = best, h = best.L / 3;
  const P1 = add(F, mul(D0, h)), P2 = sub(E, mul(T, h)), bez = [];
  const nb = Math.max(4, Math.ceil(best.L * 1.3 / 0.0012));
  for (let i = 0; i < nb; i++) {
    const t = i / nb, u = 1 - t;
    bez.push([u * u * u * F[0] + 3 * u * u * t * P1[0] + 3 * u * t * t * P2[0] + t * t * t * E[0], u * u * u * F[1] + 3 * u * u * t * P1[1] + 3 * u * t * t * P2[1] + t * t * t * E[1]]);
  }
  const tB = ang(mirror(E));
  let sweep = tB - tA; while (sweep <= 0) sweep += 2 * Math.PI;
  const half = [...lead, ...fil, ...bez];
  const pts = [...half, ...arcPts([0, 0], R, tA, sweep, 0.0015), ...half.slice().reverse().map(mirror), mirror(lead[0])];
  const out = [];
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    if (i) s += len(sub(pts[i], pts[i - 1]));
    out.push({ p: pts[i], n: right(unit(sub(b, a))), s });
  }
  return { pts: out, J, leadLen, total: s, turnMid: c, turnR: rB };
}

/**
 * The brass's inner edge near the pocket: the opening path moved `w` toward the brass, joined by a fillet of radius fj
 * to the brass's straight edge along the cushion's back line (p = ai), which arrives from point `from`.
 * @returns {{line:number[][], fillet:number[][], t2:number[], rest:number[][]}}
 */
function brassInner(path, w, ai, from, fj) {
  const off = path.pts.map(o => add(o.p, mul(o.n, w)));
  const J = path.J, s0 = off[0];
  const I = add(s0, mul(J, (ai - s0[0]) / J[0]));   // where the moved jaw line crosses the straight edge
  const D = unit(sub(I, from));
  const { pts, t1, t2 } = cornerFillet(I, D, J, fj);
  const along = o => dot(sub(o, s0), J);
  const k0 = off.findIndex((o, i) => i > 0 && along(o) > along(t2) + 1e-4);
  return { line: [from, t1], fillet: pts, t2, rest: off.slice(Math.max(1, k0)) };
}

// ---------------------------------------------------------------- the castings

/**
 * A casting from its outline (closed, in world x and z, each point tagged with its kind of edge): a wall straight down
 * from the outline, a rounded rim whose radius follows the kind (blended along the outline so it changes smoothly),
 * and a flat top. Along the pocket's edge the wall is short (down to shortWall only).
 * @param {{p:number[], kind:string}[]} outline
 * @param {Object<string, number>} radius  the rim's radius for each kind
 * @returns {THREE.BufferGeometry[]}  the rim and walls (smooth), the top (flat); both with positions and normals
 */
function castingGeometry(outline, radius, top, bottom, shortWall) {
  const n = outline.length, P = outline.map(o => o.p);
  let area = 0;
  for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const left = e => (area > 0 ? [-e[1], e[0]] : right(e));   // the inward side
  const inward = P.map((p, i) => {
    const n0 = left(unit(sub(p, P[(i - 1 + n) % n]))), n1 = left(unit(sub(P[(i + 1) % n], p)));
    const m = unit(add(n0, n1));
    return mul(m, 1 / Math.max(0.5, dot(m, n0)));
  });
  // the rim's radius at each point: its kind's, smoothed over 6 mm either way
  const cum = [0]; for (let i = 1; i < n; i++) cum.push(cum[i - 1] + len(sub(P[i], P[i - 1])));
  const total = cum[n - 1] + len(sub(P[0], P[n - 1]));
  const raw = outline.map(o => radius[o.kind]);
  const R = raw.map((_, i) => {
    let sum = 0, wsum = 0;
    for (let j = 0; j < n; j++) {
      let dd = Math.abs(cum[j] - cum[i]); dd = Math.min(dd, total - dd);
      if (dd > 0.006) continue;
      const w = 1 - dd / 0.0065; sum += raw[j] * w; wsum += w;
    }
    return sum / wsum;
  });
  const STEPS = 7, K = STEPS + 2;   // ring 0: the wall's foot; ring 1: where the rim starts; then round the rim to the top
  const pos = [], idx = [];
  for (let i = 0; i < n; i++) {
    const r = R[i];
    // round the lip the wall stops just under the brass (below it is the open pocket mouth, and the leather hides the rest)
    pos.push(P[i][0], outline[i].kind === 'pocket' ? shortWall : bottom, P[i][1]);
    for (let k = 0; k <= STEPS; k++) {
      const th = k / STEPS * Math.PI / 2, inset = r * (1 - Math.cos(th)), y = top - r + r * Math.sin(th);
      pos.push(P[i][0] + inward[i][0] * inset, y, P[i][1] + inward[i][1] * inset);
    }
  }
  const at = (i, k) => (i % n) * K + k;
  for (let i = 0; i < n; i++) for (let k = 0; k < K - 1; k++) {
    const a = at(i, k), b = at(i + 1, k), c = at(i, k + 1), d = at(i + 1, k + 1);
    idx.push(a, b, c, b, d, c);
  }
  // the walls must face out: check the first wall's face against the inward direction, and turn every face if not
  {
    const v = i => [pos[idx[i] * 3], pos[idx[i] * 3 + 1], pos[idx[i] * 3 + 2]];
    const A = v(0), Bv = v(1), Cv = v(2);
    const e1 = [Bv[0] - A[0], Bv[1] - A[1], Bv[2] - A[2]], e2 = [Cv[0] - A[0], Cv[1] - A[1], Cv[2] - A[2]];
    const fx = e1[1] * e2[2] - e1[2] * e2[1], fz = e1[0] * e2[1] - e1[1] * e2[0];
    if (fx * inward[0][0] + fz * inward[0][1] > 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const rim = g.toNonIndexed();
  rim.deleteAttribute('uv');
  // the flat top inside the rim
  const cont = [];
  for (let i = 0; i < n; i++) { const o = at(i, K - 1) * 3; cont.push(new THREE.Vector2(pos[o], pos[o + 2])); }
  const faces = THREE.ShapeUtils.triangulateShape(cont, []);
  const tp = [], tn = [];
  for (const f of faces) {
    let [a, b, c] = f;
    const A = cont[a], B = cont[b], C = cont[c];
    // facing up: (B - A) x (C - A) has a negative y when (B - A).x (C - A).z - (B - A).z (C - A).x > 0
    if ((B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x) > 0) [b, c] = [c, b];
    for (const v of [a, b, c]) { tp.push(cont[v].x, top, cont[v].y); tn.push(0, 1, 0); }
  }
  const capG = new THREE.BufferGeometry();
  capG.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
  capG.setAttribute('normal', new THREE.Float32BufferAttribute(tn, 3));
  return [rim, capG];
}

// ---------------------------------------------------------------- the cushions, with rounded ends

/**
 * One strip of cushion between two pockets, the same as models.js cushionGeometry, except: the edge where its face
 * meets each jaw's end face is rounded in plan (radius tipR at the corner pockets, at most 3 mm at the side pockets),
 * the end face (the facing) is a little darker, and the cloth darkens softly over the last few centimetres toward each
 * end, where the rail and the brass shade it (a vertex colour).
 * The rounding lies inside the rules' corner and moves the drawn edge in by r (1 / sin(a / 2) - 1), a the corner's
 * angle: at the corner pockets' jaws (about 142 degrees) 8 mm of rounding moves it by 0.46 mm; at the side pockets'
 * (about 104 degrees) 3 mm moves it by 0.8 mm. Nothing else of the cushion moves.
 */
export function roundedCushion(seg, table, pk, noseAt, railAt, tipR, tipSide = 0.003) {
  const d = table.cushion.depth, hN0 = table.cushion.noseHeight, hT0 = table.cushion.railTopHeight;
  const hN = typeof noseAt === 'number' ? noseAt : hN0, hT = typeof railAt === 'number' ? railAt : hT0;
  const H = h => (hN === hN0 && hT === hT0 ? h : h <= hN0 ? h * hN / hN0 : hN + (h - hN0) * (hT - hN) / (hT0 - hN0));
  const L = Math.hypot(seg.bx - seg.ax, seg.bz - seg.az), tx = (seg.bx - seg.ax) / L, tz = (seg.bz - seg.az) / L;
  const isSide = (x, z) => Math.abs(z) < L * 0.25 && Math.abs(tz) > 0.5;
  const sideA = isSide(seg.ax, seg.az), sideB = isSide(seg.bx, seg.bz);
  const ra = sideA ? pk.sideJawRun : pk.cornerJawRun, rb = sideB ? pk.sideJawRun : pk.cornerJawRun;
  const prof = [[d, 0, 1], [0.014, 0, 1], [0.0055, H(0.02), 0], [0.0016, H(0.031), 0], [0, hN, 0], [0.0012, H(hN0 + 0.0022), 0],
    [0.0045, H(hN0 + 0.004), 0], [0.012, H(hT0 - 0.0008), 0], [0.03, H(hT0 - 0.0002), 0], [d, hT + 0.0004, 1]];   // item 89: the back edge 0.4 mm above the rail
  const n = prof.length, nx = seg.nx, nz = seg.nz;
  const A = k => [seg.ax - nx * prof[k][0] - tx * ra * prof[k][0] / d, prof[k][1], seg.az - nz * prof[k][0] - tz * ra * prof[k][0] / d];
  const B = k => [seg.bx - nx * prof[k][0] + tx * rb * prof[k][0] / d, prof[k][1], seg.bz - nz * prof[k][0] + tz * rb * prof[k][0] / d];
  const edgeN = [];
  for (let k = 0; k < n; k++) {
    const p = prof[k], q = prof[(k + 1) % n], db = q[0] - p[0], dh = q[1] - p[1], l = Math.hypot(db, dh);
    edgeN.push([-dh / l, db / l]);
  }
  const to3 = (nb, nh) => [-nx * nb, nh, -nz * nb];
  // each end: the way into the cushion (t), the way back along its jaw (j), the facing's outward normal, the rounding
  const ends = [
    { at: A, t: [tx, tz], j: unit([-nx - tx * ra / d, -nz - tz * ra / d]), r: sideA ? tipSide : tipR },
    { at: B, t: [-tx, -tz], j: unit([-nx + tx * rb / d, -nz + tz * rb / d]), r: sideB ? tipSide : tipR },
  ];
  for (const e of ends) {
    let cn = [-e.j[1], e.j[0]]; if (dot(cn, e.t) > 0) cn = [-cn[0], -cn[1]];
    e.cap = [cn[0], 0, cn[1]];
    // the end face is shaded as cloth pulled round the cushion's end, leaning up toward the lamp: both end faces of a
    // pocket then take the light softly and alike (one was bright and flat, the other dark and speckled; Jon,
    // 2026-11-29: "make the felt look right too its not jsut the leather")
    { const l = Math.hypot(cn[0], 0.85, cn[1]); e.capS = [cn[0] / l, 0.85 / l, cn[1] / l]; }
    const th = Math.acos(Math.max(-1, Math.min(1, dot(e.t, e.j))));
    e.td = e.r / Math.tan(th / 2); e.mid = unit(add(e.t, e.j)); e.cd = e.r / Math.sin(th / 2);
  }
  const STEPS = 10;
  /** The point at profile point k of end e, s steps round its rounding (0: where the face starts to round; STEPS: on the facing). */
  const station = (e, k, s) => {
    const P = e.at(k);
    // item 89: at the back (the rail side, depth d) the end face stops at the cushion's real back corner. Shifted back
    // along the jaw by the rounding like the rest, it ran about 10 mm on into the rail at the corner pockets and showed
    // as a green strip past the leather wall once that wall stood close to the end face.
    if (prof[k][0] >= d - 1e-9) return [P[0], P[1], P[2]];
    const S = [P[0] + e.t[0] * e.td, P[2] + e.t[1] * e.td], E = [P[0] + e.j[0] * e.td, P[2] + e.j[1] * e.td];
    const C = [P[0] + e.mid[0] * e.cd, P[2] + e.mid[1] * e.cd];
    const a0 = ang(sub(S, C)), a = a0 + turn(a0, ang(sub(E, C))) * s / STEPS;
    return [C[0] + e.r * Math.cos(a), P[1], C[1] + e.r * Math.sin(a)];
  };
  const shade = p => {
    const u = (p[0] - seg.ax) * tx + (p[2] - seg.az) * tz, dEnd = Math.max(0, Math.min(u, L - u));
    return 1 - 0.2 * Math.exp(-dEnd / 0.012);
  };
  const pos = [], nor = [], uv = [], col = [];
  const tri = (a, b, c, na, nb, nc, ua, ub, uc, ca, cb, cc) => {
    // keep the winding facing the way the normal points
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const want = [na[0] + nb[0] + nc[0], na[1] + nb[1] + nc[1], na[2] + nb[2] + nc[2]];
    if (fn[0] * want[0] + fn[1] * want[1] + fn[2] * want[2] < 0) { [b, c] = [c, b]; [nb, nc] = [nc, nb]; [ub, uc] = [uc, ub]; [cb, cc] = [cc, cb]; }
    pos.push(...a, ...b, ...c); nor.push(...na, ...nb, ...nc); uv.push(...ua, ...ub, ...uc); col.push(ca, ca, ca, cb, cb, cb, cc, cc, cc);
  };
  const blendN = (a, b, w) => {
    const v = [a[0] * (1 - w) + b[0] * w, a[1] * (1 - w) + b[1] * w, a[2] * (1 - w) + b[2] * w], l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  // the stations along every strip: A's rounding from its facing back to the straight, then B's out to its facing
  const st = [];
  for (let s = STEPS; s >= 0; s--) st.push({ e: ends[0], s });
  for (let s = 0; s <= STEPS; s++) st.push({ e: ends[1], s });
  const U = (p, v) => [p[0] * tx + p[2] * tz, v];
  let vAcc = 0;
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n, e = edgeN[k];
    const nAt = (idx, which) => {   // smooth across soft profile points
      if (prof[idx][2]) return to3(e[0], e[1]);
      const o = edgeN[which === 0 ? (idx - 1 + n) % n : idx];
      const m = [e[0] + o[0], e[1] + o[1]], l = Math.hypot(m[0], m[1]);
      return to3(m[0] / l, m[1] / l);
    };
    const nK = nAt(k, 0), nK2 = nAt(k2, 1);
    const segLen = Math.hypot(prof[k2][0] - prof[k][0], prof[k2][1] - prof[k][1]);
    for (let i = 0; i + 1 < st.length; i++) {
      const s0 = st[i], s1 = st[i + 1];
      const p0 = station(s0.e, k, s0.s), p1 = station(s1.e, k, s1.s), q0 = station(s0.e, k2, s0.s), q1 = station(s1.e, k2, s1.s);
      const w0 = s0.s / STEPS, w1 = s1.s / STEPS;
      const n00 = blendN(nK, s0.e.capS, w0), n10 = blendN(nK, s1.e.capS, w1), n01 = blendN(nK2, s0.e.capS, w0), n11 = blendN(nK2, s1.e.capS, w1);
      tri(p0, p1, q1, n00, n10, n11, U(p0, vAcc), U(p1, vAcc), U(q1, vAcc + segLen), shade(p0), shade(p1), shade(q1));
      tri(p0, q1, q0, n00, n11, n01, U(p0, vAcc), U(q1, vAcc + segLen), U(q0, vAcc + segLen), shade(p0), shade(q1), shade(q0));
    }
    vAcc += segLen;
  }
  // the facings: flat, only a little darker than the cushion's top, so the end does not read as a dark wedge from above
  for (const e of ends) {
    const ring = []; for (let k = 0; k < n; k++) ring.push(station(e, k, STEPS));
    const fN = e.capS, px = e.cap[0], pz = e.cap[2];
    const fu = p => [p[0] * pz - p[2] * px, p[1]];
    // a little darker toward the bed and toward the back, where the pocket and the rail shade it: a soft falloff, no flat slab
    const fs = p => { const up = Math.max(0, Math.min(1, p[1] / hT)); return FACING_SHADE * (0.8 + 0.2 * up * up); };
    for (let k = 1; k < n - 1; k++) tri(ring[0], ring[k], ring[k + 1], fN, fN, fN, fu(ring[0]), fu(ring[k]), fu(ring[k + 1]), fs(ring[0]), fs(ring[k]), fs(ring[k + 1]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// ---------------------------------------------------------------- everything round the pockets

/**
 * The leather lips and liners, the brass castings and the shadow lines round all six pockets.
 * @param {import('../rules/types.js').TableGeometry} geom
 * @param {Object} table  data/table.json
 * @param {{hT:number, railThick:number, corner:Object, side:Object, lip:{width:number, height:number}, shadow:number}} o
 *        corner: arm (how far each arm runs along its rail from the pocket's middle), overhang (past the rail's outer
 *        face), endRound, joinRound and the rim radii rimPocket, rimInner, rimEnd, rimOuter; side: arch (the outer arch's
 *        radius), footRound, joinRound, rimPocket, rimInner, rimOuter; shadow: the shadow line's width
 * @returns {{leather: THREE.BufferGeometry[], brass: THREE.BufferGeometry[], shadow: THREE.BufferGeometry[]}}
 */
export function pocketParts(geom, table, o) {
  const d = table.cushion.depth, pk = table.pockets, hT = o.hT, lip = 0.004;
  const hw = geom.halfW, hl = geom.halfL, ox = geom.outerHalfW;
  const ct = pk.cornerMouth / Math.SQRT2, sm = pk.sideMouth / 2;
  const top = hT + (o.rise || 0.0045), bottom = hT - o.railThick - 0.004, LEAD = o.lipLead === undefined ? 0.008 : o.lipLead;   // how far the lip runs onto the cushion, along the jaw's top edge
  const Lw = o.lip.width, Lh = o.lip.height;
  // how far the brass reaches over the line where the wood meets the cushion's cloth (Jon, 2026-11-29: "pull the brass
  // over the wood/felt line"); it was half a millimetre, the brass stopping at the line
  const OVER = o.over === undefined ? 0.0005 : o.over;

  // a corner pocket's frame: p = |x| - ca, q = |z| - cb; its first jaw is the long rail's (q negative)
  const cp = geom.pockets.find(p => p.kind === 'corner'), ca = Math.abs(cp.x), cb = Math.abs(cp.z), Rc = cp.r + lip;
  const cAin = hw + d - ca, cRo = ox - ca;
  const cBack = [cAin, hl - ct + pk.cornerJawRun - cb];
  const cMirror = p => [p[1], p[0]];
  const cPath = openingPath([hw - ca, hl - ct - cb], cBack, Rc, cMirror, LEAD, o.corner.turn, o.corner.turnRound);
  // a side pocket's frame: p = |x| - sa, q = z; its first jaw is at negative q
  const sp = geom.pockets.find(p => p.kind === 'side'), sa = Math.abs(sp.x), Rs = sp.r + lip;
  const sAin = hw + d - sa, sRo = ox - sa;
  const sBack = [sAin, -(sm - pk.sideJawRun)];
  const sMirror = p => [p[0], -p[1]];
  const sPath = openingPath([hw - sa, -sm], sBack, Rs, sMirror, o.side.lipLead === undefined ? LEAD : o.side.lipLead, o.side.turn, o.side.turnRound);

  // ---- the leather: a rounded lip along the opening's back edge (offsets toward the brass +), the liner hanging from
  // it into the hole. Over the cushion (the lead-in at each end) only the lip, tapering out, its hole side on the jaw's edge.
  const lipProfile = [[Lw * 0.65, hT + 0.0006], [Lw * 0.4, hT + Lh * 0.8], [0, hT + Lh], [-Lw * 0.4, hT + Lh * 0.6],
    [-Lw * 0.55, hT - 0.0008], [-Lw * 0.6, hT - 0.006], [-Lw * 0.66, 0.004], [-Lw * 0.75, -0.012], [-Lw * 0.8, -0.04]];
  // (the last point: the liner hangs well down into the hole's throat, so under each cushion's end it closes the pocket
  // off like the side of a leather bag, and nothing behind it shows: no wood, no hollow)
  const sweepLeather = (path, place) => {
    const pts = path.pts, m = lipProfile.length, pos = [], uv = [], col = [], idx = [];
    for (let i = 0; i < pts.length; i++) {
      const { p, n, s } = pts[i];
      const fromEnd = Math.min(s, path.total - s);
      // wall: the liner hangs from the lip from the cushion's back corner on, at once at its full depth, so its side
      // edge is one upright line that carries on from the cushion's end face (it was a loose flap standing a
      // centimetre in front of the end face, with a dark gap behind it: Jon, "this edge needs fixed too").
      // g: 0 at the back corner, 1 from 34 mm round the pocket: how far the lip and liner have moved out from the end
      // face's plane to their place round the hole (a smooth run, no jog at the corner).
      const past = fromEnd - path.leadLen;
      const gt = Math.max(0, Math.min(1, past / 0.034)), g = gt * gt * (3 - 2 * gt);
      // the lip's end lies on the cushion's top, pulled over the cushion's back corner and over the edge of its end
      // face (Jon, 2026-11-29: "just pull the leather over it all i can literaly see a black gap"): a closed end, round
      // in plan and in height, not an open cut. dome: 0 at the very end, 1 from 11 mm in.
      const dt = Math.max(0, Math.min(1, fromEnd / Math.min(0.0065, Math.max(0.002, path.leadLen - 0.002)))), dome = Math.sqrt(1 - (1 - dt) * (1 - dt));
      // over the cushion the lip sits a little toward the brass (it overhangs the end face by 3 mm, not 7: a ball rolling
      // along the end face must not pass through it); a small, slow move, so the lip keeps one even width (no wiggle)
      const shift = 0, oMid = Lw * 0.125;   // (no sideways move: it made the lip's end wiggle; Jon: "i just dont like this weird squigle")
      // over the cushion the leather also hangs down over the end face as an ear: nothing at the lip's end, the full
      // depth at the cushion's back corner, so no strip of cloth shows between the lip and the liner (Jon: "i see a
      // green line peaking through") and the liner has no loose edge
      const et = Math.max(0, Math.min(1, fromEnd / Math.max(path.leadLen, 1e-6))), ear = past >= -0.0005 ? 1 : 0;   // (it hung over the end face beside the lip's end too, and from above that dark flap read as a hole: Jon, "pull the felt towards teh brass to cover that hole")
      let v = 0, lastOff = 0, lastY = 0;
      for (let k = 0; k < m; k++) {
        let [off, y] = lipProfile[k];
        if (k >= 4) {
          // the lip's lower edge and the liner: flush with the end face at the corner (a hair in front of it)
          off = -0.0005 + (off + 0.0005) * g;   // item 89: 0.5 mm in front of the end face (it was 3.6, a dark upright wall at each cushion end; at 1.8 the cushion's back corner had shown through as a green line while the draw-order pulls were in)
          // at the roll's end its pocket-side edge closes in with the rest (it stayed straight: a pointed, leaf-shaped tip)
          if (past < 0) off = oMid + (off - oMid) * Math.max(0.05, dome);
          // the deep last point is only for the cushion ends (the bag's side); round the back of the pocket the liner
          // ends 12 mm under the cloth as it always did, so the net shows under it (Jon: "noooo our net! bring back how
          // we had the net before")
          // (it hung 40 mm deep at the cushion ends, to hide a hollow the throat now closes: Jon, 2026-11-29, "why is it
          // hanging down low like this it looks bad"; cut to the same depth as the rest)
          if (k === m - 1) y = lipProfile[m - 2][1];
          // at the cushion's end the liner stops level with the bottom of the cushion's end face (the cloth's level); it
          // reaches its 12 mm under the cloth only further round the pocket. Before, its corner hung into the hole in
          // front of the net (Jon, 2026-11-29, a second time: "now just fix this please try again").
          if (k >= 5 && y < 0.0005) y = 0.0005 + (y - 0.0005) * g;
          if (k >= 5) { const y4 = lipProfile[4][1]; y = y4 + (y - y4) * ear; }
          y -= (1 - g) * 0.003 * dome;   // over the cushion the lip wraps a little down over the end face's top edge
        } else {
          // the end closes toward the brass: its brass side stays hard against the plate to the very end, so no dark notch
          // opens between leather, brass and cushion (Jon, 2026-11-29: "just fill in this gap")
          // The roll keeps its full size from the cushion's back corner on, and closes (a rounded end, about its own
          // middle) only over the last millimetres of its run on top of the cushion. Behind the cushion's back corner
          // there is an open cut in the rail under the leather: an end that got narrower or lower there (as it did)
          // let you look down into it (Jon, 2026-11-29: "THE LITERAL BLACK HOLE GAP").
          y = hT + (y - hT) * Math.max(0.05, dome);
          off = oMid + (off - oMid) * Math.max(0.05, dome) + shift;
        }
        const wp = place([p[0] + n[0] * off, p[1] + n[1] * off]);
        pos.push(wp[0], y, wp[1]);
        // the leather's picture is laid by the real distance round the lip, so it does not smear where the end narrows
        if (k) v += Math.hypot(off - lastOff, y - lastY);
        lastOff = off; lastY = y;
        uv.push(s, v);
        const c = y > hT - 0.003 ? 1 : y < -0.012 ? 0.1 : Math.max(0.25, 0.25 + 0.75 * (y + 0.012) / (hT + 0.009));   // as before; darker only deep in the hole
        col.push(c, c, c);
      }
    }
    for (let i = 0; i + 1 < pts.length; i++) for (let k = 0; k < m - 1; k++) {
      const a = i * m + k, b = (i + 1) * m + k;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g.toNonIndexed();
  };

  // ---- the brass outlines, each one closed loop in the pocket's frame with the brass on the right of the way round
  const w = Lw * 0.65 - 0.0005;     // the brass's inner edge sits on the lip's outer shoulder
  const mirrorLoop = (list, mirror) => list.map(x => ({ p: mirror(x.p), kind: x.kind })).reverse();
  const buildCorner = () => {
    const C = o.corner, A = cAin - OVER, O = cRo + C.overhang, cap = C.arm, fE = C.endRound;
    const bi = brassInner(cPath, w, A, [A, -cap + fE], C.joinRound);
    const restHalf = [];
    for (const p of bi.rest) { if (p[0] - p[1] > 0) restHalf.push(p); else break; }   // up to the diagonal (p = q)
    const halfLoop = [
      ...tag(linePts([O, 0], [O, -cap + fE]), 'outer'),                          // down the long rail's outer edge
      ...tag(cornerFillet([O, -cap], [0, -1], [-1, 0], fE).pts, 'end'),           // the arm's square end
      ...tag(linePts([O - fE, -cap], [A + fE, -cap]), 'end'),
      ...tag(cornerFillet([A, -cap], [-1, 0], [0, 1], fE).pts, 'end'),
      ...tag(linePts(bi.line[0], bi.line[1]), 'inner'),                           // along the cushion's back
      ...tag(bi.fillet, 'pocket'),
      ...tag(linePts(bi.t2, bi.rest[0], 0.0015), 'pocket'), ...tag(restHalf, 'pocket'),   // round the lip
    ];
    const outerArc = tag(arcPts([0, 0], O, Math.PI / 2, -Math.PI / 2), 'outer');   // the round outer corner
    return dedupe([...outerArc, ...halfLoop, ...mirrorLoop(halfLoop, cMirror)]);
  };
  const buildSide = () => {
    const C = o.side, A = sAin - OVER, Ra = C.arch, fF = C.footRound, PL = C.plate;
    let outer, fc;
    if (PL) {
      // a flat plate lying on the rail (Jon's photos, 2026-11-29): a rectangle with rounded outer corners, its outer
      // edge PL.reach from the pocket's middle, PL.half to either side along the rail, down square onto the cushion's back
      const X = PL.reach, W = PL.half, r = PL.round;
      const oc = cornerFillet([X, -W], [0, -1], [-1, 0], r);
      fc = cornerFillet([A, -W], [-1, 0], [0, 1], fF);
      outer = [...linePts([X, 0], oc.t1), ...oc.pts, ...linePts(oc.t2, fc.t1)];
    } else {
      // the horseshoe: one arch round the pocket, its two feet coming down square onto the cushion's back line
      const aFoot = Math.atan2(-Math.sqrt(Ra * Ra - A * A), A), foot = [A, Ra * Math.sin(aFoot)];
      fc = cornerFillet(foot, [Math.sin(aFoot), -Math.cos(aFoot)], [0, 1], fF);   // from the arch (clockwise) onto the foot
      outer = arcPts([0, 0], Ra, 0, ang(fc.t1));
    }
    const bi = brassInner(sPath, w, A, fc.t2, C.joinRound);
    const restHalf = [];
    for (const p of bi.rest) { if (p[1] < 0) restHalf.push(p); else break; }   // up to the middle (q = 0)
    const halfLoop = [
      ...tag(outer, 'arch'),                                     // from the middle of the outer edge down to the foot
      ...tag(fc.pts, 'inner'),
      ...tag(linePts(fc.t2, bi.line[1]), 'inner'),               // the foot, along the cushion's back
      ...tag(bi.fillet, 'pocket'),
      ...tag(linePts(bi.t2, bi.rest[0], 0.0015), 'pocket'), ...tag(restHalf, 'pocket'),
    ];
    return dedupe([...halfLoop, ...mirrorLoop(halfLoop, sMirror)]);
  };
  const cornerLoop = buildCorner(), sideLoop = buildSide();
  const C = o.corner, S = o.side;
  const radiusC = { pocket: C.rimPocket, inner: C.rimInner, end: C.rimEnd, outer: C.rimOuter };
  const radiusS = { pocket: S.rimPocket, inner: S.rimInner, arch: S.rimOuter };

  // ---- the shadow line: a thin dark strip just outside the brass where it sits on the wood or on the cushion
  const strip = (loop, place, keepIt) => {
    const n = loop.length, pos = [], nor = [], uv = [];
    let area = 0;
    for (let i = 0; i < n; i++) { const a = loop[i].p, b = loop[(i + 1) % n].p; area += a[0] * b[1] - b[0] * a[1]; }
    for (let i = 0; i < n; i++) {
      const a = loop[i], b = loop[(i + 1) % n];
      if (!keepIt(a) || !keepIt(b)) continue;
      const e = unit(sub(b.p, a.p)), out = area > 0 ? right(e) : [-e[1], e[0]];
      const quad = [a.p, b.p, add(b.p, mul(out, o.shadow)), add(a.p, mul(out, o.shadow))].map(place);
      for (const k of [0, 2, 1, 0, 3, 2]) { pos.push(quad[k][0], hT + 0.0004, quad[k][1]); nor.push(0, 1, 0); uv.push(0, 0); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return g;
  };
  // the cushion is under the brass's straight edge only behind its jaw; the wood's top is flat only away from its rounded edge
  const cJaw = cBack[1] - 0.003, sJaw = -sBack[1] + 0.003, flat = 0.01;
  const cKeep = x => (x.kind === 'end' && Math.max(x.p[0], x.p[1]) < cRo - flat) || (x.kind === 'inner' && Math.min(x.p[0], x.p[1]) < cJaw);
  const sKeep = x => (x.kind === 'arch' && x.p[0] < sRo - flat) || (x.kind === 'inner' && Math.abs(x.p[1]) > sJaw);

  // ---- cloth pulled back to the brass behind each cushion's back corner (Jon, 2026-11-29: "literaly just pull the felt
  // towards teh brass to cover that hole"): a round piece of the cushion's cloth just under the rail top's height,
  // inside the turn the opening's edge makes there, so it lies wholly under the brass's corner and the lip's brass side
  // and never on the pocket's side of the lip. Whatever opens between brass and leather there shows cloth.
  const feltPatch = (path, place, mirror, back, trim) => {
    const pos = [], nor = [], uv = [], col = [], y = hT - 0.0012, R = Math.max(0.004, path.turnR - 0.0008), N = 20;
    // and a strip right behind the cushion's back edge, over its last 3 cm before the back corner, at the cushion's
    // own height: the brass's edge slants away from the cushion there toward the leather, and the triangle it left open
    // showed the rail's wood below (measured with pick; Jon's "two little blips")
    // Item 94: at the side pockets (trim) the strip's pocket-side edge follows the opening's edge, 0.5 mm behind it; a
    // plain square reached 8 mm past that edge there and showed as a green speck under the leather roll's end.
    const p0 = back[0] - 0.001, p1 = back[0] + 0.018, qLo = back[1] - 0.03, qHi = back[1] + 0.002;
    const half = path.pts.slice(0, path.pts.length >> 1);
    const edgeQ = p => {   // the opening edge's q where it crosses p (the first crossing), or none
      for (let i = 0; i + 1 < half.length; i++) {
        const a = half[i].p, b = half[i + 1].p;
        if ((a[0] - p) * (b[0] - p) <= 0 && a[0] !== b[0]) return a[1] + (b[1] - a[1]) * (p - a[0]) / (b[0] - a[0]);
      }
      return Infinity;
    };
    const cols = trim ? 16 : 1, cells = [];
    for (let i = 0; i < cols; i++) {
      const pa = p0 + (p1 - p0) * i / cols, pb = p0 + (p1 - p0) * (i + 1) / cols;
      const ta = trim ? Math.min(qHi, edgeQ(pa) - 0.0005) : qHi, tb = trim ? Math.min(qHi, edgeQ(pb) - 0.0005) : qHi;
      if (ta > qLo + 0.0005 && tb > qLo + 0.0005) cells.push([[pa, qLo], [pb, qLo], [pb, tb], [pa, ta]]);
    }
    for (const m of [q => q, mirror]) for (const cell of cells) {
      const q4 = cell.map(q => place(m(q)));
      for (const t of [[0, 1, 2], [0, 2, 3]]) {
        // item 96: 0.2 mm above the cushion's back edge (hT + 0.0004, item 89), so no strip of the cushion's dark back face
        // stands above it (it was at hT - 0.0004: 0.8 mm of that face showed black from behind the rail)
        let [A, B, D] = t.map(k => [q4[k][0], hT + 0.0006, q4[k][1]]);
        if ((B[2] - A[2]) * (D[0] - A[0]) - (B[0] - A[0]) * (D[2] - A[2]) < 0) [B, D] = [D, B];   // facing up
        for (const P of [A, B, D]) { pos.push(...P); nor.push(0, 1, 0); uv.push(P[0], P[2]); col.push(1, 1, 1); }
      }
    }
    for (const c0 of [path.turnMid, mirror(path.turnMid)]) {
      const C = place(c0);
      for (let i = 0; i < N; i++) {
        const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2;
        const P1 = place([c0[0] + R * Math.cos(a0), c0[1] + R * Math.sin(a0)]), P2 = place([c0[0] + R * Math.cos(a1), c0[1] + R * Math.sin(a1)]);
        let A = [C[0], y, C[1]], B = [P1[0], y, P1[1]], D = [P2[0], y, P2[1]];
        if ((B[2] - A[2]) * (D[0] - A[0]) - (B[0] - A[0]) * (D[2] - A[2]) < 0) [B, D] = [D, B];   // facing up
        for (const P of [A, B, D]) { pos.push(...P); nor.push(0, 1, 0); uv.push(P[0], P[2]); col.push(0.85, 0.85, 0.85); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  };
  const leather = [], brass = [], shadow = [], felt = [];
  // the small round-headed pins that hold a plate down (o.pins: their radius; none without it)
  const pin = (x, z) => {
    const g = new THREE.SphereGeometry(o.pins, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2);
    g.scale(1, 0.55, 1); g.translate(x, top - 0.0002, z);
    const flat = g.toNonIndexed(); flat.deleteAttribute('uv');
    return flat;
  };
  const put = (path, loop, radius, keepIt, place, pins, mirror, back, trim) => {
    leather.push(sweepLeather(path, place));
    felt.push(feltPatch(path, place, mirror, back, trim));
    // a plate is thin: its edge goes just into the wood (o.plateDeep), not down the rail's whole side, where it showed
    // as a tall band of brass on the table's outside (Jon, 2026-11-29)
    for (const g of castingGeometry(loop.map(x => ({ p: place(x.p), kind: x.kind })), radius, top, o.plateDeep ? hT - o.plateDeep : bottom, hT - 0.004)) brass.push(g);
    shadow.push(strip(loop, place, keepIt));
    if (o.pins) for (const q of pins) { const w2 = place(q); brass.push(pin(w2[0], w2[1])); }
  };
  // where the pins sit, in each pocket's own frame: near the plate's corners and along its outer edge
  const cPins = (() => {
    const C2 = o.corner, A = cAin - OVER, O = cRo + C2.overhang, cap = C2.arm, e = o.pinInset || 0.011, list = [];
    for (const m of [p => p, cMirror]) list.push(m([O - e, -cap + e]), m([A + e, -cap + e]), m([O - e, -cap * 0.4]));
    const dgl = (O - e * 1.6) * Math.SQRT1_2; list.push([dgl, dgl]);
    return list;
  })();
  const sPins = (() => {
    const PL = o.side.plate; if (!PL) return [];
    const A = sAin - OVER, e = o.pinInset || 0.011;
    return [[PL.reach - e, -PL.half + e], [PL.reach - e, PL.half - e], [A + e, -PL.half + e], [A + e, PL.half - e]];
  })();
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) put(cPath, cornerLoop, radiusC, cKeep, ([p, q]) => [sx * (ca + p), sz * (cb + q)], cPins, cMirror, cBack);
  for (const sx of [-1, 1]) put(sPath, sideLoop, radiusS, sKeep, ([p, q]) => [sx * (sa + p), q], sPins, sMirror, sBack, true);
  return { leather, brass, shadow, felt, cornerLoop, sideLoop, cPath, sPath };
}
