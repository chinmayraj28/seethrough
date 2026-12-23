import type { Renderer } from '../frame/contract';
import { MB } from '../core/bytes';
import { canvas } from '../frame/kit';
import { photo } from './lib/media-exif';
import { layout, pager, place, Plain, px, rest } from './lib/media-ui';

interface HeifImage {
  get_width(): number;
  get_height(): number;
  is_primary(): number;
  display(d: { data: Uint8ClampedArray; width: number; height: number }, done: (d: unknown) => void): void;
  free(): void;
}
interface Heif { HeifDecoder: new () => { decode(b: Uint8Array): HeifImage[] } }

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(512 * MB);
  void photo(ctx, b);
  const { default: load } = await import('libheif-js/libheif-wasm/libheif-bundle.mjs') as unknown as { default: () => Heif };
  if (ctx.signal.aborted) return;
  const lib = load();
  let images: HeifImage[] = [];
  try { images = new lib.HeifDecoder().decode(b); } catch { /* the check below says it */ }
  if (!images.length) throw new Plain('No picture could be read from this photo. It is cut off or damaged.');
  ctx.signal.addEventListener('abort', () => { for (const i of images) try { i.free(); } catch { /* already gone */ } });
  images.sort((x, y) => Number(y.is_primary()) - Number(x.is_primary()));
  const first = images[0]!;
  ctx.facts([['Dimensions', px(first.get_width(), first.get_height())], ...(images.length > 1 ? [['Pictures inside', images.length] as [string, number]] : [])]);

  let turn = 0;
  const show = async (i: number) => {
    const mine = ++turn;
    const it = images[i]!, w = it.get_width(), h = it.get_height();
    const c = canvas(w, h);
    await rest();
    const d = new ImageData(w, h);
    // libheif applies the photo's own rotation and mirroring here.
    const ok = await new Promise<unknown>((done) => { try { it.display(d, done); } catch { done(null); } });
    if (mine !== turn || ctx.signal.aborted) return;
    if (!ok) throw new Plain('This photo could not be decoded. It is cut off or damaged.');
    c.getContext('2d')!.putImageData(d, 0, 0);
    place(body, c, w, h, ctx.signal, `Photo, ${px(w, h)}`);
  };
  const { body } = layout(ctx, images.length > 1 && pager(ctx, images.length, 'Picture', (i) => void show(i).catch((e: Error) => ctx.finding('warn', e.message))));
  await show(0);
};
export default render;
