// スペースクリアの保存の形と検証(詳細設計 §62.2・§62.3・§62.25.3。単体試験仕様 test-unit/hide-volume.yml の UT-6850〜UT-6852、hide-volume-3.yml の UT-7242・UT-7243・UT-7246、hide-volume-7.yml の UT-8634〜UT-8636)。
// 姿勢を書かない形は版 2・基準の点 (0, 0, 0)・向き 0 として読む(単体試験仕様の各パーツの先頭の注記)。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_FILE, SettingsStore, readHideVolumePanel } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import {
  HIDE_VOLUME_LIMITS,
  applyHideVolumePatch,
  findHideVolumes,
  hidePolygonCentroid,
  hideRectFrame,
  hideRectVertices,
  isHideLocalRect,
  isHideRect,
  isHideVolumeName,
  parseHideVolume,
  parseHideVolumePatch,
  readHideVolume,
  readHideVolumeRows,
  type HideVolume,
  type HideVolumeRow,
} from '../../src/shared/hide-volume.ts';

const square = (id: string, extra: Partial<HideVolume> = {}): HideVolume => ({
  id,
  name: `V${id}`,
  version: 2,
  origin: [0, 0, 0],
  orientationDeg: [0, 0, 0],
  shape: 'polygon',
  vertices: [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ],
  bottom: 0,
  top: 3,
  enabled: true,
  ...extra,
});

describe('UT-6850 parseHideVolume は形と範囲が合う立体だけを受け、名前の前後の空白を除き、違いを拒む', () => {
  it('a〜g', () => {
    // a
    expect(parseHideVolume({ ...square('a'), name: '  足場 ' })).toEqual({ ...square('a'), name: '足場' });
    // b
    expect(parseHideVolume({ ...square('a'), vertices: [[0, 0], [1, 1]] })).toBeNull();
    expect(parseHideVolume({ ...square('a'), vertices: Array.from({ length: 65 }, (_, i) => [Math.cos(i), Math.sin(i)]) })).toBeNull();
    // c
    expect(parseHideVolume({ ...square('a'), top: 0 })).toBeNull();
    // d
    expect(parseHideVolume({ ...square('a'), name: '   ' })).toBeNull();
    expect(parseHideVolume({ ...square('a'), name: 'x'.repeat(101) })).toBeNull();
    // e
    expect(parseHideVolume({ ...square('a'), extra: 1 })).toBeNull();
    // f
    expect(parseHideVolume({ ...square('a'), vertices: [[0, 0], [1, Number.NaN], [1, 1]] })).toBeNull();
    // g
    expect(isHideVolumeName(' a ')).toBe(true);
    expect(isHideVolumeName('')).toBe(false);
    expect(isHideVolumeName('あ'.repeat(100))).toBe(true);
  });
});

describe('UT-6851 parseHideVolumePatch・applyHideVolumePatch・readHideVolumeRows・findHideVolumes', () => {
  it('a. 操作の検証', () => {
    expect(parseHideVolumePatch({ instanceId: 'A', siteId: 1, volumes: [square('x'), square('x')] })).toBeNull();
    // 数の上限は置かない(65 個も受ける)
    expect(parseHideVolumePatch({ instanceId: 'A', siteId: 1, volumes: Array.from({ length: 65 }, (_, i) => square(`v${i}`)) })!.volumes).toHaveLength(65);
    expect(parseHideVolumePatch({ instanceId: 'A', siteId: 1, volumes: [] })).toEqual({ instanceId: 'A', siteId: 1, volumes: [] });
    expect(parseHideVolumePatch({ instanceId: 'A', siteId: -1, volumes: [] })).toBeNull();
    // volumes が配列でなければ拒む
    expect(parseHideVolumePatch({ instanceId: 'A', siteId: 1, volumes: { 0: square('x') } })).toBeNull();
  });
  it('b. 当てる', () => {
    const rows: HideVolumeRow[] = [
      { instanceId: 'A', siteId: 1, volumes: [square('p')] },
      { instanceId: 'B', siteId: 2, volumes: [square('q')] },
    ];
    const put = applyHideVolumePatch(rows, { instanceId: 'A', siteId: 1, volumes: [square('r')] });
    expect(put.at(-1)).toEqual({ instanceId: 'A', siteId: 1, volumes: [square('r')] });
    expect(put).toHaveLength(2);
    expect(applyHideVolumePatch(put, { instanceId: 'A', siteId: 1, volumes: [] })).toEqual([{ instanceId: 'B', siteId: 2, volumes: [square('q')] }]);
  });
  it('c. 読む d. 引く', () => {
    const read = readHideVolumeRows(
      [
        { instanceId: 'A', siteId: 1, volumes: [square('ok'), square('bad', { top: -1 })] },
        { instanceId: 'A', siteId: 2, volumes: [{ id: 'z' }] },
        { instanceId: 'C', siteId: 3, volumes: [square('c')] },
      ],
      new Set(['A']),
    );
    expect(read).toEqual([{ instanceId: 'A', siteId: 1, volumes: [square('ok')] }]);
    expect(findHideVolumes(read, 'A', 1)).toEqual([square('ok')]);
    expect(findHideVolumes(read, 'A', 9)).toEqual([]);
  });
});

