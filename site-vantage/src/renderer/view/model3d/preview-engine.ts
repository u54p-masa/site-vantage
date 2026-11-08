// ダイアログの中のプレビューの描画(詳細設計 §14.1.3・§14.8.2、機能設計 §13.14.2)。移植元は MM `cad/cad-model-preview.ts` の描画の部分。
// 3D 表示とは別の WebGL のコンテキストと three のシーンを持ち、閉じたら即時に手放す。上方向は Z 軸、回転・ズーム・パンは慣性を付けない。
// 光源と出力は 3D 表示と同じ(model3d-layer.ts の createSceneLights、出力 LinearSRGBColorSpace)。補正は読み直さずに当て直す。
import { AxesHelper, Box3, Color, EdgesGeometry, Group, LineBasicMaterial, LineSegments, LinearSRGBColorSpace, type Mesh, type Object3D, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ResolvedLoadCorrections } from './load-corrections.ts';
import { EDGE_COLOR, EDGE_THRESHOLD_DEG, applyResolvedLoadCorrections, createSceneLights, disposeThreeResources } from './model3d-layer.ts';

/** 撮影の大きさ(px。REQ-130)。 */
export const PREVIEW_CAPTURE_PX = 256;
/** 背景の 2 色(暗い・明るい)。 */
export const PREVIEW_BACKGROUNDS = ['#4d4d4d', '#f2f2f2'] as const;

export class PreviewEngine {
  readonly #canvas: HTMLCanvasElement;
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(45, 1, 0.01, 10000);
  readonly #controls: OrbitControls;
  readonly #axes = new AxesHelper(1);
  /** 補正を当てる段(中身はこの子)。 */
  readonly #correction = new Group();
  readonly #resize: ResizeObserver;
  #content: Object3D | null = null;
  #edges: LineSegments[] = [];
  #showEdges = false;
  #frame: number | null = null;
  #disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    this.#renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    // 出力は 3D 表示・IVION と同じく線形のまま(機能設計 §13.18.2)
    this.#renderer.outputColorSpace = LinearSRGBColorSpace;
    this.#renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.#scene.background = new Color(PREVIEW_BACKGROUNDS[0]);
    this.#scene.add(...createSceneLights());
    // 原点の座標軸はモデルより手前に描く(角に原点があると隠れるため。MM と同じ)。
    (this.#axes.material as LineBasicMaterial).depthTest = false;
    this.#axes.renderOrder = 999;
    this.#axes.visible = false;
    this.#scene.add(this.#axes, this.#correction);
    this.#camera.up.set(0, 0, 1);
    this.#camera.position.set(2, 2, 2);
    this.#controls = new OrbitControls(this.#camera, canvas);
    this.#controls.enableDamping = false;
    this.#controls.addEventListener('change', () => this.requestRender());
    this.#resize = new ResizeObserver(() => this.#fitSize());
    this.#resize.observe(canvas);
    this.#fitSize();
  }

