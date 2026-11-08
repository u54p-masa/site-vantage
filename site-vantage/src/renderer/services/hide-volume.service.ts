// スペースクリアの一覧・入切・セッション(置いて整える)・保存・ホバー・2D フロアマップの移動(詳細設計 §62.7、機能設計 §62.3・§62.4・§62.7・§62.8)。
// 立体の正はこの signal で、保存は保存・削除・入切・すべての入切・地図のドラッグを離した時に settings:update の hideVolume で列を丸ごと書く。
// セッションの状態と遷移は hide-volume-session.ts の純関数で、このサービスは signal に載せて当てるだけにする。
import { computed, signal } from '@angular/core';
import { HIDE_VOLUME_LIMITS, findHideVolumes, type HideVolume } from '../../shared/hide-volume.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { RelocationAction } from '../app/model3d/model3d-ui.ts';
import { hideVolumeSphere, nextHideName, type HideShape } from '../view/hide-volume.ts';
import {
  type HideNotice,
  type HideOpMode,
  type HideSession,
  type HideSessionShape,
  type HideSpace,
  nudgeMove,
  nudgeRotate,
  placeRect,
  removeVertex,
  saveBlock,
  selectVertex,
  setMode,
  setMoveStep,
  setName,
  setRelocation,
  setRotateStep,
  setSpace,
  startCreateSession,
  startEditSession,
  toPolygon,
  toSavedVolume,
  withShape,
} from '../view/hide-volume-session.ts';
import { translateVolume } from '../view/map-hide-volume.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';
import type { SettingsService } from './settings.service.ts';

export const NOTICE_HIDE_VOLUME = `${APP_TARGET_PREFIX}hideVolume`;
export const NOTICE_HIDE_VOLUME_SAVE_FAILED = 'hideVolumeSaveFailed';

/** 視点の口(SiteViewController の部分)。fitSphere は視点を立体へ寄せる(§62.7)。 */
export interface HideVolumeViewPort {
  fitSphere(center: Vec3, radius: number): void;
}

export interface HideSiteKey {
  readonly instanceId: string;
  readonly siteId: number;
}

export interface HideVolumeServiceDeps {
  readonly settings: Pick<SettingsService, 'settings' | 'patch'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  /** サイトの箱(無ければ null)。 */
  bounds(): Box3 | null;
  /** 体積の計測の間か描画(§69)の間か。 */
  busy(): boolean;
  /** 既定の名前(N → 名前)。 */
  nameFor(n: number): string;
  /** 削除の確認(確定で真)。 */
  confirmRemove(name: string): Promise<boolean>;
  /** まとめての削除の確認(count 件。確定で真)。 */
  confirmRemoveMany(count: number): Promise<boolean>;
  /** セッションを始める前の片付け(3D モデルの選択と計測の道具を外す。§62.22)。 */
  beforeStart?(): void;
  newId?(): string;
}

export class HideVolumeService {
  readonly #deps: HideVolumeServiceDeps;
  #view: HideVolumeViewPort | null = null;
  readonly #site = signal<HideSiteKey | null>(null);
  readonly volumes = signal<readonly HideVolume[]>([]);
  readonly selectedId = signal<string | null>(null);
  /** 置いて整えているセッション(§62.15)。 */
  readonly session = signal<HideSession | null>(null);
  /** 右パネルの行にマウスを載せている立体の ID。 */
  readonly hoverId = signal<string | null>(null);
  /** 新しく保存した立体(プロジェクトエクスプローラーの取り込みへ渡す。seq は保存のたびに増やす)。直しの保存では置かない。 */
  readonly created = signal<{ readonly id: string; readonly name: string; readonly seq: number } | null>(null);

