import type { Renderer } from '../frame/contract';
import { picture, url } from '../frame/kit';
import { h } from '../core/dom';
import { startsWith } from '../core/bytes';
import { openZip } from './lib/docs-zip';
import { blob, imageType } from './lib/docs-media';

/** Pages and Keynote keep their contents in a private format, but usually pack a preview beside it. */
const render: Renderer = async (ctx) => {
  const zip = openZip(await ctx.bytes());
  if (zip.names.some((n) => /(^|\/)\.iwph$/.test(n))) { ctx.facts([['Password', 'Needed to open']]); throw new Error('This document is locked with a password.'); }
  if (!zip.names.some((n) => /\.(iwa|apxl|pages|xml)(\.gz)?$|Index\.zip$/i.test(n))) throw new Error('This package does not hold a Pages or Keynote document.');
  const media = zip.names.filter((n) => /(^|\/)Data\/.+/.test(n)).length;
  ctx.facts([['Pictures and media', media || ''], ['Shown', 'The preview that was saved with the document. Its text is stored in a format only Apple reads.']]);
  const pdf = zip.names.find((n) => /(^|\/)Preview\.pdf$/i.test(n));
  if (pdf) {
    const b = zip.read(pdf);
    if (startsWith(b, '%PDF')) { const { showPdf } = await import('./pdf'); return showPdf(ctx, b); }
  }
  const shots = ['preview.jpg', 'Thumbnail.jpg', 'preview-web.jpg', 'preview-micro.jpg'];
  const best = shots.map((s) => zip.names.find((n) => n.toLowerCase().endsWith(s.toLowerCase()))).find(Boolean);
  if (!best) throw new Error('This document was saved without a preview. Its text is stored in a format only Apple reads. The Contents view lists its pictures.');
  const b = zip.read(best);
  const img = h('img', { src: url(blob(b, imageType(b) || 'image/jpeg'), ctx.signal), alt: 'Preview of the first page' });
  try { await img.decode(); } catch { throw new Error('The preview saved with this document is damaged.'); }
  ctx.finding('info', 'Only a picture of the first page was saved with this document, so that is all that can be shown.');
  ctx.root.append(picture(img, img.naturalWidth, img.naturalHeight, ctx.signal));
};
export default render;
