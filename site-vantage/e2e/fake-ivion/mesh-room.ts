// メッシュ化とタイル化メッシュの試験のサイト(機能試験仕様 §2.9・§2.10、詳細設計 §17.8・§19.8)。部屋の点は推論の部品の試験と同じ合成の部屋で、
// inference/tests/mesh_room.py の generate_room と dump で書き出したもの(サイト座標の点・色・パノラマの位置・定義のクロップの箱)を読む。
// Mesh 部屋(110)は fixtures/mesh-room.json、Mesh 大部屋(111)は fixtures/mesh-room-tiled.json から作る。定義のままが試験の既定で、
// 見本(e2e/mesh.spec.ts・mesh-tiled.spec.ts)は時間を縮めるため点の間隔だけを粗くする(spacing)。部屋の定義は作業フォルダに書いてから dump に渡す。
// 点は 1 ノードの点の上限を超えると箱を半分ずつに分けた八分木に組む(親は 8 点に 1 点を持ち、残りを子へ)。
// パノラマ(正距円筒)は各位置から部屋の内側の面へ光線を飛ばして描き、R の値を距離 × 25.5(偽の深度推定 inference/tests/fakes/depth.py が R ÷ 25.5 を m とする)、
// G・B を面の色にする。開口に当たる光線は開口の先の壁まで進める。パノラマの向きは単位(局所 → サイトの回転なし)で、部屋の yaw は光線を局所へ回して扱う。
// .nvr の 4 つの画像の段は全部同じ 4,096 の画像にする。site_model は建物 1・階 1(children の要素。scs_polygon は床の矩形、scs_z_min・scs_z_max は床と天井の高さ)。
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EQ_H, EQ_W, type PanoDef, encodeTile, equirectDirection, initEncoder, packNvr } from './ai-pano.ts';
import { type DatasetDef, type SiteDef, translate } from './catalog.ts';
import { type Box, MaterializedCloud, type NodeSpec, type Rgb, type Vec3 } from './cloud.ts';
import { MESH_INFERENCE_PYTHON } from '../fake-inference/install.ts';
import { APP_ROOT } from '../support/app.ts';

const TESTS_DIR = join(APP_ROOT, 'inference', 'tests');

export type MeshRoomKind = 'single' | 'tiled';

/** サイトと定義のファイル(機能試験仕様 §2.9)。 */
export const MESH_SITES = {
  single: { id: 110, name: 'Mesh 部屋', datasetId: 16, key: 'D16', dataset: 'mesh-room', spec: 'mesh-room.json' },
  tiled: { id: 111, name: 'Mesh 大部屋', datasetId: 17, key: 'D17', dataset: 'mesh-room-tiled', spec: 'mesh-room-tiled.json' },
} as const;

/** 部屋の定義(mesh-room.json の形のうち、ここで使う項目)。 */
interface RoomSpec {
  readonly origin: Vec3;
  readonly yaw: number;
  readonly size: Vec3;
  readonly opening: { readonly wall: string; readonly u: readonly [number, number]; readonly z: readonly [number, number]; readonly beyond: number; readonly beyondExtent: { readonly u: readonly [number, number]; readonly z: readonly [number, number] } };
  readonly colors: Readonly<Record<string, Rgb>>;
}

/** クロップの箱(サイト座標。settings.json の crops の box と同じ形)。 */
export interface CropBoxDef {
  readonly center: Vec3;
  readonly size: Vec3;
  readonly yaw: number;
}

/** サイトの箱の、点の外接の箱からの余白(m)。 */
const MARGIN = 0.3;
/** 1 ノードの点の上限(超えると分ける)と、分ける深さの上限。 */
const NODE_MAX = 200_000;
const LEVEL_MAX = 6;
const BACKGROUND: Rgb = [40, 40, 72];

interface Dumped {
  readonly spec: RoomSpec;
  readonly site: Float64Array;
  readonly colors: Uint8Array;
  readonly panoramas: readonly Vec3[];
  readonly crop: CropBoxDef;
}

