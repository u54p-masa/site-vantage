// renderer/map/site-map-layer.ts(詳細設計 §4.24・§4.62・§5.16。test-unit/app-sitemap.yml の UT-742・UT-743・UT-W232、app-floor-names.yml の UT-1323〜UT-1325・UT-W342)。
// 描き直しは MapPanel と同じく、site-map-plan.ts で描く対象を決めて中心に近い順に並べ、SiteMapLayer.want に渡すこととする。
import { describe, expect, it } from 'vitest';
import { floorLabel } from '../../../src/shared/floors.ts';
import { SiteMapLayer, type SiteMapLayerDeps, type SiteMapWant } from '../../../src/renderer/map/site-map-layer.ts';
import { byDistance, drawPlan, tilePlacement, visibleTargets } from '../../../src/renderer/map/site-map-plan.ts';
import { applyAffine } from '../../../src/renderer/map/map-model.ts';
import { ReaderRequestError, isAborted } from '../../../src/renderer/services/reader-client.service.ts';
import type { SiteMapTile } from '../../../src/shared/protocol.ts';
import { parseQuadtree, type SiteMapInfo } from '../../../src/shared/site-map.ts';
import type { ProtocolError } from '../../../src/shared/summary.ts';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

interface Call {
  readonly floor: number;
  readonly nodes: readonly number[];
  readonly signal: AbortSignal;
  resolve(tiles: readonly SiteMapTile[]): void;
  reject(error: unknown): void;
}

/** close を数える偽の ImageBitmap。 */
interface FakeBitmap {
  readonly node: number;
  readonly width: number;
  readonly height: number;
  closed: number;
  close(): void;
}

function harness(options: { failDecode?: (node: number) => boolean; floorName?: (floor: number) => string } = {}) {
  const calls: Call[] = [];
  const warnings: ProtocolError[] = [];
  const bitmaps: FakeBitmap[] = [];
  const gaveUp: number[] = [];
  const deps: SiteMapLayerDeps = {
    request: (floor, nodes, signal) =>
      new Promise((resolve, reject) => {
        calls.push({ floor, nodes: [...nodes], signal, resolve, reject });
      }),
    decode: async (png) => {
      const node = Number(Buffer.from(png).toString('ascii').slice('tile-'.length));
      if (options.failDecode?.(node) === true) throw new Error('decode');
      const b: FakeBitmap = { node, width: 256, height: 256, closed: 0, close: () => void b.closed++ };
      bitmaps.push(b);
      return b as unknown as ImageBitmap;
    },
    isAborted,
    changed: () => undefined,
    gaveUp: (floor) => void gaveUp.push(floor),
    floorName: options.floorName ?? ((floor) => (floor === 0 ? '9FL' : `F${floor}`)),
    addWarning: (w) => void warnings.push(w),
  };
  return { layer: new SiteMapLayer(deps), calls, warnings, bitmaps, gaveUp };
}

const tilesOf = (nodes: readonly number[]): SiteMapTile[] => nodes.map((node) => ({ node, png: new Uint8Array(Buffer.from(`tile-${node}`)) }));
const info = (extra: Partial<SiteMapInfo>): SiteMapInfo => ({ offset: [0, 0], orientation: 0, pixelSize: 0.01, depth: 2, quadtree: '610', tileSize: 8, tileSizePx: 256, floorId: '1', nodeCount: 4, ...extra });
const rect = (x0: number, x1: number, y0: number, y1: number): [number, number][] => [[x0, y1], [x1, y1], [x0, y0], [x1, y0]];

