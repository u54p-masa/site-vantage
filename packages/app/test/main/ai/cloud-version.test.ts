// main/ai/cloud-version.ts の点群の版と、ETag と長さによる覚え(詳細設計 §15.8.3)。通信の口は PinSource の probe・fetchTo の偽。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CloudVersions, HIERARCHY_CHUNK_BYTES, cloudVersionsFile, type CloudVersionSource } from '../../../src/main/ai/cloud-version.ts';
import type { DataRef } from '../../../src/main/site-session.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const MIB = 1024 * 1024;

type FileName = 'metadata' | 'hierarchy' | 'octree';
interface FakeFile {
  bytes: Uint8Array | null;
  length: number;
  etag: string | null;
}
const nameOf = (ref: DataRef): FileName => ('prefixPath' in ref ? 'metadata' : 'layer' in ref ? (ref.file === 'hierarchy' ? 'hierarchy' : 'octree') : 'metadata');

/** データセットごとの 3 つのファイルを持つ偽の PinSource(probe・fetchTo だけ)。 */
class FakeSource implements CloudVersionSource {
  readonly data = new Map<number, Record<FileName, FakeFile>>();
  readonly fetches: { dataset: number; file: FileName; offset: number; size: number }[] = [];
  /** fetchTo の前に呼ぶ差し込み(失敗・取り消し)。 */
  before: ((dataset: number, file: FileName) => void) | null = null;
  /** 最初の試行で途中まで書いてから reset する(やり直しの再現)。 */
  retryOnce = false;

  set(dataset: number, files: Partial<Record<FileName, Partial<FakeFile>>>): void {
    const meta = new TextEncoder().encode(`{"dataset":${dataset}}`);
    const base: Record<FileName, FakeFile> = this.data.get(dataset) ?? {
      metadata: { bytes: meta, length: meta.length, etag: `"m${dataset}"` },
      hierarchy: { bytes: Uint8Array.from({ length: 1000 }, (_, i) => (i * 7 + dataset) & 0xff), length: 1000, etag: `"h${dataset}"` },
      octree: { bytes: null, length: 5000, etag: `"o${dataset}"` },
    };
    for (const name of ['metadata', 'hierarchy', 'octree'] as const) {
      const over = files[name];
      if (over === undefined) continue;
      base[name] = { ...base[name], ...over, length: over.length ?? over.bytes?.length ?? base[name].length };
    }
    this.data.set(dataset, base);
  }

  async probe(datasetId: number, ref: DataRef): Promise<{ size: number; etag: string | null }> {
    const f = this.data.get(datasetId)?.[nameOf(ref)];
    if (f === undefined) throw new Error('missing');
    return { size: f.length, etag: f.etag };
  }

  async fetchTo(datasetId: number, ref: DataRef, offset: number, size: number, sink: { write(c: Uint8Array): Promise<void>; reset(): Promise<void> }, signal: AbortSignal) {
    const file = nameOf(ref);
    this.fetches.push({ dataset: datasetId, file, offset, size });
    this.before?.(datasetId, file);
    if (signal.aborted) throw new Error('aborted');
    const f = this.data.get(datasetId)![file];
    const part = f.bytes!.subarray(offset, offset + size);
    await sink.reset();
    if (this.retryOnce) {
      await sink.write(Uint8Array.of(1, 2, 3));
      await sink.reset();
    }
    for (let at = 0; at < part.length; at += MIB) await sink.write(part.subarray(at, Math.min(part.length, at + MIB)));
    return { length: part.length, sha256: sha(part), etag: f.etag, total: f.length };
  }
}

const setup = () => {
  const dir = tmp();
  const file = cloudVersionsFile(dir);
  return { dir, file, versions: new CloudVersions(file), source: new FakeSource() };
};
const scope = { instanceUrl: 'https://a.example.com', siteId: 1 };
const signal = new AbortController().signal;
const hierarchyFetches = (s: FakeSource): number => s.fetches.filter((f) => f.file === 'hierarchy').length;

