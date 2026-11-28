// スペースクリアの一覧・除去の入切・形状の表示・知らせ・セッション(置いて整える)・保存・ホバー・視点(詳細設計 §62.7、機能設計 §62.3・§62.4・§62.8)。
// 立体の正はこの signal で、保存は保存・削除・除去の入切で settings:update の hideVolume で列を丸ごと書く。形状の表示は画面の状態で、設定に書かない。
// セッションの状態と遷移は hide-volume-session.ts の純関数で、このサービスは signal に載せて当てるだけにする。
import { computed, signal } from '@angular/core';
import { HIDE_VOLUME_LIMITS, findHideVolumes, type HideVolume } from '../../shared/hide-volume.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { RelocationAction } from '../app/model3d/model3d-ui.ts';
import type { CloudCamera } from '../view/cloud-camera.ts';
import { hideViewpoint, hideVolumeBox, nextHideName, type HidePointDisplay, type HideShape } from '../view/hide-volume.ts';
import {
  type HideNotice,
  type HideOpMode,
  type HideSession,
  type HideSessionShape,
  type HideSpace,
  nudgeMove,
  nudgeRotate,
  placeRect,
  rejectWith,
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
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';
import type { SettingsService } from './settings.service.ts';

export const NOTICE_HIDE_VOLUME = `${APP_TARGET_PREFIX}hideVolume`;
export const NOTICE_HIDE_VOLUME_SAVE_FAILED = 'hideVolumeSaveFailed';

/** 視点の口(SiteViewController から viewport.ts が作る。§62.7)。 */
export interface HideVolumeViewPort {
  /** 今のカメラ(視点が無ければ null)。 */
  camera(): CloudCamera | null;
  /** 3D 表示の縦横比。 */
  aspect(): number;
  /** 視点を置く(target は注視点)。 */
  placeViewAt(camera: CloudCamera, target: Vec3): void;
}

/** 区画の知らせの行の理由。 */
export type HidePanelNotice = 'hideLimit';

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
  /** まとめての削除の確認(count 件、excluded は直している立体で外した数。確定で真)。 */
  confirmRemoveMany(count: number, excluded: number): Promise<boolean>;
  /** セッションを始める前の片付け(計測の道具を外す。3D モデルの選択は外さない。§62.22)。 */
  beforeStart(): void;
  newId?(): string;
}

