// A small X-ray renderer. Each solid adds the distance between its front and
// back faces to a floating point buffer, one channel per material. A second
// pass turns those thicknesses into the colours a baggage scanner uses.
import type { Part } from './objects';

const VERT = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec2 m;
uniform mat3 turn; uniform vec3 at; uniform vec2 view;
out float z; flat out vec2 mat;
void main(){ vec3 q = turn * p; z = q.z; mat = m; gl_Position = vec4((q.xy * at.z + at.xy) * view, 0., 1.); }`;
const THICK = `#version 300 es
precision highp float; in float z; flat in vec2 mat; out vec4 o;
void main(){ float t = (gl_FrontFacing ? z : -z) * mat.y; o = vec4(mat.x < .5 ? t : 0., mat.x > .5 && mat.x < 1.5 ? t : 0., mat.x > 1.5 ? t : 0., 1.); }`;
const FULL = `#version 300 es
void main(){ gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1., 0., 1.); }`;
const PAINT = `#version 300 es
precision highp float; uniform sampler2D s; uniform bool dark; uniform float px; out vec4 o;
vec3 at(vec2 d){ return max(texelFetch(s, clamp(ivec2(gl_FragCoord.xy + d), ivec2(0), textureSize(s, 0) - 1), 0).rgb, 0.); }
float noise(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  vec3 t = at(vec2(0));
  // detectors sharpen edges
  float r = 1.6 * px;
  vec3 soft = (at(vec2(r, 0)) + at(vec2(-r, 0)) + at(vec2(0, r)) + at(vec2(0, -r))) * .25;
  t = max(t + (t - soft) * .9, 0.);
  // thick material saturates
  t = t / (1. + t * vec3(.16, .14, .1));
  float grain = noise(gl_FragCoord.xy) - .5;
  t *= 1. + grain * .05 + (noise(vec2(floor(gl_FragCoord.x / px), 3.)) - .5) * .035;
  vec3 c;
  if (dark) c = 1. - exp(-(t.r * vec3(1.55, .62, .07) + t.g * vec3(.2, 1.05, .34) + t.b * vec3(.3, .95, 2.9)) * 1.45);
  else c = exp(-(t.r * vec3(.13, .72, 2.5) + t.g * vec3(1.55, .42, 1.3) + t.b * vec3(3.5, 1.75, .56)));
  o = vec4(c + grain / 255., 1.);
}`;

export interface Drawn { turn: Float32Array; x: number; y: number; scale: number; thing: number }

export class Xray {
  private gl: WebGL2RenderingContext;
  private thick: WebGLProgram;
  private paint: WebGLProgram;
  private vao: { v: WebGLVertexArrayObject; n: number }[] = [];
  private ms: WebGLFramebuffer | null = null;
  private fb: WebGLFramebuffer | null = null;
  private tex: WebGLTexture | null = null;
  private rb: WebGLRenderbuffer | null = null;
  private samples = 0;
  /** A few hundred corners per solid, enough to find its outline on screen. */
  readonly hull: Float32Array[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) throw new Error('no float targets');
    this.gl = gl;
    this.samples = Math.min(4, (gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array | null)?.[0] ?? 0);
    this.thick = this.program(VERT, THICK);
    this.paint = this.program(FULL, PAINT);
  }

  private program(v: string, f: string) {
    const { gl } = this;
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'shader');
    return p;
  }

  add(parts: Part[]) {
    const { gl } = this;
    const n = parts.reduce((a, p) => a + p.tri.length / 3, 0);
    const data = new Float32Array(n * 5);
    let i = 0;
    for (const p of parts) for (let k = 0; k < p.tri.length; k += 3) { data.set([p.tri[k]!, p.tri[k + 1]!, p.tri[k + 2]!, p.mat, p.d], i); i += 5; }
    const v = gl.createVertexArray()!;
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    this.vao.push({ v, n });
    // Keep the corner that reaches furthest in each of many directions.
    const dirs = 160, best = new Float32Array(dirs).fill(-1e9), pick = new Float32Array(dirs * 3);
    for (let q = 0; q < dirs; q++) {
      const y = 1 - (2 * (q + 0.5)) / dirs, r = Math.sqrt(1 - y * y), a = q * 2.399963;
      const x = r * Math.cos(a), z = r * Math.sin(a);
      for (let k = 0; k < data.length; k += 5) { const d = data[k]! * x + data[k + 1]! * y + data[k + 2]! * z; if (d > best[q]!) { best[q] = d; pick.set(data.subarray(k, k + 3), q * 3); } }
    }
    this.hull.push(pick);
  }

  resize(w: number, h: number) {
    const { gl, canvas } = this;
    if (canvas.width === w && canvas.height === h && this.fb) return;
    canvas.width = w;
    canvas.height = h;
    gl.deleteTexture(this.tex); gl.deleteFramebuffer(this.fb); gl.deleteFramebuffer(this.ms); gl.deleteRenderbuffer(this.rb);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    this.rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.rb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.RGBA16F, w, h);
    this.ms = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ms);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.rb);
  }

  /** `unit` is how many device pixels one unit of length covers. */
  draw(list: Drawn[], unit: number, dark: boolean, dpr: number) {
    const { gl, canvas: { width: w, height: h } } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ms);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.thick);
    gl.uniform2f(gl.getUniformLocation(this.thick, 'view'), (2 * unit) / w, (2 * unit) / h);
    const turn = gl.getUniformLocation(this.thick, 'turn'), at = gl.getUniformLocation(this.thick, 'at');
    for (const d of list) {
      const m = this.vao[d.thing]!;
      gl.uniformMatrix3fv(turn, false, d.turn);
      gl.uniform3f(at, d.x, d.y, d.scale);
      gl.bindVertexArray(m.v);
      gl.drawArrays(gl.TRIANGLES, 0, m.n);
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.ms);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fb);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND);
    gl.useProgram(this.paint);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(gl.getUniformLocation(this.paint, 'dark'), dark ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(this.paint, 'px'), dpr);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

/** Column-major rotation: tilt, then turn, then roll. */
export function rotation(x: number, y: number, z: number, out = new Float32Array(9)): Float32Array {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  out.set([e * c, f * c, -d, e * d * b - f * a, f * d * b + e * a, c * b, e * d * a + f * b, f * d * a - e * b, c * a]);
  return out;
}
