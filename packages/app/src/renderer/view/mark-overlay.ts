// 3D 表示の印の重ね(詳細設計 §21.4.14、機能設計 §20.5.10)。パノラマの印を点群と別の透明な canvas と WebGL に描き、
// ホバーの強調では点群を描き直さずに印だけを描き直す(点群の描き直しは 1 回に数百 ms 掛かることがあり、ホバーの遅れの元だった)。
// 3D 表示が描くたびにその直後に同じカメラで描き(視点と揃える)、ホバーなど印だけの変化は自分のフレームで描く。
// 点群の表示で遮蔽 ON の間は合成(setComposite)にして、印を 3D 表示の canvas へ点群の深度と比べて描かせ、自分の canvas は透明にする(詳細設計 §21.4.16)。
// 入力は受けない(pointer-events: none)。DOM と WebGL の配線なので単体試験のカバレッジに数えない(描く時機は FrameScheduler と同じ)。
import { LinearSRGBColorSpace, Scene, WebGLRenderer } from 'three';
import type { ViewEngine } from './view-engine.ts';
import { MarkIdPass, type MarkPickItem } from './mark-pick.ts';
import type { Object3D } from 'three';

export type MarkOverlayEngine = Pick<ViewEngine, 'activeCamera' | 'width' | 'height' | 'pixelRatio' | 'afterEachRender' | 'onResize' | 'setMarkLayer' | 'renderMarks' | 'requestRender' | 'pickMarks'>;

export class MarkOverlay {
  readonly scene = new Scene();
  readonly #renderer: WebGLRenderer;
  readonly #engine: MarkOverlayEngine;
  readonly #before = new Set<() => void>();
  readonly #after = new Set<() => void>();
  readonly #off: (() => void)[] = [];
  #frame: number | null = null;
  #disposed = false;
  #composite = false;
  #idPass: MarkIdPass | null = null;

  constructor(canvas: HTMLCanvasElement, engine: MarkOverlayEngine) {
    this.#engine = engine;
    this.#renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.#renderer.outputColorSpace = LinearSRGBColorSpace;
    this.#renderer.setClearColor(0x000000, 0);
    this.#resize();
    this.#off.push(
      engine.onResize(() => this.#resize()),
      // 3D 表示が描いた直後に同じカメラで描く(同じフレームに収める)。
      engine.afterEachRender(() => this.#afterMain()),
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

  /** 合成の間か(印を 3D 表示の canvas へ描かせている)。 */
  get composite(): boolean {
    return this.#composite;
  }

  /** 合成の入切。入れると 3D 表示へ印の層を渡して自分の canvas を消し、切ると層を外して自分で描く。 */
  setComposite(on: boolean): void {
    if (on === this.#composite || this.#disposed) return;
    this.#composite = on;
    this.#engine.setMarkLayer(on ? { scene: this.scene, before: () => this.#runBefore() } : null);
    if (on) this.#renderer.clear();
    else this.requestRender();
  }

  /**
   * 見えている画素の当たり(詳細設計 §21.4.17): CSS の px の位置 (x, y) で、描画と同じ深度を通って見えている円盤の ID(無ければ null)。
   * 合成の間は 3D 表示の側で点群の深度と比べる。判定できなければ undefined。
   */
  pick(x: number, y: number, items: readonly MarkPickItem[], keep: (o: Object3D) => boolean): number | null | undefined {
    if (this.#disposed) return undefined;
    if (this.#composite) return this.#engine.pickMarks(this.scene, x, y, items, keep);
    this.#idPass ??= new MarkIdPass();
    return this.#idPass.pick(this.#renderer, this.scene, this.#engine.activeCamera, this.#engine.width, this.#engine.height, x, y, items, keep);
  }

  #runBefore(): void {
    for (const fn of this.#before) fn();
  }

  /** 3D 表示が描いた直後。合成の間は 3D 表示が印も描き済みなので、後の関数だけを呼ぶ。 */
  #afterMain(): void {
    if (this.#disposed) return;
    if (!this.#composite) {
      this.renderNow();
      return;
    }
    if (this.#frame !== null) {
      cancelAnimationFrame(this.#frame);
      this.#frame = null;
    }
    for (const fn of this.#after) fn();
  }

  renderNow(): void {
    if (this.#disposed) return;
    if (this.#frame !== null) {
      cancelAnimationFrame(this.#frame);
      this.#frame = null;
    }
    if (this.#composite) {
      // 印だけの描き直し(点群は描き直さない)。描画先が無ければ 3D 表示が全体を描き、その直後に後の関数が呼ばれる。
      this.#engine.renderMarks();
      for (const fn of this.#after) fn();
      return;
    }
    this.#runBefore();
    this.#renderer.render(this.scene, this.#engine.activeCamera);
    for (const fn of this.#after) fn();
  }

  #resize(): void {
    this.#renderer.setPixelRatio(this.#engine.pixelRatio);
    this.#renderer.setSize(Math.max(1, this.#engine.width), Math.max(1, this.#engine.height), false);
    this.requestRender();
  }

  dispose(): void {
    if (this.#composite) this.#engine.setMarkLayer(null);
    this.#disposed = true;
    if (this.#frame !== null) cancelAnimationFrame(this.#frame);
    for (const off of this.#off.splice(0)) off();
    this.#idPass?.dispose();
    this.#renderer.dispose();
  }
}
