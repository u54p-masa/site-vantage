// 2D フロアマップのギズモの配線の原文(詳細設計 §71.5、機能設計 §71.5。単体試験仕様 test-unit/map-gizmo.yml の UT-9193)。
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

describe('UT-9193 地図はギズモを最も上に描き、押下は形状編集の次・クロップの箱より先に見て、ドラッグを対象へ写し、Esc・取り消しで押した時へ戻し、口 drawn.gizmos を出す', () => {
  const fm = source('src/renderer/app/floor-map.ts');
  it('a. 描く順(スペースクリアの後)と描き直しの合図(3D モデルの場面・計測の道具・立体を描く道具・載せている部品)', () => {
    const draw = between(fm, '  #draw(canvas: HTMLCanvasElement | null): void {', '  /** 今出すギズモの置き方');
    expect(draw.indexOf('this.#drawGizmos(ctx, (x, y) => applyAffine(toScreen, x, y))')).toBeGreaterThan(draw.indexOf('drawHideVolume(ctx, hideLayout, gripStrong)'));
    const effects = between(fm, 'this.#settings.settings();\n      this.#scene.rows();', 'untracked(() => this.#draw(canvas));');
    for (const s of ['this.#scene.selectedId();', 'this.#scene.mode();', 'this.#scene.space();', 'this.#scene.busyTargets();', 'this.#scene.simultaneousRef();', 'this.#draw3d.active();', 'this.#measure.tool();', 'this.#gizmoHover();']) expect(effects, s).toContain(s);
    const specs = between(fm, '  #gizmoSpecs(', '  /** ギズモを描いて');
    for (const s of ['mapModelGizmoSpec(input)', 'mapHideGizmoSpec(session, m3.gizmoMoveWithRotate)', "measureTool: this.#measure.tool() !== null || this.#draw3d.active()", 'simultaneous: m3.simultaneous']) expect(specs, s).toContain(s);
    expect(specs.indexOf("target: 'model3d'")).toBeLessThan(specs.indexOf("target: 'hide'"));
    const gz = between(fm, '  #drawGizmos(', '  /** 計測を描き、');
    expect(gz).toContain('{ ...drag.spec, origin: g.spec.origin }');
    expect(gz).toContain('this.#gizmos = shown.reverse();');
  });
  it('b. 押下は地図を回すドラッグ → 形状編集 → ギズモ → クロップの箱、移動はスペースクリア → ギズモ → クロップの箱の順', () => {
    const down = between(fm, '  protected down(e: PointerEvent): void {', '  /** クロップの箱のドラッグの移動');
    const order = ['e.button === 2', 'this.#hideHit(x, y)', 'this.#gizmoHit(x, y)', 'this.#cropHit(x, y)'].map((s) => down.indexOf(s));
    expect(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]!))).toBe(true);
    const move = between(fm, '  protected move(e: PointerEvent): void {', '  protected leave(e?: PointerEvent): void {');
    expect(move.indexOf('this.#moveHide(hd, x, y)')).toBeLessThan(move.indexOf('this.#moveGizmo(gd, x, y)'));
    expect(move.indexOf('this.#moveGizmo(gd, x, y)')).toBeLessThan(move.indexOf('this.#moveCrop(d, x, y)'));
    const up = between(fm, '  protected up(e: PointerEvent): void {', '  #click(x: number, y: number): void {');
    expect(up.indexOf('const hd = this.#hideDrag;')).toBeLessThan(up.indexOf('if (this.#gizmoDrag !== null) {'));
    expect(up.indexOf('if (this.#gizmoDrag !== null) {')).toBeLessThan(up.indexOf('const d = this.#cropDrag;'));
  });
  it('c. ドラッグは押した時点の見え方で換算し、スペースクリアは mapDrag を gizmo にして setShape、3D モデルは commit。取り消しは押した時へ戻す', () => {
    const begin = between(fm, '  #beginGizmoDrag(', '  /** ギズモのドラッグの移動');
    expect(begin).toContain('screenToSite(view, px, py, w, h, rotation)');
    expect(begin).toContain("this.#hide.mapDrag.set('gizmo');");
    expect(begin).toContain('start: mapModelSnapshots(targets)');
    const mv = between(fm, '  #moveGizmo(', '  #endGizmoDrag(): void {');
    for (const s of ['mapGizmoTurnedHide(d.start, origin, d.from, to)', 'mapGizmoMovedHide(d.start, dir, d.from, to)', 'this.#hide.setShape(next);', 'mapTurnedModels(d.start, origin, d.from, to)', 'mapMovedModels(d.start, dir, d.from, to)', 'this.#scene.commit(changes);']) expect(mv, s).toContain(s);
    const cancel = between(fm, '  #cancelGizmoDrag(): void {', '  /** signal の変わらない描き直し');
    expect(cancel).toContain('if (d.target === \'hide\') this.#hide.setShape(d.start);');
    expect(cancel).toContain('this.#scene.patchRow(s.id, { working: s.row.working, dirty: s.row.dirty });');
    expect(fm).toContain('this.#hideDrag === null && this.#gizmoDrag === null && this.#cropDrag === null && this.#rotateDrag === null');
    expect(between(fm, '  protected cancelPointer(): void {', '  /** 回すドラッグをやめ')).toContain('this.#cancelGizmoDrag();');
    expect(between(fm, '  ngOnDestroy(): void {', '\n  }\n')).toContain('this.#cancelGizmoDrag();');
  });
  it('d. 口: FloorMapDrawn と FloorMapProbe に gizmos、スペースクリアの mapDrag は gizmo を持つ', () => {
    expect(source('src/renderer/services/floor-map.service.ts')).toContain('readonly gizmos: readonly FloorMapGizmoDrawn[];');
    const probe = /export interface FloorMapProbe \{[\s\S]*?\n\}/.exec(source('src/shared/test-probe.ts'))![0];
    expect(probe).toMatch(/readonly gizmos: readonly \{\s*readonly target: 'model3d' \| 'hide' \| 'measure';/);
    expect(source('src/renderer/services/hide-volume.service.ts')).toContain("readonly mapDrag = signal<'corner' | 'vertex' | 'mid' | 'rotate' | 'inside' | 'gizmo' | null>(null);");
  });
});
