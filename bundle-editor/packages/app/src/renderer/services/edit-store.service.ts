// 編集の状態(詳細設計 §2.11・§4.26・§5.19〜§5.21)。正はプロジェクトの値で ProjectStore.value が持ち、ここは道具・選択・下書き・
// 知らせの行・強調とプレビューの ON / OFF を持つ。操作は mask-ops で値にして ProjectStore.setValue と EditHistory.push を 1 か所で行う。
// 書き出し中(readOnly)は操作を受けない。
import { computed, signal } from '@angular/core';
import type { Mask2d, Mask2dShape, Point2, Vec3, Volume, VolumePlane, VolumeShape } from '@bundle-editor/core/geometry';
import { isSelfIntersecting, normalizeMask2d } from '@bundle-editor/core/geometry';
import { EditHistory, type HistoryEntry } from '../edit/edit-history.ts';
import type { Handle } from '../edit/handles.ts';
import {
  addMask2d,
  addVolume,
  findMask,
  MIN_HEIGHT,
  newMask2d,
  nextMask2dName,
  newVolume,
  nextVolumeName,
  removeMask,
  replaceMask2d,
  replaceVolume,
  round3,
  setMask2dName,
  setMask2dPanorama,
  setVolumeAttrs,
  toPolygon,
  type Mask2dPanoramaPatch,
  type MaskSet,
  type ProjectValue,
  type VolumeAttrs,
} from '../edit/mask-ops.ts';
import {
  clickPolygon,
  closePolygon,
  popPolygon,
  releaseRect,
  startPolygon,
  startRect,
  type LonMode,
  type PlacingDraft,
  type PolygonDraft,
  type RejectReason,
} from '../edit/placement.ts';
import { clickFreeStep } from '../edit/free-volume.ts';
import type { FreePlaneInput } from '../edit/mask-ops.ts';
import { releaseVertical as releaseVerticalStep, startVertical } from '../edit/vertical-volume.ts';
import type { ProjectStore } from './project-store.service.ts';
import type { ViewMode } from './navigation.service.ts';

export type EditTool = 'select' | 'volumeRect' | 'volumePolygon' | 'volumeVertical' | 'volumeFree' | 'maskRect' | 'maskPolygon';

/**
 * 道具がその表示の道具の列にあるか(機能設計 §2.17・§2.29.1 の表。「選ぶ」はどちらにもある)。表示を切り替えたとき、合わない道具だけを
 * 「選ぶ」へ戻す(「+ ボリューム」「+ 2D マスク」が表示を切り替えて選んだ道具は残す)。垂直・自由のボリュームは点群表示だけ。
 */
export function toolFitsMode(tool: EditTool, mode: ViewMode): boolean {
  if (tool === 'select') return true;
  return mode === 'cloud' ? tool === 'volumeRect' || tool === 'volumePolygon' || tool === 'volumeVertical' || tool === 'volumeFree' : tool === 'maskRect' || tool === 'maskPolygon';
}

export interface EditSelection {
  readonly id: string;
  /** 選んでいる多角形の頂点の番号(無ければ null)。 */
  readonly vertex: number | null;
}

/** ハンドルのドラッグの下書き。original は押した時点の形、current は今の形(値と履歴には触らない)。 */
export interface DragDraft {
  readonly id: string;
  readonly handle: Handle;
  readonly original: Volume | Mask2d;
  readonly current: Volume | Mask2d;
  readonly moved: boolean;
}

/** 置いている途中のもの(型の正は placement.ts。詳細設計 §2.11)。 */
export type { PlacingDraft };

export interface EditStoreDeps {
  readonly project: ProjectStore;
  /** 「ボリューム」の文言(置いた時点の辞書の文言で値に書く。詳細設計 §3.16)。 */
  volumeLabel(): string;
  mask2dLabel(): string;
  newId?(): string;
  history?: EditHistory;
}

/** キーの入力(AppShell が受けて渡す)。 */
export interface EditKey {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
}

/** 文字を打たない input の type(チェックボックス・ボタンなど。フォーカスがあっても編集のキーを止めない)。 */
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file', 'image', 'hidden']);

