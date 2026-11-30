// パノラマの表示のマスクの持ち手(詳細設計 §73.23.2〜§73.23.4)。SiteViewController.usePanoMask でパノラマの表示の持ち手の列の先頭に入る。
// 置く前・置いている間は押下を取らず(見回しのまま)、PanoViewController が 3 px 以内のクリックを click へ渡す。置いた後は、形状編集のモードでハンドル(12 px)、
// 移動のモードで形の中の押下を取り、ドラッグで dragMaskPano を当てる(経度は押した時点から短い弧の差を足し続けた連続の値。当てるのは描画のフレームごとに高々 1 回)。
// 状態(下書き・形・モード・選んだ頂点・ダブルクリックの前のクリック)は MaskPanoSession が持ち、ここが持つのはカーソル・押した位置・ドラッグだけ。
import { mask2dContains, normalizeMask2dShape, type Mask2dShape, type Point2 } from '../../shared/be-core.ts';
import type { MaskPanoView } from '../../shared/mask-pano.ts';
import { dragMaskPano, lonDelta, maskPanoHandles, type MaskPanoHandle } from '../../shared/mask-pano-shape.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { MASK_PANO_DRAFT_ID, type MaskPanoSession } from '../services/mask-pano-session.ts';
import type { CloudCamera } from './cloud-camera.ts';
import { CLICK_MOVE_PX, isPlainLeft, type ClaimPress, type PointerClaim } from './cloud-navigator.ts';
import { HIDE_HANDLE_HIT_PX } from './hide-volume-handles.ts';
import { latLonToScreen, screenToLatLon } from './pano-mask-project.ts';
import { PANO_MASK_CLOSE_PX, stepPanoMaskTool } from './pano-mask-tool.ts';

/** ハンドルの当たり(px。スペースクリアのハンドルと同じ)。 */
export const PANO_MASK_HIT_PX = HIDE_HANDLE_HIT_PX;

export interface PanoMaskInputDeps {
  /** 今のセッション(MaskService.panoSession)。 */
  session(): MaskPanoSession | null;
  /** 表示しているパノラマ(PanoViewController.current。パノラマの表示でなければ null)。 */
  pano(): ViewPano | null;
  /** パノラマの表示の視点(SiteViewController.navigator.camera)。 */
  camera(): CloudCamera | null;
  /** 描く面の大きさ(CSS の px)。 */
  size(): { readonly width: number; readonly height: number };
  requestRender(): void;
}

/** 層へ渡すマスク 1 つ(§73.23.5)。 */
export interface PanoMaskLayerMask {
  readonly id: string;
  readonly shape: Mask2dShape;
  readonly editing: boolean;
  readonly outlined: boolean;
  readonly hover: boolean;
}

/** 置いている途中の線(§73.23.5)。kind は矩形(points は 1 つ目の隅)か多角形。closable はカーソルが最初の点で閉じられる位置。 */
export interface PanoMaskLayerDraft {
  readonly kind: 'rect' | 'polygon';
  readonly points: readonly Point2[];
  readonly cursor: Point2 | null;
  readonly invalid: boolean;
  readonly closable: boolean;
}

export interface PanoMaskLayerHandle {
  readonly at: Point2;
  readonly selected: boolean;
  readonly kind: MaskPanoHandle['kind'];
}

/** PanoMaskLayer.update へ渡す状態(§73.23.5)。 */
export interface PanoMaskLayerState {
  readonly pano: ViewPano | null;
  readonly masks: readonly PanoMaskLayerMask[];
  readonly draft: PanoMaskLayerDraft | null;
  readonly handles: readonly PanoMaskLayerHandle[];
  readonly fill: boolean;
}

/** layerState へ渡す MaskService・MaskPreviewService の値。 */
export interface PanoMaskLayerSource {
  readonly masks: readonly MaskPanoView[];
  readonly outlined: ReadonlySet<string>;
  readonly hoverId: string | null;
  readonly fill: boolean;
}

const EMPTY_STATE: PanoMaskLayerState = { pano: null, masks: [], draft: null, handles: [], fill: false };

