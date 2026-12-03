// 描画の持ち手(詳細設計 §69.5、機能設計 §69.5)。3D 表示の持ち手の列の先頭に置き、押下・クリック・キーを draw-session.ts の遷移へ替えて、
// 層(draw-layer.ts)へ描く中身を渡す。状態はこのクラスが持ち、変わるたびに changed で呼び手(Model3dDrawService)へ返す。Angular を知らない。
// 多角形の頂点は取らなかった押下のクリックで置き(左ドラッグは見回しのまま)、矩形は左の押下を取って形に使う(bundle-editor の置く道具と同じ作法)。
import type { Vec3 } from '../../../shared/node-box.ts';
import { type CloudCamera, cameraMetersPerPx, projectToScreen, screenRay, viewDirection } from '../cloud-camera.ts';
import { type ClaimPress, type PointerClaim, isPlainLeft } from '../cloud-navigator.ts';
import { DOUBLE_CLICK_MS, DOUBLE_CLICK_PX } from '../constants.ts';
import type { PickHit } from '../pick.ts';
import { DRAW_PX, centroid, frameFor, heightAlong, pinHeight, rayPlane, selfIntersects, toPlane, toWorld, type DrawFrame, type DrawOrientation, type DrawRay, type DrawShape, type Point2 } from './draw-geometry.ts';
import type { DrawLayer } from './draw-layer.ts';
import type { DrawSpec } from './draw-model.ts';
import {
  addPoint,
  beginPolygon,
  beginRect,
  clearDraw,
  clickRect,
  closePolygon,
  discardPlacing,
  draftFigure,
  drawPhase,
  insertVertex,
  moveCorner,
  moveRect,
  moveVertex,
  pickDrawHandle,
  placeDrawHandles,
  popPoint,
  releaseRect,
  removeVertex,
  selectVertex,
  setHeight,
  setOrientation,
  startDraw,
  startEdit,
  type DrawHandle,
  type DrawReject,
  type DrawState,
} from './draw-session.ts';

export interface DrawControllerDeps {
  /** 今のカメラ(サイトを開いていなければ null)。 */
  camera(): CloudCamera | null;
  /** 描く面の大きさ(CSS の px)。 */
  size(): { readonly width: number; readonly height: number };
  /** カーソルの下の点か面(無ければ null)。 */
  pickAt(x: number, y: number): PickHit | null;
  /** 当たりの面の法線(点群は周りの点の当てはめ、メッシュは当たりの法線。求まらなければ null)。 */
  normalAt(x: number, y: number, hit: PickHit): Vec3 | null;
  readonly layer: Pick<DrawLayer, 'update'>;
  requestRender(): void;
  /** 状態が変わった(reject は受け付けなかった理由。無ければ null)。 */
  changed(state: DrawState | null, reject: DrawReject | null): void;
  /** カーソルの形が変わった(呼び手が canvas へ当て直す)。 */
  cursorChanged?(): void;
  now?(): number;
}

interface Drag {
  readonly handle: DrawHandle;
  readonly start: DrawState;
  readonly fromY: number;
  /** 矩形の角のドラッグの向かいの角(押した時の矩形の対角)。 */
  readonly opposite: Point2 | null;
  /** 中点から足した頂点の番号(足した後は頂点のドラッグになる)。 */
  inserted: number | null;
}

/** 多角形を描く間の見回しの遅れ(px。bundle-editor の 5 px)。 */
export const DRAW_LOOK_DELAY_PX = DRAW_PX.rectClick;

export class DrawController implements PointerClaim {
  readonly #deps: DrawControllerDeps;
  #state: DrawState | null = null;
  #drag: Drag | null = null;
  /** 矩形の押下(取った左の押下の位置)。 */
  #rectPress: { readonly x: number; readonly y: number } | null = null;
  #hover: DrawHandle | null = null;
  #cursor: { readonly x: number; readonly y: number } | null = null;
  #lastClick: { readonly x: number; readonly y: number; readonly time: number } | null = null;

  constructor(deps: DrawControllerDeps) {
    this.#deps = deps;
  }

  get state(): DrawState | null {
    return this.#state;
  }

  get dragging(): boolean {
    return this.#drag !== null;
  }

