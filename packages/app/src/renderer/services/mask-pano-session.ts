// パノラマの 2D マスクのセッション(詳細設計 §73.21)。置き方(pano-mask-tool.ts の状態機械)と整え方・属性・保存の状態を signal で持ち、
// スペースクリアの「よそのセッション」(HideForeignSession。§62.28.7)を満たす。保存の中身(どの項目を読んだ値へ当てるか)は MaskService が作る。
import { computed, signal, type Signal, type Type, type WritableSignal } from '@angular/core';
import type { Mask2dPanorama, Mask2dShape } from '../../shared/be-core.ts';
import type { MaskPanoProblem } from '../../shared/mask-pano.ts';
import { maskPanoProblem } from '../../shared/mask-pano.ts';
import { centerOf, rectToPolygon, removeVertex } from '../../shared/mask-pano-shape.ts';
import type { Point2 } from '../../shared/be-core.ts';
import type { RightSectionId } from '../../shared/right-sections.ts';
import { nameIssue } from '../view/hide-volume-session.ts';
import { stepPanoMaskTool, type PanoMaskDraft, type PanoMaskToolEvent } from '../view/pano-mask-tool.ts';
import type { HideForeignSession } from './hide-volume.service.ts';

/** 追加のセッションで置いた(まだ保存していない)マスクの、プレビューと塗りの間だけの id(§73.21.4)。保存のときは newId の id を使う。 */
export const MASK_PANO_DRAFT_ID = 'sv-mask-pano-draft';

export type MaskPanoMode = 'move' | 'shape' | 'attributes';
/** 操作パネルの知らせの行(§73.21.2)。 */
export type MaskPanoNotice = MaskPanoProblem | 'panoChanged' | 'saveFailed';
/** [保存]を押せない理由(§73.21.3)。 */
export type MaskPanoSaveBlock = 'notPlaced' | 'invalid' | 'nameEmpty' | 'nameTooLong';

/** セッションを始めるときの値(編集は読んだ値、追加は既定の値)。 */
export interface MaskPanoStart {
  readonly kind: 'create' | 'edit';
  /** 直すマスクの id(追加は null)。 */
  readonly id: string | null;
  /** 置く形(追加のとき。編集は読んだ形の type)。 */
  readonly tool: 'rect' | 'polygon';
  /** 名前の欄の始めの値(名前の無いマスクは表示の名前)。 */
  readonly name: string;
  readonly shape: Mask2dShape | null;
  readonly panorama: Mask2dPanorama;
  /** 描く先(追加は null で、1 つ目の点で決める)。 */
  readonly imageId: number | null;
}

export interface MaskPanoSessionDeps {
  /** 宿の題(言語の替わりに追随する)。 */
  readonly title: Signal<string>;
  readonly body: Type<unknown> | null;
  /** 今のパノラマの imageId(パノラマの表示でなければ null)。signal を読む(away が追随する)。 */
  currentImageId(): number | null;
  /** 描く先のパノラマへ移り、center([緯度, 経度])を向く(view)。 */
  open(imageId: number, center: Point2): void;
  /** 保存(MaskService が書く。書けたら真)。 */
  save(session: MaskPanoSession): Promise<boolean>;
  /** セッションを終えた(保存・キャンセル)。持ち主が枠から外す。 */
  end(session: MaskPanoSession): void;
}

/** パノラマの処理の欄を替えた値(patchMaskPanorama と同じ規則を MaskService から渡す)。 */
export type MaskPanoPatch = (current: Mask2dPanorama, patch: Partial<Mask2dPanorama>) => Mask2dPanorama;

export class MaskPanoSession implements HideForeignSession {
  readonly key = 'maskPano';
  readonly section: RightSectionId = 'mask';
  readonly kind: 'create' | 'edit';
  readonly start: MaskPanoStart;
  readonly title: Signal<string>;
  readonly body: Type<unknown> | null;
  readonly #deps: MaskPanoSessionDeps;
  readonly #patch: MaskPanoPatch;
  /** 1 つ前のクリック(ダブルクリックの判定。受けなかったクリック・キーの後は消す。§73.20.2)。 */
  #last: { time: number; x: number; y: number } | null = null;
  /** 保存の応えを待つ間(2 度目の保存と操作を捨てる)。 */
  #saving = false;
  #ended = false;

