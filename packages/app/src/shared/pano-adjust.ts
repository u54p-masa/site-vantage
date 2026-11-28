// パノラマの画質調整の値の形・既定値・つまみの定義と、設定(settings.json のキー panoAdjust)の検証・読み込みの正規化・部分の値の重ね方
// (詳細設計 §68.2・§68.3、機能設計 §68.4)。値の形・既定値・つまみの並び・範囲・対数目盛の写像は mmview2 の pano-adjust.model.ts(移植元 rvc-app2)の写しで、
// 数値を変えていない(要件 REQ-1044)。利用者ごとのブラウザへの保存(storageKeyFor・serializeSaved・parseSaved)は移さず、設定の 1 組に替えた。
// main(settings-store.ts)と renderer(settings.service.ts の mergeSettings・pano-adjust.service.ts・view/pano-adjust-math.ts)の両方が同じ関数で当てる。
// shared は Node も electron も import しない。

/** つまみの値(意図)。13 項目のうち画面のつまみに出るのは 8 つで、残りはプリセットが使う(移植元と同じ)。 */
export interface PanoAdjustValues {
  /** 明るさ(中間調)。1.00 = 変更なし */
  gamma: number;
  /** 露出。1.00 = 変更なし */
  exposure: number;
  /** コントラスト。1.00 = 変更なし */
  contrast: number;
  /** シャープネス。0.00 = 変更なし */
  sharpen: number;
  /** 彩度。1.00 = 変更なし */
  saturation: number;
  /** シャドウ持ち上げ。0 = 変更なし(画面に出さない) */
  shadows: number;
  /** ハイライト抑制(明るい所だけ暗く)。0 = 変更なし */
  highlights: number;
  /** 黒レベル。0 = 変更なし(画面に出さない) */
  blackPoint: number;
  /** 白レベル。1 = 変更なし(画面に出さない) */
  whitePoint: number;
  /** 自動補正(その写真のヒストグラムから作る単調な階調曲線)の強さ。0 = 無効(画面に出さない) */
  autoTone: number;
  /** ノイズ除去の強さ。0 = 無効 */
  denoise: number;
  /** 明暗の差を縮める強さ。0 = 無効 */
  compress: number;
  /** 色かぶり補正の強さ。0 = 無効(画面に出さない。プリセットが入れる) */
  wb: number;
}

/** 値のキー。 */
export type PanoAdjustKey = keyof PanoAdjustValues;

/** 既定値(すべて「変更なし」)。 */
export const NEUTRAL: Readonly<PanoAdjustValues> = Object.freeze({
  gamma: 1,
  exposure: 1,
  contrast: 1,
  sharpen: 0,
  saturation: 1,
  shadows: 0,
  highlights: 0,
  blackPoint: 0,
  whitePoint: 1,
  autoTone: 0,
  denoise: 0,
  compress: 0,
  wb: 0,
});

/** 値のキーの並び(既定値の順)。 */
export const PANO_ADJUST_KEYS: readonly PanoAdjustKey[] = Object.freeze(Object.keys(NEUTRAL) as PanoAdjustKey[]);

/** すべての項目が既定値か。 */
export function isNeutralValues(v: PanoAdjustValues): boolean {
  return PANO_ADJUST_KEYS.every((key) => v[key] === NEUTRAL[key]);
}

/** プリセットの種類。明るさ優先・文字くっきり・屋外・明るすぎ・色・ノイズ補正。 */
export type PresetKind = 'brightness' | 'text' | 'overexposed' | 'clean';

/** 画面の並び(2 × 2 の左上から右下へ)。 */
export const PRESET_KINDS: readonly PresetKind[] = ['brightness', 'text', 'overexposed', 'clean'];

/** 画面に出すつまみのキー(8 本)。 */
export type PanoAdjustSliderKey = 'denoise' | 'gamma' | 'highlights' | 'exposure' | 'compress' | 'contrast' | 'sharpen' | 'saturation';

/**
 * つまみ 1 本の定義。
 * - mul: 掛け算的な量。つまみの位置 p(-1..1)に対して値 = base^p とし、中央がちょうど 1.00(変更なし)になる(対数目盛)。
 * - add: 足し算的な量。min..max をそのまま使う。
 */
export interface PanoAdjustSliderDef {
  readonly key: PanoAdjustSliderKey;
  readonly kind: 'mul' | 'add';
  readonly base?: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
}

/** 画面に出すつまみ(上から順に 8 本。移植元と同じ並び・範囲)。ハイライト抑制の上限 0.30 は、式 lum − h·lum³ が明るさの順を入れ替えない範囲(h ≤ 1/3)。 */
export const SLIDERS: readonly PanoAdjustSliderDef[] = [
  { key: 'denoise', kind: 'add', min: 0, max: 1, step: 0.01 },
  { key: 'gamma', kind: 'mul', base: 2.5 }, // 0.40 〜 2.50
  { key: 'highlights', kind: 'add', min: 0, max: 0.3, step: 0.01 },
  { key: 'exposure', kind: 'mul', base: 2.2 }, // 0.45 〜 2.20
  { key: 'compress', kind: 'add', min: 0, max: 1, step: 0.01 },
  { key: 'contrast', kind: 'mul', base: 1.9 }, // 0.53 〜 1.90
  { key: 'sharpen', kind: 'add', min: 0, max: 2, step: 0.05 },
  { key: 'saturation', kind: 'add', min: 0, max: 2, step: 0.01 },
];

/** mul のつまみの刻み(位置 -1..1 の上で)。 */
const MUL_STEP = 0.005;

/** つまみの下端(mul は位置 -1、add は min)。 */
export function sliderMin(s: PanoAdjustSliderDef): number {
  return s.kind === 'mul' ? -1 : (s.min ?? 0);
}

