// 計測の種類・保存と IPC の形・上限と検証、1 サイトの列への書き・消し(詳細設計 §13.2・§13.3・§13.4)。main と renderer が同じ関数を使う。
// shared は Node も electron も import しない。
import { type Result, err, ok } from './result.ts';

/** 種類(機能設計 §12.5)。IVION の 13 種をキーの順に並べ、後ろに IVION に無い 4 種(角度・方位角・断面・3 点の円)を置く。並びは種類のボタンの順。 */
export const MEASURE_KINDS = [
  'distanceFree',
  'distanceHorizontal',
  'distanceVertical',
  'areaFree',
  'areaHorizontal',
  'areaVertical',
  'rectangleHorizontal',
  'rectangleVertical',
  'orthogonal',
  'circleHorizontal',
  'circleVertical',
  'point',
  'polyline',
  'angle',
  'azimuth',
  'section',
  'circle',
] as const;
export type MeasureKind = (typeof MEASURE_KINDS)[number];

/** IVION の種類(キーを割り当てる)。後ろの 4 種は IVION に無い。 */
export const IVION_MEASURE_KINDS: readonly MeasureKind[] = MEASURE_KINDS.slice(0, 13);

/** 前の版で保存した種類の読み替え(詳細設計 §13.16.1)。距離(2〜200 点)はポリライン、高さは直交、面積は多角形(自由)にする。 */
export const LEGACY_MEASURE_KINDS: Readonly<Record<string, MeasureKind>> = { distance: 'polyline', height: 'orthogonal', area: 'areaFree' };

/** 形の組(値・描き方・書き出しの分け方。詳細設計 §13.16.1)。disc は中心と円周の 1 点で決める円。 */
export type MeasureShape = 'point' | 'distance' | 'polyline' | 'orthogonal' | 'angle' | 'area' | 'rectangle' | 'circle' | 'disc' | 'azimuth' | 'section';

export function shapeOf(kind: MeasureKind): MeasureShape {
  switch (kind) {
    case 'distanceFree':
    case 'distanceHorizontal':
    case 'distanceVertical':
      return 'distance';
    case 'areaFree':
    case 'areaHorizontal':
    case 'areaVertical':
      return 'area';
    case 'rectangleHorizontal':
    case 'rectangleVertical':
      return 'rectangle';
    case 'circleHorizontal':
    case 'circleVertical':
      return 'disc';
    default:
      return kind;
  }
}

/** 点を置く面(機能設計 §12.16.1)。horizontal は 1 点目の高さの水平面、vertical は種類ごとの鉛直の線か面。 */
export type MeasurePlane = 'free' | 'horizontal' | 'vertical';

export function planeOf(kind: MeasureKind): MeasurePlane {
  switch (kind) {
    case 'distanceHorizontal':
    case 'areaHorizontal':
    case 'rectangleHorizontal':
    case 'circleHorizontal':
      return 'horizontal';
    case 'distanceVertical':
    case 'areaVertical':
    case 'rectangleVertical':
    case 'circleVertical':
      return 'vertical';
    default:
      return 'free';
  }
}

/** サイト座標(m)の 1 点。 */
export type MeasurePoint = readonly [number, number, number];

/** 1 件の計測(詳細設計 §13.2)。値は持たず、点からいつも求め直す。 */
export interface Measurement {
  /** レンダラが crypto.randomUUID() で発番する。 */
  readonly id: string;
  readonly kind: MeasureKind;
  /** 1〜100 字(コードポイントで数える)。 */
  readonly name: string;
  readonly visible: boolean;
  readonly points: readonly MeasurePoint[];
  /** section だけ。帯の全幅(m)。 */
  readonly width?: number;
  /** 作った時刻(UNIX ミリ秒の整数)。 */
  readonly createdAt: number;
  /** 線の色(`#rrggbb` の小文字。無ければ既定の橙。機能設計 §12.18.3)。 */
  readonly color?: string;
  /** 説明(1〜1,000 字。無ければ説明なし。機能設計 §12.18.4)。 */
  readonly note?: string;
  /** フォルダの名前(1〜100 字。無ければフォルダに入れない。機能設計 §12.18.4)。 */
  readonly folder?: string;
}

/** 上限(詳細設計 §13.11)。 */
export const MEASURE_LIMITS = {
  perSite: 1000,
  maxPoints: 200,
  nameLength: 100,
  /** 説明の字数の上限(コードポイント)。 */
  noteLength: 1000,
  /** フォルダの名前の字数の上限(コードポイント)。 */
  folderLength: 100,
  /** id の字数の上限(UUID は 36 字)。 */
  idLength: 64,
  fileBytes: 32 * 1024 * 1024,
  /** 座標の絶対値の上限(m)。 */
  coordinate: 1e8,
  sectionWidth: { min: 0.05, max: 50, default: 0.5 },
} as const;