describe('UT-6852 parseSettingsPatch の hideVolume、既定の hideVolumes、SettingsStore の読み・当て・インスタンスの削除', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  it('a. 受けと拒み b. 既定', () => {
    const patch = { instanceId: 'A', siteId: 1, volumes: [square('a')] };
    expect(parseSettingsPatch({ hideVolume: patch })).toEqual({ hideVolume: patch });
    expect(parseSettingsPatch({ hideVolume: { ...patch, volumes: [square('a', { top: -1 })] } })).toBeNull();
    expect(DEFAULT_SETTINGS.hideVolumes).toEqual([]);
  });
  it('c. SettingsStore', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const d = mkdtempSync(join(tmpdir(), 'sv-hide-'));
    dirs.push(d);
    const instances = [
      { id: 'A', url: 'https://a.example', name: 'A' },
      { id: 'B', url: 'https://b.example', name: 'B' },
    ];
    writeFileSync(join(d, SETTINGS_FILE), JSON.stringify({ version: 1, instances, hideVolumes: [{ instanceId: 'A', siteId: 1, volumes: [square('a')] }] }));
    const store = new SettingsStore(d);
    expect(store.settings.hideVolumes).toEqual([{ instanceId: 'A', siteId: 1, volumes: [square('a')] }]);
    store.patch({ hideVolume: { instanceId: 'B', siteId: 2, volumes: [square('b')] } });
    expect(new SettingsStore(d).settings.hideVolumes).toEqual([
      { instanceId: 'A', siteId: 1, volumes: [square('a')] },
      { instanceId: 'B', siteId: 2, volumes: [square('b')] },
    ]);
    store.setInstances([instances[1]!]);
    expect(store.settings.hideVolumes).toEqual([{ instanceId: 'B', siteId: 2, volumes: [square('b')] }]);
  });
});

const RECT: [number, number][] = [
  [0, 0],
  [2, 0],
  [2, 1],
  [0, 1],
];

describe('UT-7242 parseHideVolume の shape と高さの下限', () => {
  it('a〜h', () => {
    const { shape: _s, ...noShape } = square('a');
    // a
    expect(parseHideVolume(noShape)!.shape).toBe('polygon');
    // b
    const b1 = { ...square('a'), shape: 'rect', vertices: hideRectVertices([0, 0], 4, 2, 0) };
    expect(parseHideVolume(b1)!.shape).toBe('rect');
    expect(parseHideVolume({ ...square('a'), shape: 'rect', vertices: hideRectVertices([0, 0], 4, 2, 30) })!.shape).toBe('polygon');
    // c
    expect(parseHideVolume({ ...square('a'), shape: 'rect', vertices: [[0, 0], [2, 0], [3, 1], [1, 1]] })!.shape).toBe('polygon');
    // d
    expect(parseHideVolume({ ...square('a'), shape: 'rect', vertices: [[0, 0], [2, 0], [2, 1], [1, 2], [0, 1]] })!.shape).toBe('polygon');
    // e
    const e = { ...square('e'), shape: 'circle' };
    expect(parseHideVolume(e)).toBeNull();
    // f
    expect(parseHideVolume({ ...square('a'), bottom: 1, top: 1.01 })).not.toBeNull();
    expect(parseHideVolume({ ...square('a'), bottom: 1, top: 1.0099 })).toBeNull();
    // g
    expect(HIDE_VOLUME_LIMITS.minHeight).toBe(0.01);
    // h
    const rows = readHideVolumeRows([{ instanceId: 'A', siteId: 1, volumes: [b1, e] }], new Set(['A']));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.volumes.map((v) => [v.id, v.shape])).toEqual([['a', 'rect']]);
  });
});

