// tiled-repository.ts(詳細設計 §19.4.7・§19.3.4)。メモリの保存先(§14.11.2)と失敗の差し込みで、base と work の写し方を確かめる。
import { describe, expect, it, vi } from 'vitest';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import { StorageError, type PlacementScope, type RecordId } from '../../../src/main/model3d/storage-provider.ts';
import { TILED_IO_CHUNK, TiledRepository, svtilesFileName } from '../../../src/main/mesh-tiled/tiled-repository.ts';
import { writeMeshGlbAt } from '../../../src/main/mesh/mesh-glb.ts';
import { bboxOf } from '../../../src/main/mesh-tiled/tiled-finish.ts';
import { type TiledManifest, type TiledTile, parseTiledManifest } from '../../../src/shared/mesh-tiled-api.ts';
import { normalizeFileName } from '../../../src/shared/model3d-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { MemoryWorkFiles, buildWork } from './tiled-files-fixture.ts';

const SCOPE: PlacementScope = { instanceUrl: 'https://ivion.example', siteId: 7 };
const OP = '33333333-3333-4333-8333-333333333333';

function seqUuid(): () => string {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
}

function setup(maxFileBytes?: number) {
  const storage = new MemoryStorageProvider({ guarantee: 'A', ...(maxFileBytes === undefined ? {} : { maxFileBytes }) });
  const repo = new TiledRepository(storage, { uuid: seqUuid(), now: () => new Date('2026-11-04T09:00:00.000Z') });
  return { storage, repo };
}

const tileNames = (t: TiledTile): string[] => [...(t.levels ?? []).map((l) => l.file), ...(t.marks === undefined ? [] : [t.marks.file])];

/** 保存した結果 R1(A1・B1 が済み)を開き、A1 だけをやり直した作業(A1 の src が work の g2、B1 の src が base)。 */
async function redoneWork() {
  const { storage, repo } = setup();
  const first = new MemoryWorkFiles();
  const w0 = buildWork({ A1: {}, B1: {} }, first).manifest;
  const saved = await repo.save({ scope: SCOPE, manifest: w0, files: first, name: 'R1', overwrite: false, lod: null });
  if (!saved.ok || saved.value.state !== 'saved') throw new Error('save R1');
  const files = new MemoryWorkFiles();
  const opened = await repo.open(SCOPE, saved.value.resultId, files);
  if (!opened.ok) throw new Error('open');
  const redo = buildWork({ A1: { gen: 2 }, B1: {} }, new MemoryWorkFiles());
  for (const [n, b] of redo.bytes) if (n.startsWith('A1-g2-')) files.files.set(n, b);
  const a1 = redo.manifest.tiles.find((t) => t.name === 'A1')!;
  const work: TiledManifest = { ...opened.value, tiles: opened.value.tiles.map((t) => (t.name === 'A1' ? a1 : t)), work: { ...opened.value.work!, dirty: true } };
  files.manifest = work;
  files.log.length = 0;
  return { storage, repo, files, work, r1: saved.value };
}

