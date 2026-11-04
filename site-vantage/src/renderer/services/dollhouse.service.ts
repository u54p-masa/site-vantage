// ドールハウス・オービット・階の切り取りの状態の signal、サイトの切り替えへの追従、site:model の呼び出し、保存と知らせ(詳細設計 §12.3・§12.7.1、機能設計 §11.3〜§11.5・§11.8・§11.9)。
// 3 つの入切と切り取る高さの正はこのサービスで、互いの状態を変えない。保存は入切した・階を選んだ・スライダーを離した時だけ settings:update で行う。
import { computed, signal } from '@angular/core';
import type { FloorView, SiteVantageBridge } from '../../shared/bridge-api.ts';
import { findDollhouse, type CameraKind, type DollhouseState, type ViewMode } from '../../shared/dollhouse.ts';
import type { Box3 } from '../../shared/node-box.ts';
import { defaultCeiling, floorCeiling } from '../view/ceiling.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';
import type { SettingsService } from './settings.service.ts';

/** 上端の帯の対象と種別(詳細設計 §12.3.2)。 */
export const NOTICE_DOLLHOUSE = `${APP_TARGET_PREFIX}dollhouse`;
export const NOTICE_DOLLHOUSE_SAVE_FAILED = 'dollhouseSaveFailed';

/** 開いているサイトの識別(インスタンスの ID とサイトの ID)。 */
export interface DollhouseSiteKey {
  readonly instanceId: string;
  readonly siteId: number;
}

/** カメラの種類と、その変化が利用者の切り替えか(3D 表示が切り替えの動きを使うかに使う)。 */
export interface CameraChange {
  readonly value: CameraKind;
  readonly byUser: boolean;
}

/** 階の一覧の状態。none はサイトを開いていない・取り回し番号がまだ無い。 */
export type FloorsState = 'none' | 'loading' | 'ready' | 'failed';

export interface DollhouseServiceDeps {
  readonly settings: Pick<SettingsService, 'settings' | 'patch'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  readonly bridge: Pick<SiteVantageBridge, 'siteModel'>;
  /** サイトの箱(無ければ null)。 */
  bounds(): Box3 | null;
}

