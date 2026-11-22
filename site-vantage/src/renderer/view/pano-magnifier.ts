// パノラマの表示の計測の拡大鏡(詳細設計 §13.15.3、機能設計 §12.15.3)。置き場と写す範囲は純関数 magnifierLayout、描くのは PanoMagnifier(DOM の canvas)。
// 中身は 3D 表示の canvas(preserveDrawingBuffer)の写しを拡大したもので、重ねの層(計測の線・印・カーソルの円盤)は描かない。

/** 丸の直径(CSS px)。 */
export const MAGNIFIER_SIZE_PX = 140;
/** 倍率。 */
export const MAGNIFIER_ZOOM = 3;
/** カーソルから丸の中心までの右・上のずれ(CSS px)。 */
export const MAGNIFIER_OFFSET_PX = 100;
/** 中央の赤い点の直径(CSS px)。 */
export const MAGNIFIER_DOT_PX = 6;
/** 中央の赤い点の色(IVION の拡大鏡の赤い点と同じ)。 */
export const MAGNIFIER_DOT_COLOR = '#f80945';
/** 縁の太さ(CSS px)。 */
export const MAGNIFIER_BORDER_PX = 2;

export interface MagnifierLayout {
  /** 丸の中心(3D 表示の左上からの CSS px)。 */
  readonly cx: number;
  readonly cy: number;
  /** 写す範囲(カーソルを中心にした正方形。左上と一辺。CSS px)。 */
  readonly source: { readonly x: number; readonly y: number; readonly size: number };
}

/**
 * カーソル (x, y) の拡大鏡の置き場と写す範囲。中心はカーソルの右上へ OFFSET ずつ離し、3D 表示(width × height)の右端からはみ出すなら左へ、
 * 上端からはみ出すなら下へ置き換える。
 */
export function magnifierLayout(x: number, y: number, width: number, _height: number): MagnifierLayout {
  const half = MAGNIFIER_SIZE_PX / 2;
  const right = x + MAGNIFIER_OFFSET_PX;
  const up = y - MAGNIFIER_OFFSET_PX;
  const cx = right + half > width ? x - MAGNIFIER_OFFSET_PX : right;
  const cy = up - half < 0 ? y + MAGNIFIER_OFFSET_PX : up;
  const size = MAGNIFIER_SIZE_PX / MAGNIFIER_ZOOM;
  return { cx, cy, source: { x: x - size / 2, y: y - size / 2, size } };
}

/** 拡大鏡の canvas へ描く部品(DOM)。 */
export class PanoMagnifier {
  readonly #canvas: HTMLCanvasElement;
  #shown: MagnifierLayout | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    canvas.style.display = 'none';
  }

  /** 出している置き場(試験の口。消していれば null)。 */
  get shown(): MagnifierLayout | null {
    return this.#shown;
  }

  /** source(3D 表示の canvas)の写す範囲を拡大して描き、置き場へ出す。 */
  draw(source: HTMLCanvasElement, at: MagnifierLayout, pixelRatio: number): void {
    const c = this.#canvas;
    const px = Math.max(1, Math.round(MAGNIFIER_SIZE_PX * pixelRatio));
    if (c.width !== px) c.width = px;
    if (c.height !== px) c.height = px;
    const ctx = c.getContext('2d');
    if (ctx === null) return;
    const r = px / 2;
    ctx.save();
    ctx.clearRect(0, 0, px, px);
    ctx.beginPath();
    ctx.arc(r, r, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, px, px);
    const s = at.source;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(source, s.x * pixelRatio, s.y * pixelRatio, s.size * pixelRatio, s.size * pixelRatio, 0, 0, px, px);
    ctx.restore();
    ctx.lineWidth = MAGNIFIER_BORDER_PX * pixelRatio;
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.arc(r, r, r - ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = MAGNIFIER_DOT_COLOR;
    ctx.beginPath();
    ctx.arc(r, r, (MAGNIFIER_DOT_PX / 2) * pixelRatio, 0, Math.PI * 2);
    ctx.fill();
    const st = c.style;
    st.width = `${MAGNIFIER_SIZE_PX}px`;
    st.height = `${MAGNIFIER_SIZE_PX}px`;
    st.left = `${at.cx - MAGNIFIER_SIZE_PX / 2}px`;
    st.top = `${at.cy - MAGNIFIER_SIZE_PX / 2}px`;
    st.display = 'block';
    this.#shown = at;
  }

  hide(): void {
    if (this.#shown === null) return;
    this.#shown = null;
    this.#canvas.style.display = 'none';
  }
}
