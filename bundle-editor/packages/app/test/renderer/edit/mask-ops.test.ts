// renderer/edit/mask-ops.ts(詳細設計 §2.11・§4.26。test-unit/app-edit.yml の UT-600〜UT-603、app-edit-branches.yml の UT-W170、app-vertical-volume.yml の UT-1184・UT-1185・UT-1192)。
import { describe, expect, it } from 'vitest';
import type { Volume } from '@bundle-editor/core/geometry';
import {
  addVolume,
  finalizeVolume,
  newMask2d,
  newVolume,
  setMask2dPanorama,
  nextVolumeName,
  removeMask,
  replaceVolumeShape,
  setVolumeAttrs,
  toPolygon,
  type ProjectValue,
} from '../../../src/renderer/edit/mask-ops.ts';
import { patchPanorama, patchPointCloud } from '../../../src/renderer/edit/mask-ops.ts';
import { A, B, deepFreeze, M, near, v0 } from './fixtures.ts';
import { V1, withoutOrientation, withPlane } from './vertical-fixtures.ts';

const rect = (v: Volume) => v.shape as Extract<Volume['shape'], { type: 'rect' }>;

describe('UT-600 値の操作は新しい値を返し、変わらないマスクと source・export は同じ参照で、キーの順と知らない項目を保つ', () => {
  it('UT-600 1〜3', () => {
    const base = v0();
    const tagged: Volume = { ...A, tag: 'keep' };
    const V0 = deepFreeze<ProjectValue>({ ...base, volumes: [tagged, B] });
    const C: Volume = { ...A, id: 'C' };
    const a = addVolume(V0, C);
    const b = removeMask(V0, 'B');
    const c = replaceVolumeShape(V0, 'A', { ...rect(tagged), width: 5 });
    const d = setVolumeAttrs(V0, 'A', { name: 'x' });
    const e = removeMask(V0, 'M');
    for (const r of [a, b, c, d, e]) {
      expect(r).not.toBe(V0);
      expect(r['source']).toBe(V0['source']);
      expect(r.export).toBe(V0.export);
    }
    expect(a.volumes[0]).toBe(V0.volumes[0]);
    expect(a.volumes[1]).toBe(V0.volumes[1]);
    expect(a.masks2d[0]).toBe(M);
    expect(b.volumes[0]).toBe(V0.volumes[0]);
    expect(c.volumes[1]).toBe(B);
    expect(c.masks2d).toBe(V0.masks2d);
    expect(e.volumes).toBe(V0.volumes);
    for (const r of [c, d]) {
      const got = r.volumes[0] as Volume;
      expect(got['tag']).toBe('keep');
      expect(Object.keys(got)).toEqual(Object.keys(tagged));
      expect(Object.keys(got.shape)).toEqual(Object.keys(tagged.shape));
    }
    expect(JSON.stringify(c.volumes[0])).toBe(JSON.stringify(tagged).replace('"width":4', '"width":5'));
  });
});

describe('UT-601 確定の丸めは座標と高さ 0.001 m・角度 1°(Shift で 15°)で、矩形の幅・奥行き 0.05 m・高さ 0.01 m で止まる', () => {
  it('UT-601 1〜3', () => {
    const withShape = (s: Partial<ReturnType<typeof rect>>, z: Partial<Pick<Volume, 'zBottom' | 'zTop'>> = {}) =>
      finalizeVolume({ ...A, ...z, shape: { ...rect(A), ...s } });
    const a = withShape({ center: [1.23449, -0.0004], width: 2.0004 }, { zTop: 2.0006 });
    expect(rect(a).center).toEqual([1.234, 0]);
    expect(Object.is(rect(a).center[1], -0)).toBe(false);
    expect(rect(a).width).toBe(2);
    expect(a.zTop).toBe(2.001);
    const e = finalizeVolume({ ...B, shape: { type: 'polygon', points: [[0, 0], [2, 0], [1.0004, 1.0006]] } });
    expect((e.shape as unknown as { points: number[][] }).points[2]).toEqual([1, 1.001]);
    expect([37.4, 37.5, -0.4].map((r) => rect(withShape({ rotationDeg: r })).rotationDeg)).toEqual([37, 38, 0]);
    expect([37.4, 52.4].map((r) => rect(finalizeVolume({ ...A, shape: { ...rect(A), rotationDeg: r } }, { shift: true })).rotationDeg)).toEqual([30, 45]);
    expect(rect(withShape({ width: 0.0499 })).width).toBe(0.05);
    expect(rect(withShape({ width: 0.05 })).width).toBe(0.05);
    expect(rect(withShape({ depth: 0.01 })).depth).toBe(0.05);
    for (const dz of [0.0099, 0.01]) {
      const v = finalizeVolume({ ...A, zBottom: 1, zTop: 1 + dz });
      expect(near(v.zTop, 1.01)).toBe(true);
    }
  });
});

