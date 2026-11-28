// tiled-finish.ts と tiled-rebuild.ts(詳細設計 §19.4.6・§19.4.7・§19.2.6)。小さなメッシュの配列と偽の meshLod で作り、GLB は three の GLTFLoader で読み戻して R の位置を比べる。
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BufferGeometry, Mesh } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import type { JobEvent, JobResult, JobStatus } from '../../../src/main/ai/provider/inference-provider.ts';
import { readMeshGlbAt, writeMeshGlbAt } from '../../../src/main/mesh/mesh-glb.ts';
import { decodeMarks } from '../../../src/main/mesh/mesh-repository.ts';
import { type FinishTileInput, R_ORIGIN, finishTile, toR } from '../../../src/main/mesh-tiled/tiled-finish.ts';
import { type MeshLodProvider, type TiledLodPort, buildLodInput, rebuildEdited, runMeshLod } from '../../../src/main/mesh-tiled/tiled-rebuild.ts';
import { buildFrames } from '../../../src/main/ai/frames.ts';
import { err, ok } from '../../../src/shared/result.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { tileCore } from '../../../src/shared/tile-grid.ts';
import { useTmp } from '../helpers.ts';
import { MemoryWorkFiles, SIZE, TILE_SIZE, boxMesh, buildWork, fanMesh, meshStats, resultFrame } from './tiled-files-fixture.ts';

const tmp = useTmp();
const B2 = tileCore(SIZE, TILE_SIZE, 1, 1);
const ab = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

async function positions(glb: Uint8Array): Promise<number[]> {
  const gltf = await new GLTFLoader().parseAsync(ab(glb), '');
  let out: number[] = [];
  gltf.scene.traverse((o) => {
    if ((o as Mesh).isMesh) {
      const a = ((o as Mesh).geometry as BufferGeometry).getAttribute('position');
      out = [];
      for (let i = 0; i < a.count; i++) out.push(a.getX(i), -a.getZ(i), a.getY(i));
    }
  });
  return out;
}

async function workDir(bytes: Uint8Array): Promise<{ dir: string; path: string }> {
  const dir = join(tmp(), 'tiles', 'tr-1');
  await mkdir(dir, { recursive: true });
  const path = join(dir, 'result.svf');
  await writeFile(path, bytes);
  return { dir, path };
}

function input(files: MemoryWorkFiles, over: Partial<FinishTileInput> = {}): FinishTileInput & { commits: unknown[] } {
  const commits: unknown[] = [];
  return {
    name: 'B2',
    col: 1,
    row: 1,
    core: B2,
    gen: 1,
    origin: [123.4567, -45.6789, 1.5],
    result: new Uint8Array(0),
    workDir: null,
    maxFileBytes: 1024 ** 3,
    stats: () => meshStats(12),
    commit: async (t) => void commits.push(t),
    ...over,
    commits,
  } as FinishTileInput & { commits: unknown[] };
}

/** L の細かい段 12 面・段 1 3 面・段 2 1 面。 */
const fineL = () => boxMesh([0.5, -0.25, 0.1], [2, 1.5, 1]);
const l1L = () => fanMesh(3, [0.1, 0.2, 0.3]);
const l2L = () => fanMesh(1, [-0.1, 0.2, 0.3]);