describe('UT-742 タイルの要求は、画像も要求中も失敗も無い対象を見えている範囲の中心に近い順に最大 32 ノードずつ、同時に 1 本までの siteMapTiles にまとめる', () => {
  it('UT-742 a〜d', async () => {
    const quadtree = 'F' + 'FFFF' + 'F'.repeat(16);
    const i = info({ depth: 3, quadtree, nodeCount: 85 });
    const T = parseQuadtree(quadtree, 3)!;
    const { layer, calls } = harness();
    const redraw = () => layer.want([{ floor: 0, nodes: byDistance(i, T, visibleTargets(i, T, 3, rect(-10, 10, -10, 10)), [0, 0]) }]);
    const center = (k: number) => applyAffine(tilePlacement(i, T[k]!), 128, 128);
    const dist = (k: number) => Math.hypot(...center(k));
    // a. 1 本・32 ノード・√34 / 2 以内と完全一致・近い順
    redraw();
    expect(calls).toHaveLength(1);
    const first = calls[0]!.nodes;
    expect(first).toHaveLength(32);
    const within = T.flatMap((n, k) => (n.level === 3 && dist(k) <= Math.sqrt(34) / 2 + 1e-9 ? [k] : []));
    expect(new Set(first)).toEqual(new Set(within));
    for (let j = 1; j < first.length; j++) expect(dist(first[j]!)).toBeGreaterThanOrEqual(dist(first[j - 1]!) - 1e-9);
    // b. 応答の前の描き直しは送らない
    redraw();
    expect(calls).toHaveLength(1);
    // c. 1 本目に応答してから描き直すと残りの 32 ノードの 1 本
    calls[0]!.resolve(tilesOf(first));
    await flush();
    redraw();
    expect(calls).toHaveLength(2);
    expect(new Set([...first, ...calls[1]!.nodes]).size).toBe(64);
    // d. 2 本目に応答してから描き直しても何も送らない
    calls[1]!.resolve(tilesOf(calls[1]!.nodes));
    await flush();
    redraw();
    expect(calls).toHaveLength(2);
  });
});

describe('UT-743 siteMapTiles が失敗したらその階のサイト地図を諦めて SITE_MAP_UNREADABLE を 1 回足し、タイルの復号の失敗はそのタイルだけ諦めて階ごとに 1 回だけ TILE_FORMAT で足す', () => {
  const i = info({});
  const T = parseQuadtree('610', 2)!;
  const targets = (level: number) => visibleTargets(i, T, level, rect(-10, 10, -10, 10));

  it('UT-743 a NVR_HASH で諦める', async () => {
    const h = harness();
    h.layer.want([{ floor: 0, nodes: targets(2) }]);
    h.calls[0]!.reject(new ReaderRequestError({ code: 'NVR_HASH', params: { entry: 'x' } }));
    await flush();
    h.layer.want([{ floor: 0, nodes: targets(2) }]);
    h.layer.want([{ floor: 0, nodes: targets(2) }]);
    expect(h.layer.isGivenUp(0)).toBe(true);
    expect(h.gaveUp).toEqual([0]);
    expect(h.warnings).toEqual([{ code: 'SITE_MAP_UNREADABLE', params: { floor: '9FL', code: 'NVR_HASH' } }]);
    expect(h.calls).toHaveLength(1);
  });

  it('UT-743 b ABORTED では諦めない', async () => {
    const h = harness();
    h.layer.want([{ floor: 0, nodes: targets(2) }]);
    h.calls[0]!.reject(new ReaderRequestError({ code: 'ABORTED', params: {} }));
    await flush();
    expect(h.calls).toHaveLength(1);
    h.layer.want([{ floor: 0, nodes: targets(2) }]);
    expect([h.layer.isGivenUp(0), h.warnings, h.calls.length]).toEqual([false, [], 2]);
    expect(h.calls[1]!.nodes).toEqual(h.calls[0]!.nodes);
  });

  it('UT-743 c タイルの復号の失敗', async () => {
    const h = harness({ failDecode: (n) => n === 3 || n === 2 });
    h.layer.want([{ floor: 0, nodes: targets(0) }]);
    h.calls[0]!.resolve(tilesOf(h.calls[0]!.nodes));
    await flush();
    h.layer.want([{ floor: 0, nodes: targets(2) }]);
    h.calls[1]!.resolve(tilesOf(h.calls[1]!.nodes));
    await flush();
    h.layer.want([{ floor: 0, nodes: targets(2) }]);
    expect(h.calls).toHaveLength(2);
    expect(h.warnings).toEqual([{ code: 'SITE_MAP_UNREADABLE', params: { floor: '9FL', code: 'TILE_FORMAT' } }]);
    expect(h.layer.isGivenUp(0)).toBe(false);
    const plan = drawPlan(T, [3, 2], (k) => h.layer.has(0, k)).map((d) => [d.target, d.source, d.u * 256, d.v * 256, d.size * 256]);
    expect(plan).toEqual([[3, 0, 128, 0, 64], [2, 0, 0, 128, 128]]);
  });
});