/** 種類ごとの点の数の範囲(機能設計 §12.5)。 */
export function pointCountRange(kind: MeasureKind): { readonly min: number; readonly max: number } {
  switch (shapeOf(kind)) {
    case 'point':
      return { min: 1, max: 1 };
    case 'polyline':
      return { min: 2, max: MEASURE_LIMITS.maxPoints };
    case 'area':
      return { min: 3, max: MEASURE_LIMITS.maxPoints };
    case 'angle':
    case 'circle':
    case 'rectangle':
      return { min: 3, max: 3 };
    default:
      return { min: 2, max: 2 };
  }
}

/** measure:list の値。 */
export interface MeasureList {
  readonly measurements: readonly Measurement[];
  /** ファイルを読めず、空の列で始めた(読んだ後の最初の 1 回だけ真)。 */
  readonly loadFailed: boolean;
}

/** measure:put の値。saved が偽でも成功(メモリの値は新しい。§13.4)。 */
export interface MeasurePutResult {
  readonly measurement: Measurement;
  readonly saved: boolean;
}

/** measure:remove の値。 */
export interface MeasureRemoveResult {
  readonly saved: boolean;
}

/** 計測の桁(小数の桁数。詳細設計 §13.3.2)。 */
export interface MeasureDigits {
  readonly length: number;
  readonly area: number;
  readonly angle: number;
}

export const MEASURE_DIGITS_LIMITS = {
  length: { min: 1, max: 4, default: 3 },
  area: { min: 1, max: 3, default: 2 },
  angle: { min: 0, max: 2, default: 1 },
} as const;

export const DEFAULT_MEASURE_DIGITS: MeasureDigits = { length: 3, area: 2, angle: 1 };

export const isMeasureDigit = (key: keyof MeasureDigits, v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= MEASURE_DIGITS_LIMITS[key].min && v <= MEASURE_DIGITS_LIMITS[key].max;

/** 計測の単位系(詳細設計 §13.19.1)。メートル法は m・m²、ヤード・ポンド法は ft・ft²。角度は両方とも °。 */
export const MEASURE_UNITS = ['metric', 'imperial'] as const;
export type MeasureUnits = (typeof MEASURE_UNITS)[number];
export const DEFAULT_MEASURE_UNITS: MeasureUnits = 'metric';
export const isMeasureUnits = (v: unknown): v is MeasureUnits => typeof v === 'string' && (MEASURE_UNITS as readonly string[]).includes(v);

/** 計測の座標系(詳細設計 §13.22.4)。site はサイト座標、geo は地理座標(WGS 84 の経度・緯度と高さ)。 */
export const MEASURE_COORDS = ['site', 'geo'] as const;
export type MeasureCoords = (typeof MEASURE_COORDS)[number];
export const DEFAULT_MEASURE_COORDS: MeasureCoords = 'site';
export const isMeasureCoords = (v: unknown): v is MeasureCoords => typeof v === 'string' && (MEASURE_COORDS as readonly string[]).includes(v);

/** サイト座標を地理座標(経度°・緯度°・高さ m)へ写す。求められなければ null(詳細設計 §13.22.3)。 */
export type ToGeo = (p: readonly [number, number, number]) => readonly [number, number, number] | null;

/** 値の文字列の決め方: 桁と単位系(単位系を省けばメートル法)。geo があれば座標を地理座標で出す(詳細設計 §13.22.4)。 */
export interface MeasureFormat extends MeasureDigits {
  readonly units?: MeasureUnits;
  readonly geo?: ToGeo;
}

/** 計測の表示の設定(機能設計 §12.18.5)。names は名前、segments は区間の長さ、cursor はカーソルの座標、magnifier は拡大鏡、plane は補助平面。 */
export interface MeasureDisplay {
  readonly names: boolean;
  readonly segments: boolean;
  readonly cursor: boolean;
  readonly magnifier: boolean;
  readonly plane: boolean;
}

export const MEASURE_DISPLAY_KEYS = ['names', 'segments', 'cursor', 'magnifier', 'plane'] as const satisfies readonly (keyof MeasureDisplay)[];

/** 既定は今までの見え方(名前・カーソルの座標・補助平面は出さず、区間の長さと拡大鏡は出す)。 */
export const DEFAULT_MEASURE_DISPLAY: MeasureDisplay = { names: false, segments: true, cursor: false, magnifier: true, plane: false };

/** 表示の設定の値を確かめる(5 つの真偽値だけ。足りない・知らないキーは null)。 */
export function parseMeasureDisplay(v: unknown): MeasureDisplay | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== MEASURE_DISPLAY_KEYS.length || !MEASURE_DISPLAY_KEYS.every((k) => typeof o[k] === 'boolean')) return null;
  return { names: o['names'] as boolean, segments: o['segments'] as boolean, cursor: o['cursor'] as boolean, magnifier: o['magnifier'] as boolean, plane: o['plane'] as boolean };
}

