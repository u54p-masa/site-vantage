// plate-groups.service.ts(詳細設計 §16.11.3、機能設計 §15.11.6)。偽の bridge で、保存していない変更・読みだけ・読み込みの答え・欄の理由を見る。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { GroupDef } from '../../../src/shared/plate-group.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { PlateGroupsService, newGroupId, type PlateGroupsBridge } from '../../../src/renderer/services/plate-groups.service.ts';
import { snapshot } from '../plates/plate-run-fakes.ts';

const TOKEN = '99999999-2222-4333-8444-555555555555';
const group = (id: string, builtin = false): GroupDef => ({ ...snapshot(id).def, builtin });

function harness() {
  const groups: GroupDef[] = [group('equipment-nameplate', true), group('g1'), group('g2')];
  const runGroups = signal<ReadonlySet<string>>(new Set());
  const confirm = vi.fn(() => Promise.resolve(true));
  const bridge: PlateGroupsBridge = {
    platesGroups: vi.fn<PlateGroupsBridge['platesGroups']>(() => Promise.resolve(ok({ groups: [...groups], loadFailed: false }))),
    platesGroupsSave: vi.fn<PlateGroupsBridge['platesGroupsSave']>((g) => {
      const i = groups.findIndex((x) => x.id === g.id);
      if (i >= 0) groups[i] = g;
      else groups.push(g);
      return Promise.resolve(ok({ rev: 2 }));
    }),
    platesGroupsDelete: vi.fn<PlateGroupsBridge['platesGroupsDelete']>(() => Promise.resolve(ok(undefined))),
    platesGroupsReset: vi.fn<PlateGroupsBridge['platesGroupsReset']>(() => Promise.resolve(ok(undefined))),
    platesGroupsExport: vi.fn<PlateGroupsBridge['platesGroupsExport']>(() => Promise.resolve(ok({ written: 3 }))),
    platesGroupsImport: vi.fn((answer?: unknown) =>
      Promise.resolve(answer === undefined ? ok({ token: TOKEN, groups: [{ id: 'g1', name: 'G1' }, { id: 'g2', name: 'G2' }, { id: 'g3', name: 'G3' }], duplicates: ['g1', 'g2'] }) : ok({ added: 2, replaced: 1 })),
    ) as unknown as PlateGroupsBridge['platesGroupsImport'],
  };
  const service = new PlateGroupsService({ bridge, runGroups: () => runGroups(), confirmDiscard: confirm });
  return { service, bridge, groups, runGroups, confirm };
}