describe('UT-7243 isHideRect・hideRectFrame・hideRectVertices', () => {
  it('a〜d', () => {
    expect(isHideRect(RECT)).toBe(true);
    // 丸めの許し(1e-6 m 以内)
    expect(isHideRect([[0, 0], [2, 0.0000004], [2, 1], [0, 1]])).toBe(true);
    // 時計回りは偽
    expect(isHideRect([...RECT].reverse())).toBe(false);
    const f = hideRectFrame(RECT)!;
    expect(f.center).toEqual([1, 0.5]);
    expect(f.u).toEqual([1, 0]);
    expect([f.width, f.depth, f.deg]).toEqual([2, 1, 0]);
    expect(hideRectFrame([[0, 0], [1, 0], [0, 1]])).toBeNull();
    const v = hideRectVertices([5, 5], 2, 1, 90);
    const exp = [
      [5.5, 4],
      [5.5, 6],
      [4.5, 6],
      [4.5, 4],
    ];
    v.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(exp[i]![0]!, 9);
      expect(p[1]).toBeCloseTo(exp[i]![1]!, 9);
    });
    const g = hideRectFrame(v)!;
    expect(g.deg).toBeCloseTo(90, 9);
    expect(g.width).toBeCloseTo(2, 9);
    expect(g.depth).toBeCloseTo(1, 9);
  });
});

describe('UT-7246 データと設定の分岐', () => {
  it('a. isHideRect の各判定', () => {
    expect(isHideRect(RECT.slice(0, 3))).toBe(false);
    expect(isHideRect([[0, 0], [4, 0], [3, 2], [1, 2]])).toBe(false);
    expect(isHideRect([...RECT].reverse())).toBe(false);
    expect(isHideRect(RECT)).toBe(true);
    // 辺の長さが 0
    expect(isHideRect([[0, 0], [0, 0], [0, 1], [0, 1]])).toBe(false);
    // 向かい合う辺の和が 0 でない(台形)
    expect(isHideRect([[0, 0], [3, 0], [2, 1], [0, 1]])).toBe(false);
    expect(isHideRect([[0, 0], [2, 0], [2, 1], [0, 1.5]])).toBe(false);
    // 平行四辺形(直交しない)
    expect(isHideRect([[0, 0], [2, 0], [3, 1], [1, 1]])).toBe(false);
  });
  it('b. parseHideVolume の shape の 3 通り', () => {
    const local = hideRectVertices([0, 0], 2, 1, 0);
    const { shape: _s, ...noShape } = square('a', { vertices: local });
    expect(parseHideVolume(noShape)!.shape).toBe('polygon');
    expect(parseHideVolume({ ...square('a'), shape: 'polygon', vertices: local })!.shape).toBe('polygon');
    expect(parseHideVolume({ ...square('a'), shape: 'rect', vertices: local })!.shape).toBe('rect');
  });
  it('c. readHideVolumePanel のキーごとの落とし方と物でない入力', () => {
    const d = DEFAULT_SETTINGS.panels.hideVolume;
    expect(readHideVolumePanel(null)).toEqual(d);
    expect(readHideVolumePanel([1])).toEqual(d);
    expect(readHideVolumePanel({ dock: 'float', x: 40, y: 50, width: 300, embedHeight: 220 })).toEqual({ dock: 'float', x: 40, y: 50, width: 300, embedHeight: 220, fill: 'bottom', pointsInsideOnly: false, pointsHighlight: false });
    expect(readHideVolumePanel({ dock: 'side', x: -1, y: 'a', width: 10, embedHeight: 50 })).toEqual(d);
    expect(readHideVolumePanel({ embedHeight: null })).toEqual(d);
    expect(readHideVolumePanel(3)).toEqual(d);
    expect(readHideVolumePanel({ x: 'a' }).x).toBe(12);
    expect(readHideVolumePanel({ width: 20001 }).width).toBe(280);
    expect(readHideVolumePanel({ y: 20000 }).y).toBe(20000);
  });
});

