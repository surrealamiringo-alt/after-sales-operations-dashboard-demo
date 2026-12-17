import { createHash, randomBytes } from 'crypto';
import { gzipSync, gunzipSync } from 'zlib';
import { jsonChunks, readSnapshot, writeCompressedSnapshot } from './snapshot-stream';

describe('streaming snapshots', () => {
  const data = {
    scopes: [{ sourceId: 'sheet', weeks: ['2026-W50'] }],
    records: Array.from({ length: 321 }, (_, index) => ({
      id: `row-${index}`, detail: `中文😀 引号" 换行\n ${randomBytes(16).toString('hex')}`,
    })),
    missing: undefined,
  };

  it('round trips multi-chunk gzip data with a compatible checksum and bounded chunks', async () => {
    const chunks: string[] = [];
    const { checksum, chunkCount } = await writeCompressedSnapshot(data, 128, async (chunk) => {
      await Promise.resolve();
      expect(chunk.length).toBeLessThanOrEqual(128);
      chunks.push(chunk);
    });
    expect(chunkCount).toBeGreaterThan(2);
    expect(chunkCount).toBe(chunks.length);
    const raw = gunzipSync(Buffer.from(chunks.join(''), 'base64')).toString('utf8');
    expect(raw).toBe(JSON.stringify(data));
    expect(checksum).toBe(createHash('sha256').update(raw).digest('hex'));
    expect(await readSnapshot(chunks, true, checksum)).toEqual(JSON.parse(raw));
  });

  it('loads legacy gzip with arbitrary Base64 boundaries and raw JSON with split Unicode', async () => {
    const raw = JSON.stringify(data);
    const payload = gzipSync(raw).toString('base64');
    const chunks = Array.from({ length: Math.ceil(payload.length / 7) }, (_, index) => payload.slice(index * 7, index * 7 + 7));
    expect(await readSnapshot(chunks, true)).toEqual(JSON.parse(raw));
    expect(await readSnapshot(raw.split(''), false)).toEqual(JSON.parse(raw));
  });

  it('rejects corrupt, incomplete, and mismatched snapshots', async () => {
    const payload = gzipSync(JSON.stringify(data)).toString('base64');
    await expect(readSnapshot([payload], true, 'bad-checksum')).rejects.toThrow('checksum');
    await expect(readSnapshot([payload.slice(0, -5)], true)).rejects.toThrow();
    await expect(readSnapshot(['{"records":['], false)).rejects.toThrow();
    await expect(writeCompressedSnapshot(data, 128, async () => { throw new Error('DB unavailable'); })).rejects.toThrow('DB unavailable');
  });

  it('serializes empty collections and omitted fields using ordinary JSON semantics', async () => {
    const parts = [];
    for await (const part of jsonChunks({ empty: [], missing: undefined, flag: false, value: null })) parts.push(part);
    expect(parts.join('')).toBe('{"empty":[],"flag":false,"value":null}');
  });
});
