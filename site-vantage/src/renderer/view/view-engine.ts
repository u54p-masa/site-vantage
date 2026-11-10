// WebGL・シーン・カメラ・描く時機(詳細設計 §1.5)。変化があったときと動きの間だけ描く。
// シーンはサイト座標のまま置き、camera.up を +z にする。色の管理は切り、点の色をそのまま出す。
import { Color, ColorManagement, LinearSRGBColorSpace, OrthographicCamera, PerspectiveCamera, Scene, Vector2, WebGLRenderer, type Object3D } from 'three';
import { ORTHO_DEPTH_M, ORTHO_FAR_M, ORTHO_NEAR_M, upAxis, viewDirection, type CloudCamera } from './cloud-camera.ts';

export { ORTHO_NEAR_M };
import { CloudEdlPass } from './cloud-edl.ts';
import { type MarkLayer, MarkComposite } from './mark-composite.ts';
import { MarkIdPass, type MarkPickItem } from './mark-pick.ts';
import type { Box3 } from '../../shared/node-box.ts';
import { createPlanCamera, writePlanCamera, type PlanView } from './plan-camera.ts';

ColorManagement.enabled = false;

/** FrameScheduler が使うアニメーションフレームの口(既定は window の requestAnimationFrame。試験で差し替える)。 */
export interface FrameClock {
  request(callback: (now: number) => void): number;
  cancel(handle: number): void;
}

/**
 * 描く時機。WebGL を持たない。requestRender は次のフレームに 1 回だけ描かせ、onBeforeRender の関数は真を返す間だけ
 * 次のフレームも描かせる。beforeEachRender の関数は描くたびに直前に呼ぶが、次のフレームは求めない(止まっている間は描かない)。
 */
export class FrameScheduler {
  readonly #clock: FrameClock;
  readonly #render: () => void;
  readonly #beforeRender = new Set<(now: number) => boolean>();
  readonly #beforeEach = new Set<() => void>();
  readonly #afterEach = new Set<() => void>();
  #frame: number | null = null;
  #disposed = false;

  constructor(clock: FrameClock, render: () => void) {
    this.#clock = clock;
    this.#render = render;
  }

  /** 描く前に呼ぶ関数(真を返す間は次のフレームも描く)。 */
  onBeforeRender(fn: (now: number) => boolean): () => void {
    this.#beforeRender.add(fn);
    this.requestRender();
    return () => this.#beforeRender.delete(fn);
  }

  /** 描くたびに直前に呼ぶ関数(次のフレームは求めない)。 */
  beforeEachRender(fn: () => void): () => void {
    this.#beforeEach.add(fn);
    return () => this.#beforeEach.delete(fn);
  }

  /** 描くたびに直後に呼ぶ関数(次のフレームは求めない)。 */
  afterEachRender(fn: () => void): () => void {
    this.#afterEach.add(fn);
    return () => this.#afterEach.delete(fn);
  }

