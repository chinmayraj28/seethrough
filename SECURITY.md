# Security

Seethrough opens files that may be hostile. This page says what it protects against, how, and where the limits are.

## The goal

Opening a file must never run anything in it, send it anywhere, or let it affect the page or your other sites.

## How it is built

**No server side.** The site is static files on Vercel, with no functions and no database. There is nowhere to upload to. Like any host, Vercel can log which page was requested and from which address, but a file you open is never part of a request.

**Two pages.** The page you see (the shell) never parses a file. It hands the file to a second page, `frame.html`, in an iframe, through a single message port.

**The frame is sealed by the browser.** All of these are set by response headers in [`server/headers.mjs`](server/headers.mjs), so they hold even if someone opens the frame directly:

| Wall | What it stops |
| --- | --- |
| `sandbox="allow-scripts"` with no `allow-same-origin` | The frame has an empty origin. It cannot read the page, cookies, storage or anything else on the domain. It cannot open windows, submit forms, start downloads or move the tab. |
| `connect-src blob: data:` | Requests, sockets and beacons are refused, including to this site. |
| `img-src`, `media-src`, `font-src` limited to local data | Remote images and tracking pixels in emails and documents do not load. |
| `script-src 'self' 'wasm-unsafe-eval'` | No inline scripts, no `eval`. Only the viewer's own code runs. |
| `frame-src 'none'` in the frame, `frame-src 'self'` in the shell | The frame cannot load another site, inside itself or in its place. |
| `Connection-Allowlist` with this site's own scripts and nothing else | Early connections (`preconnect`), name lookups, peer connections, and links with data in the address. CSP does not cover these. **Only Chrome and browsers built on it enforce this header so far.** |

WebRTC is not covered by CSP, so its constructors are also removed before a file is read. That protects browsers that ignore the last header.

**Each file gets a new frame.** Closing the file destroys it. A file taken out of an archive opens in its own frame, so it cannot see the archive it came from.

**The shell does not trust the frame.** Every message is checked and rebuilt field by field, and a frame that sends too many is stopped. Close removes every frame at once and does not wait for them. The shell enforces Trusted Types with no policies, so it cannot create markup from a string at all. A frame can only ask for one new frame at a time, up to 16 deep.

**Markup from files is cleaned.** Inside the frame, HTML taken from documents goes through DOMPurify or into a further iframe with scripts turned off. Markup can change meaning when it is written out and parsed again, so a page is only shown once the exact text the browser will parse has nothing live left in it. Browsers also skim that text for links before they build the page, so any tag of that kind still in it, in a comment for example, is turned into plain text. Styles that come from a file are kept in a shadow root or a frame of their own, so they cannot hide a warning.

**Nothing is executed.** Macros, PDF JavaScript, notebooks, pickles and programs are read as data. Pickles are disassembled and never loaded.

**Decompression is capped**, so a small file cannot unpack into something that fills your memory.

## Check it yourself

The button on the home page starts a sealed frame and makes it attack its own walls. The same attacks run in [`tests/e2e/shell.spec.ts`](tests/e2e/shell.spec.ts), and files built to get past the walls are in [`tests/e2e/hostile.spec.ts`](tests/e2e/hostile.spec.ts).

## Limits

- The walls are only as good as your browser. Keep it up to date.
- A file could exploit a bug in a parser. It would then control the inside of its own frame: it could show you something false about itself, but not reach the page, your other files or your data.
- In that same case, a browser without `Connection-Allowlist` (Firefox and Safari at the time of writing) could be made to leak data through early connections, a little at a time. An ordinary file cannot do this, only one that has taken over a parser.
- In those browsers, such a frame could also request a page from this site with data in the address. The host may log that address. The Docker image keeps no access log.
- A very heavy file can make the tab slow. You can stop it, and your other tabs are not affected.
- Seethrough is not a virus scanner. It tells you what it sees. A file with no warnings is not proven safe to open elsewhere.
- "Save a copy" gives you the original bytes, unchanged.

## Reporting a problem

Please use GitHub's private vulnerability reporting on this repository.
