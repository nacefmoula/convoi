import { crc32 as nodeCrc32, deflateRawSync } from 'node:zlib';

export interface ZipEntry {
  name: string;
  content: Buffer;
}

const MAX_ZIP_BYTES = 0xffffffff;
const MAX_ENTRIES = 0xffff;

/** Date et heure au format du ZIP (deux secondes près). */
function dosTime(date: Date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/**
 * Archive ZIP produite au fur et à mesure : un seul fichier en mémoire à la fois, même pour un mois de factures avec leurs scans.
 * Les textes sont compressés, les PDF rangés tels quels (ils le sont déjà).
 */
export async function* zipStream(entries: AsyncIterable<ZipEntry>, at = new Date()): AsyncGenerator<Buffer> {
  const { time, day } = dosTime(at);
  const directory: Buffer[] = [];
  let offset = 0;
  for await (const { name, content } of entries) {
    const path = Buffer.from(name, 'utf8');
    const stored = name.endsWith('.pdf');
    const data = stored ? content : deflateRawSync(content);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6); // noms en UTF-8
    header.writeUInt16LE(stored ? 0 : 8, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(day, 12);
    header.writeUInt32LE(crc32(content), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(content.length, 22);
    header.writeUInt16LE(path.length, 26);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    header.copy(entry, 6, 4, 30); // mêmes champs que l'en-tête, un cran plus loin
    entry.writeUInt32LE(offset, 42);
    directory.push(entry, path);

    offset += header.length + path.length + data.length;
    if (offset > MAX_ZIP_BYTES || directory.length / 2 > MAX_ENTRIES) throw new Error('Archive trop volumineuse');
    yield Buffer.concat([header, path, data]);
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  yield Buffer.concat([central, end]);
}

let table: Uint32Array | undefined;
/** `zlib.crc32` n'existe qu'à partir de Node 22.2 : calcul équivalent pour Node 20. */
export function crc32(data: Buffer): number {
  if (typeof nodeCrc32 === 'function') return nodeCrc32(data);
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of data) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