  /** カーソルの形(描画の間だけ。取っ手の上は grab、ドラッグ中は grabbing、それ以外は crosshair)。 */
  cursor(): string {
    if (this.#state === null) return '';
    if (this.#drag !== null) return this.#drag.handle.kind === 'height' ? 'ns-resize' : 'grabbing';
    return this.#hover !== null ? 'grab' : 'crosshair';
  }

  // ---- 呼び手の操作 ----

  start(shape: DrawShape): void {
    this.#reset();
    this.#set(startDraw(shape), null);
  }

  startEdit(id: string, spec: DrawSpec, frame: DrawFrame, scale: { readonly x: number; readonly y: number; readonly z: number }): void {
    this.#reset();
    this.#set(startEdit(id, spec, frame, scale), null);
  }

  stop(): void {
    this.#reset();
    this.#state = null;
    this.#deps.layer.update(null);
    this.#deps.changed(null, null);
    this.#deps.cursorChanged?.();
    this.#deps.requestRender();
  }

  setOrientation(o: DrawOrientation): void {
    if (this.#state !== null) this.#set(setOrientation(this.#state, o), null);
  }

  /** 高さの数値の入力。範囲の外なら偽(呼び手が入力を戻す)。 */
  setHeight(h: number): boolean {
    const s = this.#state;
    if (s === null) return false;
    const next = setHeight(s, h);
    if (next === null) return false;
    this.#set(next, null);
    return true;
  }

  close(): void {
    const s = this.#state;
    if (s === null) return;
    const step = closePolygon(s);
    this.#set(step.state, step.reject);
  }

  clear(): void {
    if (this.#state !== null) this.#set(clearDraw(this.#state), null);
  }

  removeVertex(i: number): void {
    const s = this.#state;
    if (s === null) return;
    const step = removeVertex(s, i);
    this.#set(step.state, step.reject);
  }

  // ---- 持ち手(PointerClaim) ----

  down(x: number, y: number, _time: number, press: ClaimPress): boolean {
    const s = this.#state;
    if (s === null || press.alt || !isPlainLeft(press)) return false;
    const handle = pickDrawHandle(this.#handles(s), x, y);
    if (handle !== null) {
      const opposite = handle.kind === 'corner' ? (s.points[(handle.index + 2) % 4] ?? null) : null;
      this.#drag = { handle, start: s, fromY: y, opposite, inserted: null };
      this.#hover = handle;
      if (handle.kind === 'vertex') this.#set(selectVertex(s, handle.index), null);
      else this.#render();
      return true;
    }
    if (s.shape !== 'rect' || s.closed) {
      // 形が決まった後の取っ手の外の左の押下は選んだ頂点を外し、視点の操作に残す。
      if (s.closed && s.selected !== null) this.#set(selectVertex(s, null), null);
      return false;
    }
    // 矩形: 待ちの間は 2 回目のクリック、そうでなければ押した点から始める(点が無ければ知らせて取る)。
    this.#rectPress = { x, y };
    if (s.rect !== null && !s.rect.pressed) return true;
    const begun = this.#beginAt(x, y);
    if (begun === null) {
      this.#set(s, 'noPoint');
      return true;
    }
    this.#set(beginRect(s, begun.frame, begun.point), null);
    return true;
  }

  move(x: number, y: number): void {
    this.#cursor = { x, y };
    const s = this.#state;
    if (s === null) return;
    const d = this.#drag;
    if (d === null) {
      if (s.rect !== null && s.rect.pressed) {
        const p = this.#planeAt(s, x, y);
        if (p !== null) this.#set(moveRect(s, p), null);
      }
      return;
    }
    if (d.handle.kind === 'height') {
      this.#set({ ...s, height: this.#dragHeight(d, x, y) }, null);
      return;
    }
    const p = this.#planeAt(s, x, y);
    if (p === null) return;
    if (d.handle.kind === 'vertex') this.#set(moveVertex(s, d.handle.index, p), null);
    else if (d.handle.kind === 'corner' && d.opposite !== null) this.#set(moveCorner(s, d.opposite, p), null);
    else if (d.handle.kind === 'mid') {
      if (d.inserted === null) {
        const step = insertVertex(s, d.handle.index, p);
        if (step.reject !== null) {
          this.#set(s, step.reject);
          return;
        }
        d.inserted = d.handle.index + 1;
        this.#set(step.state, null);
      } else this.#set(moveVertex(s, d.inserted, p), null);
    }
  }

  up(x: number, y: number, _time?: number): void {
    const s = this.#state;
    const d = this.#drag;
    if (s === null) return;
    if (d !== null) {
      this.#drag = null;
      // 頂点・中点のドラッグの結果が交わるなら、押した時の形へ戻して知らせる(詳細設計 §69.5。bundle-editor のアプリ(手順 5 で消した)の編集から移した)。
      if (s.shape === 'polygon' && (d.handle.kind === 'vertex' || d.handle.kind === 'mid') && selfIntersects(s.points, true)) this.#set(d.start, 'selfIntersect');
      else this.#set(s, null);
      return;
    }
    const press = this.#rectPress;
    this.#rectPress = null;
    if (s.rect === null || press === null) return;
    const click = Math.hypot(x - press.x, y - press.y) < DRAW_PX.rectClick;
    const p = this.#planeAt(s, x, y);
    if (s.rect.pressed) this.#set(releaseRect(s, p, click), null);
    else {
      const step = clickRect(s, p);
      this.#set(step.state, step.reject);
    }
  }

  cancel(): void {
    const d = this.#drag;
    this.#drag = null;
    this.#rectPress = null;
    if (d !== null) this.#set(d.start, null);
  }

  hover(x: number | null, y: number | null): void {
    this.#cursor = x === null || y === null ? null : { x, y };
    const s = this.#state;
    if (s === null) return;
    const next = this.#cursor === null ? null : pickDrawHandle(this.#handles(s), this.#cursor.x, this.#cursor.y);
    const changed = (next?.kind ?? null) !== (this.#hover?.kind ?? null) || (next?.index ?? -1) !== (this.#hover?.index ?? -1);
    this.#hover = next;
    if (changed) this.#deps.cursorChanged?.();
    // 置いている途中は仮の辺がカーソルに付いてくる。
    if (changed || drawPhase(s) === 'placing') this.#render();
  }

  click(x: number, y: number, time: number, press: ClaimPress): void {
    const s = this.#state;
    if (s === null || s.shape !== 'polygon' || s.closed || press.alt || !isPlainLeft(press)) return;
    const prev = this.#lastClick;
    this.#lastClick = { x, y, time };
    if (s.points.length === 0 || s.frame === null) {
      const begun = this.#beginAt(x, y);
      if (begun === null) this.#set(s, 'noPoint');
      else this.#set(beginPolygon(s, begun.frame, begun.point), null);
      return;
    }
    // ダブルクリックの 2 回目は閉じる(bundle-editor の Enter・ダブルクリック)。
    if (prev !== null && time - prev.time <= DOUBLE_CLICK_MS && Math.hypot(x - prev.x, y - prev.y) <= DOUBLE_CLICK_PX && s.points.length >= 3) {
      this.#lastClick = null;
      const step = closePolygon(s);
      this.#set(step.state, step.reject);
      return;
    }
    const p = this.#planeAt(s, x, y);
    if (p === null) {
      this.#set(s, 'noPlane');
      return;
    }
    const step = addPoint(s, p, this.#pxToFirst(s, x, y));
    this.#set(step.state, step.reject);
  }

  /** Enter・Backspace・Escape・Delete(機能設計 §69.5 の順)。描画の間でなければ受けない。 */
  key(code: string): boolean {
    const s = this.#state;
    if (s === null) return false;
    if (code === 'Escape') {
      if (this.#drag !== null) {
        this.cancel();
        return true;
      }
      if (drawPhase(s) === 'placing') {
        this.#rectPress = null;
        this.#set(discardPlacing(s), null);
        return true;
      }
      return false;
    }
    if (code === 'Enter') {
      if (s.shape !== 'polygon' || s.closed) return false;
      this.close();
      return true;
    }
    if (code === 'Backspace' || code === 'Delete') {
      if (s.closed && s.selected !== null) {
        this.removeVertex(s.selected);
        return true;
      }
      if (code === 'Backspace' && !s.closed && s.points.length > 0) {
        this.#set(popPoint(s), null);
        return true;
      }
    }
    return false;
  }

  lookDelayPx(): number {
    return this.#state === null ? 0 : DRAW_LOOK_DELAY_PX;
  }

  /** 描く前: 今のカメラで取っ手を置き直して層を書き換える。 */
  prepareFrame(): void {
    const s = this.#state;
    const cam = this.#deps.camera();
    if (s === null || s.frame === null || cam === null) {
      this.#deps.layer.update(null);
      return;
    }
    const { width, height } = this.#deps.size();
    const frame = s.frame;
    const cursor = this.#cursor === null || this.#drag !== null ? null : this.#planeAt(s, this.#cursor.x, this.#cursor.y);
    const pxToFirst = this.#cursor === null ? Infinity : this.#pxToFirst(s, this.#cursor.x, this.#cursor.y);
    this.#deps.layer.update({
      frame,
      closed: s.closed,
      points: s.points,
      height: s.height,
      figure: draftFigure(s, cursor, pxToFirst),
      handles: this.#handles(s),
      hover: this.#drag?.handle ?? this.#hover,
      placed: s.closed ? [] : s.rect !== null ? [s.rect.start] : s.points,
      selected: s.selected,
      metersPerPx: (depth) => cameraMetersPerPx(cam, depth, height),
      depthOf: (p) => {
        const q = projectToScreen(cam, p, width, height);
        return q.depth > 0 ? q.depth : null;
      },
    });
  }

  // ---- 内部 ----

  #reset(): void {
    this.#drag = null;
    this.#rectPress = null;
    this.#hover = null;
    this.#lastClick = null;
  }

  #set(state: DrawState, reject: DrawReject | null): void {
    this.#state = state;
    this.#deps.changed(state, reject);
    this.#deps.cursorChanged?.();
    this.#render();
  }

  #render(): void {
    this.#deps.requestRender();
  }

  #ray(x: number, y: number): DrawRay | null {
    const cam = this.#deps.camera();
    if (cam === null) return null;
    const { width, height } = this.#deps.size();
    return screenRay(cam, x, y, width, height);
  }

  #planeAt(s: DrawState, x: number, y: number): Point2 | null {
    const ray = this.#ray(x, y);
    return s.frame === null || ray === null ? null : rayPlane(s.frame, ray);
  }