describe('tiled-finish', () => {
  it('UT-2490 仕上げは結果の頂点に o_t を倍精度で足して R にし、R の原点の GLB 3 つと印のファイルと目録の項目を作る', async () => {
    const files = new MemoryWorkFiles();
    const fine = fineL();
    fine.marks.set([1, 2, 4, 8, 0, 0, 0, 0, 0, 0, 0, 15]);
    const { dir, path } = await workDir(resultFrame(fine, l1L(), l2L()));
    const inp = input(files, { result: path, workDir: dir });
    const r = await finishTile(files, inp);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([...files.files.keys()].sort()).toEqual(['B2-g1-l0.glb', 'B2-g1-l1.glb', 'B2-g1-l2.glb', 'B2-g1-marks.bin']);
    const o: Vec3 = [123.4567, -45.6789, 1.5];
    const got = await positions(files.files.get('B2-g1-l0.glb')!);
    for (let i = 0; i < fine.vertices.length; i++) {
      const exact = fine.vertices[i]! + o[i % 3]!;
      const ulp = Math.abs(Math.fround(exact) - Math.fround(exact * (1 + 2 ** -23))) || 2 ** -23;
      expect(Math.abs(got[i]! - exact), `v${i}`).toBeLessThanOrEqual(ulp);
    }
    // 目録の項目。
    expect(r.tile.state).toBe('done');
    expect(r.tile.levels!.map((l) => l.faces)).toEqual([12, 3, 1]);
    expect(r.tile.levels!.map((l) => l.vertices)).toEqual([8, 5, 3]);
    for (const l of r.tile.levels!) expect(l.bytes).toBe(files.files.get(l.file)!.byteLength);
    const r0 = toR(fine.vertices, o);
    expect(r.tile.levels![0].bbox.min[0]).toBe(Math.min(...[0, 3, 6, 9, 12, 15, 18, 21].map((i) => r0[i]!)));
    expect(r.tile.levels![0].bbox.max[2]).toBe(Math.max(...[2, 5, 8, 11, 14, 17, 20, 23].map((i) => r0[i]!)));
    expect(r.tile.marks).toEqual({ file: 'B2-g1-marks.bin', bytes: files.files.get('B2-g1-marks.bin')!.byteLength });
    expect([...decodeMarks(files.files.get('B2-g1-marks.bin')!)!.marks]).toEqual([1, 2, 4, 8, 0, 0, 0, 0, 0, 0, 0, 15]);
    expect(r.tile.depth).toEqual({ value: 10, auto: true });
    expect(r.tile.gen).toBe(1);
    expect(r.tile.src).toBe('work');
    expect(inp.commits).toEqual([r.tile]);
    // 書く順: ファイル → 目録(commit)。
    expect(files.log).toEqual(['write B2-g1-l0.glb', 'write B2-g1-l1.glb', 'write B2-g1-l2.glb', 'write B2-g1-marks.bin']);
    expect(existsSync(path)).toBe(false);
    expect(existsSync(dir)).toBe(false);
  });

  it('UT-2491 細かい段の GLB が実行を始めた時点の maxFileBytes を超えれば、書いたファイルを消して failed(tooLarge)', async () => {
    const fine = fineL();
    const B = writeMeshGlbAt({ vertices: toR(fine.vertices, [123.4567, -45.6789, 1.5]), colors: fine.colors, faces: fine.faces }, R_ORIGIN).byteLength;
    const frame = resultFrame(fine, l1L(), l2L());
    // a. ちょうど B。
    {
      const files = new MemoryWorkFiles();
      const r = await finishTile(files, input(files, { result: frame, maxFileBytes: B }));
      expect(r.ok && r.tile.state).toBe('done');
    }
    // b. B − 1。c. 始めた時点の値(B − 1)で仕上げる(途中で上限が 2B に変わっても、呼び手は始めた時点の値を渡す)。
    for (const max of [B - 1]) {
      const files = new MemoryWorkFiles();
      const { dir, path } = await workDir(frame);
      const inp = input(files, { result: path, workDir: dir, maxFileBytes: max });
      expect(await finishTile(files, inp)).toEqual({ ok: false, reason: 'tooLarge' });
      expect(files.files.size).toBe(0);
      expect(inp.commits).toEqual([]);
      expect(existsSync(dir)).toBe(false);
    }
  });

  it('UT-W1330 tiled-finish.ts の分岐(結果の検証の失敗・書き込みの失敗・空の結果・目録の失敗・前の世代)', async () => {
    const fine = fineL();
    const frame = resultFrame(fine, l1L(), l2L());
    // 結果の検証の失敗(芯の外の頂点・枠の壊れ・読めないパス)。
    {
      const files = new MemoryWorkFiles();
      const out = fineL();
      out.vertices[0] = 5.5;
      expect(await finishTile(files, input(files, { result: resultFrame(out, l1L(), l2L()) }))).toEqual({ ok: false, reason: 'inferenceResponse' });
      expect(await finishTile(files, input(files, { result: new Uint8Array([1, 2, 3]) }))).toEqual({ ok: false, reason: 'inferenceResponse' });
      expect(await finishTile(files, input(files, { result: join(tmp(), 'missing.svf') }))).toEqual({ ok: false, reason: 'inferenceResponse' });
      expect(files.files.size).toBe(0);
    }
    // 空の結果。
    {
      const files = new MemoryWorkFiles();
      const empty = buildFrames({ status: 'empty', depth: null, stats: {}, panoramas: [], libs: {} }, []);
      expect(await finishTile(files, input(files, { result: empty }))).toEqual({ ok: false, reason: 'emptyMesh' });
    }
    // GLB の書き込みの失敗(3 つ目)と空きの不足: 書きかけのファイルを残さない。
    for (const [error, reason] of [[new Error('EIO'), 'workWrite'], [Object.assign(new Error('disk'), { reason: 'disk' }), 'disk']] as const) {
      const files = new MemoryWorkFiles();
      files.failWrite = (n) => (n.endsWith('-l2.glb') ? error : null);
      const inp = input(files, { result: frame });
      expect(await finishTile(files, inp)).toEqual({ ok: false, reason });
      expect(files.files.size).toBe(0);
      expect(inp.commits).toEqual([]);
    }
    // 目録の書き込みの失敗: 新しい世代を消す。
    {
      const files = new MemoryWorkFiles();
      const r = await finishTile(files, input(files, { result: frame, commit: async () => Promise.reject(Object.assign(new Error('x'), { reason: 'disk' })) }));
      expect(r).toEqual({ ok: false, reason: 'disk' });
      expect(files.files.size).toBe(0);
    }
    // 印のない結果(印が全部 0)。やり直しの前の世代: work のファイルは目録の後に消し、base は消さない。
    {
      const files = new MemoryWorkFiles();
      for (const n of ['B2-g1-l0.glb', 'B2-g1-l1.glb', 'B2-g1-l2.glb', 'B2-g1-marks.bin']) files.files.set(n, new Uint8Array(1));
      const previous = { src: 'work' as const, levels: [0, 1, 2].map((k) => ({ file: `B2-g1-l${k}.glb`, bytes: 1, faces: 1, vertices: 3, bbox: B2 })) as never, marks: { file: 'B2-g1-marks.bin', bytes: 1 } };
      const r = await finishTile(files, input(files, { result: frame, gen: 2, previous }));
      expect(r.ok && r.tile.gen).toBe(2);
      expect([...files.files.keys()].sort()).toEqual(['B2-g2-l0.glb', 'B2-g2-l1.glb', 'B2-g2-l2.glb', 'B2-g2-marks.bin']);
      expect(files.log.indexOf('remove B2-g1-l0.glb')).toBeGreaterThan(files.log.indexOf('write B2-g2-marks.bin'));
      const kept = new MemoryWorkFiles();
      kept.files.set('B2-g1-l0.glb', new Uint8Array(1));
      await finishTile(kept, input(kept, { result: frame, gen: 2, previous: { ...previous, src: 'base' } }));
      expect(kept.files.has('B2-g1-l0.glb')).toBe(true);
    }
  });
});

