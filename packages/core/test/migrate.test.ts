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

function project(volumes: Json[], exportValue: Json, version: 1 | 2 | 3 = 1): Json {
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

describe('UT-882 版 1 の読み替えは方式・強さ・色・color・点群の強さの有無の 72 通りで、ボリュームの値・書き出し設定・migration が機能設計 §3.8.1 の表と完全一致する', () => {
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

      // 機能設計 §3.8.1 の表を手で書き下した期待。写す元は既定値で埋めた版 1 の書き出し設定(方式 gaussian・強さ 1.0・色 #808080・点群 5 cm)。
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
        3,
      );

      const fromValue = MaskProject.fromValue(structuredClone(input));
      expect(fromValue.data, JSON.stringify(c)).toEqual(want);
      expect(fromValue.migration, JSON.stringify(c)).toEqual({ volumes: 5, masks2d: 0 });
      expect(JSON.stringify(fromValue.data)).not.toContain('blurColor');
      expect(JSON.stringify(fromValue.data)).not.toContain('"color"');
      expect(validateProject(structuredClone(input))).toEqual(fromValue.data);
    }
  });
});

describe('UT-883 読み替えは値の置き換え・削除・末尾への追加だけで、キーの順と知らない項目を保ち、今の版は 1 字も変えず、入力を書き換えない', () => {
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
    expect(data.version).toBe(3);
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

  it('UT-883 3・4. d(版 3)は JSON の文字列が入力と同じで migration は null', () => {
    const d = project(
      [volume('V1', { method: 'fill', fillColor: 'average', x: 1 }, { method: 'none', strengthDeg: 2 })],
      { panorama: { fillColor: '#123456' }, pointCloud: { strengthCm: 10, fillColor: '#ABCDEF' } },
      3,
    );
    const before = structuredClone(d);
    const p = MaskProject.fromValue(d);
    expect(JSON.stringify(p.data, null, 2)).toBe(JSON.stringify(d, null, 2));
    expect(p.migration).toBeNull();
    expect(d).toEqual(before);
  });
});

describe('UT-W320 読み替えの残りの枝: ボリュームの無い版 1、export の無い項目、2 度目の読み替え、fillColor を既に持つ pointCloud', () => {
  it('UT-W320 1. a(ボリューム 0・export {})は version 3・export {}・migration { volumes: 0, masks2d: 0 }', () => {
    const a = MaskProject.fromValue(project([], {}));
    expect(a.data).toEqual(project([], {}, 3));
    expect(a.migration).toEqual({ volumes: 0, masks2d: 0 });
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
    expect(d.migration).toEqual({ volumes: 0, masks2d: 0 });
  });
});

// ---- 2D マスクごとの処理(詳細設計 §2.6。単体試験仕様 test-unit/mask2d-process.yml の UT-1650〜UT-1652) ----

const RECT = { type: 'rect', latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 };
const mask = (id: string, extra: Json = {}): Json => ({ id, target: { dataset: 'd', index: 0 }, shape: { ...RECT }, ...extra });
const withMasks = (version: 1 | 2 | 3, masks: Json[], exportValue: Json): Json => ({ version, source: { ...SOURCE }, volumes: [], masks2d: masks, export: exportValue });

