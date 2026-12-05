// 重なりの整理の IPC と読み取りプロセスの通信の型(詳細設計 §74.1.2)と、知らせの名前・形の確かめ(§74.3.2)。main・preload・レンダラ・読み取りプロセスが共有する。純粋。
import { OVERLAP_MAX_CELLS, type OverlapFloor, type OverlapGrid } from './overlap-grid.ts';
import type { WinnerTableWire } from './overlap-table.ts';

/** main → レンダラの知らせのチャネル(§74.3.1)。表を添えない。 */
export const OVERLAP_EVENT = 'overlap:event';

/**
 * 数えの状態。preparing は解凍を待つ間(0 %)、counting は数えている間、done は数え終えた、
 * stopped は worker が起こせない・落ちた(最後の表のまま)、tooMany はデータセットが 254 を超えて数えない。
 */
export type OverlapState = 'preparing' | 'counting' | 'done' | 'stopped' | 'tooMany';

/** 勝者の表を格子と世代と組にしたもの。table の配列はどれも普通の ArrayBuffer の上にある(plainWinnerWire を通す)。 */
export interface OverlapTableView {
  readonly generation: number;
  readonly grid: OverlapGrid;
  readonly table: WinnerTableWire;
}

/** main → レンダラの知らせ(表を添えない。レンダラは世代が進んだら表を引く)。 */
export interface OverlapEvent {
  readonly handle: number;
  readonly generation: number;
  readonly state: OverlapState;
  /** 数え終えた点の割合(0〜100 の整数)。 */
  readonly percent: number;
  readonly levelsDone: number;
  readonly levelsTotal: number;
}

/** 読み取りプロセス → main の知らせ(id を持たない頼まれない知らせ)。table は表が変わったときだけ添える(変わらなければ null)。 */
export type ReaderOverlapMessage = {
  readonly t: 'overlap';
  readonly generation: number;
  readonly state: OverlapState;
  readonly percent: number;
  readonly levelsDone: number;
  readonly levelsTotal: number;
  readonly table: OverlapTableView | null;
};

/** 勝者の表の 1 つの配列の枠の数の上限。越える表は main が捨てて前の表のままにする。 */
export const OVERLAP_TABLE_MAX_SLOTS = 2 ** 26;

const OVERLAP_STATES: readonly string[] = ['preparing', 'counting', 'done', 'stopped', 'tooMany'] satisfies readonly OverlapState[];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** NaN でない数(±∞ を含む)。階の無い bundle の格子は高さが −∞〜+∞ の 1 段(planOverlapGrid)。 */
const height = (v: unknown): v is number => typeof v === 'number' && !Number.isNaN(v);

export const isOverlapState = (v: unknown): v is OverlapState => typeof v === 'string' && OVERLAP_STATES.includes(v);

/** 知らせの形(preload が受ける前に確かめる。§74.3.1)。percent は 0〜100。 */
export function isOverlapEvent(v: unknown): v is OverlapEvent {
  if (!isRecord(v)) return false;
  const { handle, generation, state, percent, levelsDone, levelsTotal } = v;
  return isCount(handle) && isCount(generation) && isOverlapState(state) && finite(percent) && percent >= 0 && percent <= 100 && isCount(levelsDone) && isCount(levelsTotal);
}

/** 読み取りプロセスの知らせの表のほかの値の形(§74.3.2)。表は parseOverlapTableView で別に確かめる。届いた値は形が分からないので unknown で受ける。 */
export function isReaderOverlapProgress(v: unknown): v is Omit<ReaderOverlapMessage, 't' | 'table'> {
  if (!isRecord(v)) return false;
  const { generation, state, percent, levelsDone, levelsTotal } = v;
  return isCount(generation) && isOverlapState(state) && finite(percent) && percent >= 0 && percent <= 100 && isCount(levelsDone) && isCount(levelsTotal);
}

