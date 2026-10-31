// 版 1 のプロジェクトファイルの読み替え(詳細設計 §2.6・機能設計 §3.8.1。test-unit/project.yml の UT-882・UT-883・UT-W320、test-unit/core-vertical-volume.yml の UT-1170)。
// 期待は機能設計 §3.8.1 の表を試験の中で手で書き下したもので、project/migrate.ts・mask/settings.ts の式を通さない。
import { describe, expect, it } from 'vitest';
import { MaskProject } from '../src/project/mask-project.ts';
import { validateProject } from '../src/project/schema.ts';
import { normalizeVolume } from '../src/mask/normalize.ts';

type Json = Record<string, unknown>;

const SOURCE = { fileName: 'a.bundle', size: 10, serial: '123' };

function volume(id: string, pointCloud: unknown, panorama: unknown = 'blur'): Json {
  return {
    id,
    name: id,
    shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 },
    zBottom: 0,
    zTop: 1,
    pointCloud,
    panorama,
  };
}

function project(volumes: Json[], exportValue: Json, version: 1 | 2 = 1): Json {
  return { version, source: { ...SOURCE }, volumes, masks2d: [], export: exportValue };
}

/** 版 1 のボリュームの組(パノラマ・点群の全部の値を 1 度ずつ含む)。 */
const V1_VOLUMES: readonly (readonly [string, string, 'blur' | 'none'])[] = [
  ['A', 'cut', 'blur'],
  ['B', 'blurColor', 'none'],
  ['C', 'fill', 'blur'],
  ['D', 'blur', 'blur'],
  ['E', 'mosaic', 'none'],
];

describe('UT-882 版 1 の読み替えは方式・強さ・色・color・点群の強さの有無の 72 通りで、ボリュームの値・書き出し設定・migration が §3.8.1 の表と完全一致する', () => {
  const cases: { method: string | null; strengthDeg: number | null; fillColor: string | null; color: 'gray' | 'average' | null; strengthCm: number | null }[] = [];
  for (const method of [null, 'mosaic', 'fill'])
    for (const strengthDeg of [null, 2.5])
      for (const fillColor of [null, '#ABCDEF'])
        for (const color of [null, 'gray', 'average'] as const) for (const strengthCm of [null, 12]) cases.push({ method, strengthDeg, fillColor, color, strengthCm });

  it('UT-882 1〜4. 72 通りの値と migration', () => {
    expect(cases).toHaveLength(72);
    for (const c of cases) {
      const panoramaIn: Json = {
        ...(c.method === null ? {} : { method: c.method }),
        ...(c.strengthDeg === null ? {} : { strengthDeg: c.strengthDeg }),
        ...(c.fillColor === null ? {} : { fillColor: c.fillColor }),
      };
      const cloudIn: Json = { ...(c.strengthCm === null ? {} : { strengthCm: c.strengthCm }), ...(c.color === null ? {} : { color: c.color }) };
      const exportIn: Json = { panorama: panoramaIn, ...(Object.keys(cloudIn).length === 0 ? {} : { pointCloud: cloudIn }) };
      const input = project(V1_VOLUMES.map(([id, cloud, pano]) => volume(id, cloud, pano)), exportIn);

      // §3.8.1 の表を手で書き下した期待。写す元は既定値で埋めた版 1 の書き出し設定(方式 gaussian・強さ 1.0・色 #808080・点群 5 cm)。
      const method = c.method ?? 'gaussian';
      const strengthDeg = c.strengthDeg ?? 1.0;
      const panoColor = c.fillColor === null ? '#808080' : '#abcdef';
      const strengthCm = c.strengthCm ?? 5;
      const pano = (p: 'blur' | 'none'): Json => ({ method: p === 'none' ? 'none' : method, strengthDeg, fillColor: panoColor });
      const cloud = (p: string): Json =>
        p === 'blurColor'
          ? { method: 'fill', strengthCm, fillColor: c.color === 'gray' ? '#808080' : 'average' }
          : { method: p, strengthCm, fillColor: panoColor };
      const cloudOut: Json = { ...(c.strengthCm === null ? {} : { strengthCm: c.strengthCm }), ...(c.fillColor === null ? {} : { fillColor: c.fillColor }) };
      // 向きは各ボリュームの末尾に horizontal(詳細設計 §2.22)。
      const want = project(
        V1_VOLUMES.map(([id, p, q]) => ({ ...volume(id, cloud(p), pano(q)), orientation: 'horizontal' })),
        { panorama: panoramaIn, ...(Object.keys(cloudOut).length === 0 ? {} : { pointCloud: cloudOut }) },
        2,
      );

      const fromValue = MaskProject.fromValue(structuredClone(input));
      expect(fromValue.data, JSON.stringify(c)).toEqual(want);
      expect(fromValue.migration, JSON.stringify(c)).toEqual({ volumes: 5 });
      expect(JSON.stringify(fromValue.data)).not.toContain('blurColor');
      expect(JSON.stringify(fromValue.data)).not.toContain('"color"');
      expect(validateProject(structuredClone(input))).toEqual(fromValue.data);
    }
  });
});

