// renderer/services/floor.service.ts(詳細設計 §2.23・§4.60・§5.12。test-unit/app-floors.yml の UT-751・UT-753・UT-W243、app-floor-names.yml の UT-1309〜UT-1313・UT-W340)。
import { createEnvironmentInjector, effect, Injector, provideZonelessChangeDetection, runInInjectionContext, signal, ɵINJECTOR_SCOPE as INJECTOR_SCOPE, type EnvironmentInjector } from '@angular/core';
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
    bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '', kind: 'bundle' },
    datasets: [],
    panoramas,
    floors: RANGES.slice(0, floors).map(([zMin, zMax], i) => ({ id: String(i), name: `F${i + 1}`, building: null, zMin, zMax, polygon: [], siteMap: null })),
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

describe('UT-751 選択の既定は階が 2 つ以上なら最初に表示する地点の階の名前で、階が 1 つ以下なら選択肢を出さず選択はいつも全階', () => {
  it('UT-751 a〜e', () => {
    const three = () => summaryOf(3, [pano('H', [0, 0, 1], 3, { hidden: true }), pano('A', [0, 0, 4], 3), pano('C', [0, 0, 7], 3), pano('D', [0, 0, 1], 3)]);
    const a = harness(three());
    expect(a.service.selected()).toBe('F2');
    expect(a.service.options()).toHaveLength(4);
    const b = harness(summaryOf(3, [pano('H', [0, 0, 1], 3, { hidden: true }), pano('I', [0, 0, 4], 3, { hidden: true })]));
    expect(b.service.selected()).toBeNull();
    expect(b.service.options()).toHaveLength(4);
    const c = harness(summaryOf(1, [pano('A', [0, 0, 1], 1)]));
    c.service.select('F1');
    expect([c.service.options(), c.service.selected(), c.service.displayFloorName(), c.service.displayFloors()]).toEqual([[], null, 'F1', [0]]);
    const d = harness(summaryOf(0, [pano('A', [0, 0, 1], 0)]));
    expect([d.service.options(), d.service.selected(), d.service.displayFloorName(), d.service.displayFloors()]).toEqual([[], null, null, null]);
    // e. F3 を選んでから同じ形の別の要約を受けると既定へ戻す
    a.service.select('F3');
    expect(a.service.selected()).toBe('F3');
    a.summary.set(three());
    expect(a.service.selected()).toBe('F2');
  });
});

describe('UT-753 パノラマ表示で今の地点の階の名前と違う階名を選ぶとその名の階の移動先へ moveTo で移り、同じ名・全階・点群表示では移らない', () => {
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
    h.service.select('F2');
    expect(h.moves).toEqual(['A']);
    h.service.follow({ floor: 1 });
    expect(h.service.selected()).toBe('F2');
  });

  it('UT-753 b〜d 移らない', () => {
    const b = harness(summary(), 'P');
    b.service.select('F1');
    const c = harness(summary(), 'P');
    c.service.select(null);
    const d = harness(summary(), 'P');
    d.nav.mode.set('cloud');
    d.service.select('F2');
    expect([b.moves, c.moves, d.moves]).toEqual([[], [], []]);
    expect([d.nav.current(), d.nav.lastPano(), d.service.selected()]).toEqual(['P', 'P', 'F2']);
  });
});

describe('UT-W243 FloorService の残りの枝: 要約が無ければ選択も選択肢も表示中の階も無く、点群表示の表示中の階名は最後のパノラマの地点の階の名前、今の地点が要約に無ければ移らない', () => {
  it('UT-W243 a〜c', () => {
    // a. 要約なし
    const a = harness(null);
    a.service.select('F1');
    expect([a.service.selected(), a.service.options(), a.service.displayFloorName(), a.service.displayFloors()]).toEqual([null, [], null, null]);
    // b. 全階で、パノラマ表示は今の地点 A(F1)、点群表示は最後のパノラマの地点 B(F2)
    const two = summaryOf(3, [pano('A', [0, 0, 1], 3), pano('B', [0, 0, 4], 3), pano('C', [0, 0, 7], 3)]);
    const b = harness(two, 'A');
    b.nav.lastPano.set('B');
    b.service.select(null);
    const display = () => [b.service.displayFloorName(), b.service.displayFloors()];
    expect(display()).toEqual(['F1', [0]]);
    b.nav.mode.set('cloud');
    expect(display()).toEqual(['F2', [1]]);
    b.nav.lastPano.set(null);
    expect(display()).toEqual(['F1', [0]]);
    // c. 今の地点の鍵が要約に無いと、パノラマ表示で階を選んでも移らない
    const c = harness(two, 'X');
    c.service.select('F3');
    expect([c.moves, c.service.selected()]).toEqual([[], 'F3']);
  });
});

