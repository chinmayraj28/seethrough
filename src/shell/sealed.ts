import { h } from '../core/dom';
import { readFromFrame, type ToFrame, type ToShell } from '../core/protocol';

export interface Sealed { el: HTMLIFrameElement; send(m: ToFrame): void; close(): void }

/** Messages a frame may send in one second. */
const MOST = 40;

/**
 * Starts a sealed frame. Its origin is unique and empty, so the only thing
 * shared with it is one message port, and every message is rebuilt on arrival.
 */
export function sealed(title: string, on: (m: ToShell) => void, dead: (why: string) => void): Sealed {
  const el = h('iframe', { sandbox: 'allow-scripts', title, src: '/frame.html', referrerpolicy: 'no-referrer' });
  const { port1, port2 } = new MessageChannel();
  let given = false;
  const hello = (e: MessageEvent) => {
    if (e.source !== el.contentWindow || !calm() || given || e.data !== 'seethrough-frame') return;
    given = true;
    clearTimeout(slow);
    el.contentWindow!.postMessage('seethrough', '*', [port2]);
  };
  // A working viewer sends a handful of messages. Counting comes before reading,
  // because reading a huge message is itself the cost.
  let since = 0, count = 0;
  const shut = () => { clearTimeout(slow); window.removeEventListener('message', hello); port1.onmessage = null; port1.close(); el.remove(); };
  const calm = (): boolean => {
    const now = performance.now();
    if (now - since > 1000) { since = now; count = 0; }
    if (++count <= MOST) return true;
    shut();
    dead('This file made its viewer misbehave, so it was stopped.');
    return false;
  };
  port1.onmessage = (e) => {
    if (!calm()) return;
    const m = readFromFrame(e.data);
    if (m) on(m);
  };
  window.addEventListener('message', hello);
  const slow = setTimeout(() => dead('The viewer did not start. Check your connection and try again.'), 20_000);
  return {
    el,
    send: (m) => port1.postMessage(m),
    close: shut,
  };
}
