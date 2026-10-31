// WebGL・シーン・カメラ・描く時機(詳細設計 §4.23)。変化があったときとフェードの間だけ描く。点群表示の描き方は cloud-depth.ts(§5.38)。
// シーンはサイト座標のまま置き、camera.up を +z にする。色の管理は切り、タイルの画素と点の色をそのまま出す。
import { CloudDepthPass, type DepthOverlay } from './cloud-depth.ts';
import { ColorManagement, LinearSRGBColorSpace, OrthographicCamera, PerspectiveCamera, Scene, WebGLRenderer, Color, type Object3D } from 'three';

ColorManagement.enabled = false;

/** FrameScheduler が使うアニメーションフレームの口(既定は window の requestAnimationFrame。試験で差し替える)。 */
export interface FrameClock {
  request(callback: (now: number) => void): number;
  cancel(handle: number): void;
}

/**
 * 描く時機(詳細設計 §4.23)。WebGL を持たない。requestRender は次のフレームに 1 回だけ描かせ、onBeforeRender の関数は真を返す間だけ
 * 次のフレームも描かせる。beforeEachRender の関数は描くたびに直前に呼ぶが、次のフレームは求めない(止まっている間は描かない)。
 */
export class FrameScheduler {
  readonly #clock: FrameClock;
  readonly #render: () => void;
  readonly #beforeRender = new Set<(now: number) => boolean>();
  readonly #beforeEach = new Set<() => void>();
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
      if (again) this.requestRender();
    });
  }

  dispose(): void {
    this.#disposed = true;
    if (this.#frame !== null) this.#clock.cancel(this.#frame);
    this.#frame = null;
  }
}

/** オルソのカメラの近い面と遠い面(m。見え方がカメラの距離によらないので、カメラの後ろに入った点も描く。詳細設計 §2.16)。 */
export const ORTHO_NEAR_FAR = [-10_000, 10_000] as const;

/**
 * パースペクティブとオルソのカメラ(詳細設計 §4.32)。WebGL を持たない。camera は今の投影の方を返し、パノラマ表示はいつもパースペクティブ。
 * 画面の大きさが変わったら両方の縦横比を直す(オルソは上下の幅を保ち、左右の幅を縦横比に合わせる)。
 */
export class ViewCameras {
  readonly perspective = new PerspectiveCamera(75, 1, 0.05, 1000);
  readonly ortho = new OrthographicCamera(-5, 5, 5, -5, ORTHO_NEAR_FAR[0], ORTHO_NEAR_FAR[1]);
  #ortho = false;
  #aspect = 1;

  constructor() {
    this.perspective.up.set(0, 0, 1);
    this.ortho.up.set(0, 0, 1);
  }

  /** 描くカメラ(オルソは点群表示でオルソを選んでいるときだけ)。 */
  get camera(): PerspectiveCamera | OrthographicCamera {
    return this.#ortho ? this.ortho : this.perspective;
  }

  get isOrtho(): boolean {
    return this.#ortho;
  }

  /** 描くカメラを替える(パノラマ表示では呼び手が偽にする)。 */
  setOrtho(ortho: boolean): void {
    this.#ortho = ortho;
  }

  get aspect(): number {
    return this.#aspect;
  }

  /** オルソで画面の縦に入る長さ(m)。 */
  setOrthoHeight(height: number): void {
    const h = height / 2;
    this.ortho.top = h;
    this.ortho.bottom = -h;
    this.ortho.left = -h * this.#aspect;
    this.ortho.right = h * this.#aspect;
    this.ortho.updateProjectionMatrix();
  }

  resize(width: number, height: number): void {
    this.#aspect = width / height;
    this.perspective.aspect = this.#aspect;
    this.perspective.updateProjectionMatrix();
    this.setOrthoHeight(this.ortho.top - this.ortho.bottom);
  }
}

export class ViewEngine {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly cameras = new ViewCameras();
  readonly #canvas: HTMLCanvasElement;
  readonly #frames: FrameScheduler;
  readonly #resize: ResizeObserver;
  /** 描く関数の差し替え口(null は透視のシーンを描く。正距円筒の表示の間は平面の描き方。詳細設計 §4.39)。 */
  #draw: (() => void) | null = null;
  /** 透視のシーンの描き方(点群表示では点群の深度を取ってから編集の層を描く。詳細設計 §5.38)。 */
  readonly #depthPass = new CloudDepthPass();

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.scene.background = new Color(0x2b2d31);
    this.#frames = new FrameScheduler(
      { request: (callback) => requestAnimationFrame(callback), cancel: (handle) => cancelAnimationFrame(handle) },
      () => (this.#draw === null ? this.#depthPass.render(this.renderer, this.scene, this.camera) : this.#draw()),
    );
    // コンテキストが戻ったら描き直す(テクスチャは three が載せ直す)。
    canvas.addEventListener('webglcontextrestored', () => this.requestRender());
    this.#resize = new ResizeObserver(() => this.resize());
    this.#resize.observe(canvas.parentElement ?? canvas);
    this.resize();
  }

  /** 描くカメラ(今の投影の方)。 */
  get camera(): PerspectiveCamera | OrthographicCamera {
    return this.cameras.camera;
  }

  get width(): number {
    return this.#canvas.clientWidth;
  }

  get height(): number {
    return this.#canvas.clientHeight;
  }

  resize(): void {
    const parent = this.#canvas.parentElement;
    const w = Math.max(1, parent?.clientWidth ?? this.#canvas.clientWidth);
    const h = Math.max(1, parent?.clientHeight ?? this.#canvas.clientHeight);
    this.renderer.setSize(w, h, true);
    this.cameras.resize(w, h);
    this.requestRender();
  }

  /** 描く関数を差し替える(null で透視のシーンを描く既定へ戻す)。描く時機・WebGL・大きさの追従は共有する。 */
  setDraw(draw: (() => void) | null): void {
    if (this.#draw === draw) return;
    this.#draw = draw;
    this.requestRender();
  }

  /** 点群の深度を渡す編集の層と、点群表示かの問い(詳細設計 §5.38。null で外す)。 */
  setDepthOverlay(layer: DepthOverlay | null, cloud: () => boolean = () => false): void {
    this.#depthPass.setOverlay(layer, cloud);
    this.requestRender();
  }

  /** エッジの強調を掛ける点群の根(詳細設計 §5.38。null で切る)。 */
  setEdl(cloud: Object3D | null): void {
    this.#depthPass.setEdl(cloud);
    this.requestRender();
  }

  /** 描く前に呼ぶ関数(真を返す間は次のフレームも描く)。 */
  onBeforeRender(fn: (now: number) => boolean): () => void {
    return this.#frames.onBeforeRender(fn);
  }

  /** 描くたびに直前に呼ぶ関数(次のフレームは求めない。止まっている間は呼ばれない)。 */
  beforeEachRender(fn: () => void): () => void {
    return this.#frames.beforeEachRender(fn);
  }

  requestRender(): void {
    this.#frames.requestRender();
  }

  dispose(): void {
    this.#frames.dispose();
    this.#resize.disconnect();
    this.#depthPass.dispose();
    this.renderer.dispose();
  }
}
