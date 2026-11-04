// 部材の当てはめとオブジェクト化の部屋のサイト(機能試験仕様 §2.11、詳細設計 §18.8・§20.8)。合成の部屋を推論の部品の試験の道具
// (inference/.venv の Python で `python -m tests.bim_room dump <出力> [--spacing <m>] [--objects]`)に書き出させ、
// その点(サイト座標)を単位行列の変換のデータセットとして Potree 2 のノード(根と 4 つの子)に組んで配る。
// Room 棟(ID 120、データセット room)は部屋の点を灰で、Room+ 棟(ID 121、room-objects)は箱 A〜C を足した部屋の点を dump の面ごとの色で配る。
// パノラマは dump の meta の位置(部屋の 2 つと廊下の 1 つ、箱つきでは足し分の 5 つも)に置き、本文は中身の無い決まったバイト列にする
// (当てはめとオブジェクト化はパノラマの位置だけを使う)。site model は建物 1・階「1F」(原点の z から +2.9 m)。
// 点の間隔は既定で定義の 5 mm(約 780 万点)。見本の E2E は時間を抑えるため 2 cm(約 50 万点)を渡す。labels.bin は使わない。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type DatasetDef, type SiteDef, translate } from './catalog.ts';
import type { PanoDef } from './ai-pano.ts';
import { MaterializedCloud, type Rgb, type Vec3, nodeBox } from './cloud.ts';
import { MESH_INFERENCE_PYTHON } from '../fake-inference/install.ts';
import { APP_ROOT, REPO_ROOT } from '../support/app.ts';

export const BIM_SITE_ID = 120;
export const BIM_SITE_NAME = 'Room 棟';
export const BIM_OBJECTS_SITE_ID = 121;
export const BIM_OBJECTS_SITE_NAME = 'Room+ 棟';
export const BIM_DATASET_ID = 74;
export const BIM_OBJECTS_DATASET_ID = 75;
/** 見本の E2E の点の間隔(m)。 */
export const BIM_SAMPLE_SPACING = 0.02;
/** 階の名前(site model の 1 つの階。床 z = origin から天井の上まで)。 */
export const BIM_FLOOR_NAME = '1F';
/** 部屋の点の色(16 ビットの灰)。 */
const GRAY: Rgb = [32768, 32768, 32768];
/** データセットの箱の部屋の座標(部屋 0〜8 × 0〜6 × 0〜2.8 m と廊下のパノラマ x 9.5 を含む)。サイト座標は原点を足す。 */
const ROOM_BOX = { min: [-1, -1, -1] as Vec3, max: [11, 11, 11] as Vec3 };
/** 根に置く点の割合(n 点ごとに 1 点)。残りは z の下半分の 4 つの子へ置く。 */
const ROOT_EVERY = 16;

/** ダンプの meta.json。 */
export interface BimDumpMeta {
  readonly count: number;
  readonly origin: Vec3;
  readonly panoramas: readonly { readonly imageId: number; readonly position: Vec3 }[];
  readonly labelKinds: readonly string[];
  readonly objectLabels?: readonly { readonly no: number; readonly name: string }[];
}

/** 読んだダンプ。points はサイト座標。 */
export interface BimDump {
  readonly meta: BimDumpMeta;
  readonly points: Float64Array;
  readonly labels: Uint8Array;
  readonly colors: Uint8Array | null;
  readonly objectLabels: Uint8Array | null;
}

/** 組んだ見本のサイト。 */
export interface BimRoomSite {
  readonly site: SiteDef;
  readonly datasetId: number;
  readonly dump: BimDump;
  /** site model(setSiteModel に渡す)。 */
  readonly siteModel: unknown;
}

const DUMP_ROOT = join(REPO_ROOT, 'temp', 'site-vantage-ft', '_bim-room');

/** 推論の部品の試験の道具でダンプを書く(同じ引数の書き出しはプロセスをまたいで使い回す)。 */
function writeDump(objects: boolean, spacing: number | null): string {
  const dir = join(DUMP_ROOT, `${objects ? 'objects' : 'plain'}-${spacing ?? 'default'}`);
  if (!existsSync(join(dir, 'meta.json'))) {
    mkdirSync(DUMP_ROOT, { recursive: true });
    const args = ['-m', 'tests.bim_room', 'dump', dir, ...(spacing === null ? [] : ['--spacing', String(spacing)]), ...(objects ? ['--objects'] : [])];
    execFileSync(MESH_INFERENCE_PYTHON, args, { cwd: join(APP_ROOT, 'inference'), stdio: 'inherit' });
  }
  return dir;
}

