// クロップの状態の signal、入切・リセット・保存、サイトの切り替えへの追従、2D フロアマップのドラッグの口(詳細設計 §10.3.2・§10.4・§10.8・§10.12.2、機能設計 §9.3・§9.4・§9.7・§9.8・§9.11)。
// 箱の正は表示の側で、ドラッグの間は CropController、それ以外はこの signal が持つ。保存は入れた・離した・リセット・切った時だけ settings:update で行う。
import { computed, signal } from '@angular/core';
import type { CropBox } from '../../shared/crop.ts';
import { findCrop } from '../../shared/crop.ts';
import { PANE_SLOTS, type PaneSlot } from '../../shared/center-layout.ts';
import type { Box3 } from '../../shared/node-box.ts';
import { cropBoxFromBounds } from '../view/crop-box.ts';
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

  constructor(deps: CropServiceDeps) {
    this.#deps = deps;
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
    if (key !== null) {
      for (const row of settings.paneCrops) {
        if (row.instanceId === key.instanceId && row.siteId === key.siteId && PANE_SLOTS.includes(row.pane)) panes.set(row.pane, row.box);
      }
    }
    this.#paneBoxes.set(panes);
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
    void this.#deps.settings.patch({ paneCrop: { instanceId: site.instanceId, siteId: site.siteId, pane, box } }).then((saved) => {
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
