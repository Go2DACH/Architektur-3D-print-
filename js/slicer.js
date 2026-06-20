// Geometry slicing: clip a triangle soup by an axis-aligned plane and close the
// cut with a solid cap, so every resulting piece is watertight (printable and
// glueable). Geometry format is the flat 9-floats-per-triangle array used app-wide.

import * as THREE from 'three';

// Clip a triangle array by the plane `axis = value`.
//   side  = +1  keep the part where coord >= value
//   side  = -1  keep the part where coord <= value
//   capSign     direction (+1/-1 along axis) the cap face should point.
//               Pass 0 to skip the cap.
// Returns a new flat triangle array (kept geometry + cap).
export function clipByPlane(tris, axis, value, side, capSign, eps) {
  const kept = [];
  const segments = []; // cut edges on the plane, as [u1, v1, u2, v2] in-plane coords
  const [u, v] = inPlaneAxes(axis);

  const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
  for (let i = 0; i < tris.length; i += 9) {
    A[0] = tris[i];     A[1] = tris[i + 1]; A[2] = tris[i + 2];
    B[0] = tris[i + 3]; B[1] = tris[i + 4]; B[2] = tris[i + 5];
    C[0] = tris[i + 6]; C[1] = tris[i + 7]; C[2] = tris[i + 8];

    const poly = [A, B, C];
    const out = [];
    const crossings = [];
    const n = poly.length;
    for (let k = 0; k < n; k++) {
      const p = poly[k];
      const q = poly[(k + 1) % n];
      const dp = side * (p[axis] - value);
      const dq = side * (q[axis] - value);
      const inP = dp >= 0;
      const inQ = dq >= 0;
      if (inP) out.push(p.slice());
      if (inP !== inQ) {
        const t = dp / (dp - dq);
        const ip = [
          p[0] + (q[0] - p[0]) * t,
          p[1] + (q[1] - p[1]) * t,
          p[2] + (q[2] - p[2]) * t,
        ];
        ip[axis] = value; // snap exactly onto the plane
        out.push(ip);
        crossings.push(ip);
      }
    }

    // Fan-triangulate the kept polygon.
    for (let k = 1; k + 1 < out.length; k++) {
      pushTri(kept, out[0], out[k], out[k + 1]);
    }

    // A crossing triangle contributes one boundary segment for the cap.
    if (capSign !== 0 && crossings.length === 2) {
      segments.push([crossings[0][u], crossings[0][v], crossings[1][u], crossings[1][v]]);
    }
  }

  if (capSign !== 0 && segments.length >= 3) {
    buildCap(kept, segments, axis, value, capSign, eps);
  }
  return Float32Array.from(kept);
}

// Extract the horizontal slab between `low` and `high` along `axis`, capped
// top and bottom -> one storey with a solid floor and ceiling.
export function extractSlab(tris, axis, low, high, eps) {
  const above = clipByPlane(tris, axis, low, +1, -1, eps); // floor cap faces down
  return clipByPlane(above, axis, high, -1, +1, eps);      // ceiling cap faces up
}

function inPlaneAxes(axis) {
  if (axis === 0) return [1, 2];
  if (axis === 1) return [0, 2];
  return [0, 1];
}

function pushTri(arr, a, b, c) {
  arr.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}

