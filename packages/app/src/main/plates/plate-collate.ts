// 2 本の読み(Qwen3-VL と OCR)から照合した読みを作る純関数(詳細設計 §16.6.2、機能設計 §15.6.4・§15.6.5)。
// 採る文字列・確度・項目の確かめ・矢印と流れの 3D の向き。推論の口の結果は plate-service.ts がこの入力の形へ写して呼ぶ。
import type { ArrowKind, DirectionClass, OcrLine, PlateShape, Reading, ReaderStatus, Vec3Tuple } from '../../shared/plate-api.ts';
import type { GroupDef } from '../../shared/plate-group.ts';
import { arrowDirection, flowDirection, shapeAxes } from '../../shared/plate-frame.ts';
import { matchKey, normalizeText, similarity } from '../../shared/plate-text.ts';

/** OCR の行を捨てる確からしさの下限。 */
export const OCR_LINE_MIN = 0.5;
/** 中と要確認で OCR を採る行の確からしさの平均の下限。 */
export const OCR_ADOPT_MIN = 0.8;
/** 中にする近さの下限。 */
export const MID_SIMILARITY = 0.8;

/** readText の vlm の結果(§16.4.1)。status が ok でなければ他の値は使わない。 */
export interface CollateVlm {
  readonly status: ReaderStatus;
  readonly readable: boolean;
  readonly lines: readonly string[];
  /** 読む項目のキーと値。無ければ null。 */
  readonly items: Readonly<Record<string, string>> | null;
  readonly arrow: { readonly kind: ArrowKind; readonly angleDeg?: number };
}

/** readText の ocr の結果(§16.4.1)。行は推論の部品の返した順のまま。 */
export interface CollateOcr {
  readonly status: ReaderStatus;
  readonly lines: readonly OcrLine[];
}

export interface CollateInput {
  readonly cropId: string;
  /** 切り出しの ID に控えた形(plates:crop の引数の shape)。 */
  readonly shape: PlateShape;
  readonly group: Pick<GroupDef, 'direction' | 'items'>;
  readonly vlm: CollateVlm;
  readonly ocr: CollateOcr;
}

const centroid = (l: OcrLine): readonly [number, number] => {
  const n = l.poly.length || 1;
  return [l.poly.reduce((s, p) => s + p[0], 0) / n, l.poly.reduce((s, p) => s + p[1], 0) / n];
};

const lineHeight = (l: OcrLine): number => (l.poly.length === 0 ? 0 : Math.max(...l.poly.map((p) => p[1])) - Math.min(...l.poly.map((p) => p[1])));

/**
 * OCR の行(§16.6.2): score 0.5 未満を捨てる。縦の行が半数を超えれば重心の x の大きい順(右から)、
 * 他は重心の y の小さい順で、同じ帯(先頭の行と y の差が 2 行の高さの大きいほうの半分以内)は x の小さい順。
 */
export function orderOcrLines(lines: readonly OcrLine[]): OcrLine[] {
  const kept = lines.filter((l) => Number.isFinite(l.score) && l.score >= OCR_LINE_MIN);
  const withC = kept.map((l) => ({ l, c: centroid(l), h: lineHeight(l) }));
  const vertical = kept.filter((l) => l.vertical).length * 2 > kept.length;
  if (vertical) return withC.sort((a, b) => b.c[0] - a.c[0] || a.c[1] - b.c[1]).map((x) => x.l);
  const byY = withC.sort((a, b) => a.c[1] - b.c[1] || a.c[0] - b.c[0]);
  const out: OcrLine[] = [];
  let band: typeof byY = [];
  const flush = (): void => {
    out.push(...band.sort((a, b) => a.c[0] - b.c[0]).map((x) => x.l));
    band = [];
  };
  for (const x of byY) {
    const head = band[0];
    if (head !== undefined && x.c[1] - head.c[1] > Math.max(head.h, x.h) / 2) flush();
    band.push(x);
  }
  flush();
  return out;
}

export const meanScore = (lines: readonly OcrLine[]): number => (lines.length === 0 ? 0 : lines.reduce((s, l) => s + l.score, 0) / lines.length);

/** 両方の読み手が失敗した読み(§16.12.3。数に入れずに次の写りを読む)。 */
export const bothReadersFailed = (r: Pick<Reading, 'vlm' | 'ocr'>): boolean => r.vlm.status !== 'ok' && r.ocr.status !== 'ok';

