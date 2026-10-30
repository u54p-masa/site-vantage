// renderer/services/hit-count.service.ts(詳細設計 §5.23・§2.12。test-unit/app-edit.yml の UT-618)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Volume } from '@bundle-editor/core/geometry';
import { volumeRange } from '../../../src/renderer/edit/mask-list.ts';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { HitCountService } from '../../../src/renderer/services/hit-count.service.ts';
import { volumeShapeKey } from '../../../src/shared/edit-keys.ts';
import { A, B, t, v0 } from '../edit/fixtures.ts';
import { fakeRequests } from './edit-fakes.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** 準備の済んだ状態(最初の数え上げを送って片付けた後)。 */
async function world() {
  let value: ProjectValue = v0();
  const f = fakeRequests();
  const service = new HitCountService({ requests: f.requests, value: () => value });
  service.valueChanged();
  service.setServiceState('ready');
  await vi.advanceTimersByTimeAsync(600);
  f.count.splice(0).forEach((r) => r.resolve());
  await vi.advanceTimersByTimeAsync(0);
  const setA = (patch: Partial<Volume>) => {
    value = { ...value, volumes: [{ ...(value.volumes[0] as Volume), ...patch }, ...value.volumes.slice(1)] };
    service.valueChanged();
  };
  return { f, service, setA, set: (v: ProjectValue) => (value = v), get: () => value };
}

describe('UT-618 数え上げは契機のたびに 0.5 秒の待ちを張り直し、countProgress を鍵ごとに足し、書き出しの間は取り消して終わったら送り直す', () => {
  it('UT-618 1. 形の変更から 0.5 秒で 1 回、名前・処理の変更と削除では送らない', async () => {
    const w = await world();
    w.setA({ zTop: 3 });
    await vi.advanceTimersByTimeAsync(300);
    w.setA({ zTop: 4 });
    await vi.advanceTimersByTimeAsync(499);
    expect(w.f.count).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.f.count).toHaveLength(1);
    expect(w.f.count[0]!.args).toEqual({ volumes: w.get().volumes, occlusion: w.get().export.occlusion });
    w.f.count[0]!.resolve();
    w.setA({ name: '別' });
    w.setA({ pointCloud: 'blurColor', panorama: 'none' });
    w.set({ ...w.get(), volumes: w.get().volumes.slice(0, 1) });
    w.service.valueChanged();
    await vi.advanceTimersByTimeAsync(1000);
    expect(w.f.count).toHaveLength(1);
  });

  it('UT-618 2〜4. 進み具合を足し、書き出しの間は取り消して終わりで送り直し、失敗は「数えられません」', async () => {
    const w = await world();
    w.service.schedule();
    await vi.advanceTimersByTimeAsync(500);
    const key = volumeShapeKey(A, w.get().export.occlusion);
    const req = w.f.count[0]!;
    req.progress({ volumes: [{ key, done: 0, total: 4, found: [] }] });
    req.progress({ volumes: [{ key, done: 1, found: ['P'] }] });
    req.progress({ volumes: [{ key, done: 2, found: [] }] });
    const r = w.service.results().get(key)!;
    expect([r.done, r.total, [...r.found]]).toEqual([2, 4, ['P']]);

    for (let i = 0; i < 3; i++) {
      const running = w.f.count[w.f.count.length - 1]!;
      w.service.exportStarted();
      expect(running.signal.aborted).toBe(true);
      const n = w.f.count.length;
      w.service.exportFinished();
      expect(w.f.count).toHaveLength(n + 1);
      expect(w.f.count[n]!.args.volumes).toEqual(w.get().volumes);
    }

    w.f.count[w.f.count.length - 1]!.reject({ code: 'MASK_WORKER_FAILED', params: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.service.availability()).toBe('failed');
    expect(w.service.error()?.code).toBe('MASK_WORKER_FAILED');
    expect(volumeRange(B, undefined, w.service.availability(), t)).toBe('数えられません');
  });
});
