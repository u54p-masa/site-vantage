// ViewController のフロアセレクタの配線(詳細設計 §4.23・§5.12・§5.14。test-unit/app-floors.yml の UT-757・UT-W240)。
// 絞り込みは shared/floors.ts の cloudMarkerPoints で、呼ぶ所は原文で確かめる(ViewController ごと作る試験は view-controller.test.ts)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cloudMarkerPoints, floorIndexOf, type FloorPoint } from '../../../src/shared/floors.ts';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';

const SRC = (): string => readFileSync(join(process.cwd(), 'packages/app/src/renderer/view/view-controller.ts'), 'utf8');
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

describe('UT-757 点群表示のロケーションマーカーは、全階なら移れる全地点、1 つの階ならその階の地点に出し、パノラマ表示のマーカーは階で絞らない', () => {
  it('UT-757 a・b 点群表示', () => {
    const list = [p('P0', [0, 0, 2]), p('P1', [0, 0, 1]), p('P2', [5, 0, 4]), p('P3', [6, 0, 4], { hidden: true })];
    expect(new Set(cloudMarkerPoints(list, null).map((x) => x.key))).toEqual(new Set(['P0', 'P1', 'P2']));
    expect(new Set(cloudMarkerPoints(list, 1).map((x) => x.key))).toEqual(new Set(['P2']));
  });

  it('UT-757 c ViewController は点群表示でだけ絞り、パノラマ表示は markers の応答をそのまま渡す', () => {
    const src = SRC();
    expect(body(src, '#cloudMarkerPoints(): SummaryPanorama[] {')).toContain('cloudMarkerPoints(this.#summary?.panoramas ?? [], this.#deps.floors.selected())');
    // 点群表示に入るとき・選択が変わったときは絞った地点を depthTest 付きで出す。
    expect(body(src, 'setMode(mode: ViewMode): void {')).toContain('this.#showMarkers(this.#cloudMarkerPoints(), true);');
    expect(body(src, 'refreshFloor(): void {')).toContain('this.#showMarkers(this.#cloudMarkerPoints(), true);');
    // パノラマ表示: markers の応答の鍵だけから地点を引き、階では絞らない。
    const load = body(src, 'async #loadMarkers(pano: SummaryPanorama, signal: AbortSignal): Promise<void> {');
    expect(load).toContain('const points = keys.map((k) => this.#byKey.get(k)).filter((p): p is SummaryPanorama => p !== undefined);');
    expect(load).toContain('this.#showMarkers(points, false);');
    expect(load).not.toMatch(/floor/);
    // #showMarkers は受けた地点をそのまま MarkerLayer.show へ渡す(番号もこの地点から決める。app-dataset-style.yml の UT-849)。
    expect(body(src, '#showMarkers(points: readonly SummaryPanorama[], depthTest: boolean): void {')).toContain('this.#markers.show(points, depthTest, this.#deps.style.colors());');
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
    // 追従はパノラマ表示の流れの #enter と、点群表示での移動の #moveInCloud(§5.30 の 2)の 2 か所だけ(最下段の失敗 #failPano では呼ばない)。
    expect(src.match(/floors\.follow\(/g)).toHaveLength(2);
    expect(body(src, '#moveInCloud(key: string): void {')).toContain('this.#deps.floors.follow(pano);');
    expect(body(src, '#failPano(pano: SummaryPanorama')).not.toContain('follow');
    // b. 点群表示から入るときも #enter を通る(setMode('pano') はパノラマ表示の流れ #movePano で入る)。c. 同じ地点への移動も早く返さない。
    expect(body(src, 'setMode(mode: ViewMode): void {')).toContain('this.#movePano(key);');
    const move = body(src, "#movePano(key: string, options: { fade?: boolean } = {}): void {");
    expect(move).not.toMatch(/current\(\)\s*===\s*key|key\s*===\s*.*current\(\)/);
    expect(move).toContain('this.#enter(pano, format, bitmaps, options.fade !== false, fromCloud);');
  });
});

describe('UT-762 ViewController の配線: 点の大きさの変更は共有の uniform を書き換えて描き直すだけ、階の選択は範囲を渡して選び直す', () => {
  it('UT-762 c・d 原文', () => {
    const src = SRC();
    const size = body(src, 'refreshPointSize(): void {');
    expect(size).toContain('this.#cloud.setPointSize(this.#deps.settings.sizeMode(), this.#deps.settings.pointSize());');
    expect(size).toContain('this.#engine.requestRender();');
    expect(size).not.toContain('#onCloudCameraMoved');
    const floor = body(src, 'refreshFloor(): void {');
    expect(floor).toContain('this.#cloud.setClip(this.#floorClip());');
    expect(floor).toContain('this.#onCloudCameraMoved(true);');
  });
});