describe('UT-1946 グループの編集は保存していない変更を持ち、実行の写しのグループを読みだけにし、読み込みの答えを送る', () => {
  it('a 欄を変えて他のグループを選ぶと、保存していない変更の印が立ち、捨てるかを確かめる', async () => {
    const h = harness();
    await h.service.open('g1');
    expect(h.service.dirty()).toBe(false);
    h.service.setField('name', 'changed');
    expect(h.service.dirty()).toBe(true);
    expect(h.service.canSave()).toBe(true);
    h.confirm.mockResolvedValueOnce(false);
    expect(await h.service.select('g2')).toBe(false);
    expect(h.confirm).toHaveBeenCalledTimes(1);
    expect(h.service.selectedId()).toBe('g1');
    expect(await h.service.select('g2')).toBe(true);
    expect(h.service.selectedId()).toBe('g2');
    expect(h.service.dirty()).toBe(false);
  });

  it('b 実行中に写しのグループを選ぶと読みだけ', async () => {
    const h = harness();
    h.runGroups.set(new Set(['g1']));
    await h.service.open('g1');
    expect(h.service.readOnly()).toBe(true);
    h.service.setField('name', 'x');
    expect(h.service.dirty()).toBe(false);
    expect(h.service.canSave()).toBe(false);
    expect(await h.service.remove()).toBe(false);
    await h.service.select('g2');
    expect(h.service.readOnly()).toBe(false);
  });

  it('c 読み込みで duplicates 2 つに replace と add を答えると、2 回目の choices が答えのとおり', async () => {
    const h = harness();
    await h.service.open();
    await h.service.startImport();
    expect(h.service.importQuestion()).toMatchObject({ index: 0 });
    await h.service.answerDuplicate('replace');
    expect(h.service.importQuestion()).toMatchObject({ index: 1 });
    await h.service.answerDuplicate('add');
    expect(h.service.importQuestion()).toBeNull();
    const calls = (h.bridge.platesGroupsImport as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]![0]).toEqual({ token: TOKEN, choices: { g1: 'replace', g2: 'add' } });
    expect(h.service.lastTransfer()).toEqual({ kind: 'imported', added: 2, replaced: 1 });
  });

  it('d 答えの途中で閉じると 2 回目を送らない', async () => {
    const h = harness();
    await h.service.open();
    await h.service.startImport();
    await h.service.answerDuplicate('replace');
    expect(await h.service.close()).toBe(true);
    expect(h.service.importQuestion()).toBeNull();
    await h.service.answerDuplicate('add');
    expect((h.bridge.platesGroupsImport as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(1);
  });

  it('e color 12 を入れると欄の下に理由のコードが出て保存を押せない', async () => {
    const h = harness();
    await h.service.open('g1');
    h.service.setField('color', 12);
    expect(h.service.issues().color).toEqual({ key: 'color', reason: 'range' });
    expect(h.service.canSave()).toBe(false);
    expect(await h.service.save()).toBe(false);
    h.service.setField('color', 11);
    expect(h.service.issues().color).toBeNull();
    expect(await h.service.save()).toBe(true);
    expect(h.bridge.platesGroupsSave).toHaveBeenCalledTimes(1);
  });
});

describe('UT-W1064 plate-groups.service.ts の分岐', () => {
  it('足す・ID の決め方・消す・戻す・書き出し・失敗', async () => {
    const h = harness();
    await h.service.open();
    expect(h.service.selectedId()).toBe('equipment-nameplate');
    // 初めのグループは消せず戻せる。他は戻せず消せる。
    expect(await h.service.remove()).toBe(false);
    expect(await h.service.reset()).toBe(true);
    await h.service.select('g1');
    expect(await h.service.reset()).toBe(false);
    expect(await h.service.remove()).toBe(true);
    // 足す: 新しい ID で下書きを作り、保存するまで一覧に入らない。
    expect(await h.service.add()).toBe(true);
    expect(h.service.isNew()).toBe(true);
    expect(h.service.draft()!.id).toBe('group-1');
    expect(h.service.dirty()).toBe(true);
    expect(h.service.canSave()).toBe(false);
    h.service.setField('name', 'Fire');
    h.service.setField('detect', { prompt: 'Fire signs', samWord: 'sign' });
    h.service.setField('items', [{ key: 'text', name: 'Text', column: null }]);
    expect(h.service.parsed()?.ok).toBe(true);
    expect(await h.service.save()).toBe(true);
    expect(h.service.selectedId()).toBe('group-1');
    expect(newGroupId(['group-1', 'group-2'])).toBe('group-3');
    // ID は既存のグループでは変えない。
    h.service.setField('id', 'other');
    expect(h.service.draft()!.id).toBe('group-1');
    await h.service.exportGroups(null);
    expect(h.service.lastTransfer()).toEqual({ kind: 'exported', written: 3 });
    (h.bridge.platesGroupsExport as unknown as { mockResolvedValueOnce: (v: unknown) => void }).mockResolvedValueOnce(err('aborted'));
    await h.service.exportGroups(['g2']);
    expect(h.service.actionError()).toBeNull();
    (h.bridge.platesGroupsSave as unknown as { mockResolvedValueOnce: (v: unknown) => void }).mockResolvedValueOnce(err('invalidArgument'));
    h.service.setField('name', 'Fire 2');
    expect(await h.service.save()).toBe(false);
    expect(h.service.actionError()).toEqual({ kind: 'invalidArgument' });
  });

  it('流れの向きは円筒の上の規則でないと全体の確かめで拒む。読み込みの重なりが無ければすぐ 2 回目', async () => {
    const h = harness();
    await h.service.open('g1');
    h.service.setField('direction', 'flow');
    expect(h.service.issues().direction).toBeNull();
    expect(h.service.parsed()).toMatchObject({ ok: false, issue: { key: 'direction', reason: 'flowRule' } });
    expect(h.service.canSave()).toBe(false);
    (h.bridge.platesGroupsImport as unknown as { mockImplementationOnce: (f: () => unknown) => void }).mockImplementationOnce(() => Promise.resolve(ok({ token: TOKEN, groups: [], duplicates: [] })));
    h.service.setField('direction', 'none');
    await h.service.startImport();
    expect((h.bridge.platesGroupsImport as unknown as { mock: { calls: unknown[][] } }).mock.calls[1]![0]).toEqual({ token: TOKEN, choices: {} });
    (h.bridge.platesGroupsImport as unknown as { mockImplementationOnce: (f: () => unknown) => void }).mockImplementationOnce(() => Promise.resolve(err('aborted')));
    await h.service.startImport();
    expect(h.service.actionError()).toBeNull();
    (h.bridge.platesGroupsImport as unknown as { mockImplementationOnce: (f: () => unknown) => void }).mockImplementationOnce(() => Promise.resolve(err('invalidArgument', { reason: 'importFormat' })));
    await h.service.startImport();
    expect(h.service.actionError()).toEqual({ kind: 'invalidArgument', reason: 'importFormat' });
  });

  it('一覧の読み込みの失敗・閉じるときの確かめ・64 個で足せない', async () => {
    const h = harness();
    (h.bridge.platesGroups as unknown as { mockResolvedValueOnce: (v: unknown) => void }).mockResolvedValueOnce(err('storage', { reason: 'groupsBroken' }));
    await h.service.load();
    expect(h.service.listError()).toBe('storage');
    await h.service.open('g2');
    h.service.setField('enabled', false);
    h.confirm.mockResolvedValueOnce(false);
    expect(await h.service.close()).toBe(false);
    expect(h.service.dialogOpen()).toBe(true);
    expect(await h.service.close()).toBe(true);
    expect(h.service.dialogOpen()).toBe(false);
    h.service.setField('name', 'x');
    expect(h.service.draft()).toBeNull();
    for (let i = 0; i < 61; i++) h.groups.push(group(`x${i}`));
    await h.service.load();
    expect(await h.service.add()).toBe(false);
    await h.service.answerDuplicate('add');
    (h.bridge.platesGroupsDelete as unknown as { mockResolvedValueOnce: (v: unknown) => void }).mockResolvedValueOnce(err('invalidArgument'));
    await h.service.open('g2');
    expect(await h.service.remove()).toBe(false);
    (h.bridge.platesGroupsReset as unknown as { mockResolvedValueOnce: (v: unknown) => void }).mockResolvedValueOnce(err('invalidArgument'));
    await h.service.select('equipment-nameplate');
    expect(await h.service.reset()).toBe(false);
  });
});
