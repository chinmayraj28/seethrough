import { h } from '../core/dom';
import { things } from './objects';
import { rotation, Xray, type Drawn } from './xray';

const LOOP = things.reduce((a, t) => a + t.w, 0);
const homes: number[] = [];
things.reduce((x, t) => { homes.push(x + t.w / 2); return x + t.w; }, 0);
const wrap = (x: number) => ((x % LOOP) + LOOP) % LOOP;

/**
 * The conveyor belt. The canvas is decoration; every object also has a real
 * button on top of it, which is what gets clicked, focused and read aloud.
 */
export function belt(host: HTMLElement, open: (file: string) => void) {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let x: Xray;
  try { x = new Xray(canvas); } catch { host.classList.add('flat'); }
  const buttons = things.map((t) => h('button', { class: 'thing', onclick: () => { if (!dragged) open(t.file); } },
    h('span', null, h('b', null, t.file), `, ${t.label}`)));
  host.append(canvas, h('div', { class: 'things' }, ...buttons));
  if (host.classList.contains('flat')) return { run: (_: boolean) => {} };
  things.forEach((t) => x.add(t.parts()));

  let pos = 0.6, speed = 0, on = true, raf = 0, last = 0, clock = 0, dragged = false, down: { x: number; pos: number } | null = null;
  let px = 0, py = 0, tx = 0, ty = 0, target: number | null = null, w = 0, hgt = 0;
  const m = things.map(() => new Float32Array(9));

  const unit = () => Math.min(hgt / 5.6, Math.max(w / 10, hgt / 8.5));
  function frame(now: number) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    const hover = host.querySelector('.thing:is(:hover, :focus-visible)');
    const cruise = still.matches || down || hover ? 0 : 0.42;
    if (target !== null) {
      const gap = wrap(target - pos + LOOP / 2) - LOOP / 2;
      pos += gap * Math.min(1, dt * 7);
      if (Math.abs(gap) < 0.01) target = null;
      speed = 0;
    } else if (!down) {
      speed += (cruise - speed) * Math.min(1, dt * 3);
      pos += speed * dt;
    }
    if (!still.matches) clock += dt * (hover ? 0.35 : 1);
    tx += (px - tx) * Math.min(1, dt * 4);
    ty += (py - ty) * Math.min(1, dt * 4);
    paint();
    if (on && (!still.matches || target !== null || down)) next();
  }
  function paint() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    x.resize(Math.max(1, Math.round(w * dpr)), Math.max(1, Math.round(hgt * dpr)));
    const u = unit(), half = w / u / 2, list: Drawn[] = [];
    things.forEach((t, i) => {
      const cx = wrap(homes[i]! - pos + LOOP / 2) - LOOP / 2;
      const b = buttons[i]!;
      // Off the belt, but still there for the keyboard and screen readers.
      if (Math.abs(cx) > half + 3.6) { b.style.cssText = 'width:1px;height:1px;opacity:0'; return; }
      const s = Math.sin(clock * 0.31 + i * 1.7), q = Math.cos(clock * 0.23 + i * 2.3);
      rotation(t.tilt[0] + q * 0.16 - ty * 0.22, t.tilt[1] + s * 0.36 + tx * 0.3, t.tilt[2] + s * 0.03, m[i]);
      list.push({ turn: m[i]!, x: cx, y: t.y, scale: 1, thing: i });
      let l = 1e9, r = -1e9, top = -1e9, bot = 1e9;
      const hull = x.hull[i]!, k = m[i]!;
      for (let j = 0; j < hull.length; j += 3) {
        const X = k[0]! * hull[j]! + k[3]! * hull[j + 1]! + k[6]! * hull[j + 2]!, Y = k[1]! * hull[j]! + k[4]! * hull[j + 1]! + k[7]! * hull[j + 2]!;
        l = Math.min(l, X); r = Math.max(r, X); top = Math.max(top, Y); bot = Math.min(bot, Y);
      }
      const pad = 10;
      const top0 = hgt / 2 - (t.y + top) * u - pad;
      b.classList.toggle('low', top0 < 34);
      b.style.cssText = `width:${(r - l) * u + pad * 2}px;height:${(top - bot) * u + pad * 2}px;transform:translate(${w / 2 + (cx + l) * u - pad}px,${top0}px)`;
    });
    x.draw(list, u * dpr, document.documentElement.hasAttribute('data-invert'), dpr);
  }
  const next = () => { if (!raf) raf = requestAnimationFrame(frame); };

  new ResizeObserver(() => { w = host.clientWidth; hgt = host.clientHeight; paint(); next(); }).observe(host);
  new IntersectionObserver(([e]) => { on = e!.isIntersecting && !paused; if (on) next(); }).observe(host);
  let paused = false;
  window.addEventListener('themechange', () => paint());
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') { px = (e.clientX / innerWidth) * 2 - 1; py = (e.clientY / innerHeight) * 2 - 1; }
    if (!down) return;
    if (Math.abs(e.clientX - down.x) > 6) dragged = true;
    const to = down.pos - (e.clientX - down.x) / unit();
    speed = (to - pos) * 40;
    pos = to;
    next();
  });
  host.addEventListener('pointerdown', (e) => { if (e.button) return; down = { x: e.clientX, pos }; dragged = false; target = null; });
  const up = () => { if (!down) return; down = null; speed = Math.max(-9, Math.min(9, speed)); next(); };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  buttons.forEach((b, i) => b.addEventListener('focus', () => { if (b.matches(':focus-visible')) { dragged = false; target = homes[i]!; next(); } }));
  canvas.addEventListener('webglcontextlost', () => host.classList.add('flat'));
  return { run: (v: boolean) => { paused = !v; on = v; if (v) next(); } };
}
