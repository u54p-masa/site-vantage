// プレートの読み取りの見本のサイト(詳細設計 §16.13)。点群に板(壁の部屋名の札 2 枚と機器の銘板 1 枚)を置き、同じ位置のパノラマの画素に
// グループの色の四角を描く。作り方は AI のラベル付けの見本(ai-pano.ts)と同じで、正距円筒は画素の中心の方向を向き(局所 → サイト)で回し、
// 中心から場面へ光線を飛ばした色で描く。偽の推論の部品(e2e/fake-inference/)の plate-detect はグループの色の連結成分をプレートにし、
// read-text は切り出しの中央の 1/3 の平均の色で筋書きの表を引くので、板ごとに色を少しずつ変えて読みの文字列を分ける。
// 場面(データセット座標。サイト座標は PLATE_SHIFT を足した位置): パノラマの中心 PLATE_CAMERA から +x へ 3 m の壁(x = 8)と床(z = 0)、
// -y へ 2 m の機器の前の面(y = 3)。札は壁から 5 mm 手前、銘板は機器の前の面から 5 mm 手前の平らな板で、点の間隔は 4〜5 mm。
// .nvr は 4 つの画像の段を全部同じ 4,096 の画像にする(切り出しは最も深い段を読むので、段の見出しが全部読める必要がある)。
import { type DatasetDef, type SiteDef, translate } from './catalog.ts';
import { EQ_H, EQ_W, type PanoPose, encodeTile, equirectDirection, initEncoder, packNvr, rotate } from './ai-pano.ts';
import { MaterializedCloud, type Rgb, type Vec3 } from './cloud.ts';

export const PLATE_SITE_ID = 130;
export const PLATE_SITE_NAME = 'プレート棟';
export const PLATE_DATASET_ID = 73;
/** データセット → サイトの平行移動。 */
export const PLATE_SHIFT: Vec3 = [300, 400, 20];
/** パノラマの中心(データセット座標)。 */
export const PLATE_CAMERA: Vec3 = [5, 5, 1.5];
/** 向き: z 軸まわりに 10°(局所 → サイト)。どの板もキューブの面の縁にかからない。 */
const YAW_DEG = 10;

/** 場面の色(8 ビット)。板の色はグループの色、他は灰。 */
export const PLATE_SCENE_COLORS = { wall: [128, 128, 128], floor: [96, 96, 96], machine: [150, 150, 120], background: [40, 40, 72] } as const satisfies Record<string, Rgb>;

/** グループの探す色(偽の推論の部品の筋書きの plates)。札の 2 枚はこの色から ±20〜30 の内。 */
export const PLATE_GROUP_COLORS = { 'room-sign': [220, 70, 40], 'equipment-nameplate': [40, 90, 220] } as const satisfies Record<string, Rgb>;

/** 板 1 枚(平らな面。axis の面の上の 2 つの範囲)。 */
export interface PlateBoard {
  readonly key: string;
  readonly groupId: keyof typeof PLATE_GROUP_COLORS;
  /** 板の色(read-text の筋書きの表を引く色)。 */
  readonly rgb: Rgb;
  /** 板の面: x = value(壁)か y = value(機器)。 */
  readonly plane: { readonly axis: 'x' | 'y'; readonly value: number };
  /** 面の上の範囲。axis が x なら [y の範囲, z の範囲]、y なら [x の範囲, z の範囲]。 */
  readonly range: readonly [readonly [number, number], readonly [number, number]];
  /** 筋書きの読み(vlm と ocr の行)。 */
  readonly lines: readonly string[];
}

const WALL_X = 8;
const MACHINE_Y = 3;
const WALL = { y: [2.2, 7.8], z: [0, 2.8] } as const;
const FLOOR = { x: [3.5, 8], y: [2.2, 7.8] } as const;
/** 機器の前の面(幅 0.6 m。銘板の左右が 0.3 m に満たないので壁の上と判定されない)。 */
const MACHINE = { x: [4.7, 5.3], z: [0, 1.2] } as const;