  /** 描く先(1 つ目の点で決める。編集は読んだパノラマ)。 */
  readonly imageId: WritableSignal<number | null>;
  /** 置いている途中の下書き(置いた後は置く前の値のまま)。 */
  readonly draft: WritableSignal<PanoMaskDraft>;
  /** 置いた形(置く前は null)。 */
  readonly shape: WritableSignal<Mask2dShape | null>;
  readonly mode = signal<MaskPanoMode>('shape');
  readonly name: WritableSignal<string>;
  readonly panorama: WritableSignal<Mask2dPanorama>;
  /** 選んだ頂点(多角形の形状編集)。 */
  readonly selected = signal<number | null>(null);
  readonly notice = signal<MaskPanoNotice | null>(null);
  /** 置いた後で、今のパノラマが描く先でない(ハンドルと形を出さず「そのパノラマへ戻る」を出す。§73.21.2)。 */
  readonly away: Signal<boolean>;
  readonly saveBlock: Signal<MaskPanoSaveBlock | null>;

  constructor(start: MaskPanoStart, deps: MaskPanoSessionDeps, patch: MaskPanoPatch) {
    this.start = start;
    this.kind = start.kind;
    this.#deps = deps;
    this.#patch = patch;
    this.title = deps.title;
    this.body = deps.body;
    this.imageId = signal(start.imageId);
    this.draft = signal<PanoMaskDraft>(start.tool === 'rect' ? { kind: 'rect', phase: 'before' } : { kind: 'polygon', points: [] });
    this.shape = signal(start.shape);
    this.name = signal(start.name);
    this.panorama = signal(start.panorama);
    this.away = computed(() => this.shape() !== null && deps.currentImageId() !== this.imageId());
    this.saveBlock = computed<MaskPanoSaveBlock | null>(() => {
      const shape = this.shape();
      if (shape === null) return 'notPlaced';
      // 読んだ形のまま(触っていない)なら確かめない(bundle-editor の古い形を、名前・処理だけの保存で断らない。§73.18.3)。
      if (shape !== start.shape && maskPanoProblem(shape) !== null) return 'invalid';
      return nameIssue(this.name());
    });
  }

