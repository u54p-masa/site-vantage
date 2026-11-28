// パノラマの印の見た目と、地図の印の大きさ・間引き(詳細設計 §21.4.10、機能設計 §20.5.6)。mmview2 の高さ別表示の地図の印
// (height-markers.service.ts の getMapMarkerTexture・clampMapMarkerScales、marker-overlap.ts の thinOverlappingMarkers)を写す:
// 輪郭のはっきりした輪(外周の濃い灰の円 + 半径 0.72 倍の帯の色の円)、通常 0.7 / ホバー 1.0 の不透明度、実寸 0.4 m で画面の半径 8 px を下回らない、重なりは貪欲法で間引く。

export const MARKER_RIM_RGB = [51, 51, 51] as const;
export const MARKER_RIM_ALPHA = 0.9;
export const MARKER_INNER_RATIO = 0.72;
export const MARKER_INNER_ALPHA = 0.75;
export const MAP_MARKER_OPACITY = 0.7;
export const MAP_MARKER_HOVER_OPACITY = 1.0;
export const MAP_MARKER_RADIUS_M = 0.4;
export const MAP_MARKER_MIN_PX = 8;
export const MARKER_THIN_RATIO = 0.6;

/** 地図の印の画面の半径(px): max(MAP_MARKER_MIN_PX, MAP_MARKER_RADIUS_M ÷ metersPerPx)。 */
export function mapMarkerRadius(metersPerPx: number): number {
  return metersPerPx > 0 && Number.isFinite(metersPerPx) ? Math.max(MAP_MARKER_MIN_PX, MAP_MARKER_RADIUS_M / metersPerPx) : MAP_MARKER_MIN_PX;
}

/**
 * 重なる印の間引き(貪欲法): first(あれば)を先に残し、並びの順に、残したどの点とも spacing 以上離れていれば残す(ちょうどは残す)。
 * 隠した点とは比べない。残すかの真偽を同じ順で返す。
 */
export function thinMarkers(points: readonly { readonly x: number; readonly y: number }[], spacing: number, first?: number): boolean[] {
  const keep = points.map(() => false);
  const kept: { x: number; y: number }[] = [];
  const consider = (i: number): void => {
    const p = points[i]!;
    if (kept.some((k) => Math.hypot(p.x - k.x, p.y - k.y) < spacing)) return;
    kept.push(p);
    keep[i] = true;
  };
  if (first !== undefined && first >= 0 && first < points.length) consider(first);
  points.forEach((_, i) => {
    if (i !== first) consider(i);
  });
  return keep;
}

/** canvas に輪の印を描く(外周 → 内側の帯の色。全体に opacity を掛ける)。 */
export function drawRing(ctx: Pick<CanvasRenderingContext2D, 'beginPath' | 'arc' | 'fill'> & { fillStyle: CanvasRenderingContext2D['fillStyle']; globalAlpha: number }, x: number, y: number, r: number, inner: string, opacity: number): void {
  const alpha = ctx.globalAlpha;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.globalAlpha = alpha * opacity;
  ctx.fillStyle = `rgba(${MARKER_RIM_RGB.join(', ')}, ${MARKER_RIM_ALPHA})`;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r * MARKER_INNER_RATIO, 0, Math.PI * 2);
  ctx.globalAlpha = alpha * opacity * MARKER_INNER_ALPHA;
  ctx.fillStyle = inner;
  ctx.fill();
  ctx.globalAlpha = alpha;
}