describe('UT-7246 データと設定の分岐(補)', () => {
  it('d. parseHideVolume の id・parseHideVolumePatch の物でない入力と知らないキー・readHideVolumeRows の列でない volumes', () => {
    expect(parseHideVolume({ ...square('a'), id: 1 })).toBeNull();
    expect(parseHideVolume({ ...square('a'), id: '' })).toBeNull();
    expect(parseHideVolume({ ...square('a'), id: 'x'.repeat(65) })).toBeNull();
    expect(parseHideVolume({ ...square('a'), id: 'x'.repeat(64) })).not.toBeNull();
    expect(parseHideVolumePatch(null)).toBeNull();
    expect(parseHideVolumePatch([])).toBeNull();
    expect(parseHideVolumePatch({ instanceId: 'A', siteId: 1, volumes: [], extra: 1 })).toBeNull();
    expect(readHideVolumeRows([{ instanceId: 'A', siteId: 1, volumes: 'x' }], new Set(['A']))).toEqual([]);
    // 向かい合う辺の和は片方が 0 なら他方も 0(4 辺の和はいつも 0)
    expect(isHideRect([[0, 0], [2, 0], [2, 1], [0, 1.0000001]])).toBe(true);
  });
});

// ---- 保存の形と版の読み分け(詳細設計 §62.25.3) ----

const V = {
  id: 'v',
  name: '足場',
  version: 2,
  origin: [10.0000004, 20, 3],
  orientationDeg: [190, 0, -180],
  shape: 'rect',
  vertices: hideRectVertices([0, 0], 4, 2, 0),
  bottom: 0,
  top: 1,
  enabled: true,
};

const closeVertices = (a: readonly (readonly number[])[], b: readonly (readonly number[])[], eps = 1e-9): void => {
  expect(a).toHaveLength(b.length);
  a.forEach((p, i) => p.forEach((v, k) => expect(Math.abs(v - b[i]![k]!)).toBeLessThanOrEqual(eps)));
};

describe('UT-8634 parseHideVolume は版 2 の立体だけを受けて姿勢を丸めて寄せ、版の違い・姿勢の欠け・知らないキーを拒み、局所の軸に沿わない矩形は polygon', () => {
  it('a. 版 2 の立体', () => {
    const r = parseHideVolume(V)!;
    expect(r.origin).toEqual([10, 20, 3]);
    expect(r.orientationDeg).toEqual([-170, 0, 180]);
    expect(r.shape).toBe('rect');
    expect(r.vertices).toEqual(V.vertices);
  });
  it('b〜d. 版・姿勢・キーの違いは null', () => {
    for (const version of [1, 3, '2']) expect(parseHideVolume({ ...V, version })).toBeNull();
    const { version: _v, ...noVersion } = V;
    expect(parseHideVolume(noVersion)).toBeNull();
    for (const key of ['origin', 'orientationDeg'] as const) {
      const { [key]: _k, ...rest } = V;
      expect(parseHideVolume(rest)).toBeNull();
      for (const bad of [[1, 2], [1, Number.NaN, 2], [1, Number.POSITIVE_INFINITY, 2], [1, '2', 3]]) expect(parseHideVolume({ ...V, [key]: bad })).toBeNull();
    }
    expect(parseHideVolume({ ...V, extra: 1 })).toBeNull();
  });
  it('e. 局所の軸に沿わない矩形は polygon(頂点と姿勢は同じ)', () => {
    const turned = hideRectVertices([0, 0], 4, 2, 30);
    const flipped = [...V.vertices.slice(2), ...V.vertices.slice(0, 2)];
    for (const vertices of [turned, flipped]) {
      const r = parseHideVolume({ ...V, vertices })!;
      expect(r.shape).toBe('polygon');
      expect(r.vertices).toEqual(vertices);
      expect([r.origin, r.orientationDeg]).toEqual([
        [10, 20, 3],
        [-170, 0, 180],
      ]);
    }
    // f
    expect([isHideLocalRect(V.vertices), isHideLocalRect(turned), isHideLocalRect(flipped), isHideLocalRect([[0, 0], [2, 0], [3, 1], [1, 1]])]).toEqual([true, false, false, false]);
  });
});

const L1 = { id: 'l1', name: '旧', shape: 'rect', vertices: hideRectVertices([10, 20], 4, 2, 30), bottom: 3, top: 5, enabled: true };

