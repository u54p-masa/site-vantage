// 平面図の入力の振り分け(詳細設計 §11.7・機能設計 §10.4.4)。planPointerAction と当たりの判定、PlanInput の配線を状態と入力の値だけで試す。
import { describe, expect, it, vi } from 'vitest';
import { PlanInput, clickCount, planHitTest, planPointerAction, type PlanInputDeps } from '../../../src/renderer/view/plan-input.ts';
import type { PlanView } from '../../../src/renderer/view/plan-camera.ts';
import type { EditorState } from '../../../src/renderer/view/polygon-editor.ts';
import type { Vec2 } from '../../../src/renderer/volume/polygon.ts';

/** 1 px = 1 m、画面の中央がサイトの (0, 0)(画面 200 × 200)。 */
const VIEW: PlanView = { cx: 0, cy: 0, height: 200 };

function input(editor: EditorState, over: Partial<PlanInputDeps> = {}) {
  let state = editor;
  let view = VIEW;
  const calls: string[] = [];
  const deps: PlanInputDeps = {
    frames: { onBeforeRender: () => () => true },
    active: () => true,
    size: () => ({ width: 200, height: 200 }),
    view: () => view,
    setView: (v) => {
      view = v;
      calls.push('pan');
    },
    box: () => null,
    editor: () => state,
    editable: () => true,
    add: (p) => calls.push(`add ${p[0]},${p[1]}`),
    close: () => calls.push('close'),
    select: (i) => calls.push(`select ${i}`),
    dragMove: (k, i) => calls.push(`drag ${k} ${i}`),
    dragEnd: () => calls.push('dragEnd'),
    menu: (i) => calls.push(`menu ${i}`),
    key: (c) => calls.push(`key ${c}`),
    ...over,
  };
  return { p: new PlanInput(deps), calls, set: (s: EditorState) => (state = s) };
}

/** サイト (x, y) の画面の位置。 */
const sx = (x: number): number => 100 + x;
const sy = (y: number): number => 100 - y;
const OPEN: EditorState = { vertices: [[0, 0], [50, 0], [50, 50]] as Vec2[], closed: false, selected: null };
const CLOSED: EditorState = { ...OPEN, closed: true };
const key = (code: string, extra: Partial<KeyboardEvent> = {}) => ({ code, altKey: false, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), target: null, ...extra });

describe('UT-983 置いている間の押す操作の振り分け', () => {
  it('a. 4 px は足し、4.1 px は平行移動', () => {
    const { p, calls } = input(OPEN);
    p.down(sx(-30), sy(-30), 0, false);
    p.move(sx(-30) + 4, sy(-30));
    p.up(sx(-30) + 4, sy(-30), 1);
    expect(calls).toEqual(['add -26,-30']);
    calls.length = 0;
    p.down(sx(-30), sy(-30), 0, false);
    p.move(sx(-30) + 4.1, sy(-30));
    p.up(sx(-30) + 4.1, sy(-30), 1);
    expect(calls).toEqual(['pan']);
  });
  it('b. 始点の印から 8 px は閉じ、8.1 px は足す', () => {
    const { p, calls } = input(OPEN);
    p.down(sx(0) + 8, sy(0), 0, false);
    p.up(sx(0) + 8, sy(0), 1);
    p.down(sx(0) + 8.1, sy(0), 0, false);
    p.up(sx(0) + 8.1, sy(0), 1);
    expect(calls[0]).toBe('close');
    expect(calls[1]).toMatch(/^add 8\.(1|09999)/);
  });
  it('c. ダブルクリックは頂点 3 つなら閉じ、2 つなら閉じない', () => {
    expect(planPointerAction({ phase: 'up', moved: false, clicks: 2, hit: null, closed: false, vertices: 3, editable: true })).toBe('close');
    expect(planPointerAction({ phase: 'up', moved: false, clicks: 2, hit: null, closed: false, vertices: 2, editable: true })).toBe('none');
    expect(clickCount({ t: 0, x: 0, y: 0 }, 400, 2, 2)).toBe(2);
    expect(clickCount({ t: 0, x: 0, y: 0 }, 600, 0, 0)).toBe(1);
    expect(clickCount(null, 0, 0, 0)).toBe(1);
  });
  it('d. Backspace e. Escape は取り消しと捨てる', () => {
    const { p, calls } = input(OPEN);
    expect(p.keydown(key('Backspace'))).toBe(true);
    expect(p.keydown(key('Escape'))).toBe(true);
    expect(calls).toEqual(['key Backspace', 'key Escape']);
  });
  it('f. 右ドラッグ・Shift + 左ドラッグは平行移動', () => {
    expect(planPointerAction({ phase: 'down', button: 2, shift: false, ctrl: false, hit: null, closed: false, editable: true })).toBe('pan');
    expect(planPointerAction({ phase: 'down', button: 0, shift: true, ctrl: false, hit: null, closed: false, editable: true })).toBe('pan');
    const { p, calls } = input(OPEN);
    p.down(10, 10, 2, false);
    p.move(30, 10);
    p.up(30, 10, 1);
    expect(calls).toEqual(['pan']);
  });
  it('頂点が 3 つ未満で始点の印を押しても何もしない', () => {
    const { p, calls } = input({ vertices: [[0, 0], [50, 0]], closed: false, selected: null });
    p.down(sx(0) + 2, sy(0), 0, false);
    p.up(sx(0) + 2, sy(0), 1);
    expect(calls).toEqual([]);
  });
});

