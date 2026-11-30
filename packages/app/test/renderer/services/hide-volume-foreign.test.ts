// hide-volume.service.ts のよそのセッションの枠(詳細設計 §62.28.7。単体試験仕様 test-unit/mask-7.yml の UT-9661・UT-9662)。
// 組み立ては hide-volume-guest.test.ts と同じ: TestBed を使わず、実物の SettingsService と NoticeService を偽の bridge の上で作る。
import { signal, type Type } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { ok } from '../../../src/shared/result.ts';
import { HideVolumeService, type HideForeignSession, type HideGuest } from '../../../src/renderer/services/hide-volume.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { startCreateSession } from '../../../src/renderer/view/hide-volume-session.ts';

const SITE_BOX: Box3 = { min: [0, 0, -1], max: [50, 20, 16] };

function harness() {
  let current: () => AppSettings = () => DEFAULT_SETTINGS;
  const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: mergeSettings(current(), p), saved: true }));
  const settings = new SettingsService({ settingsGet: vi.fn(), settingsUpdate });
  current = () => settings.settings();
  const beforeStart = vi.fn();
  const hide = new HideVolumeService({
    settings,
    notices: new NoticeService(),
    bounds: () => SITE_BOX,
    busy: () => false,
    nameFor: (k) => `スペースクリア ${k}`,
    confirmRemoveMany: async () => true,
    beforeStart,
    newId: () => 'new',
  });
  const place = vi.fn();
  hide.attachView({ camera: () => ({ position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 }), aspect: () => 2, placeViewAt: place });
  hide.follow({ instanceId: 'A', siteId: 1 });
  return { hide, beforeStart, place, settingsUpdate };
}

/** よそのセッション(cancel は自分で endForeign を呼ぶ。MaskPanoSession と同じ振る舞い)。 */
function foreign(hide: HideVolumeService): HideForeignSession & { cancel: ReturnType<typeof vi.fn>; view: ReturnType<typeof vi.fn> } {
  const s = {
    key: 'maskPano',
    section: 'mask' as const,
    title: signal('パノラマのマスクを追加'),
    body: null as Type<unknown> | null,
    cancel: vi.fn(() => hide.endForeign(s)),
    view: vi.fn(),
  };
  return s;
}

const guest = (): HideGuest => ({ key: 'mask', section: 'mask', textKeys: {}, attributes: null, save: async () => true });

describe('UT-9661 よそのセッションの間は canStart が偽で、スペースクリア・客のセッションが始まらない。スペースクリアのセッションの間は startForeign が偽', () => {
  it('startForeign は beforeStart を呼んで foreign を入れ、editing・session は替えない', () => {
    const h = harness();
    expect(h.hide.foreign()).toBeNull();
    const f = foreign(h.hide);
    expect(h.hide.startForeign(f)).toBe(true);
    expect(h.beforeStart).toHaveBeenCalledTimes(1);
    expect(h.hide.foreign()).toBe(f);
    expect(h.hide.canStart()).toBe(false);
    // スペースクリアの見せ方を変えない(editing・placing・session は偽のまま)。
    expect(h.hide.editing()).toBe(false);
    expect(h.hide.placing()).toBe(false);
    expect(h.hide.session()).toBeNull();
    // スペースクリアの「追加」・行の編集・客のセッションは始まらない。
    h.hide.startCreate(null);
    h.hide.startEdit('x');
    expect(h.hide.session()).toBeNull();
    expect(h.hide.startGuest(guest(), startCreateSession('マスク 1', null))).toBe(false);
    expect(h.hide.guest()).toBeNull();
    // 2 つ目のよそのセッションも始まらない。
    expect(h.hide.startForeign(foreign(h.hide))).toBe(false);
    expect(h.hide.foreign()).toBe(f);
    expect(h.beforeStart).toHaveBeenCalledTimes(1);
  });

  it('endForeign は同じセッションのときだけ外し、外すと canStart が戻る', () => {
    const h = harness();
    const f = foreign(h.hide);
    h.hide.startForeign(f);
    h.hide.endForeign(foreign(h.hide));
    expect(h.hide.foreign()).toBe(f);
    h.hide.endForeign(f);
    expect(h.hide.foreign()).toBeNull();
    expect(h.hide.canStart()).toBe(true);
    expect(f.cancel).not.toHaveBeenCalled();
  });

  it('スペースクリアのセッション・客のセッションの間は startForeign が偽で、beforeStart を呼ばない', () => {
    const h = harness();
    h.hide.startCreate(null);
    const calls = h.beforeStart.mock.calls.length;
    expect(h.hide.startForeign(foreign(h.hide))).toBe(false);
    expect(h.hide.foreign()).toBeNull();
    h.hide.cancel();
    expect(h.hide.startGuest(guest(), startCreateSession('マスク 1', null))).toBe(true);
    expect(h.hide.startForeign(foreign(h.hide))).toBe(false);
    expect(h.beforeStart.mock.calls.length).toBe(calls + 1);
  });
});