/** dump の書き出し(points.f64・colors.u8・room.json)を作業フォルダに作って読む。推論の部品の .venv の Python で mesh_room.py を呼ぶ。 */
function dumpRoom(kind: MeshRoomKind, dir: string, spacing: number | undefined): Dumped {
  mkdirSync(dir, { recursive: true });
  const base = JSON.parse(readFileSync(join(TESTS_DIR, 'fixtures', MESH_SITES[kind].spec), 'utf8')) as Record<string, unknown>;
  const spec = spacing === undefined ? base : { ...base, spacing };
  const specPath = join(dir, 'room-spec.json');
  writeFileSync(specPath, JSON.stringify(spec, null, 2));
  const script = 'import sys\nfrom pathlib import Path\nimport mesh_room as m\nm.dump(m.generate_room(m.load_spec(Path(sys.argv[1]))), Path(sys.argv[2]))\n';
  const r = spawnSync(MESH_INFERENCE_PYTHON, ['-c', script, specPath, dir], { cwd: TESTS_DIR, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`mesh_room.py の dump が失敗しました: ${r.error?.message ?? r.stderr}`);
  const pointsBuf = readFileSync(join(dir, 'points.f64'));
  const site = new Float64Array(pointsBuf.buffer, pointsBuf.byteOffset, pointsBuf.byteLength / 8);
  const colors = new Uint8Array(readFileSync(join(dir, 'colors.u8')));
  const meta = JSON.parse(readFileSync(join(dir, 'room.json'), 'utf8')) as { count: number; panoramas: Vec3[]; crop: CropBoxDef };
  if (site.length !== meta.count * 3 || colors.length !== meta.count * 3) throw new Error('dump の点の数が合いません');
  return { spec: spec as unknown as RoomSpec, site, colors, panoramas: meta.panoramas, crop: meta.crop };
}

/** z 軸まわりに a ラジアン回す。 */
const rotZ = (v: Vec3, a: number): Vec3 => [Math.cos(a) * v[0] - Math.sin(a) * v[1], Math.sin(a) * v[0] + Math.cos(a) * v[1], v[2]];

/** 部屋の局所の点 p から局所の方向 d へ飛ばした光線の色(R = 距離 × 25.5、G・B = 面の色)。部屋は凸の箱で、開口に当たれば先の壁まで進める。 */
function shade(spec: RoomSpec, p: Vec3, d: Vec3): Rgb {
  let t = Infinity;
  let axis = 0;
  let side = 0;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]!) < 1e-12) continue;
    const ta = ((d[a]! > 0 ? spec.size[a]! : 0) - p[a]!) / d[a]!;
    if (ta < t) {
      t = ta;
      axis = a;
      side = d[a]! > 0 ? 1 : 0;
    }
  }
  const hit: Vec3 = [p[0] + t * d[0], p[1] + t * d[1], p[2] + t * d[2]];
  let name = axis === 2 ? (side === 1 ? 'ceiling' : 'floor') : `${axis === 0 ? 'x' : 'y'}${side}`;
  const op = spec.opening;
  if (axis !== 2 && name === op.wall) {
    const u = hit[1 - axis]!;
    if (u > op.u[0] && u < op.u[1] && hit[2] > op.z[0] && hit[2] < op.z[1]) {
      // 開口の先の壁(壁の内の面から外へ beyond 先の平面。mesh_room.py の surfaces と同じ)。
      const plane = side === 1 ? spec.size[axis]! + op.beyond : -op.beyond;
      t = (plane - p[axis]!) / d[axis]!;
      const fu = p[1 - axis]! + t * d[1 - axis]!;
      const fz = p[2] + t * d[2];
      name = fu >= op.beyondExtent.u[0] && fu <= op.beyondExtent.u[1] && fz >= op.beyondExtent.z[0] && fz <= op.beyondExtent.z[1] ? 'beyond' : '';
    }
  }
  const c = name === '' ? BACKGROUND : (spec.colors[name] ?? BACKGROUND);
  return [Math.min(255, Math.round(t * 25.5)), c[1], c[2]];
}

/** サイトの位置 pano から見た 4,096 × 2,048 の正距円筒(RGB)の .nvr。向きは単位なので、画素の方向(サイト)を −yaw 回して局所で光線を飛ばす。 */
async function roomNvr(spec: RoomSpec, pano: Vec3): Promise<Buffer> {
  await initEncoder();
  const local = rotZ([pano[0] - spec.origin[0], pano[1] - spec.origin[1], pano[2] - spec.origin[2]], -spec.yaw);
  const rgb = new Uint8Array(EQ_W * EQ_H * 3);
  for (let y = 0; y < EQ_H; y++) {
    for (let x = 0; x < EQ_W; x++) rgb.set(shade(spec, local, rotZ(equirectDirection(x + 0.5, y + 0.5), -spec.yaw)), (y * EQ_W + x) * 3);
  }
  const level: Uint8Array[] = [];
  for (let m = 0; m < 32; m++) level.push(await encodeTile(rgb, m % 8, Math.floor(m / 8)));
  const entries: Uint8Array[] = [...level, ...level, ...level, ...level];
  while (entries.length < 160) entries.push(new Uint8Array([0]));
  return packNvr(entries);
}