/** 見本の板(壁の札 2 枚・機器の銘板 1 枚)。 */
export const PLATE_BOARDS: readonly PlateBoard[] = [
  { key: 'sign-a', groupId: 'room-sign', rgb: [200, 45, 40], plane: { axis: 'x', value: WALL_X - 0.005 }, range: [[4.0, 4.4], [1.6, 1.8]], lines: ['MEETING ROOM A', '201'] },
  { key: 'sign-b', groupId: 'room-sign', rgb: [240, 95, 40], plane: { axis: 'x', value: WALL_X - 0.005 }, range: [[5.7, 6.0], [1.5, 1.7]], lines: ['STORAGE', 'B105'] },
  { key: 'nameplate', groupId: 'equipment-nameplate', rgb: [40, 90, 220], plane: { axis: 'y', value: MACHINE_Y + 0.005 }, range: [[4.88, 5.12], [0.82, 0.98]], lines: ['ACME', 'PUMP P-200'] },
];

const WALL_STEP = 0.02;
const FLOOR_STEP = 0.02;
const MACHINE_STEP = 0.01;
const BOARD_STEP = 0.004;

const within = (v: number, r: readonly [number, number]): boolean => v >= r[0] && v <= r[1];
const boardAt = (axis: 'x' | 'y', a: number, z: number): PlateBoard | undefined => PLATE_BOARDS.find((b) => b.plane.axis === axis && within(a, b.range[0]) && within(z, b.range[1]));
const steps = (lo: number, hi: number, step: number): number[] => Array.from({ length: Math.floor((hi - lo) / step + 1e-9) + 1 }, (_, i) => lo + i * step);

/** 点の並び(板・壁・床・機器)。板の後ろの壁と機器の面の点は置かない。 */
function scenePoints(): { readonly points: Vec3[]; readonly colors: Rgb[]; readonly boardPoints: Readonly<Record<string, number>> } {
  const points: Vec3[] = [];
  const colors: Rgb[] = [];
  const boardPoints: Record<string, number> = {};
  const to16 = (c: Rgb): Rgb => [c[0] * 256, c[1] * 256, c[2] * 256];
  for (const b of PLATE_BOARDS) {
    const before = points.length;
    for (const a of steps(b.range[0][0], b.range[0][1], BOARD_STEP)) for (const z of steps(b.range[1][0], b.range[1][1], BOARD_STEP)) {
      points.push(b.plane.axis === 'x' ? [b.plane.value, a, z] : [a, b.plane.value, z]);
      colors.push(to16(b.rgb));
    }
    boardPoints[b.key] = points.length - before;
  }
  for (const y of steps(WALL.y[0], WALL.y[1], WALL_STEP)) for (const z of steps(WALL.z[0], WALL.z[1], WALL_STEP)) {
    if (boardAt('x', y, z) !== undefined) continue;
    points.push([WALL_X, y, z]);
    colors.push(to16(PLATE_SCENE_COLORS.wall));
  }
  for (const x of steps(FLOOR.x[0], FLOOR.x[1], FLOOR_STEP)) for (const y of steps(FLOOR.y[0], FLOOR.y[1], FLOOR_STEP)) {
    points.push([x, y, 0]);
    colors.push(to16(PLATE_SCENE_COLORS.floor));
  }
  for (const x of steps(MACHINE.x[0], MACHINE.x[1], MACHINE_STEP)) for (const z of steps(MACHINE.z[0], MACHINE.z[1], MACHINE_STEP)) {
    if (boardAt('y', x, z) !== undefined) continue;
    points.push([x, MACHINE_Y, z]);
    colors.push(to16(PLATE_SCENE_COLORS.machine));
  }
  return { points, colors, boardPoints };
}

const SCENE = scenePoints();
/** 板ごとの点の数。 */
export const PLATE_BOARD_POINTS = SCENE.boardPoints;
/** 点の数の全部。 */
export const PLATE_SCENE_POINTS = SCENE.points.length;

const DEG = Math.PI / 180;
const QUAT: readonly [number, number, number, number] = [Math.cos((YAW_DEG / 2) * DEG), 0, 0, Math.sin((YAW_DEG / 2) * DEG)];

