import type { Renderer } from '../frame/contract';
import { MB } from '../core/bytes';
import { canvas } from '../frame/kit';
import { photo } from './lib/media-exif';
import { COMPRESSION, colourOf, decodePage, directories, num, str } from './lib/media-tiff';
import { layout, orient, pager, place, Plain, px, rest } from './lib/media-ui';

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(1024 * MB);
  const { pages: all, le } = directories(b);
  const drawn = all.filter((d) => num(d, 256) && num(d, 257));
  const full = drawn.filter((d) => !(num(d, 254) & 5));
  const pages = full.length ? full : drawn;
  if (!pages.length) throw new Plain('No picture could be found in this TIFF. It is cut off or damaged.');
  void photo(ctx, b, 'picture');
  const first = pages[0]!;
  const about = (d: (typeof pages)[number]): [string, string][] => [['Dimensions', px(num(d, 256), num(d, 257))], ['Colour', colourOf(d)], ['Compression', COMPRESSION[num(d, 259, 1)] ?? `number ${num(d, 259)}`]];
  let ranged = false;
  ctx.facts([
    ...about(first),
    ...(pages.length > 1 ? [['Pages', pages.length] as [string, number]] : []),
    ...(drawn.length > pages.length ? [['Smaller copies inside', drawn.length - pages.length] as [string, number]] : []),
    ['Resolution', num(first, 282) > 1 && num(first, 296, 2) !== 1 ? `${Number(num(first, 282).toFixed(1))} pixels per ${num(first, 296, 2) === 3 ? 'cm' : 'inch'}` : ''],
    ['Scanned from', str(first, 269)],
    ['Computer', str(first, 316)],
    ['Map data', first.t34735 ? 'This is a GeoTIFF. Its position on Earth is stored in the file.' : ''],
  ]);

  let turn = 0;
  const show = async (i: number) => {
    const mine = ++turn;
    await rest();
    const d = pages[i]!;
    const p = await decodePage(b, d, le);
    if (mine !== turn || ctx.signal.aborted) return;
    let c = canvas(p.width, p.height, p.rgba);
    const o = num(d, 274, 1);
    if (o > 1 && o <= 8) c = orient(c, p.width, p.height, o);
    ctx.facts(about(d));
    if (p.cut) ctx.finding('warn', `The end of ${pages.length > 1 ? `page ${i + 1}` : 'this picture'} is missing, so part of it is blank.`);
    if (p.range || ranged) ctx.facts([['Shown range', p.range ? p.range.map((v) => Number(v.toPrecision(5))).join(' to ') : 'All of it']]);
    ranged ||= !!p.range;
    place(body, c, c.width, c.height, ctx.signal, `Page ${i + 1}, ${px(c.width, c.height)}`);
  };
  const { body } = layout(ctx, pages.length > 1 && pager(ctx, pages.length, 'Page', (i) => void show(i).catch((e: Error) => {
    body.replaceChildren();
    ctx.finding('warn', `Page ${i + 1}: ${e.message}`);
  })));
  await show(0);
};
export default render;
