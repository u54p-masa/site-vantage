// renderer/services/dataset-style.service.ts(詳細設計 §4.36・§2.17・§5.33。test-unit/app-dataset-style.yml の UT-840〜UT-844・UT-W290)。
// 点群を出す・消すの状態(詳細設計 §4.44。test-unit/app-cloud-dataset-visibility.yml の UT-997)。
// localStorage は getItem・setItem・removeItem の呼び出しを記録する偽物、要約は試験が書き換える signal。
import { signal } from '@angular/core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DatasetStyleService } from '../../../src/renderer/services/dataset-style.service.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';

const K = ['#56b4e9', '#d55e00', '#009e73', '#ffaabb', '#0072b2', '#f0e442', '#cc79a7', '#e69f00', '#44bb99', '#dddddd'];
const KEY = 'bundle-editor:dataset-colors:SN1';

function summaryS(serial = 'SN1'): BundleSummary {
  const ds = (position: number, folder: string) => ({ position, folder, displayName: folder, panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] as const, points: null, hasMap: false, mapFloor: null });
  return {
    bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial, siteName: '', kind: 'bundle' },
    datasets: [ds(0, 'ds_a'), ds(1, 'ds_b'), ds(2, 'ds_c')],
    panoramas: [],
    floors: [],
    warnings: [],
  };
}

type Call = readonly [op: 'getItem' | 'setItem' | 'removeItem', ...args: string[]];

/** 呼び出しを記録する localStorage の偽物(throws の口は例外を投げる)。 */
function fakeStorage(initial: Record<string, string> = {}, throws: ReadonlySet<'getItem' | 'setItem' | 'removeItem'> = new Set()) {
  const values = new Map(Object.entries(initial));
  const calls: Call[] = [];
  const storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
    getItem: (key) => {
      calls.push(['getItem', key]);
      if (throws.has('getItem')) throw new Error('denied');
      return values.get(key) ?? null;
    },
    setItem: (key, value) => {
      calls.push(['setItem', key, value]);
      if (throws.has('setItem')) throw new Error('quota');
      values.set(key, value);
    },
    removeItem: (key) => {
      calls.push(['removeItem', key]);
      if (throws.has('removeItem')) throw new Error('denied');
      values.delete(key);
    },
  };
  return { storage, calls, values };
}

function make(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, summary: BundleSummary | null = summaryS()) {
  const s = signal<BundleSummary | null>(summary);
  const service = new DatasetStyleService({ summary: s, storage });
  return { service, summary: s };
}

const stored = (colors: Record<string, string>): string => JSON.stringify({ version: 1, colors });
const writes = (calls: readonly Call[], op: 'setItem' | 'removeItem') => calls.filter((c) => c[0] === op);

describe('UT-840 DatasetStyleService は要約が替わった時点で serial のキーを 1 回だけ読み、色の表を解決して「#」を全部 OFF にする', () => {
  it('UT-840 1・2', () => {
    const f = fakeStorage({ [KEY]: stored({ ds_b: '#123456', gone: '#654321' }) });
    const { service } = make(f.storage);
    for (let i = 0; i < 3; i++) {
      expect(service.colors()).toEqual(new Map([[0, K[0]], [1, '#123456'], [2, K[2]]]));
      expect(service.numbered()).toEqual(new Set());
    }
    expect(f.calls).toEqual([['getItem', KEY]]);
  });
});

describe('UT-841 「#」はデータセットごとに入れ替わり、表示の切り替えでは保ち、同じ bundle を開き直すと OFF に戻って色は覚えた色から解決し直す', () => {
  it('UT-841 1〜3', () => {
    const f = fakeStorage();
    const { service, summary } = make(f.storage);
    service.toggleNumbers(0);
    service.toggleNumbers(2);
    expect(service.numbered()).toEqual(new Set([0, 2]));
    service.toggleNumbers(0);
    expect(service.numbered()).toEqual(new Set([2]));
    // c: 表示の切り替え(このサービスは表示を読まない。要約が替わらなければ保つ)。
    const colorsBefore = service.colors();
    expect(service.numbered()).toEqual(new Set([2]));
    expect(service.colors()).toBe(colorsBefore);
    // d: 色を選んでから、同じ内容の別の要約を受け、effect を流さずにすぐ読む。
    service.setColor(0, '#ABCDEF');
    const readsBefore = f.calls.filter((c) => c[0] === 'getItem' && c[1] === KEY).length;
    summary.set(summaryS());
    expect(service.numbered()).toEqual(new Set());
    expect(service.colors()).toEqual(new Map([[0, '#abcdef'], [1, K[1]], [2, K[2]]]));
    expect(f.calls.filter((c) => c[0] === 'getItem' && c[1] === KEY).length).toBe(readsBefore + 1);
    // e: 別の bundle。
    service.toggleNumbers(1);
    summary.set(summaryS('SN2'));
    expect(service.numbered()).toEqual(new Set());
    expect(service.colors()).toEqual(new Map([[0, K[0]], [1, K[1]], [2, K[2]]]));
  });
});

