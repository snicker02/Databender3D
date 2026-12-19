// Meshes from a voxel volume. Pure — no DOM.
// Every builder returns { kind: 'tri'|'points', count, pos: Float32Array(count*3), nrm: Float32Array|null, col: Uint8Array(count*3) }
// in voxel units, centred on the origin (y up). The renderer scales to the view; model exports use voxel units.
// Voxels and surfaces also carry ao: Uint8Array(count) ambient occlusion (255 open … 0 buried), used only for shading.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)

export const MAX_FACES = 3000000;

/** Voxels: one cube face for every face of a matter voxel that touches empty space. */
export function voxelMesh(v, occ) {
  const { X, Y, Z } = v, R = v.rgb, cx = (X - 1) / 2, cy = (Y - 1) / 2, cz = (Z - 1) / 2;
  const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z) ? 0 : occ[(z * Y + y) * X + x];
  let faces = 0;
  for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++) {
    if (!occ[q]) continue;
    faces += (!at(x - 1, y, z)) + (!at(x + 1, y, z)) + (!at(x, y - 1, z)) + (!at(x, y + 1, z)) + (!at(x, y, z - 1)) + (!at(x, y, z + 1));
  }
  const capped = faces > MAX_FACES; if (capped) faces = MAX_FACES;
  const n = faces * 6, pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Uint8Array(n * 3), ao = new Uint8Array(n);
  const AOV = [255, 170, 100, 45];   // corner occlusion: 0..3 neighbours in the layer outside the face
  // corners of each face as offsets from the voxel centre, wound counter-clockwise seen from outside
  const F = [
    [[-1, 0, 0], [[-.5, -.5, -.5], [-.5, -.5, .5], [-.5, .5, .5], [-.5, .5, -.5]]],
    [[1, 0, 0], [[.5, -.5, .5], [.5, -.5, -.5], [.5, .5, -.5], [.5, .5, .5]]],
    [[0, -1, 0], [[-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5], [-.5, -.5, .5]]],
    [[0, 1, 0], [[-.5, .5, .5], [.5, .5, .5], [.5, .5, -.5], [-.5, .5, -.5]]],
    [[0, 0, -1], [[.5, -.5, -.5], [-.5, -.5, -.5], [-.5, .5, -.5], [.5, .5, -.5]]],
    [[0, 0, 1], [[-.5, -.5, .5], [.5, -.5, .5], [.5, .5, .5], [-.5, .5, .5]]],
  ];
  const TRI = [0, 1, 2, 0, 2, 3];
  let w = 0;
  outer:
  for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++) {
    if (!occ[q]) continue;
    const r = R[q * 3], g = R[q * 3 + 1], b = R[q * 3 + 2];
    for (let f = 0; f < 6; f++) {
      const nn = F[f][0];
      if (at(x + nn[0], y + nn[1], z + nn[2])) continue;
      if (w >= n) break outer;
      const C = F[f][1];
      // classic voxel corner AO: the two side voxels and the corner voxel in the layer the face looks into
      const ax = nn[0] ? 0 : nn[1] ? 1 : 2, t1 = ax === 0 ? 1 : 0, t2 = ax === 2 ? 1 : 2;
      const cao = C.map(c => {
        const b = [x + nn[0], y + nn[1], z + nn[2]], s1 = b.slice(), s2 = b.slice(), cc = b.slice();
        const d1 = c[t1] > 0 ? 1 : -1, d2 = c[t2] > 0 ? 1 : -1;
        s1[t1] += d1; s2[t2] += d2; cc[t1] += d1; cc[t2] += d2;
        const a = at(s1[0], s1[1], s1[2]), bq = at(s2[0], s2[1], s2[2]);
        return AOV[a && bq ? 3 : a + bq + at(cc[0], cc[1], cc[2])];
      });
      for (let t = 0; t < 6; t++) {
        const c = C[TRI[t]], o = w * 3;
        pos[o] = x - cx + c[0]; pos[o + 1] = y - cy + c[1]; pos[o + 2] = z - cz + c[2];
        nrm[o] = nn[0]; nrm[o + 1] = nn[1]; nrm[o + 2] = nn[2];
        col[o] = r; col[o + 1] = g; col[o + 2] = b; ao[w] = cao[TRI[t]]; w++;
      }
    }
  }
  return { kind: 'tri', count: w, pos, nrm, col, ao, capped };
}