// ---- Cap generation: turn the loose cut segments into filled triangles. ----
function buildCap(out, segments, axis, value, capSign, eps) {
  const [u, v] = inPlaneAxes(axis);
  const weld = new PointWeld(eps);
  const edges = new Set();
  const adj = new Map(); // index -> Set of neighbour indices

  for (const s of segments) {
    const a = weld.add(s[0], s[1]);
    const b = weld.add(s[2], s[3]);
    if (a === b) continue;
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (edges.has(key)) continue;
    edges.add(key);
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  }

  const used = new Set();
  const loops = [];
  for (const startKey of edges) {
    if (used.has(startKey)) continue;
    const [s0, s1] = startKey.split('_').map(Number);
    const loop = walkLoop(s0, s1, adj, used);
    if (loop && loop.length >= 3) loops.push(loop.map((idx) => weld.points[idx]));
  }
  if (!loops.length) return;

  // Classify each loop as outer boundary or hole via even-odd containment.
  const meta = loops.map((pts) => ({ pts, area: signedArea(pts), depth: 0 }));
  for (let i = 0; i < meta.length; i++) {
    const probe = meta[i].pts[0];
    for (let j = 0; j < meta.length; j++) {
      if (i === j) continue;
      if (pointInPoly(probe, meta[j].pts)) meta[i].depth++;
    }
  }

  const outers = meta.filter((m) => m.depth % 2 === 0);
  const holes = meta.filter((m) => m.depth % 2 === 1);

  for (const outer of outers) {
    // Holes whose immediate parent is this outer loop.
    const myHoles = holes.filter(
      (h) => h.depth === outer.depth + 1 && pointInPoly(h.pts[0], outer.pts)
    );
    const contour = ensureOrient(outer.pts, true);  // CCW
    const holeContours = myHoles.map((h) => ensureOrient(h.pts, false)); // CW

    let triIdx;
    try {
      triIdx = THREE.ShapeUtils.triangulateShape(
        contour.map((p) => new THREE.Vector2(p[0], p[1])),
        holeContours.map((hc) => hc.map((p) => new THREE.Vector2(p[0], p[1])))
      );
    } catch (e) {
      continue;
    }

    const all = contour.concat(...holeContours);
    for (const [ia, ib, ic] of triIdx) {
      const pa = to3D(all[ia], axis, value, u, v);
      const pb = to3D(all[ib], axis, value, u, v);
      const pc = to3D(all[ic], axis, value, u, v);
      // Orient so the cap normal points along capSign.
      if (faceNormalAxis(pa, pb, pc, axis) * capSign < 0) {
        pushTri(out, pa, pc, pb);
      } else {
        pushTri(out, pa, pb, pc);
      }
    }
  }
}

function walkLoop(start, next, adj, used) {
  const loop = [start];
  let prev = start;
  let cur = next;
  markUsed(used, start, next); // consume the seed edge so we don't backtrack over it
  let guard = 0;
  const maxSteps = adj.size * 4 + 8;
  while (guard++ < maxSteps) {
    loop.push(cur); // loop is [start, ..., cur]
    const neighbours = adj.get(cur);
    let chosen = -1;
    // Prefer the edge that closes the loop back to the start.
    if (neighbours.has(start) && !isUsed(used, cur, start)) {
      chosen = start;
    } else {
      for (const nb of neighbours) {
        if (nb === prev) continue;
        if (isUsed(used, cur, nb)) continue;
        chosen = nb;
        break;
      }
    }
    if (chosen === -1) break;
    markUsed(used, cur, chosen);
    if (chosen === start) return loop; // closed: [start, ..., cur]
    prev = cur;
    cur = chosen;
  }
  return loop.length >= 3 ? loop : null;
}

function markUsed(used, a, b) { used.add(a < b ? `${a}_${b}` : `${b}_${a}`); }
function isUsed(used, a, b) { return used.has(a < b ? `${a}_${b}` : `${b}_${a}`); }

function to3D(p2, axis, value, u, v) {
  const out = [0, 0, 0];
  out[axis] = value;
  out[u] = p2[0];
  out[v] = p2[1];
  return out;
}

function faceNormalAxis(a, b, c, axis) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  return [nx, ny, nz][axis];
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function ensureOrient(pts, wantCCW) {
  const ccw = signedArea(pts) > 0;
  return ccw === wantCCW ? pts.slice() : pts.slice().reverse();
}

function pointInPoly(pt, poly) {
  let inside = false;
  const x = pt[0], y = pt[1];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const hit = (yi > y) !== (yj > y) &&
      x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-30) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

// Welds nearby 2D points so cut segments connect into closed loops.
class PointWeld {
  constructor(eps) {
    this.eps = eps;
    this.inv = 1 / Math.max(eps, 1e-9);
    this.map = new Map();
    this.points = [];
  }
  add(x, y) {
    const kx = Math.round(x * this.inv);
    const ky = Math.round(y * this.inv);
    const key = `${kx}_${ky}`;
    let idx = this.map.get(key);
    if (idx === undefined) {
      idx = this.points.length;
      this.points.push([x, y]);
      this.map.set(key, idx);
    }
    return idx;
  }
}
