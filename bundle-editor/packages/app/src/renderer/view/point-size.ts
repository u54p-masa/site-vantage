// 点の大きさ(詳細設計 §4.23・§5.14、機能設計 §2.10)。アダプティブの式の正をここに置き、シェーダの文字列もここの定数から組む。

/** アダプティブで挟む px の下限と上限(CSS の px。画素比は別に掛ける)。 */
export const ADAPTIVE_MIN_PX = 1;
export const ADAPTIVE_MAX_PX = 8;
/** 減衰の点の実寸(m)。画面の大きさは距離に反比例する。 */
export const ATTENUATED_POINT_M = 0.015;
/** 減衰で挟む px の下限と上限(近づいても画面を覆うほど大きくしない)。 */
export const ATTENUATED_MIN_PX = 1;
export const ATTENUATED_MAX_PX = 48;
/** 奥行きの下限(0 で割らないため)。 */
export const MIN_DEPTH = 1e-6;

/** 投影の倍率 H / (2 tan(θ / 2))(H は画面の高さ px、θ は縦の画角)。 */
export function projectionScale(heightPx: number, fovYDeg: number): number {
  return heightPx / (2 * Math.tan((fovYDeg * Math.PI) / 360));
}

/** オルソの投影の倍率 H ÷ orthoHeight(奥行きを 1 にして同じ式に入れる。s ÷ 画面の 1 px の長さになる)。 */
export function orthoProjectionScale(heightPx: number, orthoHeight: number): number {
  return heightPx / orthoHeight;
}

/** アダプティブの点の大きさ(px): s × 投影の倍率 ÷ 奥行きを下限と上限で挟む。 */
export function adaptivePointPx(spacing: number, scale: number, depth: number, minPx = ADAPTIVE_MIN_PX, maxPx = ADAPTIVE_MAX_PX): number {
  return Math.min(maxPx, Math.max(minPx, (spacing * scale) / Math.max(depth, MIN_DEPTH)));
}

/** 減衰の点の大きさ(px): 実寸 × 投影の倍率 ÷ 奥行きを下限と上限で挟む(段によらない)。 */
export function attenuatedPointPx(scale: number, depth: number): number {
  return adaptivePointPx(ATTENUATED_POINT_M, scale, depth, ATTENUATED_MIN_PX, ATTENUATED_MAX_PX);
}

/** adaptivePointPx と同じ式の GLSL(cloud-material.ts の頂点のシェーダが使う)。 */
export const ADAPTIVE_POINT_PX_GLSL = `
float adaptivePointPx(float spacing, float scale, float depth, float minPx, float maxPx) {
  return clamp(spacing * scale / max(depth, ${MIN_DEPTH.toExponential()}), minPx, maxPx);
}
`;

/** ノードの段(名前の長さ − 1。根 "r" が 0)。 */
export function nodeLevel(name: string): number {
  return name.length - 1;
}

/**
 * 描いているノードの名前の集合(1 データセット分)と根の間隔から、ノードごとの点の間隔 s = 根の間隔 ÷ 2^L。
 * L はそのノードと描いている子孫のうち最も深い段(子孫が隙間を埋めるので、細かい方の間隔で大きさを決める)。
 */
export function nodeSpacings(names: Iterable<string>, rootSpacing: number): Map<string, number> {
  const drawn = new Set(names);
  const deepest = new Map<string, number>();
  for (const name of drawn) {
    const level = nodeLevel(name);
    // 自分と、描いている祖先の最も深い段を更新する。
    for (let len = name.length; len >= 1; len--) {
      const ancestor = name.slice(0, len);
      if (!drawn.has(ancestor)) continue;
      deepest.set(ancestor, Math.max(deepest.get(ancestor) ?? 0, level));
    }
  }
  const out = new Map<string, number>();
  for (const [name, level] of deepest) out.set(name, rootSpacing / 2 ** level);
  return out;
}
