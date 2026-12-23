import {
  AddEquation, Box3, Color, CustomBlending, DirectionalLight, DoubleSide, Group, HalfFloatType, HemisphereLight, Matrix4, Mesh,
  MeshStandardMaterial, NearestFilter, NeutralToneMapping, OneFactor, OneMinusSrcColorFactor, PerspectiveCamera, PlaneGeometry, PMREMGenerator,
  Scene, ShaderMaterial, SrcColorFactor, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget, ZeroFactor,
  type BufferGeometry, type InstancedMesh, type Material, type Object3D, type Texture,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Ctx } from '../../frame/contract';
import { note } from '../../frame/kit';
import { h } from '../../core/dom';
import { quiet } from './space-quiet';
import { calm, cssVar, len, nice, spaceUi, toggle, type SpaceUi, type Unit } from './space-ui';

/*
 * The scan look. Surfaces do not have a colour here, they have a density.
 * Every surface adds its density to an off-screen float target, one channel for
 * each of the scanner's three materials and one for ink lines. Adding needs no
 * sorting, so overlaps are always right. A last pass turns density into colour:
 * multiplied onto light paper, screened onto a dark one.
 *
 * Density is shell + volume. The shell is a thin skin seen at an angle, so it
 * thickens to 1 / cos at the rim. For closed meshes the volume is the real
 * path length through the solid: back faces add their distance, front faces
 * take theirs away, and what is left is what the ray went through.
 */

export type Tone = 'orange' | 'green' | 'blue' | 'ink';
const CHANNEL: Record<Tone, [number, number, number, number]> = { orange: [1, 0, 0, 0], green: [0, 1, 0, 0], blue: [0, 0, 1, 0], ink: [0, 0, 0, 1] };
const SCAN = 1; // layer of objects drawn into the density target

const surfaceVert = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
varying vec3 vN;
varying vec3 vV;
void main() {
  #include <beginnormal_vertex>
  #include <morphinstance_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vN = transformedNormal;
  vV = -mvPosition.xyz;
}`;
const surfaceFrag = /* glsl */ `
uniform vec4 uTone;
uniform float uShell;
uniform float uVolume;
uniform float uRadius;
uniform float uBias;
uniform float uExposure;
varying vec3 vN;
varying vec3 vV;
void main() {
  float d = length(vV);
  vec3 n = dot(vN, vN) > 1e-10 ? normalize(vN) : normalize(cross(dFdx(vV), dFdy(vV)));
  float c = abs(dot(n, vV / d));
  float shell = uShell * uExposure / (c + 0.11);
  float path = uVolume * (gl_FrontFacing ? -1.0 : 1.0) * (d - uBias) / uRadius;
  gl_FragColor = uTone * (shell + path);
}`;
const lineVert = /* glsl */ `
void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const lineFrag = /* glsl */ `
uniform vec4 uTone;
uniform float uGain;
void main() { gl_FragColor = uTone * uGain; }`;

const developVert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const developFrag = /* glsl */ `
uniform sampler2D tDensity;
uniform vec3 uOrange;
uniform vec3 uGreen;
uniform vec3 uBlue;
uniform vec3 uInk;
uniform float uDark;
uniform float uSweep;
uniform vec2 uTap;
varying vec2 vUv;
// Thin material takes the tint, thick material goes on to dark (or to white when inverted).
vec3 stain(vec3 token, float d) {
  d = max(d, 0.0);
  float tint = 1.0 - exp(-1.55 * d);
  if (uDark > 0.5) return 1.0 - mix(token * tint, vec3(1.0), 1.0 - exp(-0.1 * d));
  return mix(vec3(1.0), token, tint) * exp(-0.2 * d);
}
vec3 seen(vec2 at) {
  vec4 d = texture2D(tDensity, at);
  float edge = uSweep * 1.2 - 0.1;
  d *= 1.0 - smoothstep(edge - 0.06, edge, vUv.x);
  vec3 t = stain(uOrange, d.r) * stain(uGreen, d.g) * stain(uBlue, d.b);
  float ink = 1.0 - exp(-max(d.a, 0.0));
  t *= uDark > 0.5 ? 1.0 - uInk * ink : mix(vec3(1.0), uInk, ink);
  return t;
}
void main() {
  // Rims are dense, so averaging density leaves hard steps. Averaging the finished colour does not.
  vec3 t = 0.25 * (seen(vUv + uTap) + seen(vUv - uTap) + seen(vUv + vec2(uTap.x, -uTap.y)) + seen(vUv + vec2(-uTap.x, uTap.y)));
  gl_FragColor = vec4(uDark > 0.5 ? 1.0 - t : t, 1.0);
}`;

