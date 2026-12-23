// WebGL1 viewer: orbit camera, lit meshes / points / lines with ambient occlusion, a raymarched volume (Glow, X-ray,
// Smoke) sampled from a 2D slice atlas, exploded slice planes, fog, depth of field, and offscreen renders for export.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)

// Shared by every fragment shader: highp where the GPU has it (depth is packed into 8-bit channels for depth of field),
// fog toward a colour by planar eye depth, and the depth packing.
const FHEAD = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform float u_depthOut; uniform float u_far; uniform float u_fogDen; uniform float u_fogNear; uniform vec3 u_fogCol;
vec4 packDepth(float v){ vec4 e = fract(clamp(v, 0.0, 0.99999) * vec4(1.0, 255.0, 65025.0, 16581375.0)); return e - e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0); }
vec3 fog(vec3 c, float d){ return u_fogDen > 0.0 ? mix(c, u_fogCol, 1.0 - exp(-u_fogDen * max(d - u_fogNear, 0.0))) : c; }
`;

const VS = `
attribute vec3 a_pos; attribute vec3 a_nrm; attribute vec3 a_col; attribute float a_ao;
uniform mat4 u_mvp; uniform float u_scale; uniform float u_pt; uniform float u_proj; uniform float u_vh;
varying vec3 v_col; varying vec3 v_nrm; varying float v_ao; varying float v_d;
void main(){
  v_col = a_col; v_nrm = a_nrm; v_ao = a_ao;
  gl_Position = u_mvp * vec4(a_pos * u_scale, 1.0);
  v_d = gl_Position.w;
  gl_PointSize = clamp(u_pt * u_scale * u_proj * u_vh / (2.0 * max(gl_Position.w, 0.001)), 1.0, 64.0);
}`;
const FS = FHEAD + `
varying vec3 v_col; varying vec3 v_nrm; varying float v_ao; varying float v_d;
uniform vec3 u_l1; uniform vec3 u_l2; uniform vec3 u_eye; uniform float u_shade; uniform float u_lit; uniform float u_round; uniform float u_alpha; uniform float u_ao;
void main(){
  if (u_round > 0.5) { vec2 d = gl_PointCoord - 0.5; if (dot(d, d) > 0.25) discard; }
  if (u_depthOut > 0.5) { gl_FragColor = packDepth(v_d / u_far); return; }
  float s = 1.0;
  if (u_lit > 0.5) {
    vec3 n = normalize(v_nrm);
    if (dot(n, u_eye) < 0.0) n = -n;
    float d = max(dot(n, u_l1), 0.0) * 0.8 + max(dot(n, u_l2), 0.0) * 0.25;
    float rim = pow(1.0 - max(dot(n, u_eye), 0.0), 3.0) * 0.18;
    s = mix(1.0, 0.32 + d + rim, u_shade);
  }
  s *= mix(1.0, 0.18 + 0.82 * v_ao, u_ao);
  gl_FragColor = vec4(fog(v_col * s, v_d), u_alpha);
}`;
const LVS = `attribute vec3 a_pos; uniform mat4 u_mvp; uniform float u_scale; void main(){ gl_Position = u_mvp * vec4(a_pos * u_scale, 1.0); }`;
const LFS = `precision mediump float; uniform vec4 u_c; void main(){ gl_FragColor = u_c; }`;

// volume: the box's back faces start a ray from the eye (both in voxel units, centred); the slice atlas is a 3D texture
const BVS = `
attribute vec3 a_pos; uniform mat4 u_mvp; uniform float u_scale; varying vec3 v_p;
void main(){ v_p = a_pos; gl_Position = u_mvp * vec4(a_pos * u_scale, 1.0); }`;
const BFS = FHEAD + `
uniform sampler2D u_tex; uniform vec3 u_dims; uniform vec2 u_atlas; uniform float u_cols;
uniform vec3 u_eyeM; uniform vec3 u_camF; uniform float u_scale; uniform float u_steps; uniform float u_gain; uniform float u_look; uniform vec3 u_bg;
varying vec3 v_p;
vec4 tile(float z, vec2 xy){
  float r = floor(z / u_cols), c = z - r * u_cols;
  return texture2D(u_tex, (vec2(c, r) * u_dims.xy + xy) / u_atlas);
}
vec4 sampleV(vec3 p){
  vec3 q = p - 0.5;
  vec2 xy = clamp(q.xy, vec2(0.0), u_dims.xy - 1.0) + 0.5;
  float z = clamp(q.z, 0.0, u_dims.z - 1.0), z0 = floor(z), z1 = min(z0 + 1.0, u_dims.z - 1.0);
  return mix(tile(z0, xy), tile(z1, xy), z - z0);
}
float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
void main(){
  vec3 h = u_dims * 0.5, ro = u_eyeM, rd = normalize(v_p - u_eyeM);
  rd += vec3(equal(rd, vec3(0.0))) * 1e-5;
  vec3 inv = 1.0 / rd, ta = (-h - ro) * inv, tb = (h - ro) * inv, tmn = min(ta, tb), tmx = max(ta, tb);
  float tn = max(max(max(tmn.x, tmn.y), tmn.z), 0.0), tf = min(min(tmx.x, tmx.y), tmx.z);
  float dt = length(u_dims) / u_steps, toD = u_scale * dot(rd, u_camF);    // ray length → planar eye depth
  float jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  vec3 acc = vec3(0.0), mx = vec3(0.0); float A = 0.0, tw = 0.0, td = 0.0;
  for (int i = 0; i < 768; i++) {
    float t = tn + (float(i) + jit) * dt;
    if (t > tf) break;
    vec4 s = sampleV(ro + rd * t + h);
    if (s.a <= 0.0) continue;
    if (u_look < 0.5) { float w = s.a * dt; acc += s.rgb * w * u_gain * 0.07; tw += w * lum(s.rgb); td += w * lum(s.rgb) * t; }
    else if (u_look < 1.5) { vec3 c = s.rgb * s.a; if (lum(c) > lum(mx)) { mx = c; td = t; tw = 1.0; } }
    else {
      float a = 1.0 - exp(-s.a * dt * u_gain * 0.3), w = (1.0 - A) * a;
      acc += w * s.rgb; A += w; tw += w; td += w * t;
      if (A > 0.985) break;
    }
  }
  float d = tw > 0.0 ? td / tw * toD : 0.0;
  if (u_depthOut > 0.5) { gl_FragColor = packDepth(tw > 0.0 ? d / u_far : 1.0); return; }
  vec3 col;
  if (u_look < 0.5) col = u_bg + acc;
  else if (u_look < 1.5) col = max(u_bg, mx * u_gain);
  else col = acc + (1.0 - A) * u_bg;
  if (tw > 0.0) col = mix(col, fog(col, d), u_look > 1.5 ? A : 1.0);
  gl_FragColor = vec4(col, 1.0);
}`;

// exploded slices: textured planes, empty pixels cut out
const SVS = `
attribute vec3 a_pos; attribute vec2 a_uv; uniform mat4 u_mvp; uniform float u_scale; varying vec2 v_uv; varying float v_d;
void main(){ v_uv = a_uv; gl_Position = u_mvp * vec4(a_pos * u_scale, 1.0); v_d = gl_Position.w; }`;
const SFS = FHEAD + `
uniform sampler2D u_tex; uniform vec3 u_bg; varying vec2 v_uv; varying float v_d;
void main(){
  vec4 t = texture2D(u_tex, v_uv);
  if (t.a < 0.25) discard;
  if (u_depthOut > 0.5) { gl_FragColor = packDepth(v_d / u_far); return; }
  gl_FragColor = vec4(fog(t.a > 0.75 ? t.rgb : mix(u_bg, t.rgb, 0.3), v_d), 1.0);
}`;

// depth of field: gather blur over a golden-angle disc; each sample's own circle of confusion decides whether it
// reaches this pixel, and a farther sample can't spread over a nearer, sharper one
const CVS = `attribute vec2 a_pos; varying vec2 v_uv; void main(){ v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }`;
const CFS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_col; uniform sampler2D u_dep; uniform vec2 u_px; uniform float u_far; uniform float u_focus; uniform float u_str; uniform float u_maxR;
varying vec2 v_uv;
float depthAt(vec2 uv){ return dot(texture2D(u_dep, uv), vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)) * u_far; }
float coc(float d){ return clamp(abs(d - u_focus) / max(u_focus, 0.001) * u_str, 0.0, 1.0) * u_maxR; }
void main(){
  float dc = depthAt(v_uv), cc = coc(dc);
  vec3 sum = texture2D(u_col, v_uv).rgb; float ws = 1.0;
  for (int i = 0; i < 56; i++) {
    float fi = float(i) + 0.5, r = sqrt(fi / 56.0) * u_maxR, a = fi * 2.39996323;
    vec2 uv = v_uv + vec2(cos(a), sin(a)) * r * u_px;
    float ds = depthAt(uv), cs = coc(ds);
    float w = smoothstep(r - 1.0, r + 0.5, cs);
    if (ds > dc) w *= smoothstep(r - 1.0, r + 0.5, cc);
    sum += texture2D(u_col, uv).rgb * w; ws += w;
  }
  gl_FragColor = vec4(sum / ws, 1.0);
}`;

