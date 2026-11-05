// パノラマの表示の状態と操作(詳細設計 §21.4.5、機能設計 §20.3)。表示の種類(点群 / パノラマ)・今のパノラマ・一覧・写真の段を持ち、
// 開く・移る・戻るを PanoViewController(PanoViewPort)へ伝える。写真はまず粗い段を求め、届いたら入る(前の表示を出したまま待つ)。続けて細かい段を求めて差し替える。
// 要求には世代を付け、届く前に別のパノラマを選ぶ・戻る・サイトを替えると古い結果を捨てる。
import { computed, signal } from '@angular/core';
import type { FloorView } from '../../shared/bridge-api.ts';
import type { Result } from '../../shared/result.ts';
import type { ViewerBridge, ViewPano, ViewPanoDepth, ViewPanoStage } from '../../shared/viewer-api.ts';
import type { CloudCamera, Vec3 } from '../view/cloud-camera.ts';
import { type PanoLook, enterLook, horizontalDistance, lookToward, nearestPano } from '../view/pano-look.ts';
import { bandOf, floorZOf } from '../view/height-band.ts';
import type { MarkPano } from '../view/pano-groups.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';

export type ViewKind = 'cloud' | 'pano';

/** 知らせの対象。 */
export const PANO_VIEW_NOTICE = `${APP_TARGET_PREFIX}pano-view`;

/** 3D 表示の口(PanoViewController)。 */
export interface PanoViewPort {
  enter(pano: ViewPano, look: PanoLook, image: ImageBitmap): void;
  setImage(imageId: number, image: ImageBitmap): void;
  /** 今のパノラマの奥行きの画像(無い・読めなければ null。機能設計 §20.5.12)。 */
  setDepth(imageId: number, depth: ViewPanoDepth | null): void;
  exit(): void;
  readonly look: PanoLook | null;
  cloudCamera(): CloudCamera | null;
  /** 点群の表示のまま、向きと画角を保って position へ動かす(機能設計 §20.3.7)。 */
  visit(position: Vec3): void;
}

/** 上部の切り替えが直前のパノラマを開く、視点と撮影位置の水平の距離の上限(m)。 */
export const PANO_LAST_NEAR_M = 1;

export interface PanoViewDeps {
  readonly bridge: Pick<ViewerBridge, 'viewerPanoramas' | 'viewerPanoImage' | 'viewerPanoDepth'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  /** 開いているサイトの番号とデータセットの表示(SiteService)。 */
  readonly site: { handle(): number | null; datasets(): readonly { readonly id: number; readonly visible: boolean }[] };
  /** サイトのモデルの階(DollhouseService.floors)。 */
  readonly floors: () => readonly FloorView[] | null;
  /** JPEG を描ける画像へ(読めなければ null)。 */
  readonly decode: (jpeg: Uint8Array) => Promise<ImageBitmap | null>;
}

/** 一覧を出せない理由。 */
export type PanoViewReason = 'noPanos' | 'notPinned' | 'failed';

export class PanoViewService {
  readonly #deps: PanoViewDeps;
  #port: PanoViewPort | null = null;
  #gen = 0;
  #handle: number | null = null;
  readonly #all = signal<readonly ViewPano[]>([]);
  readonly #listReason = signal<'notPinned' | 'failed' | 'loading' | null>('loading');
  readonly kind = signal<ViewKind>('cloud');
  readonly current = signal<ViewPano | null>(null);
  readonly stage = signal<ViewPanoStage | null>(null);
  readonly loading = signal(false);
  /** 点群の表示の印を出す(既定 真。保存しない)。 */
  readonly showMarkers = signal(true);
  /** 入れない操作の間(体積の計測・メッシュ化の面の選択・3D モデルの再配置。Viewport が置く)。 */
  readonly blocked = signal(false);
  #lastId: number | null = null;