describe('UT-883 読み替えは値の置き換え・削除・末尾への追加だけで、キーの順と知らない項目を保ち、版 2 は 1 字も変えず、入力を書き換えない', () => {
  const legacyA = (): Json => ({
    version: 1,
    source: { ...SOURCE },
    x_root: { n: 1 },
    volumes: [
      {
        id: 'V1',
        pointCloud: 'blurColor',
        name: 'V1',
        shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 },
        zBottom: 0,
        zTop: 1,
        panorama: 'blur',
        x_volume: [1, 'a'],
      },
    ],
    masks2d: [],
    export: {
      occlusion: { marginPx: 3 },
      pointCloud: { color: 'average', x_c: 1 },
      panorama: { method: 'mosaic', fillColor: '#123456', x_p: true },
      x_export: 'e',
    },
  });

  it('UT-883 1・4. a はキーの順を保ち、処理をその位置でオブジェクトに替え、export.pointCloud は color を消して fillColor を末尾に足す', () => {
    const input = legacyA();
    const before = structuredClone(input);
    const { data } = MaskProject.fromValue(input);
    const v = data.volumes[0] as unknown as Json;
    expect(Object.keys(data as Json)).toEqual(['version', 'source', 'x_root', 'volumes', 'masks2d', 'export']);
    expect(data.version).toBe(2);
    expect(Object.keys(v)).toEqual(['id', 'pointCloud', 'name', 'shape', 'zBottom', 'zTop', 'panorama', 'x_volume', 'orientation']);
    expect(v['pointCloud']).toEqual({ method: 'fill', strengthCm: 5, fillColor: 'average' });
    expect(v['panorama']).toEqual({ method: 'mosaic', strengthDeg: 1.0, fillColor: '#123456' });
    expect(Object.keys(data.export)).toEqual(['occlusion', 'pointCloud', 'panorama', 'x_export']);
    expect(data.export.panorama).toEqual({ method: 'mosaic', fillColor: '#123456', x_p: true });
    expect(data.export.pointCloud).toEqual({ x_c: 1, fillColor: '#123456' });
    expect(Object.keys(data.export.pointCloud ?? {})).toEqual(['x_c', 'fillColor']);
    expect((data as Json)['x_root']).toEqual({ n: 1 });
    expect(v['x_volume']).toEqual([1, 'a']);
    expect(input).toEqual(before);
  });

  it('UT-883 2・4. b は pointCloud の無い export の末尾に pointCloud を作り、c は color だけの pointCloud の枠ごと消す', () => {
    const b = legacyA();
    delete (b['export'] as Json)['pointCloud'];
    const bBefore = structuredClone(b);
    const bData = MaskProject.fromValue(b).data;
    expect(Object.keys(bData.export)).toEqual(['occlusion', 'panorama', 'x_export', 'pointCloud']);
    expect(bData.export.pointCloud).toEqual({ fillColor: '#123456' });
    expect(b).toEqual(bBefore);

    const c = legacyA();
    (c['export'] as Json)['pointCloud'] = { color: 'average' };
    delete ((c['export'] as Json)['panorama'] as Json)['fillColor'];
    const cBefore = structuredClone(c);
    expect(MaskProject.fromValue(c).data.export).not.toHaveProperty('pointCloud');
    expect(c).toEqual(cBefore);
  });

  it('UT-883 3・4. d(版 2)は JSON の文字列が入力と同じで migration は null', () => {
    const d = project(
      [volume('V1', { method: 'fill', fillColor: 'average', x: 1 }, { method: 'none', strengthDeg: 2 })],
      { panorama: { fillColor: '#123456' }, pointCloud: { strengthCm: 10, fillColor: '#ABCDEF' } },
      2,
    );
    const before = structuredClone(d);
    const p = MaskProject.fromValue(d);
    expect(JSON.stringify(p.data, null, 2)).toBe(JSON.stringify(d, null, 2));
    expect(p.migration).toBeNull();
    expect(d).toEqual(before);
  });
});

