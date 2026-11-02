// shared/protocol.ts・shared/bridge-api.ts の定数(詳細設計 §3.9・§3.10・§3.13・§3.14。test-unit/app-shared.yml の UT-431)。
import { describe, expect, it } from 'vitest';
import { CHANNELS } from '../../src/shared/bridge-api.ts';
import { APP_ERROR_CODES, APP_ERROR_KEYS, APP_WARNING_CODES, OPS, PRIORITIES } from '../../src/shared/protocol.ts';

describe('UT-431 口の定義: 優先度の列・op・アプリのコード・チャネル名の集合が設計どおり', () => {
  it('UT-431 優先度・op・コード・チャネル', () => {
    expect([...PRIORITIES]).toEqual(['move', 'current', 'markers', 'cloudNode', 'map', 'prefetch']);
    expect(new Set(OPS)).toEqual(
      new Set([
        'open',
        'panoLevel',
        'markers',
        'panoDepth',
        'overlapStart',
        'overlapHidden',
        'overlapSave',
        'overlapMarks',
        'thumbsRead',
        'thumbsSave',
        'prefetch',
        'cloudPrepare',
        'cloudNode',
        'mapAssets',
        'topViewMap',
        'siteMapTiles',
        'projectProbe',
        'projectOpen',
        'projectSave',
        'maskOverlay',
        'maskPreview',
        'maskCount',
        'maskCheckOutput',
        'maskCloudPreview',
      ]),
    );
    expect(OPS).toHaveLength(24);
    expect(new Set(Object.keys(APP_ERROR_CODES))).toEqual(new Set(['WORK_DIR_UNAVAILABLE', 'NOT_OPEN', 'SITE_MAP_MISMATCH', 'MASK_SERVICE_UNAVAILABLE', 'MASK_SERVICE_EXITED']));
    expect(new Set(Object.keys(APP_WARNING_CODES))).toEqual(new Set(['SITE_MODEL_UNREADABLE', 'MAP_UNREADABLE', 'CLOUD_UNREADABLE', 'SITE_MAP_INFO_UNREADABLE', 'SITE_MAP_UNREADABLE', 'MASK_PANO_UNREADABLE', 'PROJECT_MIGRATED', 'OVERLAP_TOO_MANY_DATASETS', 'TOP_VIEW_UNAVAILABLE']));
    // 辞書の appError のコード(読み取りプロセスのコードと書き出しの EXPORT_PROCESS_EXITED。詳細設計 §3.16)。
    expect(new Set(APP_ERROR_KEYS)).toEqual(new Set([...Object.keys(APP_ERROR_CODES), 'EXPORT_PROCESS_EXITED']));
    const channels = Object.values(CHANNELS);
    expect(channels.every((c) => c.startsWith('be:'))).toBe(true);
    expect(new Set(channels).size).toBe(channels.length);
    expect(channels).toContain('be:reader:port');
    for (const key of ['exportOutputDialog', 'exportConfirmOverwrite', 'exportStart', 'exportAbort', 'exportEvent'] as const) expect(CHANNELS[key].startsWith('be:export:')).toBe(true);
    expect(CHANNELS.nodeStatus.startsWith('be:node:')).toBe(true);
    // appInfo のチャネルは be:app:info(詳細設計 §3.19)。
    expect(CHANNELS.appInfo).toBe('be:app:info');
  });
});