export const SHADERS = { VS, FS, LVS, LFS, BVS, BFS, SVS, SFS, CVS, CFS };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const nrm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const hexRGB = h => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const LOOKS = { glow: 0, xray: 1, smoke: 2 };

function persp(fovy, asp, n, f) { const t = 1 / Math.tan(fovy / 2), nf = 1 / (n - f); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) * nf, -1, 0, 0, 2 * f * n * nf, 0]; }
function lookAt(e, c, u) {
  const z = nrm(sub(e, c)), x = nrm(cross(u, z)), y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
}
function mul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }

/** 36 vertices of a box with half extents h, wound counter-clockwise seen from outside. */
function boxTris(h) {
  const [X, Y, Z] = h, c = [[-X, -Y, -Z], [X, -Y, -Z], [X, Y, -Z], [-X, Y, -Z], [-X, -Y, Z], [X, -Y, Z], [X, Y, Z], [-X, Y, Z]];
  const F = [[0, 4, 7, 3], [5, 1, 2, 6], [0, 1, 5, 4], [7, 6, 2, 3], [1, 0, 3, 2], [4, 5, 6, 7]], out = [];
  for (const f of F) for (const i of [0, 1, 2, 0, 2, 3]) out.push(...c[f[i]]);
  return new Float32Array(out);
}

