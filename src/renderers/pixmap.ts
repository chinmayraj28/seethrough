import type { Renderer } from '../frame/contract';
import { MB } from '../core/bytes';
import { canvas } from '../frame/kit';
import { decodePixmap, develop, meter } from './lib/media-pixmap';
import { button, layout, place, px, rest, slider } from './lib/media-ui';

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(1024 * MB);
  await rest();
  const p = decodePixmap(b, ctx.ext);
  ctx.facts([['Kind', p.kind], ['Dimensions', px(p.width, p.height)], ['Colour', p.colour], ...p.notes]);
  if (p.cut) ctx.finding('warn', 'The end of this picture is missing, so part of it is blank.');
  const label = `${p.kind}, ${px(p.width, p.height)}`;
  if (!p.light) {
    const { body } = layout(ctx);
    place(body, canvas(p.width, p.height, p.rgba), p.width, p.height, ctx.signal, label);
    return;
  }
  const { light } = p;
  const auto = meter(light);
  let peak = 0;
  for (const v of light) if (v > peak && v < Infinity) peak = v;
  ctx.facts([['Brightest value', Number(peak.toPrecision(4))]]);
  const c = canvas(p.width, p.height), g = c.getContext('2d')!;
  const data = new ImageData(p.width, p.height), out = new Uint8Array(data.data.buffer);
  const draw = (stops: number) => { develop(light, stops, out); g.putImageData(data, 0, 0); };
  let queued = false;
  const s = slider('Exposure', { min: -12, max: 12, step: 0.25, value: auto, show: (v) => `${v > 0 ? '+' : ''}${v} stops` }, () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; draw(s.get()); });
  });
  const { body } = layout(ctx, s.el, button('Automatic', () => { s.set(auto); draw(auto); }));
  draw(auto);
  place(body, c, p.width, p.height, ctx.signal, label);
};
export default render;
