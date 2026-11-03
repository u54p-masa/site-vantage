// tiled-rebuild.ts(詳細設計 §19.4.7・§19.2.6)。小さなメッシュの配列と偽の meshLod、メモリの途中の結果の置き場で作る。
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readMeshGlbAt } from '../../../src/main/mesh/mesh-glb.ts';
import { decodeMarks } from '../../../src/main/mesh/mesh-repository.ts';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import type { PlacementScope } from '../../../src/main/model3d/storage-provider.ts';
import { R_ORIGIN } from '../../../src/main/mesh-tiled/tiled-finish.ts';
import { exportTiledPly } from '../../../src/main/mesh-tiled/tiled-ply.ts';
import { type TiledLodPort, rebuildEdited } from '../../../src/main/mesh-tiled/tiled-rebuild.ts';
import { TiledRepository } from '../../../src/main/mesh-tiled/tiled-repository.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { useTmp } from '../helpers.ts';
import { MemoryWorkFiles, boxMesh, buildWork } from './tiled-files-fixture.ts';

const tmp = useTmp();
const SCOPE: PlacementScope = { instanceUrl: 'https://ivion.example', siteId: 7 };
const OP = '33333333-3333-4333-8333-333333333333';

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
  it('UT-2495 削った面のあるタイルだけを compactMesh と meshLod で作り直し、新しい世代で 4 ファイルを書き、削った面の列を消す', async () => {
    const files = new MemoryWorkFiles();
    const marked = boxMesh([-5, -5, 1.5]);
    marked.marks.set([0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 4]);
    const { manifest } = buildWork({ A1: { mesh: marked, deleted: [2, 5] }, B1: {} }, files);
    const lod = fakeLod();
    const r = await rebuildEdited({ files, read: workReader(files), lod: lod.port }, manifest);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.rebuilt).toEqual(['A1']);
    const a1 = r.value.manifest.tiles.find((t) => t.name === 'A1')!;
    expect(a1.gen).toBe(2);
    expect(a1.levels![0].faces).toBe(10);
    expect(a1).not.toHaveProperty('deleted');
    const g = readMeshGlbAt(files.files.get('A1-g2-l0.glb')!, R_ORIGIN)!;
    expect(g.faces.length / 3).toBe(10);
    // 印のファイルの順が新しい面の順(面 2・5 の印が消える)。
    expect([...decodeMarks(files.files.get('A1-g2-marks.bin')!)!.marks]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 4]);
    // 偽の meshLod へ送った頂点に使わない頂点が無い。
    expect(lod.calls).toHaveLength(1);
    const used = new Set(lod.calls[0]!.faces);
    expect(used.size).toBe(lod.calls[0]!.vertices.length / 3);
    // 削った面の列と前の世代の work のファイルが無い。
    expect(files.deleted.has('A1-g1')).toBe(false);
    expect([...files.files.keys()].filter((n) => n.startsWith('A1-')).sort()).toEqual(['A1-g2-l0.glb', 'A1-g2-l1.glb', 'A1-g2-l2.glb', 'A1-g2-marks.bin']);
    // B1 は g1 のまま。
    expect(r.value.manifest.tiles.find((t) => t.name === 'B1')!.gen).toBe(1);
    expect(files.files.has('B1-g1-l0.glb')).toBe(true);
    // 順: 新しいファイル → 目録 → 前の世代を消す。
    expect(files.log.indexOf('manifest')).toBeGreaterThan(files.log.indexOf('write A1-g2-marks.bin'));
    expect(files.log.indexOf('remove A1-g1-l0.glb')).toBeGreaterThan(files.log.indexOf('manifest'));
    expect(files.manifest).toEqual(r.value.manifest);
  });

  it('UT-2496 meshLod が使えないときは保存・登録・全体の PLY を inferenceUnavailable で拒み、タイルの PLY は書ける', async () => {
    const files = new MemoryWorkFiles();
    const { manifest } = buildWork({ A1: { deleted: [0] }, B1: {} }, files);
    expect(await rebuildEdited({ files, read: workReader(files), lod: null }, manifest)).toEqual(err('mesh', { reason: 'inferenceUnavailable' }));
    expect(files.log).toEqual([]);
    const storage = new MemoryStorageProvider({ guarantee: 'A' });
    const repo = new TiledRepository(storage);
    // a. save
    expect(await repo.save({ scope: SCOPE, manifest, files, name: '1F', overwrite: false, lod: null })).toEqual(err('mesh', { reason: 'inferenceUnavailable' }));
    expect((await storage.listResults(SCOPE)).records).toEqual([]);
    // b. library-prepare
    const progress: number[] = [];
    expect(await repo.prepareLibrary({ scope: SCOPE, manifest, files, name: '1F', opId: OP, lod: null, onProgress: (d) => progress.push(d) })).toEqual(err('mesh', { reason: 'inferenceUnavailable' }));
    expect(progress).toEqual([]);
    expect(await storage.queryOperation(OP)).toEqual({ state: 'none' });
    // c. export-ply(全体)
    const dialogs: string[] = [];
    const out = tmp();
    const deps = { showSaveDialog: async (n: string) => (dialogs.push(n), join(out, n)), read: workReader(files), readDeleted: (t: string, g: number) => files.readDeleted(t, g), lodAvailable: false };
    expect(await exportTiledPly(deps, { manifest, tile: null, warned: true, name: '1F' })).toEqual(err('mesh', { reason: 'inferenceUnavailable' }));
    expect(dialogs).toEqual([]);
    expect(files.log.filter((l) => !l.startsWith('read'))).toEqual([]);
    // d. export-ply(A1)は書ける。
    expect(await exportTiledPly(deps, { manifest, tile: 'A1', warned: false, name: '1F' })).toEqual(ok({ written: true }));
    expect(existsSync(join(out, '1F-A1.ply'))).toBe(true);
    const clean = buildWork({ A1: {}, B1: {} }, new MemoryWorkFiles()).manifest;
    expect(await rebuildEdited({ files, read: workReader(files), lod: null }, clean)).toEqual(ok({ manifest: clean, rebuilt: [] }));
  });

});
