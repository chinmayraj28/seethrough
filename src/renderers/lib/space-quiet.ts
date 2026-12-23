/** Runs a three.js loader without letting it fill the console. Messages are returned instead. */
export async function quiet<T>(fn: () => T | Promise<T>): Promise<{ value: T; said: string[] }> {
  const keep = { log: console.log, warn: console.warn, error: console.error };
  const said: string[] = [];
  const hear = (...a: unknown[]) => { if (said.length < 200) said.push(a.map(String).join(' ')); };
  Object.assign(console, { log: hear, warn: hear, error: hear });
  try {
    return { value: await fn(), said };
  } finally {
    Object.assign(console, keep);
  }
}
