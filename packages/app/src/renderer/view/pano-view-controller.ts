// 3D 表示の中のパノラマの表示(詳細設計 §21.4.3、機能設計 §20.3)。写真の球・パノラマの位置の印・見回しの入力を持ち、
// SiteViewController に点群を隠させ、視点(CloudNavigator の一人称の視点)を撮影位置へ置く。
// 入力は window の捕捉の段で受け、canvas の上のものだけを見る。パノラマの表示の間は 3D 表示のポインタ・ホイール・キーを止め
// (選択・編集を起こさない。計測は点群の表示と同じく site.measure へ渡し、道具を選んでいる間は拡大鏡を出す。詳細設計 §13.15。右クリックのメニューだけは奥行きの画像の面を当たりにして開き、3D モデルとスペースクリアのギズモのハンドル・再配置の Ctrl + 左・スペースクリアの形状編集のハンドルの押下と頂点の削除のキー・ダブルクリックは site.panoClaim へ渡し、印の外の左クリックは site.panoClick で 3D モデルの選択・ダブルクリックの再配置にする。機能設計 §20.3.5・§20.3.9)、点群の表示の間は印の上の押下・クリック・ダブルクリックとホバーだけを見る
// (印のクリックは点群の表示のまま撮影位置へ動く。機能設計 §20.3.7)。印は mmview2 の高さ別表示のグループとサブマーカー(pano-discs.ts)で、
// 点群と別の重ねの canvas(mark-overlay.ts)に描き、ホバーでは印だけを描き直す(機能設計 §20.5.9・§20.5.10)。パノラマの表示でも同じ印を出す。
// パノラマの表示ではカーソルの位置の面に法線の向きの円盤(pano-cursor.ts。面は pano-surface.ts)を出す(機能設計 §20.3.8)。
// DOM と WebGL の配線なので単体試験のカバレッジに数えない(式は pano-look.ts、グループと当たりは pano-groups.ts、面は pano-surface.ts)。
// パノラマ → パノラマの移動は、画面の中央から円が広がって次のパノラマが現れる(所要 wipeMs。詳細設計 §31.3.3、機能設計 §31.2。式は pano-wipe.ts)。
import type { Vec3Tuple } from '../../shared/ai-api.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { type CloudCamera, type Vec3, screenRayDir } from './cloud-camera.ts';
import { CLICK_MOVE_PX } from './constants.ts';
import type { ScreenDisc } from './height-band.ts';
import type { OrthographicCamera, PerspectiveCamera, Scene } from 'three';
import type { ViewPanoDepth } from '../../shared/viewer-api.ts';
import { MarkOverlay } from './mark-overlay.ts';
import { PanoDepthSphere } from './pano-depth-sphere.ts';
import { PanoOverlay } from './pano-overlay.ts';
import { PanoMaskLayer } from './pano-mask-layer.ts';
import type { OverlayPaint } from './pano-overlay-pixels.ts';
import type { MaskOverlayValue } from '../../shared/mask-service-api.ts';
import { PanoCursor } from './pano-cursor.ts';
import { type PanoSurface, panoSurfaceAlong } from './pano-surface.ts';
import type { PickHit } from './pick.ts';
import { MARK_OCCLUDE_BIAS_M, PANO_MODEL_OCCLUDE_BIAS_M, hiddenByDepth } from './mark-occlusion.ts';
import { PanoDiscs } from './pano-discs.ts';
import { PanoMagnifier, magnifierLayout } from './pano-magnifier.ts';
import type { MeasureController } from './measure-controller.ts';
import { isPlainLeft } from './cloud-navigator.ts';
import type { FloorRegion, FloorView } from '../../shared/bridge-api.ts';
import { floorIndexOf } from './floor-map-geom.ts';
import { type MarkPano, type PanoGroup, buildPanoGroups, cameraFloor, floorAreas, groupHas, groupsKey, pickMark, priorityPano, selectGroups } from './pano-groups.ts';
import { type PanoLook, dragLook, panoCamera, wheelLook } from './pano-look.ts';
import { PanoSphere } from './pano-sphere.ts';
import { PANO_WIPE_MS, wipeCircle, wipeProgress } from './pano-wipe.ts';
import type { SiteViewController } from './site-view-controller.ts';
import type { PointerClaim } from './cloud-navigator.ts';
import type { CropController } from './crop-controller.ts';
import { cropHasPano } from './crop-box.ts';
import type { ViewEngine } from './view-engine.ts';

