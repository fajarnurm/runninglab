import { Unzip, UnzipInflate } from "fflate";

// Read activity entries in memory. Archive paths are never written to disk.
export async function readActivityArchive(archive: File): Promise<File[]> {
  const entries: File[] = [];
  const unzip = new Unzip((entry) => {
    if (!/\.(fit|gpx)$/i.test(entry.name)) return;
    const parts: ArrayBuffer[] = [];
    entry.ondata = (error, data, final) => {
      if (error) throw error;
      if (data.length) parts.push(data.slice().buffer as ArrayBuffer);
      if (final) {
        const name = entry.name.split(/[\\/]/).at(-1) || entry.name;
        entries.push(new File(parts, name, { lastModified: archive.lastModified }));
      }
    };
    entry.start();
  });
  unzip.register(UnzipInflate);
  const reader = archive.stream().getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      unzip.push(value);
    }
    unzip.push(new Uint8Array(), true);
  } finally {
    reader.releaseLock();
  }
  if (!entries.length) throw new Error("ZIP does not contain any FIT or GPX files.");
  return entries;
}