describe('UT-W232 SiteMapLayer は ImageBitmap を最近に使った 256 枚まで持って追い出すときに close し、走っている要求の階が want の配列から外れたら取り消す', () => {
  it('UT-W232 a・c', async () => {
    const h = harness();
    const nodes = Array.from({ length: 257 }, (_, k) => k);
    h.layer.want([{ floor: 0, nodes: nodes }]);
    while (h.bitmaps.length < 257) {
      const call = h.calls[h.calls.length - 1]!;
      call.resolve(tilesOf(call.nodes));
      await flush();
    }
    const closed = h.bitmaps.filter((b) => b.closed > 0);
    expect(closed.map((b) => [b.node, b.closed])).toEqual([[0, 1]]);
    // 追い出した最初のノードは持っていないので、描き直しの対象にすると求め直す(続きの要求に入っていればそれで足りる)。
    h.layer.want([{ floor: 0, nodes: [0] }]);
    expect(h.layer.has(0, 0)).toBe(false);
    expect(h.calls[h.calls.length - 1]!.nodes).toEqual([0]);
    h.layer.clear();
    expect(h.bitmaps.slice(1).every((b) => b.closed === 1)).toBe(true);
    expect(h.bitmaps.slice(1)).toHaveLength(256);
  });

  it('UT-W232 b F2 だけの組で want を呼ぶと F1 の要求を取り消す', () => {
    const h = harness();
    h.layer.want([{ floor: 0, nodes: [0, 1] }]);
    expect(h.calls[0]!.signal.aborted).toBe(false);
    h.layer.want([{ floor: 1, nodes: [0, 1] }]);
    expect(h.calls[0]!.signal.aborted).toBe(true);
    expect(h.calls.map((c) => c.floor)).toEqual([0, 1]);
  });
});

const range = (n: number): number[] => Array.from({ length: n }, (_, k) => k);
const hash = (): ReaderRequestError => new ReaderRequestError({ code: 'NVR_HASH', params: { entry: 'x' } });

describe('UT-1323 SiteMapLayer.want は複数の階の組を受け、要求は全階で同時に 1 本、次は前に求めた階の次の階から足りないノードのある最初の階', () => {
  it('UT-1323 a〜c', async () => {
    const { layer, calls } = harness();
    const wants: SiteMapWant[] = [{ floor: 0, nodes: range(40) }, { floor: 1, nodes: range(1) }, { floor: 2, nodes: range(33) }];
    layer.want(wants);
    expect(calls.map((c) => [c.floor, c.nodes.length])).toEqual([[0, 32]]);
    layer.want(wants);
    expect(calls).toHaveLength(1);
    for (let i = 0; i < calls.length; i++) {
      calls[i]!.resolve(tilesOf(calls[i]!.nodes));
      await flush();
      layer.want(wants);
    }
    expect(calls.map((c) => [c.floor, c.nodes.length])).toEqual([[0, 32], [1, 1], [2, 32], [0, 8], [2, 1]]);
  });

  it('UT-1323 d 前に求めた階が配列から外れたら配列の先頭から始める', async () => {
    const { layer, calls } = harness();
    layer.want([{ floor: 0, nodes: [0] }, { floor: 1, nodes: [0] }, { floor: 2, nodes: [0, 1] }]);
    layer.want([{ floor: 0, nodes: [0] }, { floor: 2, nodes: [0, 1] }]);
    calls[0]!.resolve(tilesOf(calls[0]!.nodes));
    await flush();
    // 前に求めた階 0 の次は 2。
    expect(calls.map((c) => c.floor)).toEqual([0, 2]);
    // 階 2 を外すと、次は配列の先頭の階 3 から(階 2 の次の位置を探さない)。
    layer.want([{ floor: 3, nodes: [0] }, { floor: 4, nodes: [0] }]);
    expect(calls[1]!.signal.aborted).toBe(true);
    expect(calls.map((c) => c.floor)).toEqual([0, 2, 3]);
  });
});

