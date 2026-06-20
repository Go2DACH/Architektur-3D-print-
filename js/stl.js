// STL parsing (ASCII + binary) and binary export.
// Geometry is represented throughout the app as a flat Float32Array of
// triangle vertices: 9 numbers per triangle (ax,ay,az, bx,by,bz, cx,cy,cz).

export function parseSTL(buffer) {
  const view = new DataView(buffer);
  if (isBinary(buffer)) return parseBinary(view);
  return parseASCII(new TextDecoder().decode(buffer));
}

function isBinary(buffer) {
  const len = buffer.byteLength;
  if (len < 84) return false;
  // Binary STL: 80 byte header + 4 byte count + 50 bytes per triangle.
  const view = new DataView(buffer);
  const nTris = view.getUint32(80, true);
  if (84 + nTris * 50 === len) return true;
  // Fall back to header sniffing: ASCII files start with "solid".
  const header = new TextDecoder().decode(new Uint8Array(buffer, 0, 5)).toLowerCase();
  return header !== 'solid';
}

function parseBinary(view) {
  const nTris = view.getUint32(80, true);
  const out = new Float32Array(nTris * 9);
  let offset = 84;
  let o = 0;
  for (let i = 0; i < nTris; i++) {
    offset += 12; // skip normal
    for (let v = 0; v < 9; v++) {
      out[o++] = view.getFloat32(offset, true);
      offset += 4;
    }
    offset += 2; // attribute byte count
  }
  return out;
}

function parseASCII(text) {
  const verts = [];
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    verts.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
  }
  return new Float32Array(verts);
}

// Build a binary STL Blob from a flat triangle array.
export function exportSTL(tris, name = 'part') {
  const nTris = tris.length / 9;
  const buffer = new ArrayBuffer(84 + nTris * 50);
  const view = new DataView(buffer);

  // 80 byte header.
  const header = `STL ${name}`.slice(0, 79);
  for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i));
  view.setUint32(80, nTris, true);

  let offset = 84;
  for (let i = 0; i < nTris; i++) {
    const p = i * 9;
    const ax = tris[p], ay = tris[p + 1], az = tris[p + 2];
    const bx = tris[p + 3], by = tris[p + 4], bz = tris[p + 5];
    const cx = tris[p + 6], cy = tris[p + 7], cz = tris[p + 8];

    // Face normal.
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    view.setFloat32(offset, nx, true); offset += 4;
    view.setFloat32(offset, ny, true); offset += 4;
    view.setFloat32(offset, nz, true); offset += 4;
    for (const c of [ax, ay, az, bx, by, bz, cx, cy, cz]) {
      view.setFloat32(offset, c, true); offset += 4;
    }
    view.setUint16(offset, 0, true); offset += 2;
  }
  return new Blob([buffer], { type: 'model/stl' });
}

// Axis-aligned bounding box of a flat triangle array.
export function boundingBox(tris) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const c = tris[i + a];
      if (c < min[a]) min[a] = c;
      if (c > max[a]) max[a] = c;
    }
  }
  return { min, max };
}
