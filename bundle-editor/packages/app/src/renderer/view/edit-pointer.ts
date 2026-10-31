// ポインタの振り分け(詳細設計 §4.27・機能設計 §2.17)。ハンドル → 置く道具 → 視点の操作の順。置いている途中(矩形の 1 つ目の角の後・
// 多角形の 2 点目以降)はハンドルを見ずに置く道具へ回す。
// 矩形の道具は左ドラッグを形に使い、離しにはクリックだったか(動きが CLICK_PX 未満)を添える。多角形の道具は左のクリックだけを頂点に使い、
// CLICK_PX 以上動かした左ドラッグは視点に回す。
import { CLICK_PX } from '../edit/placement.ts';
import type { EditTool } from '../services/edit-store.service.ts';

export interface PointerTarget {
  down(x: number, y: number, button: number): void;
  move(x: number, y: number): void;
  up(x: number, y: number): void;
}

/** 矩形の道具(離しにはクリックだったかを添える)。 */
export interface RectTarget {
  down(x: number, y: number, button: number): void;
  move(x: number, y: number): void;
  up(x: number, y: number, click: boolean): void;
}

export interface EditPointerDeps {
  tool(): EditTool;
  /** 置いている途中か(矩形の 1 つ目の角を置いた後・多角形の最初の頂点を置いた後)。 */
  placing(): boolean;
  /** 押した位置で選択中のマスクのハンドルに当たるか。 */
  hitsHandle(x: number, y: number): boolean;
  readonly handle: PointerTarget;
  /** 矩形の道具(押す・動かす・離す)。 */
  readonly rect: RectTarget;
  /** 多角形の道具のクリック(頂点を足す・閉じる)。 */
  polygonClick(x: number, y: number): void;
  /** 選ぶ道具のクリック(動かさずに離した)。 */
  selectClick(x: number, y: number): void;
  readonly look: PointerTarget;
}

type Route = 'handle' | 'rect' | 'polygon' | 'select' | 'look';

export class EditPointer {
  readonly #deps: EditPointerDeps;
  #route: Route | null = null;
  #start: readonly [number, number] = [0, 0];
  #moved = 0;

  constructor(deps: EditPointerDeps) {
    this.#deps = deps;
  }

  /** 押している間の行き先(押していなければ null)。 */
  get route(): Route | null {
    return this.#route;
  }

  down(x: number, y: number, button: number): void {
    const d = this.#deps;
    const tool = d.tool();
    this.#start = [x, y];
    this.#moved = 0;
    if (button === 0 && !d.placing() && d.hitsHandle(x, y)) this.#route = 'handle';
    else if (button === 0 && (tool === 'volumeRect' || tool === 'maskRect')) this.#route = 'rect';
    else if (button === 0 && (tool === 'volumePolygon' || tool === 'maskPolygon')) this.#route = 'polygon';
    else if (button === 0 && tool === 'select') this.#route = 'select';
    else this.#route = 'look';
    if (this.#route === 'handle') d.handle.down(x, y, button);
    else if (this.#route === 'rect') d.rect.down(x, y, button);
    // 多角形と選ぶ道具は、動かした量が分かるまで視点の操作を待たずに渡しておく(離した時にクリックか決める)。
    else d.look.down(x, y, button);
  }

  move(x: number, y: number): void {
    if (this.#route === null) return;
    this.#moved = Math.max(this.#moved, Math.hypot(x - this.#start[0], y - this.#start[1]));
    if (this.#route === 'handle') this.#deps.handle.move(x, y);
    else if (this.#route === 'rect') this.#deps.rect.move(x, y);
    else this.#deps.look.move(x, y);
  }

  up(x: number, y: number): void {
    const route = this.#route;
    this.#route = null;
    if (route === null) return;
    this.#moved = Math.max(this.#moved, Math.hypot(x - this.#start[0], y - this.#start[1]));
    if (route === 'handle') this.#deps.handle.up(x, y);
    else if (route === 'rect') this.#deps.rect.up(x, y, this.#moved < CLICK_PX);
    else {
      this.#deps.look.up(x, y);
      if (route === 'polygon' && this.#moved < CLICK_PX) this.#deps.polygonClick(x, y);
      if (route === 'select' && this.#moved < CLICK_PX) this.#deps.selectClick(x, y);
    }
  }
}
