import { ascii, startsWith } from '../../core/bytes';

/** Picture type from its bytes, or '' when a browser cannot draw it. */
export function imageType(b: Uint8Array): string {
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(b, 'GIF8')) return 'image/gif';
  if (startsWith(b, 'RIFF') && startsWith(b, 'WEBP', 8)) return 'image/webp';
  if (startsWith(b, 'ftypavi', 4)) return 'image/avif';
  if (startsWith(b, 'BM')) return 'image/bmp';
  if (startsWith(b, [0, 0, 1, 0])) return 'image/x-icon';
  if (/^[\s\xef\xbb\xbf]*<(\?xml|!--|!DOCTYPE svg|svg)/i.test(ascii(b, 0, 64)) && /<svg[\s>]/i.test(ascii(b, 0, 4096))) return 'image/svg+xml';
  return '';
}

export function base64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export const dataUrl = (b: Uint8Array, type: string) => `data:${type};base64,${base64(b)}`;

export function unbase64(s: string): Uint8Array {
  try {
    const t = atob(s.replace(/[^A-Za-z0-9+/]/g, ''));
    return Uint8Array.from(t, (c) => c.charCodeAt(0));
  } catch {
    return new Uint8Array();
  }
}

export const blob = (b: Uint8Array, type = 'application/octet-stream') => new Blob([b as Uint8Array<ArrayBuffer>], { type });
export const baseName = (p: string) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
export const tick = () => new Promise<void>((r) => setTimeout(r));
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