export function createView(canvas, hooks = {}) {
  const V = {
    az: 0.55, el: 0.38, dist: 3.1, target: [0, 0, 0], fov: 0.68,
    bg: '#0b0d11', shade: 0.85, pt: 1.15, round: true, box: true, auto: false, spin: 0.25,
    ao: 0.6, fog: 0, fogStart: 0.3, fogBg: true, fogColor: '#0b0d11', dof: 0, focus: 0,
    scene: null, dims: [1, 1, 1], gl: null, raf: 0, dirty: true, lost: false, maxTex: 4096,
  };
  const DEF = { az: V.az, el: V.el, dist: V.dist };
  let P = null, L = null, B = null, SP = null, C = null, boxBuf = null, quadBuf = null, boxN = 0, G = null, T = null;   // G: GPU scene, T: DOF targets

  function compile() {
    const gl = V.gl;
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const prog = (vs, fs) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
    const loc = (p, names) => Object.fromEntries(names.map(n => [n, n.startsWith('a_') ? gl.getAttribLocation(p, n) : gl.getUniformLocation(p, n)]));
    const COMMON = ['u_depthOut', 'u_far', 'u_fogDen', 'u_fogNear', 'u_fogCol'];
    P = prog(VS, FS); P.loc = loc(P, ['a_pos', 'a_nrm', 'a_col', 'a_ao', 'u_mvp', 'u_scale', 'u_pt', 'u_proj', 'u_vh', 'u_l1', 'u_l2', 'u_eye', 'u_shade', 'u_lit', 'u_round', 'u_alpha', 'u_ao', ...COMMON]);
    L = prog(LVS, LFS); L.loc = loc(L, ['a_pos', 'u_mvp', 'u_scale', 'u_c']);
    B = prog(BVS, BFS); B.loc = loc(B, ['a_pos', 'u_mvp', 'u_scale', 'u_tex', 'u_dims', 'u_atlas', 'u_cols', 'u_eyeM', 'u_camF', 'u_steps', 'u_gain', 'u_look', 'u_bg', ...COMMON]);
    SP = prog(SVS, SFS); SP.loc = loc(SP, ['a_pos', 'a_uv', 'u_mvp', 'u_scale', 'u_tex', 'u_bg', ...COMMON]);
    C = prog(CVS, CFS); C.loc = loc(C, ['a_pos', 'u_col', 'u_dep', 'u_px', 'u_far', 'u_focus', 'u_str', 'u_maxR']);
    boxBuf = gl.createBuffer();
    quadBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    V.maxTex = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 8192);
    T = null;
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
  }
  function init() {
    const o = { antialias: true, alpha: false, preserveDrawingBuffer: true, premultipliedAlpha: false };
    V.gl = canvas.getContext('webgl', o) || canvas.getContext('experimental-webgl', o);
    if (!V.gl) return false;
    compile();
    return true;
  }
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); V.lost = true; G = null; T = null; });
  canvas.addEventListener('webglcontextrestored', () => { V.lost = false; compile(); if (V.scene) upload(V.scene); V.dirty = true; });

  // ----- scene upload -----
  function free() {
    if (!G) return;
    const gl = V.gl;
    for (const b of G.bufs) gl.deleteBuffer(b);
    if (G.tex) gl.deleteTexture(G.tex);
    G = null;
  }
  function buf(data) { const gl = V.gl, b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); G.bufs.push(b); return b; }
  function meshGPU(m, alpha) {
    return { kind: m.kind, count: m.count, alpha, pos: buf(m.pos.subarray(0, m.count * 3)), col: buf(m.col.subarray(0, m.count * 3)),
      nrm: m.nrm ? buf(m.nrm.subarray(0, m.count * 3)) : null, ao: m.ao ? buf(m.ao.subarray(0, m.count)) : null };
  }
  function texture(a, linear, w, h) {
    const gl = V.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, a ? a.w : w, a ? a.h : h, 0, gl.RGBA, gl.UNSIGNED_BYTE, a ? a.data : null);
    const f = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  /** scene from render/scene.js buildScene() */
  function upload(sc) {
    const gl = V.gl; if (!gl) return;
    free(); V.scene = sc; V.dims = sc.dims; G = { bufs: [], tex: null, type: sc.type };
    if (sc.type === 'mesh') G.parts = sc.parts.filter(p => p.mesh && p.mesh.count).map(p => meshGPU(p.mesh, p.alpha));
    else if (sc.type === 'volume') {
      if (sc.atlas) { G.tex = texture(sc.atlas, true); G.box = buf(boxTris([sc.vol.X / 2, sc.vol.Y / 2, sc.vol.Z / 2])); }
    } else if (sc.type === 'slices') {
      G.tex = texture(sc.atlas, false); G.quads = buf(sc.quads.subarray(0, sc.count * 30)); G.qn = sc.count * 6;
      G.frames = sc.frames.count ? meshGPU(sc.frames, 0.12) : null;
    }
    setBox(sc); V.dirty = true;
  }
  function setBox(sc) {
    const gl = V.gl;
    const [X, Y, Z] = sc.type === 'volume' ? [sc.vol.X / 2, sc.vol.Y / 2, sc.vol.Z / 2] : sc.dims.map(d => d / 2), c = [[-X, -Y, -Z], [X, -Y, -Z], [X, Y, -Z], [-X, Y, -Z], [-X, -Y, Z], [X, -Y, Z], [X, Y, Z], [-X, Y, Z]];
    const E = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7], a = new Float32Array(E.length * 3);
    E.forEach((i, k) => a.set(c[i], k * 3)); boxN = E.length;
    gl.bindBuffer(gl.ARRAY_BUFFER, boxBuf); gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
  }

  /** Camera basis in world (= voxel) space: right, up, forward (from the eye into the scene), and the eye. */
  function basis() {
    const ce = Math.cos(V.el), e = [V.target[0] + V.dist * ce * Math.sin(V.az), V.target[1] + V.dist * Math.sin(V.el), V.target[2] + V.dist * ce * Math.cos(V.az)];
    const f = nrm(sub(V.target, e)), r = nrm(cross(f, [0, 1, 0])), u = cross(r, f);
    return { r, u, f, e };
  }

  // ----- per-frame shared values: fog and depth range (planar eye depth, world units; the scene spans about ±1.2) -----
  const SCENE_R = 1.2;
  function frameEnv() {
    const far = V.dist + 8, near = Math.max(0, V.dist - SCENE_R + V.fogStart * 2 * SCENE_R);
    const fogDen = V.fog > 0 ? Math.pow(V.fog, 1.6) * 3.2 / SCENE_R : 0;
    return { far, fogNear: near, fogDen, fogCol: hexRGB(V.fogBg ? V.bg : V.fogColor) };
  }
  function setCommon(l, env, depthOut) {
    const gl = V.gl;
    gl.uniform1f(l.u_depthOut, depthOut ? 1 : 0); gl.uniform1f(l.u_far, env.far);
    gl.uniform1f(l.u_fogDen, env.fogDen); gl.uniform1f(l.u_fogNear, env.fogNear); gl.uniform3fv(l.u_fogCol, env.fogCol);
  }

  function drawMesh(m) {
    const gl = V.gl, l = P.loc;
    gl.uniform1f(l.u_lit, m.nrm ? 1 : 0); gl.uniform1f(l.u_round, m.kind === 'points' && V.round ? 1 : 0); gl.uniform1f(l.u_alpha, m.alpha);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.pos); gl.enableVertexAttribArray(l.a_pos); gl.vertexAttribPointer(l.a_pos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.col); gl.enableVertexAttribArray(l.a_col); gl.vertexAttribPointer(l.a_col, 3, gl.UNSIGNED_BYTE, true, 0, 0);
    if (l.a_nrm >= 0) {
      if (m.nrm) { gl.bindBuffer(gl.ARRAY_BUFFER, m.nrm); gl.enableVertexAttribArray(l.a_nrm); gl.vertexAttribPointer(l.a_nrm, 3, gl.FLOAT, false, 0, 0); }
      else { gl.disableVertexAttribArray(l.a_nrm); gl.vertexAttrib3f(l.a_nrm, 0, 0, 1); }
    }
    if (l.a_ao >= 0) {
      if (m.ao) { gl.bindBuffer(gl.ARRAY_BUFFER, m.ao); gl.enableVertexAttribArray(l.a_ao); gl.vertexAttribPointer(l.a_ao, 1, gl.UNSIGNED_BYTE, true, 0, 0); }
      else { gl.disableVertexAttribArray(l.a_ao); gl.vertexAttrib1f(l.a_ao, 1); }
    }
    const blend = m.alpha < 1;
    if (blend) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
    gl.drawArrays(m.kind === 'points' ? gl.POINTS : m.kind === 'lines' ? gl.LINES : gl.TRIANGLES, 0, m.count);
    if (blend) { gl.disable(gl.BLEND); gl.depthMask(true); }
    if (l.a_nrm >= 0) gl.disableVertexAttribArray(l.a_nrm);
    if (l.a_ao >= 0) gl.disableVertexAttribArray(l.a_ao);
    gl.disableVertexAttribArray(l.a_col);
  }
  function useMeshProgram(mvp, scale, proj, h, Bs, env, depthOut) {
    const gl = V.gl, l = P.loc;
    gl.useProgram(P);
    gl.uniformMatrix4fv(l.u_mvp, false, mvp); gl.uniform1f(l.u_scale, scale);
    gl.uniform1f(l.u_pt, V.pt); gl.uniform1f(l.u_proj, proj[5]); gl.uniform1f(l.u_vh, h);
    const l1 = nrm([-Bs.f[0] * 0.55 + Bs.u[0] * 0.6 - Bs.r[0] * 0.45, -Bs.f[1] * 0.55 + Bs.u[1] * 0.6 - Bs.r[1] * 0.45, -Bs.f[2] * 0.55 + Bs.u[2] * 0.6 - Bs.r[2] * 0.45]);
    const l2 = nrm([Bs.r[0] * 0.7 - Bs.u[0] * 0.3 - Bs.f[0] * 0.3, Bs.r[1] * 0.7 - Bs.u[1] * 0.3 - Bs.f[1] * 0.3, Bs.r[2] * 0.7 - Bs.u[2] * 0.3 - Bs.f[2] * 0.3]);
    gl.uniform3fv(l.u_l1, l1); gl.uniform3fv(l.u_l2, l2); gl.uniform3fv(l.u_eye, [-Bs.f[0], -Bs.f[1], -Bs.f[2]]);
    gl.uniform1f(l.u_shade, V.shade); gl.uniform1f(l.u_ao, V.ao);
    setCommon(l, env, depthOut);
  }

  /** One pass of the scene into the bound framebuffer: colour, or packed eye depth (for depth of field). */
  function drawScene(w, h, depthOut) {
    const gl = V.gl, bg = hexRGB(V.bg), env = frameEnv();
    gl.viewport(0, 0, w, h);
    if (depthOut) gl.clearColor(1, 1, 1, 1); else gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const Bs = basis(), proj = persp(V.fov, w / Math.max(1, h), 0.02, 40), mvp = mul(proj, lookAt(Bs.e, V.target, [0, 1, 0]));
    const scale = 2 / Math.max(V.dims[0], V.dims[1], V.dims[2], 1);
    const sc = V.scene;
    if (G && sc) {
      if (G.type === 'mesh') {
        useMeshProgram(mvp, scale, proj, h, Bs, env, depthOut);
        for (const m of G.parts) if (m.alpha >= 1) drawMesh(m);
        if (!depthOut) for (const m of G.parts) if (m.alpha < 1) drawMesh(m);
      } else if (G.type === 'volume' && G.tex) {
        const l = B.loc; gl.useProgram(B);
        gl.uniformMatrix4fv(l.u_mvp, false, mvp); gl.uniform1f(l.u_scale, scale);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.tex); gl.uniform1i(l.u_tex, 0);
        gl.uniform3f(l.u_dims, sc.vol.X, sc.vol.Y, sc.vol.Z); gl.uniform2f(l.u_atlas, sc.atlas.w, sc.atlas.h); gl.uniform1f(l.u_cols, sc.atlas.cols);
        gl.uniform3f(l.u_eyeM, Bs.e[0] / scale, Bs.e[1] / scale, Bs.e[2] / scale); gl.uniform3fv(l.u_camF, Bs.f);
        gl.uniform1f(l.u_steps, Math.max(16, Math.min(768, sc.steps))); gl.uniform1f(l.u_gain, sc.gain); gl.uniform1f(l.u_look, LOOKS[sc.look] || 0);
        gl.uniform3f(l.u_bg, bg[0], bg[1], bg[2]);
        setCommon(l, env, depthOut);
        gl.bindBuffer(gl.ARRAY_BUFFER, G.box); gl.enableVertexAttribArray(l.a_pos); gl.vertexAttribPointer(l.a_pos, 3, gl.FLOAT, false, 0, 0);
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); gl.depthMask(false);
        gl.drawArrays(gl.TRIANGLES, 0, 36);
        gl.disable(gl.CULL_FACE); gl.depthMask(true);
      } else if (G.type === 'slices') {
        const l = SP.loc; gl.useProgram(SP);
        gl.uniformMatrix4fv(l.u_mvp, false, mvp); gl.uniform1f(l.u_scale, scale);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.tex); gl.uniform1i(l.u_tex, 0); gl.uniform3f(l.u_bg, bg[0], bg[1], bg[2]);
        setCommon(l, env, depthOut);
        gl.bindBuffer(gl.ARRAY_BUFFER, G.quads);
        gl.enableVertexAttribArray(l.a_pos); gl.vertexAttribPointer(l.a_pos, 3, gl.FLOAT, false, 20, 0);
        gl.enableVertexAttribArray(l.a_uv); gl.vertexAttribPointer(l.a_uv, 2, gl.FLOAT, false, 20, 12);
        gl.drawArrays(gl.TRIANGLES, 0, G.qn);
        gl.disableVertexAttribArray(l.a_uv);
        if (G.frames && V.box && !depthOut) { useMeshProgram(mvp, scale, proj, h, Bs, env, false); drawMesh(G.frames); }
      }
    }
    if (!depthOut && V.box && boxN && !(sc && sc.type === 'slices')) {
      gl.useProgram(L); const l = L.loc;
      gl.uniformMatrix4fv(l.u_mvp, false, mvp); gl.uniform1f(l.u_scale, scale);
      const lum = bg[0] * 0.3 + bg[1] * 0.59 + bg[2] * 0.11, k = lum > 0.5 ? 0 : 1;
      gl.uniform4f(l.u_c, k, k, k, 0.22);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindBuffer(gl.ARRAY_BUFFER, boxBuf); gl.enableVertexAttribArray(l.a_pos); gl.vertexAttribPointer(l.a_pos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, boxN); gl.disable(gl.BLEND);
    }
    return env;
  }

  // depth-of-field targets: a colour texture and a packed-depth texture sharing one depth buffer
  function targets(w, h) {
    const gl = V.gl;
    if (T && T.w === w && T.h === h) return T;
    if (T) { gl.deleteFramebuffer(T.cfb); gl.deleteFramebuffer(T.dfb); gl.deleteTexture(T.ct); gl.deleteTexture(T.dt); gl.deleteRenderbuffer(T.rb); T = null; }
    const rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    const mk = tex => { const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb); return fb; };
    const ct = texture(null, true, w, h), dt = texture(null, false, w, h);
    T = { w, h, rb, ct, dt, cfb: mk(ct), dfb: mk(dt) };
    T.ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.cfb); T.ok = T.ok && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    return T;
  }

  /** Draw a frame into `out` (null: the canvas). With depth of field: colour + depth passes, then the blur. */
  function draw(w, h, out = null) {
    const gl = V.gl; if (!gl || V.lost) return;
    if (!(V.dof > 0.001)) { gl.bindFramebuffer(gl.FRAMEBUFFER, out); drawScene(w, h, false); return; }
    const t = targets(w, h);
    if (!t.ok) { gl.bindFramebuffer(gl.FRAMEBUFFER, out); drawScene(w, h, false); return; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.cfb); drawScene(w, h, false);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.dfb); const env = drawScene(w, h, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out);
    gl.viewport(0, 0, w, h); gl.disable(gl.DEPTH_TEST);
    const l = C.loc; gl.useProgram(C);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.ct); gl.uniform1i(l.u_col, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, t.dt); gl.uniform1i(l.u_dep, 1);
    gl.uniform2f(l.u_px, 1 / w, 1 / h); gl.uniform1f(l.u_far, env.far);
    // focus: the orbit centre (pan to move it), shifted by Focus across the scene's depth
    gl.uniform1f(l.u_focus, Math.max(0.05, V.dist + V.focus * SCENE_R)); gl.uniform1f(l.u_str, 3.5);
    gl.uniform1f(l.u_maxR, V.dof * 22 * h / 900);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf); gl.enableVertexAttribArray(l.a_pos); gl.vertexAttribPointer(l.a_pos, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disableVertexAttribArray(l.a_pos); gl.activeTexture(gl.TEXTURE0); gl.enable(gl.DEPTH_TEST);
  }

  // ----- sizing from the canvas's own box -----
  function fit() {
    const r = canvas.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; V.dirty = true; }
  }
  if (window.ResizeObserver) new ResizeObserver(fit).observe(canvas);

  let last = 0;
  function frame(t) {
    V.raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.1, (t - last) / 1000) : 0; last = t;
    if (V.auto && !drag.size) { V.az += dt * V.spin; V.dirty = true; if (hooks.onCamera) hooks.onCamera(); }
    if (!V.dirty) return;
    V.dirty = false; fit(); draw(canvas.width, canvas.height);
    if (hooks.onDraw) hooks.onDraw();
  }

  // ----- pointer input: one finger orbits, right / Shift-drag or two fingers pan, pinch / wheel zoom, double-tap resets -----
  const drag = new Map(); let pinch = null, lastTap = 0, tapGuard = 0;
  canvas.style.touchAction = 'none';
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic or already released */ }
    drag.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.button === 1 || e.shiftKey, moved: 0 });
    if (drag.size === 2) { const [a, b] = [...drag.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; }
  });
  const pan = (dx, dy) => {
    const Bs = basis(), k = V.dist * 0.0016 * (1100 / Math.max(300, canvas.clientHeight));
    for (let i = 0; i < 3; i++) V.target[i] += (-Bs.r[i] * dx + Bs.u[i] * dy) * k;
  };
  canvas.addEventListener('pointermove', e => {
    const p = drag.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; p.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.size >= 2 && pinch) {
      const [a, b] = [...drag.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (pinch.d > 0 && d > 0) V.dist = Math.min(12, Math.max(0.4, V.dist * pinch.d / d));
      pan(mx - pinch.mx, my - pinch.my);
      pinch = { d, mx, my };
    } else if (p.pan) pan(dx, dy);
    else { V.az -= dx * 0.008; V.el = Math.max(-1.55, Math.min(1.55, V.el + dy * 0.008)); }
    V.dirty = true; if (hooks.onCamera) hooks.onCamera();
  });
  const up = e => {
    const p = drag.get(e.pointerId); drag.delete(e.pointerId);
    if (drag.size < 2) pinch = null;
    if (e.type === 'pointerup' && p && p.moved < 6 && e.pointerType !== 'mouse') {
      const now = performance.now();
      if (now - lastTap < 320 && now - tapGuard > 400) { tapGuard = now; lastTap = 0; reset(); } else lastTap = now;
    }
    if (hooks.onCameraEnd) hooks.onCameraEnd();
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('dblclick', () => { const now = performance.now(); if (now - tapGuard > 400) { tapGuard = now; reset(); } });
  let wheelT = 0;
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); V.dist = Math.min(12, Math.max(0.4, V.dist * Math.exp(e.deltaY * 0.0012))); V.dirty = true;
    if (hooks.onCamera) hooks.onCamera();
    clearTimeout(wheelT); wheelT = setTimeout(() => { if (hooks.onCameraEnd) hooks.onCameraEnd(); }, 200);
  }, { passive: false });

  function reset() { const o = V.home || DEF; V.az = o.az; V.el = o.el; V.dist = o.dist; V.target = [...(o.target || [0, 0, 0])]; V.dirty = true; if (hooks.onCamera) hooks.onCamera(); if (hooks.onCameraEnd) hooks.onCameraEnd(); }

  /** Render at w × h into a 2D canvas (supersampled up to o.ss, default 2×). Returns the canvas, or null without WebGL. */
  function renderTo(w, h, o = {}) {
    const gl = V.gl; if (!gl || V.lost) return null;
    const maxRB = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const heavy = V.scene && V.scene.type === 'volume';
    const ss = Math.max(1, Math.min(o.ss || (heavy ? 1.25 : 2), maxRB / Math.max(w, h)));
    const W = Math.max(1, Math.min(maxRB, Math.round(w * ss))), H = Math.max(1, Math.min(maxRB, Math.round(h * ss)));
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, W, H);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    let out = null;
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      const box = V.box; if (o.box === false) V.box = false;
      draw(W, H, fb); V.box = box;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const big = document.createElement('canvas'); big.width = W; big.height = H;
      const g = big.getContext('2d'), im = g.createImageData(W, H), row = W * 4;
      for (let y = 0; y < H; y++) im.data.set(px.subarray((H - 1 - y) * row, (H - y) * row), y * row);
      g.putImageData(im, 0, 0);
      if (W === w && H === h) out = big;
      else { out = document.createElement('canvas'); out.width = w; out.height = h; const g2 = out.getContext('2d'); g2.imageSmoothingQuality = 'high'; g2.drawImage(big, 0, 0, w, h); }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.deleteRenderbuffer(rb); gl.deleteTexture(tex);
    V.dirty = true;
    return out;
  }

  /** Another scene, seen with other settings (o: az, el, bg, fog …), drawn once at w × h. What is on screen stays. */
  function still(sc, w, h, o = {}) {
    if (!V.gl || V.lost) return null;
    const was = { scene: V.scene, dims: V.dims }, g = G; for (const k in o) was[k] = V[k];
    try { G = null; upload(sc); Object.assign(V, o); return renderTo(w, h, { box: false, ss: 1.5 }); } finally { free(); G = g; Object.assign(V, was); if (was.scene) setBox(was.scene); V.dirty = true; }
  }

  V.aspect = () => canvas.clientWidth / Math.max(1, canvas.clientHeight);
  V.still = still; V.init = init; V.upload = upload; V.basis = basis; V.reset = reset; V.renderTo = renderTo; V.fit = fit;
  V.start = () => { if (!V.raf) V.raf = requestAnimationFrame(frame); };
  V.stop = () => { cancelAnimationFrame(V.raf); V.raf = 0; };
  V.redraw = () => { V.dirty = true; };
  V.drawNow = () => { fit(); draw(canvas.width, canvas.height); };
  return V;
}