/** Points: the centre of every matter voxel on the surface (it has an empty 6-neighbour). */
export function pointCloud(v, occ, all = false) {
  const { X, Y, Z } = v, R = v.rgb, cx = (X - 1) / 2, cy = (Y - 1) / 2, cz = (Z - 1) / 2;
  const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z) ? 0 : occ[(z * Y + y) * X + x];
  const keep = (x, y, z) => all || !(at(x - 1, y, z) && at(x + 1, y, z) && at(x, y - 1, z) && at(x, y + 1, z) && at(x, y, z - 1) && at(x, y, z + 1));
  let n = 0;
  for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++) if (occ[q] && keep(x, y, z)) n++;
  const pos = new Float32Array(n * 3), col = new Uint8Array(n * 3);
  let w = 0;
  for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++) {
    if (!occ[q] || !keep(x, y, z)) continue;
    const o = w * 3; pos[o] = x - cx; pos[o + 1] = y - cy; pos[o + 2] = z - cz;
    col[o] = R[q * 3]; col[o + 1] = R[q * 3 + 1]; col[o + 2] = R[q * 3 + 2]; w++;
  }
  return { kind: 'points', count: w, pos, nrm: null, col };
}

/**
 * Solid surface: naive surface nets on the matter field (optionally box-smoothed), smooth normals,
 * vertex colours from the matter voxels around each vertex. Closed: the field is padded with empty space.
 */
