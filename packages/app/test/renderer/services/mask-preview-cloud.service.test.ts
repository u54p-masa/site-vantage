// マスクの点群のプレビューの頼みと判定(詳細設計 §73.16.2)と、パノラマのプレビュー・重ね表示の aborted の後の 1 回の頼み直し(§73.14.4・§73.15.2)。
// 単体試験仕様 test-unit/mask-6.yml の UT-9609〜UT-9616。bundle-editor の cloud-preview.service.test.ts を移したもの。
// mask-preview.service.test.ts は 50 KB を越えているので、このファイルに分ける。bridge は作り物、時計は偽、MaskService・サイト・設定・パノラマの表示は signal の作り物。
import { computed, signal, type WritableSignal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { CLOUD_PREVIEW_CUT, CLOUD_PREVIEW_KEEP, type Vec3, type Volume, type VolumePointCloud } from '../../../src/shared/be-core.ts';
import type { MaskToolsStatus } from '../../../src/shared/mask-api.ts';
import type { MaskPanoView } from '../../../src/shared/mask-pano.ts';
import { maskPaintKey } from '../../../src/shared/mask-keys.ts';
import type { MaskCloudPaint, MaskOverlayValue, MaskServiceState } from '../../../src/shared/mask-service-api.ts';
import { newMaskVolume, type MaskShape } from '../../../src/shared/mask-volume.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { MASK_PREVIEW_DEBOUNCE_MS, MaskPreviewService } from '../../../src/renderer/services/mask-preview.service.ts';
import type { MaskExportState, MaskStatus } from '../../../src/renderer/services/mask.service.ts';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';

/** 区画: サイトの (x − 1, −1)〜(x + 1, 1)、z は 0〜2。 */
const shapeAt = (x: number): MaskShape => ({ kind: 'rect', origin: [x, 0, 0], orientationDeg: [0, 0, 0], vertices: [[-1, -1], [1, -1], [1, 1], [-1, 1]], bottom: 0, top: 2 });
const vol = (id: string, x: number, pointCloud: VolumePointCloud): Volume => newMaskVolume(id, id, shapeAt(x), { pointCloud, panorama: { method: 'none' } });
const CUT = (x = 0): Volume => vol('cut', x, { method: 'cut' });
const RED = (x = 10): Volume => vol('red', x, { method: 'fill', fillColor: '#ff0000' });
const AVG = (x = 20, id = 'avg'): Volume => vol(id, x, { method: 'fill', fillColor: 'average' });
const BLUR = (x = 30, strengthCm = 5): Volume => vol('blur', x, { method: 'blur', strengthCm });
const RUNNING: MaskExportState = { kind: 'running', phase: null, done: 0, total: 0, aborting: false, format: 'bundle' };
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const at = (x: number): Vec3 => [x, 0, 1];

interface Pending {
  readonly run: () => void;
  readonly ms: number;
  cancelled: boolean;
}

type CloudAnswer = Result<{ readonly paints: readonly MaskCloudPaint[]; readonly invalid: readonly string[] }>;

function setup(opts: { volumes?: readonly Volume[]; cloudPreview?: boolean; panoPreview?: boolean; overlay?: boolean; imageId?: number | null; open?: boolean } = {}) {
  const status: WritableSignal<MaskStatus> = signal('ready');
  const volumes = signal<readonly Volume[]>(opts.volumes ?? [CUT(), RED()]);
  const effective = signal<readonly Volume[] | null>(null);
  const effectiveVolumes = computed(() => effective() ?? volumes());
  const imageId = signal<number | null>(opts.imageId ?? null);
  const settings = signal<AppSettings>(mergeSettings(DEFAULT_SETTINGS, { panels: { mask: { panoPreview: opts.panoPreview ?? false, overlay: opts.overlay ?? false, cloudPreview: opts.cloudPreview ?? true } } }));
  const editingId = signal<string | null>(null);
  /** 編集のセッションの間か(MaskService.editing。既定は editingId が null でない間。試験が上書きできる)。 */
  const editingOverride = signal<boolean | null>(null);
  const editing = computed(() => editingOverride() ?? editingId() !== null);
  const tools = signal<MaskToolsStatus | null>({ ok: true });
  const exportState = signal<MaskExportState>({ kind: 'idle' });
  const handle = signal<number | null>(7);
  const enabled = signal(true);
  const clouds: { readonly args: readonly [number, readonly { readonly key: string; readonly volume: Volume }[]]; readonly resolve: (r: CloudAnswer) => void }[] = [];
  const previews: ((r: Result<{ changed: number }>) => void)[] = [];
  const overlays: ((r: Result<MaskOverlayValue>) => void)[] = [];
  const bridge = {
    maskCount: vi.fn((_h: number, _request: number, _v: readonly Volume[]) => new Promise<Result<null>>(() => undefined)),
    maskCountCancel: vi.fn(async (): Promise<Result<null>> => ok(null)),
    maskServiceRetry: vi.fn(async (_h: number): Promise<Result<null>> => ok(null)),
    maskPreview: vi.fn((_h: number, _imageId: number, _v: readonly Volume[]) => new Promise<Result<{ changed: number }>>((resolve) => previews.push(resolve))),
    maskPreviewClear: vi.fn(async (_h: number): Promise<Result<null>> => ok(null)),
    maskOverlay: vi.fn((_h: number, _imageId: number, _v: readonly Volume[], _coarse: boolean) => new Promise<Result<MaskOverlayValue>>((resolve) => overlays.push(resolve))),
    maskCloudPreview: vi.fn((h: number, v: readonly { readonly key: string; readonly volume: Volume }[]) => new Promise<CloudAnswer>((resolve) => clouds.push({ args: [h, v], resolve }))),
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
    pano: { imageId, refreshImage: vi.fn(async () => undefined) },
    schedule: (run, ms) => {
      const p: Pending = { run, ms, cancelled: false };
      timers.push(p);
      return () => {
        p.cancelled = true;
      };
    },
  });
  /** 待っているプレビューの間引き(400 ms)だけを進める。 */
  const tickPreview = (): void => {
    for (const p of timers.filter((x) => !x.cancelled && x.ms === MASK_PREVIEW_DEBOUNCE_MS)) {
      timers.splice(timers.indexOf(p), 1);
      p.run();
    }
  };
  const livePreview = (): Pending[] => timers.filter((p) => !p.cancelled && p.ms === MASK_PREVIEW_DEBOUNCE_MS);
  svc.sync();
  if (opts.open !== false) svc.setSectionOpen(true);
  const judgeAt = (x: number): number | null => svc.cloudJudge()?.judge(at(x)) ?? null;
  return { svc, bridge, status, volumes, effective, imageId, settings, editingId, tools, exportState, handle, enabled, clouds, previews, overlays, timers, tickPreview, livePreview, serviceState, judgeAt };
}

