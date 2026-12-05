// 3D モデルの簡易物理の設定と索引のキャッシュの鍵(詳細設計 §65.2.1・§65.5.1・§65.12.4)。型・既定値・範囲、patch の検証と読み込みの正規化、
// サイトごとの v の行の読み書き、キャッシュの鍵の形と検証。main(settings-store.ts・physics-index-store.ts)と renderer の両方が同じ関数で当てる。
// shared は Node も electron も import しない。
import { parseCropBox, type CropBox } from './crop.ts';
import { findSiteRow, putSiteRow, readSiteRows } from './site-rows.ts';

export type PhysicsFallback = 'boxBottom' | 'floorZ';
export type PhysicsDirection = 'down' | 'up' | 'face';
export type PhysicsOutside = 'stop' | 'free';
/** 索引の方式(詳細設計 §65.2.1・§65.3.1)。points は代表点(平均)、bitmap はボクセルの占有を 1 ビットで持つ。 */
export type PhysicsIndexMode = 'points' | 'bitmap';

/** 全体の設定(v 以外。settings.json のキー modelPhysics)。 */
export interface ModelPhysicsSettings {
  readonly enabled: boolean;
  readonly occupancyMin: number;
  readonly clearance: number;
  readonly stepHeight: number;
  readonly bottomSpacing: number;
  readonly supportRatio: number;
  readonly fallback: PhysicsFallback;
  readonly slide: boolean;
  readonly stack: boolean;
  readonly targets: { readonly cloud: boolean; readonly models: boolean };
  readonly direction: PhysicsDirection;
  readonly outside: PhysicsOutside;
}

/** settings:update の modelPhysics(部分の値。targets も項目ごと)。 */
export type ModelPhysicsPatch = Partial<Omit<ModelPhysicsSettings, 'targets'>> & { readonly targets?: Partial<ModelPhysicsSettings['targets']> };

/** サイトごとの v と索引の方式の行(キー physicsVoxels)。 */
export interface PhysicsVoxelRow {
  readonly instanceId: string;
  readonly siteId: number;
  readonly voxel: number;
  /** 索引の方式(無ければ points)。 */
  readonly mode?: PhysicsIndexMode;
}

/** settings:update の physicsVoxel(1 組の v と方式を運ぶ。方式が無ければ points)。 */
export type PhysicsVoxelPatch = PhysicsVoxelRow;

export const DEFAULT_MODEL_PHYSICS: ModelPhysicsSettings = Object.freeze({
  enabled: false,
  occupancyMin: 1,
  clearance: 0.02,
  stepHeight: 0.03,
  bottomSpacing: 0.01,
  supportRatio: 0.01,
  fallback: 'boxBottom',
  slide: true,
  stack: true,
  targets: Object.freeze({ cloud: true, models: true }),
  direction: 'down',
  outside: 'stop',
});

/** 行の無いサイトの v(m)。 */
export const DEFAULT_PHYSICS_VOXEL = 0.01;
/** 行の無い・行に方式の無いサイトの索引の方式。 */
export const DEFAULT_PHYSICS_MODE: PhysicsIndexMode = 'points';

/** 索引の方式の値か。 */
export const isPhysicsIndexMode = (v: unknown): v is PhysicsIndexMode => v === 'points' || v === 'bitmap';

/** 範囲(詳細設計 §65.2.1。正は機能設計 §65.9.1)。 */
export const MODEL_PHYSICS_LIMITS = {
  voxel: { min: 0.01, max: 0.2, step: 0.01 },
  occupancyMin: { min: 1, max: 100 },
  clearance: { min: 0, max: 0.2 },
  stepHeight: { min: 0, max: 0.5 },
  bottomSpacing: { min: 0.01, max: 0.2 },
  supportRatio: { min: 0.01, max: 1 },
} as const;

/** 口が受ける 1 つの索引のバイト列の上限(1 GiB。詳細設計 §65.2.2)。 */
export const PHYSICS_INDEX_MAX_BYTES = 1024 * 1024 * 1024;
/** キャッシュを main と受け渡す塊の大きさの既定と、1 回の受け渡しの長さの上限(32 MiB。詳細設計 §65.2.2・§65.5.2)。 */
export const PHYSICS_INDEX_CHUNK_BYTES = 32 * 1024 * 1024;

/** 口が受ける本体の大きさか(1 から上限ちょうどまで受ける)。 */
export const acceptsPhysicsIndexBytes = (byteLength: unknown): byteLength is number => Number.isSafeInteger(byteLength) && (byteLength as number) >= 1 && (byteLength as number) <= PHYSICS_INDEX_MAX_BYTES;

