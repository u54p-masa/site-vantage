// WebGL・シーン・カメラ・描く時機(詳細設計 §4.23)。変化があったときとフェードの間だけ描く。
// シーンはサイト座標のまま置き、camera.up を +z にする。色の管理は切り、タイルの画素と点の色をそのまま出す。
import { ColorManagement, LinearSRGBColorSpace, PerspectiveCamera, Scene, WebGLRenderer, Color } from 'three';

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

export class ViewEngine {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(75, 1, 0.05, 1000);
  readonly #canvas: HTMLCanvasElement;
  readonly #frames: FrameScheduler;
  readonly #resize: ResizeObserver;

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.scene.background = new Color(0x2b2d31);
    this.camera.up.set(0, 0, 1);
    this.#frames = new FrameScheduler(
      { request: (callback) => requestAnimationFrame(callback), cancel: (handle) => cancelAnimationFrame(handle) },
      () => this.renderer.render(this.scene, this.camera),
    );
    // コンテキストが戻ったら描き直す(テクスチャは three が載せ直す)。
    canvas.addEventListener('webglcontextrestored', () => this.requestRender());
    this.#resize = new ResizeObserver(() => this.resize());
    this.#resize.observe(canvas.parentElement ?? canvas);
    this.resize();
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
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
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
    this.renderer.dispose();
  }
}
