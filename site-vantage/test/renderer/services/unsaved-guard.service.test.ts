// unsaved-guard.service.ts と site.service.ts・instance.service.ts の確認(詳細設計 §14.8.3・§14.8.4)。
import { describe, expect, it, vi } from 'vitest';
import type { Model3dBridge } from '../../../src/shared/model3d-api.ts';
import { ok } from '../../../src/shared/result.ts';
import { UnsavedGuardService } from '../../../src/renderer/services/unsaved-guard.service.ts';
import { catalogHarness, flush, openWith, record, SITE_CTX } from './model3d-fakes.ts';
import { I1, I2, instanceHarness, SITE, siteHarness } from './service-fakes.ts';
import { meshHarness, RUN_ID } from './mesh-fakes.ts';

type CloseBridge = Pick<Model3dBridge, 'appClose' | 'onAppCloseRequested'>;

function guardHarness() {
  const h = catalogHarness();
  let closeRequested: () => void = () => undefined;
  const bridge = {
    appClose: vi.fn<CloseBridge['appClose']>(async () => ok(undefined)),
    onAppCloseRequested: vi.fn<CloseBridge['onAppCloseRequested']>((l) => {
      closeRequested = l;
      return () => undefined;
    }),
  } satisfies CloseBridge;
  const guard = new UnsavedGuardService({ scene: h.scene, busy: h.busy, catalog: h.catalog, bridge });
  return { ...h, guard, closeBridge: bridge, fireCloseRequested: () => closeRequested() };
}

type GuardHarness = ReturnType<typeof guardHarness>;

const edit = (h: GuardHarness, id: string, x: number) => h.scene.commit([{ id, transform: { position: { x, y: 0, z: 0 } } }]);

/** 別のサイト(siteId 6)に下書きを 1 件残す。 */
async function draftElsewhere(h: GuardHarness): Promise<void> {
  const other = { ...SITE_CTX, handle: 9, siteId: 6 };
  await openWith(h, [record('o')], other);
  edit(h, 'o', 1);
  h.guard.siteClosing(other);
}

