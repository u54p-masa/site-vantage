// スペースクリアの保存の形と検証(詳細設計 §62.2・§62.3。単体試験仕様 test-unit/hide-volume.yml の UT-6850〜UT-6852 と hide-volume-3.yml の UT-7242・UT-7243・UT-7246)。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_FILE, SettingsStore, readHideVolumePanel } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import { applyHideVolumePatch, findHideVolumes, hideRectFrame, hideRectVertices, isHideRect, isHideVolumeName, parseHideVolume, parseHideVolumePatch, readHideVolumeRows, type HideVolume, type HideVolumeRow } from '../../src/shared/hide-volume.ts';

const square = (id: string, extra: Partial<HideVolume> = {}): HideVolume => ({
  id,
  name: `V${id}`,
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
  it('a〜e', () => {
    const { shape: _s, ...noShape } = square('a');
    expect(parseHideVolume(noShape)!.shape).toBe('polygon');
    expect(parseHideVolume({ ...square('a'), shape: 'rect', vertices: RECT })!.shape).toBe('rect');
    expect(parseHideVolume({ ...square('a'), shape: 'rect', vertices: [[0, 0], [2, 0], [2.5, 1], [0, 1]] })!.shape).toBe('polygon');
    expect(parseHideVolume({ ...square('a'), shape: 'circle' })).toBeNull();
    expect(parseHideVolume({ ...square('a'), bottom: 1.2, top: 1.21 })).not.toBeNull();
    expect(parseHideVolume({ ...square('a'), bottom: 0, top: 0.009 })).toBeNull();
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
    // 辺の長さが 0
    expect(isHideRect([[0, 0], [0, 0], [0, 1], [0, 1]])).toBe(false);
    // 向かい合う辺の和が 0 でない(台形)
    expect(isHideRect([[0, 0], [3, 0], [2, 1], [0, 1]])).toBe(false);
    expect(isHideRect([[0, 0], [2, 0], [2, 1], [0, 1.5]])).toBe(false);
    // 平行四辺形(直交しない)
    expect(isHideRect([[0, 0], [2, 0], [3, 1], [1, 1]])).toBe(false);
  });
  it('b. parseHideVolume の shape の 3 通り', () => {
    expect(parseHideVolume({ ...square('a'), shape: 'polygon', vertices: RECT })!.shape).toBe('polygon');
    expect(parseHideVolume({ ...square('a'), shape: 'rect', vertices: RECT })!.shape).toBe('rect');
    const { shape: _s, ...noShape } = square('a', { vertices: RECT });
    expect(parseHideVolume(noShape)!.shape).toBe('polygon');
  });
  it('c. readHideVolumePanel のキーごとの落とし方と物でない入力', () => {
    const d = DEFAULT_SETTINGS.panels.hideVolume;
    expect(readHideVolumePanel(null)).toEqual(d);
    expect(readHideVolumePanel([1])).toEqual(d);
    expect(readHideVolumePanel({ dock: 'float', x: 40, y: 50, width: 300, embedHeight: 220 })).toEqual({ dock: 'float', x: 40, y: 50, width: 300, embedHeight: 220, fill: 'bottom' });
    expect(readHideVolumePanel({ dock: 'side', x: -1, y: 'a', width: 10, embedHeight: 50 })).toEqual(d);
    expect(readHideVolumePanel({ embedHeight: null })).toEqual(d);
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