/** 偽の meshLod(送った頂点を控え、段 1 は面の前半、段 2 は最初の面だけを返す)。 */
function fakeLod(): { port: TiledLodPort; calls: { vertices: Float32Array; faces: Uint32Array }[] } {
  const calls: { vertices: Float32Array; faces: Uint32Array }[] = [];
  const port: TiledLodPort = async (input) => {
    calls.push({ vertices: input.vertices, faces: input.faces });
    const half = input.faces.slice(0, 3 * Math.max(1, Math.floor(input.faces.length / 6)));
    return ok({ levels: [{ vertices: input.vertices, colors: input.colors, faces: half }, { vertices: input.vertices, colors: input.colors, faces: input.faces.slice(0, 3) }], lod: { snapped: 0, retargeted: 0, outOfTolerance: 0 } });
  };
  return { port, calls };
}

const workReader = (files: MemoryWorkFiles) => async (_t: unknown, name: string) => files.readTileFile(name);

describe('tiled-rebuild', () => {
  it('UT-W1330 tiled-rebuild.ts の分岐(readMeshGlb の失敗・meshLod の失敗・削った面が全部の面・指摘・目録の失敗)', async () => {
    // readMeshGlb の失敗。
    {
      const files = new MemoryWorkFiles();
      const { manifest } = buildWork({ A1: { deleted: [0] } }, files);
      files.files.set('A1-g1-l0.glb', new Uint8Array(4));
      expect(await rebuildEdited({ files, read: workReader(files), lod: fakeLod().port }, manifest)).toEqual(err('corrupt'));
      expect(files.manifest).toBeNull();
    }
    // meshLod の失敗: 新しい世代が残らない(先に済んだタイルの分も消す)。
    {
      const files = new MemoryWorkFiles();
      const { manifest } = buildWork({ A1: { deleted: [0] }, B1: { deleted: [1] } }, files);
      let n = 0;
      const lod: TiledLodPort = async (i, s) => (++n === 2 ? err('mesh', { reason: 'timeout' }) : fakeLod().port(i, s));
      expect(await rebuildEdited({ files, read: workReader(files), lod }, manifest)).toEqual(err('mesh', { reason: 'timeout' }));
      expect([...files.files.keys()].some((k) => k.includes('-g2-'))).toBe(false);
      expect(files.deleted.has('A1-g1')).toBe(true);
    }
    // 削った面が全部の面: meshLod を呼ばず空の段にする。
    {
      const files = new MemoryWorkFiles();
      const { manifest } = buildWork({ A1: { deleted: [...Array(12).keys()] } }, files);
      const lod = fakeLod();
      const r = await rebuildEdited({ files, read: workReader(files), lod: lod.port }, manifest);
      expect(lod.calls).toHaveLength(0);
      expect(r.ok && r.value.manifest.tiles[0]!.levels!.map((l) => l.faces)).toEqual([0, 0, 0]);
    }
    // 指摘: 面が全部消えた指摘は目録と印のファイルから除く。
    {
      const files = new MemoryWorkFiles();
      const P1 = '11111111-1111-4111-8111-111111111111';
      const P2 = '22222222-2222-4222-8222-222222222222';
      const mesh = boxMesh([-5, -5, 1.5]);
      const { manifest } = buildWork({ A1: { mesh, deleted: [3] } }, files, {
        pointed: [
          { id: P1, tile: 'A1', imageId: 1, face: 0, box: [0, 0, 10, 10], text: 'a' },
          { id: P2, tile: 'A1', imageId: 1, face: 1, box: [0, 0, 10, 10], text: 'b' },
        ],
      });
      const { encodeMarks } = await import('../../../src/main/mesh/mesh-repository.ts');
      files.files.set('A1-g1-marks.bin', encodeMarks(mesh.marks, mesh.distances, [[3], [3, 7]]));
      const r = await rebuildEdited({ files, read: workReader(files), lod: fakeLod().port }, { ...manifest, tiles: manifest.tiles.map((t) => (t.name === 'A1' ? { ...t, marks: { file: 'A1-g1-marks.bin', bytes: files.files.get('A1-g1-marks.bin')!.byteLength } } : t)) });
      expect(r.ok && r.value.manifest.pointed!.map((p) => p.id)).toEqual([P2]);
      expect(decodeMarks(files.files.get('A1-g2-marks.bin')!)!.pointed).toEqual([[6]]);
    }
    // 目録の書き込みの失敗: 新しい世代を消し、削った面の列を残す。
    {
      const files = new MemoryWorkFiles();
      const { manifest } = buildWork({ A1: { deleted: [0] } }, files);
      files.failManifest = Object.assign(new Error('x'), { reason: 'disk' });
      expect(await rebuildEdited({ files, read: workReader(files), lod: fakeLod().port }, manifest)).toEqual(err('mesh', { reason: 'disk' }));
      expect([...files.files.keys()].some((k) => k.includes('-g2-'))).toBe(false);
      expect(files.deleted.has('A1-g1')).toBe(true);
    }
  });

  it('UT-W1330 runMeshLod は meshLod を入力の操作で送り、結果の塊を照合して粗さの段を返す', async () => {
    const mesh = fanMesh(4);
    const input = { vertices: mesh.vertices, colors: mesh.colors, faces: mesh.faces, box: { center: [0, 0, 0] as Vec3, half: [5, 5, 1.5] as Vec3 }, threads: 2 };
    const { header, body } = buildLodInput(input);
    expect(header).toEqual({ version: 1, box: { center: [0, 0, 0], half: [5, 5, 1.5] }, lod: { ratios: [0.25, 0.0625] }, threads: 2, blobs: [{ name: 'vertices', offset: 0, length: 72 }, { name: 'colors', offset: 72, length: 20 }, { name: 'faces', offset: 92, length: 48 }] });
    expect(body.byteLength).toBe(140);
    const l = fanMesh(1);
    const f32 = (a: Float32Array) => new Uint8Array(a.buffer.slice(0));
    const u32 = (a: Uint32Array) => new Uint8Array(a.buffer.slice(0));
    const frame = buildFrames({ status: 'ok', counts: { l1: { vertices: 3, faces: 1 }, l2: { vertices: 3, faces: 1 }, lod: { snapped: 1, retargeted: 0, outOfTolerance: 0 } }, libs: {} }, [f32(l.vertices), l.colors, u32(l.faces), f32(l.vertices), l.colors, u32(l.faces)]);
    const { createHash } = await import('node:crypto');
    const sha = createHash('sha256').update(frame).digest('hex');
    class FakeLodProvider implements MeshLodProvider {
      readonly log: string[] = [];
      listeners = new Set<(e: JobEvent) => void>();
      state: JobStatus = { state: 'queued', done: 0, total: 1 };
      outcome: JobResult = { ok: true, kind: 'meshLod', value: { parts: 1, totalBytes: frame.byteLength, sha256: sha } };
      openInput: MeshLodProvider['openInput'] = async (r) => (this.log.push(`open ${r.kind} ${r.totalBytes}`), { jobId: 'j1' });
      sendInputPart: MeshLodProvider['sendInputPart'] = async (_j, seq, b) => void this.log.push(`part ${seq} ${b.byteLength}`);
      closeInput: MeshLodProvider['closeInput'] = async () => {
        this.log.push('close');
        queueMicrotask(() => {
          this.state = { state: 'done', done: 1, total: 1 };
          for (const l of this.listeners) l({ jobId: 'j1', state: 'done', done: 1, total: 1 });
        });
      };
      cancel: MeshLodProvider['cancel'] = async () => void this.log.push('cancel');
      onJob: MeshLodProvider['onJob'] = (l) => (this.listeners.add(l), () => this.listeners.delete(l));
      status: MeshLodProvider['status'] = async () => this.state;
      result: MeshLodProvider['result'] = async () => this.outcome;
      resultPart: MeshLodProvider['resultPart'] = async () => frame;
    }
    const p = new FakeLodProvider();
    const r = await runMeshLod(p, input, new AbortController().signal, () => 'req-1');
    expect(r.ok && r.value.lod).toEqual({ snapped: 1, retargeted: 0, outOfTolerance: 0 });
    expect(p.log).toEqual(['open meshLod 140', 'part 0 140', 'close']);
    // 失敗の写し。
    const q = new FakeLodProvider();
    q.outcome = { ok: false, failure: 'unavailable', reason: 'timeout' };
    expect(await runMeshLod(q, input, new AbortController().signal)).toEqual(err('mesh', { reason: 'timeout' }));
    const s = new FakeLodProvider();
    s.resultPart = async () => new Uint8Array(frame.byteLength);
    expect(await runMeshLod(s, input, new AbortController().signal)).toEqual(err('mesh', { reason: 'inferenceResponse' }));
    const t = new FakeLodProvider();
    t.openInput = async () => Promise.reject(new Error('down'));
    expect(await runMeshLod(t, input, new AbortController().signal)).toEqual(err('mesh', { reason: 'inferenceDown' }));
    const ac = new AbortController();
    ac.abort();
    expect(await runMeshLod(new FakeLodProvider(), input, ac.signal)).toEqual(err('aborted'));
  });
});