describe('UT-8635 readHideVolume は版の無い矩形を中心と bottom を基準の点・向き (0, 0, 角) へ読み替え、局所の値を丸めない', () => {
  it('a. 読み替え', () => {
    const r = readHideVolume(L1)!;
    expect([r.version, r.origin, r.orientationDeg, r.shape, r.bottom, r.top]).toEqual([2, [10, 20, 3], [0, 0, 30], 'rect', 0, 2]);
    closeVertices(r.vertices, [
      [-2, -1],
      [2, -1],
      [2, 1],
      [-2, 1],
    ]);
  });
  it('b. 局所は丸めない', () => {
    const a = readHideVolume(L1)!;
    const r = readHideVolume({ ...L1, vertices: hideRectVertices([10.0000004, 20], 4, 2, 30) })!;
    expect(r.origin).toEqual([10, 20, 3]);
    r.vertices.forEach((p, i) => expect(Math.abs(p[0] - (a.vertices[i]![0] + 0.0000004))).toBeLessThanOrEqual(1e-9));
  });
  it('c. 角 180・−90', () => {
    expect(readHideVolume({ ...L1, vertices: hideRectVertices([10, 20], 4, 2, 180) })!.orientationDeg).toEqual([0, 0, 180]);
    expect(readHideVolume({ ...L1, vertices: hideRectVertices([10, 20], 4, 2, -90) })!.orientationDeg).toEqual([0, 0, -90]);
  });
  it('d〜f. 姿勢のキーの一部・今までの検証に合わない値は null、版 2 は parseHideVolume と同じ', () => {
    expect(readHideVolume({ ...L1, origin: [0, 0, 0] })).toBeNull();
    expect(readHideVolume({ ...L1, orientationDeg: [0, 0, 0] })).toBeNull();
    expect(readHideVolume({ ...L1, top: 2 })).toBeNull();
    expect(readHideVolume(V)).toEqual(parseHideVolume(V));
    expect(readHideVolume(null)).toBeNull();
  });
});

describe('UT-8636 版の無い多角形の読み替え・hidePolygonCentroid・parseHideVolumePatch・readHideVolumeRows', () => {
  const lShape: [number, number][] = [
    [100, 200],
    [104, 200],
    [104, 201],
    [101, 201],
    [101, 203],
    [100, 203],
  ];
  it('a. 多角形は面積の重心と bottom を基準の点・向き 0', () => {
    const r = readHideVolume({ id: 'p', name: 'P', shape: 'polygon', vertices: lShape, bottom: 1, top: 3, enabled: false })!;
    expect([r.version, r.origin, r.orientationDeg, r.shape, r.bottom, r.top]).toEqual([2, [101.5, 201, 1], [0, 0, 0], 'polygon', 0, 2]);
    closeVertices(
      r.vertices,
      lShape.map(([x, y]) => [x - 101.5, y - 201]),
    );
  });
  it('b. 面積の重心(面積 0 は平均)', () => {
    closeVertices(
      [
        hidePolygonCentroid([
          [0, 0],
          [4, 0],
          [4, 1],
          [1, 1],
          [1, 3],
          [0, 3],
        ]),
        hidePolygonCentroid([
          [0, 0],
          [1, 0],
          [2, 0],
        ]),
      ],
      [
        [1.5, 1],
        [1, 0],
      ],
    );
    expect(hidePolygonCentroid([])).toEqual([0, 0]);
  });
  it('c. 矩形でない rect は polygon・向き 0', () => {
    const r = readHideVolume({ id: 'c', name: 'C', shape: 'rect', vertices: [[0, 0], [2, 0], [3, 1], [1, 1]], bottom: 0, top: 1, enabled: true })!;
    expect([r.shape, r.orientationDeg]).toEqual(['polygon', [0, 0, 0]]);
  });
  it('d. parseHideVolumePatch は版を持たない立体を拒む', () => {
    const { version: _v, origin: _o, orientationDeg: _r, ...legacy } = square('b');
    expect(parseHideVolumePatch({ instanceId: 'A', siteId: 1, volumes: [square('a'), legacy] })).toBeNull();
  });
  it('e. readHideVolumeRows は版 2 と版の無い立体を読んで合わない立体だけを捨てる', () => {
    const rows = readHideVolumeRows([{ instanceId: 'A', siteId: 1, volumes: [V, L1, { ...L1, id: 'bad', top: 2 }, { ...V, id: 'v3', version: 3 }] }], new Set(['A']));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.volumes).toEqual([parseHideVolume(V), readHideVolume(L1)]);
  });
});