const gridVert = /* glsl */ `
varying vec2 vP;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const gridFrag = /* glsl */ `
uniform vec3 uLine;
uniform float uStep;
uniform float uReach;
varying vec2 vP;
float lines(vec2 p) {
  vec2 w = fwidth(p);
  vec2 g = abs(fract(p - 0.5) - 0.5) / max(w, vec2(1e-6));
  // Fade lines out where they would be closer than a few pixels.
  float far = 1.0 - smoothstep(0.12, 0.4, max(w.x, w.y));
  return (1.0 - min(min(g.x, g.y), 1.0)) * far;
}
void main() {
  float fade = 1.0 - smoothstep(0.35, 1.0, length(vP) / uReach);
  float a = max(lines(vP / uStep) * 0.55, lines(vP / (uStep * 5.0))) * fade;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uLine, a);
}`;

export interface StageOptions {
  label?: string;
  unit?: Unit;
  grid?: boolean;
  /** Buttons for the scan look and for wireframe. */
  scan?: boolean;
  wire?: boolean;
}

export interface SurfaceLook {
  tone: Tone;
  /** 1 when faces point outwards on a closed mesh, -1 when inwards, 0 when it is not closed. */
  closed?: -1 | 0 | 1;
}

export interface Stage {
  ui: SpaceUi;
  scene: Scene;
  camera: PerspectiveCamera;
  controls: OrbitControls;
  renderer: WebGLRenderer;
  /** Put objects here. */
  content: Group;
  scanning: boolean;
  /** Draw again soon. Cheap to call often. */
  invalidate(): void;
  /** Called before every frame. Return true to keep going. */
  onFrame(fn: (seconds: number) => boolean | void): void;
  /** Called now, and again when the colours change. */
  onTheme(fn: () => void): void;
  /** Measures the content, sets it on the floor and looks at it. Returns the box before it was moved, y up. */
  place(opts?: { box?: Box3; keepView?: boolean }): Box3;
  fit(): void;
  setUp(up: 'y' | 'z'): void;
  /** Gives a mesh its scan material. One look, or one for each of its material slots. */
  scanSurface(mesh: Mesh, look: SurfaceLook | SurfaceLook[]): void;
  /** Lines drawn as density. `length` is their total length, used to set the exposure. */
  scanLine(tone: Tone, length: number, strength?: number): ShaderMaterial;
  scanLines(obj: Object3D, material: ShaderMaterial): void;
  /** Total surface area, so that complicated models are not simply black. */
  setArea(area: number): void;
  setScan(on: boolean): void;
  setWire(on: boolean): void;
}

/** Builds the 3D view, or shows a message and returns null when the browser has no WebGL. */
export async function createStage(ctx: Ctx, opts: StageOptions = {}): Promise<Stage | null> {
  const { signal } = ctx;
  let renderer: WebGLRenderer;
  try {
    renderer = (await quiet(() => new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' }))).value;
  } catch {
    ctx.root.replaceChildren(note('3D needs WebGL', 'This browser has WebGL turned off or does not support it, so the model cannot be drawn. Its details are still listed.'));
    return null;
  }
  const ui = spaceUi(ctx.root, `${opts.label ?? '3D view'}. Arrow keys turn it, Shift and arrows move it, plus and minus zoom, 0 fits it to the window.`);
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  ui.view.prepend(canvas);

  const gl = renderer.getContext();
  const canScan = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1, 0.1, 1000);
  const content = new Group();
  const pivot = new Group();
  pivot.add(content);
  scene.add(pivot, camera);
  const sky = new HemisphereLight(0xffffff, 0x8a979e, 1.15);
  const key = new DirectionalLight(0xffffff, 1.9);
  key.position.set(-0.6, 1, 1.4);
  camera.add(key, key.target);
  key.target.position.set(0, 0, -1);
  scene.add(sky);
  renderer.toneMapping = NeutralToneMapping;

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = !calm();
  controls.dampingFactor = 0.12;
  controls.zoomToCursor = true;
  controls.screenSpacePanning = true;

  // ---- grid
  const gridMat = new ShaderMaterial({ vertexShader: gridVert, fragmentShader: gridFrag, transparent: true, depthWrite: false, side: DoubleSide,
    uniforms: { uLine: { value: new Color() }, uStep: { value: 1 }, uReach: { value: 10 } } });
  const grid = new Mesh(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2), gridMat);
  grid.frustumCulled = false;
  grid.renderOrder = -1;
  grid.visible = opts.grid !== false;
  scene.add(grid);

  // ---- density target and the pass that develops it
  const size = new Vector2();
  const density = new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false, samples: 4, minFilter: NearestFilter, magFilter: NearestFilter });
  const develop = new ShaderMaterial({ vertexShader: developVert, fragmentShader: developFrag, depthTest: false, depthWrite: false, transparent: true,
    blending: CustomBlending, blendEquation: AddEquation,
    uniforms: { tDensity: { value: density.texture }, uOrange: { value: new Vector3() }, uGreen: { value: new Vector3() }, uBlue: { value: new Vector3() }, uInk: { value: new Vector3() }, uDark: { value: 0 }, uSweep: { value: 1 }, uTap: { value: new Vector2() } } });
  const quad = new FullScreenQuad(develop);
  const shared = { uRadius: { value: 1 }, uBias: { value: 0 }, uExposure: { value: 1 } };
  const additive = { transparent: true, depthTest: false, depthWrite: false, side: DoubleSide, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor } as const;
  const surfaces = new Map<string, ShaderMaterial>();
  const surface = ({ tone, closed = 0 }: SurfaceLook) => {
    const id = `${tone}${closed}`;
    let m = surfaces.get(id);
    if (!m) {
      m = new ShaderMaterial({ ...additive, vertexShader: surfaceVert, fragmentShader: surfaceFrag,
        uniforms: { ...shared, uTone: { value: new Vector4(...CHANNEL[tone]) }, uShell: { value: closed ? 0.095 : 0.2 }, uVolume: { value: closed * 0.62 } } });
      m.userData.volume = closed * 0.62;
      surfaces.set(id, m);
    }
    return m;
  };
  const lineMats: { m: ShaderMaterial; length: number; strength: number }[] = [];

  // ---- state
  let radius = 1;
  const boxSize = new Vector3(1, 1, 1);
  const centre = new Vector3();
  /** Some points of the model, so that it can fill the picture. */
  let hull: Vector3[] = [];
  const paper = new Color();
  let dead = false;
  let queued = 0;
  let last = 0;
  let sweep = 1;
  let sweepT = 0;
  let area = 0;
  let wire = false;
  let ready = false;
  const frames: ((s: number) => boolean | void)[] = [];
  const themes: (() => void)[] = [];
  let env: Texture | null = null;

  const paint = () => {
    const token = (name: string, v: Vector3) => { const c = new Color(cssVar(name)).convertLinearToSRGB(); v.set(c.r, c.g, c.b); };
    const dark = document.documentElement.hasAttribute('data-invert');
    const u = develop.uniforms;
    token('--orange', u.uOrange!.value);
    token('--green', u.uGreen!.value);
    token('--blue', u.uBlue!.value);
    token('--ink', u.uInk!.value);
    u.uDark!.value = dark ? 1 : 0;
    develop.blendSrc = dark ? OneFactor : ZeroFactor;
    develop.blendDst = dark ? OneMinusSrcColorFactor : SrcColorFactor;
    paper.set(cssVar('--paper'));
    renderer.setClearColor(paper, 1);
    (gridMat.uniforms.uLine!.value as Color).set(cssVar('--line')).convertLinearToSRGB();
    for (const f of themes) f();
  };

  const lens = () => {
    const d = camera.position.distanceTo(centre);
    camera.near = Math.max(d - radius * 1.6, radius * 0.002);
    camera.far = d + radius * 14;
    camera.updateProjectionMatrix();
    shared.uRadius.value = radius;
    shared.uBias.value = Math.max(0, d - radius);
    // How many surfaces a ray meets on average. A sphere is 2.
    const layers = area > 0 ? area / (2 * Math.PI * radius * radius) : 2;
    shared.uExposure.value = Math.min(1.25, (2.2 / Math.max(layers, 0.2)) ** 0.55);
    const pixel = (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(camera.position.distanceTo(controls.target), radius * 0.05)) / Math.max(1, size.y);
    const disc = Math.PI * radius * radius * 0.45;
    for (const l of lineMats) l.m.uniforms.uGain!.value = Math.min(1.1, Math.max(0.012, (l.strength * disc) / Math.max(1e-9, l.length * pixel)));
  };

  // Slow graphics get a coarser picture while something moves, and the full one when it stops.
  let scale = 1;
  let slow = 0;
  let idle = 0;
  const resize = () => {
    const w = ui.view.clientWidth, ht = ui.view.clientHeight;
    if (!w || !ht) return;
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1) * scale);
    renderer.setSize(w, ht, false);
    renderer.getDrawingBufferSize(size);
    const fine = renderer.getPixelRatio() < 1.5 && scale === 1 ? 2 : 1;
    const samples = size.x * size.y * fine * fine > 5_000_000 ? 2 : 4;
    (develop.uniforms.uTap!.value as Vector2).set(fine === 2 ? 0.25 / size.x : 0, fine === 2 ? 0.25 / size.y : 0);
    if (density.samples !== samples) { density.dispose(); density.samples = samples; }
    density.setSize(size.x * fine, size.y * fine);
    camera.aspect = w / ht;
    camera.updateProjectionMatrix();
  };
  const pace = (dt: number) => {
    if (dt > 0) slow = dt > 0.055 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 5 && scale === 1) { scale = 0.5; slow = 0; resize(); }
    clearTimeout(idle);
    if (scale < 1) idle = window.setTimeout(() => { scale = 1; resize(); stage.invalidate(); }, 220);
  };

  const draw = () => {
    lens();
    renderer.setRenderTarget(null);
    renderer.autoClear = true;
    camera.layers.set(0);
    renderer.render(scene, camera);
    if (!stage.scanning) return;
    renderer.setRenderTarget(density);
    renderer.setClearColor(0, 0);
    renderer.clear();
    renderer.autoClear = false;
    camera.layers.set(SCAN);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(paper, 1);
    develop.uniforms.uSweep!.value = sweep >= 1 ? 1 : 1 - (1 - sweep) ** 2;
    quad.render(renderer);
    renderer.autoClear = true;
  };
  const frame = (t: number) => {
    queued = 0;
    if (dead || !ready) return;
    const dt = last && t - last < 1000 ? (t - last) / 1000 : 0;
    last = t;
    let more = false;
    if (sweep < 1) {
      sweepT ||= t;
      sweep = Math.min(1, (t - sweepT) / 650);
      more = true;
    }
    for (const f of frames) if (f(dt)) more = true;
    if (controls.update()) more = true;
    pace(dt);
    draw();
    if (more) stage.invalidate();
    else last = 0;
  };

  const list = (m: Material | Material[]) => (Array.isArray(m) ? m : [m]);
  const solids = (fn: (m: Material) => void) => content.traverse((o) => {
    const m = (o.userData.solid ?? (o as Mesh).material) as Material | Material[] | undefined;
    if (m) for (const x of list(m)) fn(x);
  });
  const ensureEnv = async () => {
    let metal = false;
    solids((x) => { if (x instanceof MeshStandardMaterial && x.metalness > 0.25) metal = true; });
    if (!metal || env) return;
    const { RoomEnvironment } = await import('three/examples/jsm/environments/RoomEnvironment.js');
    if (dead || env) return;
    const pm = new PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    env = pm.fromScene(room, 0.04).texture;
    room.dispose();
    pm.dispose();
    scene.environment = env;
    scene.environmentIntensity = 0.55;
    stage.invalidate();
  };

  let scanButton: HTMLButtonElement | null = null;
  const stage: Stage = {
    ui, scene, camera, controls, renderer, content, scanning: false,
    invalidate() { if (!queued && !dead) queued = requestAnimationFrame(frame); },
    onFrame(fn) { frames.push(fn); },
    onTheme(fn) { themes.push(fn); fn(); },
    place(o = {}) {
      pivot.position.set(0, 0, 0);
      pivot.updateMatrixWorld(true);
      const box = o.box ? o.box.clone().applyMatrix4(pivot.matrixWorld) : new Box3().setFromObject(content);
      if (box.isEmpty() || ![...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite)) throw new Error('There is nothing to draw in this file, or its coordinates are damaged.');
      box.getSize(boxSize);
      const c = box.getCenter(new Vector3());
      pivot.position.set(-c.x, -box.min.y, -c.z);
      pivot.updateMatrixWorld(true);
      radius = Math.max(boxSize.length() / 2, 1e-6);
      hull = [];
      if (!o.box) content.traverse((x) => {
        const m = x as Mesh & { isSkinnedMesh?: boolean; isInstancedMesh?: boolean };
        const pos = m.geometry?.getAttribute('position');
        if (!pos || !hull) return;
        if (m.isSkinnedMesh || hull.length > 60_000) { hull = null as never; return; }
        if (m.isInstancedMesh) {
          // The middle of every copy, pushed outwards by its size.
          const im = x as unknown as InstancedMesh;
          const t = new Matrix4();
          for (let i = 0; i < im.count; i += Math.max(1, Math.floor(im.count / 2000))) {
            im.getMatrixAt(i, t);
            const at = new Vector3().setFromMatrixPosition(t);
            const r = t.getMaxScaleOnAxis();
            for (const s of [-r, r]) for (const k of [0, 1, 2]) hull.push(at.clone().setComponent(k, at.getComponent(k) + s).applyMatrix4(m.matrixWorld));
          }
          return;
        }
        const step = Math.max(1, Math.floor(pos.count / 3000));
        for (let i = 0; i < pos.count; i += step) hull.push(new Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
      });
      if (!hull?.length) hull = Array.from({ length: 8 }, (_, i) => new Vector3((i & 1 ? 0.5 : -0.5) * boxSize.x, i & 2 ? boxSize.y : 0, (i & 4 ? 0.5 : -0.5) * boxSize.z));
      centre.set(0, boxSize.y / 2, 0);
      const step = nice(Math.max(boxSize.x, boxSize.z, boxSize.y * 0.6) / 9);
      const reach = Math.max(radius * 2.6, step * 6);
      gridMat.uniforms.uStep!.value = step;
      gridMat.uniforms.uReach!.value = reach;
      grid.scale.set(reach, 1, reach);
      grid.position.y = -radius * 0.004;
      ui.legend.textContent = grid.visible ? `Grid ${len(step, opts.unit ?? '')}${opts.unit ? '' : step === 1 ? ' unit' : ' units'}` : '';
      controls.minDistance = radius * 0.02;
      controls.maxDistance = radius * 12;
      if (!o.keepView) stage.fit();
      ready = true;
      stage.invalidate();
      return box;
    },
    fit() {
      resize();
      const dir = new Vector3(-0.62, 0.5, 1).normalize();
      controls.target.copy(centre);
      camera.position.copy(centre).addScaledVector(dir, radius * 3);
      camera.lookAt(centre);
      camera.updateMatrixWorld(true);
      // The exact distance at which every point is inside the picture.
      const inv = camera.matrixWorldInverse;
      const tv = Math.tan((camera.fov * Math.PI) / 360) * 0.8;
      const th = tv * camera.aspect;
      const p = new Vector3();
      let need = 0;
      for (const v of hull) {
        p.copy(v).applyMatrix4(inv);
        const off = p.z + radius * 3;
        need = Math.max(need, Math.abs(p.x) / th + off, Math.abs(p.y) / tv + off);
      }
      camera.position.copy(centre).addScaledVector(dir, Math.max(need, radius * 0.1));
      controls.update();
      stage.invalidate();
    },
    setUp(up) { pivot.rotation.x = up === 'z' ? -Math.PI / 2 : 0; },
    scanSurface(mesh, look) {
      mesh.userData.solid ??= mesh.material;
      mesh.userData.scan = Array.isArray(look) ? look.map(surface) : surface(look);
      if (stage.scanning) { mesh.material = mesh.userData.scan; mesh.layers.set(SCAN); }
    },
    scanLine(tone, length, strength = 1) {
      const m = new ShaderMaterial({ ...additive, vertexShader: lineVert, fragmentShader: lineFrag, uniforms: { uTone: { value: new Vector4(...CHANNEL[tone]) }, uGain: { value: 1 } } });
      lineMats.push({ m, length, strength });
      return m;
    },
    scanLines(obj, material) {
      const o = obj as Mesh;
      o.userData.solid = o.material;
      o.userData.scan = material;
      if (stage.scanning) { o.material = material; o.layers.set(SCAN); }
    },
    setArea(a) { area = a; },
    setScan(on) {
      const starts = !stage.scanning && on && canScan;
      stage.scanning = on && canScan;
      scanButton?.setAttribute('aria-pressed', String(stage.scanning));
      content.traverse((o) => {
        if (!o.userData.scan) return;
        (o as Mesh).material = stage.scanning ? o.userData.scan : o.userData.solid;
        o.layers.set(stage.scanning ? SCAN : 0);
      });
      if (starts && !calm()) { sweep = 0; sweepT = 0; }
      if (!stage.scanning) void ensureEnv();
      stage.setWire(wire);
    },
    setWire(on) {
      wire = on;
      for (const m of surfaces.values()) {
        m.wireframe = on;
        m.uniforms.uVolume!.value = on ? 0 : m.userData.volume;
        m.uniforms.uShell!.value = on ? 0.1 : m.userData.volume ? 0.095 : 0.2;
      }
      solids((x) => { if ('wireframe' in x) (x as MeshStandardMaterial).wireframe = on; });
      stage.invalidate();
    },
  };

  // ---- controls
  ui.tools.append(h('button', { class: 'btn', title: 'Show all of it again', onclick: () => stage.fit() }, 'Fit'));
  if (opts.scan && canScan) {
    scanButton = toggle('Scan', false, (on) => stage.setScan(on));
    scanButton.title = 'See through it, denser where there is more material';
    ui.tools.append(scanButton);
  }
  if (opts.wire !== false) ui.tools.append(toggle('Wireframe', false, (on) => stage.setWire(on)));

  controls.addEventListener('change', () => stage.invalidate());
  ui.view.addEventListener('pointerdown', () => ui.view.focus({ preventScroll: true }), { capture: true });
  ui.view.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const a = Math.PI / 24, p = 50;
    const go: Record<string, () => void> = {
      ArrowLeft: () => (e.shiftKey ? controls.pan(p, 0) : controls.rotateLeft(-a)),
      ArrowRight: () => (e.shiftKey ? controls.pan(-p, 0) : controls.rotateLeft(a)),
      ArrowUp: () => (e.shiftKey ? controls.pan(0, p) : controls.rotateUp(-a)),
      ArrowDown: () => (e.shiftKey ? controls.pan(0, -p) : controls.rotateUp(a)),
      '+': () => controls.dollyIn(1.2), '=': () => controls.dollyIn(1.2), '-': () => controls.dollyOut(1.2),
      '0': () => stage.fit(), Home: () => stage.fit(),
    };
    if (!go[e.key]) return;
    e.preventDefault();
    go[e.key]!();
    controls.update();
    stage.invalidate();
  });
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => stage.invalidate());
  const ro = new ResizeObserver(() => {
    if (dead || !ui.view.clientWidth || !ui.view.clientHeight) return;
    resize();
    if (ready) draw();
  });
  ro.observe(ui.view);
  window.addEventListener('themechange', () => { paint(); stage.invalidate(); }, { signal });
  paint();

  signal.addEventListener('abort', () => {
    dead = true;
    cancelAnimationFrame(queued);
    clearTimeout(idle);
    ro.disconnect();
    controls.dispose();
    clearObject(scene);
    for (const m of surfaces.values()) m.dispose();
    for (const l of lineMats) l.m.dispose();
    env?.dispose();
    density.dispose();
    quad.dispose();
    develop.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  });
  return stage;
}

/** Frees geometry, materials and textures below an object. */
export function clearObject(root: Object3D) {
  const mats = new Set<Material>();
  root.traverse((o) => {
    const m = o as Mesh;
    (m.geometry as BufferGeometry | undefined)?.dispose();
    for (const x of [m.material, o.userData.solid, o.userData.scan]) if (x) for (const y of Array.isArray(x) ? x : [x]) mats.add(y);
    if ('dispose' in o && typeof o.dispose === 'function' && o !== root) (o.dispose as () => void)();
  });
  for (const m of mats) {
    for (const v of Object.values(m)) if (v && typeof v === 'object' && (v as Texture).isTexture) {
      const img = (v as Texture).image as { close?: () => void } | undefined;
      if (typeof img?.close === 'function') img.close();
      (v as Texture).dispose();
    }
    m.dispose();
  }
}