  /** 最初の点を拾って面を決める(機能設計 §69.4)。点も面も無ければ null。 */
  #beginAt(x: number, y: number): { readonly frame: DrawFrame; readonly point: Point2 } | null {
    const s = this.#state;
    const cam = this.#deps.camera();
    const hit = this.#deps.pickAt(x, y);
    if (s === null || cam === null || hit === null) return null;
    const normal = s.orientation === 'vertical' ? this.#deps.normalAt(x, y, hit) : null;
    const frame = frameFor(s.orientation, hit.point, normal, cam.position, viewDirection(cam));
    return { frame, point: toPlane(frame, hit.point) };
  }

  #project(p: Vec3): { readonly x: number; readonly y: number; readonly depth: number } | null {
    const cam = this.#deps.camera();
    if (cam === null) return null;
    const { width, height } = this.#deps.size();
    const q = projectToScreen(cam, p, width, height);
    return q.depth > 0 ? q : null;
  }

  #handles(s: DrawState): DrawHandle[] {
    return placeDrawHandles(s, (p) => this.#project(p));
  }

  #pxToFirst(s: DrawState, x: number, y: number): number {
    const first = s.points[0];
    if (first === undefined || s.frame === null) return Infinity;
    const q = this.#project(toWorld(s.frame, first));
    return q === null ? Infinity : Math.hypot(q.x - x, q.y - y);
  }

  /** 高さの取っ手: 重心の鉛直(n)の直線とカーソルの視線の最も近い点。視線と n がそろうときは画面の上下の移動量で換算する。 */
  #dragHeight(d: Drag, x: number, y: number): number {
    const s = d.start;
    const f = s.frame;
    const ray = this.#ray(x, y);
    const cam = this.#deps.camera();
    if (f === null || ray === null || cam === null) return s.height;
    const base = toWorld(f, centroid(s.points));
    const t = heightAlong(base, f.n, ray);
    if (t !== null) return pinHeight(t);
    const { height } = this.#deps.size();
    return pinHeight(s.height + (d.fromY - y) * cameraMetersPerPx(cam, d.handle.depth, height));
  }
}
