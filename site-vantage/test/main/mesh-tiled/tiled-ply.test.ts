// tiled-ply.ts(詳細設計 §19.4.7、機能設計 §18.10.3)。メモリの途中の結果の置き場と一時のフォルダへの書き出しで確かめる。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MeshArrays } from '../../../src/main/mesh/mesh-arrays.ts';
import { readMeshGlbAt } from '../../../src/main/mesh/mesh-glb.ts';
import { R_ORIGIN } from '../../../src/main/mesh-tiled/tiled-finish.ts';
import { type TiledPlyDeps, exportTiledPly } from '../../../src/main/mesh-tiled/tiled-ply.ts';
import type { TiledManifest } from '../../../src/shared/mesh-tiled-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { useTmp } from '../helpers.ts';
import { MemoryWorkFiles, boxMesh, buildWork } from './tiled-files-fixture.ts';

const tmp = useTmp();

/** PLY を見出しと頂点(double × 3 + uchar × 3)と面(uchar + uint × 3)に読む。 */
function readPly(bytes: Uint8Array): { header: string; vertices: { p: number[]; c: number[] }[]; faces: number[][] } {
  const text = new TextDecoder().decode(bytes.subarray(0, 600));
  const end = text.indexOf('end_header\n') + 'end_header\n'.length;
  const header = text.slice(0, end);
  const nv = Number(/element vertex (\d+)/.exec(header)![1]);
  const nf = Number(/element face (\d+)/.exec(header)![1]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vertices: { p: number[]; c: number[] }[] = [];
  let at = end;
  for (let i = 0; i < nv; i++, at += 27) vertices.push({ p: [view.getFloat64(at, true), view.getFloat64(at + 8, true), view.getFloat64(at + 16, true)], c: [bytes[at + 24]!, bytes[at + 25]!, bytes[at + 26]!] });
  const faces: number[][] = [];
  for (let i = 0; i < nf; i++, at += 13) faces.push([bytes[at]!, view.getUint32(at + 1, true), view.getUint32(at + 5, true), view.getUint32(at + 9, true)]);
  expect(at).toBe(bytes.length);
  return { header, vertices, faces };
}

/** 頂点 6・面 8 の閉じた八面体。 */
function octahedron(c: readonly [number, number, number]): MeshArrays {
  const v = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1].map((x, i) => x + c[i % 3]!);
  const f = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5];
  return { vertices: new Float32Array(v), colors: new Uint8Array(18).fill(50), faces: new Uint32Array(f), marks: new Uint8Array(8), distances: new Float32Array(8) };
}

function deps(files: MemoryWorkFiles, dir: string, over: Partial<TiledPlyDeps> = {}): TiledPlyDeps & { dialogs: string[]; reads: string[] } {
  const dialogs: string[] = [];
  const reads: string[] = [];
  return {
    showSaveDialog: async (n) => (dialogs.push(n), join(dir, n)),
    read: async (_t, name) => (reads.push(name), files.readTileFile(name)),
    readDeleted: (t, g) => files.readDeleted(t, g),
    lodAvailable: true,
    ...over,
    dialogs,
    reads,
  } as TiledPlyDeps & { dialogs: string[]; reads: string[] };
}

