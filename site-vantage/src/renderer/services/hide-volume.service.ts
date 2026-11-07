// スペースクリアの一覧・入切・下書き(描く・直す)・保存・2D フロアマップの移動(詳細設計 §62.7、機能設計 §62.3・§62.4・§62.7・§62.8)。
// 立体の正はこの signal で、保存は保存・削除・入切・すべての入切・地図のドラッグを離した時に settings:update の hideVolume で列を丸ごと書く。
// ポリゴンの操作は体積の計測と同じ polygon-editor.ts の関数を当てる(VolumeService と同じ流れ)。
import { computed, signal } from '@angular/core';
import { HIDE_VOLUME_LIMITS, findHideVolumes, isHideVolumeName, type HideVolume } from '../../shared/hide-volume.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { PolygonIssue, Vec2 } from '../volume/polygon.ts';
import { defaultRect, hideVolumeSphere, nextHideName, type HideShape } from '../view/hide-volume.ts';
import { translateVolume } from '../view/map-hide-volume.ts';
import type { PlanView } from '../view/plan-camera.ts';
import { EMPTY_EDITOR, addVertex, closePolygon, commitDrag, previewInsert, previewMove, removeVertex, selectVertex, undoVertex, type DragPreview, type EditorState } from '../view/polygon-editor.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';
import type { SettingsService } from './settings.service.ts';

export const NOTICE_HIDE_VOLUME = `${APP_TARGET_PREFIX}hideVolume`;
export const NOTICE_HIDE_VOLUME_SAVE_FAILED = 'hideVolumeSaveFailed';

/** 平面図の口(SiteViewController の部分)。fitSphere は視点を立体へ寄せる(プロジェクトエクスプローラーから開く。§62.7)。 */
export interface HideVolumeViewPort {
  beginMeasure(): void;
  endMeasure(): void;
  readonly planView: PlanView | null;
  fitSphere?(center: Vec3, radius: number): void;
}

export interface HideSiteKey {
  readonly instanceId: string;
  readonly siteId: number;
}

/** 描いている・直している下書き(id が null なら新規)。 */
export interface HideDraft {
  readonly id: string | null;
  readonly name: string;
  readonly editor: EditorState;
  readonly bottom: number;
  readonly top: number;
}

export interface HideVolumeServiceDeps {
  readonly settings: Pick<SettingsService, 'settings' | 'patch'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  /** サイトの箱(無ければ null)。 */
  bounds(): Box3 | null;
  /** 体積の計測の間か。 */
  busy(): boolean;
  /** 既定の名前(N → 名前)。 */
  nameFor(n: number): string;
  /** 削除の確認(確定で真)。 */
  confirmRemove(name: string): Promise<boolean>;
  /** まとめての削除の確認(count 件。確定で真)。 */
  confirmRemoveMany(count: number): Promise<boolean>;
  newId?(): string;
}

export class HideVolumeService {
  readonly #deps: HideVolumeServiceDeps;
  #view: HideVolumeViewPort | null = null;
  readonly #site = signal<HideSiteKey | null>(null);
  readonly volumes = signal<readonly HideVolume[]>([]);
  readonly selectedId = signal<string | null>(null);
  readonly draft = signal<HideDraft | null>(null);
  readonly rejected = signal<PolygonIssue | null>(null);
  readonly dragInvalid = signal(false);
  /** 新しく保存した立体(プロジェクトエクスプローラーの取り込みへ渡す。seq は保存のたびに増やす)。直しの保存では置かない。 */
  readonly created = signal<{ readonly id: string; readonly name: string; readonly seq: number } | null>(null);
  #dragBase: EditorState | null = null;
  #dragPreview: DragPreview | null = null;

  readonly editing = computed(() => this.draft() !== null);
  readonly canStart = computed(() => this.#site() !== null && this.#deps.bounds() !== null && this.draft() === null && !this.#deps.busy());
  readonly canSave = computed(() => {
    const d = this.draft();
    return d !== null && d.editor.closed && isHideVolumeName(d.name) && d.top > d.bottom;
  });
  readonly allEnabled = computed(() => this.volumes().length > 0 && this.volumes().every((v) => v.enabled));
  /** 3D 表示で描かない立体(入っていて、直している最中でないもの。一覧の順に上限まで)。 */
  readonly shapes = computed<readonly HideShape[]>(() => {
    const editingId = this.draft()?.id ?? null;
    return this.volumes()
      .filter((v) => v.enabled && v.id !== editingId)
      .slice(0, HIDE_VOLUME_LIMITS.maxVolumes)
      .map((v) => ({ vertices: v.vertices, bottom: v.bottom, top: v.top }));
  });

  constructor(deps: HideVolumeServiceDeps) {
    this.#deps = deps;
  }

  attachView(view: HideVolumeViewPort): void {
    this.#view = view;
  }

  detachView(): void {
    this.#view = null;
  }

  /** 開いているサイトが変わった(null は閉じた)。組が変わった時だけ、下書きを捨てて一覧を引き直す。 */
  follow(key: HideSiteKey | null): void {
    const cur = this.#site();
    if (cur === key || (cur !== null && key !== null && cur.instanceId === key.instanceId && cur.siteId === key.siteId)) return;
    this.#dropDraft();
    this.#site.set(key);
    this.selectedId.set(null);
    this.volumes.set(key === null ? [] : findHideVolumes(this.#deps.settings.settings().hideVolumes, key.instanceId, key.siteId));
  }

  // ---- 下書き ----

  startPolygon(): void {
    this.#begin(EMPTY_EDITOR);
  }

  startRect(): void {
    if (!this.canStart()) return;
    this.#view?.beginMeasure();
    const view = this.#view?.planView ?? null;
    const b = this.#deps.bounds()!;
    const center: PlanView = view ?? { cx: (b.min[0] + b.max[0]) / 2, cy: (b.min[1] + b.max[1]) / 2, height: Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) };
    this.#newDraft({ vertices: defaultRect(center), closed: true, selected: null });
  }

  startEdit(id: string): void {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined || !this.canStart()) return;
    this.#view?.beginMeasure();
    this.rejected.set(null);
    this.draft.set({ id, name: v.name, editor: { vertices: v.vertices, closed: true, selected: null }, bottom: v.bottom, top: v.top });
  }

  #begin(editor: EditorState): void {
    if (!this.canStart()) return;
    this.#view?.beginMeasure();
    this.#newDraft(editor);
  }