describe('UT-9609 点群のプレビューの入切は設定 panels.mask.cloudPreview(既定は切)。切の間は判定を作らず頼まない', () => {
  it('UT-9609', () => {
    expect(DEFAULT_SETTINGS.panels.mask.cloudPreview).toBe(false);
    const t = setup({ cloudPreview: false, volumes: [CUT(), AVG()] });
    expect(t.svc.cloudPreview()).toBe(false);
    expect(t.livePreview()).toHaveLength(0);
    expect(t.svc.cloudJudge()).toBeNull();
    t.svc.setCloudPreview(true);
    expect(t.settings().panels.mask.cloudPreview).toBe(true);
    t.svc.sync();
    expect(t.svc.cloudPreview()).toBe(true);
    expect(t.livePreview()).toHaveLength(1);
    t.tickPreview();
    expect(t.bridge.maskCloudPreview).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9610 集めの要らない区画(切り取り・決まった色のべた塗り)だけなら、effectiveVolumes が 400 ms 静かになってから、ヘルパーを呼ばずに判定を作る', () => {
  it('UT-9610', () => {
    const t = setup();
    expect(t.svc.cloudJudge()).toBeNull();
    expect(t.livePreview().map((p) => p.ms)).toEqual([400]);
    // 待つ間に形が替わると待ちを始め直す。
    t.effective.set([CUT(), RED(12)]);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(1);
    expect(t.timers.filter((p) => p.cancelled)).toHaveLength(1);
    t.tickPreview();
    expect(t.bridge.maskCloudPreview).not.toHaveBeenCalled();
    expect(t.svc.cloudPreviewBusy()).toBe(false);
    expect(t.judgeAt(0)).toBe(CLOUD_PREVIEW_CUT);
    expect(t.judgeAt(12)).toBe(0xff0000);
    expect(t.judgeAt(10)).toBe(CLOUD_PREVIEW_KEEP);
    expect(t.svc.probeCloud()).toEqual({ on: true, busy: false, failed: false });
    // 名前だけの変更では作り直さない。
    const judge = t.svc.cloudJudge();
    t.effective.set([{ ...CUT(), name: '別名' }, RED(12)]);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    expect(t.svc.cloudJudge()).toBe(judge);
    // 区画が無くなれば判定を外す。
    t.effective.set([]);
    t.svc.sync();
    t.tickPreview();
    expect(t.svc.cloudJudge()).toBeNull();
  });
});

describe('UT-9611 平均色・ぼかし・モザイクは maskPaintKey ごとに(同じ鍵は 1 度)ヘルパーへ頼み、届くまで前の見え方を保ち、届いた塗りで判定を作る', () => {
  it('UT-9611', async () => {
    const t = setup({ volumes: [CUT(), RED()] });
    t.tickPreview();
    const before = t.svc.cloudJudge();
    expect(before).not.toBeNull();
    // 同じ形・同じ処理の平均色を 2 つ(鍵が同じ)と、ぼかし。
    const twin = { ...AVG(20, 'avg2') };
    t.effective.set([CUT(), RED(), AVG(), twin, BLUR()]);
    t.svc.sync();
    t.tickPreview();
    expect(t.clouds).toHaveLength(1);
    const [h, asked] = t.clouds[0]!.args;
    expect(h).toBe(7);
    expect(asked.map((a) => a.volume.id)).toEqual(['avg', 'blur']);
    expect(asked.map((a) => a.key)).toEqual([maskPaintKey(AVG()), maskPaintKey(BLUR())]);
    expect(t.svc.cloudPreviewBusy()).toBe(true);
    expect(t.svc.probeCloud()).toEqual({ on: true, busy: true, failed: false });
    // 届くまで前の判定のまま。
    expect(t.svc.cloudJudge()).toBe(before);
    // ぼかしの表: 2 のべきの表に鍵 1 つ(z = 1 の点 (30, 0, 1) のボクセル)。
    const grid = { size: 0.05, bx: 0, by: 0, bz: 0, nx: 1, ny: 1, nz: 1 };
    t.clouds[0]!.resolve(
      ok({
        paints: [
          { key: maskPaintKey(AVG()), kind: 'color', rgb: [1, 2, 3] },
          { key: maskPaintKey(BLUR()), kind: 'voxel', grid, capacity: 2, keys: Float64Array.from([-1, -1]), colors: new Uint32Array(2) },
        ],
        invalid: [],
      }),
    );
    await flush();
    expect(t.svc.cloudPreviewBusy()).toBe(false);
    expect(t.svc.cloudJudge()).not.toBe(before);
    expect(t.judgeAt(20)).toBe(0x010203);
    expect(t.judgeAt(0)).toBe(CLOUD_PREVIEW_CUT);
    expect(t.judgeAt(10)).toBe(0xff0000);
    // 表に鍵の無いボクセルはそのまま。
    expect(t.judgeAt(30)).toBe(CLOUD_PREVIEW_KEEP);
  });
});

describe('UT-9612 届いた塗りは鍵で覚え、足りない鍵だけを頼む。使わなくなった鍵は判定を作るときに捨てる', () => {
  it('UT-9612', async () => {
    const t = setup({ volumes: [AVG(), BLUR()] });
    t.tickPreview();
    t.clouds[0]!.resolve(ok({ paints: [{ key: maskPaintKey(AVG()), kind: 'color', rgb: [9, 9, 9] }], invalid: [maskPaintKey(BLUR())] }));
    await flush();
    expect(t.judgeAt(20)).toBe(0x090909);
    // 集めの要らない区画を足す・名前を替える: 覚えた鍵で作り、頼まない(invalid の鍵も頼み直さない)。
    t.effective.set([{ ...AVG(), name: '受付' }, BLUR(), CUT(40)]);
    t.svc.sync();
    t.tickPreview();
    expect(t.clouds).toHaveLength(1);
    expect(t.judgeAt(40)).toBe(CLOUD_PREVIEW_CUT);
    // ぼかしの強さだけを替える: その鍵だけを頼む。
    t.effective.set([AVG(), BLUR(30, 9), CUT(40)]);
    t.svc.sync();
    t.tickPreview();
    expect(t.clouds).toHaveLength(2);
    expect(t.clouds[1]!.args[1].map((a) => a.key)).toEqual([maskPaintKey(BLUR(30, 9))]);
    t.clouds[1]!.resolve(ok({ paints: [{ key: maskPaintKey(BLUR(30, 9)), kind: 'voxel', grid: { size: 0.09, bx: 0, by: 0, bz: 0, nx: 1, ny: 1, nz: 1 }, capacity: 1, keys: Float64Array.from([-1]), colors: new Uint32Array(1) }], invalid: [] }));
    await flush();
    // 平均色の区画を外して判定を作ると、その鍵を捨てる(戻すと頼み直す)。
    t.effective.set([BLUR(30, 9), CUT(40)]);
    t.svc.sync();
    t.tickPreview();
    t.effective.set([AVG(), BLUR(30, 9), CUT(40)]);
    t.svc.sync();
    t.tickPreview();
    expect(t.clouds).toHaveLength(3);
    expect(t.clouds[2]!.args[1].map((a) => a.key)).toEqual([maskPaintKey(AVG())]);
  });
});

describe('UT-9613 入切を切・bundle を替えると判定を外して覚えを捨てる。区画を閉じる・使えなくなると判定を外す(設定と覚えは残し、開き直すと当て直す)', () => {
  it('UT-9613 a. 入切を切', async () => {
    const t = setup({ volumes: [AVG()] });
    t.tickPreview();
    t.clouds[0]!.resolve(ok({ paints: [{ key: maskPaintKey(AVG()), kind: 'color', rgb: [9, 9, 9] }], invalid: [] }));
    await flush();
    expect(t.svc.cloudJudge()).not.toBeNull();
    t.svc.setCloudPreview(false);
    t.svc.sync();
    expect(t.svc.cloudJudge()).toBeNull();
    t.svc.setCloudPreview(true);
    t.svc.sync();
    t.tickPreview();
    expect(t.clouds).toHaveLength(2);
  });
  it('UT-9613 b. 区画を閉じる・開き直す、使えなくなる・戻る(頼まずに覚えで当て直す)。待っている応えは採らない', async () => {
    const t = setup({ volumes: [AVG()] });
    t.tickPreview();
    t.clouds[0]!.resolve(ok({ paints: [{ key: maskPaintKey(AVG()), kind: 'color', rgb: [9, 9, 9] }], invalid: [] }));
    await flush();
    t.svc.setSectionOpen(false);
    expect(t.svc.cloudJudge()).toBeNull();
    expect(t.settings().panels.mask.cloudPreview).toBe(true);
    expect(t.livePreview()).toHaveLength(0);
    t.svc.setSectionOpen(true);
    t.tickPreview();
    expect(t.clouds).toHaveLength(1);
    expect(t.judgeAt(20)).toBe(0x090909);
    t.serviceState('stopped');
    expect(t.svc.cloudJudge()).toBeNull();
    t.serviceState('idle');
    t.tickPreview();
    expect(t.judgeAt(20)).toBe(0x090909);
    // 頼みを待つ間に閉じると、応えを採らない。
    t.effective.set([AVG(), BLUR()]);
    t.svc.sync();
    t.tickPreview();
    expect(t.clouds).toHaveLength(2);
    t.svc.setSectionOpen(false);
    expect(t.svc.cloudPreviewBusy()).toBe(false);
    t.clouds[1]!.resolve(ok({ paints: [], invalid: [] }));
    await flush();
    expect(t.svc.cloudJudge()).toBeNull();
  });
  it('UT-9613 c. bundle を替える: IPC を出さずに判定を外して覚えを捨てる', async () => {
    const t = setup({ volumes: [AVG()] });
    t.tickPreview();
    t.clouds[0]!.resolve(ok({ paints: [{ key: maskPaintKey(AVG()), kind: 'color', rgb: [9, 9, 9] }], invalid: [] }));
    await flush();
    t.handle.set(8);
    t.svc.sync();
    expect(t.svc.cloudJudge()).toBeNull();
    t.tickPreview();
    expect(t.clouds).toHaveLength(2);
    expect(t.clouds[1]!.args[0]).toBe(8);
  });
});

describe('UT-9614 頼みの失敗は、集めの要らない区画と覚えた塗りで判定を作り、残りは塗らない。書き出しの間は新しく頼まず、書き出しの後に頼む', () => {
  it('UT-9614 a. 失敗(Result と reject)', async () => {
    for (const how of ['result', 'reject'] as const) {
      const t = setup({ volumes: [CUT(), AVG()] });
      if (how === 'reject') t.bridge.maskCloudPreview.mockRejectedValueOnce(new Error('ipc'));
      t.tickPreview();
      if (how === 'result') t.clouds[0]!.resolve(err('invalid'));
      await flush();
      expect(t.svc.cloudPreviewBusy(), how).toBe(false);
      expect(t.judgeAt(0), how).toBe(CLOUD_PREVIEW_CUT);
      expect(t.judgeAt(20), how).toBe(CLOUD_PREVIEW_KEEP);
      // 同じ入力では頼み直さない。
      t.svc.sync();
      expect(t.livePreview(), how).toHaveLength(0);
    }
  });
  it('UT-9614 b. 書き出しの間', async () => {
    const t = setup({ volumes: [CUT()] });
    t.tickPreview();
    const judge = t.svc.cloudJudge();
    t.exportState.set(RUNNING);
    t.effective.set([CUT(), AVG()]);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    expect(t.svc.cloudJudge()).toBe(judge);
    t.exportState.set({ kind: 'idle' });
    t.svc.sync();
    t.tickPreview();
    expect(t.clouds).toHaveLength(1);
  });
});

describe('UT-9615 main が aborted で応えたら、書き出しの間でなければ 1 回だけ頼み直す(また aborted なら次の入力の替わりまで待つ)。書き出しの間なら書き出しの後に頼む', () => {
  it('UT-9615 a. 点群のプレビュー', async () => {
    const t = setup({ volumes: [AVG()] });
    t.tickPreview();
    t.clouds[0]!.resolve(err('aborted'));
    await flush();
    expect(t.livePreview()).toHaveLength(1);
    t.tickPreview();
    expect(t.clouds).toHaveLength(2);
    t.clouds[1]!.resolve(err('aborted'));
    await flush();
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    // 次の入力の替わりで頼む。
    t.effective.set([AVG(21)]);
    t.svc.sync();
    t.tickPreview();
    expect(t.clouds).toHaveLength(3);
    // 書き出しの間の aborted: 頼み直さず、書き出しの後に頼む。
    t.exportState.set(RUNNING);
    t.clouds[2]!.resolve(err('aborted'));
    await flush();
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    t.exportState.set({ kind: 'idle' });
    t.svc.sync();
    t.tickPreview();
    expect(t.clouds).toHaveLength(4);
  });
  it('UT-9615 b. パノラマのプレビュー', async () => {
    const t = setup({ cloudPreview: false, panoPreview: true, imageId: 1000001 });
    t.tickPreview();
    t.previews[0]!(err('aborted'));
    await flush();
    expect(t.svc.panoPreviewFailed()).toBe(false);
    expect(t.livePreview()).toHaveLength(1);
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(2);
    t.previews[1]!(err('aborted'));
    await flush();
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    t.effective.set([CUT(1)]);
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(3);
    // 応えが届くと、次の aborted でまた 1 回頼み直せる。
    t.previews[2]!(ok({ changed: 0 }));
    await flush();
    t.effective.set([CUT(2)]);
    t.svc.sync();
    t.tickPreview();
    t.previews[3]!(err('aborted'));
    await flush();
    expect(t.livePreview()).toHaveLength(1);
  });
  it('UT-9615 c. 重ね表示', async () => {
    const t = setup({ cloudPreview: false, overlay: true, imageId: 1000001 });
    t.tickPreview();
    t.overlays[0]!(err('aborted'));
    await flush();
    expect(t.livePreview()).toHaveLength(1);
    t.tickPreview();
    expect(t.bridge.maskOverlay).toHaveBeenCalledTimes(2);
    t.overlays[1]!(err('aborted'));
    await flush();
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    t.effective.set([CUT(1)]);
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskOverlay).toHaveBeenCalledTimes(3);
  });
});

describe('UT-9616 機能の口が偽のサイト・使えない間・区画を閉じている間は、入でも頼まず判定を作らない', () => {
  it('UT-9616', () => {
    const closed = setup({ volumes: [CUT(), AVG()], open: false });
    closed.svc.sync();
    expect(closed.livePreview()).toHaveLength(0);
    const off = setup({ volumes: [CUT(), AVG()], open: false });
    off.enabled.set(false);
    off.svc.setSectionOpen(true);
    expect(off.livePreview()).toHaveLength(0);
    const blocked = setup({ volumes: [CUT(), AVG()], open: false });
    blocked.tools.set({ ok: false, reason: 'nodeNotFound' });
    blocked.svc.setSectionOpen(true);
    expect(blocked.livePreview()).toHaveLength(0);
    for (const t of [closed, off, blocked]) {
      t.tickPreview();
      expect(t.bridge.maskCloudPreview).not.toHaveBeenCalled();
      expect(t.svc.cloudJudge()).toBeNull();
    }
  });
});

describe('UT-9621 頼みを待つ間に入切を切る・区画を閉じる・使えなくなると、空の列の maskCloudPreview で main の頼みを 1 回取り消す。待っていない・bundle を替えた・機能の口が偽のときは送らない', () => {
  const asked = async (t: ReturnType<typeof setup>): Promise<void> => {
    t.tickPreview();
    expect(t.clouds).toHaveLength(1);
  };
  it('UT-9621 a. 入切を切・区画を閉じる・使えなくなる: 取り消しを 1 回だけ送り、その応えと元の頼みの aborted は採らない(頼み直さない)', async () => {
    for (const how of ['toggle', 'close', 'blocked'] as const) {
      const t = setup({ volumes: [CUT(), AVG()] });
      await asked(t);
      if (how === 'toggle') {
        t.svc.setCloudPreview(false);
        t.svc.sync();
      } else if (how === 'close') t.svc.setSectionOpen(false);
      else t.serviceState('stopped');
      expect(t.clouds, how).toHaveLength(2);
      expect(t.clouds[1]!.args, how).toEqual([7, []]);
      expect(t.svc.cloudPreviewBusy(), how).toBe(false);
      // 続けて sync しても送り直さない。
      t.svc.sync();
      expect(t.clouds, how).toHaveLength(2);
      t.clouds[0]!.resolve(err('aborted'));
      t.clouds[1]!.resolve(ok({ paints: [], invalid: [] }));
      await flush();
      expect(t.livePreview(), how).toHaveLength(0);
      expect(t.svc.cloudJudge(), how).toBeNull();
      expect(t.svc.cloudPreviewBusy(), how).toBe(false);
    }
  });
  it('UT-9621 b. 待っていない間に切る・閉じると送らない', async () => {
    const t = setup({ volumes: [CUT(), AVG()] });
    await asked(t);
    t.clouds[0]!.resolve(ok({ paints: [], invalid: [] }));
    await flush();
    t.svc.setSectionOpen(false);
    t.svc.setCloudPreview(false);
    t.svc.sync();
    expect(t.clouds).toHaveLength(1);
    const idle = setup({ volumes: [CUT()] });
    idle.tickPreview();
    idle.svc.setCloudPreview(false);
    idle.svc.sync();
    expect(idle.bridge.maskCloudPreview).not.toHaveBeenCalled();
  });
  it('UT-9621 c. bundle を替える・機能の口が偽になる: 前の handle へ取り消しを送らない', async () => {
    const t = setup({ volumes: [CUT(), AVG()] });
    await asked(t);
    t.handle.set(8);
    t.svc.sync();
    expect(t.clouds.filter((c) => c.args[0] === 7)).toHaveLength(1);
    const off = setup({ volumes: [CUT(), AVG()] });
    await asked(off);
    off.enabled.set(false);
    off.svc.sync();
    expect(off.clouds).toHaveLength(1);
  });
});
