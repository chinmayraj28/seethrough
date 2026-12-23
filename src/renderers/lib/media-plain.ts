/** An error whose message was written for people. Kept apart from the page code so parsers can be tested alone. */
export class Plain extends Error {}

/** Passes our own errors through and turns a library's into one plain sentence. */
export function sentence(e: unknown, fallback: string): Error {
  return e instanceof Plain ? e : new Plain(fallback);
}
