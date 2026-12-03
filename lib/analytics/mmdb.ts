import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

/**
 * Reads a MaxMind-format (.mmdb) database straight from disk, a few small
 * reads per lookup, so a 130 MB city database never has to sit in memory.
 * Format: https://maxmind.github.io/MaxMind-DB/
 */

const METADATA_MARKER = Buffer.concat([Buffer.from([0xab, 0xcd, 0xef]), Buffer.from('MaxMind.com')]);
const METADATA_MAX = 128 * 1024;
const BLOCK = 4096;
const MAX_BLOCKS = 2048;

type Source = (offset: number, length: number) => Buffer;

/** Decodes the data section's typed values. `base` is where pointers count from. */
export class MmdbDecoder {
  constructor(private read: Source, private base: number) {}

  private byte(offset: number) { return this.read(offset, 1)[0]; }

  private uint(offset: number, size: number): number {
    if (size === 0) return 0;
    const bytes = this.read(offset, size);
    let value = 0;
    for (const byte of bytes) value = value * 256 + byte;
    return value;
  }

  decode(offset: number): [unknown, number] {
    const control = this.byte(offset);
    let cursor = offset + 1;
    let type = control >> 5;
    if (type === 1) {
      const pointerSize = (control >> 3) & 0x3;
      const top = control & 0x7;
      let pointer: number;
      if (pointerSize === 0) { pointer = top * 256 + this.byte(cursor); cursor += 1; }
      else if (pointerSize === 1) { pointer = top * 65536 + this.uint(cursor, 2) + 2048; cursor += 2; }
      else if (pointerSize === 2) { pointer = top * 16777216 + this.uint(cursor, 3) + 526336; cursor += 3; }
      else { pointer = this.uint(cursor, 4); cursor += 4; }
      return [this.decode(this.base + pointer)[0], cursor];
    }
    if (type === 0) { type = 7 + this.byte(cursor); cursor += 1; }
    let size = control & 0x1f;
    if (size === 29) { size = 29 + this.byte(cursor); cursor += 1; }
    else if (size === 30) { size = 285 + this.uint(cursor, 2); cursor += 2; }
    else if (size === 31) { size = 65821 + this.uint(cursor, 3); cursor += 3; }

    switch (type) {
      case 2: return [this.read(cursor, size).toString('utf8'), cursor + size];
      case 3: return [this.read(cursor, 8).readDoubleBE(0), cursor + 8];
      case 4: return [Buffer.from(this.read(cursor, size)), cursor + size];
      case 5: case 6: case 9: case 10: return [this.uint(cursor, size), cursor + size];
      case 7: {
        const map: Record<string, unknown> = {};
        for (let index = 0; index < size; index += 1) {
          const [key, afterKey] = this.decode(cursor);
          const [value, afterValue] = this.decode(afterKey);
          map[String(key)] = value;
          cursor = afterValue;
        }
        return [map, cursor];
      }
      case 8: return [size === 4 ? this.read(cursor, 4).readInt32BE(0) : this.uint(cursor, size), cursor + size];
      case 11: {
        const array: unknown[] = [];
        for (let index = 0; index < size; index += 1) {
          const [value, next] = this.decode(cursor);
          array.push(value);
          cursor = next;
        }
        return [array, cursor];
      }
      case 14: return [size !== 0, cursor];
      case 15: return [this.read(cursor, 4).readFloatBE(0), cursor + 4];
      default: return [null, cursor + size];
    }
  }
}

/** 4 or 16 bytes, or null for anything that isn't a public address worth looking up. */
export function parseIp(input: string): Uint8Array | null {
  let ip = input.trim().replace(/^\[|\]$/g, '').split('%')[0];
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) ip = mapped[1];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.some((part) => part > 255)) return null;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224) return null;
    return Uint8Array.from(parts);
  }
  if (!ip.includes(':')) return null;
  let tail: number[] = [];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (v4) {
    tail = v4[1].split('.').map(Number);
    ip = `${ip.slice(0, -v4[1].length)}0:0`;
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - rest.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  const bytes = new Uint8Array(16);
  for (let index = 0; index < 8; index += 1) {
    const value = Number.parseInt(groups[index], 16);
    if (!/^[\da-f]{1,4}$/i.test(groups[index]) || Number.isNaN(value)) return null;
    bytes[index * 2] = value >> 8;
    bytes[index * 2 + 1] = value & 0xff;
  }
  if (tail.length) bytes.set(tail, 12);
  // Loopback, link-local and unique local addresses are never on the map.
  if (bytes.every((byte, index) => (index < 15 ? byte === 0 : byte <= 1)) || (bytes[0] & 0xfe) === 0xfc || (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80)) return null;
  return bytes;
}