describe('UT-W320 読み替えの残りの枝: ボリュームの無い版 1、export の無い項目、2 度目の読み替え、fillColor を既に持つ pointCloud', () => {
  it('UT-W320 1. a(ボリューム 0・export {})は version 2・export {}・migration { volumes: 0 }', () => {
    const a = MaskProject.fromValue(project([], {}));
    expect(a.data).toEqual(project([], {}, 2));
    expect(a.migration).toEqual({ volumes: 0 });
  });

  it('UT-W320 2. b(fill の方式・強さ無し)のボリュームの強さは 1.0、色は既定の #808080', () => {
    const b = MaskProject.fromValue(project([volume('V1', 'cut')], { panorama: { method: 'fill' } }));
    expect(b.data.volumes[0]?.panorama).toEqual({ method: 'fill', strengthDeg: 1.0, fillColor: '#808080' });
    expect(b.data.volumes[0]?.pointCloud).toEqual({ method: 'cut', strengthCm: 5, fillColor: '#808080' });
    expect(b.data.export).toEqual({ panorama: { method: 'fill' } });
  });

  it('UT-W320 3. c は読み替えた値をもう一度読むと値が同じで migration が null', () => {
    const once = MaskProject.fromValue(project([volume('V1', 'blurColor')], {})).data;
    const twice = MaskProject.fromValue(structuredClone(once));
    expect(twice.data).toEqual(once);
    expect(twice.migration).toBeNull();
  });

  it('UT-W320 4. d の export.pointCloud は color だけを消して { strengthCm: 7 } のまま', () => {
    const d = MaskProject.fromValue(project([], { pointCloud: { color: 'gray', strengthCm: 7 } }));
    expect(d.data.export.pointCloud).toEqual({ strengthCm: 7 });
    expect(d.migration).toEqual({ volumes: 0 });
  });
});

// ---- 垂直のボリューム(詳細設計 §2.22。単体試験仕様 test-unit/core-vertical-volume.yml の UT-1170) ----

describe('UT-1170 版 1 の読み替えは各ボリュームの向きを horizontal にし、知らない項目の vertical を置き換え、plane は知らない項目として残す', () => {
  const a: Json = { ...volume('a', 'cut', 'blur') };
  const b: Json = { ...volume('b', 'cut', 'blur'), orientation: 'vertical', plane: { origin: [2, 1], headingDeg: 90 } };

  it('UT-1170 1〜3. a は末尾に horizontal、b は位置を保って horizontal で plane は元のまま、どちらも frame は null', () => {
    const { data } = MaskProject.fromValue(project([structuredClone(a), structuredClone(b)], {}));
    const [va, vb] = data.volumes as unknown as Json[];
    expect(Object.keys(va as Json)).toEqual([...Object.keys(a), 'orientation']);
    expect((va as Json)['orientation']).toBe('horizontal');
    expect(Object.keys(vb as Json)).toEqual(Object.keys(b));
    expect((vb as Json)['orientation']).toBe('horizontal');
    expect((vb as Json)['plane']).toEqual({ origin: [2, 1], headingDeg: 90 });
    for (const v of data.volumes) expect(normalizeVolume(v).frame).toBeNull();
  });
});