/** 形の内外(core の mask2dContains。読めない形は外)。 */
export function maskPanoContains(shape: Mask2dShape, at: Point2): boolean {
  try {
    return mask2dContains(normalizeMask2dShape({ id: '', shape }), at[0], at[1]);
  } catch {
    return false;
  }
}

interface Drag {
  readonly session: MaskPanoSession;
  readonly handle: MaskPanoHandle;
  readonly start: Mask2dShape;
  readonly from: Point2;
  /** 今の位置(経度は from から連続の値)。 */
  to: Point2;
  /** 最後に読んだ位置(経度は (−180, 180])。 */
  last: Point2;
  /** frame で当てる移動が溜まっている。 */
  pending: boolean;
  /** 中点のドラッグで足した頂点の番号。 */
  inserted: number | null;
}

export class PanoMaskInput implements PointerClaim {
  readonly #deps: PanoMaskInputDeps;
  /** canvas の上のカーソル(押していない間の移動。canvas の外は null)。 */
  #cursor: [number, number] | null = null;
  /** 置く前・置いている間に取らなかった押下の位置(click の 3 px を確かめる)。 */
  #press: [number, number] | null = null;
  #drag: Drag | null = null;
  /** 直前のクリックで置き終えた(続く dblclick を受けて捨て、POI へ移らせない。次の押下で消す)。 */
  #placedByClick = false;

  constructor(deps: PanoMaskInputDeps) {
    this.#deps = deps;
  }

  /** 置く前・置いている間(クリック・ダブルクリック・キーを受け、拡大鏡を出す)。パノラマの表示でなければ偽。 */
  active(): boolean {
    const s = this.#deps.session();
    return s !== null && s.shape() === null && this.#deps.pano() !== null;
  }

  get dragging(): boolean {
    return this.#live() !== null;
  }

  /** 置いた後で、今のパノラマの上で整えられるセッション(away でない)。 */
  #editable(): MaskPanoSession | null {
    const s = this.#deps.session();
    if (s === null || s.shape() === null || s.away() || this.#deps.pano() === null) return null;
    return s;
  }

