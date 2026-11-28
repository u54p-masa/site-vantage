// ビューの上に重ねる canvas 2D に、点群表示のパノラマの番号を描く(詳細設計 §4.37・§5.33・機能設計 §2.11.2)。
// ViewController が beforeEachRender で描かせる(WebGL を描くたびに 1 回。止まっている間は描かない)。深度は比べず、後に描いたものが上になる。
import { Matrix4, type Camera } from 'three';
import type { Vec3 } from '../../shared/pano-geometry.ts';
import { drawNumberLabels, projectLabel, type NumberLabel } from './number-labels.ts';

/** 番号を出す地点 1 つ(マーカーの中心のサイト座標)。 */
export interface LabelSpot {
  readonly text: string;
  readonly color: string;
  readonly position: Vec3;
}

type LayerCanvas = Pick<HTMLCanvasElement, 'clientWidth' | 'clientHeight' | 'width' | 'height' | 'getContext' | 'setAttribute'>;
type LayerContext = Pick<
  CanvasRenderingContext2D,
  'setTransform' | 'clearRect' | 'textAlign' | 'textBaseline' | 'font' | 'lineWidth' | 'lineJoin' | 'strokeStyle' | 'fillStyle' | 'strokeText' | 'fillText'
>;

export class NumberLabelLayer {
  readonly #canvas: LayerCanvas;
  /** 最後に data-count へ書いた値。 */
  #count: number | null = null;
  readonly #viewProjection = new Matrix4();

  constructor(canvas: LayerCanvas) {
    this.#canvas = canvas;
  }

  /**
   * 描く: canvas の画素の大きさを表示の大きさ × 画素比に合わせ、全体を消してから、写せた地点の番号を描く。
   * active が偽(パノラマ表示の間)か地点が無ければ消すだけ。描いた数を data-count に写す(変わったときだけ書く)。
   */
  draw(camera: Pick<Camera, 'updateMatrixWorld' | 'projectionMatrix' | 'matrixWorldInverse'>, spots: readonly LabelSpot[], active: boolean, pixelRatio: number): void {
    const canvas = this.#canvas;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const pw = Math.round(w * pixelRatio);
    const ph = Math.round(h * pixelRatio);
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    const ctx = canvas.getContext('2d') as LayerContext | null;
    if (ctx === null) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    const labels: NumberLabel[] = [];
    if (active && spots.length > 0) {
      // beforeEachRender は three がカメラの行列を更新する前に呼ばれるので、写す前に更新する。
      camera.updateMatrixWorld();
      this.#viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      for (const s of spots) {
        const at = projectLabel(this.#viewProjection, s.position, w, h);
        if (at !== null) labels.push({ text: s.text, color: s.color, x: at[0], y: at[1] });
      }
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      drawNumberLabels(ctx, labels);
    }
    if (labels.length !== this.#count) {
      this.#count = labels.length;
      canvas.setAttribute('data-count', String(labels.length));
    }
  }
}