  #newDraft(editor: EditorState): void {
    const b = this.#deps.bounds()!;
    this.rejected.set(null);
    this.draft.set({ id: null, name: nextHideName(this.volumes().map((v) => v.name), this.#deps.nameFor), editor, bottom: Math.floor(b.min[2] * 100) / 100, top: Math.ceil(b.max[2] * 100) / 100 });
  }

  #setEditor(editor: EditorState): void {
    const d = this.draft();
    if (d !== null) this.draft.set({ ...d, editor });
  }

  #editor(): EditorState {
    return this.draft()?.editor ?? EMPTY_EDITOR;
  }

  add(p: Vec2): void {
    const e = this.#editor();
    if (this.draft() === null || e.closed) return;
    if (e.vertices.length >= HIDE_VOLUME_LIMITS.maxVertices) {
      this.rejected.set('tooMany');
      return;
    }
    const r = addVertex(e, p);
    this.rejected.set(r.ok ? null : r.reason);
    if (r.ok) this.#setEditor(r.state);
  }

  close(): void {
    if (this.draft() === null) return;
    const r = closePolygon(this.#editor());
    this.rejected.set(r.ok ? null : r.reason);
    if (r.ok) this.#setEditor(r.state);
  }

  select(index: number | null): void {
    if (this.draft() === null) return;
    this.rejected.set(null);
    this.#setEditor(selectVertex(this.#editor(), index));
  }

  dragMove(kind: 'vertex' | 'mid', index: number, p: Vec2): void {
    if (this.draft() === null || !this.#editor().closed) return;
    this.#dragBase ??= this.#editor();
    const base = this.#dragBase;
    const preview: DragPreview =
      kind === 'vertex' ? previewMove(base, index, p) : base.vertices.length >= HIDE_VOLUME_LIMITS.maxVertices ? { state: base, issue: 'tooMany' } : previewInsert(base, index, p);
    this.#dragPreview = preview;
    this.dragInvalid.set(preview.issue !== null);
    this.rejected.set(preview.issue);
    this.#setEditor(preview.state);
  }

  dragEnd(): void {
    const base = this.#dragBase;
    const preview = this.#dragPreview;
    this.#dragBase = null;
    this.#dragPreview = null;
    this.dragInvalid.set(false);
    if (base === null || preview === null) return;
    const r = commitDrag(preview);
    this.#setEditor(r.ok ? r.state : base);
    this.rejected.set(r.ok ? null : r.reason);
  }

  removeVertex(index: number | null = this.#editor().selected): void {
    if (this.draft() === null || index === null) return;
    const r = removeVertex(this.#editor(), index);
    this.rejected.set(r.ok ? null : r.reason);
    if (r.ok) this.#setEditor(r.state);
  }

  /** Backspace・Delete・Escape(機能設計 §10.4.4 と同じ)。 */
  key(code: 'Backspace' | 'Delete' | 'Escape'): void {
    if (this.draft() === null) return;
    const e = this.#editor();
    if (!e.closed) {
      this.rejected.set(null);
      if (code === 'Backspace') this.#setEditor(undoVertex(e));
      else if (code === 'Escape') this.#setEditor(EMPTY_EDITOR);
      return;
    }
    if (code === 'Delete') this.removeVertex();
    else if (code === 'Escape') this.select(null);
  }

  setName(name: string): void {
    const d = this.draft();
    if (d !== null) this.draft.set({ ...d, name });
  }

  setBottom(v: number): void {
    const d = this.draft();
    if (d !== null && Number.isFinite(v)) this.draft.set({ ...d, bottom: v });
  }

  setTop(v: number): void {
    const d = this.draft();
    if (d !== null && Number.isFinite(v)) this.draft.set({ ...d, top: v });
  }

  /** 保存: 新規は入りで末尾に足し、編集は同じ行を置き換える(入切は前のまま)。平面図を終える。 */
  save(): void {
    const d = this.draft();
    if (d === null || !this.canSave()) return;
    const base = { name: d.name.trim(), vertices: d.editor.vertices, bottom: d.bottom, top: d.top };
    const list = this.volumes();
    const id = d.id ?? this.#deps.newId?.() ?? crypto.randomUUID();
    const next = d.id === null ? [...list, { id, enabled: true, ...base }] : list.map((v) => (v.id === d.id ? { ...v, ...base } : v));
    this.#dropDraft();
    this.#put(next);
    if (d.id === null) this.created.update((c) => ({ id, name: base.name, seq: (c?.seq ?? 0) + 1 }));
  }

  /** やめる(保存しない)。keepView は平面図を終えない(体積の計測が平面図を引き継いだとき)。 */
  cancel(keepView = false): void {
    this.#dropDraft(keepView);
  }

  #dropDraft(keepView = false): void {
    if (this.draft() === null) return;
    this.draft.set(null);
    this.rejected.set(null);
    this.dragInvalid.set(false);
    this.#dragBase = null;
    this.#dragPreview = null;
    if (!keepView) this.#view?.endMeasure();
  }

  // ---- 一覧 ----

  toggle(id: string, on: boolean): void {
    this.#put(this.volumes().map((v) => (v.id === id ? { ...v, enabled: on } : v)));
  }

  /** 全部を入れる・切る。 */
  setAll(on: boolean): void {
    if (this.volumes().length === 0) return;
    this.#put(this.volumes().map((v) => ({ ...v, enabled: on })));
  }

  /** 選んだ立体の入切をまとめて替えて保存する(右パネルの「選択した除去を ON / OFF」)。変わる立体が無ければ保存しない。 */
  setEnabled(ids: readonly string[], on: boolean): void {
    const set = new Set(ids);
    if (!this.volumes().some((v) => set.has(v.id) && v.enabled !== on)) return;
    this.#put(this.volumes().map((v) => (set.has(v.id) ? { ...v, enabled: on } : v)));
  }

  /** まとめての削除: 下書きの間と対象が無いときは何もしない。確認(件数)の後に除いて保存し、選んでいた立体が消えたら選択を外す。除いたら真。 */
  async removeMany(ids: readonly string[]): Promise<boolean> {
    const set = new Set(ids);
    const count = this.volumes().filter((v) => set.has(v.id)).length;
    if (count === 0 || this.draft() !== null) return false;
    if (!(await this.#deps.confirmRemoveMany(count))) return false;
    if (this.draft() !== null) return false;
    const sel = this.selectedId();
    if (sel !== null && set.has(sel)) this.selectedId.set(null);
    this.#put(this.volumes().filter((v) => !set.has(v.id)));
    return true;
  }

  async remove(id: string): Promise<void> {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined || this.draft() !== null) return;
    if (!(await this.#deps.confirmRemove(v.name))) return;
    if (this.selectedId() === id) this.selectedId.set(null);
    this.#put(this.volumes().filter((x) => x.id !== id));
  }

  selectVolume(id: string | null): void {
    this.selectedId.set(id);
  }

  /** プロジェクトエクスプローラーから開く: 選び、切っていれば入りにし、下書きが無ければ視点をその立体へ寄せる(編集は始めない。§62.7)。
   * enable が偽(右パネルの行のダブルクリック)なら入切を変えない。 */
  focus(id: string, enable = true): void {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined) return;
    this.selectedId.set(id);
    if (enable && !v.enabled) this.toggle(id, true);
    if (this.draft() !== null) return;
    const s = hideVolumeSphere(v);
    this.#view?.fitSphere?.(s.center, s.radius);
  }

  // ---- 2D フロアマップ ----

  /** 押した時の立体 base を (dx, dy) 動かした立体で置き換える。done の時だけ保存する。下書きの間は何もしない。 */
  mapMove(base: HideVolume, dx: number, dy: number, done: boolean): void {
    if (this.draft() !== null || this.#site() === null) return;
    const moved = translateVolume(base, dx, dy);
    const next = this.volumes().map((v) => (v.id === base.id ? moved : v));
    if (done) this.#put(next);
    else this.volumes.set(next);
  }

  /** 押した時の立体へ戻す(保存しない)。 */
  mapCancel(base: HideVolume): void {
    if (this.#site() === null) return;
    this.volumes.set(this.volumes().map((v) => (v.id === base.id ? base : v)));
  }

  #put(list: readonly HideVolume[]): void {
    this.volumes.set(list);
    const site = this.#site();
    if (site === null) return;
    void this.#deps.settings.patch({ hideVolume: { instanceId: site.instanceId, siteId: site.siteId, volumes: list } }).then((saved) => {
      if (saved) this.#deps.notices.clear(NOTICE_HIDE_VOLUME);
      else this.#deps.notices.report(NOTICE_HIDE_VOLUME, NOTICE_HIDE_VOLUME_SAVE_FAILED);
    });
  }
}
