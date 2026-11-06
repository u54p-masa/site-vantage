// ドールハウスの見本のサイト(機能試験仕様 §2.13、機能設計 §11.10.1)。地図棟と同じ 12 m × 8 m × 3 m の部屋の 4 面の壁と床の点群に、
// 本物の kke と同じ形の法線(属性 normal_oct16。部屋の内側 = スキャナの側を向く)を持たせる。壁の色: +x 赤・−x 緑・+y 青・−y 黄、床は灰、天井は無い。
// 外から壁を見ると壁の法線はカメラから遠ざかる向きなので、ドールハウスではその壁が消えて奥の壁と床が見える。
import { type DatasetDef, type SiteDef, translate } from './catalog.ts';
import { MaterializedCloud, type Rgb, type Vec3 } from './cloud.ts';

export const DOLLHOUSE_SITE_ID = 150;
export const DOLLHOUSE_SITE_NAME = 'ドールハウス棟';
export const DOLLHOUSE_DATASET_ID = 82;
/** データセット → サイトの平行移動。 */
export const DOLLHOUSE_SHIFT: Vec3 = [50, 60, 0];
/** 部屋の大きさ(m)。 */
export const DOLLHOUSE_ROOM = { x: 12, y: 8, z: 3 } as const;
/** 壁と床の色(8 ビット)。 */
export const DOLLHOUSE_COLORS = { px: [220, 40, 40], nx: [40, 200, 60], py: [40, 80, 220], ny: [230, 210, 40], floor: [128, 128, 128] } as const satisfies Record<string, Rgb>;
/** 点の間隔(m)。 */
const STEP = 0.05;

/** 屋根つきの棟(描かない点を拾わない見本。FT-1609)。部屋は同じで、z = 3 m に法線 −z(部屋の内側 = スキャナの側)の屋根を足す。 */
export const DOLLHOUSE_ROOF_SITE_ID = 151;
export const DOLLHOUSE_ROOF_SITE_NAME = '屋根つき棟';
export const DOLLHOUSE_ROOF_DATASET_ID = 83;
/** 屋根の色(壁と床のどれとも色の向きが違う紫)。 */
export const DOLLHOUSE_ROOF_COLOR: Rgb = [170, 60, 200];

/** 部屋の点・色・法線(データセット座標)。roof で z = 高さの屋根を足す。 */
function roomScene(roof = false): { readonly points: Vec3[]; readonly colors: Rgb[]; readonly normals: Vec3[] } {
  const points: Vec3[] = [];
  const colors: Rgb[] = [];
  const normals: Vec3[] = [];
  const to16 = (c: Rgb): Rgb => [c[0] * 256, c[1] * 256, c[2] * 256];
  const range = (hi: number): number[] => Array.from({ length: Math.floor(hi / STEP + 1e-9) + 1 }, (_, i) => i * STEP);
  const R = DOLLHOUSE_ROOM;
  for (const a of range(R.y)) for (const z of range(R.z)) {
    points.push([R.x, a, z], [0, a, z]);
    colors.push(to16(DOLLHOUSE_COLORS.px), to16(DOLLHOUSE_COLORS.nx));
    normals.push([-1, 0, 0], [1, 0, 0]);
  }
  for (const a of range(R.x)) for (const z of range(R.z)) {
    points.push([a, R.y, z], [a, 0, z]);
    colors.push(to16(DOLLHOUSE_COLORS.py), to16(DOLLHOUSE_COLORS.ny));
    normals.push([0, -1, 0], [0, 1, 0]);
  }
  for (const x of range(R.x)) for (const y of range(R.y)) {
    points.push([x, y, 0]);
    colors.push(to16(DOLLHOUSE_COLORS.floor));
    normals.push([0, 0, 1]);
    if (roof) {
      points.push([x, y, R.z]);
      colors.push(to16(DOLLHOUSE_ROOF_COLOR));
      normals.push([0, 0, -1]);
    }
  }
  return { points, colors, normals };
}

/** 部屋の点の数。 */
export const DOLLHOUSE_POINTS = roomScene().points.length;

/** データセット座標 → サイト座標。 */
export const dollhouseSite = (p: Vec3): Vec3 => [p[0] + DOLLHOUSE_SHIFT[0], p[1] + DOLLHOUSE_SHIFT[1], p[2] + DOLLHOUSE_SHIFT[2]];

/** 見本のサイト(FakeIvion の extraSites に渡す)。 */
export function dollhouseRoomSite(): SiteDef {
  return roomSite(false);
}

/** 屋根つきの見本のサイト(FT-1609。サイト座標は同じく (50, 60, 0) を足した位置)。 */
export function dollhouseRoofSite(): SiteDef {
  return roomSite(true);
}

function roomSite(roof: boolean): SiteDef {
  const box = { min: [0, 0, 0] as Vec3, max: [DOLLHOUSE_ROOM.x, DOLLHOUSE_ROOM.y, DOLLHOUSE_ROOM.z] as Vec3 };
  const scene = roomScene(roof);
  const name = roof ? 'dollhouse-roof' : 'dollhouse-room';
  let cloud: MaterializedCloud | null = null;
  const dataset: DatasetDef = {
    key: roof ? 'DH2' : 'DH1',
    id: roof ? DOLLHOUSE_ROOF_DATASET_ID : DOLLHOUSE_DATASET_ID,
    name,
    box,
    transform: translate(DOLLHOUSE_SHIFT[0], DOLLHOUSE_SHIFT[1], DOLLHOUSE_SHIFT[2]),
    cloud: () =>
      (cloud ??= new MaterializedCloud({
        name,
        box,
        seed: name,
        rgbMax: [65280, 65280, 65280],
        normals: true,
        nodes: [{ name: 'r', count: scene.points.length, color: (i) => scene.colors[i]!, position: (i) => scene.points[i]!, normal: (i) => scene.normals[i]! }],
      })),
  };
  return roof ? { id: DOLLHOUSE_ROOF_SITE_ID, name: DOLLHOUSE_ROOF_SITE_NAME, datasets: [dataset], panoramas: [] } : { id: DOLLHOUSE_SITE_ID, name: DOLLHOUSE_SITE_NAME, datasets: [dataset], panoramas: [] };
}