describe('UT-984 閉じた後の押す操作の振り分け', () => {
  it('a〜i', () => {
    const { p, calls } = input(CLOSED);
    // a. 頂点から 8 px のクリックは選ぶ。
    p.down(sx(50) + 8, sy(0), 0, false);
    p.up(sx(50) + 8, sy(0), 1);
    // b. 何も無い所のクリックは選択を外す。
    p.down(sx(-60), sy(-60), 0, false);
    p.up(sx(-60), sy(-60), 1);
    // c. 頂点のドラッグ。
    p.down(sx(50), sy(50), 0, false);
    p.move(sx(60), sy(50));
    p.up(sx(60), sy(50), 1);
    // d. 辺の中点の印のドラッグ((25, 0))。
    p.down(sx(25), sy(0), 0, false);
    p.move(sx(25), sy(-10));
    p.up(sx(25), sy(-10), 1);
    // f. 頂点の右クリックはメニュー。
    p.down(sx(0), sy(0), 2, false);
    // h. 何も無い所の左ドラッグは平行移動。
    p.down(sx(-60), sy(-60), 0, false);
    p.move(sx(-40), sy(-60));
    p.up(sx(-40), sy(-60), 1);
    expect(calls).toEqual(['select 1', 'select null', 'drag vertex 2', 'dragEnd', 'drag mid 0', 'dragEnd', 'menu 0', 'pan']);
    // e. Delete・g. Escape はサービスへ渡す(消す・選択を外す)。
    calls.length = 0;
    p.keydown(key('Delete'));
    p.keydown(key('Escape'));
    expect(calls).toEqual(['key Delete', 'key Escape']);
    // i. ダブルクリック(2 回目)は何もしない。
    expect(planPointerAction({ phase: 'up', moved: false, clicks: 2, hit: null, closed: true, vertices: 3, editable: true })).toBe('none');
    expect(planPointerAction({ phase: 'up', moved: false, clicks: 2, hit: { kind: 'vertex', index: 0 }, closed: true, vertices: 3, editable: true })).toBe('none');
  });
});

describe('UT-W523 planPointerAction の当たりの優先の分岐', () => {
  it('a〜d', () => {
    const toScreen = (q: Vec2): [number, number] => [sx(q[0]), sy(q[1])];
    // a. 頂点 (0,0) と辺の中点 (5,0) の両方から 8 px 以内。
    const near: EditorState = { vertices: [[0, 0], [10, 0], [10, 10]], closed: true, selected: null };
    expect(planHitTest(near, toScreen, sx(3), sy(0))).toEqual({ kind: 'vertex', index: 0 });
    // b. 置いている間に始点の印と別の頂点の両方から 8 px 以内は閉じる。
    const open: EditorState = { vertices: [[0, 0], [30, 0], [30, 30], [4, 0.5]], closed: false, selected: null };
    const hit = planHitTest(open, toScreen, sx(2), sy(0));
    expect(hit).toEqual({ kind: 'start' });
    expect(planPointerAction({ phase: 'up', moved: false, clicks: 1, hit, closed: false, vertices: 4, editable: true })).toBe('close');
    // c. 中ボタン d. Ctrl は操作なし。
    expect(planPointerAction({ phase: 'down', button: 1, shift: false, ctrl: false, hit: null, closed: false, editable: true })).toBe('none');
    expect(planPointerAction({ phase: 'down', button: 0, shift: false, ctrl: true, hit: null, closed: false, editable: true })).toBe('none');
  });
});