/** つまみの上端(mul は位置 1、add は max)。 */
export function sliderMax(s: PanoAdjustSliderDef): number {
  return s.kind === 'mul' ? 1 : (s.max ?? 1);
}

/** つまみの刻み。 */
export function sliderStep(s: PanoAdjustSliderDef): number {
  return s.kind === 'mul' ? MUL_STEP : (s.step ?? 0.01);
}

/** 値からつまみの位置を求める(mul は log(値) / log(base))。 */
export function sliderPosition(s: PanoAdjustSliderDef, value: number): number {
  return s.kind === 'mul' ? Math.log(value) / Math.log(s.base ?? Math.E) : value;
}

/** つまみの位置から値へ戻す。mul の中央ちょうど(位置 0)は厳密に 1(= 無操作)にする。 */
export function sliderValue(s: PanoAdjustSliderDef, position: number): number {
  if (s.kind !== 'mul') return position;
  return position === 0 ? 1 : Math.pow(s.base ?? Math.E, position);
}

// ── 設定(詳細設計 §68.3) ──────────────────────────────────────────

/** 設定(settings.json のキー panoAdjust)。アプリ全体で 1 組で、プライマリと副ペインのすべてのパノラマに同じ値を効かせる。 */
export interface PanoAdjustSettings {
  /** 画質調整のモード(移植元の on)。 */
  readonly enabled: boolean;
  readonly values: Readonly<PanoAdjustValues>;
  /** いま当たっているプリセット(つまみを手で動かすか、リセットで null)。 */
  readonly preset: PresetKind | null;
}

/** settings:update の panoAdjust(部分の値。values も項目ごと)。 */
export interface PanoAdjustPatch {
  readonly enabled?: boolean;
  readonly values?: Partial<PanoAdjustValues>;
  readonly preset?: PresetKind | null;
}

export const DEFAULT_PANO_ADJUST: PanoAdjustSettings = Object.freeze({ enabled: false, values: NEUTRAL, preset: null });

/**
 * 値の範囲(受ける値の上下限)。画面のつまみは SLIDERS の範囲(mul は base 分の 1 〜 base)、画面に出さない項目は 0〜1。
 * mul の端は Math.pow の丸めで 1/base とわずかに違いうるので、1e-9 の余裕を持たせる。
 */
export const PANO_ADJUST_LIMITS: { readonly [K in PanoAdjustKey]: { readonly min: number; readonly max: number } } = (() => {
  const out: Record<string, { min: number; max: number }> = {};
  for (const key of PANO_ADJUST_KEYS) out[key] = { min: 0, max: 1 };
  for (const s of SLIDERS) {
    out[s.key] = s.kind === 'mul' ? { min: 1 / (s.base ?? Math.E) - 1e-9, max: (s.base ?? Math.E) + 1e-9 } : { min: s.min ?? 0, max: s.max ?? 1 };
  }
  return Object.freeze(out) as { readonly [K in PanoAdjustKey]: { readonly min: number; readonly max: number } };
})();

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** その項目の値として受けられるか(有限の数で範囲の中)。 */
export function isPanoAdjustValue(key: PanoAdjustKey, v: unknown): v is number {
  const r = PANO_ADJUST_LIMITS[key];
  return typeof v === 'number' && Number.isFinite(v) && v >= r.min && v <= r.max;
}

const isPreset = (v: unknown): v is PresetKind => (PRESET_KINDS as readonly unknown[]).includes(v);

/** settings:update の panoAdjust。知らないキー・型違い・範囲の外は null(invalidArgument)。 */
export function parsePanoAdjustPatch(v: unknown): PanoAdjustPatch | null {
  if (!isRecord(v)) return null;
  const out: { enabled?: boolean; values?: Partial<PanoAdjustValues>; preset?: PresetKind | null } = {};
  for (const [key, value] of Object.entries(v)) {
    if (key === 'enabled') {
      if (typeof value !== 'boolean') return null;
      out.enabled = value;
    } else if (key === 'preset') {
      if (value !== null && !isPreset(value)) return null;
      out.preset = value;
    } else if (key === 'values') {
      if (!isRecord(value)) return null;
      const values: Partial<PanoAdjustValues> = {};
      for (const [k, x] of Object.entries(value)) {
        if (!(PANO_ADJUST_KEYS as readonly string[]).includes(k) || !isPanoAdjustValue(k as PanoAdjustKey, x)) return null;
        values[k as PanoAdjustKey] = x;
      }
      out.values = values;
    } else return null;
  }
  return out;
}

/** 読み込みの正規化: 型違い・範囲の外はその項目を既定にする(足りない項目も既定。移植元の parseSaved と同じく、壊れた値は無調整から始める)。 */
export function readPanoAdjust(v: unknown): PanoAdjustSettings {
  const o = isRecord(v) ? v : {};
  const raw = isRecord(o['values']) ? o['values'] : {};
  const values = { ...NEUTRAL } as PanoAdjustValues;
  for (const key of PANO_ADJUST_KEYS) if (isPanoAdjustValue(key, raw[key])) values[key] = raw[key];
  return { enabled: o['enabled'] === true, values, preset: isPreset(o['preset']) ? o['preset'] : null };
}

/** 設定へ部分の値を重ねる(main の SettingsStore.patch と renderer の mergeSettings が同じ関数で当てる)。 */
export function applyPanoAdjustPatch(base: PanoAdjustSettings, patch: PanoAdjustPatch | undefined): PanoAdjustSettings {
  if (patch === undefined) return base;
  return {
    enabled: patch.enabled ?? base.enabled,
    values: { ...base.values, ...patch.values },
    preset: patch.preset !== undefined ? patch.preset : base.preset,
  };
}
