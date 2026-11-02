// 点群の表示の設定(機能設計 §2.10・詳細設計 §4.22・§4.48)。点の色の選び方・点の大きさ(固定 / アダプティブの別と固定の px)・エッジの強調・上限・点群の品質(§4.63)・マーカーの遮蔽(§4.68)。起動ごとに既定へ戻す(保存しない)。
import { signal, type WritableSignal } from '@angular/core';
import type { BundleSummary } from '../../shared/summary.ts';

/** 点の色の選び方(カラー = 点群の色、データセットの色 = データセットごとの単色。詳細設計 §4.48)。 */
export const POINT_COLOR_MODES = ['rgb', 'dataset'] as const;
export type PointColorMode = (typeof POINT_COLOR_MODES)[number];
export const POINT_COLOR_MODE_DEFAULT: PointColorMode = 'rgb';
/** 点の大きさの別(固定 = 画面の px、減衰 = 実寸を画面へ投影した px)。 */
export const POINT_SIZE_MODES = ['fixed', 'attenuated'] as const;
export type PointSizeMode = (typeof POINT_SIZE_MODES)[number];
export const POINT_SIZE_MODE_DEFAULT: PointSizeMode = 'attenuated';
export const POINT_SIZE_OPTIONS = [1, 2, 3, 4, 5] as const;
export const POINT_SIZE_DEFAULT = 2;
/** 点の透明度(%)の範囲と刻み。0 が不透明で、0 より大きいと X-RAY の見え方になる。 */
export const POINT_TRANSPARENCY = { min: 0, max: 95, step: 5 } as const;
/** エッジの強調(Eye-Dome Lighting)の既定(遅い PC があるので OFF。詳細設計 §4.43)。 */
export const EDL_DEFAULT = false;
/** 点群表示のロケーションマーカーの遮蔽(有り = 点と深度を比べる、無し = 点群の手前に描く。詳細設計 §4.68)。 */
export const MARKER_OCCLUSION_MODES = ['occluded', 'unoccluded'] as const;
export type MarkerOcclusion = (typeof MARKER_OCCLUSION_MODES)[number];
export const MARKER_OCCLUSION_DEFAULT: MarkerOcclusion = 'occluded';
/** 表示点数の上限の選び口(既定は IVION の Balanced の 800 万点。機能設計 §4.11)。 */
export const BUDGET_OPTIONS = [2_000_000, 4_000_000, 8_000_000, 16_000_000, 24_000_000, 40_000_000, 60_000_000, 100_000_000] as const;
export const BUDGET_DEFAULT = 8_000_000;

/** 点群の品質の preset(IVION 12.1.6 と同じ値。機能設計 §2.10.10)。最小ノードサイズは preset では変わらない。 */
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

/** 調整できる値の範囲と刻み。 */
export interface QualityValueRange {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}
export const CLOUD_RANGE: QualityValueRange = { min: 20, max: 1000, step: 1 };
export const CLOUD_DEPTH: QualityValueRange = { min: 0, max: 12, step: 1 };
export const CLOUD_MIN_NODE_PIXELS: QualityValueRange = { min: 0, max: 1000, step: 10 };
/** 最小ノードサイズの既定(px)。 */
export const MIN_NODE_PIXELS_DEFAULT = 50;

/** 値を範囲の端と近い刻みへ丸める(数でなければ null)。 */
export function normalizeQualityValue(value: number, range: QualityValueRange): number | null {
  if (!Number.isFinite(value)) return null;
  const clamped = Math.min(range.max, Math.max(range.min, value));
  return Math.min(range.max, range.min + Math.round((clamped - range.min) / range.step) * range.step);
}

/** 入力の文字列 → 丸めた値(空・数でなければ null。be-strength-input の parse)。 */
export function parseQualityValue(text: string, range: QualityValueRange): number | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : normalizeQualityValue(Number(trimmed), range);
}

/** 上限の選び口の表示: 1 億の倍数は億の単位(1 億点)、ほかは万の単位を桁区切りで(1,600 万点)。 */
export function budgetLabel(budget: number): { readonly key: 'cloud.budgetOption' | 'cloud.budgetOptionOku'; readonly count: string } {
  return budget % 100_000_000 === 0
    ? { key: 'cloud.budgetOptionOku', count: (budget / 100_000_000).toLocaleString('ja-JP') }
    : { key: 'cloud.budgetOption', count: (budget / 10_000).toLocaleString('ja-JP') };
}

/** GPU のメモリが足りないときに下げる先: 今の値より小さい選び口のうち最も大きいもの(無ければ null。機能設計 §4.11)。 */
export function lowerBudget(budget: number): number | null {
  let next: number | null = null;
  for (const b of BUDGET_OPTIONS) if (b < budget && (next === null || b > next)) next = b;
  return next;
}

