/* Draws the solid block of slices as a 3D model (WebGL 2, one ray per pixel). */
const VS = `#version 300 es
in vec2 p; out vec2 v; void main(){ v = p; gl_Position = vec4(p, 0, 1); }`;
const FS = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 v; out vec4 o;
uniform sampler3D T, P;                 // T: scan, smoothed scan, depth under the skin.  P: picked part
uniform mat3 R;                         // screen to block directions
uniform vec3 size, lo, hi, grid;        // size of the block, cut limits, voxels
uniform vec2 aspect, shift;
uniform float zoom, iso, peel, bright; uniform int mode, part, steps;
const vec3 PART = vec3(.10,.80,.70);
float field(vec3 q){ vec2 t = texture(T, q).gb; return min((t.x - iso) * 4., (t.y - peel) * 40.); }
float pf(vec3 q){ return texture(P, q).r - .5; }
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
  vec3 a = ((lo - .5) * size - ro) / rd, b = ((hi - .5) * size - ro) / rd, mn = min(a, b), mx = max(a, b);
  float t0 = max(max(mn.x, mn.y), mn.z), t1 = min(min(mx.x, mx.y), mx.z); o = vec4(bg, 1); if (t1 <= t0) return;
  vec3 e = 1.4 / grid; float dt = 1.75 / float(steps);
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  if (mode == 2) {                                             // brightest point along the ray
    float m = 0., pm = 0.; for (float t = t0 + dt * j; t < t1; t += dt) { vec3 q = (ro + rd * t) / size + .5; vec4 x = texture(T, q); if (x.b > peel) { m = max(m, x.r); if (part > 0) pm = max(pm, texture(P, q).r * x.r); } }
    vec3 c = vec3(pow(clamp(m * bright, 0., 1.), 1.9)); if (part > 0) c = mix(c, PART * 1.15, smoothstep(.1, .7, pm) * .75); o = vec4(max(c, bg), 1); return;
  }
  if (mode == 1) {                                             // see-through
    vec3 c = vec3(0); float A = 0.;
    for (float t = t0 + dt * j; t < t1 && A < .97; t += dt) {
      vec3 q = (ro + rd * t) / size + .5; vec4 x = texture(T, q); if (x.b < peel) continue; float m = part > 0 ? texture(P, q).r : 0.;
      if (part == 3 && m < .5) continue; float w = smoothstep(iso, iso + .22, x.g);
      vec3 g = vec3(texture(T, q + vec3(e.x, 0, 0)).g, texture(T, q + vec3(0, e.y, 0)).g, texture(T, q + vec3(0, 0, e.z)).g) - x.g; float gl = length(g);
      float al = w * (.0025 + min(gl * gl * 1.6, .085)) * (part == 2 ? .35 : 1.); vec3 k = mix(vec3(.62,.27,.20), vec3(1.,.93,.82), smoothstep(.15, .9, x.r));
      if (m > .5) { k = PART; al = max(al, .16); } vec3 n = gl > 1e-4 ? -g / gl : -rd; k *= .45 + .75 * abs(dot(n, L)); al = 1. - pow(1. - al, dt * 260.); c += (1. - A) * al * k * bright; A += (1. - A) * al;
    }
    o = vec4(c + bg * (1. - A), 1); return;
  }
  // solid
  vec3 acc = vec3(0); float keep = 1.; bool outer = part == 3; float last = -1., lp = -1.; bool first = true;
  for (float t = t0 + 1e-4; t < t1; t += dt) {
    vec3 q = (ro + rd * t) / size + .5; float f = outer ? -1. : field(q), p = part > 0 ? pf(q) : -1.;
    if (first) {                                               // where the block is cut open: show the scan itself
      first = false; vec4 x = texture(T, q); bool in3 = p > 0.;
      bvec3 whole = bvec3(lessThan(abs(q - lo), vec3(.004)) ) ; bool cut = (whole.x && lo.x > .001) || (whole.y && lo.y > .001) || (whole.z && lo.z > .001); whole = lessThan(abs(q - hi), vec3(.004)); cut = cut || (whole.x && hi.x < .999) || (whole.y && hi.y < .999) || (whole.z && hi.z < .999);
      if (part == 3 ? in3 : x.b > peel + .012 && (cut || f > 0.)) {
        vec3 c = vec3(pow(clamp(x.r * bright, 0., 1.), .9)) * .96 + .02; if (in3) c = mix(c, PART, .5);
        if (part == 2 && !in3) { acc += c * .30; keep *= .70; outer = true; f = -1.; } else { o = vec4(acc + keep * c, 1); return; }
      }
    }
    if (p > 0. && lp <= 0. && part != 1) {
      float a0 = t - dt, b0 = t; for (int i = 0; i < 6; i++) { float m = (a0 + b0) * .5; if (pf((ro + rd * m) / size + .5) > 0.) b0 = m; else a0 = m; }
      q = (ro + rd * b0) / size + .5; float x = texture(T, q - nrm(q, e, true) * e * .8).r; o = vec4(acc + keep * lit(PART * (.62 + .5 * x), nrm(q, e, true), rd, L) * mix(1., bright, .5), 1); return;
    }
    if (f > 0. && last <= 0.) {
      float a0 = t - dt, b0 = t; for (int i = 0; i < 6; i++) { float m = (a0 + b0) * .5; if (field((ro + rd * m) / size + .5) > 0.) b0 = m; else a0 = m; }
      q = (ro + rd * b0) / size + .5; vec3 n = nrm(q, e, false); vec4 x = texture(T, q - n * e); vec3 c = vec3(.93,.84,.76) * (.42 + .72 * smoothstep(.05, .95, x.r));
      if (part == 1 && pf(q - n * e * 1.5) > -.1) c = PART * (.6 + .5 * x.r);
      if (part == 2) { float r = pow(1. - abs(dot(n, rd)), 2.); acc += vec3(.62,.74,.86) * (.06 + .62 * r) * keep; keep *= 1. - (.08 + .5 * r); outer = true; }
      else { o = vec4(acc + keep * lit(c, n, rd, L) * mix(1., bright, .6), 1); return; }
    }
    last = f; lp = p;
  }
  o = vec4(acc + keep * bg, 1);
}`;

export class Renderer {
  constructor(canvas) {
    this.c = canvas; const g = this.g = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: "high-performance" });
    if (!g) throw new Error("This phone or browser can't draw 3D (WebGL 2 is missing)."); this.lost = false;
    canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); this.lost = true; }); canvas.addEventListener("webglcontextrestored", () => { this.lost = false; this.setup(); if (this.vol) { this.setVolume(this.vol); this.setPart(this.mask); } this.onback?.(); });
    this.setup();
  }
  setup() {
    const g = this.g, mk = (t, s) => { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(x)); return x; };
    const p = this.p = g.createProgram(); g.attachShader(p, mk(g.VERTEX_SHADER, VS)); g.attachShader(p, mk(g.FRAGMENT_SHADER, FS)); g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p)); g.useProgram(p);
    const b = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, b); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); const l = g.getAttribLocation(p, "p"); g.enableVertexAttribArray(l); g.vertexAttribPointer(l, 2, g.FLOAT, false, 0, 0);
    this.u = {}; for (let i = 0, n = g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i < n; i++) { const a = g.getActiveUniform(p, i); this.u[a.name] = g.getUniformLocation(p, a.name); }
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1); g.uniform1i(this.u.T, 0); g.uniform1i(this.u.P, 1); this.t = [g.createTexture(), g.createTexture()];
    this.t.forEach((t, i) => { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_3D, t); for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T, g.TEXTURE_WRAP_R]) g.texParameteri(g.TEXTURE_3D, k, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_3D, g.TEXTURE_MIN_FILTER, g.LINEAR); g.texParameteri(g.TEXTURE_3D, g.TEXTURE_MAG_FILTER, g.LINEAR); });
  }
  setVolume(v) { const g = this.g; this.vol = v; g.activeTexture(g.TEXTURE0); g.texImage3D(g.TEXTURE_3D, 0, g.RGBA8, v.nx, v.ny, v.nz, 0, g.RGBA, g.UNSIGNED_BYTE, v.tex); this.setPart(null); }
  setPart(m) { const g = this.g, d = m ? this.vol.part : [1, 1, 1]; this.mask = m; g.activeTexture(g.TEXTURE1); g.texImage3D(g.TEXTURE_3D, 0, g.R8, ...d, 0, g.RED, g.UNSIGNED_BYTE, m || new Uint8Array(1)); }
  clear() { this.vol = this.mask = null; const g = this.g; g.activeTexture(g.TEXTURE0); g.texImage3D(g.TEXTURE_3D, 0, g.RGBA8, 1, 1, 1, 0, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4)); }
  /* s: { rot (screen to block, column major), zoom, pan:[x,y], iso, peel, bright, mode, part, lo, hi, stretch, scale } */
  draw(s) {
    const g = this.g, v = this.vol, c = this.c; if (!v || this.lost) return; const W = Math.max(1, Math.round(c.clientWidth * s.scale)), H = Math.max(1, Math.round(c.clientHeight * s.scale)); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    g.viewport(0, 0, W, H); const u = this.u, m = Math.min(W, H), d = blockSize(v, s.stretch);
    g.uniformMatrix3fv(u.R, false, s.rot); g.uniform3fv(u.size, d); g.uniform3fv(u.lo, s.lo); g.uniform3fv(u.hi, s.hi); g.uniform3f(u.grid, v.nx, v.ny, v.nz); g.uniform2f(u.aspect, W / m, H / m); g.uniform2f(u.shift, -s.pan[0], -s.pan[1]);
    g.uniform1f(u.zoom, s.zoom); g.uniform1f(u.iso, s.iso / 255); g.uniform1f(u.peel, peelLevel(v, s.peel)); g.uniform1f(u.bright, s.bright); g.uniform1i(u.mode, s.mode); g.uniform1i(u.part, this.mask ? s.part : 0); g.uniform1i(u.steps, s.steps); g.drawArrays(g.TRIANGLES, 0, 3);
  }
}
export const blockSize = (v, st) => { const a = [v.nx, v.ny, v.nz * st], l = Math.hypot(...a) / 1.7; return a.map(x => x / l); };
export const peelLevel = (v, mm) => (mm > 0 ? mm + v.pad : v.pad * .25) / v.dmax;
