// 平面図の入力(詳細設計 §11.7・機能設計 §10.4.3・§10.4.4)。押した位置・動いた量・ボタン・修飾キー・クリックの回数・当たり・編集の状態から
// 操作を 1 つに決める純関数 planPointerAction と当たりの判定 planHitTest を持ち、PlanInput は DOM の配線だけを持つ。
import type { Box3 } from '../../shared/node-box.ts';
import type { Vec2 } from '../volume/polygon.ts';
import { PLAN_DRAG_PX, PLAN_HIT_PX } from '../volume/volume-constants.ts';
import { focusKind, keyAccepted } from './cloud-gesture.ts';
import { panPlan, planKeyMove, planToScreen, screenToPlan, zoomPlan, type PlanView } from './plan-camera.ts';
import { edgeMidpoints, type EditorState } from './polygon-editor.ts';
import type { ViewEngine } from './view-engine.ts';

/** 押した位置の当たり(頂点・辺の中点の印・始点の印)。 */
export type PlanHit = { readonly kind: 'vertex'; readonly index: number } | { readonly kind: 'mid'; readonly index: number } | { readonly kind: 'start' } | null;

export type PlanPointerInput =
  | {
      readonly phase: 'down';
      readonly button: number;
      readonly shift: boolean;
      /** Ctrl(Mac は Command)を押しているか。割り当てない。 */
      readonly ctrl: boolean;
      readonly hit: PlanHit;
      readonly closed: boolean;
      /** 計算中は条件とポリゴンを変えられない。 */
      readonly editable: boolean;
    }
  | {
      readonly phase: 'up';
      /** 押してから 4 px より動いたか。 */
      readonly moved: boolean;
      /** クリックの回数(PointerEvent.detail)。 */
      readonly clicks: number;
      readonly hit: PlanHit;
      readonly closed: boolean;
      readonly vertices: number;
      readonly editable: boolean;
    };

/** down は押した時点の扱い(pending はクリックか平行移動か未定)、up は離した時点の扱い(pending を離したとき)。 */
export type PlanPointerAction = 'none' | 'pan' | 'pending' | 'dragVertex' | 'dragMid' | 'menu' | 'add' | 'close' | 'select' | 'deselect';

export function planPointerAction(i: PlanPointerInput): PlanPointerAction {
  if (i.phase === 'down') {
    if (i.ctrl) return 'none';
    if (i.button === 2) return i.editable && i.closed && i.hit?.kind === 'vertex' ? 'menu' : 'pan';
    if (i.button !== 0) return 'none';
    if (i.shift) return 'pan';
    if (i.editable && i.closed && i.hit?.kind === 'vertex') return 'dragVertex';
    if (i.editable && i.closed && i.hit?.kind === 'mid') return 'dragMid';
    return 'pending';
  }
  // 4 px より動いたらドラッグ(平行移動)で、頂点を置かない。
  if (i.moved) return 'none';
  if (!i.editable) return 'none';
  if (!i.closed) {
    // ダブルクリックの 2 回目と始点の印のクリックで閉じる。1 回目で置いた頂点はそのまま残る。
    // 頂点が 3 つ未満で始点の印を押したときは閉じず、頂点も足さない。
    if (i.hit?.kind === 'start') return i.vertices >= 3 ? 'close' : 'none';
    if (i.clicks >= 2) return i.vertices >= 3 ? 'close' : 'none';
    return 'add';
  }
  // 閉じた後のダブルクリックは操作を持たない(1 回目のクリックの選択はそのまま)。
  if (i.clicks >= 2) return 'none';
  return i.hit?.kind === 'vertex' ? 'select' : 'deselect';
}

/** 当たりの判定(画面の px で 8 px 以内。頂点 → 辺の中点の印 → 始点の印の順)。 */
export function planHitTest(editor: EditorState, toScreen: (p: Vec2) => readonly [number, number], x: number, y: number, radius = PLAN_HIT_PX): PlanHit {
  const near = (p: Vec2): number => {
    const [sx, sy] = toScreen(p);
    return Math.hypot(sx - x, sy - y);
  };
  if (!editor.closed) {
    const first = editor.vertices[0];
    return first !== undefined && near(first) <= radius ? { kind: 'start' } : null;
  }
  let best: PlanHit = null;
  let bestD = radius;
  editor.vertices.forEach((v, index) => {
    const d = near(v);
    if (d <= bestD) {
      best = { kind: 'vertex', index };
      bestD = d;
    }
  });
  if (best !== null) return best;
  edgeMidpoints(editor).forEach((m, index) => {
    const d = near(m);
    if (d <= bestD) {
      best = { kind: 'mid', index };
      bestD = d;
    }
  });
  return best;
}

