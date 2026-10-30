// renderer/services/hit-count.service.ts(詳細設計 §5.23・§2.12。test-unit/app-edit.yml の UT-618)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Volume } from '@bundle-editor/core/geometry';
import { maskListItems, panoramasNote } from '../../../src/renderer/edit/mask-list.ts';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { HitCountService } from '../../../src/renderer/services/hit-count.service.ts';
import { volumeShapeKey } from '../../../src/shared/edit-keys.ts';
import { A, t, v0 } from '../edit/fixtures.ts';
import { OverlayService } from '../../../src/renderer/services/overlay.service.ts';
import { PreviewService } from '../../../src/renderer/services/preview.service.ts';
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

  it('UT-618 2・3. 進み具合を足し、書き出しの間は取り消して終わりで送り直す', async () => {
    const w = await world();
    w.service.schedule();
    await vi.advanceTimersByTimeAsync(500);
    const key = volumeShapeKey(A, w.get().export.occlusion);
    const req = w.f.count[0]!;
    req.progress({ volumes: [{ key, done: 0, total: 4, found: [] }] });
    req.progress({ volumes: [{ key, done: 1, total: 4, found: ['P'] }] });
    req.progress({ volumes: [{ key, done: 2, total: 4, found: [] }] });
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
  });
});

describe('UT-626 ヘルパーの状態に追従する: 重ね表示は starting で層を消して ready で求め直し、ready 以外ではプレビューも求めず、unavailable・stopped では数え上げを送らず「—」「数えられません」にする', () => {
  const SUMMARY = { datasets: [{ position: 0, folder: 'ds-a', displayName: 'DS A' }], panoramas: [{ key: '0/00000', dataset: 0, index: 0, name: '00000' }] } as never;

  function world() {
    let value: ProjectValue = v0();
    const f = fakeRequests();
    const overlay = new OverlayService({ requests: f.requests, value: () => value });
    const preview = new PreviewService({ requests: f.requests, value: () => value, summary: () => SUMMARY, decode: async () => null, sink: () => null });
    const hits = new HitCountService({ requests: f.requests, value: () => value });
    const setState = (s: 'ready' | 'starting' | 'stopped' | 'unavailable') => [overlay, preview, hits].forEach((x) => x.setServiceState(s));
    return { f, overlay, preview, hits, setState, setValue: (v: ProjectValue) => (value = v), get: () => value };
  }

  it('UT-626 1. starting で層を消して ready で精密を 1 回、starting の間は重ね表示もプレビューも求めない', async () => {
    const w = world();
    w.setState('ready');
    w.overlay.panoShown('0/00000');
    w.f.overlay[0]!.resolve({ format: 'equirect', width: 1, height: 1, volumes: [], invalid: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.overlay.layer()).not.toBeNull();
    w.setState('starting');
    expect(w.overlay.layer()).toBeNull();
    w.setValue({ ...w.get(), volumes: [{ ...A, zTop: 3 }, ...w.get().volumes.slice(1)] });
    w.overlay.valueChanged();
    w.preview.setPano('0/00000');
    w.preview.setEnabled(true);
    expect([w.f.overlay.length, w.f.preview.length]).toEqual([1, 0]);
    w.setState('ready');
    expect(w.f.overlay.slice(1).map((r) => [r.args.level, r.args.coarse])).toEqual([[2, false]]);
  });

  it('UT-626 2. stopped・unavailable は送らず「—」と「数えられません」、starting の間の契機は送る', async () => {
    for (const state of ['stopped', 'unavailable'] as const) {
      const w = world();
      w.setState(state);
      w.hits.valueChanged();
      w.hits.schedule();
      await vi.advanceTimersByTimeAsync(500);
      expect(w.f.count).toHaveLength(0);
      const items = maskListItems(w.get(), w.hits.results(), SUMMARY, w.hits.availability(), t);
      expect(items[0]!.range).toBe(t('maskList.rangeUnavailable'));
      expect(items[0]!.range).toBe('—');
      expect(panoramasNote(w.hits.availability(), t)).toBe(t('maskAttr.countUnavailable'));
    }
    const f = world();
    f.setState('starting');
    f.hits.schedule();
    await vi.advanceTimersByTimeAsync(500);
    expect(f.f.count).toHaveLength(1);
  });

  it('UT-626 3. 重ね表示の MASK_SERVICE_UNAVAILABLE は層を消し、ビューに理由を出さない', async () => {
    const w = world();
    w.setState('ready');
    w.overlay.panoShown('0/00000');
    w.f.overlay[0]!.resolve({ format: 'equirect', width: 1, height: 1, volumes: [], invalid: [] });
    await vi.advanceTimersByTimeAsync(0);
    w.overlay.panoShown('0/00000');
    w.f.overlay[1]!.reject({ code: 'MASK_SERVICE_UNAVAILABLE', params: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.overlay.layer()).toBeNull();
    expect(w.overlay.error()).toBeNull();
  });
});
