/* Draws the solid block of slices as a 3D model (WebGL 2, one ray per pixel). */
const VS = `#version 300 es
in vec2 p; out vec2 v; void main(){ v = p; gl_Position = vec4(p, 0, 1); }`;
const FS = `#version 300 es
//DEF
precision highp float; precision highp sampler3D;
in vec2 v; out vec4 o;
uniform sampler3D T, P;                 // T: scan, smoothed scan, depth under the skin.  P: picked part
uniform mat3 R;                         // screen to block directions
uniform vec3 size, lo, hi, grid, b0, b1;        // size of the block, cut limits, voxels
uniform vec2 aspect, shift;
uniform float zoom, iso, peel, bright; uniform int steps; const int mode = MODE, part = PART_SHOW;
const vec3 PART = vec3(.10,.80,.70);
float field(vec3 q){ vec2 t = textureLod(T, q, 0.).gb; return min((t.x - iso) * 4., (t.y - peel) * 40.); }
float pf(vec3 q){ return textureLod(P, q, 0.).r - .5; }
vec3 nrm(vec3 q, vec3 e, bool isPart){
  vec2 k = vec2(1, -1); vec3 g;
  if (isPart) g = k.xyy * pf(q + k.xyy * e) + k.yyx * pf(q + k.yyx * e) + k.yxy * pf(q + k.yxy * e) + k.xxx * pf(q + k.xxx * e);
  else g = k.xyy * field(q + k.xyy * e) + k.yyx * field(q + k.yyx * e) + k.yxy * field(q + k.yxy * e) + k.xxx * field(q + k.xxx * e);
  g /= e; float l = length(g); return l > 1e-6 ? -g / l : vec3(0, 0, 1);
}
vec3 lit(vec3 c, vec3 n, vec3 rd, vec3 L){
  if (dot(n, rd) > 0.) n = -n; float d = max(dot(n, L), 0.), f = pow(1. - max(dot(n, -rd), 0.), 3.); vec3 h = normalize(L - rd);
  return c * (.20 + .88 * d) + vec3(.16) * pow(max(dot(n, h), 0.), 28.) + c * vec3(.45,.55,.75) * f * .22;
}
void main(){
  vec2 s = (v * aspect + shift) / zoom; vec3 ro = R * vec3(s, 3.), rd = normalize(R * vec3(0, 0, -1));
  vec3 L = normalize(R * vec3(-.35, .55, .8));
  vec3 bg = mix(vec3(.030,.036,.044), vec3(.082,.096,.112), clamp(1.05 - length(v - vec2(0,.15)) * .8, 0., 1.));
  vec3 a = ((max(lo, b0) - .5) * size - ro) / rd, b = ((min(hi, b1) - .5) * size - ro) / rd, mn = min(a, b), mx = max(a, b);
  float t0 = max(max(mn.x, mn.y), mn.z), t1 = min(min(mx.x, mx.y), mx.z); o = vec4(bg, 1); if (t1 <= t0) return;
  vec3 e = 1.4 / grid; float dt = 1.75 / float(steps);
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  if (mode == 2) {                                             // brightest point along the ray
    float m = 0., pm = 0.; float t = t0 + dt * j; for (int it = 0; it < 700; it++, t += dt) { if (t >= t1) break; vec3 q = (ro + rd * t) / size + .5; vec4 x = textureLod(T, q, 0.); if (x.b > peel) { m = max(m, x.r); if (part > 0) pm = max(pm, textureLod(P, q, 0.).r * x.r); } }
    vec3 c = vec3(pow(clamp(m * bright, 0., 1.), 1.9)); if (part > 0) c = mix(c, PART * 1.15, smoothstep(.1, .7, pm) * .75); o = vec4(max(c, bg), 1); return;
  }
  if (mode == 1) {                                             // see-through
    vec3 c = vec3(0); float A = 0.;
    float t = t0 + dt * j; for (int it = 0; it < 700; it++, t += dt) { if (t >= t1 || A > .97) break;
      vec3 q = (ro + rd * t) / size + .5; vec4 x = textureLod(T, q, 0.); if (x.b < peel) continue; float m = part > 0 ? textureLod(P, q, 0.).r : 0.;
      if (part == 3 && m < .5) continue; float w = smoothstep(iso, iso + .22, x.g);
      vec3 g = vec3(textureLod(T, q + vec3(e.x, 0, 0), 0.).g, textureLod(T, q + vec3(0, e.y, 0), 0.).g, textureLod(T, q + vec3(0, 0, e.z), 0.).g) - x.g; float gl = length(g);
      float al = w * (.0025 + min(gl * gl * 1.6, .085)) * (part == 2 ? .35 : 1.); vec3 k = mix(vec3(.62,.27,.20), vec3(1.,.93,.82), smoothstep(.15, .9, x.r));
      if (m > .5) { k = PART; al = max(al, .16); } vec3 n = gl > 1e-4 ? -g / gl : -rd; k *= .45 + .75 * abs(dot(n, L)); al = 1. - pow(1. - al, dt * 260.); c += (1. - A) * al * k * bright; A += (1. - A) * al;
    }
    o = vec4(c + bg * (1. - A), 1); return;
  }
  // solid
  vec3 acc = vec3(0); float keep = 1.; bool outer = part == 3; float last = -1., lp = -1.; bool first = true;
  float t = t0 + 1e-4, st = dt; for (int it = 0; it < 700; it++, t += st) { if (t >= t1) break;
    vec3 q = (ro + rd * t) / size + .5; vec2 gb = textureLod(T, q, 0.).gb; float f = outer ? -1. : min((gb.x - iso) * 4., (gb.y - peel) * 40.), p = part > 0 ? pf(q) : -1.;
    if (first) {                                               // where the block is cut open: show the scan itself
      first = false; vec4 x = textureLod(T, q, 0.); bool in3 = p > 0.;
      bvec3 whole = bvec3(lessThan(abs(q - lo), vec3(.004)) ) ; bool cut = (whole.x && lo.x > .001) || (whole.y && lo.y > .001) || (whole.z && lo.z > .001); whole = lessThan(abs(q - hi), vec3(.004)); cut = cut || (whole.x && hi.x < .999) || (whole.y && hi.y < .999) || (whole.z && hi.z < .999);
      if (part == 3 ? in3 : x.b > peel + .012 && (cut || f > 0.)) {
        vec3 c = vec3(pow(clamp(x.r * bright, 0., 1.), .9)) * .96 + .02; if (in3) c = mix(c, PART, .5);
        if (part == 2 && !in3) { acc += c * .30; keep *= .70; outer = true; f = -1.; } else { o = vec4(acc + keep * c, 1); return; }
      }
    }
    if (p > 0. && lp <= 0. && part != 1) {
      float a0 = t - st, tb = t; for (int i = 0; i < 6; i++) { float m = (a0 + tb) * .5; if (pf((ro + rd * m) / size + .5) > 0.) tb = m; else a0 = m; }
      q = (ro + rd * tb) / size + .5; float x = textureLod(T, q - nrm(q, e, true) * e * .8, 0.).r; o = vec4(acc + keep * lit(PART * (.62 + .5 * x), nrm(q, e, true), rd, L) * mix(1., bright, .5), 1); return;
    }
    if (f > 0. && last <= 0.) {
      float a0 = t - st, tb = t; for (int i = 0; i < 6; i++) { float m = (a0 + tb) * .5; if (field((ro + rd * m) / size + .5) > 0.) tb = m; else a0 = m; }
      q = (ro + rd * tb) / size + .5; vec3 n = nrm(q, e, false); vec4 x = textureLod(T, q - n * e, 0.); vec3 c = vec3(.93,.84,.76) * (.42 + .72 * smoothstep(.05, .95, x.r));
      if (part == 1 && pf(q - n * e * 1.5) > -.1) c = PART * (.6 + .5 * x.r);
      if (part == 2) { float r = pow(1. - abs(dot(n, rd)), 2.); acc += vec3(.62,.74,.86) * (.06 + .62 * r) * keep; keep *= 1. - (.08 + .5 * r); outer = true; }
      else { o = vec4(acc + keep * lit(c, n, rd, L) * mix(1., bright, .6), 1); return; }
    }
    last = f; lp = p; st = gb.y < .002 ? dt * 2. : dt;       // bigger steps through empty air
  }
  o = vec4(acc + keep * bg, 1);
}`;