  /** 表示するパノラマ(非表示と、表示していないデータセットのものを除く)。 */
  readonly panos = computed<readonly ViewPano[]>(() => {
    const shown = new Set(this.#deps.site.datasets().filter((d) => d.visible).map((d) => d.id));
    return this.#all().filter((p) => !p.hidden && shown.has(p.datasetId));
  });

  /** 一覧を出せない理由(サイトを開いていない・読み込み中は null)。 */
  readonly reason = computed<PanoViewReason | null>(() => {
    const r = this.#listReason();
    if (r === 'loading') return null;
    if (r !== null) return r;
    return this.panos().length === 0 ? 'noPanos' : null;
  });

  /** 入れる(表示するパノラマがあり、入れない操作の間でない)。 */
  readonly canEnter = computed(() => this.panos().length > 0 && !this.blocked());

  /** 3D 表示の印にする表示するパノラマ(撮影位置・床の z・高さの帯。機能設計 §20.5.9。点群の表示とパノラマの表示で同じ列)。 */
  readonly marks = computed<readonly MarkPano[]>(() => {
    const floors = this.#deps.floors() ?? [];
    return this.panos().map((p) => markOf(p, floors));
  });

  constructor(deps: PanoViewDeps) {
    this.#deps = deps;
  }

  attachView(port: PanoViewPort | null): void {
    if (port === null && this.kind() === 'pano') this.#reset();
    this.#port = port;
  }

  /** 開いているサイトが替わった(閉じたら null): 点群の表示へ戻し、一覧を読み直す。 */
  async handleChanged(handle: number | null): Promise<void> {
    if (handle === this.#handle) return;
    this.#handle = handle;
    this.back();
    this.#lastId = null;
    this.#all.set([]);
    // 閉じている間も読み込み中と同じく理由を出さない。
    this.#listReason.set('loading');
    if (handle === null) return;
    const r: Result<{ readonly panos: readonly ViewPano[]; readonly reason: 'notPinned' | null }> = await this.#deps.bridge.viewerPanoramas(handle);
    if (this.#handle !== handle) return;
    if (!r.ok) {
      this.#listReason.set('failed');
      return;
    }
    this.#all.set(r.value.panos);
    this.#listReason.set(r.value.reason);
  }

  has(imageId: number): boolean {
    return this.panos().some((p) => p.imageId === imageId);
  }

  /**
   * そのパノラマを開く。target があれば撮影位置からそこを向き、パノラマの表示から移るときは今の向きを保ち、点群から入るときは点群の向きを引き継ぐ。
   * 粗い写真を読めなければ入らずに知らせて偽。古い世代になれば偽。
   */
  async open(imageId: number, opts: { readonly target?: Vec3 } = {}): Promise<boolean> {
    const handle = this.#handle;
    const port = this.#port;
    if (handle === null || port === null || this.blocked()) return false;
    const pano = this.panos().find((p) => p.imageId === imageId);
    if (pano === undefined) return false;
    const gen = ++this.#gen;
    this.loading.set(true);
    const image = await this.#image(handle, imageId, 'coarse');
    if (gen !== this.#gen || this.#port !== port) {
      image?.close();
      return false;
    }
    this.loading.set(false);
    if (image === null) {
      this.#deps.notices.report(PANO_VIEW_NOTICE, 'panoViewFailed');
      return false;
    }
    const camera = port.cloudCamera();
    const fov = port.look?.fov ?? enterLook(camera).fov;
    const look = opts.target !== undefined ? lookToward(pano.position, opts.target, fov) : this.kind() === 'pano' && port.look !== null ? port.look : enterLook(camera);
    port.enter(pano, look, image);
    this.kind.set('pano');
    this.current.set(pano);
    this.stage.set('coarse');
    this.#lastId = imageId;
    this.#deps.notices.clear(PANO_VIEW_NOTICE);
    // 奥行きの画像(印と POI の隠れ。§20.5.12)は細かい写真と並べて求める。読めなければ隠さない。
    void this.#deps.bridge.viewerPanoDepth({ handle, imageId }).then((r) => {
      if (gen !== this.#gen || this.#port !== port || this.current()?.imageId !== imageId) return;
      port.setDepth(imageId, r.ok ? r.value : null);
    });
    const fine = await this.#image(handle, imageId, 'fine');
    if (gen !== this.#gen || this.#port !== port || this.current()?.imageId !== imageId) {
      fine?.close();
      return true;
    }
    // 細かい写真を読めなければ粗い写真のまま続ける。
    if (fine !== null) {
      port.setImage(imageId, fine);
      this.stage.set('fine');
    }
    return true;
  }

  async #image(handle: number, imageId: number, stage: ViewPanoStage): Promise<ImageBitmap | null> {
    const r = await this.#deps.bridge.viewerPanoImage({ handle, imageId, stage });
    if (!r.ok) return null;
    return this.#deps.decode(r.value.jpeg);
  }

  /** point に最も近い表示するパノラマを開く(無ければ偽)。 */
  openNear(point: Vec3): Promise<boolean> {
    const near = nearestPano(this.panos(), point);
    return near === null ? Promise.resolve(false) : this.open(near.imageId);
  }

  /** 点群の表示のまま、そのパノラマの撮影位置へ動く(印のクリック。機能設計 §20.3.7)。動いたパノラマを直前のパノラマにする。 */
  visit(imageId: number): void {
    const pano = this.panos().find((p) => p.imageId === imageId);
    if (pano === undefined || this.kind() === 'pano') return;
    this.#lastId = imageId;
    this.#port?.visit(pano.position);
  }

  /**
   * 上部の切り替え(機能設計 §20.3.1)。パノラマは、直前のパノラマ(最後に開いたか印で動いたもの)の撮影位置から水平に 1 m 以内に視点があればそれ、
   * そうでなければ今の視点に最も近いもの(視点が無ければ直前のもの、それも無ければ先頭)。
   */
  toggle(kind: ViewKind): void {
    if (kind === 'cloud') {
      this.back();
      return;
    }
    if (this.kind() === 'pano') return;
    const cam = this.#port?.cloudCamera() ?? null;
    const last = this.#lastId === null ? undefined : this.panos().find((p) => p.imageId === this.#lastId);
    if (last !== undefined && (cam === null || horizontalDistance(cam.position, last.position) <= PANO_LAST_NEAR_M)) {
      void this.open(last.imageId);
      return;
    }
    if (cam !== null) void this.openNear(cam.position);
    else {
      const first = this.panos()[0];
      if (first !== undefined) void this.open(first.imageId);
    }
  }

  /** 点群の表示へ戻る(読み込み中の要求も捨てる)。 */
  back(): void {
    this.#gen++;
    this.loading.set(false);
    if (this.kind() !== 'pano') return;
    this.#port?.exit();
    this.#reset();
  }

  /** 今のパノラマが表示するパノラマから外れたら戻る(データセットの表示の切り替え)。 */
  checkCurrent(): void {
    const current = this.current();
    if (current !== null && !this.has(current.imageId)) this.back();
  }

  #reset(): void {
    this.kind.set('cloud');
    this.current.set(null);
    this.stage.set(null);
  }

  /** 試験の口の一部。 */
  probe(): { kind: ViewKind; currentId: number | null; stage: ViewPanoStage | null; loading: boolean; panos: number; reason: PanoViewReason | null; look: PanoLook | null } {
    return { kind: this.kind(), currentId: this.current()?.imageId ?? null, stage: this.stage(), loading: this.loading(), panos: this.panos().length, reason: this.reason(), look: this.#port?.look ?? null };
  }
}

/** パノラマ → 印の 1 枚(撮影位置・床の z・撮影の高さの帯)。 */
export function markOf(p: ViewPano, floors: readonly FloorView[]): MarkPano {
  return { imageId: p.imageId, camera: p.position, floorZ: floorZOf(p, floors), band: bandOf(p, floors) };
}