/** 向きの読み方に従う区分と 3D の向き(§16.6.2)。 */
function direction(input: CollateInput, vlmOk: boolean): { readonly class: DirectionClass; readonly vector: Vec3Tuple | null } {
  const kind = input.group.direction;
  if (kind === 'none') return { class: 'absent', vector: null };
  if (!vlmOk) return { class: 'unknown', vector: null };
  const { arrow } = input.vlm;
  if (kind === 'flow') return flowDirection(shapeAxes(input.shape).right, arrow.kind, arrow.angleDeg);
  switch (arrow.kind) {
    case 'none':
      return { class: 'absent', vector: null };
    case 'both':
      return { class: 'both', vector: null };
    case 'unknown':
      return { class: 'unknown', vector: null };
    case 'one': {
      const v = arrowDirection(input.shape, 'one', arrow.angleDeg);
      return v === null ? { class: 'unknown', vector: null } : { class: 'one', vector: v };
    }
  }
}

/** 2 本の読みから照合した読みを作る(§16.6.2)。 */
export function collate(input: CollateInput): Reading {
  const vlmOk = input.vlm.status === 'ok';
  const ocrOk = input.ocr.status === 'ok';
  const ocrLines = ocrOk ? orderOcrLines(input.ocr.lines) : [];
  const score = meanScore(ocrLines);
  const items = vlmOk && input.vlm.readable && input.vlm.items !== null ? input.vlm.items : {};

  // どちらの読み手も status が ok でないか、vlm が readable 偽なら、その読み手を空とみなす。
  const vText = vlmOk && input.vlm.readable ? normalizeText(input.vlm.lines) : '';
  const oText = normalizeText(ocrLines.map((l) => l.text));
  const vKey = matchKey(vText);
  const oKey = matchKey(oText);

  let confidence: Reading['confidence'];
  /** 採った読み手(null は採る文字列なし)。 */
  let side: 'vlm' | 'ocr' | null;
  const pickByScore = (): 'vlm' | 'ocr' => (score >= OCR_ADOPT_MIN ? 'ocr' : 'vlm');
  if (!vlmOk && !ocrOk) {
    // 両方の読み手の失敗は読めないでなく要確認とし、bothReadersFailed で次の写りを読ませる。
    confidence = 'review';
    side = null;
  } else if (vKey === '' && oKey === '') {
    confidence = 'unreadable';
    side = null;
  } else if (vKey === '' || oKey === '') {
    // 片方だけが空でなければ空でない側。
    confidence = 'review';
    side = vKey === '' ? 'ocr' : 'vlm';
  } else if (vKey === oKey) {
    confidence = 'high';
    side = 'ocr';
  } else {
    confidence = similarity(vText, oText) >= MID_SIMILARITY ? 'mid' : 'review';
    side = pickByScore();
  }

  const normalized = side === 'ocr' ? oText : side === 'vlm' ? vText : '';
  const key = matchKey(normalized);
  if (confidence === 'high' || confidence === 'mid') {
    // 項目の確かめ: 空でない項目の値の鍵が、採った文字列の鍵の部分の列として現れなければ要確認へ下げる(採る文字列は替えない)。
    const missing = Object.values(items).some((value) => {
      const k = matchKey(normalizeText([value]));
      return k !== '' && !key.includes(k);
    });
    if (missing) confidence = 'review';
  }

  // 採った文字列は、採った読み手の行を \n でつないだもの(正規化の前)。
  const adopted = side === 'ocr' ? ocrLines.map((l) => l.text).join('\n') : side === 'vlm' ? input.vlm.lines.join('\n') : '';
  const dir = direction(input, vlmOk);
  return {
    cropId: input.cropId,
    vlm: vlmOk
      ? { status: 'ok', readable: input.vlm.readable, lines: input.vlm.readable ? [...input.vlm.lines] : [], items: { ...items }, arrow: input.vlm.arrow }
      : { status: input.vlm.status, readable: false, lines: [], items: {}, arrow: { kind: 'unknown' } },
    ocr: { status: input.ocr.status, lines: ocrLines, meanScore: score },
    confidence,
    adopted,
    normalized,
    key,
    directionClass: dir.class,
    direction3d: dir.vector,
  };
}