const SHOW = `#version 300 es
precision mediump float; uniform sampler2D S; in vec2 v; out vec4 o; void main(){ o = vec4(texture(S, v * .5 + .5).rgb, 1); }`;
export const blockSize = (v, st) => { const a = [v.nx, v.ny, v.nz * st], l = Math.hypot(...a) / 1.7; return a.map(x => x / l); };
export const peelLevel = (v, mm) => (mm > 0 ? mm + v.pad : v.pad * .25) / v.dmax;
const newCanvas = box => { box.replaceChildren(); const c = document.createElement("canvas"); c.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block"; box.append(c); return c; };
/* the part of the block that holds the body */
function bounds(v) { const N = [v.nx, v.ny, v.nz], lo = N.slice(), hi = [0, 0, 0]; for (let z = 0, i = 2; z < N[2]; z++) for (let y = 0; y < N[1]; y++) for (let x = 0; x < N[0]; x++, i += 4) if (v.tex[i]) { if (x < lo[0]) lo[0] = x; if (x > hi[0]) hi[0] = x; if (y < lo[1]) lo[1] = y; if (y > hi[1]) hi[1] = y; if (z < lo[2]) lo[2] = z; if (z > hi[2]) hi[2] = z; } return [lo.map((x, i) => Math.max(0, (x - 1) / N[i])), hi.map((x, i) => Math.min(1, (x + 2) / N[i]))]; }

/* Shared by both ways of drawing: a quick rough picture while things move, then a sharp one in small strips.
   ask(state) says what to draw. step() is called every screen refresh and never piles up work. */
class Drawer {
  constructor(box) { this.box = box; this.job = null; this.next = null; this.asked = 0; this.dpr = Math.min(devicePixelRatio || 1, 2); }
  ask(s) { this.next = s; this.asked = performance.now(); if (this.job && this.job.sharp) this.job = null; }
  setVolume(v) { this.vol = v; this.box01 = bounds(v); this.job = this.next = this.shown = null; this.loadVolume(v); this.setPart(null); }
  size(sharp) { const w = this.box.clientWidth || 1, h = this.box.clientHeight || 1, k = (sharp ? this.dpr * this.sharpScale : this.liveScale); return [Math.max(8, Math.round(w * k)), Math.max(8, Math.round(h * k))]; }
  step() {
    if (!this.vol || this.busy()) return;
    if (this.next && !this.job) { this.job = this.make(this.next, false); this.next = null; }
    else if (!this.job && this.shown && !this.shown.sharp && performance.now() - this.asked > 170) this.job = this.make(this.shown.s, true);
    const j = this.job; if (!j) return; this.strip(j); if (this.job === j && j.y >= j.h) { this.job = null; this.shown = { s: j.s, sharp: j.sharp }; this.present(j); }
  }
}

export class Renderer extends Drawer {                             // graphics chip
  constructor(box, onlost) {
    super(box); this.onlost = onlost; this.liveScale = .55; this.sharpScale = 1; this.rows = 96; const c = this.c = newCanvas(box), g = this.g = c.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false });
    if (!g) throw new Error("no 3D"); c.addEventListener("webglcontextlost", e => { e.preventDefault(); if (!this.dead) { this.dead = true; this.onlost(); } });
    this.progs = {}; const b = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, b); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    this.t = [0, 1, 2].map(i => { const t = g.createTexture(), k = i < 2 ? g.TEXTURE_3D : g.TEXTURE_2D; g.activeTexture(g.TEXTURE0 + i); g.bindTexture(k, t); for (const p of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T, ...(i < 2 ? [g.TEXTURE_WRAP_R] : [])]) g.texParameteri(k, p, g.CLAMP_TO_EDGE); g.texParameteri(k, g.TEXTURE_MIN_FILTER, g.LINEAR); g.texParameteri(k, g.TEXTURE_MAG_FILTER, g.LINEAR); return t; });
    this.fb = g.createFramebuffer();
  }
  prog(key, fs) {
    if (this.progs[key]) return this.progs[key]; const g = this.g, mk = (t, s) => { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error("shader: " + g.getShaderInfoLog(x)); return x; };
    const p = g.createProgram(); g.attachShader(p, mk(g.VERTEX_SHADER, VS)); g.attachShader(p, mk(g.FRAGMENT_SHADER, fs)); g.bindAttribLocation(p, 0, "p"); g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error("shader: " + g.getProgramInfoLog(p));
    const u = {}; for (let i = 0, n = g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i < n; i++) { const a = g.getActiveUniform(p, i); u[a.name] = g.getUniformLocation(p, a.name); } return this.progs[key] = { p, u };
  }
  loadVolume(v) { const g = this.g; g.activeTexture(g.TEXTURE0); g.texImage3D(g.TEXTURE_3D, 0, g.RGBA8, v.nx, v.ny, v.nz, 0, g.RGBA, g.UNSIGNED_BYTE, v.tex); }
  setPart(m) { const g = this.g, d = m ? this.vol.part : [1, 1, 1]; this.mask = m; g.activeTexture(g.TEXTURE1); g.texImage3D(g.TEXTURE_3D, 0, g.R8, ...d, 0, g.RED, g.UNSIGNED_BYTE, m || new Uint8Array(1)); }
  clear() { this.vol = this.mask = this.job = this.next = this.shown = null; if (this.dead) return; const g = this.g; g.activeTexture(g.TEXTURE0); g.texImage3D(g.TEXTURE_3D, 0, g.RGBA8, 1, 1, 1, 0, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4)); g.bindFramebuffer(g.FRAMEBUFFER, null); g.clearColor(.03, .036, .044, 1); g.clear(g.COLOR_BUFFER_BIT); }
  busy() {                                                         // wait until the chip has finished the last strip, and learn how fast it is
    if (this.dead) return true; if (!this.f) return false; const g = this.g, r = g.clientWaitSync(this.f.sync, 0, 0), ms = performance.now() - this.f.at; if (r === g.TIMEOUT_EXPIRED && ms < 4000) return true; g.deleteSync(this.f.sync); const f = this.f; this.f = null;
    if (f.sharp) this.rows = Math.max(24, Math.min(400, this.rows * (ms > 45 ? .6 : ms < 22 ? 1.35 : 1))); else if (ms > 60) this.liveScale = Math.max(.25, this.liveScale * .85); else if (ms < 24) this.liveScale = Math.min(.8, this.liveScale * 1.05); return false;
  }
  make(s, sharp) { const [w, h] = this.size(sharp); return { s, sharp, w, h, y: 0 }; }
  strip(j) {
    const g = this.g, s = j.s, v = this.vol, part = this.mask ? s.part : 0, { p, u } = this.prog(s.mode + "/" + part, FS.replace("//DEF", `#define MODE ${s.mode}\n#define PART_SHOW ${part}`)), W = j.w, H = j.h, m = Math.min(W, H), n = j.sharp ? Math.ceil(this.rows) : H;
    if (!j.y) { g.activeTexture(g.TEXTURE2); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, W, H, 0, g.RGBA, g.UNSIGNED_BYTE, null); }
    g.bindFramebuffer(g.FRAMEBUFFER, this.fb); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, this.t[2], 0); g.viewport(0, 0, W, H); g.enable(g.SCISSOR_TEST); g.scissor(0, j.y, W, n); g.useProgram(p); g.uniform1i(u.T, 0); if (u.P) g.uniform1i(u.P, 1);
    const [b0, b1] = this.box01; g.uniformMatrix3fv(u.R, false, s.rot); g.uniform3fv(u.size, blockSize(v, s.stretch)); g.uniform3fv(u.lo, s.lo); g.uniform3fv(u.hi, s.hi); g.uniform3fv(u.b0, b0); g.uniform3fv(u.b1, b1); if (u.grid) g.uniform3f(u.grid, v.nx, v.ny, v.nz); g.uniform2f(u.aspect, W / m, H / m); g.uniform2f(u.shift, -s.pan[0], -s.pan[1]);
    g.uniform1f(u.zoom, s.zoom); if (u.iso) g.uniform1f(u.iso, s.iso / 255); g.uniform1f(u.peel, peelLevel(v, s.peel)); g.uniform1f(u.bright, s.bright); g.uniform1i(u.steps, j.sharp ? 400 : 230); g.drawArrays(g.TRIANGLES, 0, 3); j.y += n; g.disable(g.SCISSOR_TEST);
    this.f = { sync: g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0), at: performance.now(), sharp: j.sharp }; g.flush();
  }
  present() { const g = this.g, [W, H] = this.size(true), c = this.c; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, W, H); const { p, u } = this.prog("show", SHOW); g.useProgram(p); g.uniform1i(u.S, 2); g.drawArrays(g.TRIANGLES, 0, 3); }
  async snap(s, type, q) { this.job = this.next = null; const j = this.make(s, true); while (j.y < j.h) { while (this.busy() && !this.dead) await new Promise(r => setTimeout(r, 4)); if (this.dead) throw new Error("The picture could not be made. Try again."); this.strip(j); } this.present(j); this.shown = { s, sharp: true }; return new Promise(ok => this.c.toBlob(ok, type, q)); }
}

