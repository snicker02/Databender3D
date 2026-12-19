// 3D model files from a mesh (render/mesh.js). Units: 1 voxel = 1 unit (= 1 mm in STL slicers).
//   PLY: binary, vertex colours — triangles, or a point cloud for Points mode (Blender, MeshLab, CloudCompare)
//   OBJ: text, vertex colours as "v x y z r g b" (Blender, MeshLab)
//   STL: binary, geometry only (3D printing)
//   Wireframe meshes (kind 'lines') write PLY edges and OBJ "l" lines; STL has no lines.
// The model is written y-up as it appears in the view; STL is turned z-up for slicers.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)

const TE = new TextEncoder();

/** Merge identical vertices (same position and colour) so files stay small and faces share corners. */
function weld(m) {
  const map = new Map(), idx = new Uint32Array(m.count), vp = [], vc = [];
  for (let i = 0; i < m.count; i++) {
    const o = i * 3, k = m.pos[o] + ',' + m.pos[o + 1] + ',' + m.pos[o + 2] + ',' + m.col[o] + ',' + m.col[o + 1] + ',' + m.col[o + 2];
    let j = map.get(k);
    if (j === undefined) { j = vp.length / 3; map.set(k, j); vp.push(m.pos[o], m.pos[o + 1], m.pos[o + 2]); vc.push(m.col[o], m.col[o + 1], m.col[o + 2]); }
    idx[i] = j;
  }
  return { vp, vc, idx, nv: vp.length / 3 };
}

export function toPLY(m) {
  const pts = m.kind === 'points', lines = m.kind === 'lines', W = pts ? { vp: m.pos, vc: m.col, nv: m.count, idx: null } : weld(m);
  const nf = pts || lines ? 0 : m.count / 3, ne = lines ? m.count / 2 : 0;
  const head = TE.encode('ply\nformat binary_little_endian 1.0\ncomment Databender3D\n' +
    `element vertex ${W.nv}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\n` +
    `element face ${nf}\nproperty list uchar int vertex_indices\n` + (lines ? `element edge ${ne}\nproperty int vertex1\nproperty int vertex2\n` : '') + 'end_header\n');
  const out = new Uint8Array(head.length + W.nv * 15 + nf * 13 + ne * 8), dv = new DataView(out.buffer);
  out.set(head); let p = head.length;
  for (let i = 0; i < W.nv; i++) {
    dv.setFloat32(p, W.vp[i * 3], true); dv.setFloat32(p + 4, W.vp[i * 3 + 1], true); dv.setFloat32(p + 8, W.vp[i * 3 + 2], true);
    out[p + 12] = W.vc[i * 3]; out[p + 13] = W.vc[i * 3 + 1]; out[p + 14] = W.vc[i * 3 + 2]; p += 15;
  }
  for (let f = 0; f < nf; f++) {
    out[p] = 3; dv.setInt32(p + 1, W.idx[f * 3], true); dv.setInt32(p + 5, W.idx[f * 3 + 1], true); dv.setInt32(p + 9, W.idx[f * 3 + 2], true); p += 13;
  }
  for (let e = 0; e < ne; e++) { dv.setInt32(p, W.idx[e * 2], true); dv.setInt32(p + 4, W.idx[e * 2 + 1], true); p += 8; }
  return out;
}

export function toOBJ(m) {
  const W = m.kind === 'points' ? { vp: m.pos, vc: m.col, nv: m.count, idx: null } : weld(m);
  const parts = ['# Databender3D — vertex colours as v x y z r g b\n'];
  let s = '';
  for (let i = 0; i < W.nv; i++) {
    s += 'v ' + +W.vp[i * 3].toFixed(4) + ' ' + +W.vp[i * 3 + 1].toFixed(4) + ' ' + +W.vp[i * 3 + 2].toFixed(4) + ' ' +
      (W.vc[i * 3] / 255).toFixed(3) + ' ' + (W.vc[i * 3 + 1] / 255).toFixed(3) + ' ' + (W.vc[i * 3 + 2] / 255).toFixed(3) + '\n';
    if (s.length > 1 << 20) { parts.push(s); s = ''; }
  }
  if (W.idx && m.kind === 'lines') for (let e = 0; e < m.count / 2; e++) {
    s += 'l ' + (W.idx[e * 2] + 1) + ' ' + (W.idx[e * 2 + 1] + 1) + '\n';
    if (s.length > 1 << 20) { parts.push(s); s = ''; }
  }
  else if (W.idx) for (let f = 0; f < m.count / 3; f++) {
    s += 'f ' + (W.idx[f * 3] + 1) + ' ' + (W.idx[f * 3 + 1] + 1) + ' ' + (W.idx[f * 3 + 2] + 1) + '\n';
    if (s.length > 1 << 20) { parts.push(s); s = ''; }
  }
  else { s += 'p'; for (let i = 1; i <= W.nv; i++) s += ' ' + i; s += '\n'; }
  parts.push(s);
  return parts.join('');
}

export function toSTL(m) {
  const nf = m.kind === 'tri' ? m.count / 3 : 0, out = new Uint8Array(84 + nf * 50), dv = new DataView(out.buffer), P = m.pos;
  out.set(TE.encode('Databender3D binary STL, 1 unit = 1 voxel'));
  dv.setUint32(80, nf, true);
  // y-up → z-up: (x, y, z) → (x, -z, y) keeps the winding
  const X = i => P[i * 3], Y = i => -P[i * 3 + 2], Z = i => P[i * 3 + 1];
  let p = 84;
  for (let f = 0; f < nf; f++) {
    const a = f * 3, b = a + 1, c = a + 2;
    const ux = X(b) - X(a), uy = Y(b) - Y(a), uz = Z(b) - Z(a), wx = X(c) - X(a), wy = Y(c) - Y(a), wz = Z(c) - Z(a);
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(p, nx / l, true); dv.setFloat32(p + 4, ny / l, true); dv.setFloat32(p + 8, nz / l, true); p += 12;
    for (const i of [a, b, c]) { dv.setFloat32(p, X(i), true); dv.setFloat32(p + 4, Y(i), true); dv.setFloat32(p + 8, Z(i), true); p += 12; }
    p += 2;
  }
  return out;
}