export class CloudSettings {
  readonly pointColorModes = POINT_COLOR_MODES;
  /** 点の色の選び方。 */
  readonly colorMode = signal<PointColorMode>(POINT_COLOR_MODE_DEFAULT);
  readonly pointSizeModes = POINT_SIZE_MODES;
  readonly pointSizeOptions = POINT_SIZE_OPTIONS;
  /** 点の大きさの別。 */
  readonly sizeMode = signal<PointSizeMode>(POINT_SIZE_MODE_DEFAULT);
  readonly budgetOptions = BUDGET_OPTIONS;
  /** 固定の px。 */
  readonly pointSize = signal<number>(POINT_SIZE_DEFAULT);
  /** 点の透明度(%)。 */
  readonly pointTransparency = signal<number>(POINT_TRANSPARENCY.min);
  readonly budget = signal<number>(BUDGET_DEFAULT);
  readonly qualityPresetIds = CLOUD_QUALITY_PRESET_IDS;
  /** preset の状態。 */
  readonly qualityPreset = signal<CloudQualityState>(CLOUD_QUALITY_PRESET_DEFAULT);
  /** 範囲(m)。 */
  readonly range = signal<number>(CLOUD_QUALITY_PRESETS[CLOUD_QUALITY_PRESET_DEFAULT].range);
  /** 詳細度(描く段の上限。根が 0)。 */
  readonly maxDepth = signal<number>(CLOUD_QUALITY_PRESETS[CLOUD_QUALITY_PRESET_DEFAULT].maxDepth);
  /** 最小ノードサイズ(px)。 */
  readonly minNodePixels = signal<number>(MIN_NODE_PIXELS_DEFAULT);
  /** エッジの強調を掛けるか。 */
  readonly edl = signal<boolean>(EDL_DEFAULT);
  readonly markerOcclusionModes = MARKER_OCCLUSION_MODES;
  /** 点群表示のマーカーの遮蔽。 */
  readonly markerOcclusion = signal<MarkerOcclusion>(MARKER_OCCLUSION_DEFAULT);
  /** 描いている点数。 */
  readonly drawn = signal(0);
  /** 読み込み中のノード数。 */
  readonly loading = signal(0);
  /** 準備の済んだデータセット数 / 全数。 */
  readonly prepared = signal<{ done: number; total: number } | null>(null);
  /**
   * データセットごとの点群の準備の結果(データセットの位置 → ready か failed。詳細設計 §4.75.8)。
   * summary を含めるのは、effect の順序によらず前の入力の結果を新しい要約へ当てないため。
   */
  readonly cloudStates = signal<{ readonly summary: BundleSummary; readonly states: ReadonlyMap<number, 'ready' | 'failed'> } | null>(null);
  /** GPU のメモリが足りないので下げた上限(null は知らせ無し)。 */
  readonly gpuLowered = signal<number | null>(null);
  /** 点群を描けない理由(文言)。 */
  readonly unavailable = signal<string | null>(null);

  setColorMode(mode: string): void {
    if ((POINT_COLOR_MODES as readonly string[]).includes(mode)) this.colorMode.set(mode as PointColorMode);
  }

  setSizeMode(mode: string): void {
    if ((POINT_SIZE_MODES as readonly string[]).includes(mode)) this.sizeMode.set(mode as PointSizeMode);
  }

  setPointSize(size: number): void {
    if ((POINT_SIZE_OPTIONS as readonly number[]).includes(size)) this.pointSize.set(size);
  }

  setPointTransparency(percent: number): void {
    if (Number.isFinite(percent)) this.pointTransparency.set(Math.min(POINT_TRANSPARENCY.max, Math.max(POINT_TRANSPARENCY.min, percent)));
  }

  setEdl(on: boolean): void {
    this.edl.set(on);
  }

  setMarkerOcclusion(mode: string): void {
    if ((MARKER_OCCLUSION_MODES as readonly string[]).includes(mode)) this.markerOcclusion.set(mode as MarkerOcclusion);
  }

  setBudget(budget: number): void {
    if (!(BUDGET_OPTIONS as readonly number[]).includes(budget)) return;
    if (budget !== this.budget()) this.qualityPreset.set('custom');
    this.budget.set(budget);
    this.gpuLowered.set(null);
  }

  /** preset を当てる(範囲・詳細度・上限を動かす。最小ノードサイズは変えない)。 */
  setPreset(id: string): void {
    if (!(CLOUD_QUALITY_PRESET_IDS as readonly string[]).includes(id)) return;
    const preset = CLOUD_QUALITY_PRESETS[id as CloudQualityPreset];
    this.range.set(preset.range);
    this.maxDepth.set(preset.maxDepth);
    this.budget.set(preset.budget);
    this.qualityPreset.set(id as CloudQualityPreset);
    this.gpuLowered.set(null);
  }

  setRange(value: number): void {
    this.#setQualityValue(this.range, value, CLOUD_RANGE);
  }

  setMaxDepth(value: number): void {
    this.#setQualityValue(this.maxDepth, value, CLOUD_DEPTH);
  }

  setMinNodePixels(value: number): void {
    this.#setQualityValue(this.minNodePixels, value, CLOUD_MIN_NODE_PIXELS);
  }

  /** 丸めた値が今と違うときだけ書き、preset を外す(同じ値の確定では外さない)。 */
  #setQualityValue(target: WritableSignal<number>, value: number, range: QualityValueRange): void {
    const next = normalizeQualityValue(value, range);
    if (next === null || next === target()) return;
    target.set(next);
    this.qualityPreset.set('custom');
  }

  /** GPU のメモリが足りない: 上限を 1 段下げて知らせを出す。下げられなければ何もせず false。 */
  lowerForGpu(): boolean {
    const next = lowerBudget(this.budget());
    if (next === null) return false;
    this.budget.set(next);
    this.gpuLowered.set(next);
    this.qualityPreset.set('custom');
    return true;
  }
}
