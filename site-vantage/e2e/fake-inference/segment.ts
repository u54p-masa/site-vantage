// 偽の推論の部品の切り出し(詳細設計 §15.11)。面の画像(RGB 8 ビットの行優先)の、指示の色から許す差の内の画素の
// 4 近傍の連結成分を物とし、外接矩形を文の指示の箱(0〜1000 に正規化した [x1, y1, x2, y2])として返す。純関数。
import type { PromptColor } from './scenario.ts';

/** 1 面の物の上限(詳細設計 §15.2.1)。 */
export const OBJECTS_MAX = 64;
const DEFAULT_TOLERANCE = 48;
const DEFAULT_SCORE = 0.9;
const DEFAULT_MIN_PIXELS = 64;
const NORM = 1000;

export interface FoundObject {
  readonly score: number;
  readonly box: readonly [number, number, number, number];
  /** 面の大きさの真偽の格子(1 が物)。 */
  readonly mask: Uint8Array;
  readonly pixels: number;
}

export interface FaceObjects {
  readonly objects: readonly FoundObject[];
  /** 上限を超えて捨てた物の数。 */
  readonly overLimit: number;
}

/** 面 1 枚の物。色が無い(指示が筋書きに無い)・しきい値より確からしさが低ければ物は無い。 */
export function findObjects(rgb: Uint8Array, size: number, color: PromptColor | null, threshold: number): FaceObjects {
  if (color === null) return { objects: [], overLimit: 0 };
  const score = color.score ?? DEFAULT_SCORE;
  if (score < threshold) return { objects: [], overLimit: 0 };
  const tol = color.tolerance ?? DEFAULT_TOLERANCE;
  const minPixels = color.minPixels ?? DEFAULT_MIN_PIXELS;
  const [r, g, b] = color.rgb;
  const n = size * size;
  const hit = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (Math.abs((rgb[i * 3] ?? 0) - r) <= tol && Math.abs((rgb[i * 3 + 1] ?? 0) - g) <= tol && Math.abs((rgb[i * 3 + 2] ?? 0) - b) <= tol) hit[i] = 1;
  }
  const label = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  const found: FoundObject[] = [];
  for (let start = 0; start < n; start++) {
    if (hit[start] === 0 || label[start] !== -1) continue;
    const id = found.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    label[start] = id;
    let minX = size;
    let minY = size;
    let maxX = -1;
    let maxY = -1;
    const members: number[] = [];
    while (head < tail) {
      const p = queue[head++]!;
      members.push(p);
      const x = p % size;
      const y = (p - x) / size;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const near = [x > 0 ? p - 1 : -1, x < size - 1 ? p + 1 : -1, y > 0 ? p - size : -1, y < size - 1 ? p + size : -1];
      for (const q of near) {
        if (q < 0 || hit[q] === 0 || label[q] !== -1) continue;
        label[q] = id;
        queue[tail++] = q;
      }
    }
    if (members.length < minPixels) {
      // 小さすぎる成分は物にしない(番号は使い捨て。label の -1 以外の印だけが要る)。
      found.push({ score: -1, box: [0, 0, 0, 0], mask: new Uint8Array(0), pixels: 0 });
      continue;
    }
    const mask = new Uint8Array(n);
    for (const p of members) mask[p] = 1;
    const box: [number, number, number, number] = [(minX / size) * NORM, (minY / size) * NORM, ((maxX + 1) / size) * NORM, ((maxY + 1) / size) * NORM];
    found.push({ score, box, mask, pixels: members.length });
  }
  // 大きい順(確からしさは同じなので画素の数で決める)に上限まで。
  const objects = found.filter((o) => o.score >= 0).sort((a, b2) => b2.pixels - a.pixels);
  return { objects: objects.slice(0, OBJECTS_MAX), overLimit: Math.max(0, objects.length - OBJECTS_MAX) };
}
