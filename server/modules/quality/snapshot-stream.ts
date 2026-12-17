import { JSONParser } from '@streamparser/json';
import { createHash } from 'crypto';
import { Readable, Writable } from 'stream';
import { pipeline } from 'stream/promises';
import { createGzip, createGunzip } from 'zlib';

/** Keep both serialization and compression bounded, including under slow DB writes. */
export async function* jsonChunks(value: Record<string, unknown>) {
  yield '{';
  let first = true;
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue;
    yield `${first ? '' : ','}${JSON.stringify(key)}:`;
    first = false;
    if (!Array.isArray(item)) {
      yield JSON.stringify(item);
      continue;
    }
    yield '[';
    for (let index = 0; index < item.length; index += 100) {
      yield `${index ? ',' : ''}${JSON.stringify(item.slice(index, index + 100)).slice(1, -1)}`;
    }
    yield ']';
  }
  yield '}';
}

export async function writeCompressedSnapshot(
  value: Record<string, unknown>,
  chunkSize: number,
  write: (chunk: string, index: number) => Promise<void>,
): Promise<{ checksum: string; chunkCount: number }> {
  // A multiple of three bytes makes independently encoded Base64 chunks joinable.
  const byteLimit = Math.floor(chunkSize / 4) * 3;
  if (byteLimit < 3) throw new Error('Snapshot chunk size must be at least 4');
  const hash = createHash('sha256');
  let chunkCount = 0;
  async function* input() {
    for await (const text of jsonChunks(value)) {
      hash.update(text);
      yield text;
    }
  }
  await pipeline(Readable.from(input()), createGzip(), async (source) => {
    const pending = Buffer.allocUnsafe(byteLimit);
    let used = 0;
    for await (const part of source) {
      const bytes = part as Buffer;
      for (let offset = 0; offset < bytes.length;) {
        const length = Math.min(byteLimit - used, bytes.length - offset);
        bytes.copy(pending, used, offset, offset + length);
        used += length;
        offset += length;
        if (used === byteLimit) {
          await write(pending.toString('base64'), ++chunkCount);
          used = 0;
        }
      }
    }
    if (used) await write(pending.subarray(0, used).toString('base64'), ++chunkCount);
  });
  return { checksum: hash.digest('hex'), chunkCount };
}

/** Parse directly from decompressed bytes; never retain the full JSON text. */
export async function readSnapshot<T>(
  chunks: Iterable<string>,
  compressed: boolean,
  expectedChecksum?: string,
): Promise<T> {
  const parser = new JSONParser({ paths: ['$'], keepStack: true, stringBufferSize: 64 * 1024 });
  const hash = createHash('sha256');
  let result: T | undefined;
  parser.onValue = ({ value }) => { result = value as T; };
  async function* input() {
    let remainder = '';
    for (const text of chunks) {
      for (let index = 0; index < text.length; index += 64 * 1024) {
        const part = text.slice(index, index + 64 * 1024);
        if (!compressed) {
          const combined = remainder + part;
          const last = combined.charCodeAt(combined.length - 1);
          const length = last >= 0xd800 && last <= 0xdbff ? combined.length - 1 : combined.length;
          if (length) yield Buffer.from(combined.slice(0, length));
          remainder = combined.slice(length);
          continue;
        }
        const combined = remainder + part;
        const length = combined.length - combined.length % 4;
        if (length) yield Buffer.from(combined.slice(0, length), 'base64');
        remainder = combined.slice(length);
      }
    }
    if (remainder) {
      if (compressed) throw new Error('Snapshot Base64 data is incomplete');
      yield Buffer.from(remainder);
    }
  }
  const sink = new Writable({
    write(part: Buffer, _encoding, callback) {
      try { hash.update(part); parser.write(part); callback(); }
      catch (error) { callback(error as Error); }
    },
  });
  if (compressed) await pipeline(Readable.from(input()), createGunzip(), sink);
  else await pipeline(Readable.from(input()), sink);
  if (!parser.isEnded) parser.end();
  if (result === undefined) throw new Error('Snapshot JSON is incomplete');
  if (expectedChecksum && hash.digest('hex') !== expectedChecksum) {
    throw new Error('Snapshot failed checksum validation');
  }
  return result;
}