/** 名前の字数(コードポイント)。 */
export const nameLength = (name: string): number => Array.from(name).length;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const KEYS = new Set(['id', 'kind', 'name', 'visible', 'points', 'width', 'createdAt', 'color', 'note', 'folder']);

/** 線の色の形(`#rrggbb` の小文字)。 */
export const isMeasureColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/.test(v);

/** 色・説明・フォルダ(省いてよい項目)を確かめる。形が合わなければ null、無い項目は返さない。 */
function parseExtras(v: Record<string, unknown>): { color?: string; note?: string; folder?: string } | null {
  const out: { color?: string; note?: string; folder?: string } = {};
  const { color, note, folder } = v;
  if (color !== undefined) {
    if (!isMeasureColor(color)) return null;
    out.color = color;
  }
  if (note !== undefined) {
    if (typeof note !== 'string' || note === '' || nameLength(note) > MEASURE_LIMITS.noteLength) return null;
    out.note = note;
  }
  if (folder !== undefined) {
    if (typeof folder !== 'string' || folder === '' || folder.trim() !== folder || nameLength(folder) > MEASURE_LIMITS.folderLength) return null;
    out.folder = folder;
  }
  return out;
}

function parsePoint(v: unknown): MeasurePoint | null {
  if (!Array.isArray(v) || v.length !== 3) return null;
  for (const c of v) if (typeof c !== 'number' || !Number.isFinite(c) || Math.abs(c) > MEASURE_LIMITS.coordinate) return null;
  return [v[0] as number, v[1] as number, v[2] as number];
}

/** 種類の文字列を今の種類へ(前の版の種類は読み替える)。知らない文字列は null。 */
export function parseMeasureKind(v: unknown): MeasureKind | null {
  if ((MEASURE_KINDS as readonly unknown[]).includes(v)) return v as MeasureKind;
  return typeof v === 'string' && Object.hasOwn(LEGACY_MEASURE_KINDS, v) ? LEGACY_MEASURE_KINDS[v]! : null;
}

/** 計測 1 件の検証。形・種類・種類ごとの点の数・有限の数・名前の長さ・帯の幅の範囲・色・説明・フォルダの形が合わなければ null。知らないキーも拒む。前の版の種類は読み替える。 */
export function parseMeasurement(v: unknown): Measurement | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => !KEYS.has(k))) return null;
  const { id, kind, name, visible, points, width, createdAt } = v;
  if (typeof id !== 'string' || id === '' || id.length > MEASURE_LIMITS.idLength) return null;
  const k = parseMeasureKind(kind);
  if (k === null) return null;
  if (typeof name !== 'string' || name === '' || nameLength(name) > MEASURE_LIMITS.nameLength) return null;
  if (typeof visible !== 'boolean') return null;
  if (typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt) || createdAt < 0) return null;
  if (!Array.isArray(points)) return null;
  const range = pointCountRange(k);
  if (points.length < range.min || points.length > range.max) return null;
  const parsed: MeasurePoint[] = [];
  for (const p of points) {
    const q = parsePoint(p);
    if (q === null) return null;
    parsed.push(q);
  }
  const extras = parseExtras(v);
  if (extras === null) return null;
  if (k === 'section') {
    if (typeof width !== 'number' || !Number.isFinite(width) || width < MEASURE_LIMITS.sectionWidth.min || width > MEASURE_LIMITS.sectionWidth.max) return null;
    return { id, kind: k, name, visible, points: parsed, width, createdAt, ...extras };
  }
  if (width !== undefined) return null;
  return { id, kind: k, name, visible, points: parsed, createdAt, ...extras };
}

/** 読んだ列を確かめる: 形の合わない行と重なる id の後ろの行を捨て、上限を超える分は後ろを捨てる(§13.3.1)。 */
export function sanitizeMeasurements(rows: readonly unknown[]): Measurement[] {
  const out: Measurement[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (out.length >= MEASURE_LIMITS.perSite) break;
    const m = parseMeasurement(row);
    if (m === null || seen.has(m.id)) continue;
    seen.add(m.id);
    out.push(m);
  }
  return out;
}

/** 書き: 同じ id を置き換え、無ければ末尾へ足す。新しい id で上限を超えるなら invalidArgument。元の列は書き換えない。 */
export function putMeasurement(list: readonly Measurement[], m: Measurement): Result<Measurement[]> {
  const i = list.findIndex((x) => x.id === m.id);
  if (i >= 0) {
    const next = [...list];
    next[i] = m;
    return ok(next);
  }
  if (list.length >= MEASURE_LIMITS.perSite) return err('invalidArgument');
  return ok([...list, m]);
}

/** 消す。その id が無ければ invalidArgument。 */
export function removeMeasurement(list: readonly Measurement[], id: string): Result<Measurement[]> {
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return err('invalidArgument');
  return ok([...list.slice(0, i), ...list.slice(i + 1)]);
}
