import type { Renderer } from '../frame/contract';
import { MB } from '../core/bytes';
import { h } from '../core/dom';
import { exposure, photo, position } from './lib/media-exif';
import { readRaw } from './lib/media-raw';
import { num, str } from './lib/media-tiff';
import { layout, loadImage, orient, place, Plain, px } from './lib/media-ui';

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(1024 * MB);
  const r = readRaw(b);
  const p = r.preview;
  const jpg = p && b.slice(p.at, p.end);
  if (r.tiff) void photo(ctx, r.tiff);
  else if (jpg) void photo(ctx, jpg);
  const e = r.exif;
  if (e && !r.tiff) ctx.facts([
    ['Taken', str(e, 36867)],
    ['Exposure', exposure({ time: num(e, 33434), f: num(e, 33437), iso: num(e, 34855), focal: num(e, 37386) })],
    ['Lens', str(e, 42036)],
  ]);
  ctx.facts([
    ...(r.model ? [['Camera', r.model.toLowerCase().startsWith(r.make.toLowerCase().split(' ')[0] || '\0') ? r.model : `${r.make} ${r.model}`] as [string, string]] : []),
    ['Sensor data', r.sensor ? px(...r.sensor) : ''],
    ['Preview', p ? px(p.width, p.height) : 'None'],
  ]);
  if (r.where) {
    ctx.facts([['Position', position(...r.where)]]);
    ctx.finding('warn', `This photo stores where it was taken: ${position(...r.where)}.`);
  }
  if (!p || !jpg) throw new Plain(r.cut ? 'This raw photo is cut off, and its preview was in the missing part.' : 'This raw photo holds no finished preview. Developing the sensor data needs a photo editor.');
  const img = await loadImage(new Blob([jpg], { type: p.type }), ctx.signal, 'The preview inside this raw photo is damaged.');
  const w = img.naturalWidth, ht = img.naturalHeight;
  // The browser turns previews that carry their own orientation. The rest follow the raw file.
  const turned = !p.exif && r.orientation > 1 && r.orientation <= 8 ? orient(img, w, ht, r.orientation) : null;
  const { body } = layout(ctx, h('span', { class: 'dim' }, `This is the preview the camera saved, ${px(p.width, p.height)}. The sensor data itself is not developed here.`));
  if (turned) place(body, turned, turned.width, turned.height, ctx.signal, 'Camera preview');
  else place(body, img, w, ht, ctx.signal, 'Camera preview');
};
export default render;