describe('UT-842 setColor はその時点のキーを読み直して 1 項だけ差し替えて書き、resetColor は項を消して colors が空ならキーごと消し、表はメモリの写しを正にする', () => {
  it('UT-842 1〜3. a〜c', () => {
    const f = fakeStorage({ [KEY]: stored({ ds_b: '#123456', gone: '#654321' }) });
    const { service } = make(f.storage);
    service.colors();
    f.values.set(KEY, stored({ ds_a: '#333333', ds_b: '#123456', gone: '#654321' }));
    f.calls.length = 0;
    service.setColor(2, '#ABCDEF');
    expect(writes(f.calls, 'setItem')).toHaveLength(1);
    expect(JSON.parse(writes(f.calls, 'setItem')[0]![2]!)).toEqual({ version: 1, colors: { ds_a: '#333333', ds_b: '#123456', gone: '#654321', ds_c: '#abcdef' } });
    expect(service.colors()).toEqual(new Map([[0, K[0]], [1, '#123456'], [2, '#abcdef']]));
    // b: 正規化できない値。
    f.calls.length = 0;
    const before = service.colors();
    service.setColor(1, 'blue');
    service.setColor(1, '#12345');
    expect([writes(f.calls, 'setItem'), writes(f.calls, 'removeItem')]).toEqual([[], []]);
    expect(service.colors()).toBe(before);
    // c: 既定に戻す。
    f.calls.length = 0;
    service.resetColor(1);
    expect(writes(f.calls, 'setItem')).toHaveLength(1);
    expect(JSON.parse(writes(f.calls, 'setItem')[0]![2]!).colors).toEqual({ ds_a: '#333333', gone: '#654321', ds_c: '#abcdef' });
    expect(service.colors().get(1)).toBe(K[1]);
  });

  it('UT-842 4. d 空になればキーごと消す', () => {
    const f = fakeStorage({ [KEY]: stored({ ds_a: '#111111' }) });
    const { service } = make(f.storage);
    expect(service.colors().get(0)).toBe('#111111');
    service.resetColor(0);
    expect(writes(f.calls, 'removeItem')).toEqual([['removeItem', KEY]]);
    expect(writes(f.calls, 'setItem')).toEqual([]);
    expect(service.colors().get(0)).toBe(K[0]);
  });

  it('UT-842 5. e 読めないキーは正しい形で上書きする', () => {
    const f = fakeStorage({ [KEY]: 'not json' });
    const { service } = make(f.storage);
    service.colors();
    service.setColor(0, '#000000');
    expect(JSON.parse(writes(f.calls, 'setItem')[0]![2]!)).toEqual({ version: 1, colors: { ds_a: '#000000' } });
  });
});

describe('UT-843 serial が空の bundle は localStorage を読まず書かず、localStorage の例外は外へ出さずに選んだ色をメモリだけで当てる', () => {
  it('UT-843 1. a serial が空', () => {
    const f = fakeStorage();
    const { service } = make(f.storage, summaryS(''));
    service.setColor(0, '#abcdef');
    expect(service.colors().get(0)).toBe('#abcdef');
    service.resetColor(0);
    expect(service.colors().get(0)).toBe(K[0]);
    expect(f.calls).toEqual([]);
  });

  it('UT-843 2. b〜d 例外', () => {
    const b = make(fakeStorage({ [KEY]: stored({ ds_a: '#111111' }) }, new Set(['getItem'])).storage).service;
    expect(b.colors()).toEqual(new Map([[0, K[0]], [1, K[1]], [2, K[2]]]));
    const c = make(fakeStorage({}, new Set(['setItem'])).storage).service;
    expect(() => c.setColor(1, '#abcdef')).not.toThrow();
    expect(c.colors().get(1)).toBe('#abcdef');
    const d = make(fakeStorage({ [KEY]: stored({ ds_a: '#111111' }) }, new Set(['removeItem'])).storage).service;
    expect(d.colors().get(0)).toBe('#111111');
    expect(() => d.resetColor(0)).not.toThrow();
    expect(d.colors().get(0)).toBe(K[0]);
  });
});