describe('UT-1324 want は走っている要求の階が配列に無ければ取り消し、あれば残し、空なら何も求めず、諦めた階を配列から除く', () => {
  const two: SiteMapWant[] = [{ floor: 0, nodes: [0] }, { floor: 1, nodes: [0] }];
  it('UT-1324 a・b', () => {
    const { layer, calls } = harness();
    layer.want([{ floor: 0, nodes: [0] }]);
    layer.want(two);
    expect([calls.length, calls[0]!.signal.aborted]).toEqual([1, false]);
    layer.want([{ floor: 1, nodes: [0] }]);
    expect(calls[0]!.signal.aborted).toBe(true);
    expect(calls.map((c) => c.floor)).toEqual([0, 1]);
  });
  it('UT-1324 c 新しい層で空', () => {
    const { layer, calls } = harness();
    layer.want([]);
    expect(calls).toEqual([]);
  });
  it('UT-1324 d 諦めた階を除く', async () => {
    const { layer, calls } = harness();
    layer.want([{ floor: 0, nodes: [0] }]);
    calls[0]!.reject(hash());
    await flush();
    layer.want(two);
    expect(calls.map((c) => c.floor)).toEqual([0, 1]);
  });
  it('UT-1324 e 応答待ちのまま空', () => {
    const { layer, calls } = harness();
    layer.want([{ floor: 0, nodes: [0] }]);
    layer.want([]);
    expect([calls.length, calls[0]!.signal.aborted]).toEqual([1, true]);
  });
});

describe('UT-1325 鍵と失敗の控え・諦めと警告は階ごとで、警告の表示名は floorLabel、ImageBitmap の上限 256 枚は階をまたいで共有する', () => {
  const FLOORS = [{ name: '1F', building: 'B1' }, { name: '1F', building: 'B2' }];
  const floorName = (floor: number): string => floorLabel(FLOORS[floor]!);
  const both: SiteMapWant[] = [{ floor: 0, nodes: [5] }, { floor: 1, nodes: [5] }];

  it('UT-1325 a 同じノードの番号を別に持ち、片方の失敗で他方を求め直さない', async () => {
    let decoded = 0;
    const { layer, calls } = harness({ floorName, failDecode: () => decoded++ === 0 });
    layer.want(both);
    for (let i = 0; i < 2; i++) {
      calls[i]!.resolve(tilesOf([5]));
      await flush();
    }
    layer.want(both);
    expect(calls.map((c) => c.floor)).toEqual([0, 1]);
    expect([layer.has(0, 5), layer.has(1, 5)]).toEqual([false, true]);
  });

  it('UT-1325 b 諦めは階ごと', async () => {
    const { layer, calls, warnings } = harness({ floorName });
    layer.want(both);
    calls[0]!.reject(hash());
    await flush();
    expect(warnings).toEqual([{ code: 'SITE_MAP_UNREADABLE', params: { floor: 'B1 / 1F', code: 'NVR_HASH' } }]);
    expect([layer.isGivenUp(0), layer.isGivenUp(1)]).toEqual([true, false]);
  });

  it('UT-1325 c 復号の失敗の警告は 1 階 1 回', async () => {
    const { layer, calls, warnings } = harness({ floorName, failDecode: () => true });
    layer.want([{ floor: 1, nodes: [0, 1] }]);
    calls[0]!.resolve(tilesOf([0, 1]));
    await flush();
    expect(warnings).toEqual([{ code: 'SITE_MAP_UNREADABLE', params: { floor: 'B2 / 1F', code: 'TILE_FORMAT' } }]);
  });

  it('UT-1325 d 上限は階をまたぐ', async () => {
    const { layer, calls, bitmaps } = harness({ floorName });
    const wants: SiteMapWant[] = [{ floor: 0, nodes: range(200) }, { floor: 1, nodes: range(57) }];
    layer.want(wants);
    for (let i = 0; i < calls.length; i++) {
      calls[i]!.resolve(tilesOf(calls[i]!.nodes));
      await flush();
      layer.want(wants.filter((w) => !range(w.nodes.length).every((k) => layer.has(w.floor, k))));
      if (bitmaps.length >= 257) break;
    }
    expect(bitmaps).toHaveLength(257);
    expect(bitmaps.filter((b) => b.closed > 0)).toEqual([bitmaps[0]]);
    expect(layer.has(0, 0)).toBe(false);
  });
});

