// 前の形のプロジェクトファイルの読み替え(詳細設計 §2.6・機能設計 §3.8.1。test-unit/project.yml の UT-882・UT-883・UT-W320)。
// 期待は手で書いた表で、project/migrate.ts の式を通さない。
import { describe, expect, it } from 'vitest';
import { MaskProject } from '../src/project/mask-project.ts';
import { validateProject } from '../src/project/schema.ts';

type Json = Record<string, unknown>;

const SOURCE = { fileName: 'a.bundle', size: 10, serial: '123' };

function volume(id: string, pointCloud: string): Json {
  return {
    id,
    name: id,
    shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 },
    zBottom: 0,
    zTop: 1,
    pointCloud,
    panorama: 'blur',
  };
}

function project(volumes: Json[], exportValue: Json): Json {
  return { version: 1, source: { ...SOURCE }, volumes, masks2d: [], export: exportValue };
}

describe('UT-882 前の形の読み替えは blurColor の有無 × color × パノラマの方式 × fillColor の有無の 24 通りで、値と migration が規則の表と完全一致する', () => {
  const cases: { has: boolean; color: 'gray' | 'average' | null; method: 'fill' | 'gaussian'; fillColor: string | null }[] = [];
  for (const has of [true, false]) {
    for (const color of ['gray', 'average', null] as const) {
      for (const method of ['fill', 'gaussian'] as const) {
        for (const fillColor of ['#123456', null]) cases.push({ has, color, method, fillColor });
      }
    }
  }

  it('UT-882 1〜4. 24 通りの値と migration', () => {
    expect(cases).toHaveLength(24);
    for (const c of cases) {
      const volumes = c.has ? [volume('V1', 'blurColor'), volume('V2', 'cut'), volume('V3', 'blurColor')] : [volume('V2', 'cut')];
      const panorama: Json = { method: c.method, ...(c.fillColor === null ? {} : { fillColor: c.fillColor }) };
      const input = project(volumes, { panorama, ...(c.color === null ? {} : { pointCloud: { color: c.color } }) });

      // 手で書いた期待の表。
      const wantVolumes = c.has ? [volume('V1', 'fill'), volume('V2', 'cut'), volume('V3', 'fill')] : [volume('V2', 'cut')];
      let wantFill = c.fillColor;
      if (c.has && c.color !== 'gray' && c.fillColor === null) wantFill = 'average';
      const wantPanorama: Json = { method: c.method, ...(wantFill === null ? {} : { fillColor: wantFill }) };
      const wantMigration = c.has
        ? { volumes: 2, panoramaFill: c.color !== 'gray' && c.method === 'fill' && c.fillColor === null }
        : null;
      const want = project(wantVolumes, { panorama: wantPanorama });

      const fromValue = MaskProject.fromValue(structuredClone(input));
      expect(fromValue.data, JSON.stringify(c)).toEqual(want);
      expect(fromValue.migration, JSON.stringify(c)).toEqual(wantMigration);
      expect(JSON.stringify(fromValue.data)).not.toContain('blurColor');
      expect(fromValue.data.export).not.toHaveProperty('pointCloud');
      expect(Object.keys(fromValue.data.export.panorama ?? {})).toEqual(Object.keys(wantPanorama));
      expect(validateProject(structuredClone(input))).toEqual(fromValue.data);
    }
  });
});

