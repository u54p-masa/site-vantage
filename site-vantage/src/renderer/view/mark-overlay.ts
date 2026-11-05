// 3D 表示の印の重ね(詳細設計 §21.4.14、機能設計 §20.5.10)。パノラマの印を点群と別の透明な canvas と WebGL に描き、
// ホバーの強調では点群を描き直さずに印だけを描き直す(点群の描き直しは 1 回に数百 ms 掛かることがあり、ホバーの遅れの元だった)。
// 3D 表示が描くたびにその直後に同じカメラで描き(視点と揃える)、ホバーなど印だけの変化は自分のフレームで描く。
// 入力は受けない(pointer-events: none)。DOM と WebGL の配線なので単体試験のカバレッジに数えない(描く時機は FrameScheduler と同じ)。
import { LinearSRGBColorSpace, Scene, WebGLRenderer } from 'three';
import type { ViewEngine } from './view-engine.ts';

export type MarkOverlayEngine = Pick<ViewEngine, 'activeCamera' | 'width' | 'height' | 'pixelRatio' | 'afterEachRender' | 'onResize'>;

export class MarkOverlay {
  readonly scene = new Scene();
  readonly #renderer: WebGLRenderer;
  readonly #engine: MarkOverlayEngine;
  readonly #before = new Set<() => void>();
  readonly #after = new Set<() => void>();
  readonly #off: (() => void)[] = [];
  #frame: number | null = null;
  #disposed = false;

  constructor(canvas: HTMLCanvasElement, engine: MarkOverlayEngine) {
    this.#engine = engine;
    this.#renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.#renderer.outputColorSpace = LinearSRGBColorSpace;
    this.#renderer.setClearColor(0x000000, 0);
    this.#resize();
    this.#off.push(
      engine.onResize(() => this.#resize()),
      // 3D 表示が描いた直後に同じカメラで描く(同じフレームに収める)。
      engine.afterEachRender(() => this.renderNow()),
    );
  }

  /** 描く前に呼ぶ関数(印の拡大など)。 */
  beforeRender(fn: () => void): () => void {
    this.#before.add(fn);
    return () => this.#before.delete(fn);
  }

  /** 描いた直後に呼ぶ関数(試験の口のホバーの遅れ)。 */
  afterRender(fn: () => void): () => void {
    this.#after.add(fn);
    return () => this.#after.delete(fn);
  }

  /** 印だけを次のフレームで描く(点群は描き直さない)。 */
  requestRender(): void {
    if (this.#frame !== null || this.#disposed) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = null;
      this.renderNow();
    });
  }

  renderNow(): void {
    if (this.#disposed) return;
    if (this.#frame !== null) {
      cancelAnimationFrame(this.#frame);
      this.#frame = null;
    }
    for (const fn of this.#before) fn();
    this.#renderer.render(this.scene, this.#engine.activeCamera);
    for (const fn of this.#after) fn();
  }

  #resize(): void {
    this.#renderer.setPixelRatio(this.#engine.pixelRatio);
    this.#renderer.setSize(Math.max(1, this.#engine.width), Math.max(1, this.#engine.height), false);
    this.requestRender();
  }

  dispose(): void {
    this.#disposed = true;
    if (this.#frame !== null) cancelAnimationFrame(this.#frame);
    for (const off of this.#off.splice(0)) off();
    this.#renderer.dispose();
  }
}
