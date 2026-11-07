// クロップの表示中の箱とドラッグの状態(詳細設計 §10.4・§10.7・§10.8)。移植元は BE の view-controller.ts の #cropDown・#cropMove・#hoverCrop。
// 箱を CloudView と CropLayer へ当て、ドラッグで変わった箱を changed(box, done) で呼び手へ返す(done は離した時だけ真)。Angular を知らない。
// ポインタは CloudNavigator が先に渡す(pointerClaim)。取っ手を指して押した左ドラッグと、角の四角を指して押した右ドラッグ(上下の変形。2026-11-07)だけを受け、他は視点の操作に残す。
// 頂点のホバーで出す回転の取っ手(出し入れは crop-handle-hover.ts)と、XYZ 軸と回転のギズモ(軸の線・回転の円弧)の出し入れ(setGizmo)も持つ(詳細設計 §10.14)。
import type { CloudCamera } from './cloud-camera.ts';
import { cameraMetersPerPx } from './cloud-camera.ts';
import type { CloudView } from './cloud-view.ts';
import { AXIS_DECIDE_PX, chooseAxisByDrag, cursorRay, dragCropBox, isCornerHoverHandle, isCropGizmo, pickCropCandidates, pickCropHandle, placeCropHandles, placeRotateHandle, placeVerticalHandle, sameHandle, type CropBox, type CropHandle, type PlacedCropHandle, type Px, type Ray } from './crop-box.ts';
import { ROTATE_HOVER_IDLE, nextRotateHover, rotateHoverCorner, rotateHoverDeadline, type RotateHoverState } from './crop-handle-hover.ts';
import { type ClaimPress, type PointerClaim, isPlainLeft } from './cloud-navigator.ts';
import type { CropLayer } from './crop-layer.ts';

/** カーソルの形。ns-resize は角の四角の右ドラッグ(上下に変形)の間(2026-11-07)。 */
export type CropCursor = 'grab' | 'grabbing' | 'ns-resize' | '';

export interface CropControllerDeps {
  readonly view: Pick<CloudView, 'setCrop'>;
  readonly layer: Pick<CropLayer, 'update'>;
  /** 今のカメラ(サイトを開いていなければ null)。 */
  camera(): CloudCamera | null;
  /** 描く面の大きさ(px)。 */
  size(): { readonly width: number; readonly height: number };
  /** 近平面(m)。 */
  near(): number;
  /** 箱がドラッグで変わった(done は離した時だけ真)。 */
  changed(box: CropBox, done: boolean): void;
  /** すぐ選び直す(箱を置き換えたとき)。 */
  reselectNow(): void;
  /** 間引いて選び直す(ドラッグの間)。 */
  requestReselect(): void;
  requestRender(): void;
  /** カーソルの形が変わった。 */
  cursor(cursor: CropCursor): void;
  /** 今の時刻(ms。省けば performance.now。回転の取っ手の猶予を数える。試験で差し替える)。 */
  now?(): number;
  /** ms 後に fn を呼ぶ(省けば setTimeout)。返した値を unschedule に渡すと取り消す。 */
  schedule?(fn: () => void, ms: number): unknown;
  unschedule?(handle: unknown): void;
}

interface Drag {
  /** 動かす取っ手。軸の線の候補が 2 本以上で、まだ決めていない間は null(詳細設計 §10.7.1)。 */
  handle: CropHandle | null;
  /** 決めていない間の軸の線の候補(置いた順)。 */
  readonly candidates: readonly PlacedCropHandle[];
  /** 押した位置(px)。 */
  readonly from: Px;
  readonly start: CropBox;
  readonly startRay: Ray;
  /** 角の四角の右ドラッグ(頂点の鉛直線の上で上下に変形)。 */
  readonly vertical: boolean;
}

export class CropController implements PointerClaim {
  readonly #deps: CropControllerDeps;
  #box: CropBox | null = null;
  #drag: Drag | null = null;
  #hover: CropHandle | null = null;
  #cursor: CropCursor = '';
  #editable = true;
  /** XYZ 軸と回転のギズモを出すか(設定 cropGizmo。既定は偽)。 */
  #gizmo = false;
  /** 頂点の回転の取っ手の出し入れ。 */
  #rotate: RotateHoverState = ROTATE_HOVER_IDLE;
  /** 回転の取っ手の猶予が切れる時に描き直すタイマー。 */
  #timer: unknown = null;