describe('UT-883 読み替えは値の置き換え・削除・末尾への追加だけで、キーの順と知らない項目を保ち、今の形は 1 字も変えず、入力を書き換えない', () => {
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
      panorama: { method: 'gaussian', x_p: true },
      pointCloud: { color: 'average', x_c: 1 },
      x_export: 'e',
    },
  });

  it('UT-883 1・4. a はキーの順を保ち pointCloud を fill に替え、fillColor を panorama の末尾に足し、pointCloud は { x_c: 1 }', () => {
    const input = legacyA();
    const before = structuredClone(input);
    const { data } = MaskProject.fromValue(input);
    const v = data.volumes[0] as unknown as Json;
    expect(Object.keys(v)).toEqual(['id', 'pointCloud', 'name', 'shape', 'zBottom', 'zTop', 'panorama', 'x_volume']);
    expect(v['pointCloud']).toBe('fill');
    expect(Object.keys(data.export)).toEqual(['occlusion', 'panorama', 'pointCloud', 'x_export']);
    expect(data.export.panorama).toEqual({ method: 'gaussian', x_p: true, fillColor: 'average' });
    expect(Object.keys(data.export.panorama ?? {})).toEqual(['method', 'x_p', 'fillColor']);
    expect(data.export.pointCloud).toEqual({ x_c: 1 });
    expect((data as Json)['x_root']).toEqual({ n: 1 });
    expect(v['x_volume']).toEqual([1, 'a']);
    expect(input).toEqual(before);
  });

  it('UT-883 2・4. b は panorama を export の末尾に作り、c は pointCloud の枠ごと消す', () => {
    const b = legacyA();
    delete (b['export'] as Json)['panorama'];
    const bBefore = structuredClone(b);
    const bData = MaskProject.fromValue(b).data;
    expect(Object.keys(bData.export)).toEqual(['occlusion', 'pointCloud', 'x_export', 'panorama']);
    expect(bData.export.panorama).toEqual({ fillColor: 'average' });
    expect(b).toEqual(bBefore);

    const c = legacyA();
    (c['export'] as Json)['pointCloud'] = { color: 'average' };
    const cBefore = structuredClone(c);
    expect(MaskProject.fromValue(c).data.export).not.toHaveProperty('pointCloud');
    expect(c).toEqual(cBefore);
  });

  it('UT-883 3・4. d(今の形)は JSON の文字列が入力と同じで migration は null', () => {
    const d = project([volume('V1', 'fill')], { panorama: { fillColor: '#123456' }, pointCloud: { strengthCm: 10 } });
    const before = structuredClone(d);
    const p = MaskProject.fromValue(d);
    expect(JSON.stringify(p.data, null, 2)).toBe(JSON.stringify(d, null, 2));
    expect(p.migration).toBeNull();
    expect(d).toEqual(before);
  });
});

describe('UT-W320 読み替えの残りの枝: pointCloud の枠の無い前の形、average を既に持つ fill、2 度目の読み替え、ボリュームの無い color の削除', () => {
  it('UT-W320 1. a は fill・export { panorama: { fillColor: average } }・数 1・変化 偽', () => {
    const a = MaskProject.fromValue(project([volume('V1', 'blurColor')], {}));
    expect(a.data.volumes[0]?.pointCloud).toBe('fill');
    expect(a.data.export).toEqual({ panorama: { fillColor: 'average' } });
    expect(a.migration).toEqual({ volumes: 1, panoramaFill: false });
  });

  it('UT-W320 2. b は fillColor を変えず、変化は偽', () => {
    const b = MaskProject.fromValue(project([volume('V1', 'blurColor')], { panorama: { method: 'fill', fillColor: 'average' } }));
    expect(b.data.export.panorama).toEqual({ method: 'fill', fillColor: 'average' });
    expect(b.migration).toEqual({ volumes: 1, panoramaFill: false });
  });

  it('UT-W320 3. c は値が同じで migration が null', () => {
    const once = MaskProject.fromValue(project([volume('V1', 'blurColor')], {})).data;
    const twice = MaskProject.fromValue(structuredClone(once));
    expect(twice.data).toEqual(once);
    expect(twice.migration).toBeNull();
  });

  it('UT-W320 4. d の export.pointCloud は { strengthCm: 7 } で、migration は null', () => {
    const d = MaskProject.fromValue(project([], { pointCloud: { color: 'gray', strengthCm: 7 } }));
    expect(d.data.export.pointCloud).toEqual({ strengthCm: 7 });
    expect(d.migration).toBeNull();
  });
});
