// mmview2 `cad/cad-origin-correction.ts` の写し(詳細設計 §14.1.3)。中の節・要件の参照は移植元 mmview2 の文書を指す。
/**
 * 原点補正の4値の単一ソース(model3d-library requirements.md §5.5 の AC-O6)。
 * 配置ダイアログの選択肢・表示順・ラベル、選択値から POI 属性値への変換、
 * 読み込み側が区別する値の型は、すべてこの配列から導出する。値を増減するときはここだけを直す。
 * choice = ダイアログ内部の語彙(ライブラリ登録値と同じ語彙 + center)
 * attribute = POI 属性 mmviewOriginCorrection に保存する語彙
 *
 * three.js も Angular も import しない(依存ゼロのモジュールスコープ純関数。cad-dispose.ts と同じ位置づけ)。
 */
export const ORIGIN_CORRECTIONS = [
  { choice: 'none', attribute: 'none', labelKey: 'cadAdd.originNone' },
  { choice: 'center', attribute: 'center', labelKey: 'cadAdd.originCenter' },
  { choice: 'min', attribute: 'smallest-xyz', labelKey: 'cadAdd.originSmallest' },
  { choice: 'bottom-center', attribute: 'bottom-center', labelKey: 'cadAdd.originBottomCenter' },
] as const;

/** 配置ダイアログが保持できる選択値(選択肢に対応する4値)。 */
export type OriginCorrectionChoice = (typeof ORIGIN_CORRECTIONS)[number]['choice'];

/** POI 属性へ保存する値 = 読み込み側が区別する値(4値)。 */
export type OriginCorrection = (typeof ORIGIN_CORRECTIONS)[number]['attribute'];

/**
 * 認識できない値・欠落値の落とし先。「分からなければ中心へ寄せて画面内に収める」という
 * 読み込み側の意図に一本化してある(AC-O4 / AC-O9)。
 * satisfies により、単一ソースから中心の対が消えるとここが型エラーになる。
 */
export const ORIGIN_CORRECTION_FALLBACK = 'center' satisfies OriginCorrection &
  OriginCorrectionChoice;

/** 選択値 → POI 属性値(変換表は1箇所だけ)。未知値は防御的に中心へ落とす(AC-O3 / AC-O4)。 */
export function toOriginCorrectionAttribute(choice: OriginCorrectionChoice): OriginCorrection {
  return (
    ORIGIN_CORRECTIONS.find((entry) => entry.choice === choice)?.attribute ??
    ORIGIN_CORRECTION_FALLBACK
  );
}

/** ライブラリ登録値 → ダイアログの選択値。選択肢にできない値は中心へ正規化する(AC-O4a / AC-O4b)。 */
export function normalizeOriginCorrectionChoice(value: string): OriginCorrectionChoice {
  return (
    ORIGIN_CORRECTIONS.find((entry) => entry.choice === value)?.choice ?? ORIGIN_CORRECTION_FALLBACK
  );
}

/** POI 属性値 → 読み込み側が区別する値。欠落・未知値は中心(AC-O4 の (2) / AC-O9)。 */
export function normalizeOriginCorrection(value: string | undefined): OriginCorrection {
  return (
    ORIGIN_CORRECTIONS.find((entry) => entry.attribute === value)?.attribute ??
    ORIGIN_CORRECTION_FALLBACK
  );
}