describe('UT-W342 SiteMapLayer の回し方の枝: 足りないノードのある階が無ければ送らず、1 階だけなら同じ階を続けて求め、諦めた階を飛ばす', () => {
  it('UT-W342 a 足りない階が無い', async () => {
    const { layer, calls } = harness();
    const wants: SiteMapWant[] = [{ floor: 0, nodes: [0] }, { floor: 1, nodes: [0] }];
    layer.want(wants);
    for (let i = 0; i < 2; i++) {
      calls[i]!.resolve(tilesOf(calls[i]!.nodes));
      await flush();
    }
    layer.want(wants);
    expect(calls).toHaveLength(2);
  });
  it('UT-W342 b 1 階だけ', async () => {
    const { layer, calls } = harness();
    const wants: SiteMapWant[] = [{ floor: 0, nodes: range(40) }];
    layer.want(wants);
    calls[0]!.resolve(tilesOf(calls[0]!.nodes));
    await flush();
    layer.want(wants);
    calls[1]!.resolve(tilesOf(calls[1]!.nodes));
    await flush();
    layer.want(wants);
    expect(calls.map((c) => [c.floor, c.nodes.length])).toEqual([[0, 32], [0, 8]]);
  });
  it('UT-W342 c 諦めた階を飛ばす', async () => {
    const { layer, calls } = harness();
    layer.want([{ floor: 1, nodes: [0] }]);
    calls[0]!.reject(hash());
    await flush();
    const wants: SiteMapWant[] = [0, 1, 2].map((floor) => ({ floor, nodes: [0] }));
    layer.want(wants);
    for (let i = 1; i < calls.length; i++) {
      calls[i]!.resolve(tilesOf(calls[i]!.nodes));
      await flush();
      layer.want(wants);
    }
    expect(calls.slice(1).map((c) => c.floor)).toEqual([0, 2]);
  });
});

describe('UT-2050 要求の有無が変わったときだけ busy を知らせる', () => {
  const setup = () => {
    const events: boolean[] = [];
    let resolve: (tiles: readonly SiteMapTile[]) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const layer = new SiteMapLayer({
      request: () =>
        new Promise((res, rej) => {
          resolve = res;
          reject = rej;
        }),
      decode: async () => ({ close: () => undefined }) as unknown as ImageBitmap,
      isAborted,
      changed: () => undefined,
      busy: (busy) => events.push(busy),
      gaveUp: () => undefined,
      floorName: String,
      addWarning: () => undefined,
    });
    return { events, layer, resolve: () => resolve([]), reject: () => reject(new Error('x')) };
  };

  it('UT-2050 a. 要求を出すと true、応答で続きが無ければ false(同じ値は知らせない)', async () => {
    const h = setup();
    h.layer.want([{ floor: 0, nodes: [1] }]);
    h.layer.want([{ floor: 0, nodes: [1] }]);
    expect(h.events).toEqual([true]);
    h.resolve();
    await flush();
    // 空の応答の後はノードが残るので続きを求める。true のまま。
    expect(h.events).toEqual([true]);
    h.layer.clear();
    expect(h.events).toEqual([true, false]);
  });

  it('UT-2050 b. 失敗で諦めると false', async () => {
    const h = setup();
    h.layer.want([{ floor: 0, nodes: [1] }]);
    h.reject();
    await flush();
    expect(h.events).toEqual([true, false]);
  });

  it('UT-2050 c. 別の階へ移って取り消しても、新しい要求が続けば true のまま', () => {
    const h = setup();
    h.layer.want([{ floor: 0, nodes: [1] }]);
    h.layer.want([{ floor: 1, nodes: [1] }]);
    expect(h.events).toEqual([true]);
  });
});
