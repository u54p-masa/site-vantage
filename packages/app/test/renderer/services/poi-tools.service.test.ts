// POIツールの状態と操作(詳細設計 §26.5)。PoiService と口は偽にする。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { PoiList, PoiView } from '../../../src/shared/bridge-api.ts';
import type { PoiCreate } from '../../../src/shared/poi-api.ts';
import { type PoiToolsDeps, PoiToolsService } from '../../../src/renderer/services/poi-tools.service.ts';
import type { HtmlNode } from '../../../src/renderer/services/poi-text.ts';

const poi = (id: number, over: Partial<PoiView> = {}): PoiView => ({ id, typeId: null, location: [1, 1, 1], titles: { ja: `P${id}` }, descriptions: {}, iconId: null, importance: 0, updatedAt: null, attributes: {}, entityId: null, orientation: null, groupRead: null, groupWrite: null, canWrite: true, ...over });

function setup(over: Partial<PoiToolsDeps['bridge']> = {}, confirm = true) {
  const list = signal<PoiList | null>({ pois: [poi(1), poi(2), poi(3)], types: [], groups: [], typesError: null, groupsError: null });
  const retry = vi.fn(async () => undefined);
  const bridge = {
    poisCreate: vi.fn(async (_h: number, c: readonly PoiCreate[]) => ({ ok: true as const, value: { count: c.length } })),
    poisUpdate: vi.fn(async (_h: number, u: readonly unknown[]) => ({ ok: true as const, value: { count: u.length } })),
    poisDelete: vi.fn(async (_h: number, ids: readonly number[]) => ({ ok: true as const, value: { deleted: [...ids], failed: [] as { id: number; error: string }[] } })),
    poisGroups: vi.fn(async () => ({ ok: true as const, value: { groups: [], canMakePublic: false } })),
    poiFileOpen: vi.fn(async () => ({ ok: true as const, value: null })),
    poiFileSave: vi.fn(async () => ({ ok: true as const, value: 'x.xlsx' })),
    siteModel: vi.fn(async () => ({ ok: true as const, value: { floors: [] } })),
    ...over,
  };
  const ask = vi.fn(async () => confirm);
  const tools = new PoiToolsService({
    bridge: bridge as unknown as PoiToolsDeps['bridge'],
    poi: { list, retry, select: vi.fn(), open: vi.fn(), state: signal('ready') } as unknown as PoiToolsDeps['poi'],
    handle: () => 1,
    siteId: () => 7,
    instanceUrl: () => 'https://x.example/iv',
    language: () => 'ja',
    untitled: () => '(なし)',
    parseHtml: (h): HtmlNode => ({ nodeType: 3, nodeName: '#text', nodeValue: h, childNodes: [] }),
    t: (key, params) => `${key}${params === undefined ? '' : JSON.stringify(params)}`,
    confirm: ask,
  });
  return { tools, bridge, retry, ask, list };
}

describe('UT-3450 remove は確かめた後に出ている選択を削除し、件数を知らせて読み直す', () => {
  it('取り消しでは削除しない', async () => {
    const { tools, bridge } = setup({}, false);
    tools.toggleCheck(1, true);
    await tools.remove();
    expect(bridge.poisDelete).not.toHaveBeenCalled();
  });
  it('承諾で削除し、失敗の件数を知らせる', async () => {
    const { tools, bridge, retry, ask } = setup({ poisDelete: vi.fn(async () => ({ ok: true as const, value: { deleted: [1], failed: [{ id: 3, error: 'server' }] } })) });
    tools.toggleCheck(1, true);
    tools.toggleCheck(3, true);
    await tools.remove();
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ body: 'poiTools.deleteBody{"count":2}', lines: [] }));
    expect(bridge.poisDelete).toHaveBeenCalledWith(1, [1, 3]);
    expect(tools.message()).toEqual({ kind: 'error', text: 'poiTools.deletePartial{"done":1,"failed":1}' });
    expect([...tools.checked()]).toEqual([3]);
    expect(retry).toHaveBeenCalled();
  });
});

describe('UT-3451 place は拾った点を位置にして更新し、成功で拾った点を消して読み直す', () => {
  it('モードの間だけ拾い、配置する', async () => {
    const { tools, bridge, retry } = setup();
    tools.pick([1, 2, 3]);
    expect(tools.picked()).toBeNull();
    tools.setLocate(true);
    tools.pick([1, 2, 3]);
    expect(await tools.place(2)).toBe(true);
    expect(bridge.poisUpdate).toHaveBeenCalledWith(1, [{ id: 2, location: [1, 2, 3] }]);
    expect(tools.picked()).toBeNull();
    expect(retry).toHaveBeenCalled();
    tools.pick([4, 5, 6]);
    tools.setLocate(false);
    expect(tools.picked()).toBeNull();
  });
});

describe('UT-3452 サイトを替えると絞り込み・選択・位置登録の状態を既定へ戻す', () => {
  it('reset', () => {
    const { tools } = setup();
    tools.query.set('x');
    tools.cycleSort();
    tools.unregistered.set(true);
    tools.toggleCheck(1, true);
    tools.setLocate(true);
    tools.pick([1, 1, 1]);
    tools.reset();
    expect([tools.query(), tools.sort(), tools.unregistered(), tools.checked().size, tools.locate(), tools.picked()]).toEqual(['', 'original', false, 0, false, null]);
  });
});

describe('UT-3453 writeCreates と writeUpdates は 50 件ずつ送り、進みを数え、失敗で止める', () => {
  it('2 回目で失敗', async () => {
    const seen: number[] = [];
    let calls = 0;
    const { tools } = setup({
      poisCreate: vi.fn(async (_h: number, c: readonly PoiCreate[]) => {
        calls++;
        return calls === 2 ? { ok: false as const, error: { kind: 'forbidden' as const } } : { ok: true as const, value: { count: c.length } };
      }),
    });
    const creates = Array.from({ length: 120 }, (): PoiCreate => ({ location: [0, 0, -3776], orientation: [1, 0, 0, 0], typeId: 1, titles: {}, descriptions: {}, attributes: { i: 'x' } }));
    const run = tools.writeCreates(creates);
    seen.push(tools.progress()!.total);
    const r = await run;
    expect(r).toEqual({ ok: false, error: 'forbidden', done: 50 });
    expect(calls).toBe(2);
    expect(seen).toEqual([120]);
    expect(tools.busy()).toBe(false);
    expect(tools.progress()).toBeNull();
  });
});
