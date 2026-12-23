// Messages between the page (shell) and the sealed frame. The shell treats
// everything that arrives from the frame as untrusted input.

export type ToFrame =
  | { t: 'open'; file: Blob; name: string; invert: boolean }
  | { t: 'invert'; on: boolean }
  | { t: 'ping'; n: number }
  | { t: 'probe' };

export type ToShell =
  | { t: 'ready' }
  | { t: 'shown'; format: string }
  | { t: 'child'; name: string; file: Blob }
  | { t: 'dropped'; files: File[] }
  | { t: 'escape' }
  | { t: 'pong'; n: number }
  | { t: 'probed'; results: Probe[] };

export interface Probe {
  id: string;
  blocked: boolean;
  detail: string;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : null);

/** Rebuilds a message field by field so nothing unexpected gets through. */
export function readFromFrame(d: unknown): ToShell | null {
  if (typeof d !== 'object' || d === null) return null;
  const m = d as Record<string, unknown>;
  switch (m.t) {
    case 'ready':
    case 'escape':
      return { t: m.t };
    case 'shown':
      return { t: 'shown', format: str(m.format, 80) ?? '' };
    case 'child': {
      const name = str(m.name, 512);
      return name && m.file instanceof Blob ? { t: 'child', name, file: m.file } : null;
    }
    case 'dropped': {
      if (!Array.isArray(m.files)) return null;
      const files = m.files.filter((f): f is File => f instanceof File).slice(0, 50);
      return files.length ? { t: 'dropped', files } : null;
    }
    case 'pong':
      return typeof m.n === 'number' ? { t: 'pong', n: m.n } : null;
    case 'probed': {
      if (!Array.isArray(m.results)) return null;
      const results: Probe[] = [];
      for (const r of m.results.slice(0, 20) as Record<string, unknown>[]) {
        const id = str(r?.id, 40);
        if (id) results.push({ id, blocked: r.blocked === true, detail: str(r.detail, 200) ?? '' });
      }
      return { t: 'probed', results };
    }
  }
  return null;
}