describe('UT-844 色と「#」は ProjectStore・EditHistory・編集の状態・書き出しへ渡らない(経路が無いことの番人)', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer', path), 'utf8');
  it('UT-844 1・2', () => {
    for (const own of ['services/dataset-style.ts', 'services/dataset-style.service.ts']) {
      const imports = [...read(own).matchAll(/^import[^;]*?from\s+'([^']+)'/gms)].map((m) => m[1]!);
      // 読み方の確かめ: サービスの原文は import を持つ(判定の純関数は持たない)。
      if (own.endsWith('.service.ts')) expect(imports.length).toBeGreaterThan(0);
      for (const name of ['project-store', 'edit-history', 'edit-store', 'export-session']) expect(imports.filter((i) => i.includes(name))).toEqual([]);
    }
    for (const other of ['services/project-store.service.ts', 'edit/edit-history.ts', 'services/edit-store.service.ts', 'services/export-session.service.ts']) {
      const src = read(other);
      expect(src).not.toContain('dataset-style');
      expect(src).not.toContain('DatasetStyleService');
    }
  });
});

describe('UT-W290 DatasetStyleService の操作は要約が無いとき何もせず、正規化できない色では写しにも localStorage にも触れない', () => {
  it('UT-W290 1〜3', () => {
    const f = fakeStorage();
    const { service, summary } = make(f.storage, null);
    expect(() => {
      service.setColor(0, '#abcdef');
      service.resetColor(0);
      service.toggleNumbers(0);
    }).not.toThrow();
    expect(f.calls).toEqual([]);
    expect(service.colors()).toEqual(new Map());
    expect(service.numbered()).toEqual(new Set());
    summary.set(summaryS());
    expect(service.numbered()).toEqual(new Set());
    f.calls.length = 0;
    service.setColor(0, '');
    expect([writes(f.calls, 'setItem'), writes(f.calls, 'removeItem')]).toEqual([[], []]);
    expect(service.colors().get(0)).toBe(K[0]);
  });
});

describe('UT-997 DatasetStyleService は点群を消しているデータセットを要約ごとに持ち(既定はすべて出す)、toggleCloud で入れ替え・Alt でそれだけを出し、要約が替わるとすべて出すへ戻り、localStorage に書かない', () => {
  it('UT-997 1〜6', () => {
    const withPoints = (summary: BundleSummary, points: (number | null)[]): BundleSummary => ({ ...summary, datasets: summary.datasets.map((d, i) => ({ ...d, points: points[i]! })) });
    const { storage, calls } = fakeStorage();
    const { service, summary } = make(storage, withPoints(summaryS(), [10, 20, null]));
    const hidden = () => [...service.hiddenClouds()].sort((a, b) => a - b);
    // 1. 既定はすべて出す(要約の初めの 1 回の読みはここで済む)
    expect([hidden(), service.cloudsAllHidden()]).toEqual([[], false]);
    const reads = calls.length;
    // 2. 入れ替え
    service.toggleCloud(1, false);
    expect(hidden()).toEqual([1]);
    service.toggleCloud(0, false);
    expect([hidden(), service.cloudsAllHidden()]).toEqual([[0, 1], true]);
    service.toggleCloud(1, false);
    expect([hidden(), service.cloudsAllHidden()]).toEqual([[0], false]);
    // 3. Alt はそれだけを出す
    service.toggleCloud(2, true);
    expect([hidden(), service.cloudsAllHidden()]).toEqual([[0, 1], true]);
    // 4. 要約に無い位置は何もしない
    service.toggleCloud(3, false);
    service.toggleCloud(3, true);
    expect(hidden()).toEqual([0, 1]);
    // 5. 色・「#」は変えず、localStorage にも触れない
    expect(service.numbered().size).toBe(0);
    expect(calls.slice(reads)).toEqual([]);
    // 6. 同じ bundle を開き直す(要約が替わる)とすべて出す。要約が無いときは何もしない
    summary.set(withPoints(summaryS(), [10, 20, null]));
    expect([hidden(), service.cloudsAllHidden()]).toEqual([[], false]);
    summary.set(null);
    service.toggleCloud(0, false);
    expect([hidden(), service.cloudsAllHidden()]).toEqual([[], false]);
  });
});

describe('UT-1500 DatasetStyleService.setAllClouds は全データセットの点群をまとめて出す・消す', () => {
  it('UT-1500 1〜3', () => {
    const base = summaryS();
    const { service } = make(fakeStorage().storage, { ...base, datasets: base.datasets.map((d) => ({ ...d, points: 10 })) });
    const hidden = () => [...service.hiddenClouds()].sort((a, b) => a - b);
    // 1. まとめて消す
    service.setAllClouds(false);
    expect([hidden(), service.cloudsAllHidden()]).toEqual([[0, 1, 2], true]);
    // 2. まとめて出す(一部だけ消している状態からも)
    service.setAllClouds(true);
    expect(hidden()).toEqual([]);
    service.toggleCloud(1, false);
    service.setAllClouds(true);
    expect(hidden()).toEqual([]);
    // 3. 要約が無ければ何もしない
    const none = make(fakeStorage().storage, null).service;
    none.setAllClouds(false);
    expect([...none.hiddenClouds()]).toEqual([]);
  });
});