/** 口が受ける 1 回の受け渡しの長さか(-read の length・-put-chunk の塊。1 から PHYSICS_INDEX_CHUNK_BYTES ちょうどまで受ける)。 */
export const acceptsPhysicsIndexChunk = (byteLength: unknown): byteLength is number => Number.isSafeInteger(byteLength) && (byteLength as number) >= 1 && (byteLength as number) <= PHYSICS_INDEX_CHUNK_BYTES;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const inRange = (v: unknown, r: { readonly min: number; readonly max: number }): v is number => finite(v) && v >= r.min && v <= r.max;

/** v が範囲の中で 0.01 m 刻みか。 */
export function isPhysicsVoxel(v: unknown): v is number {
  if (!inRange(v, MODEL_PHYSICS_LIMITS.voxel)) return false;
  const cm = v / MODEL_PHYSICS_LIMITS.voxel.step;
  return Math.abs(cm - Math.round(cm)) < 1e-6;
}

const isOccupancy = (v: unknown): v is number => Number.isSafeInteger(v) && inRange(v, MODEL_PHYSICS_LIMITS.occupancyMin);
const isFallback = (v: unknown): v is PhysicsFallback => v === 'boxBottom' || v === 'floorZ';
const isOutside = (v: unknown): v is PhysicsOutside => v === 'stop' || v === 'free';

/** 項目ごとの検証(targets と direction を除く。direction は patch で down だけを受け、読み込みで down に寄せる)。 */
const CHECKS: { readonly [K in Exclude<keyof ModelPhysicsSettings, 'targets' | 'direction'>]: (v: unknown) => boolean } = {
  enabled: (v) => typeof v === 'boolean',
  occupancyMin: isOccupancy,
  clearance: (v) => inRange(v, MODEL_PHYSICS_LIMITS.clearance),
  stepHeight: (v) => inRange(v, MODEL_PHYSICS_LIMITS.stepHeight),
  bottomSpacing: (v) => inRange(v, MODEL_PHYSICS_LIMITS.bottomSpacing),
  supportRatio: (v) => inRange(v, MODEL_PHYSICS_LIMITS.supportRatio),
  fallback: isFallback,
  slide: (v) => typeof v === 'boolean',
  stack: (v) => typeof v === 'boolean',
  outside: isOutside,
};

/** settings:update の modelPhysics。知らないキー・型違い・範囲の外は null(invalidArgument)。direction は実装している down だけを受ける。 */
export function parseModelPhysicsPatch(v: unknown): ModelPhysicsPatch | null {
  if (!isRecord(v)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(v)) {
    if (key === 'targets') {
      if (!isRecord(value)) return null;
      const targets: Record<string, boolean> = {};
      for (const [k, x] of Object.entries(value)) {
        if ((k !== 'cloud' && k !== 'models') || typeof x !== 'boolean') return null;
        targets[k] = x;
      }
      out[key] = targets;
      continue;
    }
    const check = key === 'direction' ? (x: unknown): boolean => x === 'down' : (CHECKS as Record<string, ((x: unknown) => boolean) | undefined>)[key];
    if (check === undefined || !check(value)) return null;
    out[key] = value;
  }
  return out as ModelPhysicsPatch;
}

/** 読み込みの正規化: 範囲の外・型違いはその項目を既定にし、direction は down に寄せる。 */
export function readModelPhysics(v: unknown): ModelPhysicsSettings {
  const o = isRecord(v) ? v : {};
  const d = DEFAULT_MODEL_PHYSICS;
  const pick = <K extends Exclude<keyof ModelPhysicsSettings, 'targets' | 'direction'>>(k: K): ModelPhysicsSettings[K] => (CHECKS[k](o[k]) ? (o[k] as ModelPhysicsSettings[K]) : d[k]);
  const t = isRecord(o['targets']) ? o['targets'] : {};
  return {
    enabled: pick('enabled'),
    occupancyMin: pick('occupancyMin'),
    clearance: pick('clearance'),
    stepHeight: pick('stepHeight'),
    bottomSpacing: pick('bottomSpacing'),
    supportRatio: pick('supportRatio'),
    fallback: pick('fallback'),
    slide: pick('slide'),
    stack: pick('stack'),
    targets: { cloud: typeof t['cloud'] === 'boolean' ? t['cloud'] : d.targets.cloud, models: typeof t['models'] === 'boolean' ? t['models'] : d.targets.models },
    // 実装していない向きで判定が走らないよう、読み込みで down に寄せる(§65.2.1)。
    direction: 'down',
    outside: pick('outside'),
  };
}