  /** 置いた後か。 */
  #placed(): boolean {
    return this.shape() !== null;
  }

  /** 操作を受けるか(保存の応えを待つ間・終えた後は受けない)。 */
  #open(): boolean {
    return !this.#saving && !this.#ended;
  }

  // ---- 置き方(§73.21.1) ----

  /** 置く前・置いている途中の入力(クリック・ダブルクリック・キー)。置いた後と、パノラマの表示でないときのクリックは受けない。 */
  input(e: PanoMaskToolEvent): void {
    if (!this.#open() || this.#placed()) return;
    if (e.type === 'panoChanged') {
      this.panoChanged();
      return;
    }
    const now = this.#deps.currentImageId();
    // 移りの扱いで出した知らせを、このクリックで下ろさない(effect より先にクリックが届いても「パノラマを移った」を見せる。§73.21.2)。
    let moved = false;
    if (e.type === 'click') {
      if (now === null) return;
      // 描く先と違うパノラマのクリックは、先に移りの扱い(点を捨てる)をしてから受ける。
      if (this.imageId() !== null && this.imageId() !== now) {
        this.panoChanged();
        moved = this.notice() === 'panoChanged';
      }
    }
    const r = stepPanoMaskTool(this.draft(), e, e.type === 'click' ? this.#last : null);
    if (r.quit) {
      this.cancel();
      return;
    }
    if (r.rejected !== undefined) {
      this.#last = null;
      this.notice.set(r.rejected);
      return;
    }
    this.#last = e.type === 'click' ? { time: e.time, x: e.x, y: e.y } : null;
    if (r.placed !== undefined) {
      this.#last = null;
      this.draft.set(r.draft);
      this.shape.set(r.placed);
      this.mode.set('shape');
      this.notice.set(null);
      return;
    }
    if (r.draft === this.draft()) return;
    this.draft.set(r.draft);
    if (!moved) this.notice.set(null);
    // 1 つ目の点で描く先を決め、点が無くなれば外す(置く前に戻る)。
    const empty = r.draft.kind === 'rect' ? r.draft.phase === 'before' : r.draft.points.length === 0;
    if (empty) this.imageId.set(null);
    else if (this.imageId() === null) this.imageId.set(now);
  }

  /**
   * 表示しているパノラマが替わった(MaskService.panoMoved から。§73.21.2)。置いている途中で描く先から外れたら点を捨てて panoChanged を出す。
   * 置いた後は何もしない(away が追随する)。
   */
  panoChanged(): void {
    if (!this.#open() || this.#placed()) return;
    const target = this.imageId();
    if (target === null || this.#deps.currentImageId() === target) return;
    const r = stepPanoMaskTool(this.draft(), { type: 'panoChanged' }, null);
    this.#last = null;
    this.draft.set(r.draft);
    this.imageId.set(null);
    if (r.discarded) this.notice.set('panoChanged');
  }

  // ---- 整える・属性(§73.21.3) ----

  /** モードを替える(置いた後だけ)。 */
  setMode(mode: MaskPanoMode): void {
    if (!this.#open() || !this.#placed() || this.mode() === mode) return;
    this.mode.set(mode);
    this.selected.set(null);
  }

  setName(name: string): void {
    if (this.#open()) this.name.set(name);
  }

  /** パノラマの処理の欄を替える(patchMaskPanorama の規則)。 */
  setPanorama(patch: Partial<Mask2dPanorama>): void {
    if (this.#open()) this.panorama.set(this.#patch(this.panorama(), patch));
  }

  /** 持ち手からの形の置き換え(dragMaskPano が受け付けた形。置く前は受けない)。 */
  setShape(shape: Mask2dShape, notice: MaskPanoNotice | null = null): void {
    if (!this.#open() || !this.#placed()) return;
    this.shape.set(shape);
    this.notice.set(notice);
  }

  /** 形を変えずに知らせだけを出す(持ち手が拒んだとき)。 */
  reject(problem: MaskPanoProblem): void {
    if (this.#open()) this.notice.set(problem);
  }

  selectVertex(index: number | null): void {
    if (this.#open() && this.#placed()) this.selected.set(index);
  }

  /**
   * 選んだ頂点を消す(多角形の形状編集。3 個より少なくしない)。除いた形が maskPanoProblem に掛かる(自己交差など)なら
   * 除かず、その問題を知らせにして形と選んだ頂点をそのままにする(詳細設計 §73.21.3)。
   */
  removeSelected(): void {
    const shape = this.shape();
    const i = this.selected();
    if (!this.#open() || shape === null || shape.type !== 'polygon' || this.mode() !== 'shape' || i === null) return;
    const r = removeVertex(shape, i);
    // Mask2dShape は知らない項目の索引を持つので、'rejected' の有無では型が絞れない。値で見分ける。
    if (r.rejected === 'tooFew') {
      this.notice.set('tooFew');
      return;
    }
    const problem = maskPanoProblem(r as Mask2dShape);
    if (problem !== null) {
      this.notice.set(problem);
      return;
    }
    this.shape.set(r as Mask2dShape);
    this.selected.set(null);
    this.notice.set(null);
  }

  /** 「領域をポリゴンにする」(矩形のとき)。 */
  toPolygon(): void {
    const shape = this.shape();
    if (!this.#open() || shape === null || shape.type !== 'rect') return;
    this.shape.set(rectToPolygon(shape));
    this.selected.set(null);
    this.notice.set(null);
  }

  // ---- 保存・終わり(§73.21.3) ----

  /** [保存]。押せない理由があれば何もしない。書けたら終え、断られたら notice を saveFailed にして続ける。 */
  async save(): Promise<void> {
    if (!this.#open() || this.saveBlock() !== null) return;
    this.#saving = true;
    const done = await this.#deps.save(this).catch((error: unknown) => {
      console.error('[site-vantage] maskPanoSaveFailed', error);
      return false;
    });
    this.#saving = false;
    if (this.#ended) return;
    if (!done) {
      this.notice.set('saveFailed');
      return;
    }
    this.#end();
  }

  /** 保存せずに終える(×・[キャンセル]・Esc・§62.4.9 の契機)。 */
  cancel(): void {
    if (!this.#ended) this.#end();
  }

  /** 題のダブルクリック・「そのパノラマへ戻る」: 置いた後なら描く先のパノラマへ移り、形の中心を向く。 */
  view(): void {
    const shape = this.shape();
    const target = this.imageId();
    if (this.#ended || shape === null || target === null) return;
    this.#deps.open(target, centerOf(shape));
  }

  #end(): void {
    this.#ended = true;
    this.#deps.end(this);
  }
}