/**
 * 文字の入力欄にフォーカスがあるか(機能設計 §2.17 のキー: 入力欄の中の取り消しは入力欄に任せる)。文字を打つ input・textarea・select・
 * contenteditable は真、チェックボックス・ボタンなど文字を打たない input とほかの要素は偽(AppShell が編集のキーを渡すかを決める)。
 */
export function textEntryFocused(element: { readonly tagName: string; readonly type?: string; readonly isContentEditable?: boolean } | null): boolean {
  if (element === null) return false;
  const tag = element.tagName.toUpperCase();
  if (tag === 'INPUT') return !NON_TEXT_INPUT_TYPES.has((element.type ?? '').toLowerCase());
  return tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable === true;
}

/** 2D マスクの対象(今の地点のデータセットと番号)。 */
export interface Mask2dTarget {
  readonly dataset: string;
  readonly index: number;
}

export class EditStore {
  readonly #project: ProjectStore;
  /** 2D マスクの多角形を閉じたときの対象を引く口(ビューが attachEdit でつなぐ。無ければ足さない)。 */
  #mask2dTarget: () => Mask2dTarget | null = () => null;
  readonly #history: EditHistory;
  readonly #volumeLabel: () => string;
  readonly #mask2dLabel: () => string;
  readonly #newId: () => string;
  readonly tool = signal<EditTool>('select');
  readonly selection = signal<EditSelection | null>(null);
  readonly placing = signal<PlacingDraft | null>(null);
  readonly drag = signal<DragDraft | null>(null);
  /** 知らせの行(受け付けなかった理由。次の操作で消す)。 */
  readonly notice = signal<RejectReason | null>(null);
  readonly highlight = signal(false);
  readonly preview = signal(false);
  /** 書き出し中は操作を受けない。 */
  readonly readOnly = signal(false);
  readonly #historyVersion = signal(0);
  readonly canUndo = computed(() => (this.#historyVersion(), !this.readOnly() && this.#history.canUndo));
  readonly canRedo = computed(() => (this.#historyVersion(), !this.readOnly() && this.#history.canRedo));

  constructor(deps: EditStoreDeps) {
    this.#project = deps.project;
    this.#history = deps.history ?? new EditHistory();
    this.#volumeLabel = deps.volumeLabel;
    this.#mask2dLabel = deps.mask2dLabel;
    this.#newId = deps.newId ?? (() => crypto.randomUUID());
    deps.project.onReset(() => this.clear());
  }

  /** 今のプロジェクトの値(無ければ null)。 */
  value(): ProjectValue | null {
    const v = this.#project.value() as ProjectValue | null;
    return v === null || typeof v !== 'object' || !Array.isArray(v.volumes) ? null : v;
  }

  /** 開く・新規・閉じるで呼ぶ(ProjectStore の onReset から)。履歴を空にし、道具・選択・下書き・切り替えを既定へ戻す。 */
  clear(): void {
    this.#history.clear();
    this.#bumpHistory();
    this.tool.set('select');
    this.selection.set(null);
    this.placing.set(null);
    this.drag.set(null);
    this.notice.set(null);
    this.highlight.set(false);
    this.preview.set(false);
  }

  /** 途中のもの(置いている途中・ドラッグ中)を捨てる。ドラッグは押した時点の形へ戻す(値に触らないので下書きを捨てるだけ)。 */
  cancelPending(): void {
    this.placing.set(null);
    this.drag.set(null);
  }

  /** 2D マスクの対象を引く口をつなぐ(null で外す)。 */
  setMask2dTarget(fn: (() => Mask2dTarget | null) | null): void {
    this.#mask2dTarget = fn ?? (() => null);
  }

  setTool(tool: EditTool): void {
    if (this.readOnly() && tool !== 'select') return;
    this.cancelPending();
    this.notice.set(null);
    this.tool.set(tool);
  }

  select(id: string | null, vertex: number | null = null): void {
    this.notice.set(null);
    this.selection.set(id === null ? null : { id, vertex });
  }

  // ---- 1 か所の書き込み ----

  /** 値へ入れて履歴に積む(1 操作)。書き出し中・値が変わらないときは何もせず偽。 */
  #apply(next: ProjectValue): boolean {
    const current = this.value();
    if (this.readOnly() || current === null || next === current) return false;
    const entry: HistoryEntry = { before: setOf(current), after: setOf(next) };
    this.#project.setValue(next);
    this.#history.push(entry);
    this.#bumpHistory();
    this.#dropMissingSelection(next);
    return true;
  }

  #bumpHistory(): void {
    this.#historyVersion.update((n) => n + 1);
  }

  #dropMissingSelection(value: ProjectValue): void {
    const sel = this.selection();
    if (sel !== null && findMask(value, sel.id) === null) this.selection.set(null);
  }

  // ---- 足す・消す・属性 ----

  /** ボリュームを置き終えた(既定の名前・処理・高さで足して選ぶ)。面を渡せば垂直か自由のボリューム(厚みは面の手前と奥へ 0.1 m ずつ)。 */
  addVolume(shape: VolumeShape, floorZ: number, plane?: Pick<VolumePlane, 'origin' | 'headingDeg'> | FreePlaneInput): Volume | null {
    const value = this.value();
    if (value === null || this.readOnly()) return null;
    const name = nextVolumeName(value.volumes, this.#volumeLabel());
    const volume =
      plane === undefined
        ? newVolume({ id: this.#newId(), name, shape, floorZ })
        : newVolume({ id: this.#newId(), name, shape, plane });
    if (!this.#apply(addVolume(value, volume))) return null;
    this.tool.set('select');
    this.select(volume.id);
    return volume;
  }

  /** 2D マスクを置き終えた(今の地点を対象にして選ぶ)。 */
  addMask2d(target: Mask2dTarget, shape: Mask2dShape): Mask2d | null {
    const value = this.value();
    if (value === null || this.readOnly()) return null;
    const mask = newMask2d({ id: this.#newId(), name: nextMask2dName(value.masks2d, this.#mask2dLabel()), target, shape });
    if (!this.#apply(addMask2d(value, mask))) return null;
    this.tool.set('select');
    this.select(mask.id);
    return mask;
  }

  /** マスクを消す(省けば選択中のもの)。 */
  remove(id: string | null = this.selection()?.id ?? null): boolean {
    const value = this.value();
    if (value === null || id === null) return false;
    return this.#apply(removeMask(value, id));
  }

  /** 選んでいる多角形の頂点を消す(3 点より少なくはしない)。 */
  removeVertex(): boolean {
    const value = this.value();
    const sel = this.selection();
    if (value === null || sel === null || sel.vertex === null) return false;
    const found = findMask(value, sel.id);
    if (found === null || found.mask.shape.type !== 'polygon' || found.mask.shape.points.length <= 3) return false;
    const points = found.mask.shape.points.filter((_, i) => i !== sel.vertex);
    const done =
      found.kind === 'volume'
        ? this.#apply(replaceVolume(value, { ...found.mask, shape: { ...found.mask.shape, points } } as Volume))
        : this.#apply(replaceMask2d(value, { ...found.mask, shape: { ...found.mask.shape, points } } as Mask2d));
    if (done) this.selection.set({ id: sel.id, vertex: null });
    return done;
  }

  /**
   * 属性の確定(1 操作)。空の名前と、上面 − 底面が 0.01 m に満たない高さは値を変えずに偽を返す(入力欄を元へ戻すのは部品)。
   * 高さは 0.001 m に丸める。
   */
  setAttrs(id: string, attrs: VolumeAttrs): boolean {
    const value = this.value();
    const volume = value?.volumes.find((v) => v.id === id);
    if (value === null || volume === undefined) return false;
    if (attrs.name !== undefined && attrs.name.trim() === '') return false;
    const zBottom = round3(attrs.zBottom ?? volume.zBottom);
    const zTop = round3(attrs.zTop ?? volume.zTop);
    if ((attrs.zBottom !== undefined || attrs.zTop !== undefined) && round3(zTop - zBottom) < MIN_HEIGHT) return false;
    return this.#apply(setVolumeAttrs(value, id, attrs));
  }

  /** 2D マスクの名前の確定(1 操作。空の名前と変わらない名前は偽)。 */
  setMask2dName(id: string, name: string): boolean {
    const value = this.value();
    return value !== null && name.trim() !== '' && this.#apply(setMask2dName(value, id, name));
  }

  /** 2D マスクのパノラマへの処理の確定(1 操作。変わらなければ偽)。 */
  setMask2dPanorama(id: string, patch: Mask2dPanoramaPatch): boolean {
    const value = this.value();
    return value !== null && this.#apply(setMask2dPanorama(value, id, patch));
  }

  /** 多角形にする(1 操作)。 */
  toPolygon(id: string): boolean {
    const value = this.value();
    return value !== null && this.#apply(toPolygon(value, id));
  }

  // ---- ドラッグ ----

  /** ハンドルを押した(押した時点の形を下書きに写す)。頂点は選ぶ。 */
  beginDrag(id: string, handle: Handle): boolean {
    const value = this.value();
    const found = value === null ? null : findMask(value, id);
    if (found === null || this.readOnly()) return false;
    this.notice.set(null);
    this.drag.set({ id, handle, original: found.mask, current: found.mask, moved: false });
    if (handle.kind === 'vertex') this.selection.set({ id, vertex: handle.index });
    return true;
  }

  /** ドラッグの間の形(下書きだけを作り直す)。 */
  dragTo(next: Volume | Mask2d): void {
    const d = this.drag();
    if (d === null) return;
    this.drag.set({ ...d, current: next, moved: true });
  }

  /** 今の下書きが自己交差か(輪郭を赤くする・重ね表示を送らない)。 */
  dragInvalid(): boolean {
    const d = this.drag();
    return d !== null && shapeRejected(d.current) !== null;
  }

  /**
   * 離した。動かさずに離したなら何もしない。多角形が自己交差(2D は極も)なら押した時点の形へ戻して知らせる(履歴に入れない)。
   * そうでなければ値へ書き込み、1 操作として積む。
   */
  endDrag(): boolean {
    const d = this.drag();
    this.drag.set(null);
    const value = this.value();
    if (d === null || value === null || !d.moved) return false;
    const problem = shapeRejected(d.current);
    if (problem !== null) {
      this.notice.set(problem);
      return false;
    }
    const isVolume = value.volumes.some((v) => v.id === d.id);
    return this.#apply(isVolume ? replaceVolume(value, d.current as Volume) : replaceMask2d(value, d.current as Mask2d));
  }

  /** Esc のドラッグ: 押した時点の形へ戻すだけ。 */
  cancelDrag(): void {
    this.drag.set(null);
  }

  // ---- 置く ----

  /**
   * 矩形を押した(3D は床の点、2D は [緯度, 経度])。下書きが無ければ pressed で始め、1 つ目の角を置いた後(armed)なら始め直さない。
   */
  beginRect(target: 'volume' | 'mask2d', start: Point2, floorZ = 0, lonMode: LonMode = 'short'): void {
    if (this.readOnly() || this.placing()?.kind === 'rect') return;
    this.notice.set(null);
    this.placing.set(startRect(target, start, floorZ, lonMode));
  }

  /** 矩形の対角を追う(押している間とホバー)。 */
  moveRect(current: Point2): void {
    const p = this.placing();
    if (p?.kind === 'rect') this.placing.set({ ...p, current });
  }

  /**
   * 矩形を離した(current は離した位置の平面の座標、直せなければ null。click は押してから離すまでの動きがクリックだったか)。
   * 置き終えたら、3D は下書きの床の高さで、2D は今の地点を対象にして足して形を返す。そうでなければ 1 つ目の角を置いたまま待つ(null)。
   */
  releaseRect(current: Point2 | null, click: boolean): Volume | Mask2d | null {
    const p = this.placing();
    if (p?.kind !== 'rect' || this.readOnly()) return null;
    const step = releaseRect(p, current, click);
    if (step.kind === 'armed') {
      this.placing.set(step.draft);
      return null;
    }
    this.placing.set(null);
    if (p.target === 'volume') return this.addVolume(step.shape as Extract<VolumeShape, { type: 'rect' }>, p.floorZ);
    const target = this.#mask2dTarget();
    return target === null ? null : this.addMask2d(target, step.shape as Extract<Mask2dShape, { type: 'rect' }>);
  }

  /**
   * 多角形のクリック(最初の頂点で始める)。閉じたら(最初の頂点の近く)値へ足して形を返す。
   * 閉じ方(最初の頂点・ダブルクリック・Enter)によらず、足すのはここ(#polygonStep)の 1 か所。
   */
  clickPolygon(target: 'volume' | 'mask2d', point: Point2, pxToFirst: number, floorZ = 0, lonMode: LonMode = 'short'): readonly Point2[] | null {
    if (this.readOnly()) return null;
    const p = this.placing();
    this.notice.set(null);
    if (p?.kind !== 'polygon') {
      this.placing.set({ kind: 'polygon', draft: startPolygon(target, point, floorZ, lonMode) });
      return null;
    }
    return this.#polygonStep(p.draft, clickPolygon(p.draft, point, pxToFirst));
  }

  /** Enter・ダブルクリックで閉じる(閉じたら値へ足して形を返す)。 */
  closePolygon(): readonly Point2[] | null {
    const p = this.placing();
    if (p?.kind !== 'polygon') return null;
    return this.#polygonStep(p.draft, closePolygon(p.draft));
  }

  /**
   * 閉じたら、3D は下書きの床の高さで、2D は今の地点を対象にして足す(置き終える。下書きを捨てる前の draft から読む)。
   */
  #polygonStep(draft: PolygonDraft, step: ReturnType<typeof clickPolygon>): readonly Point2[] | null {
    if (step.kind === 'rejected') {
      this.notice.set(step.reason);
      return null;
    }
    if (step.kind === 'added') {
      this.placing.set({ kind: 'polygon', draft: step.draft });
      return null;
    }
    this.placing.set(null);
    const shape = { type: 'polygon' as const, points: [...step.points] };
    if (draft.kind === 'volume') this.addVolume(shape, draft.floorZ);
    else {
      const target = this.#mask2dTarget();
      if (target !== null) this.addMask2d(target, shape);
    }
    return step.points;
  }

  // ---- 垂直の矩形(詳細設計 §4.56・§5.44) ----

  /** 垂直の矩形を押した(点群の点)。1 つ目の角を置いた後(armed)なら始め直さない。 */
  beginVertical(start: Vec3): void {
    if (this.readOnly() || this.placing()?.kind === 'vertical') return;
    this.notice.set(null);
    this.placing.set(startVertical(start));
  }

  /** カーソルの下の点を追う(押している間とホバー。点が無ければ null)。 */
  moveVertical(current: Vec3 | null): void {
    const p = this.placing();
    if (p?.kind === 'vertical') this.placing.set({ ...p, current });
  }

  /**
   * 垂直の矩形を離した(current は離した位置の点、無ければ null。click は押してから離すまでの動きがクリックだったか。camera は点群表示のカメラの位置)。
   * 置けたら面と矩形でボリュームを足して返す(1 操作)。理由つきで待つときは知らせの行に出す。
   */
  releaseVertical(current: Vec3 | null, click: boolean, camera: Vec3): Volume | null {
    const p = this.placing();
    if (p?.kind !== 'vertical' || this.readOnly()) return null;
    const step = releaseVerticalStep(p, current, click, camera);
    if (step.kind === 'armed') {
      this.placing.set(step.draft);
      if (step.reason !== null) this.reject(step.reason);
      return null;
    }
    this.placing.set(null);
    return this.addVolume(step.placement.shape, 0, step.placement.plane);
  }

  // ---- 自由の矩形(詳細設計 §4.71・§5.54) ----

  /** カーソルの下の点を追う(点が無ければ null)。 */
  moveFree(current: Vec3 | null): void {
    const p = this.placing();
    if (p?.kind === 'free') this.placing.set({ ...p, current });
  }

  /**
   * 自由の点を 1 つ受ける(point は離した位置の点、無ければ null。camera は点群表示のカメラの位置)。3 点目で置けたら面と矩形でボリュームを足して返す(1 操作)。
   * 受け付けたら知らせを消し、理由つきで待つときは知らせの行に出す。
   */
  clickFree(point: Vec3 | null, camera: Vec3): Volume | null {
    const p = this.placing();
    if (this.readOnly() || (p !== null && p.kind !== 'free')) return null;
    const step = clickFreeStep(p, point, camera);
    if (step.kind === 'draft') {
      this.placing.set(step.draft);
      if (step.reason !== null) this.reject(step.reason);
      else this.notice.set(null);
      return null;
    }
    this.placing.set(null);
    this.notice.set(null);
    return this.addVolume(step.placement.shape, 0, step.placement.plane);
  }

  /** 置いている途中の床の点の高さ(3D の多角形を閉じたとき。垂直・自由の矩形は床の高さを持たないので 0)。 */
  placingFloorZ(): number {
    const p = this.placing();
    return p === null || p.kind === 'vertical' || p.kind === 'free' ? 0 : p.kind === 'rect' ? p.floorZ : p.draft.floorZ;
  }

  /** 知らせの行に出す(点の無い所から始めた等)。 */
  reject(reason: RejectReason): void {
    this.notice.set(reason);
  }

  // ---- 取り消し ----

  undo(): boolean {
    return this.#travel(true);
  }

  redo(): boolean {
    return this.#travel(false);
  }

  #travel(back: boolean): boolean {
    if (this.readOnly()) return false;
    this.cancelPending();
    const value = this.value();
    if (value === null) return false;
    const entry = back ? this.#history.undo() : this.#history.redo();
    this.#bumpHistory();
    if (entry === null) return false;
    const from = back ? entry.after : entry.before;
    const to = back ? entry.before : entry.after;
    // export は今の値のまま(書き出し設定は履歴の外)。
    const next: ProjectValue = { ...value, volumes: to.volumes, masks2d: to.masks2d };
    this.#project.setValue(next);
    this.selection.set(firstChanged(from, to));
    return true;
  }

  // ---- キー ----

  /** キーを受ける(受けたら真)。入力欄にフォーカスがあるとき・書き出し中は AppShell が渡さない。 */
  handleKey(k: EditKey): boolean {
    const mod = k.ctrlKey === true || k.metaKey === true;
    const key = k.key.toLowerCase();
    if (mod && key === 'z') return k.shiftKey === true ? this.redo() : this.undo();
    if (mod) return false;
    if (k.key === 'Escape') {
      if (this.placing() !== null) this.placing.set(null);
      else if (this.drag() !== null) this.cancelDrag();
      else if (this.tool() !== 'select') this.tool.set('select');
      else if (this.selection() !== null) this.selection.set(null);
      else return false;
      return true;
    }
    if (k.key === 'Enter') return this.closePolygon() !== null || this.placing()?.kind === 'polygon';
    if (k.key === 'Delete' || k.key === 'Backspace') {
      const p = this.placing();
      if (p?.kind === 'polygon' && k.key === 'Backspace') {
        const draft = popPolygon(p.draft);
        this.placing.set(draft === null ? null : { kind: 'polygon', draft });
        return true;
      }
      if ((this.selection()?.vertex ?? null) !== null && this.removeVertex()) return true;
      return this.remove();
    }
    return false;
  }
}

function setOf(value: ProjectValue): MaskSet {
  return { volumes: value.volumes, masks2d: value.masks2d };
}

/** 前後で参照の変わったマスクの id のうち、操作の後の値にある最初のもの(ボリューム → 2D マスクの順)。 */
function firstChanged(from: MaskSet, to: MaskSet): EditSelection | null {
  const before = new Map<string, unknown>([...from.volumes.map((v) => [v.id, v] as const), ...from.masks2d.map((m) => [m.id, m] as const)]);
  for (const m of [...to.volumes, ...to.masks2d]) {
    if (before.get(m.id) !== m) return { id: m.id, vertex: null };
  }
  return null;
}

/** 形を受け付けない理由(多角形の自己交差、2D は極も)。無ければ null。 */
function shapeRejected(mask: Volume | Mask2d): RejectReason | null {
  if ('target' in mask) {
    try {
      normalizeMask2d(mask as Mask2d);
      return null;
    } catch (error) {
      return (error as { code?: string }).code === 'MASK2D_ENCLOSES_POLE' ? 'pole' : 'selfIntersect';
    }
  }
  return mask.shape.type === 'polygon' && isSelfIntersecting(mask.shape.points) ? 'selfIntersect' : null;
}
