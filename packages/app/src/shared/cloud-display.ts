// 点群の表示の設定(詳細設計 §47.2、機能設計 §47)。bundle-editor の cloud-settings.service.ts と dataset-style.ts の値・preset・丸めを移し、
// 設定ファイルの読み直しと settings:update の検証、区画の操作から送る変更を組む純関数を置く。DOM・WebGL を持たない(main とレンダラが共有する)。

/** 点の色の選び方(カラー = 点群の色、データセットの色 = データセットごとの単色、単色 = 全部を 1 色。単色は X-Ray のプリセットのため 2026-11-07 に足した)。 */
export const POINT_COLOR_MODES = ['rgb', 'dataset', 'mono'] as const;
export type PointColorMode = (typeof POINT_COLOR_MODES)[number];
export const POINT_COLOR_MODE_DEFAULT: PointColorMode = 'rgb';
/** 点の透明度(%)の範囲と刻みと既定。0 が不透明。上限 99 は 2026-11-06 の実物レビューの指示(それまで 0〜95 の 5 刻み)。 */
export const POINT_TRANSPARENCY = { min: 0, max: 99, step: 1, default: 0 } as const;
/** 点群の表示の投影(透視・平行投影。詳細設計 §53.10)と既定。 */
export const CLOUD_PROJECTIONS = ['perspective', 'ortho'] as const;
export type CloudProjection = (typeof CLOUD_PROJECTIONS)[number];
export const CLOUD_PROJECTION_DEFAULT: CloudProjection = 'perspective';
export const isCloudProjection = (v: unknown): v is CloudProjection => (CLOUD_PROJECTIONS as readonly unknown[]).includes(v);
/** エッジの強調の既定(遅い PC があるので切り)。 */
export const EDL_DEFAULT = false;

/** 表示クオリティの preset(IVION 12.1.6・bundle-editor と同じ値)。最小ノードサイズは preset では変わらない。 */
export const CLOUD_QUALITY_PRESETS = {
  highPerformance: { range: 75, maxDepth: 6, budget: 4_000_000 },
  balanced: { range: 150, maxDepth: 8, budget: 8_000_000 },
  highQuality: { range: 300, maxDepth: 12, budget: 40_000_000 },
  outdoor: { range: 1000, maxDepth: 6, budget: 8_000_000 },
} as const;
export type CloudQualityPreset = keyof typeof CLOUD_QUALITY_PRESETS;
/** preset の状態(custom は値を個別に変えた後の表示で、選べない)。 */
export type CloudQualityState = CloudQualityPreset | 'custom';
export const CLOUD_QUALITY_PRESET_IDS = Object.keys(CLOUD_QUALITY_PRESETS) as readonly CloudQualityPreset[];
export const CLOUD_QUALITY_PRESET_DEFAULT: CloudQualityPreset = 'balanced';

export interface QualityValueRange {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}
export const CLOUD_RANGE: QualityValueRange = { min: 20, max: 1000, step: 1 };
export const CLOUD_DEPTH: QualityValueRange = { min: 0, max: 12, step: 1 };
export const CLOUD_MIN_NODE_PIXELS: QualityValueRange = { min: 0, max: 1000, step: 10 };
export const MIN_NODE_PIXELS_DEFAULT = 50;

/** 表示クオリティの状態と値(上限は pointBudget に別に持つ)。 */
export interface CloudQualitySettings {
  readonly preset: CloudQualityState;
  /** 範囲(m)。一人称の透視の遠い面。 */
  readonly range: number;
  /** 詳細度(描く段の上限。根が 0)。 */
  readonly maxDepth: number;
  /** 最小ノードサイズ(px)。 */
  readonly minNodePixels: number;
}

export const DEFAULT_CLOUD_QUALITY: CloudQualitySettings = {
  preset: CLOUD_QUALITY_PRESET_DEFAULT,
  range: CLOUD_QUALITY_PRESETS[CLOUD_QUALITY_PRESET_DEFAULT].range,
  maxDepth: CLOUD_QUALITY_PRESETS[CLOUD_QUALITY_PRESET_DEFAULT].maxDepth,
  minNodePixels: MIN_NODE_PIXELS_DEFAULT,
};

const QUALITY_RANGES = { range: CLOUD_RANGE, maxDepth: CLOUD_DEPTH, minNodePixels: CLOUD_MIN_NODE_PIXELS } as const;
type QualityKey = keyof typeof QUALITY_RANGES;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 値を範囲の端と近い刻みへ丸める(数でなければ null)。 */
export function normalizeQualityValue(value: number, range: QualityValueRange): number | null {
  if (!Number.isFinite(value)) return null;
  const clamped = Math.min(range.max, Math.max(range.min, value));
  return Math.min(range.max, range.min + Math.round((clamped - range.min) / range.step) * range.step);
}

/** 入力の文字列 → 丸めた値(空・数でなければ null)。 */
export function parseQualityValue(text: string, range: QualityValueRange): number | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : normalizeQualityValue(Number(trimmed), range);
}

/** 範囲の中で刻みに合う値か。 */
export function isQualityValue(v: unknown, range: QualityValueRange): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= range.min && v <= range.max && Number.isInteger((v - range.min) / range.step);
}