/** 点の番号の列を八分木のノードに分ける(データセット座標の点 at(i))。親は 8 点に 1 点を持ち、残りを箱の半分ずつの子へ。 */
function octree(count: number, at: (i: number) => Vec3, box: Box): { readonly name: string; readonly indices: Uint32Array }[] {
  const out: { name: string; indices: Uint32Array }[] = [];
  const walk = (name: string, indices: Uint32Array, min: Vec3, max: Vec3, level: number): void => {
    if (indices.length <= NODE_MAX || level >= LEVEL_MAX) {
      out.push({ name, indices });
      return;
    }
    const mid: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const own: number[] = [];
    const children: number[][] = Array.from({ length: 8 }, () => []);
    indices.forEach((i, k) => {
      if (k % 8 === 0) {
        own.push(i);
        return;
      }
      const p = at(i);
      children[(p[0] >= mid[0] ? 4 : 0) + (p[1] >= mid[1] ? 2 : 0) + (p[2] >= mid[2] ? 1 : 0)]!.push(i);
    });
    out.push({ name, indices: Uint32Array.from(own) });
    children.forEach((c, o) => {
      if (c.length === 0) return;
      const cmin: Vec3 = [o & 4 ? mid[0] : min[0], o & 2 ? mid[1] : min[1], o & 1 ? mid[2] : min[2]];
      const cmax: Vec3 = [o & 4 ? max[0] : mid[0], o & 2 ? max[1] : mid[1], o & 1 ? max[2] : mid[2]];
      walk(`${name}${o}`, Uint32Array.from(c), cmin, cmax, level + 1);
    });
  };
  walk('r', Uint32Array.from({ length: count }, (_, i) => i), box.min, box.max, 0);
  return out;
}

export interface MeshRoomSite {
  readonly site: SiteDef;
  readonly name: string;
  readonly id: number;
  /** 点の数。 */
  readonly points: number;
  /** 定義のクロップの箱(BM・BT)。 */
  readonly crop: CropBoxDef;
  /** site_model の本文(FakeIvion.setSiteModel で置く)。 */
  readonly siteModel: unknown;
}

export interface MeshRoomOptions {
  /** 点の間隔(m)。省けば定義のまま(全解像度)。見本は時間を縮めるため粗くする。 */
  readonly spacing?: number;
}

/** 試験のサイト(FakeIvion の extraSites に渡し、siteModel を setSiteModel で置く)。dir は dump の書き出しの置き場(作業フォルダの下)。 */
export async function meshRoomSite(kind: MeshRoomKind, dir: string, options: MeshRoomOptions = {}): Promise<MeshRoomSite> {
  const { spec, site, colors, panoramas, crop } = dumpRoom(kind, dir, options.spacing);
  const count = site.length / 3;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a]!, site[i * 3 + a]!);
      max[a] = Math.max(max[a]!, site[i * 3 + a]!);
    }
  }
  // データセット座標 = サイト座標 − shift(点の外接の箱を余白ぶん広げた箱の最小の角が原点)。
  const shift: Vec3 = [min[0] - MARGIN, min[1] - MARGIN, min[2] - MARGIN];
  const box: Box = { min: [0, 0, 0], max: [max[0] - min[0] + 2 * MARGIN, max[1] - min[1] + 2 * MARGIN, max[2] - min[2] + 2 * MARGIN] };
  const at = (i: number): Vec3 => [site[i * 3]! - shift[0], site[i * 3 + 1]! - shift[1], site[i * 3 + 2]! - shift[2]];
  const def = MESH_SITES[kind];
  let cloud: MaterializedCloud | null = null;
  const dataset: DatasetDef = {
    key: def.key,
    id: def.datasetId,
    name: def.dataset,
    box,
    transform: translate(shift[0], shift[1], shift[2]),
    cloud: () => {
      if (cloud !== null) return cloud;
      const nodes: NodeSpec[] = octree(count, at, box).map(({ name, indices }) => ({
        name,
        count: indices.length,
        color: (k) => [colors[indices[k]! * 3]! * 256, colors[indices[k]! * 3 + 1]! * 256, colors[indices[k]! * 3 + 2]! * 256],
        position: (k) => at(indices[k]!),
      }));
      cloud = new MaterializedCloud({ name: def.dataset, box, seed: def.dataset, rgbMax: [65280, 65280, 65280], nodes });
      return cloud;
    },
  };
  const panos: PanoDef[] = [];
  for (const [i, p] of panoramas.entries()) {
    panos.push({ datasetKey: def.key, number: i + 1, bytes: await roomNvr(spec, p), pose: { location: { x: p[0], y: p[1], z: p[2] }, orientation: { x: 0, y: 0, z: 0, w: 1 } } });
  }
  // 階 1: 床の矩形(局所の 4 隅をサイトへ)と床・天井の高さ。
  const corners = ([[0, 0, 0], [spec.size[0], 0, 0], [spec.size[0], spec.size[1], 0], [0, spec.size[1], 0]] as Vec3[]).map((c) => {
    const s = rotZ(c, spec.yaw);
    return [s[0] + spec.origin[0], s[1] + spec.origin[1]];
  });
  const siteModel = [{ id: def.id * 10 + 1, name: 'Building', children: [{ id: def.id * 100 + 1, name: '1F', scs_z_min: spec.origin[2], scs_z_max: spec.origin[2] + spec.size[2], scs_polygon: corners }] }];
  return { site: { id: def.id, name: def.name, datasets: [dataset], panoramas: panos }, name: def.name, id: def.id, points: count, crop, siteModel };
}