describe('UT-9662 §62.4.9 の終わる契機(cancel・サイトの切り替え・閉じる)はよそのセッションの cancel を呼び、題のダブルクリック(viewSession)は view を呼ぶ', () => {
  it('cancel(計測を始める・道具を選ぶ・×)', () => {
    const h = harness();
    const f = foreign(h.hide);
    h.hide.startForeign(f);
    h.hide.viewSession();
    expect(f.view).toHaveBeenCalledTimes(1);
    expect(h.place).not.toHaveBeenCalled();
    h.hide.cancel();
    expect(f.cancel).toHaveBeenCalledTimes(1);
    expect(h.hide.foreign()).toBeNull();
    // 外した後の cancel・viewSession は何もしない。
    h.hide.cancel();
    h.hide.viewSession();
    expect(f.cancel).toHaveBeenCalledTimes(1);
    expect(f.view).toHaveBeenCalledTimes(1);
  });

  it('サイトの切り替え・閉じる・インスタンスの切り替え(follow で組が替わる)。同じ組では呼ばない', () => {
    for (const next of [{ instanceId: 'A', siteId: 2 }, null, { instanceId: 'B', siteId: 1 }]) {
      const h = harness();
      const f = foreign(h.hide);
      h.hide.startForeign(f);
      h.hide.follow({ instanceId: 'A', siteId: 1 });
      expect(f.cancel).not.toHaveBeenCalled();
      h.hide.follow(next);
      expect(f.cancel).toHaveBeenCalledTimes(1);
      expect(h.hide.foreign()).toBeNull();
    }
  });

  it('cancel が endForeign を呼ばないよそのセッションも、サービスが外す', () => {
    const h = harness();
    const f = { ...foreign(h.hide), cancel: vi.fn() };
    h.hide.startForeign(f);
    h.hide.cancel();
    expect(f.cancel).toHaveBeenCalledTimes(1);
    expect(h.hide.foreign()).toBeNull();
  });
});

describe('UT-9676 busySession はセッションかよそのセッションの間に真で、よそのセッションが無ければ editing と同じ。「描画を編集」とパノラマの右クリックのメニューはこれで止める', () => {
  it('値と読む所', async () => {
    const h = harness();
    expect(h.hide.busySession()).toBe(false);
    h.hide.startCreate(null);
    expect(h.hide.busySession()).toBe(true);
    expect(h.hide.editing()).toBe(true);
    h.hide.cancel();
    const f = foreign(h.hide);
    h.hide.startForeign(f);
    expect(h.hide.busySession()).toBe(true);
    expect(h.hide.editing()).toBe(false);
    h.hide.cancel();
    expect(h.hide.busySession()).toBe(false);
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const read = (p: string): string => readFileSync(join(process.cwd(), 'src/renderer', p), 'utf8');
    expect(read('app/model3d/model3d-row.ts')).toContain("this.row().load !== 'ready' || (this.#hide?.busySession() ?? false));");
    expect(read('app/viewport.ts')).toContain('if (this.hide.busySession()) return;');
    expect(read('app/viewport.ts')).not.toContain('if (this.hide.editing()) return;');
  });
});