describe('tiled-ply', () => {
  it('UT-2506 タイルの PLY は細かい段から削った面を除き、R をサイト座標(倍精度)へ移して書く', async () => {
    const files = new MemoryWorkFiles();
    const built = buildWork({ A1: { deleted: [0] }, B1: {} }, files);
    const c = [1000.25, -500.5, 10] as const;
    const manifest: TiledManifest = { ...built.manifest, range: { ...built.manifest.range, center: [...c], yaw: Math.PI / 2 } };
    const dir = tmp();
    const d = deps(files, dir);
    expect(await exportTiledPly(d, { manifest, tile: 'A1', warned: false, name: '1F' })).toEqual(ok({ written: true }));
    expect(d.dialogs).toEqual(['1F-A1.ply']);
    const ply = readPly(new Uint8Array(readFileSync(join(dir, '1F-A1.ply'))));
    expect(ply.header).toContain('format binary_little_endian 1.0');
    expect(ply.header).toContain('element face 11');
    const g = readMeshGlbAt(files.files.get('A1-g1-l0.glb')!, R_ORIGIN)!;
    expect(ply.vertices).toHaveLength(8);
    for (let v = 0; v < 8; v++) {
      const [x, y, z] = [g.vertices[3 * v]!, g.vertices[3 * v + 1]!, g.vertices[3 * v + 2]!];
      // yaw 90°: (x, y) → (−y, x)、c を足す(倍精度)。
      const expected = [c[0] - y, c[1] + x, c[2] + z];
      for (let k = 0; k < 3; k++) expect(Math.abs(ply.vertices[v]!.p[k]! - expected[k]!)).toBeLessThanOrEqual(1e-9);
      expect(ply.vertices[v]!.c).toEqual([...g.colors.subarray(3 * v, 3 * v + 3)]);
    }
    // 削った面 0 を除いた面の順。
    expect(ply.faces.map((f) => f.slice(1))).toEqual(Array.from({ length: 11 }, (_, i) => [...g.faces.subarray(3 * (i + 1), 3 * (i + 2))]));
    // 一時のファイルが残らない。
    expect(readdirSync(dir)).toEqual(['1F-A1.ply']);
  });

  it('UT-2507 全体の PLY は見出しの数を先に決めてタイルを 1 つずつ書き、継ぎ目の頂点をつながない(§6.18.3)', async () => {
    const files = new MemoryWorkFiles();
    // 継ぎ目 x = 0(A1 と B1 の境)で同じ位置の頂点を持つ箱 2 つと、八面体 1 つ、失敗のタイル 1 つ。
    const { manifest } = buildWork({ A1: { mesh: boxMesh([-1, -5, 1.5]), deleted: [0] }, B1: { mesh: boxMesh([1, -5, 1.5]) }, A2: { mesh: octahedron([-5, 5, 1.5]) }, B2: { state: 'failed', reason: 'buildFailed' } }, files);
    let open = 0;
    let maxOpen = 0;
    const dir = tmp();
    const d = deps(files, dir, {
      read: async (_t, name) => {
        open++;
        maxOpen = Math.max(maxOpen, open);
        await new Promise((r) => setImmediate(r));
        d.reads.push(name);
        open--;
        return files.readTileFile(name);
      },
    });
    expect(await exportTiledPly(d, { manifest, tile: null, warned: true, name: '1F' })).toEqual(ok({ written: true }));
    const ply = readPly(new Uint8Array(readFileSync(join(dir, '1F.ply'))));
    expect(ply.header).toContain('element vertex 22');
    expect(ply.header).toContain('element face 31');
    // A1 だけを書く前に 1 回読み、その後はタイルを 1 つずつ。失敗のタイルは書かない。
    expect(d.reads).toEqual(['A1-g1-l0.glb', 'A1-g1-l0.glb', 'B1-g1-l0.glb', 'A2-g1-l0.glb']);
    expect(maxOpen).toBe(1);
    // 継ぎ目の同じ位置の頂点を 1 つにしない(A1 の x = 0 の頂点と B1 の x = 0 の頂点が両方ある)。
    const onSeam = ply.vertices.filter((v) => Math.abs(v.p[0]! - 1000.25) < 1e-9);
    expect(onSeam).toHaveLength(8);
    // 面の番号はタイルごとに頂点の数だけずらす(B1 の面は 8 から、A2 の面は 16 から)。
    expect(Math.min(...ply.faces.slice(11, 23).flatMap((f) => f.slice(1)))).toBe(8);
    expect(Math.min(...ply.faces.slice(23).flatMap((f) => f.slice(1)))).toBe(16);
  });

  it('UT-2508 全体の面の数が 2,000 万を超え warned が偽なら書かずに {warn: {faces}} を返す', async () => {
    const files = new MemoryWorkFiles();
    const built = buildWork({ A1: {} }, files);
    const withFaces = (faces: number): TiledManifest => ({ ...built.manifest, tiles: built.manifest.tiles.map((t) => (t.levels === undefined ? t : { ...t, levels: [{ ...t.levels[0], faces }, t.levels[1], t.levels[2]] as const })) });
    // a. 20,000,000 は書く。
    {
      const d = deps(files, tmp());
      expect(await exportTiledPly(d, { manifest: withFaces(20_000_000), tile: null, warned: false, name: '1F' })).toEqual(ok({ written: true }));
      expect(d.dialogs).toEqual(['1F.ply']);
    }
    // b. 20,000,001 で warned 偽。
    {
      const dir = tmp();
      const d = deps(files, dir);
      expect(await exportTiledPly(d, { manifest: withFaces(20_000_001), tile: null, warned: false, name: '1F' })).toEqual(ok({ warn: { faces: 20_000_001 } }));
      expect(d.dialogs).toEqual([]);
      expect(readdirSync(dir)).toEqual([]);
    }
    // c. b で warned 真。
    {
      const d = deps(files, tmp());
      expect(await exportTiledPly(d, { manifest: withFaces(20_000_001), tile: null, warned: true, name: '1F' })).toEqual(ok({ written: true }));
    }
  });

  it('UT-W1331 tiled-ply.ts の分岐(取りやめ・書き込みの失敗・取り消し・読めないタイル・無いタイル)', async () => {
    const files = new MemoryWorkFiles();
    const { manifest } = buildWork({ A1: {}, B1: { state: 'failed', reason: 'timeout' } }, files);
    // 取りやめ。
    expect(await exportTiledPly(deps(files, tmp(), { showSaveDialog: async () => null }), { manifest, tile: null, warned: false, name: '1F' })).toEqual(ok({ written: false }));
    // 済んでいない・無いタイル。
    expect(await exportTiledPly(deps(files, tmp()), { manifest, tile: 'B1', warned: false, name: '1F' })).toEqual(err('invalidArgument'));
    expect(await exportTiledPly(deps(files, tmp()), { manifest, tile: 'C9', warned: false, name: '1F' })).toEqual(err('invalidArgument'));
    // 書き込みの失敗(ENOSPC・他)では一時のファイルを消し、選んだ先を作らない。
    for (const [code, reason] of [['ENOSPC', 'noSpace'], ['EIO', 'writeFailed']] as const) {
      const dir = tmp();
      const fail = Object.assign(new Error(code), { code });
      const d = deps(files, dir, { fs: { rename: async () => Promise.reject(fail) } });
      expect(await exportTiledPly(d, { manifest, tile: 'A1', warned: false, name: '1F' })).toEqual(err('mesh', { reason }));
      expect(readdirSync(dir)).toEqual([]);
    }
    // 取り消し。
    {
      const dir = tmp();
      const ac = new AbortController();
      ac.abort();
      expect(await exportTiledPly(deps(files, dir, { signal: ac.signal }), { manifest, tile: null, warned: false, name: '1F' })).toEqual(err('aborted'));
      expect(readdirSync(dir)).toEqual([]);
      expect(existsSync(join(dir, '1F.ply'))).toBe(false);
    }
    // 読めないタイル。
    {
      const broken = new MemoryWorkFiles();
      const w = buildWork({ A1: { deleted: [1] } }, broken);
      broken.files.set('A1-g1-l0.glb', new Uint8Array(3));
      expect(await exportTiledPly(deps(broken, tmp()), { manifest: w.manifest, tile: null, warned: false, name: '1F' })).toEqual(err('corrupt'));
    }
  });
});
