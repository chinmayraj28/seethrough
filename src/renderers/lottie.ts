import type { Renderer } from '../frame/contract';
import { MB, startsWith } from '../core/bytes';
import { h } from '../core/dom';
import { defuse, type Lottie } from './lib/media-lottie';
import { openZip } from './lib/unpack';
import { button, choice, layout, place, Plain, sentence, slider, span } from './lib/media-ui';

interface Item { totalFrames: number; currentFrame: number; isPaused: boolean; play(): void; pause(): void; destroy(): void; goToAndStop(f: number, isFrame: boolean): void; setSpeed(n: number): void; setSubframe(on: boolean): void; loop: boolean; addEventListener(e: string, f: () => void): void }

const render: Renderer = async (ctx) => {
  const head = new Uint8Array(await ctx.file.slice(0, 4).arrayBuffer());
  const all: { name: string; read: () => Promise<Lottie> }[] = [];
  if (startsWith(head, 'PK')) {
    const zip = await openZip(ctx.file);
    const get = async (p: RegExp) => { const e = zip.entries.find((x) => p.test(x.path)); return e && e.size < 64 * MB ? e.read() : null; };
    const images = async (a: Lottie) => {
      for (const x of a.assets ?? []) {
        if (typeof x?.p !== 'string' || x.p.startsWith('data:')) continue;
        const file = x.p.split('/').at(-1)!;
        const e = zip.entries.find((y) => /^(images|i|audio|u)\//.test(y.path) && y.path.endsWith(`/${file}`));
        if (!e || e.size > 32 * MB) continue;
        const type = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', gif: 'gif', svg: 'svg+xml' }[file.split('.').at(-1)!.toLowerCase()];
        if (!type) continue;
        const b = await e.read();
        let s = '';
        for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
        x.p = `data:image/${type};base64,${btoa(s)}`; x.u = ''; x.e = 1;
      }
      return a;
    };
    const m = await get(/^manifest\.json$/);
    try { const j = JSON.parse(new TextDecoder().decode(m ?? new Uint8Array())); ctx.facts([['Made with', typeof j.generator === 'string' ? j.generator : ''], ['By', typeof j.author === 'string' ? j.author : '']]); } catch { /* optional */ }
    for (const e of zip.entries.filter((x) => /^(animations|a)\/[^/]+\.json$/.test(x.path)).slice(0, 200))
      all.push({ name: e.path.replace(/^.*\/|\.json$/g, ''), read: async () => images(JSON.parse(new TextDecoder().decode(await e.read()))) });
    if (!all.length) throw new Plain('This Lottie package holds no animation.');
  } else all.push({ name: ctx.name, read: async () => JSON.parse(await ctx.text(128 * MB)) });

  const { default: lottie } = await import('lottie-web/build/player/lottie_light.js') as unknown as { default: { loadAnimation(o: object): Item; setLocationHref(s: string): void } };
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let item: Item | null = null, speed = 1, loop = true, held = false;
  ctx.signal.addEventListener('abort', () => item?.destroy());

  const open = async (i: number) => {
    let data: Lottie;
    try { data = await all[i]!.read(); } catch (e) { throw sentence(e, 'This animation is not valid JSON. It is cut off or damaged.'); }
    const seen = defuse(data);
    if (seen.expressions) ctx.finding('info', `The animation contains ${seen.expressions === 1 ? 'a small program that steers it. It' : `${seen.expressions} small programs that steer it. They`} did not run, so parts may stand still.`);
    if (seen.remote.length) ctx.finding('warn', `The animation points to files on ${seen.remote.slice(0, 4).join(', ')}. They were not loaded.`);
    if (seen.missing) ctx.finding('info', `${seen.missing === 1 ? 'One picture is' : `${seen.missing} pictures are`} kept outside this file, so ${seen.missing === 1 ? 'it is' : 'they are'} missing here.`);
    const w = data.w!, ht = data.h!, frames = data.op! - data.ip!;
    ctx.facts([['Dimensions', `${w} × ${ht}`], ['Length', `${span(frames / data.fr!)}, ${Math.round(frames)} frames`], ['Speed', `${Number(data.fr!.toFixed(2))} frames per second`], ['Layers', seen.layers.toLocaleString('en')], ['Title', typeof data.nm === 'string' ? data.nm : ''], ['Version', typeof data.v === 'string' ? data.v : ''], ['Fonts', seen.fonts.join(', ')]]);
    item?.destroy();
    const stage = h('div');
    place(body, stage, w, ht, ctx.signal, 'Animation');
    try { item = lottie.loadAnimation({ container: stage, renderer: 'svg', loop, autoplay: false, animationData: data, rendererSettings: { preserveAspectRatio: 'xMidYMid meet' } }); } catch { throw new Plain('This animation could not be built. Its contents are damaged.'); }
    if (!stage.firstElementChild) throw new Plain('This animation could not be built. Its contents are damaged.');
    const it = item;
    it.setSpeed(speed);
    seek.input.max = String(Math.max(0, Math.round(frames) - 1));
    it.addEventListener('enterFrame', () => { if (!held) seek.set(Math.min(+seek.input.max, Math.floor(it.currentFrame))); });
    it.addEventListener('complete', () => { play.textContent = 'Play'; });
    it.goToAndStop(0, true);
    if (!calm) it.play();
    play.textContent = calm ? 'Play' : 'Pause';
  };
  const play = button('Pause', () => {
    if (!item) return;
    if (item.isPaused) { if (item.currentFrame >= item.totalFrames - 1) item.goToAndStop(0, true); item.play(); } else item.pause();
    play.textContent = item.isPaused ? 'Play' : 'Pause';
  });
  const seek = slider('Frame', { min: 0, max: 1, value: 0 }, (f) => { item?.goToAndStop(f, true); play.textContent = 'Play'; });
  seek.input.addEventListener('pointerdown', () => { held = true; });
  for (const t of ['pointerup', 'pointercancel', 'change']) seek.input.addEventListener(t, () => { held = false; });
  const rates = [0.25, 0.5, 1, 2];
  const rate = choice('Speed', rates.map((r) => (r === 1 ? 'Normal speed' : `${r}× speed`)), (i) => { speed = rates[i]!; item?.setSpeed(speed); }, 2);
  const again = button('Repeat', () => { loop = !loop; again.setAttribute('aria-pressed', String(loop)); if (item) item.loop = loop; }, true);
  const { body } = layout(ctx, all.length > 1 && choice('Animation', all.map((a) => a.name), (i) => void open(i).catch((e: Error) => ctx.finding('warn', e.message))), play, seek.el, rate, again);
  await open(0);
};
export default render;
