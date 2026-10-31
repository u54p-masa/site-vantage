// ハンドルと置いている途中の点の形(詳細設計 §4.27・機能設計 §2.17・§2.19)。edit-look.ts の形を canvas に描き、Points の map にする。
// 形は縁取り・影の線を含めた外形が見た目の表の幅 × 高さちょうどになるよう、iconSidePx の四角(Points の大きさ)の中央に描く。
// 高精細の画面でもぼやけないよう 2 倍の画素で描く。
import { CanvasTexture, LinearFilter, NoColorSpace } from 'three';
import { ICON_PAD_PX, iconSidePx, type PointLook } from '../edit/edit-look.ts';

/** 描く画素の倍率。 */
const SCALE = 2;

/** 形の縁の濃い影(背景が明るくても形が見えるように)。 */
const SHADOW = 'rgba(0, 0, 0, 0.75)';

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/**
 * 形を描いた canvas の texture。呼ぶ側が dispose する。rotation は形を四角の中心の周りに回す角(ラジアン。画面の x 右・y 下の向きで時計回り。
 * 垂直のボリュームの厚みの矢印を法線の向きに倒すとき。詳細設計 §4.58)。
 * 色空間は NoColorSpace にする(描画は ColorManagement を切って線形のまま出すので、sRGB の印を付けると GPU が線形へ直した値がそのまま出て
 * 色が暗くなる。canvas の色の値をそのまま出す。線の材質の色と同じ扱い)。
 */
export function iconTexture(look: PointLook, rotation = 0): CanvasTexture {
  const side = iconSidePx(look);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side * SCALE;
  const g = canvas.getContext('2d');
  if (g !== null) {
    g.scale(SCALE, SCALE);
    if (rotation !== 0) {
      g.translate(side / 2, side / 2);
      g.rotate(rotation);
      g.translate(-side / 2, -side / 2);
    }
    g.translate(ICON_PAD_PX, ICON_PAD_PX);
    drawIcon(g, look);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = NoColorSpace;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

function drawIcon(g: CanvasRenderingContext2D, look: PointLook): void {
  const s = look.size;
  const color = css(look.color);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  if (look.shape === 'square' || look.shape === 'squareRing') {
    // 四角い点: 塗りに濃い縁。縁取りの色があれば(閉じられる最初の頂点)その色で太く縁取る。縁の線の外側が四角の端に来るよう、線の太さの半分だけ内へ寄せる。
    const lineWidth = look.outline !== null ? 3 : 1.5;
    const inset = lineWidth / 2;
    g.fillStyle = color;
    g.fillRect(inset, inset, s - inset * 2, s - inset * 2);
    g.lineWidth = lineWidth;
    g.strokeStyle = look.outline !== null ? css(look.outline) : SHADOW;
    g.strokeRect(inset, inset, s - inset * 2, s - inset * 2);
    return;
  }
  if (look.shape === 'heightArrow') {
    // 上下に矢頭のある縦の矢印(影の線を含めた外形が幅 look.width・高さ look.height で、四角の中央に)。継ぎ目は丸いので、
    // 線の太さの半分だけ内へ寄せた輪郭を描くと外形がちょうどになる。
    const lineWidth = 1.5;
    const inset = lineWidth / 2;
    const cx = s / 2;
    const top = (s - look.height) / 2 + inset;
    const bottom = s - (s - look.height) / 2 - inset;
    const head = 9;
    const halfW = look.width / 2 - inset;
    const path = new Path2D();
    path.moveTo(cx, top);
    path.lineTo(cx + halfW, top + head);
    path.lineTo(cx + 3, top + head);
    path.lineTo(cx + 3, bottom - head);
    path.lineTo(cx + halfW, bottom - head);
    path.lineTo(cx, bottom);
    path.lineTo(cx - halfW, bottom - head);
    path.lineTo(cx - 3, bottom - head);
    path.lineTo(cx - 3, top + head);
    path.lineTo(cx - halfW, top + head);
    path.closePath();
    g.fillStyle = color;
    g.fill(path);
    g.lineWidth = lineWidth;
    g.strokeStyle = SHADOW;
    g.stroke(path);
    return;
  }
  // 両端に矢頭の付いた円弧(約 270°)。影の線(太さ 6)を含めた輪の外径が look.width。矢頭は輪より外へ出るが、iconSidePx の余白に収まる。
  const c = s / 2;
  const r = look.width / 2 - 3;
  const from = -Math.PI * 0.25;
  const to = from + Math.PI * 1.5;
  const arc = (width: number, stroke: string): void => {
    g.beginPath();
    g.arc(c, c, r, from, to);
    g.lineWidth = width;
    g.strokeStyle = stroke;
    g.stroke();
  };
  arc(6, SHADOW);
  arc(3.5, color);
  // 矢頭: 弧の端で接線の向きに尖らせる(始まりは逆向き)。
  const headAt = (angle: number, dir: 1 | -1): void => {
    const px = c + r * Math.cos(angle);
    const py = c + r * Math.sin(angle);
    const tx = -Math.sin(angle) * dir;
    const ty = Math.cos(angle) * dir;
    const nx = Math.cos(angle);
    const ny = Math.sin(angle);
    const len = 8;
    const half = 5.5;
    g.beginPath();
    g.moveTo(px + tx * len, py + ty * len);
    g.lineTo(px + nx * half, py + ny * half);
    g.lineTo(px - nx * half, py - ny * half);
    g.closePath();
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 1.2;
    g.strokeStyle = SHADOW;
    g.stroke();
  };
  headAt(to, 1);
  headAt(from, -1);
}
