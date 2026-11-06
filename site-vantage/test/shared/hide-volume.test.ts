// スペースクリアの保存の形と検証(詳細設計 §62.2・§62.3。単体試験仕様 test-unit/hide-volume.yml の UT-6850〜UT-6852)。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_FILE, SettingsStore } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import { applyHideVolumePatch, findHideVolumes, isHideVolumeName, parseHideVolume, parseHideVolumePatch, readHideVolumeRows, type HideVolume, type HideVolumeRow } from '../../src/shared/hide-volume.ts';

const square = (id: string, extra: Partial<HideVolume> = {}): HideVolume => ({
  id,
  name: `V${id}`,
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
    expect(parseHideVolumePatch({ instanceId: 'A', siteId: 1, volumes: Array.from({ length: 65 }, (_, i) => square(`v${i}`)) })).toBeNull();
    expect(parseHideVolumePatch({ instanceId: 'A', siteId: 1, volumes: [] })).toEqual({ instanceId: 'A', siteId: 1, volumes: [] });
    expect(parseHideVolumePatch({ instanceId: 'A', siteId: -1, volumes: [] })).toBeNull();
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