describe('cloud-version', () => {
  it('UT-1766 点群の版は metadata と hierarchy の SHA-256 と octree の全長', { timeout: 30_000 }, async () => {
    const { versions, source } = setup();
    const hierarchy = new Uint8Array(HIERARCHY_CHUNK_BYTES + 1);
    for (let i = 0; i < hierarchy.length; i += 4093) hierarchy[i] = i & 0xff;
    source.set(1, { hierarchy: { bytes: hierarchy }, octree: { length: 123_456_789 } });
    source.retryOnce = true;
    const out = await versions.compute(scope, source, [1], signal);
    expect(source.fetches.filter((f) => f.file === 'hierarchy').map((f) => [f.offset, f.size])).toEqual([
      [0, 64 * MIB],
      [64 * MIB, 1],
    ]);
    expect(out['1']).toEqual({ metadataSha256: sha(source.data.get(1)!.metadata.bytes!), hierarchySha256: sha(hierarchy), octreeLength: 123_456_789 });
  });

  describe('UT-1767 ETag と長さが覚えと同じなら求め直さず、ETag が無いファイルがあれば毎回求める', () => {
    it('a. 同じ ETag と長さなら 2 回目に hierarchy を読まない(覚えは userData/ai/cloud-versions.json)', async () => {
      const { dir, file, versions, source } = setup();
      source.set(1, {});
      const first = await versions.compute(scope, source, [1], signal);
      expect(file).toBe(join(dir, 'ai', 'cloud-versions.json'));
      expect(existsSync(file)).toBe(true);
      expect(await versions.compute(scope, source, [1], signal)).toEqual(first);
      expect(hierarchyFetches(source)).toBe(1);
      // 覚えはファイルから読み直しても効く。
      const again = new CloudVersions(file);
      expect(await again.compute(scope, source, [1], signal)).toEqual(first);
      expect(hierarchyFetches(source)).toBe(1);
      // 範囲(インスタンス・サイト)が違えば覚えを使わない。
      await versions.compute({ ...scope, siteId: 2 }, source, [1], signal);
      expect(hierarchyFetches(source)).toBe(2);
    });
    for (const [title, change] of [
      ['b. hierarchy の ETag が違う', { hierarchy: { etag: '"h-new"', bytes: Uint8Array.of(9, 9) } }],
      ['c. octree の長さが違う', { octree: { length: 6000 } }],
      ['d. metadata に ETag が無い', { metadata: { etag: null } }],
    ] as const) {
      it(`${title}なら求め直す`, async () => {
        const { versions, source, file } = setup();
        source.set(1, title.startsWith('d') ? change : {});
        const first = await versions.compute(scope, source, [1], signal);
        source.set(1, change);
        const second = await versions.compute(scope, source, [1], signal);
        expect(hierarchyFetches(source)).toBe(2);
        if (title.startsWith('b')) expect(second['1']?.hierarchySha256).toBe(sha(Uint8Array.of(9, 9)));
        if (title.startsWith('c')) expect(second['1']?.octreeLength).toBe(6000);
        if (title.startsWith('d')) {
          expect(second).toEqual(first);
          expect(existsSync(file)).toBe(false);
        }
      });
    }
  });

  it('UT-1768 求められないデータセットは確かめられないとして返し、覚えを書かない', async () => {
    const { versions, source, file } = setup();
    for (const id of [1, 2, 3, 4]) source.set(id, {});
    const controller = new AbortController();
    source.before = (dataset, f) => {
      if (dataset === 2 && f === 'hierarchy') throw new Error('500');
      if (dataset === 3 && f === 'hierarchy') controller.abort();
    };
    const out = await versions.compute(scope, source, [1, 2, 3, 4], controller.signal);
    expect(out['1']).not.toBeNull();
    expect(out).toMatchObject({ '2': null, '3': null, '4': null });
    const memo = JSON.parse(readFileSync(file, 'utf8')) as { entries: Record<string, unknown> };
    expect(Object.keys(memo.entries)).toEqual(['1:1@https://a.example.com']);
  });

  describe('UT-W953 cloud-version の分岐', () => {
    it('覚えのファイルの壊れは空として求め直す', async () => {
      const { versions, source, file } = setup();
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, '{broken');
      source.set(1, {});
      expect((await versions.compute(scope, source, [1], signal))['1']).not.toBeNull();
      expect(hierarchyFetches(source)).toBe(1);
      // 形の違う項目も捨てる。
      writeFileSync(file, JSON.stringify({ format: 1, entries: { '1:1@https://a.example.com': { files: {}, version: {} } } }));
      expect((await new CloudVersions(file).compute(scope, source, [1], signal))['1']).not.toBeNull();
      expect(hierarchyFetches(source)).toBe(2);
    });
    it('Content-Range の無い応答(probe の失敗)と、読んだ ETag が probe と違うときは null', async () => {
      const { versions, source } = setup();
      source.set(1, {});
      const failing: CloudVersionSource = {
        probe: async (id, ref) => {
          if (nameOf(ref) === 'octree') throw new Error('invalid range');
          return source.probe(id, ref);
        },
        fetchTo: (...args) => source.fetchTo(...args),
      };
      expect(await versions.compute(scope, failing, [1], signal)).toEqual({ '1': null });
      const changing: CloudVersionSource = {
        probe: (id, ref) => source.probe(id, ref),
        fetchTo: async (...args) => ({ ...(await source.fetchTo(...args)), etag: '"other"' }),
      };
      expect(await versions.compute(scope, changing, [1], signal)).toEqual({ '1': null });
    });
    it('最初から取り消されていれば全部 null で読まない', async () => {
      const { versions, source } = setup();
      source.set(1, {});
      const c = new AbortController();
      c.abort();
      expect(await versions.compute(scope, source, [1], c.signal)).toEqual({ '1': null });
      expect(source.fetches).toEqual([]);
    });
  });
});
