import type { Format } from '../core/formats';

export type Level = 'info' | 'warn' | 'danger';

/** Everything a renderer gets. It runs inside the sealed frame: no network, no storage. */
export interface Ctx {
  /** The file. Prefer slices for large files. */
  file: Blob;
  name: string;
  /** Lowercase extension without the dot, or ''. */
  ext: string;
  format: Format;
  /** Empty element that fills the stage. The renderer owns everything in it. */
  root: HTMLElement;
  /** Aborts when the person leaves this view. Stop loops, audio and listeners on it. */
  signal: AbortSignal;
  /** The whole file. Throws a readable error above `max` bytes (default 512 MB). */
  bytes(max?: number): Promise<Uint8Array>;
  /** The whole file as text, decoded by BOM, then UTF-8, then Windows-1252. */
  text(max?: number): Promise<string>;
  /** Opens a file found inside this one, in a new sealed frame. Call only from a click. */
  openChild(name: string, file: Blob): void;
  /** Something the person should know, e.g. "This photo stores where it was taken". One plain sentence. Deduplicated. */
  finding(level: Level, text: string): void;
  /** Rows for the details panel. Calls add up; a repeated label replaces its value. */
  facts(rows: [label: string, value: string | number][]): void;
}

export type Renderer = (ctx: Ctx) => Promise<void> | void;

export interface View {
  id: string;
  label: string;
  load: () => Promise<{ default: Renderer }>;
}