export function surfaceNets(v, occ, o = {}) {
  const { X, Y, Z } = v, R = v.rgb, sm = Math.max(0, Math.min(3, o.smooth | 0)), P = sm + 1;
  const PX = X + 2 * P, PY = Y + 2 * P, PZ = Z + 2 * P, PXY = PX * PY;
  let D = new Float32Array(PX * PY * PZ);
  for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++) if (occ[q]) D[(z + P) * PXY + (y + P) * PX + x + P] = 1;
  // separable 3-tap box blur, `sm` times; the outer layer stays empty so the surface closes
  for (let it = 0; it < sm; it++) {
    for (let ax = 0; ax < 3; ax++) {
      const T = new Float32Array(D.length), st = ax === 0 ? 1 : ax === 1 ? PX : PXY;
      for (let z = 1; z < PZ - 1; z++) for (let y = 1; y < PY - 1; y++) for (let x = 1; x < PX - 1; x++) {
        const i = z * PXY + y * PX + x; T[i] = (D[i - st] + D[i] + D[i + st]) / 3;
      }
      D = T;
    }
  }
  const iso = 0.5;
  const cxv = (X - 1) / 2 + P, cyv = (Y - 1) / 2 + P, czv = (Z - 1) / 2 + P;
  // cells: corner (x, y, z) .. (x+1, y+1, z+1) for x < PX-1 …
  const CX = PX - 1, CY = PY - 1, CZ = PZ - 1, cellV = new Int32Array(CX * CY * CZ).fill(-1);
  const vp = [], vc = [], va = [];
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const cd = new Float32Array(8);
  for (let z = 0; z < CZ; z++) for (let y = 0; y < CY; y++) for (let x = 0; x < CX; x++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
      const d = D[(z + dz) * PXY + (y + dy) * PX + x + dx]; cd[c] = d; if (d > iso) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, ne = 0;
    for (const [a, b] of EDGES) {
      if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
      const t = (iso - cd[a]) / (cd[b] - cd[a]);
      const ax = a & 1, ay = (a >> 1) & 1, az = (a >> 2) & 1, bx = b & 1, by = (b >> 1) & 1, bz = (b >> 2) & 1;
      sx += ax + (bx - ax) * t; sy += ay + (by - ay) * t; sz += az + (bz - az) * t; ne++;
    }
    // colour: the matter voxels among the cell's corners
    let r = 0, g = 0, b = 0, nc = 0;
    for (let c = 0; c < 8; c++) {
      const vx = x + (c & 1) - P, vy = y + ((c >> 1) & 1) - P, vz = z + ((c >> 2) & 1) - P;
      if (vx < 0 || vy < 0 || vz < 0 || vx >= X || vy >= Y || vz >= Z) continue;
      const q = (vz * Y + vy) * X + vx; if (!occ[q]) continue;
      r += R[q * 3]; g += R[q * 3 + 1]; b += R[q * 3 + 2]; nc++;
    }
    // smoothing can push the surface past the matter it came from: take the colour of the nearest matter voxels
    for (let rad = 1; !nc && rad <= sm + 2; rad++) {
      const bx = x - P, by = y - P, bz = z - P;
      for (let dz = -rad; dz <= rad + 1; dz++) for (let dy = -rad; dy <= rad + 1; dy++) for (let dx = -rad; dx <= rad + 1; dx++) {
        const vx = bx + dx, vy = by + dy, vz = bz + dz;
        if (vx < 0 || vy < 0 || vz < 0 || vx >= X || vy >= Y || vz >= Z) continue;
        const q = (vz * Y + vy) * X + vx; if (!occ[q]) continue;
        r += R[q * 3]; g += R[q * 3 + 1]; b += R[q * 3 + 2]; nc++;
      }
    }
    if (!nc) { r = g = b = 128; nc = 1; }      // unreachable: the field is only above the iso level within sm voxels of matter
    // AO: how much of the 4×4×4 block of voxels around the vertex is matter (half = flat, more = a crease)
    let fill = 0, tot = 0;
    for (let dz = -1; dz <= 2; dz++) for (let dy = -1; dy <= 2; dy++) for (let dx = -1; dx <= 2; dx++) {
      const vx = x - P + dx, vy = y - P + dy, vz = z - P + dz; tot++;
      if (vx < 0 || vy < 0 || vz < 0 || vx >= X || vy >= Y || vz >= Z) continue;
      fill += occ[(vz * Y + vy) * X + vx];
    }
    va.push(Math.round(255 * Math.max(0.12, Math.min(1, 1 - Math.max(0, fill / tot - 0.5) * 2.4))));
    cellV[(z * CY + y) * CX + x] = vp.length / 3;
    vp.push(x + sx / ne - cxv, y + sy / ne - cyv, z + sz / ne - czv);
    vc.push(r / nc, g / nc, b / nc);
  }
  // one quad per grid edge with a sign change, joining the four cells around that edge
  const tris = [];
  const cell = (x, y, z) => cellV[(z * CY + y) * CX + x];
  for (let z = 1; z < PZ - 1; z++) for (let y = 1; y < PY - 1; y++) for (let x = 1; x < PX - 1; x++) {
    const i0 = z * PXY + y * PX + x, inside = D[i0] > iso;
    for (let ax = 0; ax < 3; ax++) {
      const i1 = i0 + (ax === 0 ? 1 : ax === 1 ? PX : PXY);
      if ((x === PX - 1 && ax === 0) || (y === PY - 1 && ax === 1) || (z === PZ - 1 && ax === 2)) continue;
      if ((D[i1] > iso) === inside) continue;
      let a, b, c, d;   // the four cells around the edge, in order around it
      if (ax === 0) { a = cell(x, y - 1, z - 1); b = cell(x, y, z - 1); c = cell(x, y, z); d = cell(x, y - 1, z); }
      else if (ax === 1) { a = cell(x - 1, y, z - 1); b = cell(x - 1, y, z); c = cell(x, y, z); d = cell(x, y, z - 1); }
      else { a = cell(x - 1, y - 1, z); b = cell(x, y - 1, z); c = cell(x, y, z); d = cell(x - 1, y, z); }
      if (a < 0 || b < 0 || c < 0 || d < 0) continue;
      if (inside) tris.push(a, b, c, a, c, d); else tris.push(a, c, b, a, d, c);
    }
  }
  // smooth normals: area-weighted face normals summed per vertex
  const nv = vp.length / 3, N = new Float32Array(nv * 3);
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ux = vp[b] - vp[a], uy = vp[b + 1] - vp[a + 1], uz = vp[b + 2] - vp[a + 2], wx = vp[c] - vp[a], wy = vp[c + 1] - vp[a + 1], wz = vp[c + 2] - vp[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    for (const k of [a, b, c]) { N[k] += nx; N[k + 1] += ny; N[k + 2] += nz; }
  }
  for (let i = 0; i < nv; i++) { const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1; N[i * 3] /= l; N[i * 3 + 1] /= l; N[i * 3 + 2] /= l; }
  const count = Math.min(tris.length, MAX_FACES * 3), pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), col = new Uint8Array(count * 3), ao = new Uint8Array(count);
  for (let t = 0; t < count; t++) {
    const s = tris[t] * 3, o = t * 3;
    pos[o] = vp[s]; pos[o + 1] = vp[s + 1]; pos[o + 2] = vp[s + 2];
    nrm[o] = N[s]; nrm[o + 1] = N[s + 1]; nrm[o + 2] = N[s + 2];
    col[o] = vc[s]; col[o + 1] = vc[s + 1]; col[o + 2] = vc[s + 2]; ao[t] = va[tris[t]];
  }
  return { kind: 'tri', count, pos, nrm, col, ao, capped: tris.length > count };
}