export class HideVolumeService {
  readonly #deps: HideVolumeServiceDeps;
  #view: HideVolumeViewPort | null = null;
  readonly #site = signal<HideSiteKey | null>(null);
  readonly volumes = signal<readonly HideVolume[]>([]);
  /** 形状の表示が入っている立体の ID(設定に書かない)。 */
  readonly outlined = signal<ReadonlySet<string>>(new Set());
  /** 区画の知らせの行の理由。 */
  readonly notice = signal<HidePanelNotice | null>(null);
  /** 置いて整えているセッション(§62.15)。 */
  readonly session = signal<HideSession | null>(null);
  /** 2D フロアマップでドラッグしているもの(地図が置き、3D 表示の持ち手が読む。ドラッグは 3D 表示と地図を合わせて同時に 1 つ。§62.27.4)。 */
  readonly mapDrag = signal<'corner' | 'vertex' | 'mid' | 'rotate' | 'inside' | 'gizmo' | null>(null);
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
  /** 始められるか(サイトを開いていて箱があり、セッション・体積の計測・描画の間でない。立体の数では止めない。§62.22)。 */
  readonly canStart = computed(() => this.#site() !== null && this.#deps.bounds() !== null && this.session() === null && !this.#deps.busy());
  /** [保存]を押せない理由(セッションが無ければ null)。 */
  readonly saveBlock = computed(() => {
    const s = this.session();
    return s === null ? null : saveBlock(s);
  });
  /** 除去が入っている立体の数。 */
  readonly enabledCount = computed(() => this.volumes().filter((v) => v.enabled).length);
  /** 3D 表示で描かない立体(除去が入っていて、セッションで直している最中でないもの。一覧の順に上限まで)。 */
  readonly shapes = computed<readonly HideShape[]>(() => {
    const editingId = this.session()?.targetId ?? null;
    return this.volumes()
      .filter((v) => v.enabled && v.id !== editingId)
      .slice(0, HIDE_VOLUME_LIMITS.maxEnabled)
      .map((v) => ({ origin: v.origin, orientationDeg: v.orientationDeg, vertices: v.vertices, bottom: v.bottom, top: v.top }));
  });

  /** 作成・編集中の点群の見せ方(設定の panels.hideVolume の 2 つの真偽。詳細設計 §62.26.4)。 */
  readonly pointDisplay = computed<HidePointDisplay>(
    () => {
      const p = this.#deps.settings.settings().panels.hideVolume;
      return { insideOnly: p.pointsInsideOnly, highlight: p.pointsHighlight };
    },
    { equal: (a, b) => a.insideOnly === b.insideOnly && a.highlight === b.highlight },
  );
  /** 見せ方の基準にする作成・編集中の立体(セッションの形。置く前・セッションが無ければ null)。 */
  readonly editShape = computed<HideShape | null>(() => {
    const shape = this.session()?.shape ?? null;
    return shape === null ? null : { origin: shape.origin, orientationDeg: shape.orientationDeg, vertices: shape.vertices, bottom: shape.bottom, top: shape.top };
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

  /** 開いているサイトが変わった(null は閉じた)。組が変わった時だけ、セッションを捨てて一覧を引き直し、形状の表示・ホバー・知らせを外す。 */
  follow(key: HideSiteKey | null): void {
    const cur = this.#site();
    if (cur === key || (cur !== null && key !== null && cur.instanceId === key.instanceId && cur.siteId === key.siteId)) return;
    this.session.set(null);
    this.#site.set(key);
    this.outlined.set(new Set());
    this.hoverId.set(null);
    this.notice.set(null);
    this.volumes.set(key === null ? [] : findHideVolumes(this.#deps.settings.settings().hideVolumes, key.instanceId, key.siteId));
  }

  // ---- セッション ----

  /** 追加のセッションを始める(at が null なら置く前、点ならその点と面の法線 normal で矩形を置いた状態。§62.25.11)。 */
  startCreate(at: Vec3 | null, normal: Vec3 | null = null): void {
    if (!this.canStart()) return;
    this.#deps.beforeStart();
    this.session.set(startCreateSession(nextHideName(this.volumes().map((v) => v.name), this.#deps.nameFor), at, normal));
  }

  /** 編集のセッションを始める。 */
  startEdit(id: string): void {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined || !this.canStart()) return;
    this.#deps.beforeStart();
    this.session.set(startEditSession(v));
  }

  /** 置く前のときだけ、p と面の法線 normal で矩形を置く(§62.25.11)。 */
  place(p: Vec3, normal: Vec3 | null = null): void {
    this.#apply((s) => placeRect(s, p, normal));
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

  nudgeRotate(axis: 'x' | 'y' | 'z', sign: 1 | -1): void {
    this.#apply((s) => nudgeRotate(s, axis, sign));
  }

  selectVertex(index: number | null): void {
    this.#apply((s) => selectVertex(s, index));
  }

  /** 持ち手からの形の置き換え(ドラッグの途中と確定)。置く前は受けない。 */
  setShape(shape: HideSessionShape, notice: HideNotice | null = null): void {
    this.#apply((s) => (s.shape === null ? s : withShape(s, shape, notice)));
  }

  /** 形を変えずに知らせだけを出す(持ち手が拒んだとき)。 */
  reject(notice: HideNotice): void {
    this.#apply((s) => rejectWith(s, notice));
  }

  /** 選んだ頂点を消す(多角形で形状編集のとき)。拒めば知らせだけを出す。 */
  removeSelected(): void {
    this.#apply((s) => {
      if (s.shape === null || s.shape.kind !== 'polygon' || s.mode !== 'shape' || s.selected === null) return s;
      const r = removeVertex(s.shape, s.selected);
      return typeof r === 'string' ? rejectWith(s, r) : { ...withShape(s, r.shape), selected: r.selected };
    });
  }

  #apply(f: (s: HideSession) => HideSession): void {
    const s = this.session();
    if (s === null) return;
    const next = f(s);
    if (next !== s) this.session.set(next);
  }

  /** 保存: 追加は除去 OFF・形状 非表示で末尾に足し、編集は同じ行を置き換える(除去の入切と形状の表示は前のまま)。保存してセッションを終える。 */
  save(): void {
    const s = this.session();
    if (s === null || saveBlock(s) !== null) return;
    const list = this.volumes();
    const id = s.targetId ?? this.#deps.newId?.() ?? crypto.randomUUID();
    const enabled = s.targetId === null ? false : (list.find((v) => v.id === s.targetId)?.enabled ?? false);
    const volume = toSavedVolume(s, id, enabled);
    /* v8 ignore next -- saveBlock が null なら形と名前は揃っている */
    if (volume === null) return;
    const next = s.targetId === null ? [...list, volume] : list.map((v) => (v.id === s.targetId ? volume : v));
    this.session.set(null);
    this.#put(next);
    if (s.targetId === null) this.created.update((c) => ({ id, name: volume.name, seq: (c?.seq ?? 0) + 1 }));
  }

  /** 「クリア領域内の点群のみ描画」を反転し、そのキーだけを設定へ書く(セッションの有無によらない。詳細設計 §62.26.4)。 */
  togglePointsInsideOnly(): void {
    void this.#deps.settings.patch({ panels: { hideVolume: { pointsInsideOnly: !this.pointDisplay().insideOnly } } });
  }

  /** 「クリア領域の点群をハイライト表示」を反転し、そのキーだけを設定へ書く。 */
  togglePointsHighlight(): void {
    void this.#deps.settings.patch({ panels: { hideVolume: { pointsHighlight: !this.pointDisplay().highlight } } });
  }

  /** やめる(保存しない)。 */
  cancel(): void {
    if (this.session() !== null) this.session.set(null);
  }

  /** 置いた後なら、セッションの形を見る視点へ移す(題・移動ハンドルのダブルクリック)。 */
  viewSession(): void {
    const shape = this.session()?.shape ?? null;
    if (shape !== null) this.#viewShape(shape);
  }

  /** その立体(セッションで直している立体ならセッションの形)を見る視点へ移す。選択・入切・形状の表示は変えない(行のダブルクリック)。 */
  viewVolume(id: string): void {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined) return;
    const s = this.session();
    this.#viewShape(s !== null && s.targetId === id && s.shape !== null ? s.shape : v);
  }

  #viewShape(shape: HideShape): void {
    const view = this.#view;
    const camera = view?.camera() ?? null;
    if (view === null || camera === null) return;
    const vp = hideViewpoint(hideVolumeBox(shape), camera, view.aspect());
    view.placeViewAt(vp.camera, vp.target);
  }

  /** ホバーを替える(一覧に無い ID は null と同じ)。 */
  setHover(id: string | null): void {
    const next = id !== null && this.volumes().some((v) => v.id === id) ? id : null;
    if (this.hoverId() !== next) this.hoverId.set(next);
  }

  // ---- 一覧 ----

  /** 除去の入切。入れるとき、切りの立体で除去 ON が上限なら替えずに知らせを出す。 */
  toggle(id: string, on: boolean): void {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined) return;
    if (on && !v.enabled && this.enabledCount() >= HIDE_VOLUME_LIMITS.maxEnabled) {
      this.notice.set('hideLimit');
      return;
    }
    this.notice.set(null);
    if (v.enabled === on) return;
    this.#put(this.volumes().map((x) => (x.id === id ? { ...x, enabled: on } : x)));
  }

  /** まとめての除去の入切(直している立体を除く)。ON は一覧の順に上限まで入れ、入れられなかった立体があれば知らせを出す。変わる立体が無ければ保存しない。 */
  setEnabled(ids: readonly string[], on: boolean): void {
    const editingId = this.session()?.targetId ?? null;
    const set = new Set(ids.filter((id) => id !== editingId));
    let count = this.enabledCount();
    let refused = false;
    let changed = false;
    const next = this.volumes().map((v) => {
      if (!set.has(v.id) || v.enabled === on) return v;
      if (on) {
        if (count >= HIDE_VOLUME_LIMITS.maxEnabled) {
          refused = true;
          return v;
        }
        count++;
      }
      changed = true;
      return { ...v, enabled: on };
    });
    this.notice.set(refused ? 'hideLimit' : null);
    if (changed) this.#put(next);
  }

  /** 形状の表示を替える(除去の入切は変えない。保存しない)。受け付けたら知らせを消す(mmview2 setOutlined)。 */
  setOutlined(id: string, on: boolean): void {
    if (!this.volumes().some((v) => v.id === id)) return;
    this.notice.set(null);
    this.#setOutlinedIds([id], on);
  }

  /** まとめての形状の表示(直している立体を除く)。 */
  setOutlinedMany(ids: readonly string[], on: boolean): void {
    const editingId = this.session()?.targetId ?? null;
    const known = new Set(this.volumes().map((v) => v.id));
    const targets = ids.filter((id) => id !== editingId && known.has(id));
    if (targets.length === 0) return;
    this.notice.set(null);
    this.#setOutlinedIds(targets, on);
  }

  #setOutlinedIds(ids: readonly string[], on: boolean): void {
    const cur = this.outlined();
    if (ids.every((id) => cur.has(id) === on)) return;
    const next = new Set(cur);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    this.outlined.set(next);
  }

  /** まとめての削除(セッションの間も行う)。直している立体を除いた対象が無ければ偽。確認(件数と外した数)の後に除いて保存し、真を返す。
   * excluded は区画が bulkDeleteTargets で外した数(ids に直している立体が残っていればそれも数える)。 */
  async removeMany(ids: readonly string[], excluded = 0): Promise<boolean> {
    const editingId = this.session()?.targetId ?? null;
    const set = new Set(ids);
    const targets = this.volumes().filter((v) => set.has(v.id) && v.id !== editingId);
    if (targets.length === 0) return false;
    const left = editingId !== null && set.has(editingId) && this.volumes().some((v) => v.id === editingId) ? 1 : 0;
    if (!(await this.#deps.confirmRemoveMany(targets.length, excluded + left))) return false;
    const now = this.session()?.targetId ?? null;
    const drop = new Set(targets.map((v) => v.id).filter((id) => id !== now));
    if (drop.size === 0) return false;
    this.#put(this.volumes().filter((v) => !drop.has(v.id)));
    return true;
  }

  /** プロジェクトエクスプローラーから開く: 直している立体でなく除去が切りなら入れ(上限なら知らせだけ)、その立体を見る視点へ移す(§62.7)。 */
  focus(id: string): void {
    const v = this.volumes().find((x) => x.id === id);
    if (v === undefined) return;
    if (this.session()?.targetId !== id && !v.enabled) this.toggle(id, true);
    this.viewVolume(id);
  }

  /** 一覧を置き換えて保存する。形状の表示は list に残る ID だけに絞る(mmview2 carryOver)。 */
  #put(list: readonly HideVolume[]): void {
    this.volumes.set(list);
    const ids = new Set(list.map((v) => v.id));
    const cur = this.outlined();
    if ([...cur].some((id) => !ids.has(id))) this.outlined.set(new Set([...cur].filter((id) => ids.has(id))));
    const site = this.#site();
    if (site === null) return;
    void this.#deps.settings.patch({ hideVolume: { instanceId: site.instanceId, siteId: site.siteId, volumes: list } }).then((saved) => {
      if (saved) this.#deps.notices.clear(NOTICE_HIDE_VOLUME);
      else this.#deps.notices.report(NOTICE_HIDE_VOLUME, NOTICE_HIDE_VOLUME_SAVE_FAILED);
    });
  }
}
