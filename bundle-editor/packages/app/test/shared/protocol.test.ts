// shared/protocol.ts・shared/bridge-api.ts の定数(詳細設計 §3.9・§3.10。test-unit/app-shared.yml の UT-431)。
import { describe, expect, it } from 'vitest';
import { CHANNELS } from '../../src/shared/bridge-api.ts';
import { APP_ERROR_CODES, APP_WARNING_CODES, OPS, PRIORITIES } from '../../src/shared/protocol.ts';

describe('UT-431 口の定義: 優先度の列・op・アプリのコード・チャネル名の集合が設計どおり', () => {
  it('UT-431 優先度・op・コード・チャネル', () => {
    expect([...PRIORITIES]).toEqual(['move', 'current', 'markers', 'cloudNode', 'map', 'prefetch']);
    expect(new Set(OPS)).toEqual(
      new Set(['open', 'panoLevel', 'markers', 'prefetch', 'cloudPrepare', 'cloudNode', 'mapAssets', 'projectProbe', 'projectOpen', 'projectSave']),
    );
    expect(OPS).toHaveLength(10);
    expect(new Set(Object.keys(APP_ERROR_CODES))).toEqual(new Set(['WORK_DIR_UNAVAILABLE', 'NOT_OPEN']));
    expect(new Set(Object.keys(APP_WARNING_CODES))).toEqual(new Set(['SITE_MODEL_UNREADABLE', 'MAP_UNREADABLE', 'CLOUD_UNREADABLE']));
    const channels = Object.values(CHANNELS);
    expect(channels.every((c) => c.startsWith('be:'))).toBe(true);
    expect(new Set(channels).size).toBe(channels.length);
    expect(channels).toContain('be:reader:port');
  });
});
