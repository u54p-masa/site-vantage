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

/** 斜め仕切り棟(サイト座標の軸に平行でない壁の見本。簡易物理の FT-4706・FT-4707)。部屋は同じで、サイト座標の (54, 68)–(62, 60) を結ぶ全高の仕切りを足す。 */
export const DOLLHOUSE_SLANT_SITE_ID = 152;
export const DOLLHOUSE_SLANT_SITE_NAME = '斜め仕切り棟';
export const DOLLHOUSE_SLANT_DATASET_ID = 84;
/** 仕切りの色(壁・床・屋根のどれとも違うシアン)。 */
export const DOLLHOUSE_SLANT_COLOR: Rgb = [40, 200, 220];
/** 仕切りの両端(データセット座標。サイト座標では (54, 68)・(62, 60)、線 x + y = 122)。 */
export const DOLLHOUSE_SLANT_ENDS: readonly [Vec3, Vec3] = [[4, 8, 0], [12, 0, 0]];
/** 仕切りの点の間隔(m。線に沿う向きと高さの向きの両方)。 */
const SLANT_STEP = 0.02;

/**
 * 足元棟(簡易物理の支持面の走査と足元の点の見本。FT-4796・FT-4797・FT-4841・FT-4842)。部屋は同じで、床のばらつき・ケーブル・壁際のケーブル・段差より高い出っ張り・細いダクト・柱を足す
 * (機能試験仕様 §2.13。足した点は橙・法線 +z。横の 1 列(ケーブル・壁際のケーブル・ダクト)は間隔 5 cm、縦の 1 列(出っ張り・柱)は間隔 2 cm。床のばらつきは床の点(5 cm 格子)のうち格子の番号の和が奇数のものを上げる)。
 */
export const DOLLHOUSE_FOOT_SITE_ID = 153;
export const DOLLHOUSE_FOOT_SITE_NAME = '足元棟';
export const DOLLHOUSE_FOOT_DATASET_ID = 85;
/** 足した点の色(壁・床・屋根・仕切りのどれとも違う橙)。 */
export const DOLLHOUSE_FOOT_COLOR: Rgb = [240, 150, 40];
/** 縦の 1 列(出っ張り・柱)の点の間隔(m)。 */
const FOOT_STEP = 0.02;
/**
 * 横の 1 列(ケーブル・壁際のケーブル・ダクト)の点の間隔(m)。1 m の立方体の足元は高さマップの格子の数の上限 4096 で 64 × 64 の柱になり、支持に要る柱は既定の割合 1 % で 41 本。
 * 2 cm おきでは 1 m に 51 本の柱が鍵を持って 1 列だけで支持になるので、5 cm おき(21 本)にして 1 列では支持にならないようにする(FT-4796・FT-4797・FT-4841・FT-4842 の前提)。
 */
const FOOT_LINE_STEP = 0.05;
/** 足元棟の足すもの(サイト座標。データセット座標はここから (50, 60, 0) を引く)。 */
export const DOLLHOUSE_FOOT = {
  /** 床のばらつき: 中心と一辺(m)と上げる高さ(m)。 */
  rough: { center: [53, 62], size: 1.4, z: 0.01 },
  /** ケーブル: y・x の範囲・z。 */
  cable: { y: 62.2, x: [52.4, 53.6], z: 0.02 },
  /** 壁際のケーブル(−y の壁に沿う): y・x の範囲・z。 */
  wallCable: { y: 60.2, x: [56.4, 57.6], z: 0.02 },
  /** 段差より高い出っ張り: xy・z の上端(z 0 から)。 */
  bump: { at: [56.3, 62.3], top: 0.1 },
  /** 細いダクト: y・x の範囲・z。 */
  duct: { y: 66.3, x: [52.4, 53.6], z: 0.4 },
  /** 柱(z 0 から top までの縦の 1 列): 2 本と 3 本。 */
  pillars: { two: [[58.75, 66.25], [59.25, 66.75]], three: [[58.75, 62.25], [59.25, 62.25], [59, 62.75]], top: 0.4 },
} as const;

