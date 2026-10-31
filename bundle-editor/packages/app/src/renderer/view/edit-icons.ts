// ハンドルと置いている途中の点の形(詳細設計 §4.27・機能設計 §2.17・§2.19)。edit-look.ts の形を canvas に描き、Points の map にする。
// 形は点の四角(PointLook.size の px)いっぱいに描く。高精細の画面でもぼやけないよう 2 倍の画素で描く。
import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three';
import type { PointLook } from '../edit/edit-look.ts';

/** 描く画素の倍率。 */
const SCALE = 2;

/** 形の縁の濃い影(背景が明るくても形が見えるように)。 */
const SHADOW = 'rgba(0, 0, 0, 0.75)';

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/**
 * 形を描いた canvas の texture。呼ぶ側が dispose する。rotation は形を四角の中心の周りに回す角(ラジアン。画面の x 右・y 下の向きで時計回り。
 * 垂直のボリュームの厚みの矢印を法線の向きに倒すとき。詳細設計 §4.58)。
 */
export function iconTexture(look: PointLook, rotation = 0): CanvasTexture {
  const n = look.size * SCALE;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const g = canvas.getContext('2d');
  if (g !== null) {
    g.scale(SCALE, SCALE);
    if (rotation !== 0) {
      g.translate(look.size / 2, look.size / 2);
      g.rotate(rotation);
      g.translate(-look.size / 2, -look.size / 2);
    }
    drawIcon(g, look);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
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
    // 四角い点: 塗りに濃い縁。縁取りの色があれば(閉じられる最初の頂点)その色で太く縁取る。
    const inset = 2;
    g.fillStyle = color;
    g.fillRect(inset, inset, s - inset * 2, s - inset * 2);
    g.lineWidth = look.outline !== null ? 3 : 1.5;
    g.strokeStyle = look.outline !== null ? css(look.outline) : SHADOW;
    g.strokeRect(inset, inset, s - inset * 2, s - inset * 2);
    return;
  }
  if (look.shape === 'heightArrow') {
    // 上下に矢頭のある縦の矢印(幅 look.width・高さ look.height を四角の中央に)。
    const cx = s / 2;
    const top = (s - look.height) / 2 + 1;
    const bottom = s - (s - look.height) / 2 - 1;
    const head = 9;
    const halfW = look.width / 2;
    const path = new Path2D();
    path.moveTo(cx, top);
    path.lineTo(cx + halfW - 1, top + head);
    path.lineTo(cx + 3, top + head);
    path.lineTo(cx + 3, bottom - head);
    path.lineTo(cx + halfW - 1, bottom - head);
    path.lineTo(cx, bottom);
    path.lineTo(cx - halfW + 1, bottom - head);
    path.lineTo(cx - 3, bottom - head);
    path.lineTo(cx - 3, top + head);
    path.lineTo(cx - halfW + 1, top + head);
    path.closePath();
    g.fillStyle = color;
    g.fill(path);
    g.lineWidth = 1.5;
    g.strokeStyle = SHADOW;
    g.stroke(path);
    return;
  }
  // 両端に矢頭の付いた円弧(約 270°、外径 look.width)。
  const c = s / 2;
  const r = s / 2 - 6;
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
