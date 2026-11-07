// クロップの状態の signal、入切・リセット・保存、サイトの切り替えへの追従、2D フロアマップのドラッグの口、クロップのモード(詳細設計 §10.3.2・§10.4・§10.8・§10.12.2・§10.15.3、機能設計 §9.3・§9.4・§9.7・§9.8・§9.11・§9.14)。
// 箱の正は表示の側で、ドラッグの間は CropController、それ以外はこの signal が持つ。保存は入れた・離した・リセット・切った時だけ settings:update で行う。
import { computed, signal, type Signal } from '@angular/core';
import type { FloorView } from '../../shared/bridge-api.ts';
import type { CropBox, PaneCropModeFields } from '../../shared/crop.ts';
import { DEFAULT_CROP_DEPTH, DEFAULT_CROP_FLOOR, type CropDepthSetting, type CropFloorSetting, type CropMode } from '../../shared/crop-mode.ts';
import { findCrop } from '../../shared/crop.ts';
import { PANE_SLOTS, type PaneSlot } from '../../shared/center-layout.ts';
import type { Box3 } from '../../shared/node-box.ts';
import { cropBoxFromBounds } from '../view/crop-box.ts';
import { clampFloorHeight, defaultFloorHeight, floorCropBox, pickCropFloor } from '../view/crop-mode.ts';
import type { SiteViewController } from '../view/site-view-controller.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';
import type { SettingsService } from './settings.service.ts';

/** 上端の帯の対象と種別(詳細設計 §10.3.2)。 */
export const NOTICE_CROP = `${APP_TARGET_PREFIX}crop`;
export const NOTICE_CROP_SAVE_FAILED = 'cropSaveFailed';

/** 入れたときの箱を求める口。 */
export type CropViewPort = Pick<SiteViewController, 'initialCropBox'>;

/** 開いているサイトの識別(インスタンスの ID とサイトの ID)。 */
export interface CropSiteKey {
  readonly instanceId: string;
  readonly siteId: number;
}

export interface CropServiceDeps {
  readonly settings: Pick<SettingsService, 'settings' | 'patch'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  /** サイトの箱(無ければ null)。 */
  bounds(): Box3 | null;
  /** 開いたサイトの階の一覧(未着・読めなければ null。DollhouseService.floors。詳細設計 §10.15.3)。 */
  floors(): readonly FloorView[] | null;
}

/**
 * クロップの設定のポップオーバーが読み書きする口(詳細設計 §10.15.8)。プライマリは CropService そのもの、副ペインの「クロップ(独自)」は paneTarget(slot)。
 * 同じテンプレートで、状態の読み書きだけをペインの有無で切り替える。
 */
export interface CropTarget {
  readonly mode: Signal<CropMode>;
  readonly floorSetting: Signal<CropFloorSetting>;
  readonly depthSetting: Signal<CropDepthSetting>;
  readonly floorChoice: Signal<FloorView | null>;
  readonly floorHeight: Signal<number | null>;
  /** クロップ領域表示(箱の取っ手の編集)。 */
  readonly edit: Signal<boolean>;
  readonly canEdit: Signal<boolean>;
  setMode(mode: CropMode): void;
  setFloor(floor: number | null): void;
  previewFloorHeight(height: number): void;
  commitFloorHeight(): void;
  previewDepth(depth: CropDepthSetting): void;
  commitDepth(): void;
  setEdit(on: boolean): void;
}

/** 副ペインの高さ・奥行きのスライダーを動かす間の値。 */
interface PaneLive {
  readonly height?: number;
  readonly depth?: CropDepthSetting;
}

