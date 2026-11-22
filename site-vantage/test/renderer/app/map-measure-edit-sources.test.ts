// 2D フロアマップでの計測の編集の配線の原文(詳細設計 §13.21.3・§13.21.4、機能設計 §12.21。単体試験仕様 test-unit/measure-map-edit.yml の UT-9162)。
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

describe('UT-9162 地図はクロップの箱の後・パンの前にギズモ → 点の印の押下を受け、離して保存し、Escape で戻し、ホバーの道具を出す。Viewport が写しと地図の口を配線する', () => {
  it('a. 押下の順(地図の回転 → スペースクリア → クロップの箱 → 計測 → パン)', () => {
    const fm = source('src/renderer/app/floor-map.ts');
    const down = between(fm, '  protected down(e: PointerEvent): void {', '  /** 計測のギズモか点の印の押下なら');
    const order = ['this.#rotateDrag = {', 'this.#beginHideDrag(hideHit, x, y)', 'this.#cropDrag = {', 'this.#beginMeasureDrag(x, y)', 'this.press = { x, y'].map((s) => down.indexOf(s));
    order.forEach((v, i) => expect(v, String(i)).toBeGreaterThanOrEqual(0));
    for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThan(order[i - 1]!);
    const begin = between(fm, '  #beginMeasureDrag(x: number, y: number): boolean {', '  /** クロップの箱のドラッグの移動');
    expect(begin.indexOf('pickMapGizmo(layout, x, y)')).toBeLessThan(begin.indexOf('mapHandleAt(this.#handleTargets()'));
    expect(begin).toContain('this.host()?.measureDown(hit.measurement, hit.index, x, y)');
  });
  it('b. 動かす・離す・Escape・取り消し', () => {
    const fm = source('src/renderer/app/floor-map.ts');
    const move = between(fm, '  protected move(e: PointerEvent): void {', '  protected leave(');
    expect(move).toContain('moveMapGizmoDrag(gd, to, [x, y], CLICK_MOVE_PX)');
    expect(move).toContain('this.host()?.measurePreview(next)');
    expect(move).toContain('this.host()?.measureMove(x, y, to === null ? null : mapDragPoint(md.original, to))');
    const end = between(fm, '  #endMeasureDrag(e: PointerEvent): boolean {', '  #click(x: number, y: number): void {');
    expect(end).toContain('if (g.moved && g.current !== g.start) this.#measure.update(g.current);');
    expect(end).toContain('if (!md.moved && this.#measurePlaceable()) {');
    expect(end).toContain('this.host()?.measureUp(null)');
    const up = between(fm, '  protected up(e: PointerEvent): void {', '  /** 計測のギズモ・点のドラッグを離す');
    expect(up).toContain('if (this.#endMeasureDrag(e)) return;');
    const key = between(fm, '  readonly #onKey = (e: KeyboardEvent): void => {', '  };');
    expect(key).toContain("if (e.key === 'Escape' && (this.#measureDrag !== null || this.#gizmoDrag !== null)) {");
    expect(key).toContain('this.#cancelMeasureDrag();');
    expect(between(fm, '  protected cancelPointer(): void {', '  }')).toContain('this.#cancelMeasureDrag();');
    const cancel = between(fm, '  #cancelMeasureDrag(): void {', '  /** 計測のカーソルの形');
    expect(cancel).toContain('this.host()?.measureCancel();');
    expect(cancel).toContain('this.host()?.measurePreview(null);');
  });
  it('c. 描く: 写しを差し替え、ギズモを計測の上に描き、ホバーの道具を置く。effect は写し・道具・ギズモのホバー・カーソルを追う', () => {
    const fm = source('src/renderer/app/floor-map.ts');
    const dm = between(fm, '  #drawMeasure(', '  #setTools(');
    for (const s of ['withPreview(this.#measure.measurements(), this.#measure.preview())', 'mapGizmoTarget(list, this.#measure.selectedId(), this.#measure.tool() !== null', 'drawMapGizmo(ctx, layout, active)', 'hitMapMeasureLabel(rects, cursor[0], cursor[1])', 'mapToolsAnchor(rects, toolsId)']) expect(dm, s).toContain(s);
    expect(dm.indexOf('drawMapMeasure(ctx, items)')).toBeLessThan(dm.indexOf('drawMapGizmo(ctx, layout, active)'));
    const effects = between(fm, 'this.#measureHover();\n      this.#measure.preview();', 'untracked(() => this.#draw(canvas));');
    for (const s of ['this.#measure.tool();', 'this.#gizmoHover();', 'this.#measureCursor();']) expect(effects, s).toContain(s);
    expect(fm).toContain('data-testid="floor-map-measure-tools"');
    const run = between(fm, '  protected runTool(', '  /** 地図での計測の点のドラッグとギズモのドラッグをやめ');
    for (const s of ['this.#measure.recolor(id)', 'this.#measure.setVisible(id, false)', 'this.#measure.requestRemove(id)']) expect(run, s).toContain(s);
  });
  it('d. Viewport の配線', () => {
    const vp = source('src/renderer/app/viewport.ts');
    for (const s of [
      'measureDown: (m, index, x, y) => this.controller()?.measure?.mapDown(m, index, x, y) ?? false,',
      'measureMove: (x, y, hit) => this.controller()?.measure?.mapMove(x, y, hit),',
      'measureUp: (click) => this.controller()?.measure?.mapUp(click),',
      'measureCancel: () => this.controller()?.measure?.cancel(),',
      'preview: (m) => measure.previewChanged(m),',
    ])
      expect(vp, s).toContain(s);
    const mp = between(vp, '    measurePreview: (m) => {', '    },');
    expect(mp).toContain('this.controller()?.measure?.setPreview(m);');
    expect(mp).toContain('this.measure.previewChanged(m);');
    const giz = between(vp, '  #startMeasureGizmo(engine: ViewEngine, controller: SiteViewController): void {', '  #measureGizmo: MeasureGizmoInput | null = null;');
    expect(giz).toContain('this.measure.previewChanged(x);');
  });
});
