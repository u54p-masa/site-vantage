// 2D フロアマップの計測の配線の原文(詳細設計 §13.17.3・§13.17.4、機能設計 §12.17。単体試験仕様 test-unit/measure-map.yml の UT-9070)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');
const between = (s: string, from: string, to: string): string => {
  const i = s.indexOf(from);
  expect(i, from).toBeGreaterThanOrEqual(0);
  const j = s.indexOf(to, i + from.length);
  expect(j, to).toBeGreaterThan(i);
  return s.slice(i, j);
};

describe('UT-9070 地図は計測を扇の後・クロップの取っ手とスペースクリアの前に描き、クリックは置き → ラベル → POI → 印の順に見て、Viewport が置きと置いている途中を配線する', () => {
  it('a. 描く順と描き直しの合図', () => {
    const fm = source('src/renderer/app/floor-map.ts');
    const draw = between(fm, '  #draw(canvas: HTMLCanvasElement | null): void {', '  /** 計測を描き、');
    const fan = draw.indexOf('drawRing(ctx, x, y, VIEW_MARK_PX');
    const measure = draw.indexOf('this.#drawMeasure(ctx, toScreen, w, h)');
    const crop = draw.indexOf('drawCropHandles(ctx, cropLayout, cropHover)');
    const hide = draw.indexOf('drawHideVolume(ctx, hideLayout, gripStrong)');
    expect(fan).toBeGreaterThan(0);
    expect(measure).toBeGreaterThan(fan);
    expect(crop).toBeGreaterThan(measure);
    expect(hide).toBeGreaterThan(crop);
    const effects = between(fm, 'this.#hideGripHover();\n      this.#measure.measurements();', 'untracked(() => this.#draw(canvas));');
    for (const s of ['this.#measure.selectedId();', 'this.#measure.placing();', 'this.#measurePlaceable();', 'this.#measureHover();', 'this.#settings.settings();']) expect(effects, s).toContain(s);
    const dm = between(fm, '  #drawMeasure(', '  #measurePointAt(');
    for (const s of ['mapMeasures(withPreview(this.#measure.measurements(), this.#measure.preview()), this.map.floors(), this.map.shownFloor())', 'mapMeasureCamera(toScreen, w, h)', 'drawMapMeasure(ctx, items)', 'this.#measureLabels = rects']) expect(dm, s).toContain(s);
  });
  it('b. クリックの順・ダブルクリック・ホバー・カーソル', () => {
    const fm = source('src/renderer/app/floor-map.ts');
    const click = between(fm, '  #click(x: number, y: number): void {', '  protected wheel(');
    const placeable = click.indexOf('if (this.#measurePlaceable()) {');
    const marker = click.indexOf('const marker = this.#hit(x, y);');
    const place = click.indexOf('this.host()?.measureClick(point, x, y, performance.now(), first)');
    const label = click.indexOf("this.#measure.tool() === null ? hitMapMeasureLabel(this.#measureLabels, x, y) : null");
    const pick = click.indexOf("this.#projects.pickClick('measure', label)");
    const poi = click.indexOf('hitMapPoi(this.drawn.pois, x, y)');
    expect(placeable).toBeGreaterThanOrEqual(0);
    expect(marker).toBeGreaterThan(placeable);
    expect(place).toBeGreaterThan(marker);
    expect(label).toBeGreaterThan(place);
    expect(pick).toBeGreaterThan(label);
    expect(poi).toBeGreaterThan(pick);
    const dbl = between(fm, '  protected double(e: MouseEvent): void {', '  protected up(');
    expect(dbl.indexOf('if (this.#measurePlaceable()) {')).toBeLessThan(dbl.indexOf('this.#poi.jump(id)'));
    expect(fm).toContain("this.#measureHover.set(this.#measurePlaceable() ? [x, y] : null);");
    expect(between(fm, '  protected leave(e?: PointerEvent): void {', '  /** ダブルクリック')).toContain('this.#measureHover.set(null);');
    expect(fm).toContain("hit === null ? (this.#measurePlaceable() ? 'crosshair' : '')");
  });
  it('c. Viewport の配線', () => {
    const vp = source('src/renderer/app/viewport.ts');
    expect(vp).toContain('measureClick: (point, x, y, time, onFirst) => this.controller()?.measure?.placeAt(point, x, y, time, onFirst)');
    expect(vp).toContain('placing: (m) => measure.placingChanged(m),');
  });
});