describe('unsaved-guard.service', () => {
  it('UT-1380 未保存の確認は件数に開いているサイトの未保存・競合の下書き・全範囲の下書きを数える', async () => {
    const a = guardHarness();
    await openWith(a, [record('x')]);
    expect(await a.guard.confirm('site')).toBe(true);
    expect(a.guard.request()).toBeNull();
    // b. 未保存 2・競合の下書き 1・別のサイトの下書き 1。
    const b = guardHarness();
    await draftElsewhere(b);
    await openWith(b, [record('p'), record('q'), record('r')]);
    edit(b, 'p', 1);
    edit(b, 'q', 2);
    edit(b, 'r', 3);
    b.scene.markConflict('r', { reason: 'removed', recordExists: false });
    const discard = vi.spyOn(b.scene, 'discardAll');
    const cancelled = b.guard.confirm('site');
    expect(b.guard.request()).toEqual({ reason: 'site', count: 4, busy: false });
    b.guard.answer(false);
    expect(await cancelled).toBe(false);
    expect(discard).not.toHaveBeenCalled();
    expect(b.scene.unsavedCount()).toBe(3);
    const accepted = b.guard.confirm('site');
    b.guard.answer(true);
    expect(await accepted).toBe(true);
    expect(discard).toHaveBeenCalledTimes(1);
    expect(b.scene.unsavedCount()).toBe(0);
  });

  it('UT-1381 サイト・インスタンスの選択・削除・ログアウト・終了は確認を先に待つ', async () => {
    const setup = async () => {
      const g = guardHarness();
      const site = siteHarness();
      const inst = instanceHarness();
      inst.s.setSelectionListener((v) => site.s.selectionChanged(v));
      await inst.s.load();
      g.guard.attach(site.s, inst.s);
      await inst.s.select('a');
      await flush();
      await site.s.openSite(SITE);
      await flush();
      g.bridge.placementsList.mockResolvedValue(ok({ records: [record('m')], unreadable: [] }));
      await g.catalog.refresh();
      edit(g, 'm', 1);
      return { g, site, inst };
    };
    const instancesRemove = vi.fn(async () => ok(undefined));
    const authLogout = vi.fn(async () => ok(undefined));
    for (const accept of [false, true]) {
      const { g, site, inst } = await setup();
      const order: string[] = [];
      vi.spyOn(g.scene, 'discardAll').mockImplementation(() => order.push('discard'));
      site.api.siteOpen.mockClear();
      site.api.siteOpen.mockImplementation(async () => (order.push('site:open'), ok({ handle: 2, datasets: [] })));
      // サイトの選択。
      const p1 = site.s.openSite({ id: 6, name: 'A', description: '' });
      expect(g.guard.request()?.reason).toBe('site');
      g.guard.answer(accept);
      await p1;
      expect(site.api.siteOpen).toHaveBeenCalledTimes(accept ? 1 : 0);
      // インスタンスの削除: 削除の確認より前に未保存の確認。
      const p2 = inst.s.requestRemove(I1);
      expect(inst.s.dialog()).toBeNull();
      expect(g.guard.request()?.reason).toBe('instanceRemove');
      g.guard.answer(accept);
      await p2;
      expect(inst.s.dialog()).toEqual(accept ? { type: 'remove', instance: I1 } : null);
      expect(instancesRemove).not.toHaveBeenCalled();
      // ログアウト。
      const logout = instanceHarness({ authLogout });
      logout.s.setConfirm((r) => g.guard.confirm(r));
      const p3 = logout.s.logout();
      expect(g.guard.request()?.reason).toBe('logout');
      g.guard.answer(accept);
      await p3;
      expect(authLogout).toHaveBeenCalledTimes(accept ? 1 : 0);
      authLogout.mockClear();
      // インスタンスの選択。
      const p4 = inst.s.select('b');
      expect(g.guard.request()?.reason).toBe('instance');
      g.guard.answer(accept);
      await p4;
      expect(inst.calls.at(-1)).toBe(accept ? 'b' : 'a');
      expect(inst.s.selectedId()).toBe(accept ? 'b' : 'a');
      if (accept) expect(order.slice(0, 2)).toEqual(['discard', 'site:open']);
      else expect(order).toEqual([]);
    }
    // 他のインスタンスの削除は未保存の確認を出さない。
    const { g, inst } = await setup();
    await inst.s.requestRemove(I2);
    expect(g.guard.request()).toBeNull();
    expect(inst.s.dialog()).toEqual({ type: 'remove', instance: I2 });
  });

  it('UT-1382 強制のログアウトでサイトが閉じたとき、残った未保存を確認なしで下書きへ移す', async () => {
    const setup = async () => {
      const g = guardHarness();
      const site = siteHarness();
      const inst = instanceHarness();
      inst.s.setSelectionListener((v) => site.s.selectionChanged(v));
      inst.s.setConnectivityListener((e) => site.s.connectivityChanged(e));
      await inst.s.load();
      g.guard.attach(site.s, inst.s);
      await inst.s.select('a');
      g.bridge.placementsList.mockResolvedValue(ok({ records: [record('A', 'v1')], unreadable: [] }));
      await site.s.openSite(SITE);
      await flush();
      edit(g, 'A', 4);
      return { g, site, inst };
    };
    const { g, inst } = await setup();
    const written = g.scene.row('A')!.working;
    // 更新の拒否で未ログインになり、PIN していないサイトはメインが閉じて connectivity:changed で知らせる(詳細設計 §8.10.2)。
    inst.fire({ instanceId: 'a', state: 'loggedOut', reason: 'refreshRejected' });
    inst.fireConnectivity({ instanceId: 'a', connectivity: 'offline', reason: 'notLoggedIn', lastOnlineAt: 1, closedSiteId: SITE.id });
    expect(g.guard.request()).toBeNull();
    expect(g.scene.rows()).toEqual([]);
    expect(g.guard.draftCount()).toBe(1);
    const drafts = g.guard.takeDrafts(I1.url, SITE.id);
    expect([...drafts!.entries()]).toEqual([['A', { version: 'v1', content: written }]]);
    // 確認を通った閉じ方では下書きができない。
    const other = await setup();
    const p = other.inst.s.select('b');
    other.g.guard.answer(true);
    await p;
    expect(other.g.guard.draftCount()).toBe(0);
  });

  it('UT-1383 下書きは同じ URL とサイトの最初の一覧で戻し、版が違う・記録が無いものを競合の下書きにする', async () => {
    const h = guardHarness();
    await openWith(h, [record('A'), record('B'), record('C')]);
    edit(h, 'A', 1);
    edit(h, 'B', 2);
    edit(h, 'C', 3);
    const written = h.scene.row('A')!.working;
    h.guard.siteClosing(SITE_CTX);
    expect(h.guard.draftCount()).toBe(3);
    // 別のサイト S2 では当てない。
    await openWith(h, [record('A')], { ...SITE_CTX, handle: 11, siteId: 6 });
    expect(h.scene.unsavedCount()).toBe(0);
    expect(h.guard.draftCount()).toBe(3);
    h.catalog.siteClosing();
    const report = vi.spyOn(h.notices, 'report');
    await openWith(h, [record('A', 'v1'), record('B', 'v2')]);
    expect(h.scene.row('A')).toMatchObject({ dirty: true, conflict: null });
    expect(h.scene.row('A')!.working).toEqual(written);
    expect(h.scene.row('B')).toMatchObject({ conflict: { reason: 'versionChanged', recordExists: true } });
    expect(h.scene.row('C')).toMatchObject({ conflict: { reason: 'removed', recordExists: false } });
    expect(h.scene.row('C')!.working.position.x).toBe(3);
    const drafts = report.mock.calls.filter((c) => c[0] === 'app:model3d-draft');
    expect(drafts).toEqual([['app:model3d-draft', 'draftRestored', 1, { restored: 1, conflicts: 2 }]]);
    expect(h.guard.draftCount()).toBe(0);
    // 2 回目の一覧では当てない。
    await h.catalog.refresh();
    expect(report.mock.calls.filter((c) => c[0] === 'app:model3d-draft')).toHaveLength(1);
  });

  it('UT-1385 アプリの終了は確認の結果で app:close を返す', async () => {
    // a. 未保存も下書きも無い。
    const a = guardHarness();
    a.fireCloseRequested();
    await flush();
    expect(a.guard.request()).toBeNull();
    expect(a.closeBridge.appClose).toHaveBeenCalledTimes(1);
    // b. 別のサイトの下書きだけがあり確定。
    const b = guardHarness();
    await draftElsewhere(b);
    b.fireCloseRequested();
    expect(b.guard.request()).toEqual({ reason: 'quit', count: 1, busy: false });
    b.guard.answer(true);
    await flush();
    expect(b.closeBridge.appClose).toHaveBeenCalledTimes(1);
    // c. 未保存がありキャンセル。
    const c = guardHarness();
    await openWith(c, [record('x')]);
    edit(c, 'x', 1);
    c.fireCloseRequested();
    c.guard.answer(false);
    await flush();
    expect(c.closeBridge.appClose).not.toHaveBeenCalled();
    // d. 処理中で確定: 操作を取りやめてから app:close。
    const d = guardHarness();
    const lease = d.busy.acquire('duplicate')!;
    const order: string[] = [];
    lease.signal.addEventListener('abort', () =>
      setTimeout(() => {
        order.push('released');
        lease.release();
      }, 0),
    );
    d.closeBridge.appClose.mockImplementation(async () => (order.push('app:close'), ok(undefined)));
    d.fireCloseRequested();
    expect(d.guard.request()).toEqual({ reason: 'quit', count: 0, busy: true });
    d.guard.answer(true);
    await new Promise((r) => setTimeout(r, 5));
    await flush();
    expect(order).toEqual(['released', 'app:close']);
  });
});

