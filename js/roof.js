// Roof handling: split the roof region down the ridge into two halves and
// rotate each half flat so the sloped panel lies on the build plate. The two
// printed panels are glued back together at the ridge.

import * as THREE from 'three';
import { clipByPlane } from './slicer.js';
import { boundingBox } from './stl.js';

// Decide which horizontal axis to cut along (the shorter one -> separates the
// two slopes of a gable roof) and where.
export function roofCutPlan(tris, upAxis) {
  const { min, max } = boundingBox(tris);
  const horiz = [0, 1, 2].filter((a) => a !== upAxis);
  const extents = horiz.map((a) => max[a] - min[a]);
  // The slopes are separated across the SHORTER horizontal span.
  const cutAxis = extents[0] <= extents[1] ? horiz[0] : horiz[1];
  const cutValue = (min[cutAxis] + max[cutAxis]) / 2;
  return { cutAxis, cutValue };
}

// Split roof geometry into two capped halves.
export function splitRoof(tris, upAxis, eps) {
  const { cutAxis, cutValue } = roofCutPlan(tris, upAxis);
  const halfA = clipByPlane(tris, cutAxis, cutValue, -1, +1, eps); // mating face caps
  const halfB = clipByPlane(tris, cutAxis, cutValue, +1, -1, eps);
  return [halfA, halfB];
}

// Rotate a roof half so its largest planar face rests flat on the plate.
export function flattenHalf(tris, upAxis) {
  const normal = dominantNormal(tris);
  const from = new THREE.Vector3(normal[0], normal[1], normal[2]).normalize();
  const target = new THREE.Vector3(0, 0, 0);
  target.setComponent(upAxis, -1); // lay the dominant face downward
  const quat = new THREE.Quaternion().setFromUnitVectors(from, target);

  const out = new Float32Array(tris.length);
  const v = new THREE.Vector3();
  for (let i = 0; i < tris.length; i += 3) {
    v.set(tris[i], tris[i + 1], tris[i + 2]).applyQuaternion(quat);
    out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z;
  }
  // Drop the panel onto the plate (min along up-axis -> 0).
  const { min } = boundingBox(out);
  for (let i = 0; i < out.length; i += 3) {
    out[i + upAxis] -= min[upAxis];
  }
  return out;
}

// Area-weighted dominant face normal, found by binning normals by direction.
function dominantNormal(tris) {
  const bins = new Map();
  for (let i = 0; i < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
    const bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5];
    const cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const area = Math.hypot(nx, ny, nz) / 2;
    if (area < 1e-9) continue;
    nx /= area * 2; ny /= area * 2; nz /= area * 2; // unit normal
    const key = `${Math.round(nx * 8)}_${Math.round(ny * 8)}_${Math.round(nz * 8)}`;
    let b = bins.get(key);
    if (!b) { b = { x: 0, y: 0, z: 0, w: 0 }; bins.set(key, b); }
    b.x += nx * area; b.y += ny * area; b.z += nz * area; b.w += area;
  }
  let best = null;
  for (const b of bins.values()) if (!best || b.w > best.w) best = b;
  if (!best) return [0, 0, 1];
  const len = Math.hypot(best.x, best.y, best.z) || 1;
  return [best.x / len, best.y / len, best.z / len];
}
