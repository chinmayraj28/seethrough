/** Collects files from a drop, walking into any folders. */
export async function fromDrop(t: DataTransfer): Promise<File[]> {
  const max = 500;
  const entries = [...t.items].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.() ?? null);
  const flat = [...t.files];
  if (!entries.some((e) => e?.isDirectory)) return flat.slice(0, max);
  const out: File[] = [];
  const walk = async (e: FileSystemEntry | null, deep: number): Promise<void> => {
    if (!e || out.length >= max || deep > 12 || e.name === '.DS_Store') return;
    if (e.isFile) {
      const f = await new Promise<File | null>((ok) => (e as FileSystemFileEntry).file(ok, () => ok(null)));
      if (f && out.length < max) out.push(f);
      return;
    }
    const r = (e as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((ok) => r.readEntries(ok, () => ok([])));
      if (!some.length) break;
      for (const x of some) await walk(x, deep + 1);
    }
  };
  for (const e of entries) await walk(e, 0);
  return out;
}

/** Files on the clipboard, or its text as a file. */
export function fromPaste(t: DataTransfer): File[] {
  if (t.files.length) return [...t.files];
  const text = t.getData('text/plain');
  return text ? [new File([text], 'pasted.txt')] : [];
}

/** Control characters in a name can disguise its ending, so show them as gaps. */
export const plainName = (n: string) => n.replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '\u00b7').split(/[/\\]/).pop()!.slice(0, 200) || 'file';