  constructor(deps: CropControllerDeps) {
    this.#deps = deps;
  }

  /** ギズモ(XYZ の軸の線・回転の円弧・XYZ の面の丸)を出しているか(詳細設計 §10.14.4)。 */
  get gizmo(): boolean {
    return this.#gizmo;
  }

  /**
   * ギズモの出し入れ。隠すと軸の線・回転の円弧・面の丸を置かず、当たりも取らない。箱の辺・角の四角・頂点のホバーの取っ手(回転・垂直変形)は変えない。
   * ギズモのドラッグの途中で隠したら押した時の箱へ戻す(保存しない)。
   */
  setGizmo(on: boolean): void {
    if (on === this.#gizmo) return;
    const d = this.#drag;
    if (!on && d !== null && (d.handle === null || isCropGizmo(d.handle))) this.cancel();
    this.#gizmo = on;
    if (!on && this.#hover !== null && isCropGizmo(this.#hover)) this.#hover = null;
    this.#updateCursor();
    this.#deps.requestRender();
  }

  /** 頂点のホバーの取っ手(回転・垂直変形)を出している頂点(試験の口)。それらのドラッグの間はその頂点。 */
  rotateCorner(): number | null {
    const h = this.#drag?.handle;
    if (h != null && isCornerHoverHandle(h)) return h.corner;
    return rotateHoverCorner(this.#rotate, this.#now());
  }

  #now(): number {
    return this.#deps.now?.() ?? performance.now();
  }

  /** 回転の取っ手の状態を替え、猶予が切れる時に描き直すタイマーを掛け直す。 */
  #setRotate(next: RotateHoverState): void {
    if (next === this.#rotate) return;
    this.#rotate = next;
    if (this.#timer !== null) {
      if (this.#deps.unschedule !== undefined) this.#deps.unschedule(this.#timer);
      else clearTimeout(this.#timer as ReturnType<typeof setTimeout>);
      this.#timer = null;
    }
    const deadline = rotateHoverDeadline(next);
    if (deadline !== null) {
      const fire = (): void => {
        this.#timer = null;
        if (this.#rotate !== next) return;
        this.#rotate = ROTATE_HOVER_IDLE;
        if (this.#hover !== null && isCornerHoverHandle(this.#hover) && this.#drag === null) {
          this.#hover = null;
          this.#updateCursor();
        }
        this.#deps.requestRender();
      };
      const ms = Math.max(0, deadline - this.#now());
      this.#timer = this.#deps.schedule !== undefined ? this.#deps.schedule(fire, ms) : setTimeout(fire, ms);
    }
    this.#deps.requestRender();
  }

  get box(): CropBox | null {
    return this.#box;
  }

  get dragging(): boolean {
    return this.#drag !== null;
  }

  get hovered(): CropHandle | null {
    return this.#hover;
  }

  /** 箱の編集(枠と取っ手)が入っているか(詳細設計 §10.13.2)。 */
  get editable(): boolean {
    return this.#editable;
  }

  /**
   * 箱の編集の入切。切ると枠と取っ手を描かず、取っ手の当たり・ホバーを取らない(箱は CloudView に当てたままで、点群の切り取りは続く)。
   * ドラッグの途中で切ったら押した時の箱へ戻す(保存しない)。
   */
  setEditable(on: boolean): void {
    if (on === this.#editable) return;
    if (!on) this.cancel();
    this.#editable = on;
    if (!on) {
      this.#hover = null;
      this.#setRotate(ROTATE_HOVER_IDLE);
      this.#deps.layer.update(null);
    }
    this.#updateCursor();
    this.#deps.requestRender();
  }

  /**
   * 箱を置き換える(null で切る)。自分が出した箱と同じ参照なら何もしない。別の箱ならドラッグを捨てて(保存しない)置き換え、すぐ選び直す。
   * live(2D フロアマップのドラッグの途中の箱)なら、3D の取っ手のドラッグと同じく間引いて選び直す(詳細設計 §10.12.2)。
   */
  setCrop(box: CropBox | null, live = false): void {
    if (box === this.#box) return;
    this.#drag = null;
    if (box === null) {
      this.#hover = null;
      this.#setRotate(ROTATE_HOVER_IDLE);
    }
    this.#apply(box);
    this.#updateCursor();
    if (live) this.#deps.requestReselect();
    else this.#deps.reselectNow();
  }

  #apply(box: CropBox | null): void {
    this.#box = box;
    this.#deps.view.setCrop(box);
    if (box === null) this.#deps.layer.update(null);
    this.#deps.requestRender();
  }

  /** 今のカメラで置いた取っ手(箱が無いかカメラが無ければ空)。ギズモを隠している間は軸の線・回転の円弧・面の丸を除き、頂点のホバーの取っ手を出している間は回転・垂直変形の順に末尾に足す。 */
  handles(): PlacedCropHandle[] {
    const box = this.#box;
    const cam = this.#deps.camera();
    if (box === null || cam === null || !this.#editable) return [];
    const { width, height } = this.#deps.size();
    const v = { cam, width, height, near: this.#deps.near() };
    const out = placeCropHandles(box, v).filter((h) => this.#gizmo || !isCropGizmo(h.handle));
    const corner = this.rotateCorner();
    // ドラッグの間は押した時の箱の頂点ではなく、回している今の箱の頂点に置く(つまみが箱と一緒に回る)。
    if (corner !== null) {
      for (const h of [placeRotateHandle(box, corner, v), placeVerticalHandle(box, corner, v)]) if (h !== null) out.push(h);
    }
    return out;
  }

  /** 描く面の大きさ(px。試験の口が取っ手が画面の中にあるかを求める)。 */
  viewSize(): { readonly width: number; readonly height: number } {
    return this.#deps.size();
  }

  /** 描く前: 今のカメラで取っ手を置き直して層を書き換える。 */
  prepareFrame(): void {
    const box = this.#box;
    const cam = this.#deps.camera();
    // 箱が無ければ層は setCrop(null) で、編集を切っていれば setEditable(false) で消してある。
    if (box === null || cam === null || !this.#editable) return;
    const { height } = this.#deps.size();
    this.#deps.layer.update({ box, handles: this.handles(), hover: this.#drag?.handle ?? this.#hover, metersPerPx: (depth) => cameraMetersPerPx(cam, depth, height) });
  }

  #ray(x: number, y: number): Ray | null {
    const cam = this.#deps.camera();
    if (cam === null) return null;
    const { width, height } = this.#deps.size();
    return cursorRay(cam, x, y, width, height);
  }

  /** 左ボタンで修飾キーの無い押下(どの取っ手でも)と、右ボタンで修飾キーの無い押下(角の四角の上だけ。上下の変形)を受ける(詳細設計 §10.7.1・§13.9.2)。 */
  down(x: number, y: number, _time?: number, press?: ClaimPress): boolean {
    const box = this.#box;
    if (box === null) return false;
    const right = press !== undefined && press.button === 2 && !press.shift && !press.ctrl;
    if (!right && !isPlainLeft(press)) return false;
    const handles = this.handles();
    const startRay = this.#ray(x, y);
    if (startRay === null) return false;
    if (right) {
      const corner = pickCropHandle(handles, [x, y]);
      if (corner === null || corner.kind !== 'corner') return false;
      this.#drag = { handle: corner, candidates: [], from: [x, y], start: box, startRay, vertical: true };
      this.#hover = corner;
      this.#updateCursor();
      this.#deps.requestRender();
      return true;
    }
    const candidates = pickCropCandidates(handles, [x, y]);
    if (candidates.length === 0) return false;
    // 軸の線の候補が 2 本以上なら押した時点では決めない(動いた向きで選ぶ)。ホバーの表示は当たりの 1 つ。
    const handle = candidates.length === 1 ? candidates[0]!.handle : null;
    if (handle !== null && isCornerHoverHandle(handle)) this.#setRotate({ corner: handle.corner, leftAt: null });
    // 垂直変形の取っ手は角の四角の右ドラッグと同じ扱い(カーソルも上下の変形の形)。
    this.#drag = { handle, candidates, from: [x, y], start: box, startRay, vertical: handle?.kind === 'vertical' };
    this.#hover = handle ?? pickCropHandle(handles, [x, y]);
    this.#updateCursor();
    this.#deps.requestRender();
    return true;
  }

  move(x: number, y: number): void {
    const d = this.#drag;
    const ray = this.#ray(x, y);
    if (d === null || ray === null) return;
    if (d.handle === null) {
      // 軸を決めていない間は箱を変えない。AXIS_DECIDE_PX を超えて動いた時点で、画面の向きがいちばんそろう軸を選ぶ。
      if (!(Math.hypot(x - d.from[0], y - d.from[1]) > AXIS_DECIDE_PX)) return;
      // 候補は 2 本以上あるので null にならない。
      d.handle = chooseAxisByDrag(d.candidates, d.from, [x, y])!;
      this.#hover = d.handle;
      this.#deps.requestRender();
    }
    // 定まらない間は直前の箱のまま置く(押した時の箱へ跳ばさない)。
    const next = dragCropBox(d.start, d.handle, d.startRay, ray, d.vertical);
    if (next === null) return;
    this.#apply(next);
    this.#deps.changed(next, false);
    this.#deps.requestReselect();
  }

  /** 離した: 箱が変わっていれば保存させる。 */
  up(): void {
    const d = this.#drag;
    if (d === null) return;
    this.#drag = null;
    this.#leaveRotate(d);
    this.#updateCursor();
    this.#deps.requestRender();
    if (this.#box !== null && this.#box !== d.start) this.#deps.changed(this.#box, true);
  }

  /** 回転の取っ手のドラッグを終えたら、離した時刻から猶予を数える(次のカーソルの移動で載せ直せば出し続ける)。 */
  #leaveRotate(d: Drag): void {
    if (d.handle !== null && isCornerHoverHandle(d.handle)) this.#setRotate({ corner: d.handle.corner, leftAt: this.#now() });
  }

  /** 押した時の箱へ戻してドラッグをやめる。押した時の箱は保存済みなので保存しない。 */
  cancel(): void {
    const d = this.#drag;
    if (d === null) return;
    this.#drag = null;
    this.#leaveRotate(d);
    this.#apply(d.start);
    this.#updateCursor();
    this.#deps.changed(d.start, false);
    this.#deps.reselectNow();
  }

  /** canvas を出たら null(取っ手の強調を外す)。 */
  hover(x: number | null, y: number | null): void {
    if (this.#drag !== null) return;
    const next = this.#box === null || x === null || y === null ? null : pickCropHandle(this.handles(), [x, y]);
    // 頂点か回転の取っ手に載せている間は出し続け、外れたら猶予を数える(詳細設計 §10.14.3)。
    this.#setRotate(nextRotateHover(this.#rotate, next !== null && (next.kind === 'corner' || isCornerHoverHandle(next)) ? next : null, this.#now()));
    if (sameHandle(next, this.#hover) || (next === null && this.#hover === null)) return;
    this.#hover = next;
    this.#updateCursor();
    this.#deps.requestRender();
  }

  /** 取っ手の外のクリックは受けない(計測が受ける)。 */
  click(): void {}

  /** 取っ手のドラッグ中の Escape は取り消す。他のキーは受けない。 */
  key(code: string): boolean {
    if (code !== 'Escape' || this.#drag === null) return false;
    this.cancel();
    return true;
  }

  /** 取っ手は押した時に決まるので、見回しを遅らせない。 */
  lookDelayPx(): number {
    return 0;
  }

  #updateCursor(): void {
    const cursor: CropCursor = this.#drag !== null ? (this.#drag.vertical ? 'ns-resize' : 'grabbing') : this.#hover !== null && this.#box !== null ? 'grab' : '';
    if (cursor === this.#cursor) return;
    this.#cursor = cursor;
    this.#deps.cursor(cursor);
  }
}
