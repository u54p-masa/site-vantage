// 読み取りプロセスで NVD を開く(詳細設計 §5.58.1。test-unit/nvd.yml の UT-2002)。
import { describe, expect, it } from 'vitest';
import { makeNvd, makeTempDir } from '../../../core/test/synth/index.ts';
import type { BundleSummary } from '../../src/shared/summary.ts';
import { connectReader } from '../synth/viewer.ts';

describe('UT-2002 読み取りプロセスで NVD を開くと階なしで警告なしの要約になる', () => {
  it('UT-2002 要約と警告', async () => {
    const tmp = await makeTempDir('be-nvd-open-');
    const reader = connectReader();
    try {
      const res = await reader.request('open', { path: await tmp.write('x.nvd', makeNvd().bytes) }).response;
      if (!res.ok) throw new Error(JSON.stringify(res.error));
      const summary = res.value as BundleSummary;
      expect(summary.bundle.kind).toBe('nvd');
      expect(summary.floors).toEqual([]);
      expect(summary.datasets[0]!.hasMap).toBe(false);
      expect(summary.datasets[0]!.mapFloor).toBeNull();
      expect(summary.warnings).toEqual([]);
    } finally {
      await reader.service.shutdown();
      reader.close();
      await tmp.dispose();
    }
  });
});