  readonly editing = computed(() => this.session() !== null);
  /** セッションがあって置く前。 */
  readonly placing = computed(() => {
    const s = this.session();
    return s !== null && s.shape === null;
  });
  /** 始められるか(サイトを開いていて箱があり、セッション・体積の計測・描画の間でない。追加はさらに立体が上限 64 個に達していないこと。§62.22・機能設計 §62.3)。 */
  readonly canStart = computed(() => this.#site() !== null && this.#deps.bounds() !== null && this.session() === null && !this.#deps.busy());
  /** 追加を始められるか(canStart で、立体が上限に達していない)。 */
  readonly canAdd = computed(() => this.canStart() && this.volumes().length < HIDE_VOLUME_LIMITS.maxVolumes);
  /** [保存]を押せない理由(セッションが無ければ null)。 */
  readonly saveBlock = computed(() => {
    const s = this.session();
    return s === null ? null : saveBlock(s);
  });
  readonly allEnabled = computed(() => this.volumes().length > 0 && this.volumes().every((v) => v.enabled));
  /** 3D 表示で描かない立体(入っていて、セッションで直している最中でないもの。一覧の順に上限まで)。 */
  readonly shapes = computed<readonly HideShape[]>(() => {
    const editingId = this.session()?.targetId ?? null;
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

  /** 開いているサイトが変わった(null は閉じた)。組が変わった時だけ、セッションを捨てて一覧を引き直し、選択とホバーを外す。 */
  follow(key: HideSiteKey | null): void {
    const cur = this.#site();
    if (cur === key || (cur !== null && key !== null && cur.instanceId === key.instanceId && cur.siteId === key.siteId)) return;
    this.session.set(null);
    this.#site.set(key);
    this.selectedId.set(null);
    this.hoverId.set(null);
    this.volumes.set(key === null ? [] : findHideVolumes(this.#deps.settings.settings().hideVolumes, key.instanceId, key.siteId));
  }

  // ---- セッション ----

  /** 追加のセッションを始める(at が null なら置く前、点ならその点を中心に矩形を置いた状態)。 */
  startCreate(at: Vec3 | null): void {
    if (!this.canAdd()) return;
    this.#deps.beforeStart?.();
    this.session.set(startCreateSession(nextHideName(this.volumes().map((v) => v.name), this.#deps.nameFor), at));
  }

  /** 編集のセッションを始める。 */
  startEdit(id: string): void {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined || !this.canStart()) return;
    this.#deps.beforeStart?.();
    this.session.set(startEditSession(v));
  }

  /** 置く前のときだけ p を中心に矩形を置く。 */
  place(p: Vec3): void {
    this.#apply((s) => placeRect(s, p));
  }

  setMode(mode: HideOpMode): void {
    this.#apply((s) => setMode(s, mode));
  }

  setSpace(space: HideSpace): void {
    this.#apply((s) => setSpace(s, space));
  }

  setName(name: string): void {
    this.#apply((s) => setName(s, name));
  }

  setMoveStep(mm: number): void {
    this.#apply((s) => setMoveStep(s, mm));
  }

  setRotateStep(deg: number): void {
    this.#apply((s) => setRotateStep(s, deg));
  }

  setRelocation(action: RelocationAction): void {
    this.#apply((s) => setRelocation(s, action));
  }

  toPolygon(): void {
    this.#apply(toPolygon);
  }

  nudgeMove(axis: 'x' | 'y' | 'z', sign: 1 | -1): void {
    this.#apply((s) => nudgeMove(s, axis, sign));
  }

  nudgeRotate(sign: 1 | -1): void {
    this.#apply((s) => nudgeRotate(s, sign));
  }

  selectVertex(index: number | null): void {
    this.#apply((s) => selectVertex(s, index));
  }

  /** 持ち手からの形の置き換え(ドラッグの途中と確定)。置く前は受けない。 */
  setShape(shape: HideSessionShape, notice: HideNotice | null = null): void {
    this.#apply((s) => (s.shape === null ? s : withShape(s, shape, notice)));
  }

  /** 選んだ頂点を消す(多角形で形状編集のとき)。拒めば知らせだけを出す。 */
  removeSelected(): void {
    this.#apply((s) => {
      if (s.shape === null || s.shape.kind !== 'polygon' || s.mode !== 'shape' || s.selected === null) return s;
      const r = removeVertex(s.shape, s.selected);
      return typeof r === 'string' ? { ...s, notice: r } : { ...withShape(s, r.shape), selected: r.selected };
    });
  }

  #apply(f: (s: HideSession) => HideSession): void {
    const s = this.session();
    if (s === null) return;
    const next = f(s);
    if (next !== s) this.session.set(next);
  }

  /** 保存: 追加は入りで末尾に足し、編集は同じ行を置き換える(入切は前のまま)。保存してセッションを終える。 */
  save(): void {
    const s = this.session();
    if (s === null || saveBlock(s) !== null) return;
    const list = this.volumes();
    const id = s.targetId ?? this.#deps.newId?.() ?? crypto.randomUUID();
    const enabled = s.targetId === null ? true : (list.find((v) => v.id === s.targetId)?.enabled ?? true);
    const volume = toSavedVolume(s, id, enabled);
    /* v8 ignore next -- saveBlock が null なら形と名前は揃っている */
    if (volume === null) return;
    const next = s.targetId === null ? [...list, volume] : list.map((v) => (v.id === s.targetId ? volume : v));
    this.session.set(null);
    this.#put(next);
    if (s.targetId === null) this.created.update((c) => ({ id, name: volume.name, seq: (c?.seq ?? 0) + 1 }));
  }

  /** やめる(保存しない)。 */
  cancel(): void {
    if (this.session() !== null) this.session.set(null);
  }

  /** 置いた後なら、その形の球へ視点を寄せる(題・移動ハンドルのダブルクリック)。 */
  fitSession(): void {
    const shape = this.session()?.shape ?? null;
    if (shape === null) return;
    const sp = hideVolumeSphere(shape);
    this.#view?.fitSphere(sp.center, sp.radius);
  }

  /** ホバーを替える(一覧に無い ID は null と同じ)。 */
  setHover(id: string | null): void {
    const next = id !== null && this.volumes().some((v) => v.id === id) ? id : null;
    if (this.hoverId() !== next) this.hoverId.set(next);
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

  /** まとめての削除: セッションの間と対象が無いときは何もしない。確認(件数)の後に除いて保存し、選んでいた立体が消えたら選択を外す。除いたら真。 */
  async removeMany(ids: readonly string[]): Promise<boolean> {
    const set = new Set(ids);
    const count = this.volumes().filter((v) => set.has(v.id)).length;
    if (count === 0 || this.session() !== null) return false;
    if (!(await this.#deps.confirmRemoveMany(count))) return false;
    if (this.session() !== null) return false;
    const sel = this.selectedId();
    if (sel !== null && set.has(sel)) this.selectedId.set(null);
    this.#put(this.volumes().filter((v) => !set.has(v.id)));
    return true;
  }

  async remove(id: string): Promise<void> {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined || this.session() !== null) return;
    if (!(await this.#deps.confirmRemove(v.name))) return;
    if (this.selectedId() === id) this.selectedId.set(null);
    this.#put(this.volumes().filter((x) => x.id !== id));
  }

  selectVolume(id: string | null): void {
    this.selectedId.set(id);
  }

  /** 右パネルの行のダブルクリック: 選び、その立体(セッションで直している立体ならセッションの形)の球へ寄せる。セッションの間も寄せる。 */
  focusRow(id: string): void {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined) return;
    this.selectedId.set(id);
    const s = this.session();
    const shape: HideShape = s !== null && s.targetId === id && s.shape !== null ? s.shape : v;
    const sp = hideVolumeSphere(shape);
    this.#view?.fitSphere(sp.center, sp.radius);
  }

  /** プロジェクトエクスプローラーから開く: 選び、enable が真で切っていれば入りにして保存し、セッションが無ければ視点をその立体へ寄せる(§62.7)。 */
  focus(id: string, enable = true): void {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined) return;
    this.selectedId.set(id);
    if (enable && !v.enabled) this.toggle(id, true);
    if (this.session() !== null) return;
    const sp = hideVolumeSphere(v);
    this.#view?.fitSphere(sp.center, sp.radius);
  }

  // ---- 2D フロアマップ ----

  /** 押した時の立体 base を (dx, dy) 動かした立体で置き換える。done の時だけ保存する。セッションの間は何もしない。 */
  mapMove(base: HideVolume, dx: number, dy: number, done: boolean): void {
    if (this.session() !== null || this.#site() === null) return;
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