// 共通の階(app-floor-names.yml): A1 1F [0, 3)・B1 1F [0.5, 4)・A2 2F [3, 6)・N '' [6, 9)。位置は A1 0・B1 1・A2 2・N 3。地点の階は直接持たせる。
const COMMON: BundleSummary['floors'] = (
  [['1F', 'A', 0, 3], ['1F', 'B', 0.5, 4], ['2F', 'A', 3, 6], ['', null, 6, 9]] as const
).map(([name, building, zMin, zMax], i) => ({ id: String(i), name, building, zMin, zMax, polygon: [], siteMap: null }));
const at = (key: string, floor: number | null, fp: Vec3 = [0, 0, 0], extra: Partial<SummaryPanorama> = {}): SummaryPanorama => ({ ...pano(key, fp, 0), floor, ...extra });
const common = (panoramas: SummaryPanorama[], floors: BundleSummary['floors'] = COMMON): BundleSummary => ({ ...summaryOf(0, panoramas), floors });
const POINTS = () => [at('a1', 0), at('b1', 1), at('a2', 2), at('n1', 3)];

describe('UT-1309 FloorService の 4 つの signal は、選択の階名・その名の階の配列・表示中の階名・その名の階の配列を返す', () => {
  const read = (s: FloorService) => [s.selected(), s.selectedFloors(), s.displayFloorName(), s.displayFloors()];
  it('UT-1309 a〜e', () => {
    const h = harness(common(POINTS()), 'a1');
    h.nav.mode.set('cloud');
    expect(read(h.service)).toEqual(['1F', [0, 1], '1F', [0, 1]]);
    h.service.select('2F');
    expect(read(h.service)).toEqual(['2F', [2], '2F', [2]]);
    h.service.select('');
    expect(read(h.service)).toEqual(['', [3], '', [3]]);
    h.service.select(null);
    h.nav.lastPano.set('a2');
    expect(read(h.service)).toEqual([null, null, '2F', [2]]);
    h.nav.lastPano.set('n1');
    expect(read(h.service)).toEqual([null, null, '', [3]]);
  });
  it('UT-1309 f・g', () => {
    expect(read(harness(common([at('a', 0)], COMMON.slice(0, 1))).service)).toEqual([null, null, '1F', [0]]);
    expect(read(harness(common([at('a', null)], [])).service)).toEqual([null, null, null, null]);
  });
});

describe('UT-1310 selectedFloors・displayFloors は依存が変わらない間は同じ配列を返し、階名か要約が替わると別の配列になる', () => {
  it('UT-1310 a〜d', () => {
    const h = harness(common(POINTS()), 'a1');
    h.service.select(null);
    h.nav.current.set('a1');
    const a1 = h.service.displayFloors();
    h.nav.current.set('b1');
    const a2 = h.service.displayFloors();
    expect(a2).toBe(a1);
    h.nav.current.set('a2');
    const b = h.service.displayFloors();
    expect(b).toEqual([2]);
    expect(b).not.toBe(a2);
    h.service.select('1F');
    const c1 = h.service.selectedFloors();
    h.service.follow({ floor: 1 });
    const c2 = h.service.selectedFloors();
    h.service.select('1F');
    const c3 = h.service.selectedFloors();
    expect(c2).toBe(c1);
    expect(c3).toBe(c1);
    const before = [h.service.selectedFloors(), h.service.displayFloors()];
    h.summary.set(common(POINTS()));
    const after = [h.service.selectedFloors(), h.service.displayFloors()];
    expect(after).toEqual(before);
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
  });
});