export class CropService {
  readonly #deps: CropServiceDeps;
  #view: CropViewPort | null = null;
  readonly #site = signal<CropSiteKey | null>(null);
  /** 表示中の箱(クロップ中でなければ null)。 */
  readonly box = signal<CropBox | null>(null);
  readonly active = computed(() => this.box() !== null);
  readonly #settled = signal<CropBox | null>(null);
  /** 確定した箱(取っ手を離した時・リセット・入切・サイトの切り替えで替わり、ドラッグ中は替わらない。簡易物理が見る。詳細設計 §65.12.3)。 */
  readonly settled = this.#settled.asReadonly();
  readonly #mapLive = signal(false);
  /** 2D フロアマップのドラッグの途中か(Viewport が箱を 3D へ渡すとき、選び直しを間引く印。詳細設計 §10.12.2)。 */
  readonly mapLive = this.#mapLive.asReadonly();
  /** スイッチを入れられるか(サイトを開いていてサイトの箱がある)。入っている間はいつでも切れる。 */
  readonly canToggle = computed(() => this.active() || (this.#site() !== null && this.#deps.bounds() !== null));
  /** 箱をリセットできるか(クロップ中でサイトの箱がある)。 */
  readonly canReset = computed(() => this.active() && this.#deps.bounds() !== null);
  readonly #edit = signal(true);
  /** 箱の編集(3D の枠と取っ手・2D フロアマップの取っ手)が入っているか。既定は真で保存しない(詳細設計 §10.13.1、機能設計 §9.12)。 */
  readonly edit = this.#edit.asReadonly();
  /** 箱の編集を入切できるか(クロップ中)。 */
  readonly canEdit = this.active;
  readonly #paneBoxes = signal<ReadonlyMap<PaneSlot, CropBox>>(new Map());
  /** 立面のペインだけの箱(crop が own のペインが使う。開いたサイトの paneCrops を follow で読む。詳細設計 §58.15)。 */
  readonly paneBoxes = this.#paneBoxes.asReadonly();
  /** 副ペインの自分の箱のモードとフロア・奥行きの設定(paneCrops の行に箱と並べて保存する。詳細設計 §10.15.8)。 */
  readonly #paneModes = signal<ReadonlyMap<PaneSlot, PaneCropModeFields>>(new Map());
  readonly #paneLive = signal<ReadonlyMap<PaneSlot, PaneLive>>(new Map());
  /** 副ペインのクロップ領域表示(保存しない。既定は真。サイトを替えると真に戻す)。 */
  readonly #paneEdit = signal<ReadonlyMap<PaneSlot, boolean>>(new Map());
  readonly #paneTargets = new Map<PaneSlot, CropTarget>();

  // ---- クロップのモード(詳細設計 §10.15.3、機能設計 §9.14) ----

  /** 今のモード(設定 cropMode)。 */
  readonly mode = computed<CropMode>(() => this.#deps.settings.settings().cropMode);
  readonly #floorLive = signal<number | null>(null);
  readonly #depthLive = signal<CropDepthSetting | null>(null);
  /** フロアの設定(高さのスライダーを動かす間はその高さ)。 */
  readonly floorSetting = computed<CropFloorSetting>(() => {
    const saved = this.#deps.settings.settings().cropFloor;
    const live = this.#floorLive();
    return live === null ? saved : { floor: saved.floor, height: live };
  });
  /** 奥行きの設定(スライダーを動かす間はその値)。 */
  readonly depthSetting = computed<CropDepthSetting>(() => this.#depthLive() ?? this.#deps.settings.settings().cropDepth);
  /** 選んでいる階(合う階が無い・未指定なら床の最も低い階。階が無ければ null)。 */
  readonly floorChoice = computed<FloorView | null>(() => pickCropFloor(this.#deps.floors(), this.floorSetting().floor));
  /** 開いたサイトの今の階の一覧と箱から、設定の階と高さを解く(プライマリと副ペインで同じ規則)。 */
  #heightOf(setting: CropFloorSetting, choice: FloorView | null): number | null {
    if (setting.height !== null) return setting.height;
    if (choice !== null) return defaultFloorHeight(choice, this.#deps.floors() ?? []);
    const b = this.#deps.bounds();
    return b === null ? null : clampFloorHeight(b.max[2] - b.min[2]);
  }
  #modeBox(box: CropBox | null, mode: CropMode, choice: FloorView | null, height: number | null): CropBox | null {
    if (box === null) return null;
    if (mode === 'box') return box;
    if (mode === 'depth') return null;
    const bounds = this.#deps.bounds();
    return bounds === null || height === null ? null : floorCropBox(bounds, choice?.floor ?? null, height);
  }
  /** 効いている高さ(未指定なら既定。階が無ければサイトの箱の高さ。サイトの箱も無ければ null)。 */
  readonly floorHeight = computed<number | null>(() => this.#heightOf(this.floorSetting(), this.floorChoice()));
  /** 3D 表示に当てる箱: 矩形は box、フロアはフロアの箱(サイトの箱がまだ無ければ null)、奥行きは null(クロップしていなければ null)。 */
  readonly viewBox = computed<CropBox | null>(() => this.#modeBox(this.box(), this.mode(), this.floorChoice(), this.floorHeight()));
  /** 2D フロアマップに出す箱(矩形のモードのときだけ)。 */
  readonly mapBox = computed<CropBox | null>(() => (this.mode() === 'box' ? this.box() : null));
  /** 奥行きの範囲(奥行きのモードでクロップ中のときだけ)。 */
  readonly depth = computed<CropDepthSetting | null>(() => (this.active() && this.mode() === 'depth' ? this.depthSetting() : null));
  /** 3D の枠と取っ手を出すか(矩形のモードで、クロップ領域表示が入っている)。 */
  readonly boxEditable = computed(() => this.mode() === 'box' && this.#edit());

  constructor(deps: CropServiceDeps) {
    this.#deps = deps;
  }

  /** モードを替えて保存する(クロップの入切と矩形の箱は変えない)。 */
  setMode(mode: CropMode): void {
    if (mode === this.mode()) return;
    this.#patchSettings({ cropMode: mode });
  }

  /** 階を選ぶ(床の z。null は既定の階)。高さは既定へ戻す(階ごとに高さが違うため)。 */
  setFloor(floor: number | null): void {
    this.#floorLive.set(null);
    this.#patchSettings({ cropFloor: { floor, height: null } });
  }

  /** 高さのスライダーを動かす間: 高さだけを替え、保存しない。 */
  previewFloorHeight(height: number): void {
    this.#floorLive.set(clampFloorHeight(height));
  }

  /** 高さのスライダーを離した: 今の高さを保存する。 */
  commitFloorHeight(): void {
    const live = this.#floorLive();
    if (live === null) return;
    this.#patchSettings({ cropFloor: { floor: this.#deps.settings.settings().cropFloor.floor, height: live } });
    this.#floorLive.set(null);
  }

  /** 奥行きのスライダーを動かす間(値は呼び手が clampDepth で丸める)。保存しない。 */
  previewDepth(depth: CropDepthSetting): void {
    this.#depthLive.set(depth);
  }

  /** 奥行きのスライダーを離した: 今の値を保存する。 */
  commitDepth(): void {
    const live = this.#depthLive();
    if (live === null) return;
    this.#patchSettings({ cropDepth: live });
    this.#depthLive.set(null);
  }

  /** 副ペインの自分の箱をサイトの箱へ戻す。サイトの箱が無ければ何もしない(2026-11-07 にポップオーバーのリセットを除いたので、今は画面から呼ばない)。 */
  resetPaneBox(slot: PaneSlot): void {
    const bounds = this.#deps.bounds();
    if (bounds === null) return;
    this.setPaneBox(slot, cropBoxFromBounds(bounds), true);
  }

  // ---- 副ペインの「クロップ(独自)」のモード(詳細設計 §10.15.8、機能設計 §9.14.6) ----

  /** その副ペインのモード(保存した値が無ければ矩形)。 */
  paneMode(slot: PaneSlot): CropMode {
    return this.#paneModes().get(slot)?.mode ?? 'box';
  }

  paneFloorSetting(slot: PaneSlot): CropFloorSetting {
    const saved = this.#paneModes().get(slot)?.floor ?? DEFAULT_CROP_FLOOR;
    const live = this.#paneLive().get(slot)?.height;
    return live === undefined ? saved : { floor: saved.floor, height: live };
  }

  paneDepthSetting(slot: PaneSlot): CropDepthSetting {
    return this.#paneLive().get(slot)?.depth ?? this.#paneModes().get(slot)?.depth ?? DEFAULT_CROP_DEPTH;
  }

  paneFloorChoice(slot: PaneSlot): FloorView | null {
    return pickCropFloor(this.#deps.floors(), this.paneFloorSetting(slot).floor);
  }

  paneFloorHeight(slot: PaneSlot): number | null {
    return this.#heightOf(this.paneFloorSetting(slot), this.paneFloorChoice(slot));
  }

  /** その副ペインの自分の箱で 3D に当てる箱(矩形は箱、フロアはフロアの箱、奥行きは null。自分の箱が無ければ null)。 */
  paneViewBox(slot: PaneSlot): CropBox | null {
    return this.#modeBox(this.paneBox(slot), this.paneMode(slot), this.paneFloorChoice(slot), this.paneFloorHeight(slot));
  }

  /** その副ペインの自分の奥行きの範囲(奥行きのモードで自分の箱があるときだけ)。 */
  paneDepth(slot: PaneSlot): CropDepthSetting | null {
    return this.paneBox(slot) !== null && this.paneMode(slot) === 'depth' ? this.paneDepthSetting(slot) : null;
  }

  /** その副ペインのクロップ領域表示(既定は真)。 */
  paneEdit(slot: PaneSlot): boolean {
    return this.#paneEdit().get(slot) ?? true;
  }

  /** その副ペインの箱の取っ手を出すか(矩形のモードでクロップ領域表示が入っている)。 */
  paneBoxEditable(slot: PaneSlot): boolean {
    return this.paneMode(slot) === 'box' && this.paneEdit(slot);
  }

  /** ポップオーバーの口(位置ごとに 1 つを作って使い回す)。 */
  paneTarget(slot: PaneSlot): CropTarget {
    const cached = this.#paneTargets.get(slot);
    if (cached !== undefined) return cached;
    const t: CropTarget = {
      mode: computed(() => this.paneMode(slot)),
      floorSetting: computed(() => this.paneFloorSetting(slot)),
      depthSetting: computed(() => this.paneDepthSetting(slot)),
      floorChoice: computed(() => this.paneFloorChoice(slot)),
      floorHeight: computed(() => this.paneFloorHeight(slot)),
      edit: computed(() => this.paneEdit(slot)),
      canEdit: computed(() => this.paneBox(slot) !== null),
      setMode: (mode) => this.#setPaneFields(slot, { mode: mode === 'box' ? undefined : mode }),
      setFloor: (floor) => {
        this.#setPaneLive(slot, { height: undefined });
        this.#setPaneFields(slot, { floor: { floor, height: null } });
      },
      previewFloorHeight: (height) => this.#setPaneLive(slot, { height: clampFloorHeight(height) }),
      commitFloorHeight: () => {
        const height = this.#paneLive().get(slot)?.height;
        if (height === undefined) return;
        this.#setPaneLive(slot, { height: undefined });
        this.#setPaneFields(slot, { floor: { floor: (this.#paneModes().get(slot)?.floor ?? DEFAULT_CROP_FLOOR).floor, height } });
      },
      previewDepth: (depth) => this.#setPaneLive(slot, { depth }),
      commitDepth: () => {
        const depth = this.#paneLive().get(slot)?.depth;
        if (depth === undefined) return;
        this.#setPaneLive(slot, { depth: undefined });
        this.#setPaneFields(slot, { depth });
      },
      setEdit: (on) => {
        if (this.paneBox(slot) === null) return;
        const next = new Map(this.#paneEdit());
        next.set(slot, on);
        this.#paneEdit.set(next);
      },
    };
    this.#paneTargets.set(slot, t);
    return t;
  }

  /** 副ペインのモードの項目を替え、自分の箱があれば行ごと保存する(undefined の項目は除く)。今と同じなら何もしない。 */
  #setPaneFields(slot: PaneSlot, change: { mode?: CropMode | undefined; floor?: CropFloorSetting; depth?: CropDepthSetting }): void {
    if (this.#site() === null) return;
    const cur = this.#paneModes().get(slot) ?? {};
    const merged: Record<string, unknown> = { ...cur, ...change };
    for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k];
    const fields = merged as PaneCropModeFields;
    if (JSON.stringify(fields) === JSON.stringify(cur)) return;
    const next = new Map(this.#paneModes());
    next.set(slot, fields);
    this.#paneModes.set(next);
    const box = this.paneBox(slot);
    if (box !== null) this.#savePane(slot, box);
  }

  #setPaneLive(slot: PaneSlot, change: PaneLive): void {
    const merged: Record<string, unknown> = { ...this.#paneLive().get(slot), ...change };
    for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k];
    const next = new Map(this.#paneLive());
    next.set(slot, merged as PaneLive);
    this.#paneLive.set(next);
  }

  #patchSettings(patch: Parameters<SettingsService['patch']>[0]): void {
    void this.#deps.settings.patch(patch).then((saved) => {
      if (saved) this.#deps.notices.clear(NOTICE_CROP);
      else this.#deps.notices.report(NOTICE_CROP, NOTICE_CROP_SAVE_FAILED);
    });
  }

  attachView(view: CropViewPort): void {
    this.#view = view;
  }

  detachView(): void {
    this.#view = null;
  }

  /** 開いているサイトが変わった(null は閉じた)。組が変わった時だけ、写しの保存した箱(無ければ null)に替える。 */
  follow(key: CropSiteKey | null): void {
    const cur = this.#site();
    if (cur === key || (cur !== null && key !== null && cur.instanceId === key.instanceId && cur.siteId === key.siteId)) return;
    this.#site.set(key);
    this.#mapLive.set(false);
    this.#edit.set(true);
    const settings = this.#deps.settings.settings();
    this.box.set(key === null ? null : findCrop(settings.crops, key.instanceId, key.siteId));
    this.#settled.set(this.box());
    const panes = new Map<PaneSlot, CropBox>();
    const modes = new Map<PaneSlot, PaneCropModeFields>();
    if (key !== null) {
      for (const row of settings.paneCrops) {
        if (row.instanceId === key.instanceId && row.siteId === key.siteId && PANE_SLOTS.includes(row.pane)) {
          panes.set(row.pane, row.box);
          // 2026-11-07 より前の行は箱だけで、矩形として読む(詳細設計 §10.15.8)。
          modes.set(row.pane, { ...(row.mode === undefined ? {} : { mode: row.mode }), ...(row.floor === undefined ? {} : { floor: row.floor }), ...(row.depth === undefined ? {} : { depth: row.depth }) });
        }
      }
    }
    this.#paneBoxes.set(panes);
    this.#paneModes.set(modes);
    this.#paneLive.set(new Map());
    this.#paneEdit.set(new Map());
  }

  /** その位置のペインだけの箱(無ければ null)。 */
  paneBox(slot: PaneSlot): CropBox | null {
    return this.#paneBoxes().get(slot) ?? null;
  }

  /** ペインだけの箱が変わった(ペインの取っ手のドラッグ)。離した時(done)だけ保存する。サイトを開いていなければ何もしない。 */
  setPaneBox(slot: PaneSlot, box: CropBox, done: boolean): void {
    if (this.#site() === null) return;
    const next = new Map(this.#paneBoxes());
    next.set(slot, box);
    this.#paneBoxes.set(next);
    if (done) this.#savePane(slot, box);
  }

  /** ペインだけの箱を捨てる(ペインを閉じたとき。詳細設計 §58.16)。無ければ何もしない。 */
  clearPaneBox(slot: PaneSlot): void {
    if (this.#site() === null || !this.#paneBoxes().has(slot)) return;
    const next = new Map(this.#paneBoxes());
    next.delete(slot);
    this.#paneBoxes.set(next);
    const modes = new Map(this.#paneModes());
    modes.delete(slot);
    this.#paneModes.set(modes);
    this.#savePane(slot, null);
  }

  /** ペインだけの箱が無ければ、プライマリビューの箱(クロップ中なら)か fallback の箱を置いて保存する。置いた・あった箱を返す(どちらも無ければ null)。 */
  ensurePaneBox(slot: PaneSlot, fallback: () => CropBox | null): CropBox | null {
    const cur = this.paneBox(slot);
    if (cur !== null || this.#site() === null) return cur;
    const box = this.box() ?? fallback();
    if (box === null) return null;
    this.setPaneBox(slot, box, true);
    return box;
  }

  /** 入切。 */
  setEnabled(enabled: boolean): void {
    if (enabled) this.enable();
    else this.disable();
  }

  /** 入れる: 今の位置を中心にした既定の大きさの箱を出して保存する(機能設計 §9.4)。サイトの箱が無ければ何もしない。 */
  enable(): void {
    const bounds = this.#deps.bounds();
    if (this.#site() === null || bounds === null || this.active()) return;
    this.#edit.set(true);
    this.#put(this.#view?.initialCropBox() ?? cropBoxFromBounds(bounds));
  }

  /** 箱の編集の入切。クロップ中でなければ何もしない。保存しない。 */
  setEdit(on: boolean): void {
    if (!this.active()) return;
    this.#edit.set(on);
  }

  /** 切る: 箱を消し、保存した箱を消す。 */
  disable(): void {
    if (!this.active()) return;
    this.#mapLive.set(false);
    this.box.set(null);
    this.#save(null);
  }

  /** リセット: サイトの箱で角 0 の箱にする。 */
  reset(): void {
    const bounds = this.#deps.bounds();
    if (!this.active() || bounds === null) return;
    this.#put(cropBoxFromBounds(bounds));
  }

  /** 3D 表示の取っ手のドラッグで箱が変わった。離した時だけ保存する。 */
  viewChanged(box: CropBox, done: boolean): void {
    if (this.#site() === null) return;
    this.box.set(box);
    if (done) this.#save(box);
  }

  /** 2D フロアマップのドラッグで箱が変わった(done は離した時だけ真で、そのときだけ保存する)。クロップ中でなければ何もしない。 */
  mapDrag(box: CropBox, done: boolean): void {
    if (this.#site() === null || !this.active()) return;
    this.#mapLive.set(!done);
    this.viewChanged(box, done);
  }

  /** 2D フロアマップのドラッグを取り消した: 押した時の箱へ戻す(押した時の箱は保存済みなので保存しない)。 */
  mapCancel(start: CropBox): void {
    if (this.#site() === null || !this.active()) return;
    this.#mapLive.set(false);
    this.viewChanged(start, false);
  }

  #put(box: CropBox): void {
    this.#mapLive.set(false);
    this.box.set(box);
    this.#save(box);
  }

  #savePane(pane: PaneSlot, box: CropBox | null): void {
    const site = this.#site();
    if (site === null) return;
    // 箱と並べてモードの項目も書く(書きは行の全体を置き換えるため。詳細設計 §10.15.8)。
    const fields = box === null ? {} : (this.#paneModes().get(pane) ?? {});
    void this.#deps.settings.patch({ paneCrop: { instanceId: site.instanceId, siteId: site.siteId, pane, box, ...fields } }).then((saved) => {
      if (saved) this.#deps.notices.clear(NOTICE_CROP);
      else this.#deps.notices.report(NOTICE_CROP, NOTICE_CROP_SAVE_FAILED);
    });
  }

  #save(box: CropBox | null): void {
    const site = this.#site();
    if (site === null) return;
    this.#settled.set(box);
    void this.#deps.settings.patch({ crop: { instanceId: site.instanceId, siteId: site.siteId, box } }).then((saved) => {
      if (saved) this.#deps.notices.clear(NOTICE_CROP);
      else this.#deps.notices.report(NOTICE_CROP, NOTICE_CROP_SAVE_FAILED);
    });
  }
}