export const isPointColorMode = (v: unknown): v is PointColorMode => (POINT_COLOR_MODES as readonly unknown[]).includes(v);
export const isPointTransparency = (v: unknown): v is number => isQualityValue(v, POINT_TRANSPARENCY);
export const isCloudQualityState = (v: unknown): v is CloudQualityState => v === 'custom' || (CLOUD_QUALITY_PRESET_IDS as readonly unknown[]).includes(v);

/** 設定ファイルの値を項目ごとに確かめる(不正・無い項目は既定)。 */
export function readCloudQuality(v: unknown): CloudQualitySettings {
  const o = isRecord(v) ? v : {};
  const d = DEFAULT_CLOUD_QUALITY;
  const pick = (key: QualityKey): number => (isQualityValue(o[key], QUALITY_RANGES[key]) ? (o[key] as number) : d[key]);
  return { preset: isCloudQualityState(o['preset']) ? o['preset'] : d.preset, range: pick('range'), maxDepth: pick('maxDepth'), minNodePixels: pick('minNodePixels') };
}

/** settings:update の cloudQuality(項目ごと。知らないキー・不正な値は null)。 */
export function parseCloudQualityPatch(v: unknown): Partial<CloudQualitySettings> | null {
  if (!isRecord(v)) return null;
  const out: { -readonly [K in keyof CloudQualitySettings]?: CloudQualitySettings[K] } = {};
  for (const [key, value] of Object.entries(v)) {
    if (key === 'preset') {
      if (!isCloudQualityState(value)) return null;
      out.preset = value;
    } else if (key === 'range' || key === 'maxDepth' || key === 'minNodePixels') {
      if (!isQualityValue(value, QUALITY_RANGES[key])) return null;
      out[key] = value;
    } else return null;
  }
  return out;
}

/** preset を選んだときの変更(範囲・詳細度・上限。最小ノードサイズは変えない)。知らない ID は null。 */
export function presetPatch(id: string): { readonly cloudQuality: Partial<CloudQualitySettings>; readonly pointBudget: number } | null {
  if (!(CLOUD_QUALITY_PRESET_IDS as readonly string[]).includes(id)) return null;
  const preset = CLOUD_QUALITY_PRESETS[id as CloudQualityPreset];
  return { cloudQuality: { preset: id as CloudQualityPreset, range: preset.range, maxDepth: preset.maxDepth }, pointBudget: preset.budget };
}

/** 範囲・詳細度・最小ノードサイズの 1 つを変えたときの変更(丸めた値が今と同じ・数でなければ null。違えばカスタム)。 */
export function qualityValuePatch(current: CloudQualitySettings, key: QualityKey, value: number): { readonly cloudQuality: Partial<CloudQualitySettings> } | null {
  const next = normalizeQualityValue(value, QUALITY_RANGES[key]);
  if (next === null || next === current[key]) return null;
  return { cloudQuality: { [key]: next, preset: 'custom' } };
}

/** 上限を替えたときの変更(今と違えばカスタムにする)。 */
export function budgetPatch(currentBudget: number, budget: number): { readonly pointBudget: number; readonly cloudQuality?: Partial<CloudQualitySettings> } {
  return budget === currentBudget ? { pointBudget: budget } : { pointBudget: budget, cloudQuality: { preset: 'custom' } };
}

/** 不透明度 = 1 − 透明度 ÷ 100。 */
export function pointOpacity(transparency: number): number {
  return 1 - transparency / 100;
}

/** 単色(X-Ray)の点の色: 背景が暗ければ白、明るければ黒(2026-11-07 ユーザー指示)。 */
export const MONO_POINT_COLORS = { onDark: '#ffffff', onLight: '#000000' } as const;

/** 背景色('#rrggbb')の相対輝度が 0.5 を超えれば黒、そうでなければ白。 */
export function monoPointColor(background: string): string {
  const [r, g, b] = datasetColorRgb(background);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? MONO_POINT_COLORS.onLight : MONO_POINT_COLORS.onDark;
}

/** データセットの色(bundle-editor の DEFAULT_DATASET_COLORS と同じ 10 色・同じ順)。 */
export const DEFAULT_DATASET_COLORS: readonly string[] = ['#56b4e9', '#d55e00', '#009e73', '#ffaabb', '#0072b2', '#f0e442', '#cc79a7', '#e69f00', '#44bb99', '#dddddd'];

/** 位置の色(10 で割った余りの色)。 */
export function datasetColorOf(position: number): string {
  const n = DEFAULT_DATASET_COLORS.length;
  return DEFAULT_DATASET_COLORS[((position % n) + n) % n]!;
}

/** データセットの並び(全部。状態を問わない)→ ID ごとの色。 */
export function datasetColorMap(ids: readonly number[]): Map<number, string> {
  return new Map(ids.map((id, i) => [id, datasetColorOf(i)]));
}

/** '#rrggbb' → 各成分 0〜1。 */
export function datasetColorRgb(hex: string): [number, number, number] {
  const v = Number.parseInt(hex.slice(1), 16);
  return [((v >> 16) & 0xff) / 255, ((v >> 8) & 0xff) / 255, (v & 0xff) / 255];
}