export class MmdbReader {
  readonly metadata: Record<string, any>;
  private nodeCount: number;
  private recordSize: number;
  private nodeBytes: number;
  private treeSize: number;
  private ipv4Start = -1;
  private blocks = new Map<number, Buffer>();
  private decoder: MmdbDecoder;

  private constructor(private fd: number, private size: number) {
    const tailLength = Math.min(METADATA_MAX, size);
    const tail = Buffer.alloc(tailLength);
    readSync(fd, tail, 0, tailLength, size - tailLength);
    const marker = tail.lastIndexOf(METADATA_MARKER);
    if (marker < 0) throw new Error('Not a MaxMind database: no metadata found.');
    const start = marker + METADATA_MARKER.length;
    const metaDecoder = new MmdbDecoder((offset, length) => tail.subarray(offset, offset + length), start);
    this.metadata = metaDecoder.decode(start)[0] as Record<string, any>;
    this.nodeCount = Number(this.metadata.node_count);
    this.recordSize = Number(this.metadata.record_size);
    if (![24, 28, 32].includes(this.recordSize) || !this.nodeCount) throw new Error(`Unsupported database layout (record size ${this.recordSize}).`);
    this.nodeBytes = this.recordSize / 4;
    this.treeSize = this.nodeCount * this.nodeBytes;
    this.decoder = new MmdbDecoder((offset, length) => this.read(offset, length), this.treeSize + 16);
  }

  static open(path: string): MmdbReader {
    const fd = openSync(path, 'r');
    try { return new MmdbReader(fd, fstatSync(fd).size); }
    catch (error) { closeSync(fd); throw error; }
  }

  close() { try { closeSync(this.fd); } catch { /* already closed */ } }

  private block(index: number): Buffer {
    const cached = this.blocks.get(index);
    if (cached) {
      this.blocks.delete(index);
      this.blocks.set(index, cached);
      return cached;
    }
    const buffer = Buffer.alloc(BLOCK);
    const read = readSync(this.fd, buffer, 0, BLOCK, index * BLOCK);
    const block = read < BLOCK ? buffer.subarray(0, read) : buffer;
    this.blocks.set(index, block);
    if (this.blocks.size > MAX_BLOCKS) this.blocks.delete(this.blocks.keys().next().value!);
    return block;
  }

  private read(offset: number, length: number): Buffer {
    if (offset < 0 || offset + length > this.size) throw new Error('Read outside the database file.');
    const first = Math.floor(offset / BLOCK);
    const last = Math.floor((offset + length - 1) / BLOCK);
    if (first === last) return this.block(first).subarray(offset - first * BLOCK, offset - first * BLOCK + length);
    const out = Buffer.alloc(length);
    readSync(this.fd, out, 0, length, offset);
    return out;
  }

  private record(node: number, bit: number): number {
    const bytes = this.read(node * this.nodeBytes, this.nodeBytes);
    if (this.recordSize === 24) {
      const at = bit ? 3 : 0;
      return bytes[at] * 65536 + bytes[at + 1] * 256 + bytes[at + 2];
    }
    if (this.recordSize === 28) {
      return bit
        ? (bytes[3] & 0x0f) * 16777216 + bytes[4] * 65536 + bytes[5] * 256 + bytes[6]
        : (bytes[3] >> 4) * 16777216 + bytes[0] * 65536 + bytes[1] * 256 + bytes[2];
    }
    return bytes.readUInt32BE(bit ? 4 : 0);
  }

  private startNode(bytes: Uint8Array): number {
    if (bytes.length === 16 || Number(this.metadata.ip_version) === 4) return 0;
    if (this.ipv4Start < 0) {
      let node = 0;
      for (let index = 0; index < 96 && node < this.nodeCount; index += 1) node = this.record(node, 0);
      this.ipv4Start = node;
    }
    return this.ipv4Start;
  }

  /** The record for an address, or null when the database has nothing for it. */
  lookup(ip: string): Record<string, any> | null {
    const bytes = parseIp(ip);
    if (!bytes) return null;
    if (bytes.length === 16 && Number(this.metadata.ip_version) === 4) return null;
    let node = this.startNode(bytes);
    const bits = bytes.length * 8;
    for (let index = 0; index < bits && node < this.nodeCount; index += 1) {
      node = this.record(node, (bytes[index >> 3] >> (7 - (index & 7))) & 1);
    }
    if (node <= this.nodeCount) return null;
    const value = this.decoder.decode(this.treeSize + (node - this.nodeCount))[0];
    return value && typeof value === 'object' ? value as Record<string, any> : null;
  }
}
