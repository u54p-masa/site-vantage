// 地図のペインを見る E2E の補助(bundle-open.spec.ts・top-view.spec.ts・nvd.spec.ts が使う。詳細設計 §76.3)。
import type { FloorMapProbe } from '../../src/shared/test-probe.ts';
import type { AppHandle } from './app.ts';
import { decodePng } from './pixels.ts';

type Probe = { floorMap(): FloorMapProbe | null };

/** レンダラの試験の口 floorMap()(地図のペインが出ている前提で読む)。 */
export const mapProbe = (a: AppHandle): Promise<FloorMapProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);

/** 地図の canvas の、サイト座標 (x, y) の画素の色(地図の口の view で画面へ写す。floor-map-tiles.ts の向きの 0 のとき)。canvas の外なら null。 */
export async function mapColorAt(a: AppHandle, site: readonly [number, number]): Promise<[number, number, number] | null> {
  const canvas = (await a.testId('floor-map-canvas').boundingBox())!;
  const v = (await mapProbe(a)).drawn!.view!;
  const img = decodePng(await a.testId('floor-map-canvas').screenshot());
  const k = canvas.height / v.height;
  const sx = img.width / canvas.width;
  const px = Math.round((canvas.width / 2 + (site[0] - v.cx) * k) * sx);
  const py = Math.round((canvas.height / 2 - (site[1] - v.cy) * k) * sx);
  if (px < 0 || py < 0 || px >= img.width || py >= img.height) return null;
  const at = (py * img.width + px) * 3;
  return [img.rgb[at]!, img.rgb[at + 1]!, img.rgb[at + 2]!];
}