describe('tiled-repository', () => {
  it('UT-2497 新しい名前で保存すると work のファイルを prepare、base のファイルを prepareCopy で写し、format sv-mesh-tiled の記録を putResult で成立させる(AC-587)', async () => {
    const { storage, repo, files, work, r1 } = await redoneWork();
    const prepare = vi.spyOn(storage, 'prepare');
    const copy = vi.spyOn(storage, 'prepareCopy');
    const put = vi.spyOn(storage, 'putResult');
    const r = await repo.save({ scope: SCOPE, manifest: work, files, name: 'R2', overwrite: false, lod: null });
    expect(r.ok && r.value.state).toBe('saved');
    if (!r.ok || r.value.state !== 'saved') return;
    expect(prepare.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
      [{ kind: 'results', scope: SCOPE }, 'model', 'A1-g2-l0.glb'],
      [{ kind: 'results', scope: SCOPE }, 'model', 'A1-g2-l1.glb'],
      [{ kind: 'results', scope: SCOPE }, 'model', 'A1-g2-l2.glb'],
      [{ kind: 'results', scope: SCOPE }, 'marks', 'A1-g2-marks.bin'],
    ]);
    expect(copy.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual(
      ['B1-g1-l0.glb', 'B1-g1-l1.glb', 'B1-g1-l2.glb', 'B1-g1-marks.bin'].map((n) => [{ area: 'result', scope: SCOPE, id: r1.resultId, name: n }, n.endsWith('.bin') ? 'marks' : 'model', n]),
    );
    const [scope, id, content, names, expected] = put.mock.calls[0]!;
    expect([scope, id, expected]).toEqual([SCOPE, null, null]);
    const record = content as TiledManifest;
    expect(record.format).toBe('sv-mesh-tiled');
    expect(record.name).toBe('R2');
    expect(record.savedAt).toBe('2026-11-04T09:00:00.000Z');
    expect(record).not.toHaveProperty('work');
    for (const t of record.tiles) {
      expect(t).not.toHaveProperty('src');
      expect(t).not.toHaveProperty('deleted');
    }
    expect(parseTiledManifest(record).ok).toBe(true);
    expect(names).toEqual(work.tiles.flatMap(tileNames));
    // 成立の後: base = 新しい結果・dirty 偽・全ファイルが base で、work のファイルが無い。
    expect(r.value.manifest.work).toEqual({ state: 'done', base: { resultId: r.value.resultId, version: r.value.version }, dirty: false });
    expect(r.value.manifest.tiles.filter((t) => t.levels !== undefined).every((t) => t.src === 'base')).toBe(true);
    expect(files.manifest).toEqual(r.value.manifest);
    expect(files.files.size).toBe(0);
    // 保存した記録のファイルが読める。
    const st = await storage.statFile({ area: 'result', scope: SCOPE, id: r.value.resultId as RecordId, name: 'B1-g1-l0.glb' });
    expect(st.size).toBe(work.tiles.find((t) => t.name === 'B1')!.levels![0].bytes);
  });

  it('UT-2498 上書きの保存は base のファイルを写さず、名前が使われていれば nameTaken', async () => {
    // a. R1 に上書き。
    {
      const { storage, repo, files, work, r1 } = await redoneWork();
      const prepare = vi.spyOn(storage, 'prepare');
      const copy = vi.spyOn(storage, 'prepareCopy');
      const put = vi.spyOn(storage, 'putResult');
      const r = await repo.save({ scope: SCOPE, manifest: work, files, name: 'R1', overwrite: true, lod: null });
      expect(r.ok && r.value.state === 'saved' && r.value.resultId).toBe(r1.resultId);
      expect(prepare.mock.calls.map((c) => c[3]).filter((n) => n.startsWith('B1'))).toEqual([]);
      expect(copy).not.toHaveBeenCalled();
      expect(put.mock.calls[0]![1]).toBe(r1.resultId);
      expect(put.mock.calls[0]![4]).toBe(r1.version);
      expect(put.mock.calls[0]![3]).toContain('B1-g1-l0.glb');
      // 記録が同じ名前を参照し続ける(B1 のファイルが残り、A1 の前の世代は消える)。
      expect((await storage.statFile({ area: 'result', scope: SCOPE, id: r1.resultId as RecordId, name: 'B1-g1-l0.glb' })).size).toBeGreaterThan(0);
      await expect(storage.statFile({ area: 'result', scope: SCOPE, id: r1.resultId as RecordId, name: 'A1-g1-l0.glb' })).rejects.toMatchObject({ kind: 'notFound' });
    }
    // b. 別の結果の名前で overwrite 偽。
    {
      const { storage, repo, files, work } = await redoneWork();
      const prepare = vi.spyOn(storage, 'prepare');
      expect(await repo.save({ scope: SCOPE, manifest: work, files, name: 'R1', overwrite: false, lod: null })).toEqual(ok({ state: 'nameTaken' }));
      expect(prepare).not.toHaveBeenCalled();
      expect(files.log).toEqual([]);
    }
    // c. 実行中・止めた作業。
    for (const state of ['running', 'paused'] as const) {
      const { storage, repo, files, work } = await redoneWork();
      const put = vi.spyOn(storage, 'putResult');
      expect(await repo.save({ scope: SCOPE, manifest: { ...work, work: { state, dirty: true } }, files, name: 'R9', overwrite: false, lod: null })).toEqual(err('busy'));
      expect(put).not.toHaveBeenCalled();
      expect(files.log).toEqual([]);
    }
  });

  it('UT-2499 putResult が失敗した保存では途中の結果を変えない', async () => {
    const cases = {
      a: (s: MemoryStorageProvider) => vi.spyOn(s, 'putResult').mockRejectedValueOnce(new StorageError('network')),
      b: (s: MemoryStorageProvider) => {
        const real = s.prepare.bind(s);
        let n = 0;
        vi.spyOn(s, 'prepare').mockImplementation(async (...a) => (++n === 2 ? Promise.reject(new StorageError('noSpace')) : real(...a)));
      },
    };
    for (const [name, inject] of Object.entries(cases)) {
      const { storage, repo, files, work } = await redoneWork();
      inject(storage);
      const abort = vi.spyOn(storage, 'abortOperation');
      const before = new Map(files.files);
      const r = await repo.save({ scope: SCOPE, manifest: work, files, name: 'R2', overwrite: false, lod: null });
      expect(r.ok, name).toBe(false);
      expect(files.manifest, name).toEqual(work);
      expect(files.files, name).toEqual(before);
      expect(abort, name).toHaveBeenCalledTimes(1);
      expect((await storage.listResults(SCOPE)).records.map((x) => (x.content.content as TiledManifest).name), name).toEqual(['R1']);
    }
    // c. 上書きの save で putResult が版の競合。
    const { repo, files, work } = await redoneWork();
    const stale: TiledManifest = { ...work, work: { ...work.work!, base: { ...work.work!.base!, version: 'stale' } } };
    files.manifest = stale;
    expect(await repo.save({ scope: SCOPE, manifest: stale, files, name: 'R1', overwrite: true, lod: null })).toEqual(err('conflict'));
    expect(files.manifest).toEqual(stale);
    expect(files.files.has('A1-g2-l0.glb')).toBe(true);
  });

  it('UT-2500 保存と登録の準備は目録と各ファイルに maxFileBytes を当て、超えるタイルの名前を添えて tooLarge', async () => {
    const files = new MemoryWorkFiles();
    const { manifest } = buildWork({ A1: {}, B2: {} }, files);
    const B = Math.max(...manifest.tiles.flatMap((t) => [...(t.levels ?? []).map((l) => l.bytes), t.marks?.bytes ?? 0]));
    const contentBytes = new TextEncoder().encode(JSON.stringify(manifest)).byteLength;
    const big = Math.max(B, contentBytes) * 2;
    // a. 全ファイルが上限以下なら進む。
    {
      const { repo } = setup(big);
      expect((await repo.save({ scope: SCOPE, manifest, files, name: 'S', overwrite: false, lod: null })).ok).toBe(true);
    }
    // b. B2 の l1 だけ上限 + 1。
    {
      const { storage, repo } = setup(big);
      const over: TiledManifest = { ...manifest, tiles: manifest.tiles.map((t) => (t.name === 'B2' ? { ...t, levels: [t.levels![0], { ...t.levels![1], bytes: big + 1 }, t.levels![2]] as const } : t)) };
      const prepare = vi.spyOn(storage, 'prepare');
      expect(await repo.save({ scope: SCOPE, manifest: over, files, name: 'S', overwrite: false, lod: null })).toEqual(ok({ state: 'tooLarge', tile: 'B2' }));
      expect(await repo.prepareLibrary({ scope: SCOPE, manifest: over, files, name: 'S', opId: OP, lod: null, onProgress: () => undefined })).toEqual(ok({ state: 'tooLarge', tile: 'B2' }));
      expect(prepare).not.toHaveBeenCalled();
    }
    // c. 目録が上限 + 1(ファイルは収まる)。
    {
      const { storage, repo } = setup(B);
      const prepare = vi.spyOn(storage, 'prepare');
      expect(await repo.save({ scope: SCOPE, manifest, files, name: 'S', overwrite: false, lod: null })).toEqual(ok({ state: 'tooLarge', tile: null }));
      expect(prepare).not.toHaveBeenCalled();
    }
  });

  it('UT-2512 開き直しの戻りの目録は記録の name・savedAt を持ち、置き場に書く目録は持たない', async () => {
    const { repo } = setup();
    const first = new MemoryWorkFiles();
    const w0 = buildWork({ A1: {}, B1: {} }, first).manifest;
    const saved = await repo.save({ scope: SCOPE, manifest: w0, files: first, name: 'タイル 保存', overwrite: false, lod: null });
    if (!saved.ok || saved.value.state !== 'saved') throw new Error('save');
    const files = new MemoryWorkFiles();
    const opened = await repo.open(SCOPE, saved.value.resultId, files);
    if (!opened.ok) throw new Error('open');
    expect(opened.value.name).toBe('タイル 保存');
    expect(opened.value.savedAt).toBe(saved.value.record.savedAt);
    expect(files.manifest?.name).toBeUndefined();
    expect(files.manifest?.savedAt).toBeUndefined();
    const { name: _n, savedAt: _s, ...rest } = opened.value;
    expect(files.manifest).toEqual(rest);
  });

  it('UT-2501 開き直しはファイルを写さず base を指す途中の結果を作り、tile-glb は保存先から 16 MiB ずつ読む', async () => {
    const { storage, repo } = setup();
    // 40 MiB の A1 の l0(頂点 160 万・面 160 万。40 MiB を超え 48 MiB 以下)。
    const n = 1_600_000;
    const vertices = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) vertices.set([-9 + (i % 1000) * 0.001, -9 + Math.floor(i / 1000) * 0.001, 1], 3 * i);
    const faces = new Uint32Array(3 * n);
    for (let i = 0; i < n; i++) faces.set([i, (i + 1) % n, (i + 2) % n], 3 * i);
    const mesh = { vertices, colors: new Uint8Array(3 * n).fill(5), faces, marks: new Uint8Array(n), distances: new Float32Array(n) };
    const first = new MemoryWorkFiles();
    const w0 = buildWork({ A1: { mesh }, B1: {} }, first).manifest;
    const saved = await repo.save({ scope: SCOPE, manifest: w0, files: first, name: 'R1', overwrite: false, lod: null });
    if (!saved.ok || saved.value.state !== 'saved') throw new Error('save');
    const a1Bytes = w0.tiles[0]!.levels![0].bytes;
    expect(a1Bytes).toBeGreaterThan(40 * 1024 * 1024);
    // a. 開き直し。
    const files = new MemoryWorkFiles();
    const get = vi.spyOn(storage, 'getResult');
    const opened = await repo.open(SCOPE, saved.value.resultId, files);
    expect(get).toHaveBeenCalledTimes(1);
    if (!opened.ok) throw new Error('open');
    expect(files.files.size).toBe(0);
    expect(opened.value.tiles.filter((t) => t.levels !== undefined).every((t) => t.src === 'base')).toBe(true);
    expect(opened.value.work).toEqual({ state: 'done', base: { resultId: saved.value.resultId, version: saved.value.version }, dirty: false });
    const { name: _n, savedAt: _s, ...written } = opened.value;
    expect(files.manifest).toEqual(written);
    // b. tile-glb(段 0)は 16 MiB 以下の区切りで 3 回読み、印・距離・削った面を返す。
    const read = vi.spyOn(storage, 'readFile');
    const glb = await repo.readTileGlb(SCOPE, opened.value, files, 'A1', 0);
    const glbReads = read.mock.calls.filter((c) => (c[0] as { name: string }).name === 'A1-g1-l0.glb');
    expect(glbReads).toHaveLength(3);
    for (const c of glbReads) {
      expect(c[0]).toEqual({ area: 'result', scope: SCOPE, id: saved.value.resultId, name: 'A1-g1-l0.glb' });
      expect(c[2]).toBeLessThanOrEqual(TILED_IO_CHUNK);
    }
    expect(glb.ok && 'marks' in glb.value && glb.value.marks.length).toBe(n);
    expect(glb.ok && 'deleted' in glb.value && glb.value.deleted).toEqual([]);
    expect(glb.ok && glb.value.glb.byteLength).toBe(a1Bytes);
    // c. 目録の bytes が実物と違う B1 だけ読めない。
    const wrong: TiledManifest = { ...opened.value, tiles: opened.value.tiles.map((t) => (t.name === 'B1' ? { ...t, levels: [{ ...t.levels![0], bytes: t.levels![0].bytes + 1 }, t.levels![1], t.levels![2]] as const } : t)) };
    expect(await repo.readTileGlb(SCOPE, wrong, files, 'B1', 0)).toEqual(err('corrupt'));
    expect((await repo.readTileGlb(SCOPE, wrong, files, 'A1', 2)).ok).toBe(true);
  }, 60_000);

  it('UT-2502 登録の準備は .svtiles の目録と印を除く全 GLB を library の区画へ写し、files を返す', async () => {
    expect(svtilesFileName('1F 全体')).toBe('1F 全体.svtiles');
    expect(svtilesFileName('a/b:c?')).toBe('a_b_c?.svtiles');
    expect(normalizeFileName(svtilesFileName('a/b:c?'))).toBe('a_b_c?.svtiles');
    expect(svtilesFileName('///')).toBe('tiles.svtiles');
    const files = new MemoryWorkFiles();
    const P1 = '11111111-1111-4111-8111-111111111111';
    const { manifest } = buildWork({ A1: {}, B1: {}, A2: {} }, files, { pointed: [{ id: P1, tile: 'A1', imageId: 1, face: 0, box: [0, 0, 10, 10], text: 'x' }] });
    for (const name of ['1F 全体', 'a/b:c?', '///']) {
      const { storage, repo } = setup();
      const progress: [number, number][] = [];
      const op = crypto.randomUUID();
      const r = await repo.prepareLibrary({ scope: SCOPE, manifest, files, name, opId: op, lod: null, onProgress: (d, t) => progress.push([d, t]) });
      if (!r.ok || r.value.state !== 'prepared') throw new Error(`prepare ${name}`);
      expect(r.value.fileName).toBe(svtilesFileName(name));
      expect(r.value.files).toEqual(['A1-g1-l0.glb', 'A1-g1-l1.glb', 'A1-g1-l2.glb', 'B1-g1-l0.glb', 'B1-g1-l1.glb', 'B1-g1-l2.glb', 'A2-g1-l0.glb', 'A2-g1-l1.glb', 'A2-g1-l2.glb']);
      expect(progress).toEqual(Array.from({ length: 10 }, (_, i) => [i + 1, 10]));
      // 公開して中身を読む。
      const item = await storage.putItem(null, { categoryName: 'C', title: name, fileName: r.value.fileName, thumbnailFileName: null, boundingBoxOriginCorrectionType: 'none', files: [...r.value.files] }, null, 'C', op);
      const ref = { area: 'library' as const, itemId: item.id, name: r.value.fileName };
      const st = await storage.statFile(ref);
      const svtiles = JSON.parse(new TextDecoder().decode(await storage.readFile(ref, 0, st.size, st.version))) as TiledManifest;
      expect(svtiles).not.toHaveProperty('pointed');
      expect(svtiles).not.toHaveProperty('work');
      for (const t of svtiles.tiles) {
        expect(t).not.toHaveProperty('marks');
        expect(t).not.toHaveProperty('stats');
      }
      expect(svtiles.name).toBe(name);
      expect(parseTiledManifest(svtiles).ok).toBe(true);
      await expect(storage.statFile({ area: 'library', itemId: item.id, name: 'A1-g1-marks.bin' })).rejects.toMatchObject({ kind: 'notFound' });
      expect(r.value.bytes).toBe(st.size + manifest.tiles.flatMap((t) => (t.levels ?? []).map((l) => l.bytes)).reduce((a, b) => a + b, 0));
    }
  });

  it('UT-W1331 tiled-repository.ts の分岐(src の組・done が 0・失敗の後の準備の捨て・読めない記録)', async () => {
    // src が work と base の組で登録の準備(base は保存先の中で写す)。
    {
      const { storage, repo, files, work } = await redoneWork();
      const copy = vi.spyOn(storage, 'prepareCopy');
      const r = await repo.prepareLibrary({ scope: SCOPE, manifest: work, files, name: 'L', opId: OP, lod: null, onProgress: () => undefined });
      expect(r.ok && r.value.state).toBe('prepared');
      expect(copy.mock.calls.map((c) => c[3])).toEqual(['B1-g1-l0.glb', 'B1-g1-l1.glb', 'B1-g1-l2.glb']);
      // 登録の準備の失敗では準備を操作 ID ごと捨てる。
      const s2 = await redoneWork();
      vi.spyOn(s2.storage, 'prepareCopy').mockRejectedValueOnce(new StorageError('network'));
      const abort = vi.spyOn(s2.storage, 'abortOperation');
      expect(await s2.repo.prepareLibrary({ scope: SCOPE, manifest: s2.work, files: s2.files, name: 'L', opId: OP, lod: null, onProgress: () => undefined })).toEqual(err('network'));
      expect(abort).toHaveBeenCalledWith(OP);
      // 実行中は拒む。
      expect(await s2.repo.prepareLibrary({ scope: SCOPE, manifest: { ...s2.work, work: { state: 'running', dirty: true } }, files: s2.files, name: 'L', opId: OP, lod: null, onProgress: () => undefined })).toEqual(err('busy'));
    }
    // done が 0(失敗と飛ばしたタイルだけ)の作業も保存でき、files は空。
    {
      const { storage, repo } = setup();
      const files = new MemoryWorkFiles();
      const { manifest } = buildWork({ A1: { state: 'failed', reason: 'timeout' } }, files);
      const put = vi.spyOn(storage, 'putResult');
      const r = await repo.save({ scope: SCOPE, manifest, files, name: 'Z', overwrite: false, lod: null });
      expect(r.ok && r.value.state).toBe('saved');
      expect(put.mock.calls[0]![3]).toEqual([]);
    }
    // 読めない記録・無い ID・済んでいないタイル。
    {
      const { storage, repo } = setup();
      const op = crypto.randomUUID();
      const bad = await storage.putResult(SCOPE, null, { format: 'sv-mesh-tiled', version: 1 }, [], null, op);
      expect(await repo.open(SCOPE, bad.id, new MemoryWorkFiles())).toEqual(err('corrupt'));
      expect(await repo.open(SCOPE, 'not-an-id', new MemoryWorkFiles())).toEqual(err('invalidArgument'));
      const files = new MemoryWorkFiles();
      const { manifest } = buildWork({ A1: {} }, files);
      expect(await repo.readTileGlb(SCOPE, manifest, files, 'B1', 0)).toEqual(err('invalidArgument'));
      // work のタイルの段 1 は途中の結果の置き場から読む。
      expect((await repo.readTileGlb(SCOPE, manifest, files, 'A1', 1)).ok).toBe(true);
      expect(files.log).toContain('read A1-g1-l1.glb');
    }
    // 前の世代の印のない作業(印のファイルを持たないタイル)の段 0。
    {
      const { repo } = setup();
      const files = new MemoryWorkFiles();
      const g = { vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), colors: new Uint8Array(9), faces: new Uint32Array([0, 1, 2]) };
      const glb = writeMeshGlbAt(g, [0, 0, 0]);
      files.files.set('A1-g1-l0.glb', glb);
      const { manifest } = buildWork({ A1: {} }, new MemoryWorkFiles());
      const t = manifest.tiles[0]!;
      const { marks: _m, ...noMarks } = t;
      const m: TiledManifest = { ...manifest, tiles: [{ ...noMarks, levels: [{ file: 'A1-g1-l0.glb', bytes: glb.byteLength, faces: 1, vertices: 3, bbox: bboxOf(g.vertices) }, t.levels![1], t.levels![2]] }, ...manifest.tiles.slice(1)] };
      const r = await repo.readTileGlb(SCOPE, m, files, 'A1', 0);
      expect(r.ok && 'marks' in r.value && [...r.value.marks]).toEqual([0]);
    }
  });
});
