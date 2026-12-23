# Seethrough

See what's inside any file, in your browser. Drop in a document, a photo, a 3D model, a database, an archive or a program and look at it. Nothing is uploaded, and nothing in the file is run.

![Seethrough](public/og.jpg)

**Try it: [seethrough.chinmayraj.tech](https://seethrough.chinmayraj.tech)**

## 3D models, CAD, molecules and maps of points

STEP, OBJ, glTF, PDB, DXF, STL, MOL, G-code, LAS and more. Models without colours of their own are drawn the way a baggage scanner would see them.

![A grid of 3D and CAD files open in Seethrough](docs/pictures/models.jpg)

## Pictures, scans, sound, video and fonts

Camera raws, Photoshop layers, brain scans, telescope images, MIDI, variable fonts, animations and more.

![A grid of picture, sound and font files open in Seethrough](docs/pictures/media.jpg)

## Data, maps, programs and disk images

Spreadsheets, SQLite, Parquet, HDF5, GPS tracks, certificates, network captures, Windows programs, game cartridges, disk images and more.

![A grid of data, map and program files open in Seethrough](docs/pictures/data.jpg)

## Documents, books and messages

PDF, Word, PowerPoint, email, notebooks, e-books, contacts, calendars, patches and more.

![A grid of documents open in Seethrough](docs/pictures/documents.jpg)

## What it does

- **Opens about 500 file types.** Office documents, PDF, e-books, email, photos and camera raw, Photoshop, audio, video, MIDI, fonts, 3D and CAD models, molecules, point clouds, maps, spreadsheets, SQLite, Parquet, HDF5, medical and astronomy images, certificates, network captures, programs, game cartridges, disk images and more. Anything else opens as bytes.
- **Goes by contents, not names.** If `holiday.jpg` is really a script, it says so.
- **Tells you what is worth knowing.** The place a photo was taken, macros in a document, hidden sheets, tracking images in an email, private keys, links that do not go where they say.
- **Opens files inside files.** Archives, attachments and embedded pictures each open in their own sealed frame.
- **Shows every byte.** Each file has a hex view and a scan down the side, coloured like an airport scanner: orange for text, green for structured data, blue for compressed data.

## How it stays safe

Each file opens in a sandboxed iframe with an empty origin, no network, no cookies and no storage. The page around it never parses the file. Read [SECURITY.md](SECURITY.md) for the details and the limits, or press "Try to break out" on the home page to watch a frame attack its own walls.

## Run it

```bash
npm install
npm run samples
npm run dev
```

`npm run build` writes the site to `dist/`. The public site is on Vercel, set up by `vercel.json`, which `node scripts/vercel.mjs` writes from `server/headers.mjs`. If you deploy your own copy, change the addresses in that script first, or Chrome will refuse to load the viewers.

To run it yourself in a container:

```bash
docker build -t seethrough .
docker run --rm -p 8088:8080 --read-only --tmpfs /tmp --cap-drop ALL seethrough
```

It must be served with the headers in `server/headers.mjs`, because they are what seals the frame. The Docker image and `vercel.json` do this for you.

## Test it

```bash
npm test
npm run e2e
```

Set `BASE_URL=http://localhost:8088` to run the browser tests against the container.

## Add a file type

1. Add a line to `src/core/formats.ts`, and a signature to `src/core/detect.ts` if it has one.
2. Write a renderer in `src/renderers/`. [docs/RENDERERS.md](docs/RENDERERS.md) explains the rules.
3. List it in `src/frame/registry.ts`.

## Layout

```
index.html, src/shell    the page you see: the belt, dropping files, the viewer's outer bar
frame.html, src/frame    the sealed frame: works out the type, picks a view, reports findings
src/renderers            one file per view
src/core                 shared: file types, detection, messages
server/headers.mjs       every response header, used by preview, nginx and Vercel
```

The belt on the home page is drawn by a small X-ray renderer in `src/shell/xray.ts`. It adds up how much material each ray passes through and colours the result by density, which is how the real machines work.

## Licence

MIT. The typeface is [B612](https://b612-font.com), made for aircraft cockpit screens, under the SIL Open Font License.
