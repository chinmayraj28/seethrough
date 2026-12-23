// Runs slow or risky libraries in a worker, so a hostile file can be stopped.

type Fn = (...a: never[]) => unknown;

/** Worker side: answers calls by name. */
export function serve(api: Record<string, Fn>) {
  const w = self as unknown as { onmessage: unknown; postMessage(m: unknown, t?: Transferable[]): void };
  w.onmessage = async (e: MessageEvent<{ id: number; f: string; a: never[] }>) => {
    const { id, f, a } = e.data;
    try { w.postMessage({ id, v: await api[f]!(...a) }); } catch (x) { w.postMessage({ id, e: x instanceof Error ? x.message : String(x) }); }
  };
}

/** Page side. A call that takes too long ends the worker, and `call` rejects. */
export class Remote {
  private w: Worker | null = null;
  private n = 0;
  private wait = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
  constructor(private readonly make: () => Worker, signal: AbortSignal, private readonly ready: (r: Remote) => Promise<unknown> = async () => {}) {
    signal.addEventListener('abort', () => this.stop('Closed'));
  }
  stop(why: string) {
    this.w?.terminate();
    this.w = null;
    const all = [...this.wait.values()];
    this.wait.clear();
    for (const p of all) p.no(new Error(why));
  }
  private raw<T>(f: string, a: unknown[], ms: number): Promise<T> {
    const id = ++this.n;
    return new Promise<T>((ok, no) => {
      const timer = setTimeout(() => this.stop(`This took more than ${Math.round(ms / 1000)} seconds, so it was stopped.`), ms);
      const end = <X>(g: (x: X) => void) => (x: X) => { clearTimeout(timer); g(x); };
      this.wait.set(id, { ok: end(ok as (v: never) => void), no: end(no) });
      this.w!.postMessage({ id, f, a });
    });
  }
  private started: Promise<unknown> | null = null;
  async call<T>(f: string, a: unknown[], ms = 60_000): Promise<T> {
    if (!this.w) {
      const w = this.make();
      this.w = w;
      w.onmessage = (e: MessageEvent<{ id: number; v?: never; e?: string }>) => {
        const p = this.wait.get(e.data.id);
        if (!p) return;
        this.wait.delete(e.data.id);
        if (e.data.e !== undefined) p.no(new Error(e.data.e)); else p.ok(e.data.v as never);
      };
      w.onerror = (e) => { e.preventDefault(); this.stop(/memory/i.test(e.message) ? 'There is not enough memory to read this file.' : 'The reader stopped unexpectedly. The file is probably damaged.'); };
      this.started = this.ready(this);
    }
    await this.started;
    if (!this.w) throw new Error('The reader was stopped.');
    return this.raw<T>(f, a, ms);
  }
  /** For use inside `ready`, before ordinary calls are let through. */
  first<T>(f: string, a: unknown[], ms = 120_000) { return this.raw<T>(f, a, ms); }
}