export interface PlanInputDeps {
  readonly frames: Pick<ViewEngine, 'onBeforeRender'>;
  /** 平面図を表示していて入力を受けるか(ダイアログの間は偽)。 */
  active(): boolean;
  size(): { readonly width: number; readonly height: number };
  view(): PlanView | null;
  setView(view: PlanView): void;
  box(): Box3 | null;
  editor(): EditorState;
  /** 計算中でないか。 */
  editable(): boolean;
  add(p: Vec2): void;
  close(): void;
  select(index: number | null): void;
  /** 頂点か辺の中点の印のドラッグ(index は頂点か辺の番号)。 */
  dragMove(kind: 'vertex' | 'mid', index: number, p: Vec2): void;
  dragEnd(): void;
  /** 頂点の右クリックのメニュー。 */
  menu(index: number, x: number, y: number): void;
  key(code: 'Backspace' | 'Delete' | 'Escape'): void;
}

interface Press {
  readonly action: PlanPointerAction;
  readonly x: number;
  readonly y: number;
  readonly hit: PlanHit;
  moved: boolean;
  last: [number, number];
}

const PLAN_MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];
/** ダブルクリックとみなす間隔(ms)。PointerEvent の detail は 0 なので、離した時刻と位置から数える。 */
export const DOUBLE_CLICK_MS = 500;

/** クリックの回数: 前のクリックから DOUBLE_CLICK_MS 以内かつ 4 px 以内なら 2。 */
export function clickCount(prev: { readonly t: number; readonly x: number; readonly y: number } | null, t: number, x: number, y: number): number {
  return prev !== null && t - prev.t <= DOUBLE_CLICK_MS && Math.hypot(x - prev.x, y - prev.y) <= PLAN_DRAG_PX ? 2 : 1;
}

export class PlanInput {
  readonly #deps: PlanInputDeps;
  #press: Press | null = null;
  readonly #keys = new Set<string>();
  #keysRunning = false;

  constructor(deps: PlanInputDeps) {
    this.#deps = deps;
  }