const CUBE_FACES = [
  [[-1, 0, 0], [[-.5, -.5, -.5], [-.5, -.5, .5], [-.5, .5, .5], [-.5, .5, -.5]]],
  [[1, 0, 0], [[.5, -.5, .5], [.5, -.5, -.5], [.5, .5, -.5], [.5, .5, .5]]],
  [[0, -1, 0], [[-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5], [-.5, -.5, .5]]],
  [[0, 1, 0], [[-.5, .5, .5], [.5, .5, .5], [.5, .5, -.5], [-.5, .5, -.5]]],
  [[0, 0, -1], [[.5, -.5, -.5], [-.5, -.5, -.5], [-.5, .5, -.5], [.5, .5, -.5]]],
  [[0, 0, 1], [[-.5, -.5, .5], [.5, -.5, .5], [.5, .5, .5], [-.5, .5, .5]]],
];
export const MAX_CUBES = 140000;
const hash3 = (x, y, z, s) => { let h = (x * 374761393 + y * 668265263 + z * 2147483647 + s * 1274126177) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/**
 * Sized cubes: one free-standing cube per matter voxel near the surface (two voxels deep, so shrunken cubes
 * reveal the layer beneath). o = { size: 0.1..1, bright: 0..1 (how much brightness sets the size), jitter: 0..0.5 }
 */
export function cubeMesh(v, occ, o = {}) {
  const { X, Y, Z } = v, R = v.rgb, cx = (X - 1) / 2, cy = (Y - 1) / 2, cz = (Z - 1) / 2;
  const base = o.size == null ? 0.8 : o.size, kb = o.bright == null ? 0.6 : o.bright, jit = o.jitter || 0;
  const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z) ? 0 : occ[(z * Y + y) * X + x];
  const n = X * Y * Z, band = new Uint8Array(n);
  for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++)
    if (occ[q] && !(at(x - 1, y, z) && at(x + 1, y, z) && at(x, y - 1, z) && at(x, y + 1, z) && at(x, y, z - 1) && at(x, y, z + 1))) band[q] = 1;
  const b1 = band.slice(), B = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z) ? 0 : b1[(z * Y + y) * X + x];
  for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++)
    if (occ[q] && !band[q] && (B(x - 1, y, z) || B(x + 1, y, z) || B(x, y - 1, z) || B(x, y + 1, z) || B(x, y, z - 1) || B(x, y, z + 1))) band[q] = 2;
  let cubes = 0; for (let q = 0; q < n; q++) if (band[q]) cubes++;
  const stride = cubes > MAX_CUBES ? Math.ceil(cubes / MAX_CUBES) : 1, keep = Math.ceil(cubes / stride);
  const nv = keep * 36, pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = new Uint8Array(nv * 3);
  const TRI = [0, 1, 2, 0, 2, 3];
  let w = 0, seen = 0;
  for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++) {
    if (!band[q]) continue;
    if ((seen++ % stride) !== 0 || w >= nv) continue;
    const r = R[q * 3], g = R[q * 3 + 1], b = R[q * 3 + 2], l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const s = Math.max(0.04, base * (1 - kb + kb * l));
    const jx = jit ? (hash3(x, y, z, 1) - 0.5) * 2 * jit : 0, jy = jit ? (hash3(x, y, z, 2) - 0.5) * 2 * jit : 0, jz = jit ? (hash3(x, y, z, 3) - 0.5) * 2 * jit : 0;
    const px = x - cx + jx, py = y - cy + jy, pz = z - cz + jz;
    for (let f = 0; f < 6; f++) {
      const nn = CUBE_FACES[f][0], C = CUBE_FACES[f][1];
      for (let t = 0; t < 6; t++) {
        const c = C[TRI[t]], o3 = w * 3;
        pos[o3] = px + c[0] * s; pos[o3 + 1] = py + c[1] * s; pos[o3 + 2] = pz + c[2] * s;
        nrm[o3] = nn[0]; nrm[o3 + 1] = nn[1]; nrm[o3 + 2] = nn[2];
        col[o3] = r; col[o3 + 1] = g; col[o3 + 2] = b; w++;
      }
    }
  }
  return { kind: 'tri', count: w, pos, nrm, col, capped: stride > 1 };
}