  /** 読み込んだ中身を置く(前の中身は解放する)。視点を中身へ合わせる。 */
  setContent(content: Object3D, corrections: ResolvedLoadCorrections): void {
    this.clear();
    this.#content = content;
    this.#correction.add(content);
    applyResolvedLoadCorrections(this.#correction, corrections);
    this.#rebuildEdges();
    this.#frameContent();
  }

  /** 補正を当て直す(読み直さない)。 */
  setCorrections(corrections: ResolvedLoadCorrections): void {
    applyResolvedLoadCorrections(this.#correction, corrections);
    this.#frameContent();
  }

  setEdges(show: boolean): void {
    this.#showEdges = show;
    this.#rebuildEdges();
    this.requestRender();
  }

  setAxes(show: boolean): void {
    this.#axes.visible = show;
    this.requestRender();
  }

  setBackground(color: string): void {
    this.#scene.background = new Color(color);
    this.requestRender();
  }

  get hasContent(): boolean {
    return this.#content !== null;
  }

  /** 中身を外して渡す(配置の直後の表示に使う。以後この描画は中身を解放しない)。 */
  takeContent(): Object3D | null {
    const content = this.#content;
    if (content === null) return null;
    this.#clearEdges();
    content.removeFromParent();
    this.#content = null;
    this.requestRender();
    return content;
  }

  /** 中身を外して解放する。 */
  clear(): void {
    this.#clearEdges();
    const content = this.#content;
    this.#content = null;
    if (content !== null) {
      content.removeFromParent();
      disposeThreeResources(content);
    }
    this.requestRender();
  }

  /** 今の表示を 256 px 四方の PNG にする(中央を正方形に切り抜く。MM と同じく 2D の canvas へ写す)。 */
  async capture(size = PREVIEW_CAPTURE_PX): Promise<Uint8Array | null> {
    if (this.#disposed) return null;
    this.#renderer.render(this.#scene, this.#camera);
    const source = this.#renderer.domElement;
    if (source.width === 0 || source.height === 0) return null;
    const crop = Math.min(source.width, source.height);
    const out = document.createElement('canvas');
    out.width = size;
    out.height = size;
    const ctx = out.getContext('2d');
    if (ctx === null) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, (source.width - crop) / 2, (source.height - crop) / 2, crop, crop, 0, 0, size, size);
    const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'));
    return blob === null ? null : new Uint8Array(await blob.arrayBuffer());
  }

  requestRender(): void {
    if (this.#disposed || this.#frame !== null) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = null;
      if (!this.#disposed) this.#renderer.render(this.#scene, this.#camera);
    });
  }

  /** 中身・描画・WebGL のコンテキストを手放す(開閉のたびにコンテキストを溜めない)。 */
  dispose(): void {
    if (this.#disposed) return;
    this.clear();
    this.#disposed = true;
    if (this.#frame !== null) cancelAnimationFrame(this.#frame);
    this.#resize.disconnect();
    this.#controls.dispose();
    disposeThreeResources(this.#axes);
    this.#renderer.dispose();
    this.#renderer.forceContextLoss();
  }

  #fitSize(): void {
    const { clientWidth, clientHeight } = this.#canvas;
    if (clientWidth === 0 || clientHeight === 0) return;
    this.#renderer.setSize(clientWidth, clientHeight, false);
    this.#camera.aspect = clientWidth / clientHeight;
    this.#camera.updateProjectionMatrix();
    this.requestRender();
  }

  /** 箱全体が収まる距離へ視点を置き、座標軸の大きさを揃える(MM `frameObject`)。 */
  #frameContent(): void {
    const box = new Box3().setFromObject(this.#correction);
    if (box.isEmpty()) {
      this.requestRender();
      return;
    }
    const center = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    const radius = Math.max(size.x, size.y, size.z, 0.01) * 0.5;
    const distance = radius / Math.sin((this.#camera.fov * Math.PI) / 360);
    this.#camera.near = Math.max(distance / 100, 0.001);
    this.#camera.far = distance * 100;
    this.#camera.updateProjectionMatrix();
    this.#camera.position.copy(center).add(new Vector3(distance, distance, distance * 0.7));
    this.#controls.target.copy(center);
    this.#controls.update();
    this.#axes.scale.setScalar(radius * 1.5);
    this.requestRender();
  }

  #rebuildEdges(): void {
    this.#clearEdges();
    if (!this.#showEdges || this.#content === null) return;
    this.#content.traverse((child) => {
      if (!(child as Mesh).isMesh) return;
      const mesh = child as Mesh;
      const lines = new LineSegments(new EdgesGeometry(mesh.geometry, EDGE_THRESHOLD_DEG), new LineBasicMaterial({ color: EDGE_COLOR }));
      mesh.add(lines);
      this.#edges.push(lines);
    });
  }

  #clearEdges(): void {
    for (const lines of this.#edges) {
      lines.removeFromParent();
      lines.geometry.dispose();
      (lines.material as LineBasicMaterial).dispose();
    }
    this.#edges = [];
  }
}
