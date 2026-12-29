// Original ZIP container writer for bank-recon-workpaper. No third-party code is used.

import { deflateRawSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let value = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    value = CRC_TABLE[(value ^ buffer[index]) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function dosTimestamp(date) {
  const valid = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date('2026-01-01T00:00:00Z');
  const year = Math.min(2107, Math.max(1980, valid.getUTCFullYear()));
  const month = valid.getUTCMonth() + 1;
  const day = valid.getUTCDate();
  const hours = valid.getUTCHours();
  const minutes = valid.getUTCMinutes();
  const seconds = Math.floor(valid.getUTCSeconds() / 2);
  return {
    time: (hours << 11) | (minutes << 5) | seconds,
    date: ((year - 1980) << 9) | (month << 5) | day,
  };
}

/**
 * Build a ZIP archive from named byte entries using the standard local-header,
 * central-directory, and end-of-central-directory records. Deflate is used when
 * it makes an entry smaller; otherwise the entry is stored.
 */
export function buildZip(entries, created = new Date()) {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('ZIP requires at least one entry');
  if (entries.length > 0xfffe) throw new Error('ZIP has too many entries');

  const { time, date } = dosTimestamp(created);
  const chunks = [];
  const central = [];
  let offset = 0;
  const seen = new Set();

  for (const entry of entries) {
    if (typeof entry?.name !== 'string' || entry.name.length === 0) throw new Error('ZIP entry name is missing');
    if (seen.has(entry.name)) throw new Error(`ZIP entry name is duplicated: ${entry.name}`);
    seen.add(entry.name);
    const name = Buffer.from(entry.name, 'utf8');
    const original = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const compressed = deflateRawSync(original, { level: 6 });
    const useDeflate = compressed.length < original.length;
    const payload = useDeflate ? compressed : original;
    const method = useDeflate ? 8 : 0;
    const flags = 0x0800;
    const checksum = crc32(original);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(time, 10);
    localHeader.writeUInt16LE(date, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(original.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localHeader.writeUInt16LE(0, 28);
    chunks.push(localHeader, name, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(time, 12);
    centralHeader.writeUInt16LE(date, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(original.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    central.push(centralHeader, name);

    offset += localHeader.length + name.length + payload.length;
    if (offset > 0xffffffff) throw new Error('ZIP archive exceeds the classic ZIP size limit');
  }

  const centralOffset = offset;
  let centralSize = 0;
  for (const chunk of central) centralSize += chunk.length;
  if (centralOffset + centralSize > 0xffffffff) throw new Error('ZIP archive exceeds the classic ZIP size limit');

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, ...central, end]);
}