export interface PanoViewDeps {
  readonly engine: Pick<ViewEngine, 'scene' | 'camera' | 'activeCamera' | 'width' | 'height' | 'requestRender' | 'beforeEachRender' | 'afterEachRender' | 'onBeforeRender' | 'pixelRatio' | 'onResize' | 'setMarkLayer' | 'renderMarks' | 'pickMarks'>;
  /** 印を描く重ねの canvas(3D 表示の canvas と同じ大きさで上に重ね、入力を受けない)。 */
  readonly overlay: HTMLCanvasElement;
  /** panoClaim はパノラマの表示で押下を先に問う持ち手(スペースクリアのセッションと 3D モデルのギズモ。詳細設計 §21.4.3)。 */
  readonly site: Pick<SiteViewController, 'navigator' | 'setPanoMode' | 'panoOn' | 'setCamera' | 'setLook' | 'cameraKind' | 'panoClick'> & {
    readonly crop?: Pick<CropController, 'box'>;
    readonly panoClaim?: PointerClaim | null;
    /** 計測(パノラマの表示でも点群の表示と同じく受ける。詳細設計 §13.15.2)。 */
    readonly measure?: Pick<MeasureController, 'active' | 'down' | 'move' | 'up' | 'cancel' | 'hover' | 'click' | 'key' | 'lookDelayPx'> | null;
    /** パノラマのマスクの持ち手(置いている間のクリック・Escape・Enter を先に渡す。押下は panoClaim の列の先頭で問う。詳細設計 §73.23.2)。 */
    readonly panoMask?: (PointerClaim & { active(): boolean }) | null;
  };
  /** 計測の拡大鏡の canvas(3D 表示の上に重ね、入力を受けない。無ければ出さない。詳細設計 §13.15.3)。 */
  readonly magnifier?: HTMLCanvasElement;
  /** 拡大鏡の入切(計測の表示の設定。省けば入。詳細設計 §13.18.5)。 */
  magnifierOn?(): boolean;
  readonly events: {
    /** パノラマの表示で隣の印を押した。 */
    pick(imageId: number): void;
    /** パノラマの表示で Escape を押した。 */
    back(): void;
    /** 点群の表示で印をクリック・ダブルクリックした(点群の表示のまま撮影位置へ動く)。 */
    visit(imageId: number): void;
    /** パノラマの表示でダブルクリックした(その位置の POI の印へ移る。詳細設計 §39.4)。 */
    poiDouble?(x: number, y: number): void;
    /** パノラマの表示の間の、印の外の POI のホバー・クリック(詳細設計 §21.4.16。隠れた POI は SiteViewController の当たりで外す)。 */
    poiPointer?(note: { readonly kind: 'hover' | 'click'; readonly x: number; readonly y: number } | { readonly kind: 'leave' }): void;
    /** パノラマの表示で印の外を左クリックした(POI のクリックより先に問う。真なら POI のクリックにしない。hit は奥行きの画像の面。詳細設計 §62.18)。 */
    surfaceClick?(x: number, y: number, hit: PickHit | null): boolean;
    /** パノラマの表示で右ボタンを 3 px 以内で離した(メニューを開く。hit は奥行きの画像の面。無ければ null。詳細設計 §21.4.18)。 */
    menu?(x: number, y: number, hit: PickHit | null): void;
    /** パノラマの表示でメニューを閉じる操作(押下・Escape・ホイール)があった。 */
    closeMenu?(): void;
    /**
     * canvas の上の押下をこの部品が受けて止める(パノラマの表示の押下と、点群の表示の印の押下)。止める前に呼ぶ。
     * 止めた押下は document の外クリックの受け(ポップオーバー)へ届かないので、呼び手が開いているポップオーバーを閉じる(詳細設計 §68.10)。
     */
    pressed?(): void;
    /** パノラマの表示で Escape を押した(メニューは閉じていない)。呼び手が開いているポップオーバーを閉じたら真を返し、そのときは点群の表示へ戻らない(詳細設計 §68.10)。 */
    escape?(): boolean;
  };
  /** メニューが開いているか(開いている間の押下・Escape はメニューを閉じるだけにする)。 */
  readonly menuOpen?: () => boolean;
  /** パノラマの奥行きが届いた・今のパノラマが替わった(POI の隠れを並べ直す。詳細設計 §21.4.16)。 */
  readonly poisChanged?: () => void;
  /** 点群の表示の印を受けない間(計測の道具・体積の計測・メッシュ化の面の選択・3D モデルの再配置・AI のラベル付けの印の選び)。 */
  readonly blocked: () => boolean;
  /** 3D モデルの再配置のモードの間(パノラマの表示の印をホバー・クリックの当たりにしない。機能設計 §20.3.5)。 */
  readonly relocating: () => boolean;
}

/**
 * 副ペインが描くロケーションマーカー(詳細設計 §58.7)。プライマリと同じ印(PanoDiscs)のシーンを、副ペインのカメラで描かせる。
 * before で印をそのカメラと高さ(CSS px)に合わせ、深度の比較を depthTest にし、プライマリで隠していても出す。after でプライマリの状態へ戻す。
 */
export interface SubViewMarks {
  readonly scene: Scene;
  before(camera: PerspectiveCamera | OrthographicCamera, heightPx: number, depthTest: boolean): void;
  after(): void;
  /** 画面に写したグループの円盤(当たり)。 */
  screenGroups(camera: PerspectiveCamera | OrthographicCamera, width: number, height: number): ScreenDisc[];
}

export class PanoViewController {
  readonly #deps: PanoViewDeps;
  readonly #sphere: PanoSphere;
  readonly #overlay: MarkOverlay;
  readonly #markers: PanoDiscs;
  /** パノラマの表示で遮蔽 ON の間、印の重ねに深度だけを描く奥行きの球(機能設計 §20.5.12)。 */
  readonly #depthSphere: PanoDepthSphere;
  /**
   * パノラマの表示の間、3D 表示のシーンに写真の球の後・3D モデルより先に深度だけを描く奥行きの球(寄せ PANO_MODEL_OCCLUDE_BIAS_M)。
   * 深度を比べる 3D モデル・メッシュ化の結果・部材などが、写真の奥行きより奥の所で隠れる(遮蔽の設定に関わらない。機能設計 §20.3.5、詳細設計 §21.4.19)。
   */
  readonly #modelDepth: PanoDepthSphere;
  /** マスクの当たる範囲の重ね表示(写真の球の内側の面。詳細設計 §73.15.4)。今のパノラマの区分だけを描く。 */
  readonly #maskOverlay: PanoOverlay;
  /** パノラマのマスクの輪郭・置いている線・ハンドル・塗り(詳細設計 §73.23.5)。 */
  readonly #maskLayer: PanoMaskLayer;
  /** カーソルの位置の面に置く円盤(機能設計 §20.3.8)。 */
  readonly #cursor: PanoCursor;
  /** 計測の拡大鏡と、それが写す 3D 表示の canvas(attach で受ける)・canvas の上の最新のカーソル(詳細設計 §13.15.3)。 */
  readonly #magnifier: PanoMagnifier | null;
  #canvas: HTMLCanvasElement | null = null;
  #magnifierAt: readonly [number, number] | null = null;
  #current: ViewPano | null = null;
  #look: PanoLook | null = null;
  /** 表示するパノラマのグループ(点群の表示は全部、パノラマの表示は今のパノラマから 100 m 以内)。 */
  #groups: readonly PanoGroup[] = [];
  /** サイトの階と階ごとの区画(機能設計 §20.5.11)。 */
  #floors: readonly FloorView[] = [];
  #areas: readonly (FloorRegion | null)[] = [];
  /** 描いている組の鍵(null は作り直しを強いる)。 */
  #drawnKey: string | null = null;
  #shown: readonly PanoGroup[] = [];
  /** 遮蔽の入切(設定 markerOcclusion。機能設計 §20.5.12)と、今のパノラマの奥行きの画像。 */
  #occlusion = false;
  #depth: { readonly imageId: number; readonly depth: ViewPanoDepth } | null = null;
  /** 重ね表示に描きたい区分(setOverlay の値)と、描いている区分の地点(描いていなければ null)。 */
  #maskOverlayWanted: { readonly value: MaskOverlayValue; readonly paints: readonly OverlayPaint[] } | null = null;
  #maskOverlayShown: number | null = null;
  #show = true;
  #drawCloud = true;
  /** 切り替わりの途中(始めた時刻。performance.now() の ms)。 */
  #wipe: { readonly start: number } | null = null;
  /** 切り替わりの割合(試験の口。途中でなければ null)。 */
  #wipeProgress: number | null = null;
  /** パノラマ → パノラマの切り替わりの所要(ms。0 以下なら即座に切り替える)。 */
  wipeMs = PANO_WIPE_MS;
  readonly #off: (() => void)[] = [];
  /** ホバーが変わった pointermove の時刻(event.timeStamp)。描いた後に遅れを記録して空にする。 */
  #hoverAt: number | null = null;
  #hoverHandled = 0;
  #renderStart = 0;
  /** 描くのに掛かった時間(試験の口。ms。読み込みの転送と選び直しを含む beforeEachRender から描き終わりまで)。 */
  readonly renderTimes: number[] = [];
  /** ホバーの遅れの記録(試験の口。ms。[入力 → 判定, 入力 → 描き終わり, 入力 → 次のフレーム])。 */
  readonly hoverTimes: [number, number, number][] = [];