/** 全体の設定へ部分の値を重ねる(main の SettingsStore.patch と renderer の mergeSettings が同じ関数で当てる)。 */
export function applyModelPhysicsPatch(base: ModelPhysicsSettings, patch: ModelPhysicsPatch | undefined): ModelPhysicsSettings {
  if (patch === undefined) return base;
  return { ...base, ...patch, targets: { ...base.targets, ...patch.targets } };
}

/** settings:update の physicsVoxel。形・範囲の違いは null。インスタンスが登録済みかは ipc.ts が確かめる。 */
export function parsePhysicsVoxelPatch(v: unknown): PhysicsVoxelPatch | null {
  if (!isRecord(v) || Object.keys(v).some((k) => k !== 'instanceId' && k !== 'siteId' && k !== 'voxel' && k !== 'mode')) return null;
  const { instanceId, siteId, voxel, mode } = v;
  if (typeof instanceId !== 'string' || instanceId === '' || typeof siteId !== 'number' || !Number.isSafeInteger(siteId) || siteId < 0 || !isPhysicsVoxel(voxel)) return null;
  if (mode === undefined) return { instanceId, siteId, voxel };
  // 不正な方式は invalidArgument で拒む(§65.2.1)。
  return isPhysicsIndexMode(mode) ? { instanceId, siteId, voxel, mode } : null;
}

/** 行の列へ 1 組を当てる(同じ組を除いて末尾へ。500 行を超えたら先頭から捨てる)。v と方式を 1 つの行で置き換える。 */
export function applyPhysicsVoxelPatch(rows: readonly PhysicsVoxelRow[], patch: PhysicsVoxelPatch): PhysicsVoxelRow[] {
  const row: PhysicsVoxelRow = { instanceId: patch.instanceId, siteId: patch.siteId, voxel: patch.voxel };
  return putSiteRow(rows, patch.mode === undefined ? row : { ...row, mode: patch.mode });
}

/** 読んだ値を確かめる(site-rows.ts の規則。範囲の外の v の行は捨て、方式が無い・不正な行は方式を持たない行(points)として採る)。 */
export function readPhysicsVoxelRows(v: unknown, instanceIds: ReadonlySet<string>): PhysicsVoxelRow[] {
  return readSiteRows(v, instanceIds, (key, row) => {
    if (!isPhysicsVoxel(row['voxel'])) return null;
    const mode = row['mode'];
    return isPhysicsIndexMode(mode) ? { ...key, voxel: row['voxel'], mode } : { ...key, voxel: row['voxel'] };
  });
}

/** その組の v(行が無ければ 1 cm)。 */
export function findPhysicsVoxel(rows: readonly PhysicsVoxelRow[], instanceId: string, siteId: number): number {
  return findSiteRow(rows, instanceId, siteId)?.voxel ?? DEFAULT_PHYSICS_VOXEL;
}

/** その組の索引の方式(行が無い・行に方式が無ければ points)。 */
export function findPhysicsMode(rows: readonly PhysicsVoxelRow[], instanceId: string, siteId: number): PhysicsIndexMode {
  return findSiteRow(rows, instanceId, siteId)?.mode ?? DEFAULT_PHYSICS_MODE;
}

// ---- 索引のキャッシュの鍵(詳細設計 §65.5.1) ----

/** 索引の形式の版。本体の並びや鍵の項目を変えたら上げる(3: スペースクリアの立体の基準の点と向きを足した。詳細設計 §62.25.7。4: 重なりの整理の要約 overlap を足した。§65.5.1)。 */
export const PHYSICS_INDEX_FORMAT = 4;

/** 鍵のスペースクリアの立体の形(局所座標の頂点・下・上と、基準の点・向き)。 */
export interface PhysicsKeyHide {
  readonly vertices: readonly (readonly [number, number])[];
  readonly bottom: number;
  readonly top: number;
  readonly origin: readonly [number, number, number];
  readonly orientationDeg: readonly [number, number, number];
}

/** 点群の補助の指紋(データセットごと。手元の値だけで作る)。 */
export interface PhysicsKeyCloud {
  readonly datasetId: number;
  readonly points: number;
  readonly boundingBox: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
  readonly firstChunkSize: number;
  readonly matrix: readonly number[];
  readonly visibilityFirstChunkSize: number | null;
}

