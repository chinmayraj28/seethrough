# Writing a renderer

Seethrough opens files in a sealed iframe. The frame (`src/frame/main.ts`) identifies the file,
picks views from `src/frame/registry.ts` and calls one renderer from `src/renderers/`.

## Rules the frame enforces

- Origin is opaque: no cookies, storage or parent access.
- CSP: `connect-src blob: data:`, `img-src`/`media-src blob: data:`, `font-src 'self' blob: data:`,
  `script-src 'self' 'wasm-unsafe-eval'`, `worker-src blob:`, `frame-src 'none'`. No eval, no inline scripts,
  no network. `fetch('/assets/x')` fails by design.
- So: load wasm and other binary assets with `await import('pkg/x.wasm?bytes')`, which gives a `Uint8Array`
  inside a lazy JS chunk (see `vite.config.ts`), and pass it to the library (`wasmBinary`). It works in
  `import.meta.glob` too: `{ query: '?bytes', import: 'default' }`. Import heavy libraries with `await import()` inside the renderer.
- Same-URL workers cannot start. Run on the main thread and yield (`await new Promise(r => setTimeout(r))`)
  in long loops, or make a worker from a `blob:` URL.

## Rules renderers follow

- `export default` a `Renderer` (see `src/frame/contract.ts`). Fill `ctx.root`, which is as tall as the stage.
- File contents are hostile. Use `h()` / `textContent`. Markup from a file goes through `clean()` or
  `deadPage()` in `src/frame/kit.ts`, never straight into `innerHTML`.
- Never run anything found in a file (macros, scripts, pickles, expressions).
- Check every length and offset you read. Cap counts, recursion and decompressed size. A broken file must
  throw an `Error` with one plain sentence, not hang or eat memory.
- Stop timers, audio, WebGL and listeners when `ctx.signal` aborts.
- Report useful facts with `ctx.facts` and real surprises with `ctx.finding` (macros, GPS position,
  remote images that were blocked, a private key, an embedded program). No filler findings.
- Reuse `grid`, `picture`, `canvas`, `url`, `note` and the classes in `src/styles/frame.css`.
  Colours only through the CSS variables. They change with the invert button (`themechange` on window).

## Look

Quiet, dense, precise. B612 for text, B612 Mono for data. No emoji, gradients, coloured edge stripes,
pill badges, tiny uppercase labels or arrows after link text. No em dashes. Labels are short and plain.
Works at 375 px wide and with a keyboard. Respect `prefers-reduced-motion`.

## Trying one

    npx vite build --outDir dist-x && npx vite preview --outDir dist-x --port 4181
    node scripts/shot.mjs path/to/file --port 4181 --out shots/x.png [--view id] [--invert] [--size 375x700]

It opens the file in the real frame with the real headers, saves a screenshot, and prints facts,
findings, failures, console errors and any network attempt.