describe('UT-1311 select は options に無い名前と disabled の名前を無視し、選べなかったときは選択も地点も変えない', () => {
  const points = () => [at('a1', 0), at('a2h', 2, [0, 0, 0], { hidden: true })];
  it('UT-1311 a〜d', () => {
    const h = harness(common(points()), 'a1');
    h.service.select('1F');
    h.service.select('3F');
    expect(h.service.selected()).toBe('1F');
    h.service.select('2F');
    expect([h.service.selected(), h.moves]).toEqual(['1F', []]);
    h.nav.mode.set('cloud');
    h.service.select('2F');
    expect([h.service.selected(), h.moves]).toEqual(['2F', []]);
    const d = harness(common([at('a', 0)], COMMON.slice(0, 1)), 'a');
    d.service.select('1F');
    expect(d.service.selected()).toBeNull();
  });
});

describe('UT-1312 追従は移動先の地点の階を階名へ引き、同じ名の別の建物へ移っても選択を変えず、別の名なら合わせる。全階のままなら表示中の階名だけが変わる', () => {
  it('UT-1312 a〜e', async () => {
    const h = harness(common([...POINTS(), at('x', null)]), 'a1');
    const injector = createEnvironmentInjector([{ provide: INJECTOR_SCOPE, useValue: 'root' }, provideZonelessChangeDetection()], Injector.NULL as EnvironmentInjector);
    let runs = 0;
    runInInjectionContext(injector, () =>
      effect(() => {
        h.service.selected();
        runs++;
      }),
    );
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    h.service.select('1F');
    await settle();
    const before = runs;
    const floors = h.service.selectedFloors();
    h.service.follow({ floor: 1 });
    await settle();
    expect([h.service.selected(), runs, h.service.selectedFloors() === floors]).toEqual(['1F', before, true]);
    h.service.follow({ floor: 2 });
    expect([h.service.selected(), h.service.selectedFloors()]).toEqual(['2F', [2]]);
    h.service.follow({ floor: null });
    expect(h.service.selected()).toBe('2F');
    h.service.follow({ floor: 3 });
    expect([h.service.selected(), h.service.selectedFloors()]).toEqual(['', [3]]);
    h.service.select(null);
    h.service.follow({ floor: 2 });
    h.nav.current.set('a2');
    expect([h.service.selected(), h.service.displayFloorName()]).toEqual([null, '2F']);
    injector.destroy();
  });
});

describe('UT-1313 パノラマ表示で階名を選ぶと、今の地点がその名の階にあれば移らず、無ければその名の階すべての移れる地点の最も近いものへ移る', () => {
  const points = () => [at('a1', 0, [9, 0, 0]), at('b1', 1, [2, 0, 0]), at('a2', 2, [0, 0, 3])];
  /** 今の地点 current・選択 from から select(to)。mode は表示。 */
  const run = (current: string, from: string | null, to: string | null, mode: ViewMode = 'pano') => {
    const h = harness(common(points()), current);
    h.nav.mode.set(mode);
    h.service.selected.set(from);
    h.service.select(to);
    return [h.moves, h.service.selected()];
  };
  it('UT-1313 a 別の建物の近い地点へ移る', () => {
    expect(run('a2', null, '1F')).toEqual([['b1'], '1F']);
  });
  it('UT-1313 b〜e 移らない', () => {
    expect(run('b1', null, '1F')).toEqual([[], '1F']);
    expect(run('a1', '2F', '1F')).toEqual([[], '1F']);
    expect(run('a2', null, '1F', 'cloud')).toEqual([[], '1F']);
    expect(run('a2', '1F', null)).toEqual([[], null]);
  });
});

describe('UT-W340 FloorService の残りの枝: 移れる地点が無い階名は点群表示で選んでも移らず、パノラマ表示へ入っても動かず、今の地点の階が null なら移動先を求める', () => {
  const points = () => [at('a1', 0), at('a2h', 2, [0, 0, 0], { hidden: true }), at('x', null)];
  it('UT-W340 a', () => {
    const h = harness(common(points()), 'a1');
    h.nav.mode.set('cloud');
    h.service.select('2F');
    h.nav.mode.set('pano');
    expect([h.moves, h.service.selected()]).toEqual([[], '2F']);
    expect(h.service.options().find((o) => o.name === '2F')?.disabled).toBe(true);
  });
  it('UT-W340 b', () => {
    const h = harness(common(points()), 'x');
    h.service.selected.set(null);
    h.service.select('1F');
    expect(h.moves).toEqual(['a1']);
  });
  it('UT-W340 c', () => {
    const h = harness(common([at('h', 2, [0, 0, 0], { hidden: true })]));
    h.nav.mode.set('cloud');
    expect(h.service.displayFloorName()).toBe('1F');
  });
});
