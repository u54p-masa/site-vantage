// マスクのプレビューと数え上げの全体レビューの直し(詳細設計 §73.13.2・§73.14.4・§73.15.2・§73.16.2)と、機能をまたぐ sync の試験。
// 単体試験仕様 test-unit/mask-6.yml の UT-9628〜UT-9634・UT-9638・UT-9639。mask-preview.service.test.ts は 50 KB を越えているので、このファイルに分ける。
// bridge は作り物(応えを試験が返す)、時計は偽、MaskService・サイト・設定・パノラマの表示は signal の作り物(ほかの 2 つの試験と同じ)。sync() は app.config の effect の代わりに試験が呼ぶ。
import { computed, signal, type WritableSignal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { Volume, VolumePointCloud } from '../../../src/shared/be-core.ts';
import type { MaskToolsStatus } from '../../../src/shared/mask-api.ts';
import type { MaskPanoView } from '../../../src/shared/mask-pano.ts';
import type { MaskCloudPaint, MaskOverlayValue, MaskServiceState } from '../../../src/shared/mask-service-api.ts';
import { newMaskVolume, type MaskShape } from '../../../src/shared/mask-volume.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { MASK_COUNT_DEBOUNCE_MS, MASK_PREVIEW_DEBOUNCE_MS, MaskPreviewService } from '../../../src/renderer/services/mask-preview.service.ts';
import type { MaskExportState, MaskStatus } from '../../../src/renderer/services/mask.service.ts';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';

const shapeAt = (x: number): MaskShape => ({ kind: 'rect', origin: [x, 0, 0], orientationDeg: [0, 0, 0], vertices: [[-1, -1], [1, -1], [1, 1], [-1, 1]], bottom: 0, top: 2 });
const vol = (id: string, x: number, pointCloud: VolumePointCloud): Volume => newMaskVolume(id, id, shapeAt(x), { pointCloud, panorama: { method: 'gaussian', strengthDeg: 1 } as Volume['panorama'] });
const CUT = (x = 0): Volume => vol('cut', x, { method: 'cut' });
const BLUR = (x = 30): Volume => vol('blur', x, { method: 'blur', strengthCm: 5 });
const P = 1_000_001;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

interface Pending {
  readonly run: () => void;
  readonly ms: number;
  cancelled: boolean;
}

type CloudAnswer = Result<{ readonly paints: readonly MaskCloudPaint[]; readonly invalid: readonly string[] }>;

const OVERLAY = (imageId: number): MaskOverlayValue => ({ imageId, format: 'equirect', width: 8, height: 4, volumes: [{ id: 'blur', rects: [{ face: 0, x: 0, y: 0, width: 1, height: 1, classes: Uint8Array.from([1]) }] }], invalid: [] });

function setup(opts: { volumes?: readonly Volume[]; cloudPreview?: boolean; panoPreview?: boolean; overlay?: boolean; imageId?: number | null; open?: boolean } = {}) {
  const status: WritableSignal<MaskStatus> = signal('ready');
  const volumes = signal<readonly Volume[]>(opts.volumes ?? [BLUR()]);
  const effective = signal<readonly Volume[] | null>(null);
  const effectiveVolumes = computed(() => effective() ?? volumes());
  const imageId = signal<number | null>(opts.imageId ?? null);
  const settings = signal<AppSettings>(mergeSettings(DEFAULT_SETTINGS, { panels: { mask: { panoPreview: opts.panoPreview ?? false, overlay: opts.overlay ?? false, cloudPreview: opts.cloudPreview ?? false } } }));
  const editingId = signal<string | null>(null);
  /** 編集のセッションの間か(MaskService.editing)。浮かせた枠の試験は editingId と別に入れる。 */
  const editing = signal(false);
  const tools = signal<MaskToolsStatus | null>({ ok: true });
  const exportState = signal<MaskExportState>({ kind: 'idle' });
  const handle = signal<number | null>(7);
  const enabled = signal(true);
  const counts: { readonly args: readonly [number, number, readonly Volume[]]; readonly resolve: (r: Result<null>) => void }[] = [];
  const clouds: { readonly args: readonly [number, readonly { readonly key: string; readonly volume: Volume }[]]; readonly resolve: (r: CloudAnswer) => void }[] = [];
  const previews: { readonly args: readonly [number, number]; readonly resolve: (r: Result<{ changed: number }>) => void }[] = [];
  const overlays: { readonly args: readonly [number, number, boolean]; readonly resolve: (r: Result<MaskOverlayValue>) => void }[] = [];
  const clears: ((r: Result<null>) => void)[] = [];
  const refreshImage = vi.fn(async () => undefined);
  /** bridge の呼び出しの全部(呼ばれた順に「名前:handle」。数え上げの取り消しは handle を持たない)。 */
  const log: string[] = [];
  const bridge = {
    maskCount: vi.fn((h: number, request: number, v: readonly Volume[]) => (log.push(`maskCount:${h}`), new Promise<Result<null>>((resolve) => counts.push({ args: [h, request, v], resolve })))),
    maskCountCancel: vi.fn(async (): Promise<Result<null>> => (log.push('maskCountCancel:'), ok(null))),
    maskServiceRetry: vi.fn(async (h: number): Promise<Result<null>> => (log.push(`maskServiceRetry:${h}`), ok(null))),
    maskPreview: vi.fn((h: number, id: number, _v: readonly Volume[]) => (log.push(`maskPreview:${h}`), new Promise<Result<{ changed: number }>>((resolve) => previews.push({ args: [h, id], resolve })))),
    maskPreviewClear: vi.fn((h: number) => (log.push(`maskPreviewClear:${h}`), new Promise<Result<null>>((resolve) => clears.push(resolve)))),
    maskOverlay: vi.fn((h: number, id: number, _v: readonly Volume[], coarse: boolean) => (log.push(`maskOverlay:${h}`), new Promise<Result<MaskOverlayValue>>((resolve) => overlays.push({ args: [h, id, coarse], resolve })))),
    maskCloudPreview: vi.fn((h: number, v: readonly { readonly key: string; readonly volume: Volume }[]) => (log.push(`maskCloudPreview:${h}`), new Promise<CloudAnswer>((resolve) => clouds.push({ args: [h, v], resolve })))),
  };
  const timers: Pending[] = [];
  const serviceState = (state: MaskServiceState) => svc.serviceEvent({ kind: 'state', state });
  const svc = new MaskPreviewService({
    bridge,
    mask: { status, volumes, tools, exportState, effectiveVolumes, editing, editingId, effectiveMasks2d: signal<readonly MaskPanoView[]>([]), panoSession: signal(null) },
    site: { handle, mask: enabled },
    settings: {
      settings,
      patch: async (p: SettingsPatch) => {
        settings.set(mergeSettings(settings(), p));
        return true;
      },
    },
    pano: { imageId, refreshImage },
    schedule: (run, ms) => {
      const p: Pending = { run, ms, cancelled: false };
      timers.push(p);
      return () => {
        p.cancelled = true;
      };
    },
  });
  /** 待っている(取り消していない)間引きのうち ms のものを進める(ms を省くと全部)。 */
  const tick = (ms?: number): void => {
    for (const p of timers.filter((x) => !x.cancelled && (ms === undefined || x.ms === ms))) {
      timers.splice(timers.indexOf(p), 1);
      p.run();
    }
  };
  const live = (): Pending[] => timers.filter((p) => !p.cancelled);
  const sent = (): string[] => [...log];
  svc.sync();
  if (opts.open !== false) svc.setSectionOpen(true);
  return { svc, bridge, status, volumes, effective, imageId, settings, editing, editingId, exportState, handle, enabled, counts, clouds, previews, overlays, clears, refreshImage, timers, tick, live, sent, serviceState };
}

describe('UT-9628 点群のプレビュー: 頼みを待つ間に集めが要らなくなる(ぼかしを切り取りに替える・区画を消す)と、空の列の maskCloudPreview で main の頼みを 1 回取り消し、元の頼みの aborted で頼み直さない', () => {
  it('UT-9628', async () => {
    for (const how of ['cut', 'delete'] as const) {
      const t = setup({ cloudPreview: true, volumes: [CUT(), BLUR()] });
      t.tick(MASK_PREVIEW_DEBOUNCE_MS);
      expect(t.clouds, how).toHaveLength(1);
      expect(t.svc.cloudPreviewBusy(), how).toBe(true);
      t.volumes.set(how === 'cut' ? [CUT(), { ...BLUR(), pointCloud: { method: 'cut' } }] : [CUT()]);
      t.svc.sync();
      // 待ちの間は取り消さない(また集めが要る形に戻るかもしれない)。
      expect(t.clouds, how).toHaveLength(1);
      t.tick(MASK_PREVIEW_DEBOUNCE_MS);
      expect(t.clouds, how).toHaveLength(2);
      expect(t.clouds[1]!.args, how).toEqual([7, []]);
      expect(t.svc.cloudPreviewBusy(), how).toBe(false);
      expect(t.svc.cloudJudge(), how).not.toBeNull();
      t.clouds[0]!.resolve(err('aborted'));
      t.clouds[1]!.resolve(ok({ paints: [], invalid: [] }));
      await flush();
      t.svc.sync();
      expect(t.live().filter((p) => p.ms === MASK_PREVIEW_DEBOUNCE_MS), how).toHaveLength(0);
      expect(t.clouds, how).toHaveLength(2);
      expect(t.svc.cloudPreviewBusy(), how).toBe(false);
    }
    // 待っていなければ送らない。
    const idle = setup({ cloudPreview: true, volumes: [CUT()] });
    idle.tick(MASK_PREVIEW_DEBOUNCE_MS);
    idle.volumes.set([]);
    idle.svc.sync();
    idle.tick(MASK_PREVIEW_DEBOUNCE_MS);
    expect(idle.bridge.maskCloudPreview).not.toHaveBeenCalled();
  });
});

describe('UT-9629 パノラマのプレビューの応えが changed 0 で、その地点に前に出したプレビューが無い・changed 0 だったなら refreshImage を呼ばない。変わるタイルがあった後の 0 は呼ぶ', () => {
  it('UT-9629', async () => {
    const t = setup({ panoPreview: true, imageId: P });
    const answer = async (changed: number): Promise<void> => {
      t.tick(MASK_PREVIEW_DEBOUNCE_MS);
      t.previews.at(-1)!.resolve(ok({ changed }));
      await flush();
    };
    const moved = (x: number): void => {
      t.volumes.set([BLUR(x)]);
      t.svc.sync();
    };
    await answer(0);
    expect(t.refreshImage).not.toHaveBeenCalled();
    moved(31);
    await answer(0);
    expect(t.refreshImage).not.toHaveBeenCalled();
    moved(32);
    await answer(3);
    expect(t.refreshImage).toHaveBeenCalledTimes(1);
    moved(33);
    await answer(0);
    expect(t.refreshImage).toHaveBeenCalledTimes(2);
    moved(34);
    await answer(0);
    expect(t.refreshImage).toHaveBeenCalledTimes(2);
    expect(t.svc.probePano()).toEqual({ on: true, busy: false, imageId: P, changed: 0 });
    // 別の地点へ移ると前の地点の覚えは捨てる(新しい地点の画像は覚え無しで読まれる)ので、0 なら読み直さない。
    t.imageId.set(P + 1);
    t.svc.sync();
    await answer(0);
    expect(t.refreshImage).toHaveBeenCalledTimes(2);
  });
});

describe('UT-9630 パノラマのプレビューの失敗は、印を立て、最後の応えを捨て、その地点を見たままなら refreshImage で元の画像へ戻す(main がその地点の覚えを捨てるため)', () => {
  it('UT-9630', async () => {
    for (const how of ['result', 'reject'] as const) {
      const t = setup({ panoPreview: true, imageId: P });
      t.tick(MASK_PREVIEW_DEBOUNCE_MS);
      t.previews[0]!.resolve(ok({ changed: 4 }));
      await flush();
      expect(t.refreshImage, how).toHaveBeenCalledTimes(1);
      t.volumes.set([BLUR(31)]);
      t.svc.sync();
      if (how === 'reject') t.bridge.maskPreview.mockRejectedValueOnce(new Error('ipc'));
      t.tick(MASK_PREVIEW_DEBOUNCE_MS);
      if (how === 'result') t.previews[1]!.resolve(err('invalid'));
      await flush();
      expect(t.svc.panoPreviewFailed(), how).toBe(true);
      expect(t.svc.probePano(), how).toEqual({ on: true, busy: false, imageId: null, changed: null });
      expect(t.refreshImage, how).toHaveBeenCalledTimes(2);
    }
    // 見ていない地点の失敗は読み直さない。
    const away = setup({ panoPreview: true, imageId: P });
    away.tick(MASK_PREVIEW_DEBOUNCE_MS);
    away.imageId.set(null);
    away.previews[0]!.resolve(err('invalid'));
    await flush();
    expect(away.refreshImage).not.toHaveBeenCalled();
  });
});

describe('UT-9631 重ね表示の失敗(aborted のほか)で overlayFailed を立てる。次の頼み・入切を切・区画を閉じる・bundle を替えると偽に戻し、probe の failed に出す', () => {
  it('UT-9631', async () => {
    const t = setup({ overlay: true, imageId: P });
    const fail = async (): Promise<void> => {
      t.tick(MASK_PREVIEW_DEBOUNCE_MS);
      t.overlays.at(-1)!.resolve(err('invalid'));
      await flush();
      expect(t.svc.overlayFailed()).toBe(true);
      expect(t.svc.probeOverlay().failed).toBe(true);
    };
    await fail();
    // aborted は失敗にしない。次の頼みで偽、成功のまま偽。
    t.volumes.set([BLUR(31)]);
    t.svc.sync();
    t.tick(MASK_PREVIEW_DEBOUNCE_MS);
    expect(t.svc.overlayFailed()).toBe(false);
    t.overlays.at(-1)!.resolve(ok(OVERLAY(P)));
    await flush();
    expect(t.svc.overlayFailed()).toBe(false);
    t.volumes.set([BLUR(32)]);
    t.svc.sync();
    t.tick(MASK_PREVIEW_DEBOUNCE_MS);
    t.overlays.at(-1)!.resolve(err('aborted'));
    await flush();
    expect(t.svc.overlayFailed()).toBe(false);
    // 入切を切・区画を閉じる・bundle を替える。
    t.volumes.set([BLUR(33)]);
    t.svc.sync();
    await fail();
    t.svc.setOverlay(false);
    t.svc.sync();
    expect(t.svc.overlayFailed()).toBe(false);
    t.svc.setOverlay(true);
    t.svc.sync();
    await fail();
    t.svc.setSectionOpen(false);
    expect(t.svc.overlayFailed()).toBe(false);
    t.svc.setSectionOpen(true);
    await fail();
    t.handle.set(8);
    t.svc.sync();
    expect(t.svc.overlayFailed()).toBe(false);
    // 応えの代わりに投げても失敗。
    const r = setup({ overlay: true, imageId: P });
    r.bridge.maskOverlay.mockRejectedValueOnce(new Error('ipc'));
    r.tick(MASK_PREVIEW_DEBOUNCE_MS);
    await flush();
    expect(r.svc.overlayFailed()).toBe(true);
  });
});

describe('UT-9632 点群のプレビューの塗り方の頼みの失敗(aborted のほか)で cloudPreviewFailed を立てる。次の頼み・入切を切・区画を閉じる・bundle を替えると偽に戻し、probe の failed に出す', () => {
  it('UT-9632', async () => {
    const t = setup({ cloudPreview: true });
    const fail = async (how: 'result' | 'reject' = 'result'): Promise<void> => {
      if (how === 'reject') t.bridge.maskCloudPreview.mockRejectedValueOnce(new Error('ipc'));
      t.tick(MASK_PREVIEW_DEBOUNCE_MS);
      if (how === 'result') t.clouds.at(-1)!.resolve(err('invalid'));
      await flush();
      expect(t.svc.cloudPreviewFailed(), how).toBe(true);
      expect(t.svc.probeCloud(), how).toEqual({ on: true, busy: false, failed: true });
    };
    await fail();
    t.volumes.set([BLUR(31)]);
    t.svc.sync();
    await fail('reject');
    // 次の頼み(待つ間は偽)・成功。
    t.volumes.set([BLUR(32)]);
    t.svc.sync();
    t.tick(MASK_PREVIEW_DEBOUNCE_MS);
    expect(t.svc.cloudPreviewFailed()).toBe(false);
    t.clouds.at(-1)!.resolve(ok({ paints: [], invalid: [] }));
    await flush();
    expect(t.svc.cloudPreviewFailed()).toBe(false);
    for (const how of ['toggle', 'close', 'bundle'] as const) {
      t.volumes.set([BLUR(40 + t.clouds.length)]);
      t.svc.sync();
      await fail();
      if (how === 'toggle') {
        t.svc.setCloudPreview(false);
        t.svc.sync();
        expect(t.svc.cloudPreviewFailed(), how).toBe(false);
        t.svc.setCloudPreview(true);
        t.svc.sync();
      } else if (how === 'close') {
        t.svc.setSectionOpen(false);
        expect(t.svc.cloudPreviewFailed(), how).toBe(false);
        t.svc.setSectionOpen(true);
      } else {
        t.handle.set(8);
        t.svc.sync();
        expect(t.svc.cloudPreviewFailed(), how).toBe(false);
      }
    }
  });
});

describe('UT-9633 頼みの条件は「区画「マスク」を開いている、またはマスクの編集のセッションの間」: 閉じたまま浮かせた枠で編集する間は数え上げとプレビューを続け、セッションが終わると止める', () => {
  it('UT-9633', async () => {
    const t = setup({ open: false, panoPreview: true, imageId: P });
    t.tick();
    expect(t.sent()).toEqual([]);
    // 浮かせた枠で編集を始める(右の枠は別の区画のまま)。
    t.editing.set(true);
    t.svc.sync();
    t.tick(MASK_PREVIEW_DEBOUNCE_MS);
    t.tick(MASK_COUNT_DEBOUNCE_MS);
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(1);
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(1);
    // セッションが終わる: 取り消して止める(閉じたときと同じ)。
    t.editing.set(false);
    t.svc.sync();
    expect(t.bridge.maskCountCancel).toHaveBeenCalledTimes(1);
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledTimes(1);
    expect(t.svc.panoPreviewBusy()).toBe(false);
    t.tick();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(1);
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(1);
    // セッションの無いまま区画を開く: 今までどおり頼む。
    t.svc.setSectionOpen(true);
    t.tick(MASK_PREVIEW_DEBOUNCE_MS);
    t.tick(MASK_COUNT_DEBOUNCE_MS);
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(2);
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(2);
    // 開いたまま編集を始めて終えても、止めない。
    t.editing.set(true);
    t.svc.sync();
    t.editing.set(false);
    t.svc.sync();
    expect(t.bridge.maskCountCancel).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9634 失敗した数え上げは、区画を開き直す・書き出しが終わると試し直す(開いたままでは同じ入力で頼み直さない)', () => {
  it('UT-9634', async () => {
    const t = setup();
    t.tick(MASK_COUNT_DEBOUNCE_MS);
    t.counts[0]!.resolve(err('invalid'));
    await flush();
    expect(t.svc.countFailed()).toBe(true);
    t.svc.sync();
    expect(t.live().filter((p) => p.ms === MASK_COUNT_DEBOUNCE_MS)).toHaveLength(0);
    t.svc.setSectionOpen(false);
    t.svc.setSectionOpen(true);
    t.tick(MASK_COUNT_DEBOUNCE_MS);
    expect(t.counts).toHaveLength(2);
    expect(t.svc.countFailed()).toBe(false);
    t.counts[1]!.resolve(err('invalid'));
    await flush();
    t.exportState.set({ kind: 'running', phase: null, done: 0, total: 0, aborting: false, format: 'bundle' });
    t.svc.sync();
    t.exportState.set({ kind: 'idle' });
    t.svc.sync();
    t.tick(MASK_COUNT_DEBOUNCE_MS);
    expect(t.counts).toHaveLength(3);
    // 成功した後に閉じて開いても、数え直さない(台帳は main が持つ)。
    t.counts[2]!.resolve(ok(null));
    await flush();
    t.svc.setSectionOpen(false);
    t.svc.setSectionOpen(true);
    t.tick(MASK_COUNT_DEBOUNCE_MS);
    expect(t.counts).toHaveLength(3);
  });
});

describe('UT-9638 機能をまたぐ sync: 点群の頼みを待つ間にパノラマの頼みを出し、区画を閉じると、取り消しはちょうど点群 1 回・プレビューの覚え 1 回・数え上げ 1 回で、待ちの印は残らず、その後は何も送らない', () => {
  it('UT-9638', async () => {
    const t = setup({ cloudPreview: true, panoPreview: true });
    t.tick();
    expect(t.clouds).toHaveLength(1);
    expect(t.counts).toHaveLength(1);
    t.imageId.set(P);
    t.svc.sync();
    t.tick(MASK_PREVIEW_DEBOUNCE_MS);
    expect(t.previews).toHaveLength(1);
    expect([t.svc.cloudPreviewBusy(), t.svc.panoPreviewBusy()]).toEqual([true, true]);
    const before = t.sent().length;
    t.svc.setSectionOpen(false);
    expect(t.sent().slice(before).sort()).toEqual(['maskCloudPreview:7', 'maskCountCancel:', 'maskPreviewClear:7']);
    expect(t.clouds[1]!.args).toEqual([7, []]);
    expect([t.svc.cloudPreviewBusy(), t.svc.panoPreviewBusy(), t.svc.overlayFailed(), t.svc.cloudPreviewFailed(), t.svc.panoPreviewFailed()]).toEqual([false, false, false, false, false]);
    // 前の頼みの応え(取りやめ)と取り消しの応えが届いても、頼み直さない。
    const after = t.sent().length;
    t.clouds[0]!.resolve(err('aborted'));
    t.clouds[1]!.resolve(ok({ paints: [], invalid: [] }));
    t.previews[0]!.resolve(err('aborted'));
    t.counts[0]!.resolve(err('aborted'));
    t.clears[0]!(ok(null));
    await flush();
    t.svc.sync();
    t.tick();
    expect(t.sent().slice(after)).toEqual([]);
    expect(t.live()).toHaveLength(0);
    expect([t.svc.cloudPreviewBusy(), t.svc.panoPreviewBusy()]).toEqual([false, false]);
    expect(t.svc.cloudJudge()).toBeNull();
    expect(t.svc.probeOverlay()).toMatchObject({ imageId: null, failed: false });
  });
});

describe('UT-9639 機能をまたぐ sync: 入切を 3 つとも入にして数え上げ・パノラマ・重ね表示・点群の頼みを待つ間に bundle を替えると、前の handle へは何も送らず、前の応えでは頼み直さない', () => {
  it('UT-9639', async () => {
    const t = setup({ cloudPreview: true, panoPreview: true, overlay: true, imageId: P });
    t.tick();
    expect([t.counts.length, t.previews.length, t.overlays.length, t.clouds.length]).toEqual([1, 1, 1, 1]);
    const before = t.sent().length;
    t.handle.set(8);
    t.svc.sync();
    expect(t.sent().slice(before)).toEqual([]);
    expect([t.svc.cloudPreviewBusy(), t.svc.panoPreviewBusy()]).toEqual([false, false]);
    // 前の bundle の応え(main が bundle を閉じて取りやめた)が届く。
    t.counts[0]!.resolve(err('aborted'));
    t.previews[0]!.resolve(err('aborted'));
    t.overlays[0]!.resolve(err('aborted'));
    t.clouds[0]!.resolve(err('aborted'));
    await flush();
    t.svc.sync();
    t.tick();
    const later = t.sent().slice(before);
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((s) => s.endsWith(':8')), later.join(' ')).toBe(true);
    expect(later.sort()).toEqual(['maskCloudPreview:8', 'maskCount:8', 'maskOverlay:8', 'maskPreview:8']);
    expect([t.svc.overlayFailed(), t.svc.cloudPreviewFailed(), t.svc.panoPreviewFailed(), t.svc.countFailed()]).toEqual([false, false, false, false]);
  });
});