/** Wireframe: every edge of the exposed voxel faces, once, coloured by the voxel it belongs to. */
export function wireMesh(v, occ) {
  const { X, Y, Z } = v, R = v.rgb, cx = (X - 1) / 2, cy = (Y - 1) / 2, cz = (Z - 1) / 2, X1 = X + 1, Y1 = Y + 1;
  const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z) ? 0 : occ[(z * Y + y) * X + x];
  const seen = new Set(), P = [], C = [];
  // the 4 edges of each face, as (corner offset, axis)
  const FE = [
    [[0, 0, 0, 1], [0, 0, 0, 2], [0, 1, 0, 2], [0, 0, 1, 1]],          // -x: in the x = 0 plane
    [[1, 0, 0, 1], [1, 0, 0, 2], [1, 1, 0, 2], [1, 0, 1, 1]],          // +x
    [[0, 0, 0, 0], [0, 0, 0, 2], [1, 0, 0, 2], [0, 0, 1, 0]],          // -y
    [[0, 1, 0, 0], [0, 1, 0, 2], [1, 1, 0, 2], [0, 1, 1, 0]],          // +y
    [[0, 0, 0, 0], [0, 0, 0, 1], [1, 0, 0, 1], [0, 1, 0, 0]],          // -z
    [[0, 0, 1, 0], [0, 0, 1, 1], [1, 0, 1, 1], [0, 1, 1, 0]],          // +z
  ];
  const N6 = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];
  let capped = false;
  for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++) {
    if (!occ[q]) continue;
    for (let f = 0; f < 6; f++) {
      const d = N6[f]; if (at(x + d[0], y + d[1], z + d[2])) continue;
      for (const [ox, oy, oz, ax] of FE[f]) {
        const X0 = x + ox, Y0 = y + oy, Z0 = z + oz, key = ((Z0 * Y1 + Y0) * X1 + X0) * 3 + ax;
        if (seen.has(key)) continue; seen.add(key);
        if (P.length >= MAX_FACES * 6) { capped = true; continue; }
        const ex = ax === 0 ? 1 : 0, ey = ax === 1 ? 1 : 0, ez = ax === 2 ? 1 : 0;
        P.push(X0 - 0.5 - cx, Y0 - 0.5 - cy, Z0 - 0.5 - cz, X0 + ex - 0.5 - cx, Y0 + ey - 0.5 - cy, Z0 + ez - 0.5 - cz);
        const r = R[q * 3], g = R[q * 3 + 1], b = R[q * 3 + 2]; C.push(r, g, b, r, g, b);
      }
    }
  }
  return { kind: 'lines', count: P.length / 3, pos: Float32Array.from(P), nrm: null, col: Uint8Array.from(C), capped };
}

/** Several meshes of one kind as one (for model export of Shells). */
export function mergeMeshes(list) {
  const ms = list.filter(m => m && m.count);
  if (!ms.length) return null;
  const n = ms.reduce((a, m) => a + m.count, 0), pos = new Float32Array(n * 3), col = new Uint8Array(n * 3);
  const nrm = ms.every(m => m.nrm) ? new Float32Array(n * 3) : null, ao = ms.some(m => m.ao) ? new Uint8Array(n).fill(255) : null;
  let o = 0;
  for (const m of ms) {
    pos.set(m.pos.subarray(0, m.count * 3), o * 3); col.set(m.col.subarray(0, m.count * 3), o * 3);
    if (nrm) nrm.set(m.nrm.subarray(0, m.count * 3), o * 3);
    if (ao && m.ao) ao.set(m.ao.subarray(0, m.count), o);
    o += m.count;
  }
  return { kind: ms[0].kind, count: n, pos, nrm, col, ao, capped: ms.some(m => m.capped) };
}