describe('unsaved-guard.service のメッシュ化の結果(機能設計 §16.10.1)', () => {
  /** 保存していない結果を出した mesh.service.ts を UnsavedGuardDeps に渡す。 */
  async function meshGuard() {
    const g = catalogHarness();
    const m = meshHarness();
    await m.service.run();
    const bridge = {
      appClose: vi.fn<CloseBridge['appClose']>(async () => ok(undefined)),
      onAppCloseRequested: vi.fn<CloseBridge['onAppCloseRequested']>(() => () => undefined),
    } satisfies CloseBridge;
    const guard = new UnsavedGuardService({ scene: g.scene, busy: g.busy, catalog: g.catalog, bridge, mesh: m.service });
    return { guard, m };
  }

  it('UT-2116 未保存の確認は保存していない結果を加え、ログアウトでは確かめずに捨てる', async () => {
    // a. confirm('site') を確定: 件数にメッシュ化の結果の 1 が足され、確定で捨ててから真。
    const a = await meshGuard();
    const pa = a.guard.confirm('site');
    expect(a.guard.request()).toEqual({ reason: 'site', count: 1, busy: false });
    a.guard.answer(true);
    expect(await pa).toBe(true);
    expect(a.m.bridge.meshDiscard).toHaveBeenCalledWith(RUN_ID);
    expect(a.m.service.result()).toBeNull();
    // b. confirm('quit') をキャンセル: 偽で捨てない。
    const b = await meshGuard();
    const pb = b.guard.confirm('quit');
    expect(b.guard.request()?.count).toBe(1);
    b.guard.answer(false);
    expect(await pb).toBe(false);
    expect(b.m.bridge.meshDiscard).not.toHaveBeenCalled();
    expect(b.m.service.result()).not.toBeNull();
    // c. ログアウト: 確かめずに mesh:discard。
    const c = await meshGuard();
    expect(await c.guard.confirm('logout')).toBe(true);
    expect(c.guard.request()).toBeNull();
    expect(c.m.bridge.meshDiscard).toHaveBeenCalledWith(RUN_ID);
    // d. 保存した後の confirm('site'): 件数に含めず、0 ならダイアログを出さない。
    const d = await meshGuard();
    expect(await d.m.service.save('部屋A')).toBe(true);
    expect(await d.guard.confirm('site')).toBe(true);
    expect(d.guard.request()).toBeNull();
    expect(d.m.service.result()).not.toBeNull();
  });
});