export class SimpleRenderer extends Drawer {                       // backup without the graphics chip: smaller picture, same views
  constructor(box) { super(box); this.c = newCanvas(box); this.g = this.c.getContext("2d"); this.simple = true; this.liveScale = .28; this.sharpScale = .9 / this.dpr; }
  loadVolume() {} setPart(m) { this.mask = m; } clear() { this.vol = this.mask = this.job = this.next = this.shown = null; this.g.clearRect(0, 0, this.c.width, this.c.height); } busy() { return false; }
  make(s, sharp) { const [w, h] = this.size(sharp); return { s, sharp, w, h, y: 0, im: new ImageData(w, h) }; }
  strip(j) { const end = performance.now() + (j.sharp ? 14 : 200); do this.row(j, j.y++); while (j.y < j.h && performance.now() < end); }
  present(j) { const c = this.c; c.width = j.w; c.height = j.h; this.g.putImageData(j.im, 0, 0); }
  async snap(s, type, q) { this.job = this.next = null; const j = this.make(s, true); while (j.y < j.h) { this.strip(j); await new Promise(r => setTimeout(r)); } this.present(j); this.shown = { s, sharp: true }; return new Promise(ok => this.c.toBlob(ok, type, q)); }
  row(j, y) {
    const { s, w: W, h: H, im } = j, v = this.vol, T = v.tex, N = [v.nx, v.ny, v.nz], nx = v.nx, nn = nx * v.ny, S = blockSize(v, s.stretch), M = s.rot, m = Math.min(W, H), iso = s.iso, pl = peelLevel(v, s.peel) * 255, [B0, B1] = this.box01, K = this.mask, [px, py, pz] = v.part, show = K ? s.part : 0, d = im.data, dt = j.sharp ? 1 : 1.6;
    const D = [0, 1, 2].map(i => -M[6 + i] / S[i] * N[i]), L = Math.hypot(...D), dir = D.map(x => x / L), step = L ? 1 / L : 0;       // one step is about one voxel
    const tri = (x, y, z, o) => { x = x < 0 ? 0 : x > nx - 1.01 ? nx - 1.01 : x; y = y < 0 ? 0 : y > v.ny - 1.01 ? v.ny - 1.01 : y; z = z < 0 ? 0 : z > v.nz - 1.01 ? v.nz - 1.01 : z; const a = x | 0, b = y | 0, c = z | 0, u = x - a, q = y - b, r = z - c, i = ((c * nn + b * nx + a) << 2) + o, X = 4, Y = nx * 4, Z = nn * 4; return ((T[i] * (1 - u) + T[i + X] * u) * (1 - q) + (T[i + Y] * (1 - u) + T[i + X + Y] * u) * q) * (1 - r) + ((T[i + Z] * (1 - u) + T[i + X + Z] * u) * (1 - q) + (T[i + Y + Z] * (1 - u) + T[i + X + Y + Z] * u) * q) * r; };
    const kp = (x, y, z) => { const a = Math.max(0, Math.min(px - 1, (x + .5) / N[0] * px | 0)), b = Math.max(0, Math.min(py - 1, (y + .5) / N[1] * py | 0)), c = Math.max(0, Math.min(pz - 1, (z + .5) / N[2] * pz | 0)); return K[(c * py + b) * px + a]; };
    const f = (x, y, z) => Math.min(tri(x, y, z, 1) - iso, (tri(x, y, z, 2) - pl) * 10);
    const Lw = [0, 1, 2].map(i => M[i] * -.35 + M[3 + i] * .55 + M[6 + i] * .8), Ln = Math.hypot(...Lw), lo = B0.map((b, i) => Math.max(b, s.lo[i])), hi = B1.map((b, i) => Math.min(b, s.hi[i]));
    for (let x = 0; x < W; x++) {
      const sx = ((x + .5) / W * 2 - 1) * W / m, sy = (1 - (y + .5) / H * 2) * H / m, X = (sx - s.pan[0]) / s.zoom, Y = (sy - s.pan[1]) / s.zoom, o = (y * W + x) * 4, gl = Math.max(0, 1 - Math.hypot(sx * m / W, sy * m / H - .15) * .75), bg = 8 + 14 * gl; let r = bg, g = bg * 1.17, b = bg * 1.35; d[o + 3] = 255;
      let t0 = -1e9, t1 = 1e9, ax = 0; const O = [0, 1, 2].map(i => ((M[i] * X + M[3 + i] * Y + M[6 + i] * 3) / S[i] + .5) * N[i] - .5); for (let i = 0; i < 3; i++) { const p = (lo[i] * N[i] - .5 - O[i]) / (dir[i] || 1e-9), q = (hi[i] * N[i] - .5 - O[i]) / (dir[i] || 1e-9), a = Math.min(p, q), c = Math.max(p, q); if (a > t0) { t0 = a; ax = i; } if (c < t1) t1 = c; }
      if (t1 > t0) {
        let P = O[0] + dir[0] * t0, Q = O[1] + dir[1] * t0, R = O[2] + dir[2] * t0;
        if (s.mode === 2) { let mx = 0, pm = 0; for (let t = t0; t < t1; t += dt * 1.3) { const a = Math.max(0, Math.min(nx - 1, O[0] + dir[0] * t + .5 | 0)), c = Math.max(0, Math.min(v.ny - 1, O[1] + dir[1] * t + .5 | 0)), e = Math.max(0, Math.min(v.nz - 1, O[2] + dir[2] * t + .5 | 0)), i = (e * nn + c * nx + a) << 2; if (T[i + 2] > pl) { if (T[i] > mx) mx = T[i]; if (show && kp(a, c, e) > 127 && T[i] > pm) pm = T[i]; } } const e = 255 * Math.pow(Math.min(1, mx / 255 * s.bright), 1.9), k = pm > 40 ? .7 : 0; r = Math.max(r, e * (1 - k) + 30 * k); g = Math.max(g, e * (1 - k) + 225 * k); b = Math.max(b, e * (1 - k) + 200 * k); }
        else {
          const side = dir[ax] > 0, cutFace = side ? s.lo[ax] > .001 && lo[ax] === s.lo[ax] : s.hi[ax] < .999 && hi[ax] === s.hi[ax]; let glass = 0, keep = 1, was = false, first = true, thick = 0;
          for (let t = t0 + .01; t < t1; t += dt) {
            P = O[0] + dir[0] * t; Q = O[1] + dir[1] * t; R = O[2] + dir[2] * t; const a = P < 0 ? 0 : P + .5 | 0, c = Q < 0 ? 0 : Q + .5 | 0, e = R < 0 ? 0 : R + .5 | 0, i = (Math.min(e, v.nz - 1) * nn + Math.min(c, v.ny - 1) * nx + Math.min(a, nx - 1)) << 2, dep = T[i + 2]; if (!dep) { t += dt * .9; first = false; was = false; continue; }
            const inP = show ? kp(P, Q, R) > 127 : false, inB = show !== 3 && T[i + 1] > iso && dep > pl;
            if (first && (show === 3 ? inP : dep > pl + 3 && (cutFace || inB))) { let z = Math.min(1, tri(P, Q, R, 0) / 255 * s.bright) * 245 + 5, k = inP ? .5 : 0; if (show === 2 && !inP) { glass += z * .3; keep *= .7; was = true; first = false; continue; } r = z * (1 - k) + 26 * k; g = z * (1 - k) + 204 * k; b = z * (1 - k) + 178 * k; r = r * keep + glass; g = g * keep + glass; b = b * keep + glass; break; }
            first = false; if (s.mode === 1 && inB && !inP) { thick += T[i] * dt; continue; }
            const hitP = inP && show !== 1, hitB = inB && !was; if (hitP || hitB) {
              let lo1 = t - dt, hi1 = t; const G = hitP ? (x, y, z) => kp(x, y, z) - 127 : f; if (!hitP) for (let n = 0; n < 5; n++) { const q = (lo1 + hi1) / 2; if (f(O[0] + dir[0] * q, O[1] + dir[1] * q, O[2] + dir[2] * q) > 0) hi1 = q; else lo1 = q; } P = O[0] + dir[0] * hi1; Q = O[1] + dir[1] * hi1; R = O[2] + dir[2] * hi1; const h = hitP ? 2.4 : 1.4;
              const n = [G(P - h, Q, R) - G(P + h, Q, R), G(P, Q - h, R) - G(P, Q + h, R), G(P, Q, R - h) - G(P, Q, R + h)], l = Math.hypot(...n) || 1, face = Math.abs(n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]) / l, lit = .22 + .86 * Math.max(0, (n[0] * Lw[0] + n[1] * Lw[1] + n[2] * Lw[2]) / l / Ln);
              if (hitB && show === 2 && !hitP) { const e = (1 - face) ** 2; glass += (12 + 130 * e) * keep; keep *= 1 - (.08 + .5 * e); was = true; continue; }
              const c = tri(P - n[0] / l * 1.4, Q - n[1] / l * 1.4, R - n[2] / l * 1.4, 0) / 255, k = lit * (.45 + .7 * c) * (.4 + .6 * s.bright), col = hitP || show === 1 && kp(P + dir[0] * 2, Q + dir[1] * 2, R + dir[2] * 2) > 100 ? [40, 225, 195] : [240, 215, 195]; r = Math.min(255, col[0] * k) * keep + glass; g = Math.min(255, col[1] * k) * keep + glass; b = Math.min(255, col[2] * k) * keep + glass; thick = 0; glass = 0; break;
            }
            if (!inB) was = false;
          }
          if (glass) { r = r * keep + glass * .9; g = g * keep + glass; b = b * keep + glass * 1.1; } if (thick) { const q = 1 - Math.exp(-thick / 26000 * s.bright); r += (255 - r) * q; g += (205 - g) * q; b += (180 - b) * q; }
        }
      }
      d[o] = r; d[o + 1] = g; d[o + 2] = b;
    }
  }
}