function readDump(dir: string): BimDump {
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as BimDumpMeta;
  const bytes = readFileSync(join(dir, 'points.bin'));
  const points = new Float64Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const labels = new Uint8Array(readFileSync(join(dir, 'labels.bin')));
  const colors = existsSync(join(dir, 'colors.bin')) ? new Uint8Array(readFileSync(join(dir, 'colors.bin'))) : null;
  const objectLabels = existsSync(join(dir, 'objectLabels.bin')) ? new Uint8Array(readFileSync(join(dir, 'objectLabels.bin'))) : null;
  if (points.length !== meta.count * 3 || labels.length !== meta.count) throw new Error('bim-room: ダンプの点の数が合わない');
  return { meta, points, labels, colors, objectLabels };
}

/** 点 i のノードの名前(16 点ごとに根、他は子。子は箱を半分にした x・y・z のどちら側か)。 */
function nodeOf(box: { readonly min: Vec3; readonly max: Vec3 }, p: Vec3, i: number): string {
  if (i % ROOT_EVERY === 0) return 'r';
  let child = 0;
  for (let axis = 0; axis < 3; axis++) if (p[axis]! >= (box.min[axis]! + box.max[axis]!) / 2) child |= 1 << (2 - axis);
  return `r${child}`;
}

/** 中身の無い決まったパノラマの本文(当てはめは位置だけを使う)。 */
const panoBytes = (imageId: number): Buffer => Buffer.alloc(1024, imageId % 251);

/** 部屋のサイトを組む。objects が真なら箱つきの部屋(Room+ 棟)。spacing は点の間隔(m。null は定義の 5 mm)。 */
export function bimRoomSite(o: { readonly objects: boolean; readonly spacing: number | null }): BimRoomSite {
  const { objects } = o;
  const dump = readDump(writeDump(objects, o.spacing));
  const { meta, points } = dump;
  const origin = meta.origin;
  const datasetId = objects ? BIM_OBJECTS_DATASET_ID : BIM_DATASET_ID;
  const key = objects ? 'BO1' : 'BM1';
  const box = { min: ROOM_BOX.min.map((v, a) => v + origin[a]!) as unknown as Vec3, max: ROOM_BOX.max.map((v, a) => v + origin[a]!) as unknown as Vec3 };
  const at = (i: number): Vec3 => [points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!];

  // ノードごとの点(ダンプの番号の列)。ノードの中の番号はこの列の順。
  const byNode = new Map<string, number[]>();
  for (let i = 0; i < meta.count; i++) {
    const name = nodeOf(box, at(i), i);
    let list = byNode.get(name);
    if (list === undefined) byNode.set(name, (list = []));
    list.push(i);
  }
  const names = [...byNode.keys()].sort();
  for (const n of names) {
    const b = nodeBox(box, n);
    for (const i of byNode.get(n)!) for (let a = 0; a < 3; a++) {
      const v = points[i * 3 + a]!;
      if (v < b.min[a]! || v > b.max[a]!) throw new Error(`bim-room: 点 ${i} がノード ${n} の箱の外`);
    }
  }
  const colorOf = (i: number): Rgb => {
    if (dump.colors === null) return GRAY;
    return [dump.colors[i * 3]! * 256, dump.colors[i * 3 + 1]! * 256, dump.colors[i * 3 + 2]! * 256];
  };
  let cloud: MaterializedCloud | null = null;
  const dataset: DatasetDef = {
    key,
    id: datasetId,
    name: objects ? 'room-objects' : 'room',
    box,
    transform: translate(0),
    cloud: () =>
      (cloud ??= new MaterializedCloud({
        name: objects ? 'room-objects' : 'room',
        box,
        seed: 'bim-room',
        rgbMax: [65280, 65280, 65280],
        nodes: names.map((n) => {
          const list = byNode.get(n)!;
          return {
            name: n,
            count: list.length,
            color: (k: number) => colorOf(list[k]!),
            position: (k: number): Vec3 => at(list[k]!),
          };
        }),
      })),
  };
  const panoramas: PanoDef[] = meta.panoramas.map((p, k) => ({
    datasetKey: key,
    number: k + 1,
    bytes: panoBytes(p.imageId),
    pose: { location: { x: p.position[0], y: p.position[1], z: p.position[2] }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
  }));

  const id = objects ? BIM_OBJECTS_SITE_ID : BIM_SITE_ID;
  const name = objects ? BIM_OBJECTS_SITE_NAME : BIM_SITE_NAME;
  // 階: 床(原点の z)から天井(+2.8 m)の少し上(+2.9 m)まで。
  const siteModel = [{ name: 'BIM', children: [{ name: BIM_FLOOR_NAME, scs_z_min: origin[2], scs_z_max: origin[2] + 2.9 }] }];
  return { site: { id, name, datasets: [dataset], panoramas }, datasetId, dump, siteModel };
}