export class DollhouseService {
  readonly #deps: DollhouseServiceDeps;
  readonly #site = signal<DollhouseSiteKey | null>(null);
  /** 今の取り回し番号(site:model の結果が届いた時に照合する)。 */
  #handle: number | null = null;
  /** 表示の種類(dollhouse = 裏側の点を描かない)。 */
  readonly mode = signal<ViewMode>('normal');
  readonly camera = signal<CameraChange>({ value: 'firstPerson', byUser: false });
  /** 階の切り取りを入れているか(既定は切り)。 */
  readonly cut = signal(false);
  /** 切り取る高さ。undefined = 利用者がまだ決めていない(既定を使う)、null = 切らない。cut が偽の間も覚えておく。 */
  readonly ceiling = signal<number | null | undefined>(undefined);
  readonly floors = signal<readonly FloorView[] | null>(null);
  readonly floorsState = signal<FloorsState>('none');
  readonly isDollhouse = computed(() => this.mode() === 'dollhouse');
  readonly isOrbit = computed(() => this.camera().value === 'orbit');
  /** 既定の高さ(床の最も高い階の高さ。階が無い・未着なら null)。 */
  readonly defaultHeight = computed(() => defaultCeiling(this.floors()));
  /** 効いている切り取る高さ(階の切り取りの間だけ値を持つ。決めていなければ既定)。 */
  readonly effectiveCeiling = computed<number | null>(() => {
    if (!this.cut()) return null;
    const c = this.ceiling();
    return c === undefined ? this.defaultHeight() : c;
  });
  /** サイトの箱(スライダーの範囲。無ければ null)。 */
  readonly siteBox = computed(() => this.#deps.bounds());
  /** 表示を切り替えられるか(サイトを開いていてサイトの箱がある)。 */
  readonly canToggle = computed(() => this.#site() !== null && this.#deps.bounds() !== null);

  constructor(deps: DollhouseServiceDeps) {
    this.#deps = deps;
  }

  /** 開いているサイトが変わった(null は閉じた)。組が変わった時だけ、写しの保存した状態(無ければ通常)に替える。階の一覧は取り回し番号に従う(handleChanged)。 */
  follow(key: DollhouseSiteKey | null): void {
    const cur = this.#site();
    if (cur === key || (cur !== null && key !== null && cur.instanceId === key.instanceId && cur.siteId === key.siteId)) return;
    this.#site.set(key);
    const saved = key === null ? null : findDollhouse(this.#deps.settings.settings().dollhouses, key.instanceId, key.siteId);
    this.mode.set(saved?.mode ?? 'normal');
    this.camera.set({ value: saved?.camera ?? 'firstPerson', byUser: false });
    this.cut.set(saved?.cut ?? false);
    this.ceiling.set(saved?.ceiling);
  }

  /** 開いているサイトの取り回し番号が変わった: 階の一覧を捨て、新しい番号で site:model を 1 回呼ぶ(null は閉じた)。届いた時に番号が変わっていれば捨てる。 */
  handleChanged(handle: number | null): void {
    if (handle === this.#handle) return;
    this.#handle = handle;
    this.floors.set(null);
    this.floorsState.set(handle === null ? 'none' : 'loading');
    if (handle === null) return;
    void this.#deps.bridge.siteModel(handle).then(
      (result) => {
        if (handle !== this.#handle) return;
        this.floors.set(result.ok ? result.value.floors : null);
        this.floorsState.set(result.ok ? 'ready' : 'failed');
      },
      () => {
        if (handle !== this.#handle) return;
        this.floorsState.set('failed');
      },
    );
  }

  /** 表示の切り替え(利用者の操作)。 */
  setMode(mode: ViewMode): void {
    if (this.#site() === null || mode === this.mode()) return;
    this.mode.set(mode);
    this.#save();
  }

  /** オービットの入切(利用者の操作)。 */
  setCamera(kind: CameraKind): void {
    if (this.#site() === null || kind === this.camera().value) return;
    this.camera.set({ value: kind, byUser: true });
    this.#save();
  }

  /** 階の切り取りの入切(利用者の操作)。 */
  setCut(on: boolean): void {
    if (this.#site() === null || on === this.cut()) return;
    this.cut.set(on);
    this.#save();
  }

  /** 階を選ぶ(null は「切らない」)。階の切り取りの間だけ。 */
  selectFloor(floor: Pick<FloorView, 'floor' | 'top'> | null): void {
    if (!this.cut()) return;
    this.ceiling.set(floor === null ? null : floorCeiling(floor));
    this.#save();
  }

  /** スライダーを動かす間: 高さだけを替え、保存しない。 */
  slide(ceiling: number | null): void {
    if (!this.cut()) return;
    this.ceiling.set(ceiling);
  }

  /** スライダーを離した: 今の高さを保存する。 */
  commitSlide(): void {
    if (!this.cut()) return;
    this.#save();
  }

  #save(): void {
    const site = this.#site();
    if (site === null) return;
    const ceiling = this.ceiling();
    const state: DollhouseState = { mode: this.mode(), ...(this.isOrbit() ? { camera: 'orbit' as const } : {}), ...(this.cut() ? { cut: true as const } : {}), ...(ceiling === undefined ? {} : { ceiling }) };
    void this.#deps.settings.patch({ dollhouse: { instanceId: site.instanceId, siteId: site.siteId, state } }).then(
      (saved) => {
        if (saved) this.#deps.notices.clear(NOTICE_DOLLHOUSE);
        else this.#deps.notices.report(NOTICE_DOLLHOUSE, NOTICE_DOLLHOUSE_SAVE_FAILED);
      },
      () => this.#deps.notices.report(NOTICE_DOLLHOUSE, NOTICE_DOLLHOUSE_SAVE_FAILED),
    );
  }
}
