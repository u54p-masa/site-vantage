// クロップの表示中の箱とドラッグの状態(詳細設計 §10.4・§10.7・§10.8)。移植元は BE の view-controller.ts の #cropDown・#cropMove・#hoverCrop。
// 箱を CloudView と CropLayer へ当て、ドラッグで変わった箱を changed(box, done) で呼び手へ返す(done は離した時だけ真)。Angular を知らない。
// ポインタは CloudNavigator が先に渡す(pointerClaim)。取っ手を指して押した左ドラッグだけを受け、他は視点の操作に残す。
import type { CloudCamera } from './cloud-camera.ts';
import { metersPerPx } from './cloud-camera.ts';
import type { CloudView } from './cloud-view.ts';
import { cursorRay, dragCropBox, pickCropHandle, placeCropHandles, sameHandle, type CropBox, type CropHandle, type PlacedCropHandle, type Ray } from './crop-box.ts';
import type { PointerClaim } from './cloud-navigator.ts';
import type { CropLayer } from './crop-layer.ts';

export type CropCursor = 'grab' | 'grabbing' | '';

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
}

interface Drag {
  readonly handle: CropHandle;
  readonly start: CropBox;
  readonly startRay: Ray;
}

export class CropController implements PointerClaim {
  readonly #deps: CropControllerDeps;
  #box: CropBox | null = null;
  #drag: Drag | null = null;
  #hover: CropHandle | null = null;
  #cursor: CropCursor = '';

  constructor(deps: CropControllerDeps) {
    this.#deps = deps;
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

  /** 箱を置き換える(null で切る)。自分が出した箱と同じ参照なら何もしない。別の箱ならドラッグを捨てて(保存しない)置き換え、すぐ選び直す。 */
  setCrop(box: CropBox | null): void {
    if (box === this.#box) return;
    this.#drag = null;
    if (box === null) this.#hover = null;
    this.#apply(box);
    this.#updateCursor();
    this.#deps.reselectNow();
  }

  #apply(box: CropBox | null): void {
    this.#box = box;
    this.#deps.view.setCrop(box);
    if (box === null) this.#deps.layer.update(null);
    this.#deps.requestRender();
  }

  /** 今のカメラで置いた取っ手(箱が無いかカメラが無ければ空)。 */
  handles(): PlacedCropHandle[] {
    const box = this.#box;
    const cam = this.#deps.camera();
    if (box === null || cam === null) return [];
    const { width, height } = this.#deps.size();
    return placeCropHandles(box, { cam, width, height, near: this.#deps.near() });
  }

  /** 描く前: 今のカメラで取っ手を置き直して層を書き換える。 */
  prepareFrame(): void {
    const box = this.#box;
    const cam = this.#deps.camera();
    // 箱が無ければ層は setCrop(null) で消してある。
    if (box === null || cam === null) return;
    const { height } = this.#deps.size();
    this.#deps.layer.update({ box, handles: this.handles(), hover: this.#drag?.handle ?? this.#hover, metersPerPx: (depth) => metersPerPx(cam.fov, depth, height) });
  }

  #ray(x: number, y: number): Ray | null {
    const cam = this.#deps.camera();
    if (cam === null) return null;
    const { width, height } = this.#deps.size();
    return cursorRay(cam, x, y, width, height);
  }

  down(x: number, y: number): boolean {
    const box = this.#box;
    if (box === null) return false;
    const handle = pickCropHandle(this.handles(), [x, y]);
    const startRay = this.#ray(x, y);
    if (handle === null || startRay === null) return false;
    this.#drag = { handle, start: box, startRay };
    this.#hover = handle;
    this.#updateCursor();
    this.#deps.requestRender();
    return true;
  }

  move(x: number, y: number): void {
    const d = this.#drag;
    const ray = this.#ray(x, y);
    if (d === null || ray === null) return;
    // 定まらない間は直前の箱のまま置く(押した時の箱へ跳ばさない)。
    const next = dragCropBox(d.start, d.handle, d.startRay, ray);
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
    this.#updateCursor();
    this.#deps.requestRender();
    if (this.#box !== null && this.#box !== d.start) this.#deps.changed(this.#box, true);
  }

  /** 押した時の箱へ戻してドラッグをやめる。押した時の箱は保存済みなので保存しない。 */
  cancel(): void {
    const d = this.#drag;
    if (d === null) return;
    this.#drag = null;
    this.#apply(d.start);
    this.#updateCursor();
    this.#deps.changed(d.start, false);
    this.#deps.reselectNow();
  }

  /** canvas を出たら null(取っ手の強調を外す)。 */
  hover(x: number | null, y: number | null): void {
    if (this.#drag !== null) return;
    const next = this.#box === null || x === null || y === null ? null : pickCropHandle(this.handles(), [x, y]);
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
    const cursor: CropCursor = this.#drag !== null ? 'grabbing' : this.#hover !== null && this.#box !== null ? 'grab' : '';
    if (cursor === this.#cursor) return;
    this.#cursor = cursor;
    this.#deps.cursor(cursor);
  }
}
