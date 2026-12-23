import { inflateSync } from 'fflate';
import { indexOf, MB } from '../../core/bytes';

export interface PdfSigns { js: boolean; launch: boolean; auto: boolean; submit: boolean; media: boolean; signed: boolean }

/**
 * Looks for action names in a PDF, including those packed into compressed
 * object streams. It only reads names. It does not follow or run anything.
 */
export function scanPdf(b: Uint8Array): PdfSigns {
  const out: PdfSigns = { js: false, launch: false, auto: false, submit: false, media: false, signed: false };
  const look = (raw: string) => {
    // Names may hide letters as #4a.
    const s = raw.includes('#') ? raw.replace(/#([0-9a-f]{2})/gi, (_, x: string) => String.fromCharCode(parseInt(x, 16))) : raw;
    if (/\/(JavaScript|JS)\b/.test(s)) out.js = true;
    if (/\/S\s*\/Launch\b/.test(s)) out.launch = true;
    if (/\/(OpenAction|AA)\b/.test(s)) out.auto = true;
    if (/\/S\s*\/SubmitForm\b/.test(s)) out.submit = true;
    if (/\/(RichMedia|Movie|3D)\b/.test(s)) out.media = true;
    if (/\/ByteRange\s*\[/.test(s)) out.signed = true;
  };
  const latin = new TextDecoder('latin1');
  let budget = 64 * MB;
  let at = 0;
  let streams = 0;
  while (at < b.length && streams < 100_000) {
    const s = indexOf(b, 'stream', at);
    if (s < 0) break;
    streams++;
    // Everything between streams is objects in the clear.
    look(latin.decode(b.subarray(at, Math.min(s, at + 4 * MB))));
    let from = s + 6;
    if (b[from] === 13) from++;
    if (b[from] === 10) from++;
    const dict = latin.decode(b.subarray(Math.max(at, s - 1024), s));
    let end = indexOf(b, 'endstream', from);
    if (end < 0) end = b.length;
    if (/\/ObjStm\b/.test(dict) && budget > 0) {
      const room = new Uint8Array(Math.min(8 * MB, budget, Math.max(4096, (end - from) * 40)));
      try {
        const got = inflateSync(b.subarray(from + 2, end), { out: room });
        budget -= got.length;
        look(latin.decode(got));
      } catch { /* locked or damaged: pdf.js will say so */ }
    }
    at = end + 9;
  }
  if (at < b.length) look(latin.decode(b.subarray(at, at + 4 * MB)));
  return out;
}
