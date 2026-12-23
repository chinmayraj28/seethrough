import type { View } from './contract';

const v = (id: string, label: string, load: View['load']): View => ({ id, label, load });

const source = v('source', 'Source', () => import('../renderers/code'));
const archive = v('contents', 'Contents', () => import('../renderers/archive'));
const table = v('table', 'Table', () => import('../renderers/sheet'));
const tree = v('tree', 'Tree', () => import('../renderers/tree'));
export const bytes = v('bytes', 'Bytes', () => import('../renderers/bytes'));

/** Views for each format, best first. "Bytes" is added to every file. */
export const VIEWS: Record<string, View[]> = {
  pdf: [v('pages', 'Pages', () => import('../renderers/pdf'))],
  docx: [v('page', 'Document', () => import('../renderers/docx')), archive],
  doc: [v('page', 'Text', () => import('../renderers/ole'))],
  ppt: [v('page', 'Text', () => import('../renderers/ole'))],
  ole: [v('page', 'Contents', () => import('../renderers/ole'))],
  pptx: [v('slides', 'Slides', () => import('../renderers/pptx')), archive],
  odt: [v('page', 'Document', () => import('../renderers/odf')), archive],
  odp: [v('page', 'Slides', () => import('../renderers/odf')), archive],
  rtf: [v('page', 'Document', () => import('../renderers/rtf')), source],
  iwork: [v('page', 'Preview', () => import('../renderers/iwork')), archive],
  epub: [v('book', 'Book', () => import('../renderers/epub')), archive],
  comic: [v('pages', 'Pages', () => import('../renderers/comic')), archive],
  markdown: [v('page', 'Document', () => import('../renderers/markdown')), source],
  html: [v('page', 'Page', () => import('../renderers/html')), source],
  ipynb: [v('page', 'Notebook', () => import('../renderers/ipynb')), tree],
  eml: [v('message', 'Message', () => import('../renderers/email')), source],
  msg: [v('message', 'Message', () => import('../renderers/email'))],
  mbox: [v('message', 'Messages', () => import('../renderers/email')), source],
  vcf: [v('cards', 'Contacts', () => import('../renderers/vcf')), source],
  ics: [v('agenda', 'Events', () => import('../renderers/ics')), source],

  sheet: [table, archive],
  csv: [table, source],
  sqlite: [v('db', 'Tables', () => import('../renderers/sqlite'))],
  parquet: [v('table', 'Table', () => import('../renderers/parquet'))],
  json: [tree, source],
  jsonl: [tree, source],
  yaml: [source, tree],
  toml: [source, tree],
  xml: [tree, source],
  plist: [tree],
  msgpack: [tree],
  torrent: [tree],
  npy: [v('array', 'Array', () => import('../renderers/npy'))],
  pickle: [v('ops', 'Contents', () => import('../renderers/pickle'))],
  safetensors: [v('tensors', 'Tensors', () => import('../renderers/tensors'))],

  image: [v('picture', 'Picture', () => import('../renderers/image'))],
  svg: [v('picture', 'Picture', () => import('../renderers/image')), source],
  heic: [v('picture', 'Picture', () => import('../renderers/heic'))],
  tiff: [v('picture', 'Picture', () => import('../renderers/tiff'))],
  raw: [v('picture', 'Preview', () => import('../renderers/raw'))],
  psd: [v('picture', 'Layers', () => import('../renderers/psd'))],
  pixmap: [v('picture', 'Picture', () => import('../renderers/pixmap'))],
  dicom: [v('scan', 'Scan', () => import('../renderers/dicom'))],

  audio: [v('listen', 'Listen', () => import('../renderers/audio'))],
  video: [v('watch', 'Watch', () => import('../renderers/video'))],
  midi: [v('roll', 'Piano roll', () => import('../renderers/midi'))],
  subtitles: [v('lines', 'Lines', () => import('../renderers/subtitles')), source],

  model: [v('model', 'Model', () => import('../renderers/model'))],
  gcode: [v('model', 'Toolpath', () => import('../renderers/model')), source],
  geo: [v('map', 'Map', () => import('../renderers/geo')), source],
  font: [v('specimen', 'Specimen', () => import('../renderers/font'))],

  archive: [archive],
  exe: [v('program', 'Program', () => import('../renderers/exe'))],
  wasm: [v('program', 'Module', () => import('../renderers/exe'))],
  class: [v('program', 'Class', () => import('../renderers/exe'))],
  cert: [v('cert', 'Certificate', () => import('../renderers/cert'))],
  pcap: [v('packets', 'Packets', () => import('../renderers/pcap'))],
  shortcut: [v('target', 'Target', () => import('../renderers/shortcut'))],
  diff: [v('diff', 'Changes', () => import('../renderers/diff')), source],

  mobi: [v('book', 'Book', () => import('../renderers/mobi'))],
  fb2: [v('book', 'Book', () => import('../renderers/fb2')), source],
  arrow: [v('table', 'Table', () => import('../renderers/arrow'))],
  avro: [v('table', 'Records', () => import('../renderers/avro'))],
  hdf5: [v('data', 'Datasets', () => import('../renderers/hdf5'))],
  nbt: [v('tree', 'Tree', () => import('../renderers/tree'))],
  design: [v('picture', 'Preview', () => import('../renderers/design'))],
  lottie: [v('play', 'Animation', () => import('../renderers/lottie'))],
  excalidraw: [v('picture', 'Drawing', () => import('../renderers/excalidraw')), source],
  nifti: [v('scan', 'Slices', () => import('../renderers/nifti'))],
  fits: [v('picture', 'Image', () => import('../renderers/fits'))],
  cad: [v('model', 'Model', () => import('../renderers/cad')), source],
  dxf: [v('drawing', 'Drawing', () => import('../renderers/dxf')), source],
  molecule: [v('model', 'Structure', () => import('../renderers/molecule')), source],
  pointcloud: [v('model', 'Points', () => import('../renderers/pointcloud'))],
  shp: [v('map', 'Map', () => import('../renderers/geo'))],
  disk: [v('disk', 'Partitions', () => import('../renderers/disk'))],
  bytecode: [v('program', 'Contents', () => import('../renderers/exe'))],
  rom: [v('cart', 'Cartridge', () => import('../renderers/rom'))],

  code: [source],
  text: [source],
  binary: [],
  empty: [],
};