  #latLon(x: number, y: number): Point2 | null {
    const cam = this.#deps.camera();
    const pano = this.#deps.pano();
    if (cam === null || pano === null) return null;
    const { width, height } = this.#deps.size();
    return screenToLatLon(cam, pano, x, y, width, height);
  }

  #screen(p: Point2): [number, number] | null {
    const cam = this.#deps.camera();
    const pano = this.#deps.pano();
    if (cam === null || pano === null) return null;
    const { width, height } = this.#deps.size();
    return latLonToScreen(cam, pano, p, width, height);
  }

  /** 押下の当たり(§73.23.3): 形状編集は 頂点・隅 → 辺の中点 の順で 12 px 以内の最も近いハンドル、移動は形の中。 */
  #hit(s: MaskPanoSession, x: number, y: number): MaskPanoHandle | null {
    const shape = s.shape()!;
    if (s.mode() === 'move') {
      const at = this.#latLon(x, y);
      return at !== null && maskPanoContains(shape, at) ? { kind: 'body' } : null;
    }
    if (s.mode() !== 'shape') return null;
    const handles = maskPanoHandles(shape);
    const nearest = (pick: (h: MaskPanoHandle) => boolean): MaskPanoHandle | null => {
      let best: MaskPanoHandle | null = null;
      let bestD = Infinity;
      for (const h of handles) {
        if (!pick(h.handle)) continue;
        const p = this.#screen(h.at);
        if (p === null) continue;
        const d = Math.hypot(p[0] - x, p[1] - y);
        if (d <= PANO_MASK_HIT_PX && d < bestD) {
          best = h.handle;
          bestD = d;
        }
      }
      return best;
    };
    return nearest((h) => h.kind === 'corner' || h.kind === 'vertex') ?? nearest((h) => h.kind === 'edge' || h.kind === 'midpoint');
  }

  down(x: number, y: number, _time: number, press: ClaimPress): boolean {
    this.#press = null;
    this.#placedByClick = false;
    const s = this.#deps.session();
    if (s === null) return false;
    if (this.active()) {
      // 置く前・置いている間は取らない(見回しのまま。離したら click で受ける)。
      this.#press = [x, y];
      return false;
    }
    const e = this.#editable();
    if (e === null || !isPlainLeft(press)) return false;
    const handle = this.#hit(e, x, y);
    const from = handle === null ? null : this.#latLon(x, y);
    if (handle === null || from === null) return false;
    if (handle.kind === 'vertex') e.selectVertex(handle.index);
    this.#drag = { session: e, handle, start: e.shape()!, from, to: from, last: from, pending: false, inserted: null };
    return true;
  }

  move(x: number, y: number): void {
    const d = this.#drag;
    if (d === null) return;
    const at = this.#latLon(x, y);
    if (at === null) return;
    // 経度は前の位置からの短い弧の差を足し続ける(継ぎ目で 360° 飛ばない。§73.19.2)。
    d.to = [at[0], d.to[1] + lonDelta(d.last[1], at[1])];
    d.last = at;
    d.pending = true;
    this.#deps.requestRender();
  }

  /** 描くたびに呼ぶ(beforeEachRender)。溜まった移動を 1 回だけ当てる。 */
  frame(): void {
    const d = this.#live();
    if (d !== null && d.pending) this.#apply(d);
  }

  /** 今のドラッグ。押した時のセッションが終わった・替わったら捨てて null(閉じたセッションへ形を当てない。§73.23.3)。 */
  #live(): Drag | null {
    const d = this.#drag;
    if (d !== null && this.#deps.session() !== d.session) this.#drag = null;
    return this.#drag;
  }

  #apply(d: Drag): void {
    d.pending = false;
    const r = dragMaskPano(d.start, d.handle, d.from, d.to);
    if ('rejected' in r) {
      d.session.reject(r.rejected);
      return;
    }
    d.session.setShape(r.shape);
    if (r.inserted !== undefined) d.inserted = r.inserted;
  }

  up(x: number, y: number, _time: number): void {
    const d = this.#live();
    if (d === null) return;
    this.move(x, y);
    if (d.pending) this.#apply(d);
    this.#drag = null;
    if (d.inserted !== null) d.session.selectVertex(d.inserted);
    this.#deps.requestRender();
  }

  /** 取ったドラッグの取り消し(pointercancel・Esc): 押した時の形へ戻す。 */
  cancel(): void {
    const d = this.#live();
    if (d === null) return;
    this.#drag = null;
    if (d.session.shape() !== d.start) d.session.setShape(d.start);
    this.#deps.requestRender();
  }

  passCancel(): void {
    this.#press = null;
  }

  hover(x: number | null, y: number | null): void {
    this.#cursor = x === null || y === null ? null : [x, y];
    if (this.active()) this.#deps.requestRender();
  }

  /** 置く前・置いている間の 3 px 以内の左クリック(PanoViewController が渡す。§73.23.2)。最初の点の 8 px 以内は onFirst。 */
  click(x: number, y: number, time: number, press: ClaimPress): void {
    const pressed = this.#press;
    this.#press = null;
    const s = this.#deps.session();
    if (s === null || !this.active() || !isPlainLeft(press)) return;
    if (pressed !== null && Math.hypot(x - pressed[0], y - pressed[1]) > CLICK_MOVE_PX) return;
    const at = this.#latLon(x, y);
    if (at === null) return;
    s.input({ type: 'click', at, onFirst: this.#onFirst(s, x, y), time, x, y });
    this.#placedByClick = s.shape() !== null;
    this.#deps.requestRender();
  }

  /** 多角形の最初の点の印の上(PANO_MASK_CLOSE_PX 以内)。 */
  #onFirst(s: MaskPanoSession, x: number, y: number): boolean {
    const d = s.draft();
    const first = d.kind === 'polygon' ? d.points[0] : undefined;
    if (first === undefined) return false;
    const p = this.#screen(first);
    return p !== null && Math.hypot(p[0] - x, p[1] - y) <= PANO_MASK_CLOSE_PX;
  }

  key(code: string): boolean {
    const s = this.#deps.session();
    if (s === null) return false;
    if (this.active()) {
      if (code !== 'Enter' && code !== 'Backspace' && code !== 'Escape') return false;
      s.input({ type: 'key', code });
      this.#deps.requestRender();
      return true;
    }
    const drag = this.#live();
    if (code === 'Escape' && drag !== null) {
      this.cancel();
      return true;
    }
    // ドラッグの間は頂点を消さない(ドラッグが押した時の形へ当て直し、消したことを黙って戻してしまう)。
    if (drag !== null) return false;
    const e = this.#editable();
    if (e === null || (code !== 'Delete' && code !== 'Backspace')) return false;
    if (e.mode() !== 'shape' || e.shape()?.type !== 'polygon' || e.selected() === null) return false;
    e.removeSelected();
    this.#deps.requestRender();
    return true;
  }

  /** 置く前・置いている間の dblclick と、置き終えたクリック(ダブルクリックの 2 回目・最初の点)に続く dblclick を受けて真を返す。 */
  dblclick(_x: number, _y: number): boolean {
    if (this.#placedByClick) {
      this.#placedByClick = false;
      return true;
    }
    const s = this.#deps.session();
    if (s === null || !this.active()) return false;
    s.input({ type: 'dblclick' });
    this.#deps.requestRender();
    return true;
  }

  lookDelayPx(): number {
    return 0;
  }

  /**
   * 層へ渡す状態(§73.23.5)。今のパノラマに付いたマスク(effectiveMasks2d の imageId が今のパノラマ)に、編集中・輪郭の目・ホバーの印を付ける。
   * 置いている間はカーソルまでの線と、カーソルの位置を受け付けないか(同じ下書きにそこでクリックしたら断られるか)を添える。
   */
  layerState(src: PanoMaskLayerSource): PanoMaskLayerState {
    const pano = this.#deps.pano();
    if (pano === null) return EMPTY_STATE;
    const s = this.#deps.session();
    const shape = s?.shape() ?? null;
    const editingId = s === null || shape === null || s.away() ? null : (s.start.id ?? MASK_PANO_DRAFT_ID);
    const masks = src.masks
      .filter((m) => m.imageId === pano.imageId)
      .map((m) => ({ id: m.id, shape: m.mask.shape, editing: m.id === editingId, outlined: src.outlined.has(m.id), hover: m.id === src.hoverId }));
    let draft: PanoMaskLayerDraft | null = null;
    let handles: PanoMaskLayerHandle[] = [];
    if (s !== null && shape === null && (s.imageId() === null || s.imageId() === pano.imageId)) {
      draft = this.#draft(s);
      if (draft !== null) {
        const closable = draft.closable;
        handles = draft.points.map((at, i) => ({ at, selected: closable && i === 0, kind: draft!.kind === 'rect' ? 'corner' : 'vertex' }));
      }
    } else if (s !== null && shape !== null && !s.away() && s.mode() === 'shape') {
      const selected = s.selected();
      handles = maskPanoHandles(shape).map((h) => ({ at: h.at, kind: h.handle.kind, selected: h.handle.kind === 'vertex' && h.handle.index === selected }));
    }
    return { pano, masks, draft, handles, fill: src.fill };
  }

  #draft(s: MaskPanoSession): PanoMaskLayerDraft | null {
    const d = s.draft();
    const points = d.kind === 'rect' ? (d.phase === 'corner' ? [d.first] : []) : d.points;
    if (points.length === 0) return null;
    const c = this.#cursor;
    const cursor = c === null ? null : this.#latLon(c[0], c[1]);
    if (c === null || cursor === null) return { kind: d.kind, points, cursor: null, invalid: false, closable: false };
    const closable = d.kind === 'polygon' && points.length >= 3 && this.#onFirst(s, c[0], c[1]);
    // そこでクリックしたときの結果(ダブルクリックとみなさないよう前のクリックは渡さない)。
    const r = stepPanoMaskTool(d, { type: 'click', at: cursor, onFirst: closable, time: 0, x: c[0], y: c[1] }, null);
    return { kind: d.kind, points, cursor, invalid: r.rejected !== undefined, closable };
  }
}