/** renderer が組む鍵。main は版を足して照合する。 */
export interface PhysicsIndexKey {
  readonly format: number;
  /** 索引の方式。 */
  readonly mode: PhysicsIndexMode;
  readonly box: CropBox;
  readonly voxel: number;
  readonly occupancyMin: number;
  readonly margin: number;
  readonly cell: number;
  /** 索引に使ったデータセットの ID の列。 */
  readonly datasets: readonly number[];
  readonly hide: readonly PhysicsKeyHide[];
  readonly clouds: readonly PhysicsKeyCloud[];
  /** 重なりの整理の判定の要約(表と格子の中身の SHA-256 の 16 進 64 字。判定が無ければ null。世代の番号は入れない。§65.5.1)。 */
  readonly overlap: string | null;
}

/** 鍵の上限(データセット・立体・頂点の数)。 */
export const PHYSICS_KEY_LIMITS = { datasets: 256, hide: 64, vertices: 64 } as const;

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const hasOnly = (o: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(o).every((k) => keys.includes(k));
const vec3 = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every(finite);
const isDigest = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

function parseKeyHide(v: unknown): PhysicsKeyHide | null {
  if (!isRecord(v) || !hasOnly(v, ['vertices', 'bottom', 'top', 'origin', 'orientationDeg'])) return null;
  const { vertices, bottom, top, origin, orientationDeg } = v;
  if (!Array.isArray(vertices) || vertices.length < 3 || vertices.length > PHYSICS_KEY_LIMITS.vertices || !finite(bottom) || !finite(top) || !vec3(origin) || !vec3(orientationDeg)) return null;
  const out: [number, number][] = [];
  for (const p of vertices) {
    if (!Array.isArray(p) || p.length !== 2 || !finite(p[0]) || !finite(p[1])) return null;
    out.push([p[0], p[1]]);
  }
  return { vertices: out, bottom, top, origin: [origin[0], origin[1], origin[2]], orientationDeg: [orientationDeg[0], orientationDeg[1], orientationDeg[2]] };
}

function parseKeyCloud(v: unknown): PhysicsKeyCloud | null {
  if (!isRecord(v) || !hasOnly(v, ['datasetId', 'points', 'boundingBox', 'firstChunkSize', 'matrix', 'visibilityFirstChunkSize'])) return null;
  const { datasetId, points, boundingBox, firstChunkSize, matrix, visibilityFirstChunkSize } = v;
  if (!isId(datasetId) || !isId(points) || !isId(firstChunkSize) || !(visibilityFirstChunkSize === null || isId(visibilityFirstChunkSize))) return null;
  if (!isRecord(boundingBox) || !hasOnly(boundingBox, ['min', 'max']) || !vec3(boundingBox['min']) || !vec3(boundingBox['max'])) return null;
  if (!Array.isArray(matrix) || matrix.length !== 12 || !matrix.every(finite)) return null;
  return { datasetId, points, boundingBox: { min: boundingBox['min'], max: boundingBox['max'] }, firstChunkSize, matrix: [...matrix] as number[], visibilityFirstChunkSize };
}

/** 鍵の形と大きさ(main の口が確かめる)。合わなければ null。 */
export function parsePhysicsIndexKey(v: unknown): PhysicsIndexKey | null {
  if (!isRecord(v) || !hasOnly(v, ['format', 'mode', 'box', 'voxel', 'occupancyMin', 'margin', 'cell', 'datasets', 'hide', 'clouds', 'overlap'])) return null;
  const { format, mode, voxel, occupancyMin, margin, cell, datasets, hide, clouds, overlap } = v;
  if (!(overlap === null || isDigest(overlap))) return null;
  const box = parseCropBox(v['box']);
  if (format !== PHYSICS_INDEX_FORMAT || !isPhysicsIndexMode(mode) || box === null || !isPhysicsVoxel(voxel) || !isOccupancy(occupancyMin) || !finite(margin) || margin < 0 || !finite(cell) || !(cell > 0)) return null;
  if (!Array.isArray(datasets) || datasets.length > PHYSICS_KEY_LIMITS.datasets || !datasets.every(isId)) return null;
  if (!Array.isArray(hide) || hide.length > PHYSICS_KEY_LIMITS.hide || !Array.isArray(clouds) || clouds.length > PHYSICS_KEY_LIMITS.datasets) return null;
  const hs = hide.map(parseKeyHide);
  const cs = clouds.map(parseKeyCloud);
  if (hs.some((h) => h === null) || cs.some((c) => c === null)) return null;
  return { format, mode, box, voxel, occupancyMin, margin, cell, datasets: [...datasets] as number[], hide: hs as PhysicsKeyHide[], clouds: cs as PhysicsKeyCloud[], overlap };
}