  requestRender(): void {
    if (this.#frame !== null || this.#disposed) return;
    this.#frame = this.#clock.request((now) => {
      this.#frame = null;
      let again = false;
      for (const fn of [...this.#beforeRender]) {
        if (fn(now)) again = true;
        else this.#beforeRender.delete(fn);
      }
      for (const fn of [...this.#beforeEach]) fn();
      this.#render();
      for (const fn of [...this.#afterEach]) fn();
      if (again) this.requestRender();
    });
  }

  dispose(): void {
    this.#disposed = true;
    if (this.#frame !== null) this.#clock.cancel(this.#frame);
    this.#frame = null;
  }
}

/** 透視のカメラ。WebGL を持たない。+z を上にする。 */
export function createViewCamera(): PerspectiveCamera {
  const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
  camera.up.set(0, 0, 1);
  return camera;
}


/** 点群の平行投影のカメラ(+z を上にする)。 */
export function createOrthoViewCamera(): OrthographicCamera {
  const camera = new OrthographicCamera(-1, 1, 1, -1, ORTHO_NEAR_M, ORTHO_FAR_M);
  camera.up.set(0, 0, 1);
  return camera;
}

/**
 * 平行投影の CloudCamera を three のカメラへ写す: 位置は視点 − 視線 × ORTHO_DEPTH_M、範囲は ±描く面の幅・高さ(px) ÷ 2 × 縮尺
 * (IVION の updateOrthographicCameraParameters と同じ。窓の大きさを変えても縮尺は変わらず、見える範囲が変わる。詳細設計 §53.5)。
 */
export function writeOrthoCamera(cam: CloudCamera, camera: OrthographicCamera, widthPx: number, heightPx: number): void {
  const d = viewDirection(cam);
  const up = upAxis(cam.yaw, cam.pitch);
  const mpp = cam.orthoMpp ?? 1;
  const half = (Math.max(1, heightPx) * mpp) / 2;
  const halfW = (Math.max(1, widthPx) * mpp) / 2;
  const p = cam.position;
  camera.position.set(p[0] - d[0] * ORTHO_DEPTH_M, p[1] - d[1] * ORTHO_DEPTH_M, p[2] - d[2] * ORTHO_DEPTH_M);
  camera.up.set(up[0], up[1], up[2]);
  camera.lookAt(p[0], p[1], p[2]);
  camera.up.set(0, 0, 1);
  camera.left = -halfW;
  camera.right = halfW;
  camera.top = half;
  camera.bottom = -half;
  camera.zoom = 1;
  camera.near = ORTHO_NEAR_M;
  camera.far = ORTHO_FAR_M;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

/**
 * 透視・平面図・点群の平行投影の 3 つのカメラと、描く・大きさを合わせる・LOD に使う activeCamera(詳細設計 §11.7・§53.5)。WebGL を持たない。
 * 平面図と点群の平行投影の間は大きさの変更で平行投影の範囲を当て直す。activeCamera は平面図 > 点群の平行投影 > 透視。
 */
export class ViewCameras {
  readonly camera = createViewCamera();
  readonly planCamera = createPlanCamera();
  readonly orthoCamera = createOrthoViewCamera();
  #plan: { view: PlanView; box: Box3 | null } | null = null;
  #cloudOrtho: CloudCamera | null = null;
  #aspect = 1;
  #width = 1;
  #height = 1;

  get activeCamera(): PerspectiveCamera | OrthographicCamera {
    if (this.#plan !== null) return this.planCamera;
    return this.#cloudOrtho === null ? this.camera : this.orthoCamera;
  }

  /** 点群の平行投影の視点を当てる(null か縮尺の無い CloudCamera で透視へ戻す)。 */
  setCloudOrtho(cam: CloudCamera | null): void {
    this.#cloudOrtho = cam === null || cam.orthoMpp === undefined ? null : cam;
    if (this.#cloudOrtho !== null) writeOrthoCamera(this.#cloudOrtho, this.orthoCamera, this.#width, this.#height);
  }

  get planView(): PlanView | null {
    return this.#plan?.view ?? null;
  }

  /** 平面図の視点を当てる(null で透視へ戻す)。 */
  setPlan(view: PlanView | null, box: Box3 | null): void {
    this.#plan = view === null ? null : { view, box };
    if (view !== null) writePlanCamera(view, this.planCamera, box, this.#aspect);
  }

  resize(width: number, height: number): void {
    this.#aspect = width / Math.max(1, height);
    this.#width = width;
    this.#height = height;
    this.camera.aspect = this.#aspect;
    this.camera.updateProjectionMatrix();
    if (this.#plan !== null) writePlanCamera(this.#plan.view, this.planCamera, this.#plan.box, this.#aspect);
    // 平行投影は縮尺を保って範囲を描く面の px から決め直す(詳細設計 §53.5)。
    if (this.#cloudOrtho !== null) writeOrthoCamera(this.#cloudOrtho, this.orthoCamera, this.#width, this.#height);
  }
}

/** 副ペインの 1 回の描画(詳細設計 §58.7)。 */
export interface SubViewFrame {
  readonly camera: OrthographicCamera | PerspectiveCamera;
  /** ペインの CSS px。 */
  readonly width: number;
  readonly height: number;
  /** 描くシーンの直下の子(他の子は描く間だけ隠す。隠れている子も描く間だけ出す)。 */
  readonly only: readonly Object3D[];
  /** 描く直前(scale は canvas に収める縮尺 0〜1)と直後に呼ぶ。uniform の差し替えと戻し。 */
  before?(scale: number): void;
  after?(): void;
  /** エッジの強調を掛ける点群の根(null で掛けない。省けばプライマリと同じ。ペインごとの表示設定。詳細設計 §47.6)。 */
  readonly edlCloud?: Object3D | null;
  /** 点群の後に描くロケーションマーカー(省けば描かない)。occlude なら点群を描画先へ描き、寄せた深度と比べて印を描く(プライマリの遮蔽の合成と同じ。詳細設計 §21.4.16・§58.7)。 */
  readonly marks?: SubViewMarks;
}

/** 副ペインのロケーションマーカーの層。before は描く直前(heightPx は描く高さ。CSS px)。 */
export interface SubViewMarks {
  readonly scene: Scene;
  readonly occlude: boolean;
  before(heightPx: number): void;
  after(): void;
}

/** プライマリビューより先に canvas の左下へ描き、2D の canvas へ写す副ペイン(点群の立面。詳細設計 §58.7)。 */
export interface SubView {
  /** 描かないときは null。 */
  prepare(): SubViewFrame | null;
  /** canvas の bitmap の (sx, sy, sw, sh)(device px、上が 0)に描いた。 */
  present(source: HTMLCanvasElement, sx: number, sy: number, sw: number, sh: number): void;
}

export class ViewEngine {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly cameras = new ViewCameras();
  readonly camera = this.cameras.camera;
  readonly #canvas: HTMLCanvasElement;
  readonly #frames: FrameScheduler;
  readonly #resize: ResizeObserver;
  readonly #resized = new Set<() => void>();
  readonly #contextLost = new Set<() => void>();
  readonly #contextRestored = new Set<() => void>();
  /** 描き方(エッジの強調を掛けている間は 3 段。詳細設計 §47.5)。 */
  readonly #edl = new CloudEdlPass();
  /** 点群の表示のロケーションマーカーの遮蔽の合成(詳細設計 §21.4.16)と、その間に描く印の層。 */
  readonly #composite = new MarkComposite();
  #markLayer: MarkLayer | null = null;
  #idPass: MarkIdPass | null = null;
  /** 遮蔽の合成で寄せ無しの深度で印を隠す、置いた物の層の根(シーンの直下の子。詳細設計 §21.4.16)。 */
  readonly #occluders = new Set<Object3D>();
  /** 副ペインと、そのエッジの強調の描画先・ロケーションマーカーの遮蔽の合成(詳細設計 §58.7)。 */
  readonly #subViews = new Map<SubView, { readonly edl: CloudEdlPass; readonly composite: MarkComposite }>();
  /** setSize に渡した CSS px。 */
  #cssSize: [number, number] = [1, 1];

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    this.renderer.setPixelRatio(window.devicePixelRatio);
    // clippingPlanes を持つ材質(スペースクリアの枠線)だけに効く(詳細設計 §62.14.5)。
    this.renderer.localClippingEnabled = true;
    this.#frames = new FrameScheduler(
      { request: (callback) => requestAnimationFrame(callback), cancel: (handle) => cancelAnimationFrame(handle) },
      () => this.#draw(),
    );
    // コンテキストが戻ったら描き直す(three がバッファを載せ直す)。
    canvas.addEventListener('webglcontextrestored', () => {
      for (const fn of this.#contextRestored) fn();
      this.requestRender();
    });
    // 既定の動作を止めないとコンテキストが戻らない(機能設計 §2.5.2)。
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      for (const fn of this.#contextLost) fn();
    });
    this.#resize = new ResizeObserver(() => this.resize());
    this.#resize.observe(canvas.parentElement ?? canvas);
    this.resize();
  }

  /** 描く: 印の層が無ければ今までどおり画面へ。在れば描画先へ描き、置いた物の層を深度だけの描画先へ描いてから、色と深度を写して印を描く。 */
  #draw(): void {
    if (this.#subViews.size > 0) this.#drawSubViews();
    const camera = this.cameras.activeCamera;
    const layer = this.#markLayer;
    if (layer === null) {
      this.#edl.render(this.renderer, this.scene, camera);
      return;
    }
    const [w, h] = this.#bufferSize();
    this.#edl.render(this.renderer, this.scene, camera, this.#composite.target(w, h));
    this.#composite.drawSolids(this.renderer, this.scene, this.#occluders, camera);
    this.#composite.compose(this.renderer, layer, camera);
  }

  /** 副ペインを描いて写す。描く間だけ viewport と scissor を左下の領域に絞り、描いた後に全面へ戻す。 */
  #drawSubViews(): void {
    const renderer = this.renderer;
    const scene = this.scene;
    const [cssW, cssH] = this.#cssSize;
    const ratio = renderer.getPixelRatio();
    for (const [sub, { edl, composite }] of this.#subViews) {
      const f = sub.prepare();
      if (f === null || f.width <= 0 || f.height <= 0) continue;
      const scale = Math.min(1, cssW / f.width, cssH / f.height);
      const vw = Math.floor(f.width * scale);
      const vh = Math.floor(f.height * scale);
      if (vw < 1 || vh < 1) continue;
      const dw = Math.floor(vw * ratio);
      const dh = Math.floor(vh * ratio);
      f.before?.(scale);
      const shown = scene.children.map((c) => c.visible);
      for (const c of scene.children) c.visible = f.only.includes(c);
      edl.setEdl(f.edlCloud === undefined ? this.#edl.cloud : f.edlCloud);
      renderer.setViewport(0, 0, vw, vh);
      renderer.setScissor(0, 0, vw, vh);
      renderer.setScissorTest(true);
      const marks = f.marks ?? null;
      try {
        if (marks !== null && marks.occlude) {
          // プライマリの遮蔽の合成と同じ: 点群を描画先へ、置いた物の層(このペインで描く根だけ)を深度だけの描画先へ描き、色と深度を写してから印を深度の比較付きで描く。
          edl.render(renderer, scene, f.camera, composite.target(dw, dh), { width: dw, height: dh });
          composite.drawSolids(renderer, scene, this.#occluders, f.camera);
          composite.compose(renderer, { scene: marks.scene, before: () => marks.before(vh) }, f.camera);
        } else {
          edl.render(renderer, scene, f.camera, null, { width: dw, height: dh });
          if (marks !== null) {
            marks.before(vh);
            const autoClear = renderer.autoClear;
            const background = marks.scene.background;
            renderer.autoClear = false;
            marks.scene.background = null;
            renderer.render(marks.scene, f.camera);
            marks.scene.background = background;
            renderer.autoClear = autoClear;
          }
        }
        marks?.after();
      } finally {
        scene.children.forEach((c, i) => (c.visible = shown[i] as boolean));
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, cssW, cssH);
        f.after?.();
      }
      sub.present(this.#canvas, 0, this.#canvas.height - dh, dw, dh);
    }
  }

  /** 副ペインを足す(戻り値で外す。詳細設計 §58.7)。 */
  addSubView(sub: SubView): () => void {
    this.#subViews.set(sub, { edl: new CloudEdlPass(), composite: new MarkComposite() });
    this.requestRender();
    return () => {
      const v = this.#subViews.get(sub);
      v?.edl.dispose();
      v?.composite.dispose();
      this.#subViews.delete(sub);
      this.requestRender();
    };
  }

  #bufferSize(): [number, number] {
    const size = this.renderer.getDrawingBufferSize(new Vector2());
    return [Math.max(1, Math.floor(size.x)), Math.max(1, Math.floor(size.y))];
  }

  /**
   * 遮蔽の合成で印を寄せ無しの深度で隠す、置いた物の層の根を登録する(シーンの直下の子。戻り値で外す。詳細設計 §21.4.16)。
   * 遮蔽 ON の間、登録された根に見える Mesh があれば、描画先を描いた後に根だけを深度だけの描画先へ描く。
   */
  registerOccluder(root: Object3D): () => void {
    this.#occluders.add(root);
    this.requestRender();
    return () => {
      if (this.#occluders.delete(root)) this.requestRender();
    };
  }

  /** 点群の表示の遮蔽の間に 3D 表示の canvas へ深度の比較付きで描く印の層(null で切る。詳細設計 §21.4.16)。 */
  setMarkLayer(layer: MarkLayer | null): void {
    if (layer === this.#markLayer) return;
    this.#markLayer = layer;
    this.requestRender();
  }

  /** 印だけを描き直す(描画先が今の大きさで在れば写して印を描くだけ。点群は描き直さず afterEachRender も呼ばない。無ければ全体を描かせる)。 */
  renderMarks(): void {
    const layer = this.#markLayer;
    if (layer === null) return;
    const [w, h] = this.#bufferSize();
    if (!this.#composite.ready(w, h)) {
      this.requestRender();
      return;
    }
    this.#composite.compose(this.renderer, layer, this.cameras.activeCamera);
  }

  /**
   * 合成の間の印の当たり: CSS の px の位置 (x, y) で、合成の写す段と同じ深度(描画先の寄せた深度と置いた物の深度の小さいほう)を通って見えている円盤の ID(詳細設計 §21.4.17)。
   * 合成していない・描画先が無ければ undefined(呼び手は幾何の当たりを使う)。
   */
  pickMarks(scene: Scene, x: number, y: number, items: readonly MarkPickItem[], keep: (o: Object3D) => boolean): number | null | undefined {
    if (this.#markLayer === null) return undefined;
    const [w, h] = this.#bufferSize();
    if (!this.#composite.ready(w, h)) return undefined;
    const camera = this.cameras.activeCamera;
    const W = this.width;
    const H = this.height;
    this.#idPass ??= new MarkIdPass();
    return this.#idPass.pick(this.renderer, scene, camera, W, H, x, y, items, keep, (renderer) => {
      this.#composite.depthAt(renderer as WebGLRenderer, camera, (x + 0.5) / Math.max(1, W), 1 - (y + 0.5) / Math.max(1, H));
    });
  }

  get width(): number {
    return this.#canvas.clientWidth;
  }

  get height(): number {
    return this.#canvas.clientHeight;
  }

  get activeCamera(): PerspectiveCamera | OrthographicCamera {
    return this.cameras.activeCamera;
  }

  /** 平面図の視点を当てる(null で透視へ戻す)。 */
  setPlan(view: PlanView | null, box: Box3 | null): void {
    this.cameras.setPlan(view, box);
    this.requestRender();
  }

  /** 点群の平行投影の視点を当てる(null で透視へ戻す。詳細設計 §53.5)。 */
  setCloudOrtho(cam: CloudCamera | null): void {
    this.cameras.setCloudOrtho(cam);
    this.requestRender();
  }

  get pixelRatio(): number {
    return this.renderer.getPixelRatio();
  }

  resize(): void {
    const parent = this.#canvas.parentElement;
    const w = Math.max(1, parent?.clientWidth ?? this.#canvas.clientWidth);
    const h = Math.max(1, parent?.clientHeight ?? this.#canvas.clientHeight);
    this.renderer.setSize(w, h, true);
    this.#cssSize = [w, h];
    this.cameras.resize(w, h);
    for (const fn of this.#resized) fn();
    this.requestRender();
  }

  /** 大きさが変わったら呼ぶ関数。 */
  onResize(fn: () => void): () => void {
    this.#resized.add(fn);
    return () => this.#resized.delete(fn);
  }

  /** WebGL のコンテキストを失ったら呼ぶ関数。 */
  onContextLost(fn: () => void): () => void {
    this.#contextLost.add(fn);
    return () => this.#contextLost.delete(fn);
  }

  /** WebGL のコンテキストが戻ったら呼ぶ関数。 */
  onContextRestored(fn: () => void): () => void {
    this.#contextRestored.add(fn);
    return () => this.#contextRestored.delete(fn);
  }

  /** 背景の色(CSS の色の文字列)。 */
  setBackground(color: string): void {
    this.scene.background = new Color(color);
    this.requestRender();
  }

  /** エッジの強調を掛ける点群の根(シーンの直下の子。null で切る。詳細設計 §47.5)。 */
  setEdl(cloud: Object3D | null): void {
    this.#edl.setEdl(cloud);
    this.requestRender();
  }

  /** エッジの強調を掛けているか。 */
  get edl(): boolean {
    return this.#edl.edl;
  }

  /** 描く前に呼ぶ関数(真を返す間は次のフレームも描く)。 */
  onBeforeRender(fn: (now: number) => boolean): () => void {
    return this.#frames.onBeforeRender(fn);
  }

  /** 描くたびに直前に呼ぶ関数(次のフレームは求めない。止まっている間は呼ばれない)。 */
  beforeEachRender(fn: () => void): () => void {
    return this.#frames.beforeEachRender(fn);
  }

  /** 描くたびに直後に呼ぶ関数(次のフレームは求めない)。 */
  afterEachRender(fn: () => void): () => void {
    return this.#frames.afterEachRender(fn);
  }

  requestRender(): void {
    this.#frames.requestRender();
  }

  dispose(): void {
    this.#frames.dispose();
    this.#resize.disconnect();
    this.#edl.dispose();
    for (const v of this.#subViews.values()) {
      v.edl.dispose();
      v.composite.dispose();
    }
    this.#subViews.clear();
    this.#composite.dispose();
    this.#idPass?.dispose();
    this.renderer.dispose();
  }
}
