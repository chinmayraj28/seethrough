import type { Ctx, Renderer } from '../frame/contract';
import { MB, size } from '../core/bytes';
import { note } from '../frame/kit';
import { num } from './lib/data-bin';
import { npy } from './lib/data-npy';
import { ndView, shapeText } from './lib/data-nd';
import { pickleView } from './lib/data-pickle-view';
import { picker } from './lib/data-ui';
import { openZip } from './lib/unpack';

async function view(ctx: Ctx, file: Blob, facts: boolean): Promise<Node> {
  const a = await npy(file);
  if (facts) ctx.facts([['Shape', a.shape.length ? a.shape.join(' × ') : 'One value'], ['Item type', a.type], ['Items', num(a.shape.reduce((n, x) => n * x, 1))], ['Order', a.shape.length > 1 ? (a.fortran ? 'Column by column (Fortran)' : 'Row by row (C)') : '']]);
  if (a.objects) return pickleView(ctx, new Uint8Array(await file.slice(a.at, a.at + 64 * MB).arrayBuffer()));
  return ndView(a, ctx);
}

const render: Renderer = async (ctx) => {
  const head = new Uint8Array(await ctx.file.slice(0, 2).arrayBuffer());
  if (head[0] !== 0x50) { ctx.root.append(await view(ctx, ctx.file, true)); return; }
  const zip = await openZip(ctx.file);
  const list = zip.entries.filter((e) => !e.dir);
  if (!list.length) { ctx.root.append(note('This file holds no arrays')); return; }
  ctx.facts([['Arrays', num(list.length)], ['Unpacked size', size(list.reduce((n, e) => n + e.size, 0))]]);
  const shapes = list.length <= 60 && list.reduce((n, e) => n + e.size, 0) < 64 * MB
    ? await Promise.all(list.map(async (e) => { try { return shapeText((await npy(new Blob([(await e.read()) as BlobPart]))).shape).replace(/ /g, ''); } catch { return ''; } })) : [];
  ctx.root.append(picker(list.map((e, i) => ({ label: e.path.replace(/\.npy$/, ''), side: shapes[i], open: async () => view(ctx, new Blob([(await e.read()) as BlobPart]), false) })), { label: 'Arrays', signal: ctx.signal }));
};

export default render;