describe('UT-602 置き終えたボリュームの既定は「ボリューム N」(既存の番号の最大 + 1)・書き出し設定から写した処理・点の高さ −0.1 m〜+0.1 m', () => {
  it('UT-602 1・2', () => {
    const names = (list: string[]) => list.map((name) => ({ name }));
    expect(nextVolumeName([], 'ボリューム')).toBe('ボリューム 1');
    expect(nextVolumeName(names(['ボリューム 3', 'ボリューム 10', '別名']), 'ボリューム')).toBe('ボリューム 11');
    expect(nextVolumeName(names(['ボリューム 2a', 'ボリューム', 'ボリューム -1']), 'ボリューム')).toBe('ボリューム 1');
    const v = newVolume({ id: crypto.randomUUID(), name: 'ボリューム 1', shape: rect(A), floorZ: 1.25 });
    expect([v.pointCloud, v.panorama, v.zBottom, v.zTop]).toEqual([
      { method: 'cut', strengthCm: 5, fillColor: '#808080' },
      { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
      1.15,
      1.35,
    ]);
    expect(v.id.length).toBeGreaterThan(0);
    expect([A.id, B.id]).not.toContain(v.id);
  });
});

describe('UT-603 多角形にするは矩形の 4 隅を反時計回りの頂点にし、id・名前・高さ・処理を保つ', () => {
  it('UT-603 1・2', () => {
    const asSet = (v: Volume) => (v.shape as unknown as { points: number[][] }).points.map((p) => `${p[0]},${p[1]}`).sort();
    const signed = (pts: readonly (readonly number[])[]) => pts.reduce((s, p, i) => s + p[0]! * pts[(i + 1) % pts.length]![1]! - pts[(i + 1) % pts.length]![0]! * p[1]!, 0);
    const a = toPolygon(v0(), 'A').volumes[0] as Volume;
    expect(asSet(a)).toEqual(['-2,-1', '-2,1', '2,-1', '2,1'].sort());
    const rotated = { ...v0(), volumes: [{ ...A, shape: { ...rect(A), rotationDeg: 90 } }, B] };
    const b = toPolygon(rotated, 'A').volumes[0] as Volume;
    expect(asSet(b)).toEqual(['1,-2', '1,2', '-1,2', '-1,-2'].sort());
    for (const v of [a, b]) {
      expect(signed((v.shape as unknown as { points: number[][] }).points)).toBeGreaterThan(0);
      expect([v.id, v.name, v.zBottom, v.zTop, v.pointCloud, v.panorama]).toEqual([A.id, A.name, A.zBottom, A.zTop, A.pointCloud, A.panorama]);
    }
    const value = v0();
    expect(toPolygon(value, 'B')).toBe(value);
  });
});

describe('UT-W170 値の操作は対象の id が無ければ同じ値(参照)を返し、2D マスクの id の削除は 2D マスクだけを減らす', () => {
  it('UT-W170 1. 無い id の削除・置き換え・形・属性は同じ参照', async () => {
    const { replaceMask2d, replaceVolume } = await import('../../../src/renderer/edit/mask-ops.ts');
    const value = deepFreeze(v0());
    expect(removeMask(value, 'X')).toBe(value);
    expect(replaceVolume(value, { ...A, id: 'X' })).toBe(value);
    expect(replaceMask2d(value, { ...M, id: 'X' })).toBe(value);
    expect(replaceVolumeShape(value, 'X', A.shape)).toBe(value);
    expect(setVolumeAttrs(value, 'X', { name: 'x' })).toBe(value);
  });

  it('UT-W170 2. 2D マスクの id の削除と置き換え', async () => {
    const { replaceMask2d } = await import('../../../src/renderer/edit/mask-ops.ts');
    const value = deepFreeze(v0());
    const removed = removeMask(value, 'M');
    expect(removed.masks2d).toEqual([]);
    expect(removed.volumes).toBe(value.volumes);
    const moved = { ...M, target: { dataset: 'ds-a', index: 3 } };
    const replaced = replaceMask2d(value, moved);
    expect(replaced.masks2d).toEqual([moved]);
    expect(replaced.volumes).toBe(value.volumes);
  });
});

describe('UT-1111 処理の変更は変える項目だけを重ね、キーの順と知らない項目を保ち、変わらなければ同じ参照を返す', () => {
  it('UT-1111 1. patchPanorama の表(方式を替えると前の方式の既定値のままの強さは新しい方式の既定値へ。色は小文字)', () => {
    const base = { method: 'gaussian' as const, x: 1, strengthDeg: 1, fillColor: '#808080' };
    const cases = [
      patchPanorama(base, { method: 'mosaic' }),
      patchPanorama({ ...base, strengthDeg: 2.5 }, { method: 'fill' }),
      patchPanorama(base, { strengthDeg: 3 }),
      patchPanorama(base, { fillColor: '#ABCDEF' }),
      patchPanorama({ method: 'none' }, { method: 'gaussian' }),
    ];
    expect(cases).toEqual([
      { method: 'mosaic', x: 1, strengthDeg: 1, fillColor: '#808080' },
      { method: 'fill', x: 1, strengthDeg: 2.5, fillColor: '#808080' },
      { method: 'gaussian', x: 1, strengthDeg: 3, fillColor: '#808080' },
      { method: 'gaussian', x: 1, strengthDeg: 1, fillColor: '#abcdef' },
      { method: 'gaussian', strengthDeg: 1 },
    ]);
    expect(Object.keys(cases[3]!)).toEqual(['method', 'x', 'strengthDeg', 'fillColor']);
    for (const same of [{ method: 'gaussian' as const }, { strengthDeg: 1 }, { fillColor: '#808080' }, {}]) expect(patchPanorama(base, same)).toBe(base);
  });

  it('UT-1111 2. patchPointCloud の表', () => {
    const base = { method: 'cut' as const, strengthCm: 5, fillColor: '#808080', y: 'k' };
    expect([patchPointCloud(base, { method: 'blur' }), patchPointCloud(base, { strengthCm: 12 }), patchPointCloud(base, { fillColor: 'AVERAGE'.toLowerCase() })]).toEqual([
      { method: 'blur', strengthCm: 5, fillColor: '#808080', y: 'k' },
      { method: 'cut', strengthCm: 12, fillColor: '#808080', y: 'k' },
      { method: 'cut', strengthCm: 5, fillColor: 'average', y: 'k' },
    ]);
    for (const same of [{ method: 'cut' as const }, { strengthCm: 5 }, { fillColor: '#808080' }, {}]) expect(patchPointCloud(base, same)).toBe(base);
  });

  it('UT-1111 3. setVolumeAttrs は処理の変更で A だけを替え、変わらない変更では同じ値を返す', () => {
    const value = deepFreeze(v0());
    const a = setVolumeAttrs(value, 'A', { panorama: { method: 'mosaic' }, pointCloud: { strengthCm: 12 } });
    expect([a.volumes[0]!.panorama, a.volumes[0]!.pointCloud]).toEqual([
      { method: 'mosaic', strengthDeg: 1, fillColor: '#808080' },
      { method: 'cut', strengthCm: 12, fillColor: '#808080' },
    ]);
    expect(a.volumes[1]).toBe(value.volumes[1]);
    expect(Object.keys(a.volumes[0]!)).toEqual(Object.keys(A));
    expect(setVolumeAttrs(value, 'A', { panorama: { method: 'gaussian' }, pointCloud: { fillColor: '#808080' }, name: 'A' })).toBe(value);
  });
});

// ---- 垂直のボリューム(詳細設計 §2.22・§4.56・§4.57。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1184・UT-1185・UT-1192) ----

describe('UT-1184 newVolume は面を渡すと垂直で厚み −0.1〜0.1、渡さなければ水平で、どちらも向きを省かずに決まったキーの並びで書く', () => {
  it('UT-1184 1・2', () => {
    const shape = { type: 'rect', center: [0, 1.5], width: 2, depth: 1, rotationDeg: 0 } as const;
    const a = newVolume({ id: 'v1', name: 'ボリューム 1', shape, plane: { origin: [1, 0], headingDeg: 0 } });
    expect(Object.keys(a)).toEqual(['id', 'name', 'orientation', 'plane', 'shape', 'zBottom', 'zTop', 'pointCloud', 'panorama']);
    expect([a.orientation, a.plane, a.zBottom, a.zTop]).toEqual(['vertical', { origin: [1, 0], headingDeg: 0 }, -0.1, 0.1]);
    const b = newVolume({ id: 'h1', name: 'h1', shape: { type: 'rect', center: [1, 1], width: 2, depth: 2, rotationDeg: 0 }, floorZ: 1 });
    expect(Object.keys(b)).toEqual(['id', 'name', 'orientation', 'shape', 'zBottom', 'zTop', 'pointCloud', 'panorama']);
    expect([b.orientation, b.zBottom, b.zTop]).toEqual(['horizontal', 0.9, 1.1]);
  });
});

describe('UT-1185 finalizeVolume は面の origin を 0.001 m に丸め、向きを −180〜180 に畳んで 0.001° に丸め、面の無いボリュームには面を足さない', () => {
  it('UT-1185 1〜3', () => {
    const plane = (p: NonNullable<Volume['plane']>) => finalizeVolume(withPlane(V1, p)).plane;
    expect(plane({ origin: [1.23456, -0.0004], headingDeg: 190.25 })).toEqual({ origin: [1.235, 0], headingDeg: -169.75 });
    expect(Object.is(plane({ origin: [1.23456, -0.0004], headingDeg: 190.25 })!.origin[1], 0)).toBe(true);
    expect([plane({ origin: [2, 1], headingDeg: 540 })!.headingDeg, plane({ origin: [2, 1], headingDeg: -180 })!.headingDeg, plane({ origin: [2, 1], headingDeg: 12.34567 })!.headingDeg]).toEqual([180, -180, 12.346]);
    const e = finalizeVolume({ ...V1, shape: { type: 'rect', center: [0, 1.5], width: 0.04, depth: 1, rotationDeg: 0 }, zTop: -0.245 });
    expect([rect(e).width, e.zTop]).toEqual([0.05, -0.24]);
    const f = finalizeVolume(withoutOrientation(V1));
    expect(Object.keys(f)).not.toContain('orientation');
    expect(Object.keys(f)).not.toContain('plane');
  });
});

describe('UT-1192 多角形にするは垂直でも局所座標の 4 隅を頂点にし、向きと面を変えない', () => {
  it('UT-1192 1', () => {
    const value: ProjectValue = { volumes: [V1], masks2d: [], export: {} };
    const v = toPolygon(value, 'V1').volumes[0]!;
    expect(v.shape).toEqual({
      type: 'polygon',
      points: [
        [-1, 1],
        [1, 1],
        [1, 2],
        [-1, 2],
      ],
    });
    expect([v.orientation, v.plane, v.zBottom, v.zTop]).toEqual([V1.orientation, V1.plane, V1.zBottom, V1.zTop]);
  });
});

// ---- 2D マスクごとの処理(詳細設計 §4.26。単体試験仕様 test-unit/mask2d-process.yml の UT-1658) ----

describe('UT-1658 newMask2d は固定の既定の処理を持ち、setMask2dPanorama はそのマスクだけを変え、変わらなければ同じ値を返す', () => {
  const shape = { type: 'rect', latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 } as const;

  it('UT-1658 1. newMask2d のキーの並びと既定', () => {
    const m = newMask2d({ id: 'n', name: 'Panoマスク 1', target: { dataset: 'd', index: 2 }, shape });
    expect(Object.keys(m)).toEqual(['id', 'name', 'target', 'shape', 'panorama']);
    expect(m.panorama).toEqual({ method: 'gaussian', strengthDeg: 1, fillColor: '#808080' });
  });

  it('UT-1658 2. 方式を変えると既定のままの強さは新しい方式の既定、色は小文字、ほかのマスク・ボリューム・export は同じ参照', () => {
    const value = v0();
    const a = setMask2dPanorama(value, 'M', { method: 'mosaic' });
    expect(a.masks2d[0]?.panorama).toEqual({ method: 'mosaic', strengthDeg: 1, fillColor: '#808080' });
    const b = setMask2dPanorama(a, 'M', { method: 'fill', fillColor: '#ABCDEF' });
    expect(b.masks2d[0]?.panorama).toEqual({ method: 'fill', strengthDeg: 1, fillColor: '#abcdef' });
    expect([b.volumes === value.volumes, b.export === value.export]).toEqual([true, true]);
  });

  it('UT-1658 3. 同じ値と無い id は同じ値を返す', () => {
    const value = v0();
    expect(setMask2dPanorama(value, 'M', { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' })).toBe(value);
    expect(setMask2dPanorama(value, 'nothing', { method: 'mosaic' })).toBe(value);
  });
});