  #toScreen = (p: Vec2): [number, number] => {
    const v = this.#deps.view();
    const { width, height } = this.#deps.size();
    return v === null ? [Number.NaN, Number.NaN] : planToScreen(v, p[0], p[1], width, height);
  };

  #toSite(x: number, y: number): Vec2 | null {
    const v = this.#deps.view();
    const { width, height } = this.#deps.size();
    return v === null ? null : screenToPlan(v, x, y, width, height);
  }

  down(x: number, y: number, button: number, shift: boolean, ctrl = false): void {
    if (!this.#deps.active() || this.#deps.view() === null) return;
    const editor = this.#deps.editor();
    const hit = planHitTest(editor, this.#toScreen, x, y);
    const action = planPointerAction({ phase: 'down', button, shift, ctrl, hit, closed: editor.closed, editable: this.#deps.editable() });
    if (action === 'none') return;
    if (action === 'menu' && hit?.kind === 'vertex') {
      this.#deps.menu(hit.index, x, y);
      return;
    }
    this.#press = { action, x, y, hit, moved: false, last: [x, y] };
  }

  move(x: number, y: number): void {
    const p = this.#press;
    if (p === null) return;
    if (!p.moved && Math.hypot(x - p.x, y - p.y) > PLAN_DRAG_PX) p.moved = true;
    if (!p.moved) return;
    if (p.action === 'pan' || p.action === 'pending') {
      const v = this.#deps.view();
      if (v !== null) this.#deps.setView(panPlan(v, x - p.last[0], y - p.last[1], this.#deps.size().height));
    } else if ((p.action === 'dragVertex' || p.action === 'dragMid') && p.hit !== null && p.hit.kind !== 'start') {
      const site = this.#toSite(x, y);
      if (site !== null) this.#deps.dragMove(p.action === 'dragVertex' ? 'vertex' : 'mid', p.hit.index, site);
    }
    p.last = [x, y];
  }

  up(x: number, y: number, clicks: number): void {
    const p = this.#press;
    this.#press = null;
    if (p === null) return;
    if (p.action === 'dragVertex' || p.action === 'dragMid') {
      if (p.moved) this.#deps.dragEnd();
      else if (p.hit?.kind === 'vertex') this.#deps.select(p.hit.index);
      return;
    }
    if (p.action !== 'pending') return;
    const editor = this.#deps.editor();
    const action = planPointerAction({ phase: 'up', moved: p.moved, clicks, hit: p.hit, closed: editor.closed, vertices: editor.vertices.length, editable: this.#deps.editable() });
    if (action === 'add') {
      const site = this.#toSite(x, y);
      if (site !== null) this.#deps.add(site);
    } else if (action === 'close') this.#deps.close();
    else if (action === 'select' && p.hit?.kind === 'vertex') this.#deps.select(p.hit.index);
    else if (action === 'deselect') this.#deps.select(null);
  }

  cancel(): void {
    const p = this.#press;
    this.#press = null;
    if (p !== null && p.moved && (p.action === 'dragVertex' || p.action === 'dragMid')) this.#deps.dragEnd();
  }

  wheel(x: number, y: number, deltaY: number): void {
    const v = this.#deps.view();
    if (!this.#deps.active() || v === null) return;
    const { width, height } = this.#deps.size();
    this.#deps.setView(zoomPlan(v, x, y, deltaY, width, height, this.#deps.box()));
  }

  /** keydown。受けたら真(既定の動作は止めた)。 */
  keydown(e: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'preventDefault'> & { readonly target: unknown }): boolean {
    const el = e.target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown } | null;
    const focus = focusKind(el !== null && typeof el === 'object' && typeof el.tagName === 'string' ? { tagName: el.tagName, type: typeof el.type === 'string' ? el.type : undefined, isContentEditable: el.isContentEditable === true } : null);
    if (!keyAccepted({ active: this.#deps.active() && this.#deps.view() !== null, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, focus })) return false;
    if (e.code === 'Backspace' || e.code === 'Delete' || e.code === 'Escape') {
      e.preventDefault();
      this.#deps.key(e.code);
      return true;
    }
    if (!PLAN_MOVE_KEYS.includes(e.code)) return false;
    e.preventDefault();
    this.#keys.add(e.code);
    this.#runKeys();
    return true;
  }

  keyup(code: string): void {
    this.#keys.delete(code);
  }

  blur(): void {
    this.#keys.clear();
  }

  #runKeys(): void {
    if (this.#keysRunning) return;
    this.#keysRunning = true;
    let last = performance.now();
    this.#deps.frames.onBeforeRender((now) => {
      const v = this.#deps.view();
      if (this.#keys.size === 0 || v === null || !this.#deps.active()) {
        this.#keysRunning = false;
        this.#keys.clear();
        return false;
      }
      const dt = now - last;
      last = now;
      this.#deps.setView(planKeyMove(v, this.#keys, dt));
      return true;
    });
  }

  /** ポインタ・ホイール・contextmenu・キーの聞き手を付ける。外す関数を返す。 */
  attach(canvas: Pick<HTMLElement, 'addEventListener' | 'removeEventListener' | 'getBoundingClientRect' | 'setPointerCapture'>, win: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void {
    const local = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const pointerdown = (e: PointerEvent): void => {
      if (!this.#deps.active()) return;
      canvas.setPointerCapture(e.pointerId);
      const [x, y] = local(e);
      this.down(x, y, e.button, e.shiftKey, e.ctrlKey || e.metaKey);
    };
    const pointermove = (e: PointerEvent): void => {
      const [x, y] = local(e);
      this.move(x, y);
    };
    let lastClick: { t: number; x: number; y: number } | null = null;
    const pointerup = (e: PointerEvent): void => {
      const [x, y] = local(e);
      const clicks = clickCount(lastClick, e.timeStamp, x, y);
      // 2 回目で閉じたら数え直す(3 回目を次のダブルクリックの 1 回目にする)。
      lastClick = clicks >= 2 ? null : { t: e.timeStamp, x, y };
      this.up(x, y, clicks);
    };
    const pointercancel = (): void => this.cancel();
    const wheel = (e: WheelEvent): void => {
      if (!this.#deps.active()) return;
      e.preventDefault();
      const [x, y] = local(e);
      this.wheel(x, y, e.deltaY);
    };
    const keydown = (e: KeyboardEvent): void => void this.keydown(e);
    const keyup = (e: KeyboardEvent): void => this.keyup(e.code);
    const blur = (): void => this.blur();
    canvas.addEventListener('pointerdown', pointerdown as EventListener);
    canvas.addEventListener('pointermove', pointermove as EventListener);
    canvas.addEventListener('pointerup', pointerup as EventListener);
    canvas.addEventListener('pointercancel', pointercancel);
    canvas.addEventListener('wheel', wheel as EventListener, { passive: false });
    win.addEventListener('keydown', keydown);
    win.addEventListener('keyup', keyup);
    win.addEventListener('blur', blur);
    return () => {
      canvas.removeEventListener('pointerdown', pointerdown as EventListener);
      canvas.removeEventListener('pointermove', pointermove as EventListener);
      canvas.removeEventListener('pointerup', pointerup as EventListener);
      canvas.removeEventListener('pointercancel', pointercancel);
      canvas.removeEventListener('wheel', wheel as EventListener);
      win.removeEventListener('keydown', keydown);
      win.removeEventListener('keyup', keyup);
      win.removeEventListener('blur', blur);
    };
  }
}