describe('UT-1650 版 2 の読み替えは各 2D マスクへ export.panorama の値を写し、export を変えず、migration は volumes 0・masks2d は全部', () => {
  const methods = [
    [null, 'gaussian'],
    ['mosaic', 'mosaic'],
    ['fill', 'fill'],
  ] as const;
  const strengths = [null, 2.5] as const;
  const colors = [
    [null, '#808080'],
    ['#ABCDEF', '#abcdef'],
    ['average', 'average'],
  ] as const;

  it('UT-1650 1. 方式・強さ・色の有無の 18 通りの値が表と完全一致する', () => {
    let n = 0;
    for (const [method, wantMethod] of methods)
      for (const strengthDeg of strengths)
        for (const [fillColor, wantColor] of colors) {
          n++;
          const panoramaIn: Json = { ...(method === null ? {} : { method }), ...(strengthDeg === null ? {} : { strengthDeg }), ...(fillColor === null ? {} : { fillColor }) };
          const input = withMasks(2, [mask('a'), mask('b')], { panorama: panoramaIn });
          const { data, migration } = MaskProject.fromValue(structuredClone(input));
          const want = { method: wantMethod, strengthDeg: strengthDeg ?? 1.0, fillColor: wantColor };
          expect(data.masks2d.map((m) => m.panorama), JSON.stringify(panoramaIn)).toEqual([want, want]);
          expect(data.version).toBe(3);
          expect(data.export).toEqual({ panorama: panoramaIn });
          expect(migration).toEqual({ volumes: 0, masks2d: 2 });
        }
    expect(n).toBe(18);
  });

  it('UT-1650 2. キーの順と知らない項目を保ち、panorama は末尾に足し、知らない項目の panorama は位置を保って置き換える。もう一度読むと migration は null', () => {
    const input = withMasks(2, [{ x_a: 1, ...mask('a') }, { id: 'b', panorama: 'junk', target: { dataset: 'd', index: 0 }, shape: { ...RECT } }], { panorama: { method: 'mosaic' }, x_e: 1 });
    const before = structuredClone(input);
    const { data } = MaskProject.fromValue(input);
    expect(input).toEqual(before);
    expect(Object.keys(data.masks2d[0] as Json)).toEqual(['x_a', 'id', 'target', 'shape', 'panorama']);
    expect(Object.keys(data.masks2d[1] as Json)).toEqual(['id', 'panorama', 'target', 'shape']);
    expect(data.masks2d[1]?.panorama).toEqual({ method: 'mosaic', strengthDeg: 1.0, fillColor: '#808080' });
    expect(data.export).toEqual({ panorama: { method: 'mosaic' }, x_e: 1 });
    const twice = MaskProject.fromValue(structuredClone(data));
    expect(twice.data).toEqual(data);
    expect(twice.migration).toBeNull();
  });
});

describe('UT-1651 版 1 の読み替えは版 2 を経て版 3 まで進み、ボリュームと 2D マスクに同じ処理を写す', () => {
  it('UT-1651 1. ボリューム 1・2D マスク 2 の版 1 の値と migration', () => {
    const input: Json = { ...withMasks(1, [mask('a'), mask('b')], { panorama: { method: 'fill', fillColor: '#123456' } }), volumes: [volume('V', 'cut')] };
    const { data, migration } = MaskProject.fromValue(input);
    const want = { method: 'fill', strengthDeg: 1.0, fillColor: '#123456' };
    expect(data.version).toBe(3);
    expect(data.volumes[0]?.panorama).toEqual(want);
    expect(data.masks2d.map((m) => m.panorama)).toEqual([want, want]);
    expect(migration).toEqual({ volumes: 1, masks2d: 2 });
  });
});

describe('UT-1652 版 3 の 2D マスクの panorama は省けず、方式の none と範囲の外の値は PROJECT_INVALID で、版 4 は newer', () => {
  const issue = (extra: Json): string[] => {
    try {
      validateProject(withMasks(3, [mask('a', extra)], {}));
    } catch (e) {
      const params = (e as { params: { issues: { path: string }[] } }).params;
      return params.issues.map((i) => i.path);
    }
    return [];
  };

  it('UT-1652 1. 違反の位置の表', () => {
    expect([
      issue({}),
      issue({ panorama: { method: 'none' } }),
      issue({ panorama: { method: 'gaussian', strengthDeg: 0 } }),
      issue({ panorama: { method: 'gaussian', strengthDeg: 5.1 } }),
      issue({ panorama: { method: 'fill', fillColor: 'red' } }),
      issue({ panorama: { method: 'fill', fillColor: 'average', strengthDeg: 5, x: 1 } }),
    ]).toEqual([['masks2d.0.panorama'], ['masks2d.0.panorama.method'], ['masks2d.0.panorama.strengthDeg'], ['masks2d.0.panorama.strengthDeg'], ['masks2d.0.panorama.fillColor'], []]);
  });

  it('UT-1652 2. 版 4 は PROJECT_VERSION の newer', () => {
    expect(() => validateProject({ ...withMasks(3, [], {}), version: 4 })).toThrow(expect.objectContaining({ code: 'PROJECT_VERSION', params: expect.objectContaining({ kind: 'newer' }) }));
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