/** 中心から方向 d(サイトとデータセットは平行移動だけなので同じ)へ光線を飛ばし、最も近い面の色。 */
function shade(d: Vec3): Rgb {
  const [cx, cy, cz] = PLATE_CAMERA;
  let best = Infinity;
  let color: Rgb = PLATE_SCENE_COLORS.background;
  if (d[0] > 1e-9) {
    const t = (WALL_X - cx) / d[0];
    const y = cy + t * d[1];
    const z = cz + t * d[2];
    if (t < best && within(y, WALL.y) && within(z, WALL.z)) {
      best = t;
      color = boardAt('x', y, z)?.rgb ?? PLATE_SCENE_COLORS.wall;
    }
  }
  if (d[1] < -1e-9) {
    const t = (MACHINE_Y - cy) / d[1];
    const x = cx + t * d[0];
    const z = cz + t * d[2];
    if (t < best && within(x, MACHINE.x) && within(z, MACHINE.z)) {
      best = t;
      color = boardAt('y', x, z)?.rgb ?? PLATE_SCENE_COLORS.machine;
    }
  }
  if (d[2] < -1e-9) {
    const t = -cz / d[2];
    const x = cx + t * d[0];
    const y = cy + t * d[1];
    if (t < best && within(x, FLOOR.x) && within(y, FLOOR.y)) color = PLATE_SCENE_COLORS.floor;
  }
  return color;
}

/** 4,096 × 2,048 の正距円筒(RGB)。 */
export function renderPlateEquirect(): Uint8Array {
  const rgb = new Uint8Array(EQ_W * EQ_H * 3);
  for (let y = 0; y < EQ_H; y++) {
    for (let x = 0; x < EQ_W; x++) {
      const c = shade(rotate(QUAT, equirectDirection(x + 0.5, y + 0.5)));
      rgb.set(c, (y * EQ_W + x) * 3);
    }
  }
  return rgb;
}

/** 正距円筒の型(160 エントリ)の .nvr。4 つの画像の段を全部 512 px のタイル 8 × 4(横 4,096)にし、深度の 32 エントリは中身の無い 1 バイトにする。 */
export async function platePanoNvr(): Promise<Buffer> {
  await initEncoder();
  const image = renderPlateEquirect();
  const level: Uint8Array[] = [];
  for (let m = 0; m < 32; m++) level.push(await encodeTile(image, m % 8, Math.floor(m / 8)));
  const entries: Uint8Array[] = [...level, ...level, ...level, ...level];
  while (entries.length < 160) entries.push(new Uint8Array([0]));
  return packNvr(entries);
}

/** パノラマの位置と向き(サイト座標)。 */
export const PLATE_POSE: PanoPose = {
  location: { x: PLATE_CAMERA[0] + PLATE_SHIFT[0], y: PLATE_CAMERA[1] + PLATE_SHIFT[1], z: PLATE_CAMERA[2] + PLATE_SHIFT[2] },
  orientation: { x: QUAT[1], y: QUAT[2], z: QUAT[3], w: QUAT[0] },
};

/** 板の中心(サイト座標)。 */
export function boardCenter(b: PlateBoard): Vec3 {
  const a = (b.range[0][0] + b.range[0][1]) / 2;
  const z = (b.range[1][0] + b.range[1][1]) / 2;
  const p: Vec3 = b.plane.axis === 'x' ? [b.plane.value, a, z] : [a, b.plane.value, z];
  return [p[0] + PLATE_SHIFT[0], p[1] + PLATE_SHIFT[1], p[2] + PLATE_SHIFT[2]];
}

/** 見本のサイト(FakeIvion の extraSites に渡す)。.nvr を作るので非同期。 */
export async function plateSite(): Promise<SiteDef> {
  const box = { min: [0, 0, 0] as Vec3, max: [10, 10, 10] as Vec3 };
  let cloud: MaterializedCloud | null = null;
  const dataset: DatasetDef = {
    key: 'PL1',
    id: PLATE_DATASET_ID,
    name: 'plate-room',
    box,
    transform: translate(PLATE_SHIFT[0], PLATE_SHIFT[1], PLATE_SHIFT[2]),
    cloud: () =>
      (cloud ??= new MaterializedCloud({
        name: 'plate-room',
        box,
        seed: 'plate-room',
        rgbMax: [65280, 65280, 65280],
        nodes: [{ name: 'r', count: SCENE.points.length, color: (i) => SCENE.colors[i]!, position: (i) => SCENE.points[i]! }],
      })),
  };
  return { id: PLATE_SITE_ID, name: PLATE_SITE_NAME, datasets: [dataset], panoramas: [{ datasetKey: 'PL1', number: 1, bytes: await platePanoNvr(), pose: PLATE_POSE }] };
}
