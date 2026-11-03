// mesh-ply.ts(詳細設計 §17.4.4、機能設計 §16.9.4)。
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeMeshGlb } from '../../../src/main/mesh/mesh-glb.ts';
import { encodeMeshPly, exportMeshPly, plyFileName, type PlyFs } from '../../../src/main/mesh/mesh-ply.ts';
import { useTmp } from '../helpers.ts';
import { cubeMesh } from './mesh-fixture.ts';

const tmp = useTmp();
const FRAME = { origin: [100000.25, 200000.5, 50] as const, yaw: Math.PI / 2 };

const errno = (code: string): Error => Object.assign(new Error(code), { code });

describe('mesh-ply', () => {
  it('UT-2074 PLY は binary little endian で、頂点はサイト座標の倍精度、面は list uchar uint', () => {
    const m = cubeMesh();
    const bytes = encodeMeshPly(m, FRAME);
    const text = new TextDecoder('latin1').decode(bytes);
    const end = text.indexOf('end_header\n') + 'end_header\n'.length;
    const header = text.slice(0, end).split('\n');
    expect(header).toEqual([
      'ply',
      'format binary_little_endian 1.0',
      'element vertex 8',
      'property double x',
      'property double y',
      'property double z',
      'property uchar red',
      'property uchar green',
      'property uchar blue',
      'element face 12',
      'property list uchar uint vertex_indices',
      'end_header',
      '',
    ]);
    const dv = new DataView(bytes.buffer, bytes.byteOffset + end);
    for (let v = 0; v < 8; v++) {
      const at = 27 * v;
      const [x, y, z] = [m.vertices[3 * v]!, m.vertices[3 * v + 1]!, m.vertices[3 * v + 2]!];
      // yaw = π/2: サイト = o + (−y, x, z)(手で求めた値)。
      expect(Math.abs(dv.getFloat64(at, true) - (FRAME.origin[0] - y))).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(dv.getFloat64(at + 8, true) - (FRAME.origin[1] + x))).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(dv.getFloat64(at + 16, true) - (FRAME.origin[2] + z))).toBeLessThanOrEqual(1e-9);
      expect([dv.getUint8(at + 24), dv.getUint8(at + 25), dv.getUint8(at + 26)]).toEqual([...m.colors.subarray(3 * v, 3 * v + 3)]);
    }
    // 面と色が GLB と同じ(添字と COLOR_0 の RGB)。
    const glb = writeMeshGlb(m, [4, 3, 3]);
    const glbIdx = new DataView(glb.buffer, glb.byteLength - 12 * 12, 12 * 12);
    for (let f = 0; f < 12; f++) {
      const at = 27 * 8 + 13 * f;
      expect(dv.getUint8(at)).toBe(3);
      for (let k = 0; k < 3; k++) {
        expect(dv.getUint32(at + 1 + 4 * k, true)).toBe(m.faces[3 * f + k]);
        expect(glbIdx.getUint32(12 * f + 4 * k, true)).toBe(m.faces[3 * f + k]);
      }
    }
    expect(bytes.length).toBe(end + 27 * 8 + 13 * 12);
  });

  it('UT-2075 PLY は選んだ先と同じフォルダの一時のファイルに書いて fsync し rename する', async () => {
    const m = cubeMesh();
    // a. 既存の a.ply を選んで書く(fsync の後に rename する)
    {
      const dir = tmp();
      const target = join(dir, 'a.ply');
      writeFileSync(target, 'old');
      const order: string[] = [];
      const fs: Partial<PlyFs> = {
        open: async (p, f, mode) => {
          order.push(`open ${p.startsWith(dir) ? 'same-dir' : 'other'}`);
          const h = await fsp.open(p, f, mode);
          return {
            write: h.write.bind(h) as never,
            sync: async () => {
              order.push('sync');
              await h.sync();
            },
            close: () => h.close(),
          };
        },
        rename: async (from, to) => {
          order.push('rename');
          await fsp.rename(from, to);
        },
      };
      const r = await exportMeshPly({ showSaveDialog: async () => target, fs }, m, FRAME, '部屋A');
      expect(r).toEqual({ ok: true, value: { written: true } });
      expect(order).toEqual(['open same-dir', 'sync', 'rename']);
      expect(new Uint8Array(readFileSync(target))).toEqual(encodeMeshPly(m, FRAME));
      expect(readdirSync(dir)).toEqual(['a.ply']);
    }
    // b. ダイアログを取りやめる
    {
      const dir = tmp();
      const r = await exportMeshPly({ showSaveDialog: async () => null }, m, FRAME, '部屋A');
      expect(r).toEqual({ ok: true, value: { written: false } });
      expect(readdirSync(dir)).toEqual([]);
    }
    // c. 書く途中で EACCES・d. ENOSPC
    for (const [code, reason] of [
      ['EACCES', 'writeFailed'],
      ['ENOSPC', 'noSpace'],
    ] as const) {
      const dir = tmp();
      const target = join(dir, 'a.ply');
      writeFileSync(target, 'old');
      const fs: Partial<PlyFs> = {
        open: async (p, f, mode) => {
          const h = await fsp.open(p, f, mode);
          return {
            write: async () => {
              throw errno(code);
            },
            sync: () => h.sync(),
            close: () => h.close(),
          };
        },
      };
      const r = await exportMeshPly({ showSaveDialog: async () => target, fs }, m, FRAME, '部屋A');
      expect(r).toEqual({ ok: false, error: { kind: 'mesh', reason } });
      expect(readdirSync(dir)).toEqual(['a.ply']);
      expect(readFileSync(target, 'utf8')).toBe('old');
    }
    // e. 既定のファイル名
    let asked = '';
    await exportMeshPly({ showSaveDialog: async (name) => ((asked = name), null) }, m, FRAME, '部屋A');
    expect(asked).toBe('部屋A.ply');
    expect(plyFileName('a/b:c')).toBe('a_b_c.ply');
    expect(plyFileName('x.PLY')).toBe('x.PLY');
  });

  it('UT-W1127 mesh-ply の分岐(rename の失敗・fsync の失敗)', async () => {
    const m = cubeMesh();
    for (const point of ['sync', 'rename'] as const) {
      const dir = tmp();
      const target = join(dir, 'a.ply');
      writeFileSync(target, 'old');
      const fs: Partial<PlyFs> = {
        open: async (p, f, mode) => {
          const h = await fsp.open(p, f, mode);
          return {
            write: h.write.bind(h) as never,
            sync: async () => {
              if (point === 'sync') throw errno('EIO');
              await h.sync();
            },
            close: () => h.close(),
          };
        },
        rename: async (from, to) => {
          if (point === 'rename') throw errno('EPERM');
          await fsp.rename(from, to);
        },
      };
      const r = await exportMeshPly({ showSaveDialog: async () => target, fs }, m, FRAME, 'x');
      expect(r).toEqual({ ok: false, error: { kind: 'mesh', reason: 'writeFailed' } });
      expect(readdirSync(dir)).toEqual(['a.ply']);
      expect(readFileSync(target, 'utf8')).toBe('old');
      expect(existsSync(target)).toBe(true);
    }
  });
});
