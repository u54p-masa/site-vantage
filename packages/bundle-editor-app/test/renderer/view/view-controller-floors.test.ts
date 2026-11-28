// ViewController のフロアセレクタの配線(詳細設計 §4.23・§4.60・§5.12・§5.15。test-unit/app-floors.yml の UT-757・UT-W240、app-floor-names.yml の UT-1315・UT-1316・UT-1318・UT-W341)。
// 絞り込みは shared/floors.ts の floorMarkerPoints で、呼ぶ所は原文で確かめる(ViewController ごと作る試験は view-controller.test.ts と本書の後半)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { floorIndexOf, floorMarkerPoints, type FloorPoint } from '../../../src/shared/floors.ts';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';
import type { SummaryPanorama } from '../../../src/shared/summary.ts';
import { equirectHarness, pano as eqPano, summaryOf as eqSummaryOf } from './equirect-harness.ts';
import { controllerHarness, pano as cloudPano, summaryOf } from './view-harness.ts';

const SRC = (): string => readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/view/view-controller.ts'), 'utf8');
/** メソッドの本体(次のメソッドの始まりまで)。 */
function body(src: string, signature: string): string {
  const start = src.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = src.slice(start + signature.length);
  const next = rest.search(/\n {2}(?:[a-zA-Z#][\w#]*\(|\/\*\*|\/\/ ----)/);
  return next < 0 ? rest : rest.slice(0, next);
}

const F = [{ zMin: 0, zMax: 3 }, { zMin: 3, zMax: 6 }, { zMin: 6, zMax: 9 }];
const p = (key: string, fp: Vec3, extra: Partial<FloorPoint> = {}): FloorPoint => ({ key, footprint: fp, hidden: false, hasNvr: true, floor: floorIndexOf(F, fp[2]), ...extra });

describe('UT-757 ロケーションマーカーは、全階なら移れる全地点(パノラマ表示は markers の応答の全部)、階名を選んでいれば選択の階の地点に絞って出す', () => {
  it('UT-757 a・b 点群表示', () => {
    const list = [p('P0', [0, 0, 2]), p('P1', [0, 0, 1]), p('P2', [5, 0, 4]), p('P3', [6, 0, 4], { hidden: true })];
    expect(new Set(floorMarkerPoints(list, null).map((x) => x.key))).toEqual(new Set(['P0', 'P1', 'P2']));
    expect(new Set(floorMarkerPoints(list, [1]).map((x) => x.key))).toEqual(new Set(['P2']));
  });

  it('UT-757 c・d パノラマ表示と点群表示の配線', () => {
    const src = SRC();
    expect(body(src, '#cloudMarkerPoints(): SummaryPanorama[] {')).toContain('floorMarkerPoints(this.#summary?.panoramas ?? [], this.#deps.floors.selectedFloors())');
    // 点群表示に入るとき・選択が変わったときは絞った地点を出す(遮蔽の設定と高さは #showCloudMarkers。UT-1642)。
    expect(body(src, 'setMode(mode: ViewMode): void {')).toContain('this.#showCloudMarkers();');
    expect(body(src, 'refreshFloor(): void {')).toContain('this.#showCloudMarkers();');
    expect(body(src, '#showCloudMarkers(): void {')).toContain('this.#cloudMarkerPoints()');
    // パノラマ表示: markers の応答を控え、選択の階で絞って depthTest なしで出す。
    expect(body(src, 'async #loadMarkers(pano: SummaryPanorama, signal: AbortSignal): Promise<void> {')).toContain('this.#showPanoMarkers();');
    const shown = body(src, '#showPanoMarkers(): void {');
    expect(shown).toContain('floorMarkerPoints(points, this.#deps.floors.selectedFloors())');
    expect(shown).toContain('this.#showMarkers(shown, false);');
    // #showMarkers は受けた地点をそのまま MarkerLayer.show へ渡す(番号もこの地点から決める。app-dataset-style.yml の UT-849)。
    expect(body(src, '#showMarkers(points: readonly SummaryPanorama[], depthTest: boolean, liftM = 0): void {')).toContain('this.#markers.show(points, depthTest, this.#deps.style.colors(), liftM);');
  });
});

describe('UT-W240 地点の移動はフェードの始めに FloorService へ移動先を知らせ、点群表示から入るときと同じ地点へ戻るときも知らせる', () => {
  it('UT-W240 a〜d 原文', () => {
    const src = SRC();
    const enter = body(src, '#enter(pano: SummaryPanorama, format: PanoFormat');
    // a. フェードの始め(今の地点を移した直後、フェードを始める前)に 1 回
    expect(enter.match(/this\.#deps\.floors\.follow\(/g)).toHaveLength(1);
    const at = enter.indexOf('this.#deps.floors.follow(pano);');
    expect(at).toBeGreaterThan(enter.indexOf('this.#setCurrent(pano);'));
    expect(at).toBeLessThan(enter.indexOf('node.setOpacity(0);'));
    // 追従はパノラマ表示の流れの #enter と、点群表示での移動の #moveInCloud(§5.30 の 2)と、最初の地点へ入る前の切り替えの setMode(§5.30)の 3 か所だけ(最下段の失敗 #failPano では呼ばない)。
    expect(src.match(/floors\.follow\(/g)).toHaveLength(3);
    expect(body(src, '#moveInCloud(key: string): void {')).toContain('this.#deps.floors.follow(pano);');
    expect(body(src, '#failPano(pano: SummaryPanorama')).not.toContain('follow');
    // b. 点群表示から入るときも #enter を通る(setMode('pano') はパノラマ表示の流れ #movePano で入る)。c. 同じ地点への移動も早く返さない。
    expect(body(src, 'setMode(mode: ViewMode): void {')).toContain('this.#movePano(key);');
    const move = body(src, "#movePano(key: string, options: { fade?: boolean } = {}): void {");
    expect(move).not.toMatch(/current\(\)\s*===\s*key|key\s*===\s*.*current\(\)/);
    expect(move).toContain('this.#enter(pano, format, bitmaps, options.fade !== false, fromCloud);');
  });
});

describe('UT-762 ViewController の配線: 点の大きさの変更は共有の uniform を書き換えて描き直すだけ、階の選択ではノードを選び直さない', () => {
  it('UT-762 c・d 原文', () => {
    const src = SRC();
    const size = body(src, 'refreshPointSize(): void {');
    expect(size).toContain('this.#cloud.setPointSize(this.#deps.settings.sizeMode(), this.#deps.settings.pointSize());');
    expect(size).toContain('this.#engine.requestRender();');
    expect(size).not.toContain('#onCloudCameraMoved');
    const floor = body(src, 'refreshFloor(): void {');
    expect(floor).not.toContain('#onCloudCameraMoved');
  });
});

/** 共通の階の位置を持つ地点(footprint は今の地点からの水平の距離を x に置く)。 */
const at = (name: string, floor: number | null, x = 1): SummaryPanorama => ({ ...eqPano(name), floor, position: [x, 0, 1.6], footprint: [x, 0, 0] });
const markerReqs = (h: ReturnType<typeof equirectHarness>) => h.sent.filter((r) => r.op === 'markers');
const prefetches = (h: ReturnType<typeof equirectHarness>) => h.sent.filter((r) => r.op === 'prefetch').map((r) => new Set((r.args as unknown as { panos: readonly string[] }).panos));
/** 今の地点 C と markers の応答の地点を持つ要約を開き、markers の要求まで進める。 */
async function opened(points: readonly SummaryPanorama[], selected: readonly number[] | null = null) {
  const summary = eqSummaryOf([at('C', 0, 0), ...points, at('S', 0, 50), at('T', 0, 60)]);
  const h = equirectHarness({ summary });
  h.selectedFloors.set(selected);
  await h.open();
  await h.settle();
  return h;
}
const k = (...names: string[]): string[] => names.map((n) => `0/${n}`);

describe('UT-1315 パノラマ表示のマーカーは markers の応答を控え、階名を替えても読み取りプロセスへ問わずに絞り直し、控えは移動で捨てて応答までは何も出さない', () => {
  it('UT-1315 a〜f', async () => {
    const h = await opened([at('p', 0), at('q', 1), at('r', 2)]);
    try {
      // a. 全階
      await h.respond(markerReqs(h)[0]!.id, k('p', 'q', 'r'));
      expect(h.shown.at(-1)).toEqual(k('p', 'q', 'r'));
      // b・c. 階名を替えても markers を送らない
      const asked = markerReqs(h).length;
      h.selectedFloors.set([0, 1]);
      h.controller.refreshFloor();
      expect(h.shown.at(-1)).toEqual(k('p', 'q'));
      h.selectedFloors.set([2]);
      h.controller.refreshFloor();
      expect(h.shown.at(-1)).toEqual(k('r'));
      expect(markerReqs(h)).toHaveLength(asked);
      // d. 移動で控えを捨て、応答まで何も出さない
      h.controller.moveTo('0/S');
      await h.settle();
      await h.answer(h.pending().find((r) => r.args.pano === '0/S' && r.args.level === 0)!);
      const shownBefore = h.shown.length;
      h.controller.refreshFloor();
      expect(h.shown).toHaveLength(shownBefore);
      // e. 応答を [2] で絞る
      await h.respond(markerReqs(h).at(-1)!.id, k('p', 'r'));
      expect(h.shown.at(-1)).toEqual(k('r'));
      // f. 応答を待つ間にさらに移ると、先の地点の応答は捨てる
      h.controller.moveTo('0/T');
      await h.settle();
      await h.answer(h.pending().find((r) => r.args.pano === '0/T' && r.args.level === 0)!);
      const waiting = markerReqs(h).at(-1)!;
      h.controller.moveTo('0/C');
      await h.settle();
      await h.answer(h.pending().find((r) => r.args.pano === '0/C' && r.args.level === 0)!);
      const before = h.shown.length;
      await h.respond(waiting.id, k('r'));
      expect(h.shown).toHaveLength(before);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-1316 先読みの対象はマーカーの応答を選択の階で絞った後の地点から決め、階名を替えると選び直す', () => {
  const points = () => [at('p1', 2, 1), at('p2', 2, 2), at('q1', 0, 3), at('q2', 1, 4), at('q3', 0, 5), at('q4', 1, 6), at('q5', 0, 7)];
  const keys = k('p1', 'p2', 'q1', 'q2', 'q3', 'q4', 'q5');
  const allQ = new Set(k('q1', 'q2', 'q3', 'q4'));

  it('UT-1316 a・c', async () => {
    const h = await opened(points());
    try {
      await h.respond(markerReqs(h)[0]!.id, keys);
      expect(prefetches(h).at(-1)).toEqual(new Set(k('p1', 'p2', 'q1', 'q2')));
      h.selectedFloors.set([0, 1]);
      h.controller.refreshFloor();
      expect(prefetches(h).at(-1)).toEqual(allQ);
    } finally {
      h.dispose();
    }
  });
  it('UT-1316 b', async () => {
    const h = await opened(points(), [0, 1]);
    try {
      await h.respond(markerReqs(h)[0]!.id, keys);
      expect(prefetches(h).at(-1)).toEqual(allQ);
    } finally {
      h.dispose();
    }
  });
  it('UT-1316 d', async () => {
    const h = await opened(points(), [3]);
    try {
      await h.respond(markerReqs(h)[0]!.id, keys);
      expect(h.shown.at(-1)).toEqual([]);
      expect(prefetches(h)).toEqual([]);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-1318 点群表示の refreshFloor はマーカーを出し直して描くだけで、ノードを選び直さず、カメラと最後のパノラマの地点を変えない', () => {
  it('UT-1318 1〜3', () => {
    const h = controllerHarness({ summary: summaryOf([cloudPano('P', [0, 0, 1.6], { floor: 0 }), cloudPano('Q', [1, 0, 1.6], { floor: 1 }), cloudPano('R', [2, 0, 4.6], { floor: 2 })]) });
    try {
      h.nav.current.set('P');
      h.nav.lastPano.set('P');
      h.enterCloud({ position: [0, 0, 1.5] });
      const camera = JSON.stringify(h.camera());
      const selects = h.selects.length;
      const renders = h.renders;
      h.floors.selectedFloors.set([0, 1]);
      h.controller.refreshFloor();
      expect(new Set(h.shown.at(-1)!.keys)).toEqual(new Set(['P', 'Q']));
      expect(h.renders).toBe(renders + 1);
      expect(h.selects).toHaveLength(selects);
      expect([JSON.stringify(h.camera()), h.nav.current(), h.nav.lastPano()]).toEqual([camera, 'P', 'P']);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-W341 ViewController の控えの枝: 応答の空・階の無い bundle・markers の失敗で、refreshFloor が例外にならず何も出さない', () => {
  it('UT-W341 a 応答が空', async () => {
    const h = await opened([at('p', 0)], [0]);
    try {
      await h.respond(markerReqs(h)[0]!.id, []);
      h.controller.refreshFloor();
      expect(h.shown.at(-1)).toEqual([]);
    } finally {
      h.dispose();
    }
  });
  it('UT-W341 b 選択の階 null', async () => {
    const h = await opened([at('p', null)]);
    try {
      await h.respond(markerReqs(h)[0]!.id, k('p'));
      h.controller.refreshFloor();
      expect(h.shown.at(-1)).toEqual(k('p'));
    } finally {
      h.dispose();
    }
  });
  it('UT-W341 c markers の失敗', async () => {
    const h = await opened([at('p', 0)]);
    try {
      await h.failRequest(markerReqs(h)[0]!.id);
      h.controller.refreshFloor();
      expect(h.shown).toEqual([]);
    } finally {
      h.dispose();
    }
  });
  it('UT-W341 d 最下段の失敗', async () => {
    const h = equirectHarness({ summary: eqSummaryOf([at('C', 0, 0)]) });
    try {
      h.controller.setSummary(eqSummaryOf([at('C', 0, 0)]));
      await h.settle();
      h.fail(h.pending()[0]!);
      await h.settle();
      h.controller.refreshFloor();
      expect(h.shown).toEqual([]);
    } finally {
      h.dispose();
    }
  });
});
