// renderer/services/floor.service.ts(詳細設計 §4.22・§5.12。test-unit/app-floors.yml の UT-751・UT-753・UT-W243)。
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { FloorService, type FloorDeps } from '../../../src/renderer/services/floor.service.ts';
import type { ViewMode } from '../../../src/renderer/services/navigation.service.ts';
import { floorIndexOf } from '../../../src/shared/floors.ts';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';
import type { BundleSummary, SummaryPanorama } from '../../../src/shared/summary.ts';

const RANGES = [[0, 3], [3, 6], [6, 9]] as const;

function pano(key: string, fp: Vec3, floors: number, extra: Partial<SummaryPanorama> = {}): SummaryPanorama {
  const ranges = RANGES.slice(0, floors).map(([zMin, zMax]) => ({ zMin, zMax }));
  return { key, dataset: 0, index: 0, name: key, position: fp, quaternion: [1, 0, 0, 0], footprint: fp, hidden: false, hasNvr: true, floor: floorIndexOf(ranges, fp[2]), ...extra };
}

function summaryOf(floors: number, panoramas: SummaryPanorama[]): BundleSummary {
  return {
    bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '' },
    datasets: [],
    panoramas,
    floors: RANGES.slice(0, floors).map(([zMin, zMax], i) => ({ id: String(i), name: `F${i + 1}`, zMin, zMax, polygon: [], siteMap: null })),
    warnings: [],
  };
}

function harness(summary: BundleSummary | null, current: string | null = null) {
  const moves: string[] = [];
  const nav = {
    mode: signal<ViewMode>('pano'),
    current: signal<string | null>(current),
    lastPano: signal<string | null>(current),
    moveTo: (key: string) => void moves.push(key),
  } satisfies FloorDeps['nav'];
  const s = signal<BundleSummary | null>(summary);
  return { service: new FloorService({ summary: s, nav }), nav, moves, summary: s };
}

describe('UT-751 選択の既定は階が 2 つ以上なら最初に表示する地点の階で、階が 1 つ以下なら選択肢を出さず選択はいつも全階', () => {
  it('UT-751 a〜e', () => {
    const three = () => summaryOf(3, [pano('H', [0, 0, 1], 3, { hidden: true }), pano('A', [0, 0, 4], 3), pano('C', [0, 0, 7], 3), pano('D', [0, 0, 1], 3)]);
    const a = harness(three());
    expect(a.service.selected()).toBe(1);
    expect(a.service.options()).toHaveLength(4);
    const b = harness(summaryOf(3, [pano('H', [0, 0, 1], 3, { hidden: true }), pano('I', [0, 0, 4], 3, { hidden: true })]));
    expect(b.service.selected()).toBeNull();
    expect(b.service.options()).toHaveLength(4);
    const c = harness(summaryOf(1, [pano('A', [0, 0, 1], 1)]));
    c.service.select(0);
    expect([c.service.options(), c.service.selected(), c.service.displayFloor()]).toEqual([[], null, 0]);
    const d = harness(summaryOf(0, [pano('A', [0, 0, 1], 0)]));
    expect([d.service.options(), d.service.selected(), d.service.displayFloor()]).toEqual([[], null, null]);
    // e. F3 を選んでから同じ形の別の要約を受けると既定へ戻す
    a.service.select(2);
    expect(a.service.selected()).toBe(2);
    a.summary.set(three());
    expect(a.service.selected()).toBe(1);
  });
});

describe('UT-753 パノラマ表示で今の地点と違う階を選ぶとその階の移動先へ moveTo で移り、同じ階・全階・点群表示では移らない', () => {
  const summary = () =>
    summaryOf(3, [
      pano('P', [0, 0, 1], 3),
      pano('H', [0.5, 0, 4], 3, { hidden: true }),
      pano('N', [0.2, 0, 4], 3, { hasNvr: false }),
      pano('A', [3, 4, 5], 3),
      pano('E', [6, 0, 3], 3),
      pano('B', [0, 5, 3], 3),
      pano('G', [0, 0, 7], 3),
    ]);

  it('UT-753 a パノラマ表示で F2', () => {
    const h = harness(summary(), 'P');
    h.service.select(1);
    expect(h.moves).toEqual(['A']);
    h.service.follow({ floor: 1 });
    expect(h.service.selected()).toBe(1);
  });

  it('UT-753 b〜d 移らない', () => {
    const b = harness(summary(), 'P');
    b.service.select(0);
    const c = harness(summary(), 'P');
    c.service.select(null);
    const d = harness(summary(), 'P');
    d.nav.mode.set('cloud');
    d.service.select(1);
    expect([b.moves, c.moves, d.moves]).toEqual([[], [], []]);
    expect([d.nav.current(), d.nav.lastPano(), d.service.selected()]).toEqual(['P', 'P', 1]);
  });
});

describe('UT-W243 FloorService の残りの枝: 要約が無ければ選択も選択肢も表示中の階も無く、点群表示の表示中の階は最後のパノラマの地点の階、今の地点が要約に無ければ移らない', () => {
  it('UT-W243 a〜c', () => {
    // a. 要約なし
    const a = harness(null);
    a.service.select(0);
    expect([a.service.selected(), a.service.options(), a.service.displayFloor()]).toEqual([null, [], null]);
    // b. 全階で、パノラマ表示は今の地点 A(F1)、点群表示は最後のパノラマの地点 B(F2)
    const two = summaryOf(3, [pano('A', [0, 0, 1], 3), pano('B', [0, 0, 4], 3), pano('C', [0, 0, 7], 3)]);
    const b = harness(two, 'A');
    b.nav.lastPano.set('B');
    b.service.select(null);
    expect(b.service.displayFloor()).toBe(0);
    b.nav.mode.set('cloud');
    expect(b.service.displayFloor()).toBe(1);
    b.nav.lastPano.set(null);
    expect(b.service.displayFloor()).toBe(0);
    // c. 今の地点の鍵が要約に無いと、パノラマ表示で階を選んでも移らない
    const c = harness(two, 'X');
    c.service.select(2);
    expect([c.moves, c.service.selected()]).toEqual([[], 2]);
  });
});
