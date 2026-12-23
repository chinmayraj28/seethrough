declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs';
declare module 'utif2' {
  const UTIF: { decode: Record<string, unknown>; decodeImage(b: ArrayBuffer, d: never, all: never): void; toRGBA8(d: never): Uint8Array; LosslessJpegDecode(b: Uint8Array): Uint16Array };
  export default UTIF;
}