  constructor(deps: PanoViewDeps) {
    this.#deps = deps;
    this.#sphere = new PanoSphere(deps.engine.scene);
    this.#modelDepth = new PanoDepthSphere(deps.engine.scene, { bias: PANO_MODEL_OCCLUDE_BIAS_M, name: 'pano-model-depth-sphere' });
    this.#maskOverlay = new PanoOverlay(deps.engine.scene);
    this.#maskLayer = new PanoMaskLayer(deps.engine.scene, { camera: () => deps.engine.camera, size: () => ({ width: deps.engine.width, height: deps.engine.height }) });
    this.#overlay = new MarkOverlay(deps.overlay, deps.engine);
    this.#depthSphere = new PanoDepthSphere(this.#overlay.scene);
    this.#markers = new PanoDiscs(this.#overlay.scene);
    this.#cursor = new PanoCursor(this.#overlay.scene);
    this.#magnifier = deps.magnifier === undefined ? null : new PanoMagnifier(deps.magnifier);
    this.#off.push(
      this.#overlay.beforeRender(() => {
        this.#select();
        this.#markers.update(deps.engine.activeCamera, deps.engine.height);
        this.#cursor.update(deps.engine.activeCamera, deps.engine.height);
        this.#placeDepthSphere();
      }),
      deps.engine.beforeEachRender(() => {
        this.#renderStart = performance.now();
        const current = this.#current;
        const d = this.#depth;
        this.#modelDepth.visible = current !== null && d !== null && d.imageId === current.imageId;
        if (!this.#sphere.visible) return;
        const camera = deps.engine.camera;
        const p = camera.position;
        this.#sphere.place([p.x, p.y, p.z], (camera.near + camera.far) / 2);
        if (this.#modelDepth.visible) this.#modelDepth.place([p.x, p.y, p.z], (camera.near + camera.far) / 2);
        if (this.#maskOverlay.visible) this.#maskOverlay.place([p.x, p.y, p.z], (camera.near + camera.far) / 2);
        this.#maskLayer.place([p.x, p.y, p.z], (camera.near + camera.far) / 2);
      }),
      deps.engine.afterEachRender(() => {
        this.#drawMagnifier();
        this.renderTimes.push(performance.now() - this.#renderStart);
        if (this.renderTimes.length > 400) this.renderTimes.shift();
      }),
      this.#overlay.afterRender(() => {
        const at = this.#hoverAt;
        if (at === null) return;
        this.#hoverAt = null;
        const rendered = performance.now() - at;
        const handled = this.#hoverHandled;
        requestAnimationFrame(() => {
          this.hoverTimes.push([handled, rendered, performance.now() - at]);
          if (this.hoverTimes.length > 200) this.hoverTimes.shift();
        });
      }),
    );
  }

  /**
   * パノラマの表示の画素ごとの遮蔽: 遮蔽 ON の間は印の材質の深度の比較を入れ、今のパノラマの奥行きが届いていれば奥行きの球を
   * 視点の位置(写真の球と同じ置き方)へ置いて描く。遮蔽 OFF・点群の表示は描かず、比較も切る。
   */
  #placeDepthSphere(): void {
    const current = this.#current;
    // 印の深度の比較は遮蔽 ON の間ずっと(点群の表示は 3D 表示の合成の深度、パノラマの表示は奥行きの球と比べる)。
    this.#markers.setDepthTest(this.#occlusion);
    const d = this.#depth;
    this.#depthSphere.visible = this.#occlusion && current !== null && d !== null && d.imageId === current.imageId;
    if (!this.#depthSphere.visible) return;
    const camera = this.#deps.engine.activeCamera as { position: { x: number; y: number; z: number }; near: number; far: number };
    const p = camera.position;
    this.#depthSphere.place([p.x, p.y, p.z], (camera.near + camera.far) / 2);
  }

  /** 点群の表示で遮蔽 ON の間は、印を 3D 表示の canvas へ点群の深度と比べて描かせる(詳細設計 §21.4.16)。 */
  #updateComposite(): void {
    this.#overlay.setComposite(this.#occlusion && this.#current === null);
  }

  get look(): PanoLook | null {
    return this.#look;
  }

  get current(): ViewPano | null {
    return this.#current;
  }

  /** パノラマのマスクの層(Viewport が描くたびに状態を渡す。詳細設計 §73.23.5)。 */
  get maskLayer(): PanoMaskLayer {
    return this.#maskLayer;
  }

  /** 点群の視点(パノラマの表示の間はパノラマの視点)。 */
  cloudCamera(): CloudCamera | null {
    return this.#deps.site.navigator.camera;
  }

  /** 点群の表示のまま、今の向きと画角を保って position へ動かす(印のクリック。機能設計 §20.3.7。地図のクリックの移動と同じ flyTo の動き)。 */
  visit(position: Vec3Tuple): void {
    const nav = this.#deps.site.navigator;
    const cam = nav.camera;
    if (this.#current !== null || cam === null) return;
    nav.flyTo({ ...cam, position: [position[0], position[1], position[2]] });
    this.#deps.engine.requestRender();
  }

  /**
   * パノラマの表示へ入る(点群の表示から、または別のパノラマから)。別のパノラマからで wipeMs が正なら、前の写真の上に円が広がって
   * 新しい写真が現れる。切り替わりの途中なら、先にそれを終わらせて(今の行き先の写真だけにして)から次の切り替わりを始める。
   */
  enter(pano: ViewPano, look: PanoLook, image: ImageBitmap): void {
    const site = this.#deps.site;
    const wipe = this.#current !== null && this.wipeMs > 0 && this.#sphere.beginWipe();
    if (!wipe) this.#endWipe();
    if (!site.panoOn && site.cameraKind === 'orbit') site.setCamera('firstPerson', false);
    site.navigator.cancel();
    this.#current = pano;
    this.#look = look;
    site.setLook(panoCamera(pano, look));
    site.setPanoMode(true);
    this.#sphere.setImage(image);
    this.#sphere.setQuaternion(pano.quaternion);
    this.#sphere.visible = true;
    this.#depthSphere.setPano(pano.position, pano.quaternion);
    this.#modelDepth.setPano(pano.position, pano.quaternion);
    // 重ね表示は地点ごと(前の地点の区分を新しい写真に重ねない。先に届いていた新しい地点の区分はここで描く。§73.15.4)。
    this.#maskOverlay.setPano(pano.quaternion);
    if (this.#maskOverlayShown !== pano.imageId) this.#applyMaskOverlay();
    if (this.#depth !== null && this.#depth.imageId !== pano.imageId) {
      this.#depth = null;
      this.#depthSphere.setDepth(null);
      this.#modelDepth.setDepth(null);
    }
    if (wipe) this.#startWipe();
    this.#updateComposite();
    this.#drawMarkers();
    this.#deps.poisChanged?.();
  }

  #startWipe(): void {
    const w = { start: performance.now() };
    this.#wipe = w;
    this.#wipeProgress = 0;
    this.#applyWipe(0);
    this.#deps.engine.onBeforeRender((now) => {
      if (this.#wipe !== w) return false;
      const t = wipeProgress(now - w.start, this.wipeMs);
      if (t >= 1) {
        this.#endWipe();
        return false;
      }
      this.#wipeProgress = t;
      this.#applyWipe(t);
      return true;
    });
  }

  #applyWipe(t: number): void {
    const { width, height, pixelRatio } = this.#deps.engine;
    const c = wipeCircle(t, width, height, pixelRatio);
    this.#sphere.setWipe(c.cx, c.cy, c.radius, c.feather);
  }

  #endWipe(): void {
    this.#wipe = null;
    this.#wipeProgress = null;
    this.#sphere.endWipe();
  }

  /** 切り替わりの割合 0〜1(試験の口。途中でなければ null)。 */
  get wipe(): number | null {
    return this.#wipeProgress;
  }

  /** 今のパノラマの写真の差し替え(違う ID は捨てる)。 */
  setImage(imageId: number, image: ImageBitmap): void {
    if (this.#current?.imageId !== imageId) {
      image.close();
      return;
    }
    this.#sphere.setImage(image);
    this.#deps.engine.requestRender();
  }

  /**
   * 画質調整の状態を写真の球へ写して描き直し、今の写真の統計を返す(パノラマの表示でない・測れなければ null。プリセットの解析が使う。
   * 詳細設計 §68.7)。
   */
  // 型は import() で書く(このメソッドの追加だけで済ませ、他の作業と重なる import の行を動かさないため)。
  setPanoAdjust(state: import('./pano-sphere.ts').PanoAdjustState): import('./pano-adjust-math.ts').PanoStats | null {
    this.#sphere.setAdjust(state);
    this.#deps.engine.requestRender();
    return this.#current === null ? null : this.#sphere.analyze();
  }

  /**
   * マスクの当たる範囲の重ね表示(詳細設計 §73.15.4)。今のパノラマの区分だけを描き(別の地点・点群の表示のときは消す)、描き直しを頼む。
   * null で消す。
   */
  setOverlay(value: MaskOverlayValue | null, paints: readonly OverlayPaint[]): void {
    this.#maskOverlayWanted = value === null ? null : { value, paints };
    this.#applyMaskOverlay();
    this.#deps.engine.requestRender();
  }

  #applyMaskOverlay(): void {
    const w = this.#maskOverlayWanted;
    const show = w !== null && w.value.imageId === this.#current?.imageId ? w : null;
    this.#maskOverlayShown = show?.value.imageId ?? null;
    this.#maskOverlay.update(show?.value ?? null, show?.paints ?? []);
  }

  /** 点群の表示へ戻る(視点は撮影位置・向き・画角のまま)。 */
  exit(): void {
    this.#cursor.set(null);
    this.#magnifierAt = null;
    this.#magnifier?.hide();
    if (this.#current === null) return;
    this.#current = null;
    this.#look = null;
    this.#endWipe();
    this.#sphere.visible = false;
    this.#modelDepth.visible = false;
    this.#applyMaskOverlay();
    this.#deps.site.setPanoMode(false);
    this.#updateComposite();
    this.#drawMarkers();
  }

  /**
   * 表示するパノラマの印(mmview2 の高さ別表示のグループ)。show が偽なら点群の表示でもパノラマの表示でも印を出さず当たりにも使わない(「印」の切り替え)。
   * drawCloud が偽なら点群の表示の印を描かない(AI のラベル付けの層が同じ位置に描いている)が、クリックとメニューの当たりには使う。
   */
  setMarkers(panos: readonly MarkPano[], floors: readonly FloorView[], show = true, drawCloud = true): void {
    this.#groups = buildPanoGroups(panos);
    this.#floors = floors;
    this.#areas = floorAreas(floors, panos);
    this.#show = show;
    this.#drawCloud = drawCloud;
    this.#drawMarkers();
  }

  #drawMarkers(): void {
    this.#drawnKey = null;
    this.#select();
    this.#overlay.requestRender();
  }

  /**
   * 出すグループを選び、組が変わったときだけ印を作り直す(機能設計 §20.5.11)。パノラマの表示は今のパノラマの階・撮影位置、
   * 点群の表示はカメラの位置で、カメラが階の区画の中ならその階、外なら階を問わない。どちらも 100 m 以内・近い順に 50 個まで。
   */
  #select(): void {
    const current = this.#current;
    const floors = this.#floors;
    // 印の入切(show)はグループを選ばずに描くかだけに写す(副ペインがプライマリで隠した印を描くため。2026-11-07)。
    let picked: readonly PanoGroup[] = [];
    {
      if (current !== null) picked = selectGroups(this.#groups, current.position, floors.length === 0 ? null : floorIndexOf(floors, current.position[2]), floors);
      else {
        const cam = this.#deps.site.navigator.camera;
        // クロップ中は箱にかからない(床から撮影位置までの縦の線が箱の外の)グループを出さない(機能設計 §45.4。2026-11-06)。
        const box = this.#deps.site.crop?.box ?? null;
        const groups = box === null ? this.#groups : this.#groups.filter((g) => cropHasPano(box, g.base.camera, g.base.floorZ));
        if (cam !== null) picked = selectGroups(groups, cam.position, cameraFloor(floors, cam.position, this.#areas), floors);
      }
    }
    // 遮蔽はどちらの表示も画素ごとに隠す(点群の表示は点群の深度の合成、パノラマの表示は奥行きの球)ので、グループを除かない。
    const visible = picked;
    const key = `${current === null ? (this.#drawCloud ? 'c' : 'h') : 'p'}${this.#show ? '' : '-'}:${groupsKey(visible)}`;
    if (key === this.#drawnKey) return;
    this.#drawnKey = key;
    this.#shown = this.#show ? visible : [];
    this.#markers.setGroups(visible, this.#show && (current !== null || this.#drawCloud));
  }

  /** 遮蔽の入切(設定 markerOcclusion)。 */
  setOcclusion(on: boolean): void {
    if (on === this.#occlusion) return;
    this.#occlusion = on;
    this.#updateComposite();
    this.#drawMarkers();
  }

  /** 今のパノラマの奥行きの画像(届いた・無いと分かった。違う画像 ID は捨てる)。 */
  setDepth(imageId: number, depth: ViewPanoDepth | null): void {
    if (this.#current?.imageId !== imageId) return;
    this.#depth = depth === null ? null : { imageId, depth };
    this.#depthSphere.setDepth(depth);
    this.#modelDepth.setDepth(depth);
    this.#modelDepth.visible = true;
    this.#deps.engine.requestRender();
    this.#drawMarkers();
    this.#deps.poisChanged?.();
  }

  /**
   * 今のパノラマの奥行きで point が隠れるか(パノラマの表示で奥行きがあるときだけ)。寄せの既定は印・POI の visibility_check の MARK_OCCLUDE_BIAS_M、
   * 3D モデルのクリックの当たりは描く側と同じ PANO_MODEL_OCCLUDE_BIAS_M を渡す(詳細設計 §21.4.19)。
   */
  panoHidden(point: Vec3, bias: number = MARK_OCCLUDE_BIAS_M): boolean {
    const current = this.#current;
    const d = this.#depth;
    if (current === null || d === null || d.imageId !== current.imageId) return false;
    return hiddenByDepth(d.depth, current.quaternion, current.position, point, bias);
  }

  /** 副ペインが描くロケーションマーカー(詳細設計 §58.7)。 */
  subViewMarks(): SubViewMarks {
    let saved: { readonly visible: boolean; readonly sphere: boolean } | null = null;
    return {
      scene: this.#overlay.scene,
      before: (camera, heightPx, depthTest) => {
        this.#select();
        saved = { visible: this.#markers.visible, sphere: this.#depthSphere.visible };
        this.#markers.setVisible(true);
        this.#markers.setDepthTest(depthTest);
        this.#markers.update(camera, heightPx);
        // 奥行きの球はプライマリのパノラマのもの(副ペインでは描かない)。
        this.#depthSphere.visible = false;
      },
      after: () => {
        if (saved !== null) {
          this.#markers.setVisible(saved.visible);
          this.#depthSphere.visible = saved.sphere;
          saved = null;
        }
        this.#markers.setDepthTest(this.#occlusion);
      },
      screenGroups: (camera, width, height) => this.#markers.screenGroups(camera, width, height),
    };
  }

  /** 遮蔽で丸ごと隠したグループ(試験の口。画素ごとに隠すので、いつも空)。 */
  get occludedGroups(): readonly number[] {
    return [];
  }

  /** 点群の表示で、印を点群の深度で隠しているか(試験の口)。 */
  get cloudDepth(): boolean {
    return this.#overlay.composite;
  }

  /** パノラマの表示で奥行きの球を描いているか(試験の口)。 */
  get depthSphere(): boolean {
    return this.#depthSphere.visible;
  }

  /** パノラマの表示で 3D 表示のシーンに奥行きの球を描いているか(3D モデルを奥行きで隠しているか。試験の口)。 */
  get modelDepth(): boolean {
    return this.#modelDepth.visible;
  }

  /** 奥行きの画像を持っているパノラマ(試験の口)。 */
  get depthImageId(): number | null {
    return this.#depth?.imageId ?? null;
  }

  /** 出しているグループ(試験の口)。 */
  get shownGroups(): readonly number[] {
    return this.#shown.map((g) => g.base.imageId);
  }

  /** 今の表示のグループの円盤の画面の位置と半径(imageId は base。試験の口)。 */
  screenMarkers(): ScreenDisc[] {
    if (this.#deps.site.navigator.camera === null) return [];
    // 点群の平行投影の間は平行投影のカメラで写す(詳細設計 §53.9)。
    const { activeCamera: camera, width, height } = this.#deps.engine;
    return this.#markers.screenGroups(camera, width, height);
  }

  /** 展開中のサブマーカーの画面の位置と半径(試験の口)。 */
  screenSubs(): ScreenDisc[] {
    if (this.#deps.site.navigator.camera === null) return [];
    // 点群の平行投影の間は平行投影のカメラで写す(詳細設計 §53.9)。
    const { activeCamera: camera, width, height } = this.#deps.engine;
    return this.#markers.screenSubs(camera, width, height);
  }

  /** 位置 (x, y) の的(サブマーカーを先に、無ければグループの円盤のうち最も手前)。 */
  #targetAt(x: number, y: number): { readonly kind: 'sub' | 'group'; readonly imageId: number } | null {
    if (!this.#show) return null;
    const t = pickMark(this.screenSubs(), this.screenMarkers(), x, y);
    if (t === null || !this.#occlusion) return t;
    // 遮蔽 ON は、描画と同じ深度を通って見えている画素の円盤だけを当てる(隠れた部分はホバー・クリックしない。詳細設計 §21.4.17)。
    const { items, targets } = this.#markers.pickItems();
    const id = this.#overlay.pick(x, y, items, (o) => o.name === 'pano-depth-sphere');
    if (id === undefined) return t;
    return id === null ? null : (targets[id] ?? null);
  }

  /** 位置 (x, y) の印で移るパノラマ(サブマーカーはそのパノラマ、グループの円盤は 中 > 高 > 低)。無ければ null。 */
  markerAt(x: number, y: number): number | null {
    const t = this.#targetAt(x, y);
    if (t === null) return null;
    if (t.kind === 'sub') return t.imageId;
    const g = this.#groups.find((x) => x.base.imageId === t.imageId);
    return g === undefined ? null : priorityPano(g).imageId;
  }

  /** ホバーの状態(試験の口): 展開しているグループ(base)・ホバーのサブマーカー・飾りの組の数と位置。 */
  get hover(): { readonly id: number | null; readonly sub: number | null; readonly decor: boolean; readonly decors: ReturnType<PanoDiscs['decorProbe']> } {
    const g = this.#markers.expanded;
    return { id: g?.base.imageId ?? null, sub: this.#markers.hoverSub, decor: this.#markers.decorCount > 0, decors: this.#markers.decorProbe() };
  }

  /** 今のパノラマが入っているグループか(試験の口)。 */
  currentInGroup(imageId: number): boolean {
    const c = this.#current;
    const g = this.#groups.find((x) => x.base.imageId === imageId);
    return c !== null && g !== undefined && groupHas(g, c.imageId);
  }

  #setLook(look: PanoLook): void {
    const pano = this.#current;
    if (pano === null) return;
    this.#look = look;
    this.#deps.site.setLook(panoCamera(pano, look));
  }

  /** 画面の点の視線の方向にある面(今のパノラマの奥行きの画像から。パノラマの表示でない・奥行きが無い・値なしなら null。機能設計 §20.3.8)。 */
  surfaceAt(x: number, y: number): PanoSurface | null {
    const pano = this.#current;
    const depth = this.#depth;
    const cam = this.#deps.site.navigator.camera;
    if (pano === null || depth === null || depth.imageId !== pano.imageId || cam === null) return null;
    const dir = screenRayDir(cam, x, y, this.#deps.engine.width, this.#deps.engine.height);
    return panoSurfaceAlong(depth.depth, pano.quaternion, pano.position, dir);
  }

  /** カーソルの円盤の面(試験の口。出していなければ null)。 */
  get cursor(): PanoSurface | null {
    return this.#cursor.surface;
  }

  /** 右クリックのメニューの当たり(面の位置・距離・法線。source は 'pano')。 */
  #hitAt(x: number, y: number): PickHit | null {
    const s = this.surfaceAt(x, y);
    return s === null ? null : { point: s.point, depth: s.distance, source: 'pano', normal: s.normal };
  }

  /** カーソルの円盤を置き直す(at が null なら消す)。変われば印の重ねだけを描き直す。 */
  #updateCursor(at: readonly [number, number] | null): void {
    if (this.#cursor.set(at === null ? null : this.surfaceAt(at[0], at[1]))) this.#overlay.requestRender();
  }

  /** 計測の道具を選んでいる(パノラマの表示の入力を計測へ振り分ける。詳細設計 §13.15.2)。 */
  #measuring(): boolean {
    return this.#deps.site.measure?.active === true;
  }

  /** 拡大鏡を出す間: 計測の道具を選んでいるか、パノラマのマスクを置いている(詳細設計 §73.23.2)。 */
  #toolCursor(): boolean {
    return this.#measuring() || this.#deps.site.panoMask?.active() === true;
  }

  /** 拡大鏡を描き直す(パノラマの表示と点群の表示で道具を選び、拡大鏡を入れていて、カーソルが canvas の上にある間だけ。他は消す。詳細設計 §13.15.3・§13.18.5)。 */
  #drawMagnifier(): void {
    const mag = this.#magnifier;
    if (mag === null) return;
    const at = this.#magnifierAt;
    const canvas = this.#canvas;
    if (at === null || canvas === null || !this.#toolCursor() || this.#deps.magnifierOn?.() === false) {
      mag.hide();
      return;
    }
    const { width, height, pixelRatio } = this.#deps.engine;
    mag.draw(canvas, magnifierLayout(at[0], at[1], width, height), pixelRatio);
  }

  /** 拡大鏡の置き場(試験の口。出していなければ null)。 */
  get magnifier(): { readonly x: number; readonly y: number } | null {
    const m = this.#magnifier?.shown ?? null;
    return m === null ? null : { x: m.cx, y: m.cy };
  }

  attach(canvas: HTMLCanvasElement, win: Window): () => void {
    this.#canvas = canvas;
    const onCanvas = (e: Event): boolean => e.target === canvas;
    // キーは 3D 表示が受ける所(canvas・本文・何も選んでいない)だけを止め、パネルの欄とボタンへの入力は止めない。
    const doc = canvas.ownerDocument;
    const ownsKey = (t: EventTarget | null): boolean => t === null || t === canvas || t === win || t === doc || t === doc.body || t === doc.documentElement;
    const local = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    let press: { x: number; y: number; lastX: number; lastY: number; moved: number; id: number } | null = null;
    /** パノラマの表示で右ボタンを押した(3 px 以内で離すとメニュー)。 */
    let menuPress: { x: number; y: number; moved: number } | null = null;
    /** 点群の表示で印の上を押した(印へ動く。点群の操作へ渡さない)。 */
    let visit: { x: number; y: number; id: number; moved: number } | null = null;
    /** パノラマの表示で持ち手(3D モデルのギズモ)が取った押下(離すまで、以後の移動・離す・取り消しを渡す)。 */
    let claimed: PointerClaim | null = null;
    const hoverAt = (e: PointerEvent): void => {
      const [x, y] = local(e);
      const t = onCanvas(e) && (this.#current !== null ? !this.#deps.relocating() && !this.#measuring() : !this.#deps.blocked()) ? this.#targetAt(x, y) : null;
      if (this.#markers.setHover(t)) {
        this.#hoverAt = e.timeStamp;
        this.#hoverHandled = performance.now() - e.timeStamp;
        // 点群は描き直さず、印の重ねだけを描き直す(機能設計 §20.5.10)。
        this.#overlay.requestRender();
      }
    };
    const stop = (e: Event): void => {
      e.stopImmediatePropagation();
      e.stopPropagation();
    };
    const down = (e: PointerEvent): void => {
      if (this.#current === null && onCanvas(e) && e.button === 0 && !this.#deps.blocked()) {
        const [x, y] = local(e);
        const id = this.markerAt(x, y);
        if (id !== null) {
          this.#deps.events.pressed?.();
          stop(e);
          visit = { x, y, id, moved: 0 };
          return;
        }
      }
      if (this.#current === null || !onCanvas(e)) return;
      // 止めると document の外クリックの受けへ届かないので、先に呼び手へ知らせる(開いているポップオーバーを閉じる。詳細設計 §68.10)。
      this.#deps.events.pressed?.();
      stop(e);
      // メニューが開いている間の押下はメニューを閉じるだけ(点群の表示の調停と同じ。機能設計 §20.3.9)。
      if (this.#deps.menuOpen?.() === true) {
        this.#deps.events.closeMenu?.();
        return;
      }
      // スペースクリアのセッション・3D モデルのギズモの持ち手が取る押下は持ち手へ渡し、見回し・メニュー・クリックにしない(機能設計 §20.3.5、詳細設計 §21.4.3)。
      const claim = this.#deps.site.panoClaim ?? null;
      if (claim !== null) {
        const [cx, cy] = local(e);
        if (claim.down(cx, cy, performance.now(), { button: e.button, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, pointerId: e.pointerId })) {
          claimed = claim;
          return;
        }
      }
      // 選んだ計測の点の印の押下は計測が取る(点のドラッグ。詳細設計 §13.15.2)。
      const measure = this.#deps.site.measure ?? null;
      if (measure !== null) {
        const [mx, my] = local(e);
        if (measure.down(mx, my, performance.now(), { button: e.button, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, pointerId: e.pointerId })) {
          claimed = measure;
          return;
        }
      }
      if (e.button === 2) {
        const [mx, my] = local(e);
        menuPress = { x: mx, y: my, moved: 0 };
        return;
      }
      if (e.button !== 0) return;
      const [x, y] = local(e);
      press = { x, y, lastX: x, lastY: y, moved: 0, id: e.pointerId };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // 捕まえられなくても見回しは続けられる。
      }
    };
    const move = (e: PointerEvent): void => {
      if (claimed !== null) {
        stop(e);
        const [x, y] = local(e);
        claimed.move(x, y);
        return;
      }
      if (visit !== null) {
        stop(e);
        const [x, y] = local(e);
        visit.moved = Math.max(visit.moved, Math.hypot(x - visit.x, y - visit.y));
        return;
      }
      if (this.#current === null) {
        // 点群の表示(平行投影を含む)でも、道具を選んでいる間は拡大鏡がカーソルを追う(詳細設計 §13.18.5)。
        this.#magnifierAt = onCanvas(e) ? local(e) : null;
        if (this.#magnifier !== null && (this.#toolCursor() || this.#magnifier.shown !== null)) this.#deps.engine.requestRender();
        hoverAt(e);
        return;
      }
      // カーソルの円盤(機能設計 §20.3.8): canvas の上なら視線の方向の面へ置き、外れたら消す(ドラッグの間も追う)。
      this.#updateCursor(onCanvas(e) ? local(e) : null);
      // 拡大鏡はカーソルを追って描き直す(道具を選んでいる間。詳細設計 §13.15.3)。
      this.#magnifierAt = onCanvas(e) ? local(e) : null;
      if (this.#magnifier !== null && (this.#toolCursor() || this.#magnifier.shown !== null)) this.#deps.engine.requestRender();
      if (menuPress !== null) {
        stop(e);
        const [mx, my] = local(e);
        menuPress.moved = Math.max(menuPress.moved, Math.hypot(mx - menuPress.x, my - menuPress.y));
        return;
      }
      if (press === null) {
        if (onCanvas(e)) stop(e);
        hoverAt(e);
        // ギズモのハンドルのホバー(軸の強調と grab のカーソル)。canvas の外では外す。
        const [hx, hy] = local(e);
        if (onCanvas(e)) this.#deps.site.panoClaim?.hover(hx, hy);
        else this.#deps.site.panoClaim?.hover(null, null);
        // 計測の候補の輪・点の印の掴む形(詳細設計 §13.15.2)。
        if (onCanvas(e)) this.#deps.site.measure?.hover(hx, hy);
        else this.#deps.site.measure?.hover(null, null);
        // 印の外なら POI のホバー(印が POI より手前の当たり)。
        if (onCanvas(e) && this.#markers.expanded === null) {
          const [x, y] = local(e);
          this.#deps.events.poiPointer?.({ kind: 'hover', x, y });
        } else this.#deps.events.poiPointer?.({ kind: 'leave' });
        return;
      }
      stop(e);
      const [x, y] = local(e);
      const look = this.#look;
      press.moved = Math.max(press.moved, Math.hypot(x - press.x, y - press.y));
      if (look !== null && press.moved > CLICK_MOVE_PX) this.#setLook(dragLook(look, x - press.lastX, y - press.lastY, this.#deps.engine.height));
      press.lastX = x;
      press.lastY = y;
    };
    const up = (e: PointerEvent): void => {
      if (claimed !== null) {
        const c = claimed;
        claimed = null;
        stop(e);
        const [x, y] = local(e);
        c.up(x, y, performance.now());
        return;
      }
      if (visit !== null) {
        const v = visit;
        visit = null;
        stop(e);
        if (v.moved <= CLICK_MOVE_PX) this.#deps.events.visit(v.id);
        return;
      }
      if (this.#current === null) return;
      if (menuPress !== null && e.button === 2) {
        const m = menuPress;
        menuPress = null;
        stop(e);
        // 3 px 以内で離したら、奥行きの画像の面を当たりにしてメニューを開く(機能設計 §20.3.9)。
        if (m.moved <= CLICK_MOVE_PX) this.#deps.events.menu?.(m.x, m.y, this.#hitAt(m.x, m.y));
        return;
      }
      const p = press;
      press = null;
      if (p === null) {
        if (onCanvas(e)) stop(e);
        return;
      }
      stop(e);
      if (p.moved > CLICK_MOVE_PX) return;
      const [x, y] = local(e);
      const measure = this.#deps.site.measure ?? null;
      const how = { button: e.button, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, pointerId: e.pointerId };
      // パノラマのマスクを置いている間のクリックは点を置くだけ(計測・印・3D モデル・面・POI のクリックにしない。詳細設計 §73.23.2)。
      const panoMask = this.#deps.site.panoMask ?? null;
      if (panoMask !== null && panoMask.active()) {
        if (isPlainLeft(how)) panoMask.click(x, y, performance.now(), how);
        return;
      }
      // 計測の道具を選んでいる間のクリックは点を置くだけ(印・3D モデル・面・POI のクリックにしない。詳細設計 §13.15.2)。
      if (measure !== null && measure.active) {
        if (isPlainLeft(how)) measure.click(x, y, performance.now(), how);
        return;
      }
      // 3D モデルの再配置のモードの間は印を当たりにしない(点群の表示の印と同じ。ダブルクリックの再配置を印の移動にしない。機能設計 §20.3.5)。
      const id = this.#deps.relocating() ? null : this.markerAt(x, y);
      // 今のパノラマの印(同じグループの今の高さ)は移らない。印の外は 3D モデルのクリック(選択・ダブルクリックの再配置。機能設計 §20.3.5)の後、面のクリック・POI のクリック(選ぶ)。
      if (id !== null && id !== this.#current.imageId) this.#deps.events.pick(id);
      else if (id === null) {
        this.#deps.site.panoClick(x, y, performance.now());
        // 道具を選んでいないクリックはラベルでの計測の選び・選びの解除(点群の表示と同じ。詳細設計 §13.15.2)。
        measure?.click(x, y, performance.now(), how);
        if (this.#deps.events.surfaceClick?.(x, y, this.#hitAt(x, y)) !== true) this.#deps.events.poiPointer?.({ kind: 'click', x, y });
      }
    };
    const cancel = (e: Event): void => {
      visit = null;
      menuPress = null;
      if (claimed !== null) {
        const c = claimed;
        claimed = null;
        c.cancel();
        if (onCanvas(e)) stop(e);
        return;
      }
      if (this.#current === null) return;
      press = null;
      if (onCanvas(e)) stop(e);
    };
    const wheel = (e: WheelEvent): void => {
      if (this.#current === null || !onCanvas(e)) return;
      stop(e);
      e.preventDefault();
      if (this.#deps.menuOpen?.() === true) this.#deps.events.closeMenu?.();
      const look = this.#look;
      if (look !== null) this.#setLook(wheelLook(look, e.deltaY));
    };
    const menu = (e: Event): void => {
      if (this.#current === null || !onCanvas(e)) return;
      stop(e);
      e.preventDefault();
    };
    const dbl = (e: MouseEvent): void => {
      if (!onCanvas(e)) return;
      if (this.#current !== null) {
        stop(e);
        // 計測の道具を選んでいる間のダブルクリックは計測を終えるだけ(終える判定はクリックの時刻で行う。詳細設計 §13.15.2)。
        if (this.#measuring()) return;
        const [px, py] = local(e);
        // パノラマのマスクを置いている間と、置き終えたクリックに続くダブルクリックは持ち手が受けるだけ(POI へ移らない。詳細設計 §73.23.2)。
        if (this.#deps.site.panoMask?.dblclick?.(px, py) === true) return;
        // スペースクリアの再配置のモードのダブルクリックは持ち手が受ける(点群の表示と同じく POI への移動も行う。機能設計 §20.3.5)。
        this.#deps.site.panoClaim?.dblclick?.(px, py);
        this.#deps.events.poiDouble?.(px, py);
        return;
      }
      if (this.#deps.blocked()) return;
      const [x, y] = local(e);
      const id = this.markerAt(x, y);
      if (id === null) return;
      stop(e);
      this.#deps.events.visit(id);
    };
    const key = (e: KeyboardEvent): void => {
      if (this.#current === null || !ownsKey(e.target)) return;
      stop(e);
      if (e.key === 'Escape') {
        e.preventDefault();
        // パノラマのマスクを置いている間の Escape は置くのをやめる(ほかの持ち手が取った押下の間は、先にそれを取り消す。詳細設計 §73.23.2)。
        if (claimed === null && this.#deps.site.panoMask?.key('Escape') === true) return;
        // ギズモのドラッグ中は取り消して押した時の変形へ戻すだけ(機能設計 §13.11.3)。メニューが開いていれば閉じるだけ(点群の表示へは戻らない)。ポップオーバーが開いていても閉じるだけ(詳細設計 §68.10)。
        if (claimed !== null && claimed.dragging === true) {
          const c = claimed;
          claimed = null;
          c.cancel();
        } else if (this.#deps.menuOpen?.() === true) this.#deps.events.closeMenu?.();
        // 計測(点のドラッグの取りやめ・置いている計測をやめる・道具を外す)を先に受ける(詳細設計 §13.15.2)。
        else if (this.#deps.site.measure?.key('Escape') === true) return;
        else if (this.#deps.events.escape?.() !== true) this.#deps.events.back();
      } else if (e.code === 'Enter' && this.#deps.site.panoMask?.key('Enter') === true) {
        // パノラマのマスクの多角形を閉じる(詳細設計 §73.23.2)。
        e.preventDefault();
      } else if ((e.code === 'Delete' || e.code === 'Backspace') && this.#deps.site.panoClaim?.key(e.code) === true) {
        // スペースクリアの形状編集で選んだ頂点の削除は持ち手へ渡す(点群の表示と同じ。機能設計 §20.3.5)。
        e.preventDefault();
      } else if ((e.code === 'Delete' || e.code === 'Backspace' || e.code === 'Enter') && this.#deps.site.measure?.key(e.code) === true) {
        // 計測の Enter・Backspace・Delete(点群の表示と同じ。詳細設計 §13.15.2)。
        e.preventDefault();
      }
    };
    const opts = { capture: true } as const;
    const pairs: [string, EventListener][] = [
      ['pointerdown', down as EventListener],
      ['pointermove', move as EventListener],
      ['pointerup', up as EventListener],
      ['pointercancel', cancel],
      ['dblclick', dbl as EventListener],
      ['contextmenu', menu],
      ['keydown', key as EventListener],
      ['keyup', ((e: KeyboardEvent) => {
        if (this.#current !== null && ownsKey(e.target)) stop(e);
      }) as EventListener],
    ];
    for (const [type, fn] of pairs) win.addEventListener(type, fn, opts);
    win.addEventListener('wheel', wheel as EventListener, { capture: true, passive: false });
    const off = (): void => {
      for (const [type, fn] of pairs) win.removeEventListener(type, fn, opts);
      win.removeEventListener('wheel', wheel as EventListener, opts);
    };
    this.#off.push(off);
    return off;
  }

  dispose(): void {
    for (const off of this.#off.splice(0)) off();
    this.#sphere.dispose();
    this.#markers.dispose();
    this.#cursor.dispose();
    this.#depthSphere.dispose();
    this.#modelDepth.dispose();
    this.#maskOverlay.dispose();
    this.#maskLayer.dispose();
    this.#overlay.dispose();
  }
}