function parseFloor(v: unknown): OverlapFloor | null {
  if (!isRecord(v) || !height(v['zMin']) || !height(v['zMax']) || !Array.isArray(v['polygon'])) return null;
  const polygon: (readonly [number, number])[] = [];
  for (const p of v['polygon'] as unknown[]) {
    if (!Array.isArray(p) || p.length !== 2 || !finite(p[0]) || !finite(p[1])) return null;
    polygon.push([p[0], p[1]]);
  }
  return { zMin: v['zMin'], zMax: v['zMax'], polygon };
}

function parseGrid(v: unknown): OverlapGrid | null {
  if (!isRecord(v)) return null;
  const { origin, interval, dims, floors } = v;
  if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(finite)) return null;
  if (!finite(interval) || interval <= 0) return null;
  if (!Array.isArray(dims) || dims.length !== 3 || !dims.every((d) => isCount(d) && d >= 1)) return null;
  const [nx, ny, nz] = dims as [number, number, number];
  if (nx * ny * nz > OVERLAP_MAX_CELLS) return null;
  const [ox, oy, oz] = origin as [number, number, number];
  const grid: OverlapGrid = { origin: [ox, oy, oz], interval, dims: [nx, ny, nz] };
  if (floors === undefined) return grid;
  if (!Array.isArray(floors)) return null;
  // 四角柱の格子の z の番号は階の位置なので、階の数は dims[2] と同じ。
  if (floors.length !== nz) return null;
  const parsed = floors.map(parseFloor);
  if (parsed.some((f) => f === null)) return null;
  return { ...grid, floors: parsed as OverlapFloor[] };
}

/**
 * 番号の集合のキーの表の形(§74.3.2): 長さは 16 以上の 2 のべき乗で OVERLAP_TABLE_MAX_SLOTS 以下、入っている数(0 でない枠)は size と同じで長さの半分以下。
 * 入っている数を数えるのは、空きの無い表を引くと探索が終わらないため(size の値だけを信じない)。
 */
function keysFit(keys: unknown, size: unknown): keys is Uint32Array {
  if (!(keys instanceof Uint32Array) || !isCount(size)) return false;
  const n = keys.length;
  if (n < 16 || n > OVERLAP_TABLE_MAX_SLOTS || (n & (n - 1)) !== 0 || size > n / 2) return false;
  let used = 0;
  for (let i = 0; i < n; i++) if (keys[i] !== 0) used++;
  return used === size;
}

function parseWire(v: unknown): WinnerTableWire | null {
  if (!isRecord(v)) return null;
  const { keys, values, heights, size, survivors } = v;
  if (!keysFit(keys, size)) return null;
  if (!(values instanceof Uint8Array) || values.length !== keys.length) return null;
  if (!(heights instanceof Uint32Array) || heights.length !== keys.length) return null;
  if (!Array.isArray(survivors)) return null;
  const kept: { position: number; keys: Uint32Array; size: number }[] = [];
  for (const s of survivors as unknown[]) {
    if (!isRecord(s) || !isCount(s['position']) || !keysFit(s['keys'], s['size'])) return null;
    kept.push({ position: s['position'], keys: s['keys'], size: s['size'] as number });
  }
  return { keys, values, heights, size: size as number, survivors: kept };
}

/**
 * 読み取りプロセスから届いた表の形を確かめる(§74.3.2)。格子の値が有限・interval > 0・dims が 1 以上の整数で積が OVERLAP_MAX_CELLS 以下・floors の形と数(dims[2])、
 * 配列の型と長さ、keys の長さと入っている数(survivors の keys も同じ決まり)。合わなければ null。知らない項目は落とした写しを返す(配列は写さない)。
 */
export function parseOverlapTableView(v: unknown): OverlapTableView | null {
  if (!isRecord(v) || !isCount(v['generation'])) return null;
  const grid = parseGrid(v['grid']);
  if (grid === null) return null;
  const table = parseWire(v['table']);
  if (table === null) return null;
  return { generation: v['generation'], grid, table };
}
