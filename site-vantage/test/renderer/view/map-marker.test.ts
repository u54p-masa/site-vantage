// map-marker.ts(詳細設計 §21.4.10、機能設計 §20.5.6。単体試験仕様 test-unit/pano-map.yml)。値は mmview2 の高さ別表示の地図の印と同じ。
import { describe, expect, it } from 'vitest';
import { drawRing, mapMarkerRadius, thinMarkers } from '../../../src/renderer/view/map-marker.ts';

describe('UT-2991 地図の印の半径は 0.4 m を画面へ写し 8 px を下回らない。間引きと drawRing', () => {
  it('a 半径', () => {
    expect(mapMarkerRadius(0.01)).toBeCloseTo(40, 9);
    expect(mapMarkerRadius(0.1)).toBe(8);
    expect(mapMarkerRadius(0)).toBe(8);
  });
  it('b 間引き', () => {
    const pts = [0, 1, 2, 3, 4].map((x) => ({ x, y: 0 }));
    expect(thinMarkers(pts, 3)).toEqual([true, false, false, true, false]);
    expect(thinMarkers(pts, 3, 4)).toEqual([true, false, false, false, true]);
  });
  it('c 外周 → 内の順', () => {
    const log: unknown[] = [];
    const ctx = {
      globalAlpha: 1,
      fillStyle: '' as string | CanvasGradient | CanvasPattern,
      beginPath: () => undefined,
      arc: (_x: number, _y: number, r: number) => void log.push(['arc', Number(r.toFixed(4))]),
      fill: () => void log.push(['fill', ctx.fillStyle, Number(ctx.globalAlpha.toFixed(4))]),
    };
    drawRing(ctx, 5, 5, 10, '#33ccff', 0.7);
    expect(log).toEqual([['arc', 10], ['fill', 'rgba(51, 51, 51, 0.9)', 0.7], ['arc', 7.2], ['fill', '#33ccff', 0.525]]);
    expect(ctx.globalAlpha).toBe(1);
  });
});