/** 部屋の点・色・法線(データセット座標)。roof で z = 高さの屋根を、slant で斜めの仕切り(DOLLHOUSE_SLANT_ENDS を結ぶ全高の面。法線は部屋の広い側の −x −y)を、foot で足元棟の足すもの(DOLLHOUSE_FOOT)を足す。 */
function roomScene(roof = false, slant = false, foot = false): { readonly points: Vec3[]; readonly colors: Rgb[]; readonly normals: Vec3[] } {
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
  const F = DOLLHOUSE_FOOT;
  const [sx, sy] = [DOLLHOUSE_SHIFT[0], DOLLHOUSE_SHIFT[1]];
  /** 床のばらつきで上げる点か(データセット座標の床の点。格子の番号は x / STEP・y / STEP)。 */
  const raised = (x: number, y: number): boolean => {
    if (!foot) return false;
    const h = F.rough.size / 2 + 1e-9;
    if (Math.abs(x + sx - F.rough.center[0]) > h || Math.abs(y + sy - F.rough.center[1]) > h) return false;
    return (Math.round(x / STEP) + Math.round(y / STEP)) % 2 === 1;
  };
  for (const x of range(R.x)) for (const y of range(R.y)) {
    const up = raised(x, y);
    points.push([x, y, up ? F.rough.z : 0]);
    colors.push(to16(up ? DOLLHOUSE_FOOT_COLOR : DOLLHOUSE_COLORS.floor));
    normals.push([0, 0, 1]);
    if (roof) {
      points.push([x, y, R.z]);
      colors.push(to16(DOLLHOUSE_ROOF_COLOR));
      normals.push([0, 0, -1]);
    }
  }
  if (slant) {
    const [a, b] = DOLLHOUSE_SLANT_ENDS;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const n: Vec3 = [-Math.SQRT1_2, -Math.SQRT1_2, 0];
    const along = Array.from({ length: Math.floor(len / SLANT_STEP + 1e-9) + 1 }, (_, i) => i * SLANT_STEP);
    const up = Array.from({ length: Math.floor(R.z / SLANT_STEP + 1e-9) + 1 }, (_, i) => i * SLANT_STEP);
    for (const t of along) for (const z of up) {
      points.push([a[0] + u[0]! * t, a[1] + u[1]! * t, z]);
      colors.push(to16(DOLLHOUSE_SLANT_COLOR));
      normals.push(n);
    }
  }
  if (foot) {
    const add = (p: Vec3): void => {
      points.push([p[0] - sx, p[1] - sy, p[2]]);
      colors.push(to16(DOLLHOUSE_FOOT_COLOR));
      normals.push([0, 0, 1]);
    };
    /** a から b まで step(既定 FOOT_STEP)おき(両端を含む)。 */
    const span = (a: number, b: number, step = FOOT_STEP): number[] => Array.from({ length: Math.floor((b - a) / step + 1e-9) + 1 }, (_, i) => Math.round((a + i * step) * 1e6) / 1e6);
    for (const x of span(F.cable.x[0], F.cable.x[1], FOOT_LINE_STEP)) add([x, F.cable.y, F.cable.z]);
    for (const x of span(F.wallCable.x[0], F.wallCable.x[1], FOOT_LINE_STEP)) add([x, F.wallCable.y, F.wallCable.z]);
    for (const z of span(0, F.bump.top)) add([F.bump.at[0], F.bump.at[1], z]);
    for (const x of span(F.duct.x[0], F.duct.x[1], FOOT_LINE_STEP)) add([x, F.duct.y, F.duct.z]);
    for (const [x, y] of [...F.pillars.two, ...F.pillars.three]) for (const z of span(0, F.pillars.top)) add([x, y, z]);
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

/** 斜め仕切りの見本のサイト(FT-4706・FT-4707。サイト座標は同じく (50, 60, 0) を足した位置)。 */
export function dollhouseSlantSite(): SiteDef {
  return roomSite(false, true);
}

/** 足元棟の見本のサイト(FT-4796・FT-4797・FT-4841・FT-4842。サイト座標は同じく (50, 60, 0) を足した位置)。 */
export function dollhouseFootSite(): SiteDef {
  return roomSite(false, false, true);
}

function roomSite(roof: boolean, slant = false, foot = false): SiteDef {
  const box = { min: [0, 0, 0] as Vec3, max: [DOLLHOUSE_ROOM.x, DOLLHOUSE_ROOM.y, DOLLHOUSE_ROOM.z] as Vec3 };
  const scene = roomScene(roof, slant, foot);
  const name = foot ? 'dollhouse-foot' : slant ? 'dollhouse-slant' : roof ? 'dollhouse-roof' : 'dollhouse-room';
  let cloud: MaterializedCloud | null = null;
  const dataset: DatasetDef = {
    key: foot ? 'DH4' : slant ? 'DH3' : roof ? 'DH2' : 'DH1',
    id: foot ? DOLLHOUSE_FOOT_DATASET_ID : slant ? DOLLHOUSE_SLANT_DATASET_ID : roof ? DOLLHOUSE_ROOF_DATASET_ID : DOLLHOUSE_DATASET_ID,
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
  if (foot) return { id: DOLLHOUSE_FOOT_SITE_ID, name: DOLLHOUSE_FOOT_SITE_NAME, datasets: [dataset], panoramas: [] };
  if (slant) return { id: DOLLHOUSE_SLANT_SITE_ID, name: DOLLHOUSE_SLANT_SITE_NAME, datasets: [dataset], panoramas: [] };
  return roof ? { id: DOLLHOUSE_ROOF_SITE_ID, name: DOLLHOUSE_ROOF_SITE_NAME, datasets: [dataset], panoramas: [] } : { id: DOLLHOUSE_SITE_ID, name: DOLLHOUSE_SITE_NAME, datasets: [dataset], panoramas: [] };
}
