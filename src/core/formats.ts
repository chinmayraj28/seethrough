import type { Material } from './bytes';

export interface Format {
  id: string;
  /** Plain name, e.g. "Word document". */
  name: string;
  exts: string[];
  /** How the scanner colours it on the format list. */
  mat: Exclude<Material, 'empty'>;
  /** Shown on the home page list. */
  hide?: boolean;
}

const f = (id: string, name: string, exts: string, mat: Format['mat'], hide = false): Format => ({
  id, name, exts: exts ? [...new Set(exts.split(' '))] : [], mat, hide,
});

export const FORMATS: Format[] = [
  // Documents
  f('pdf', 'PDF', 'pdf', 'dense'),
  f('docx', 'Word document', 'docx docm dotx', 'text'),
  f('doc', 'Word 97 document', 'doc dot', 'text'),
  f('pptx', 'PowerPoint deck', 'pptx pptm ppsx potx', 'text'),
  f('ppt', 'PowerPoint 97 deck', 'ppt pps', 'text'),
  f('odt', 'OpenDocument text', 'odt ott fodt', 'text'),
  f('odp', 'OpenDocument slides', 'odp', 'text'),
  f('rtf', 'Rich text', 'rtf', 'text'),
  f('iwork', 'Apple iWork document', 'pages key', 'text'),
  f('epub', 'E-book', 'epub', 'text'),
  f('mobi', 'Kindle book', 'mobi azw azw3 prc', 'text'),
  f('fb2', 'FictionBook', 'fb2', 'text'),
  f('comic', 'Comic book', 'cbz cbr cb7 cbt', 'dense'),
  f('markdown', 'Markdown', 'md markdown mdx', 'text'),
  f('html', 'Web page', 'html htm xhtml mhtml', 'text'),
  f('ipynb', 'Jupyter notebook', 'ipynb', 'text'),
  f('eml', 'Email', 'eml', 'text'),
  f('msg', 'Outlook message', 'msg', 'mixed'),
  f('mbox', 'Mailbox', 'mbox', 'text'),
  f('vcf', 'Contact card', 'vcf vcard', 'text'),
  f('ics', 'Calendar', 'ics ical', 'text'),
  // Tables and data
  f('sheet', 'Spreadsheet', 'xlsx xlsm xlsb xls ods numbers fods dbf', 'mixed'),
  f('csv', 'Table', 'csv tsv', 'text'),
  f('sqlite', 'SQLite database', 'sqlite sqlite3 db db3 gpkg', 'mixed'),
  f('parquet', 'Parquet table', 'parquet', 'mixed'),
  f('arrow', 'Arrow table', 'arrow feather ipc', 'mixed'),
  f('avro', 'Avro records', 'avro', 'mixed'),
  f('hdf5', 'HDF5 or MATLAB data', 'h5 hdf5 hdf he5 nc nc4 mat', 'mixed'),
  f('nbt', 'Minecraft data', 'nbt schem schematic litematic mcstructure', 'mixed'),
  f('json', 'JSON', 'json json5 jsonc webmanifest har map avsc', 'text'),
  f('jsonl', 'JSON lines', 'jsonl ndjson', 'text'),
  f('yaml', 'YAML', 'yaml yml', 'text'),
  f('toml', 'TOML', 'toml', 'text'),
  f('xml', 'XML', 'xml xsl xslt xsd rss atom opml wsdl resx xaml csproj vcxproj drawio musicxml', 'text'),
  f('plist', 'Property list', 'plist', 'mixed'),
  f('npy', 'NumPy array', 'npy npz', 'mixed'),
  f('pickle', 'Python pickle', 'pkl pickle', 'mixed'),
  f('safetensors', 'Model weights', 'safetensors gguf', 'dense'),
  f('msgpack', 'MessagePack or CBOR', 'msgpack cbor', 'mixed'),
  // Pictures
  f('image', 'Image', 'png jpg jpeg jfif gif webp avif bmp ico cur apng', 'dense'),
  f('svg', 'Vector image', 'svg', 'text'),
  f('heic', 'iPhone photo', 'heic heif', 'dense'),
  f('tiff', 'TIFF image', 'tif tiff', 'dense'),
  f('raw', 'Camera raw photo', 'dng cr2 cr3 nef arw raf orf rw2', 'dense'),
  f('psd', 'Photoshop document', 'psd psb', 'dense'),
  f('design', 'Design file', 'ai eps sketch fig xd kra ora procreate afdesign afphoto afpub blend indd clip', 'dense'),
  f('lottie', 'Lottie animation', 'lottie', 'text'),
  f('excalidraw', 'Excalidraw drawing', 'excalidraw', 'text'),
  f('pixmap', 'Bitmap', 'tga ppm pgm pbm pam qoi pcx dds hdr', 'dense'),
  f('dicom', 'Medical scan', 'dcm dicom', 'dense'),
  f('nifti', 'Brain scan', 'nii', 'dense'),
  f('fits', 'Astronomy image', 'fits fit fts', 'dense'),
  // Sound and video
  f('audio', 'Audio', 'mp3 wav flac ogg oga opus m4a m4b aac aif aiff weba caf amr wma', 'dense'),
  f('video', 'Video', 'mp4 m4v webm mov mkv ogv 3gp avi mpg mpeg wmv flv ts mts m2ts', 'dense'),
  f('midi', 'MIDI music', 'mid midi', 'mixed'),
  f('subtitles', 'Subtitles', 'srt vtt ass ssa lrc sbv', 'text'),
  // 3D, maps and type
  f('model', '3D model', 'stl obj glb gltf ply 3mf fbx dae amf vox', 'mixed'),
  f('cad', 'CAD part', 'step stp iges igs brep', 'text'),
  f('dxf', 'CAD drawing', 'dxf', 'text'),
  f('molecule', 'Molecule', 'pdb ent mol sdf mol2 xyz cif', 'text'),
  f('pointcloud', 'Point cloud', 'las pcd pts', 'mixed'),
  f('gcode', '3D printer path', 'gcode gco', 'text'),
  f('geo', 'Map data', 'geojson gpx kml kmz topojson tcx', 'text'),
  f('shp', 'Shapefile', 'shp', 'mixed'),
  f('font', 'Font', 'ttf otf woff woff2 ttc', 'mixed'),
  // Packages
  f('archive', 'Archive', 'zip rar 7z tar gz tgz bz2 tbz tbz2 xz txz zst tzst lz4 lz lzma z cab iso cpio ar deb rpm xar pkg jar war ear aar apk aab ipa whl egg gem crate crx xpi vsix nupkg mcpack mcworld appx msix love unitypackage', 'dense'),
  f('disk', 'Disk image', 'dmg img vmdk qcow2 vhd vhdx vdi', 'dense'),
  f('torrent', 'Torrent', 'torrent', 'mixed'),
  // Machine code and signals
  f('exe', 'Program', 'exe dll sys elf so o dylib', 'mixed'),
  f('wasm', 'WebAssembly module', 'wasm', 'mixed'),
  f('class', 'Java class', 'class', 'mixed'),
  f('bytecode', 'Compiled bytecode', 'pyc dex luac', 'mixed'),
  f('rom', 'Game cartridge', 'nes gb gbc gba sfc smc n64 z64 nds', 'mixed'),
  f('cert', 'Certificate or key', 'pem crt cer der key csr crl p7b p7s p12 pfx pub asc gpg sig jks', 'mixed'),
  f('pcap', 'Network capture', 'pcap pcapng', 'mixed'),
  f('shortcut', 'Windows shortcut', 'lnk url webloc', 'mixed'),
  f('diff', 'Patch', 'diff patch', 'text'),
  // Fallbacks
  f('text', 'Text', 'txt log ini cfg conf env nfo properties editorconfig gitignore gitattributes dockerignore npmrc lock reg inf srcinfo desktop service rst adoc org textile wiki po pot readme license', 'text'),
  f('code', 'Source code', 'js mjs cjs ts tsx jsx py rb go rs c h cpp hpp cc cs java kt swift php pl lua r scala sh bash zsh fish ps1 bat cmd sql css scss sass less vue svelte dart ex exs erl hs ml clj lisp nim zig asm s v sv vhd tf hcl proto graphql gradle groovy m mm tex bib cmake dockerfile makefile coffee cr d e elm f f90 f95 for fs fsx gd glsl vert frag wgsl hlsl hx jl jsonnet kts ada adb ads awk bzl cob cbl cu cuda dts erb ejs hbs jinja j2 liquid less lean mdc ml mli mjml nix odin pas pp pro pug purs qml rake rkt scm rmd sol star styl tcl thrift tla twig vala vb vbs vim v wat zsh', 'text'),
  f('ole', 'Old Office container', '', 'mixed', true),
  f('binary', 'Unknown binary', '', 'mixed', true),
  f('empty', 'Empty file', '', 'mixed', true),
];

export const byId = new Map(FORMATS.map((x) => [x.id, x]));
export const byExt = new Map<string, Format>();
for (const x of FORMATS) for (const e of x.exts) if (!byExt.has(e)) byExt.set(e, x);
export const format = (id: string): Format => byId.get(id) ?? byId.get('binary')!;
