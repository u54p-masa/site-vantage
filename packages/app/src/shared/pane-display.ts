// ペインごとの点群の表示設定(機能設計 §47.2・§58.14、詳細設計 §47.6・§58.16)。main と renderer の両方が読む。
// bridge-api.ts と center-layout.ts がここの値を import するので、ここは cloud-display.ts 以外を import しない。
// ロケーションマーカーの遮蔽(markerOcclusion)と上限(pointBudget)も 2026-11-07 にペインごとへ移した(全ペイン共通の項目は無い)。点群表示のプリセット(DISPLAY_PRESETS)もここに置く。
import { type CloudQualitySettings, DEFAULT_CLOUD_QUALITY, EDL_DEFAULT, POINT_COLOR_MODE_DEFAULT, POINT_TRANSPARENCY, type PointColorMode, isPointColorMode, isPointTransparency, parseCloudQualityPatch, readCloudQuality } from './cloud-display.ts';

/** 点の大きさの方式(既定は減衰)。 */
export type PointSizeModeSetting = 'fixed' | 'attenuated';
export const POINT_SIZE_MODES: readonly PointSizeModeSetting[] = ['fixed', 'attenuated'];
/** 点の大きさ(px)の範囲と既定(機能設計 §2.6)。 */
export const POINT_SIZE_LIMIT = { min: 1, max: 5, default: 2 } as const;
/** 減衰の大きさ(IVION の Attenuated の選択欄と既定にそろえる。詳細設計 §12.13)。 */
export const ATTENUATED_POINT_SIZE_LIMIT = { min: 0.01, max: 1, step: 0.01, default: 0.7 } as const;
/** 3D 表示の背景色の既定(詳細設計 §12.14)。 */
export const DEFAULT_BACKGROUND = '#000000';
/** 描く点の数の上限の選択肢と既定(機能設計 §2.6。bridge-api.ts の SETTINGS_LIMITS.pointBudget と同じ値。2026-11-07 にペインごとにした)。 */
export const POINT_BUDGET_OPTIONS: readonly number[] = [2_000_000, 4_000_000, 8_000_000, 16_000_000, 24_000_000, 40_000_000, 60_000_000, 100_000_000];
export const POINT_BUDGET_DEFAULT = 8_000_000;
export const isPointBudget = (v: unknown): v is number => POINT_BUDGET_OPTIONS.includes(v as number);
/** 今の上限の 1 段下(無ければ null。GPU のメモリ不足の段下げ。詳細設計 §47.3)。 */
export function lowerPointBudget(budget: number): number | null {
  const lower = POINT_BUDGET_OPTIONS.filter((b) => b < budget);
  return lower.length === 0 ? null : lower[lower.length - 1]!;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 点の大きさは 1〜5 の整数(機能設計 §2.6)。 */
export const isPointSize = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= POINT_SIZE_LIMIT.min && v <= POINT_SIZE_LIMIT.max;
/** 減衰の大きさ: 0.01〜1 の 0.01 刻み(浮動小数の誤差は 1e-9 まで許す)。 */
export const isAttenuatedPointSize = (v: unknown): v is number => {
  const { min, max, step } = ATTENUATED_POINT_SIZE_LIMIT;
  return finite(v) && v >= min - 1e-9 && v <= max + 1e-9 && Math.abs(v / step - Math.round(v / step)) < 1e-6;
};
export const isPointSizeMode = (v: unknown): v is PointSizeModeSetting => v === 'fixed' || v === 'attenuated';
/** 背景色: # と 16 進 6 桁の英小文字。 */
export const isBackground = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/.test(v);
/** 表示クオリティの 4 項目がそろって正しいか(知らないキーは不可)。 */
export function isCloudQuality(v: unknown): v is CloudQualitySettings {
  const p = parseCloudQualityPatch(v);
  return p !== null && (['preset', 'range', 'maxDepth', 'minNodePixels'] as const).every((k) => p[k] !== undefined);
}

/** ペインごとの表示設定(キーは AppSettings の同じ名前の項目と同じ型。プライマリは AppSettings の値をそのまま使う)。 */
export interface PaneDisplay {
  readonly pointColorMode: PointColorMode;
  readonly edl: boolean;
  readonly pointSize: number;
  readonly pointSizeMode: PointSizeModeSetting;
  readonly attenuatedPointSize: number;
  readonly pointTransparency: number;
  readonly background: string;
  readonly cloudQuality: CloudQualitySettings;
  /** ロケーションマーカーを点群の深度で隠す(機能設計 §20.5.12。副ペインは詳細設計 §58.7)。 */
  readonly markerOcclusion: boolean;
  /** 描く点の数の上限(そのペインのカメラの分。詳細設計 §47.6)。 */
  readonly pointBudget: number;
}
export const PANE_DISPLAY_KEYS = ['pointColorMode', 'edl', 'pointSize', 'pointSizeMode', 'attenuatedPointSize', 'pointTransparency', 'background', 'cloudQuality', 'markerOcclusion', 'pointBudget'] as const;
/** 変更(cloudQuality は項目ごと)。AppSettings の変更(SettingsPatch)と同じ形。 */
export type PaneDisplayPatch = Partial<Omit<PaneDisplay, 'cloudQuality'>> & { readonly cloudQuality?: Partial<CloudQualitySettings> };

export const DEFAULT_PANE_DISPLAY: PaneDisplay = {
  pointColorMode: POINT_COLOR_MODE_DEFAULT,
  edl: EDL_DEFAULT,
  pointSize: POINT_SIZE_LIMIT.default,
  pointSizeMode: 'attenuated',
  attenuatedPointSize: ATTENUATED_POINT_SIZE_LIMIT.default,
  pointTransparency: POINT_TRANSPARENCY.default,
  background: DEFAULT_BACKGROUND,
  cloudQuality: DEFAULT_CLOUD_QUALITY,
  markerOcclusion: false,
  pointBudget: POINT_BUDGET_DEFAULT,
};

const CHECK: { readonly [K in keyof PaneDisplay]: (v: unknown) => v is PaneDisplay[K] } = {
  pointColorMode: isPointColorMode,
  edl: (v): v is boolean => typeof v === 'boolean',
  pointSize: isPointSize,
  pointSizeMode: isPointSizeMode,
  attenuatedPointSize: isAttenuatedPointSize,
  pointTransparency: isPointTransparency,
  background: isBackground,
  cloudQuality: isCloudQuality,
  markerOcclusion: (v): v is boolean => typeof v === 'boolean',
  pointBudget: isPointBudget,
};

/** 厳しい検証(settings:update の center の中)。10 項目がそろって正しく、知らないキーが無い。 */
export function isPaneDisplay(v: unknown): v is PaneDisplay {
  return isRecord(v) && Object.keys(v).length === PANE_DISPLAY_KEYS.length && PANE_DISPLAY_KEYS.every((k) => k in v && CHECK[k](v[k]));
}

/** 寛容な読み(設定のファイル)。欠けた・不正な項目は fb の値(cloudQuality は項目ごとに既定で埋める)。 */
export function readPaneDisplay(v: unknown, fb: PaneDisplay = DEFAULT_PANE_DISPLAY): PaneDisplay {
  const o = isRecord(v) ? v : {};
  const out: { -readonly [K in keyof PaneDisplay]: PaneDisplay[K] } = { ...fb };
  for (const k of PANE_DISPLAY_KEYS) {
    if (k === 'cloudQuality') {
      if (isRecord(o[k])) out.cloudQuality = readCloudQuality({ ...fb.cloudQuality, ...o[k] });
    } else if (CHECK[k](o[k])) (out as Record<string, unknown>)[k] = o[k];
  }
  return samePaneDisplay(out, fb) ? fb : out;
}

const sameQuality = (a: CloudQualitySettings, b: CloudQualitySettings): boolean => a === b || (a.preset === b.preset && a.range === b.range && a.maxDepth === b.maxDepth && a.minNodePixels === b.minNodePixels);
export const samePaneDisplay = (a: PaneDisplay, b: PaneDisplay): boolean => a === b || PANE_DISPLAY_KEYS.every((k) => (k === 'cloudQuality' ? sameQuality(a.cloudQuality, b.cloudQuality) : a[k] === b[k]));

/** 変更を重ねた新しい表示設定(同じ値なら d をそのまま返す)。 */
export function mergePaneDisplay(d: PaneDisplay, patch: PaneDisplayPatch): PaneDisplay {
  const { cloudQuality, ...rest } = patch;
  const next: PaneDisplay = { ...d, ...rest, cloudQuality: cloudQuality === undefined ? d.cloudQuality : { ...d.cloudQuality, ...cloudQuality } };
  return samePaneDisplay(next, d) ? d : next;
}

/** AppSettings(プライマリの表示設定)から 10 項目を取り出す。 */
export function paneDisplayOf(s: PaneDisplay): PaneDisplay {
  return { pointColorMode: s.pointColorMode, edl: s.edl, pointSize: s.pointSize, pointSizeMode: s.pointSizeMode, attenuatedPointSize: s.attenuatedPointSize, pointTransparency: s.pointTransparency, background: s.background, cloudQuality: s.cloudQuality, markerOcclusion: s.markerOcclusion, pointBudget: s.pointBudget };
}

/**
 * 点群表示のプリセット(機能設計 §47.2。2026-11-07 ユーザー指示)。点の色・透明度・点の大きさの方式と値をまとめて替える。
 * X-Ray の点の色は単色(mono)で、実際の色は背景の明るさで白か黒(cloud-display.ts の monoPointColor)。固定の点の大きさは 1〜5 px の整数なので X-Ray は 1 px。
 */
export const DISPLAY_PRESETS = {
  color: { pointColorMode: 'rgb', pointTransparency: 0, pointSizeMode: 'attenuated', attenuatedPointSize: 0.3 },
  dataset: { pointColorMode: 'dataset', pointTransparency: 0, pointSizeMode: 'attenuated', attenuatedPointSize: 0.3 },
  xray: { pointColorMode: 'mono', pointTransparency: 99, pointSizeMode: 'fixed', pointSize: 1 },
} as const satisfies Record<string, PaneDisplayPatch>;
export type DisplayPresetId = keyof typeof DISPLAY_PRESETS;
export const DISPLAY_PRESET_IDS = Object.keys(DISPLAY_PRESETS) as readonly DisplayPresetId[];

/** プリセットを選んだときの変更(知らない ID は null)。 */
export function displayPresetPatch(id: string): PaneDisplayPatch | null {
  return (DISPLAY_PRESET_IDS as readonly string[]).includes(id) ? DISPLAY_PRESETS[id as DisplayPresetId] : null;
}

/** 今の表示設定に一致するプリセット(そのプリセットが持つ項目が全部同じ値)。無ければ null(個別に変えた状態)。 */
export function matchingDisplayPreset(d: PaneDisplay): DisplayPresetId | null {
  const values = d as unknown as Record<string, unknown>;
  for (const id of DISPLAY_PRESET_IDS) {
    const p = DISPLAY_PRESETS[id] as Record<string, unknown>;
    if (Object.keys(p).every((k) => values[k] === p[k])) return id;
  }
  return null;
}
