// main/plates/plate-collate.ts(詳細設計 §16.6.2、機能設計 §15.6.4・§15.6.5)。OCR の行の並べ・確度・項目の確かめ・採る文字列・向き。
// 期待の文字列・確度・向きは手で決めた値。
import { describe, expect, it } from 'vitest';
import { type CollateInput, type CollateOcr, type CollateVlm, bothReadersFailed, collate, meanScore, orderOcrLines } from '../../../src/main/plates/plate-collate.ts';
import type { ArrowKind, CylinderShape, OcrLine, PlaneShape, ReaderStatus } from '../../../src/shared/plate-api.ts';
import type { DirectionKind } from '../../../src/shared/plate-group.ts';

/** 重心 (cx, cy)・高さ h・幅 40 の行。 */
const line = (text: string, score: number, cx: number, cy: number, vertical = false, h = 10): OcrLine => ({
  text,
  score,
  poly: [[cx - 20, cy - h / 2], [cx + 20, cy - h / 2], [cx + 20, cy + h / 2], [cx - 20, cy + h / 2]],
  vertical,
});

/** 壁の板(パノラマは −y の側。右 e1 = +x、上 e2 = +z)。 */
const WALL: PlaneShape = { kind: 'plane', center: [0, 0, 1.5], n: [0, -1, 0], e1: [1, 0, 0], e2: [0, 0, 1], w: 0.2, h: 0.1, fitted: true };
/** x に沿う配管(右は +a = +x)。 */
const PIPE: CylinderShape = {
  kind: 'cylinder', center: [0, -0.05, 2], n: [0, -1, 0], axis: [1, 0, 0], axisPoint: [0, 0, 2], radius: 0.05, tRange: [-0.1, 0.1], phiRange: [-0.5, 0.5], fitted: true,
};

const vlm = (lines: string[], over: Partial<CollateVlm> = {}): CollateVlm => ({ status: 'ok', readable: true, lines, items: {}, arrow: { kind: 'none' }, ...over });
const ocr = (lines: OcrLine[], status: ReaderStatus = 'ok'): CollateOcr => ({ status, lines });
const ocrText = (text: string, score = 0.9): CollateOcr => ocr(text === '' ? [] : [line(text, score, 100, 20)]);

const input = (v: CollateVlm, o: CollateOcr, over: { direction?: DirectionKind; shape?: CollateInput['shape']; items?: CollateInput['group']['items'] } = {}): CollateInput => ({
  cropId: 'c1',
  shape: over.shape ?? WALL,
  group: { direction: over.direction ?? 'none', items: over.items ?? [{ key: 'model', name: '型番', column: 'model' }] },
  vlm: v,
  ocr: o,
});

/** 近さ 0.8(5 字で 1 字違い)と 15/19 ≈ 0.79(19 字で 4 字違い)の組。取り違えやすい字を含めない。 */
const MID_PAIR = ['ACDEF', 'ACDEX'] as const;
const LOW_PAIR = ['ACDEFGHJKLMNPQRTUVW', 'ACDEFGHJKLMNPQRXYXY'] as const;

describe('UT-1863 OCR の行', () => {
  it('a. 横の行は y の帯ごとに x の順、0.49 の行は捨てて残した 3 行の平均', () => {
    const lines = [line('B', 0.9, 200, 40), line('A2', 0.6, 200, 12), line('A1', 0.75, 50, 10), line('X', 0.49, 10, 70)];
    // y 10 と y 12 は高さ 10 の半分以内で同じ帯なので x 50 → x 200。
    expect(orderOcrLines(lines).map((l) => l.text)).toEqual(['A1', 'A2', 'B']);
    const r = collate(input(vlm([]), ocr(lines)));
    expect(r.ocr.lines.map((l) => l.text)).toEqual(['A1', 'A2', 'B']);
    expect(r.ocr.meanScore).toBeCloseTo((0.75 + 0.6 + 0.9) / 3, 12);
  });
  it('b. 縦の行が多ければ x の大きい順(横の行も重心で並ぶ)', () => {
    const lines = [line('左', 0.9, 100, 50, true), line('横', 0.9, 200, 10, false), line('右', 0.9, 300, 50, true)];
    expect(orderOcrLines(lines).map((l) => l.text)).toEqual(['右', '横', '左']);
  });
  it('c. 縦 1 行と横 1 行(半数を超えない)は横書きの並び', () => {
    const lines = [line('下', 0.9, 300, 50, true), line('上', 0.9, 100, 10, false)];
    expect(orderOcrLines(lines).map((l) => l.text)).toEqual(['上', '下']);
  });
  it('d. 全部 0.4 なら空で meanScore 0', () => {
    const r = collate(input(vlm([]), ocr([line('A', 0.4, 0, 0), line('B', 0.4, 0, 30)])));
    expect(r.ocr.lines).toEqual([]);
    expect(r.ocr.meanScore).toBe(0);
  });
});

describe('UT-1864 確度', () => {
  it('a. 両方空は unreadable', () => {
    expect(collate(input(vlm([]), ocrText(''))).confidence).toBe('unreadable');
  });
  it('b. 鍵が一致すれば high', () => {
    expect(collate(input(vlm(['ABC-1O0']), ocrText('ABC-100'))).confidence).toBe('high');
  });
  it('c. 近さ 0.80 は mid、0.79 は review', () => {
    expect(collate(input(vlm([MID_PAIR[0]]), ocrText(MID_PAIR[1]))).confidence).toBe('mid');
    expect(collate(input(vlm([LOW_PAIR[0]]), ocrText(LOW_PAIR[1]))).confidence).toBe('review');
  });
  it('d. vlm だけ空でなければ review', () => {
    expect(collate(input(vlm(['ABC']), ocrText(''))).confidence).toBe('review');
  });
  it('e. vlm が readable 偽で ocr が空でなければ review', () => {
    const r = collate(input(vlm(['ABC'], { readable: false }), ocrText('ABC')));
    expect(r.confidence).toBe('review');
    expect(r.vlm.lines).toEqual([]);
  });
});

describe('UT-1865 項目の確かめ', () => {
  const high = (items: Record<string, string>, extraItems = false): CollateInput =>
    input(vlm(['ABC-100'], { items }), ocrText('ABC-100'), extraItems ? { items: [{ key: 'model', name: '型番', column: 'model' }, { key: 'maker', name: 'メーカー', column: 'maker' }] } : {});
  it('a. model が ABC-100(現れる)は high のまま', () => {
    expect(collate(high({ model: 'ABC-100' })).confidence).toBe('high');
  });
  it('b. model が ABC-1OO(寄せると現れる)は high のまま', () => {
    expect(collate(high({ model: 'ABC-1OO' })).confidence).toBe('high');
  });
  it('c. maker が XYZ(現れない)は review、中の c も review', () => {
    expect(collate(high({ model: 'ABC-100', maker: 'XYZ' }, true)).confidence).toBe('review');
    expect(collate(input(vlm([MID_PAIR[0]], { items: { maker: 'XYZ' } }), ocrText(MID_PAIR[1]))).confidence).toBe('review');
  });
  it('d. 全部の項目が空なら high のまま', () => {
    expect(collate(high({ model: '', maker: '' }, true)).confidence).toBe('high');
  });
});

describe('UT-1866 採る文字列', () => {
  it('a. 高は OCR', () => {
    const r = collate(input(vlm(['abc-1O0']), ocrText('ABC-100', 0.6)));
    expect(r.confidence).toBe('high');
    expect(r.adopted).toBe('ABC-100');
    expect(r.normalized).toBe('ABC-100');
    expect(r.key).toBe('A8C-100');
  });
  it('b. 中で meanScore 0.80 は OCR', () => {
    const r = collate(input(vlm([MID_PAIR[0]]), ocrText(MID_PAIR[1], 0.8)));
    expect(r.confidence).toBe('mid');
    expect(r.adopted).toBe('ACDEX');
  });
  it('c. 中で 0.79 は Qwen3-VL', () => {
    const r = collate(input(vlm([MID_PAIR[0]]), ocrText(MID_PAIR[1], 0.79)));
    expect(r.confidence).toBe('mid');
    expect(r.adopted).toBe('ACDEF');
  });
  it('d. vlm だけ空でなければ Qwen3-VL', () => {
    const r = collate(input(vlm(['ﾎﾟﾝﾌﾟ 1']), ocrText('')));
    expect(r.adopted).toBe('ﾎﾟﾝﾌﾟ 1');
    expect(r.normalized).toBe('ポンプ 1');
    expect(r.key).toBe('ポンプ1');
  });
  it('e. ocr だけ空でなければ meanScore 0.6 でも OCR', () => {
    const r = collate(input(vlm([]), ocrText('Room 2', 0.6)));
    expect(r.confidence).toBe('review');
    expect(r.adopted).toBe('Room 2');
    expect(r.normalized).toBe('ROOM 2');
    expect(r.key).toBe('R00M2');
  });
  it('複数の行の OCR は並べた行を \\n でつなぐ', () => {
    const r = collate(input(vlm(['機械室', 'B1']), ocr([line('B1', 0.9, 50, 40), line('機械室', 0.9, 50, 10)])));
    expect(r.confidence).toBe('high');
    expect(r.adopted).toBe('機械室\nB1');
  });
});

describe('UT-1867 向き', () => {
  it('a. flow のグループで円筒の切り出し、one 0° は +a', () => {
    const r = collate(input(vlm(['N2'], { arrow: { kind: 'one', angleDeg: 0 } }), ocrText('N2'), { direction: 'flow', shape: PIPE }));
    expect(r.directionClass).toBe('one');
    expect(r.direction3d).toEqual([1, 0, 0]);
  });
  it('b. arrow のグループで壁の切り出し、one 90° は e2', () => {
    const r = collate(input(vlm(['EXIT'], { arrow: { kind: 'one', angleDeg: 90 } }), ocrText('EXIT'), { direction: 'arrow' }));
    expect(r.directionClass).toBe('one');
    expect(r.direction3d![0]).toBeCloseTo(0, 12);
    expect(r.direction3d![1]).toBeCloseTo(0, 12);
    expect(r.direction3d![2]).toBeCloseTo(1, 12);
  });
  it('c. arrow で both は区分 both で 3D の向き無し', () => {
    const r = collate(input(vlm(['EXIT'], { arrow: { kind: 'both' } }), ocrText('EXIT'), { direction: 'arrow' }));
    expect(r.directionClass).toBe('both');
    expect(r.direction3d).toBeNull();
  });
  it('d. none のグループは arrow one 0° が返っても向き無し', () => {
    const r = collate(input(vlm(['EXIT'], { arrow: { kind: 'one', angleDeg: 0 } }), ocrText('EXIT'), { direction: 'none' }));
    expect(r.directionClass).toBe('absent');
    expect(r.direction3d).toBeNull();
  });
});

describe('UT-1868 読み手の失敗', () => {
  it('a. vlm が timeout なら残りの ocr で review、status が残る', () => {
    const r = collate(input(vlm(['ABC'], { status: 'timeout' }), ocrText('ABC')));
    expect(r.confidence).toBe('review');
    expect(r.vlm.status).toBe('timeout');
    expect(r.adopted).toBe('ABC');
    expect(bothReadersFailed(r)).toBe(false);
  });
  it('b. ocr が badFormat なら残りの vlm で review、status が残る', () => {
    const r = collate(input(vlm(['ABC']), ocr([line('ABC', 0.9, 0, 0)], 'badFormat')));
    expect(r.confidence).toBe('review');
    expect(r.ocr.status).toBe('badFormat');
    expect(r.ocr.lines).toEqual([]);
    expect(r.adopted).toBe('ABC');
  });
  it('c. 両方 modelFailed は unreadable でなく、両方の失敗の印を持つ', () => {
    const r = collate(input(vlm(['ABC'], { status: 'modelFailed' }), ocr([], 'modelFailed')));
    expect(r.confidence).not.toBe('unreadable');
    expect(r.vlm.status).toBe('modelFailed');
    expect(r.ocr.status).toBe('modelFailed');
    expect(bothReadersFailed(r)).toBe(true);
    expect(r.adopted).toBe('');
  });
});

describe('UT-W1031 plate-collate.ts の分岐', () => {
  const statuses: ReaderStatus[] = ['ok', 'badFormat', 'timeout', 'modelFailed'];
  it.each(statuses.flatMap((v) => statuses.map((o) => [v, o] as const)))('vlm %s・ocr %s', (vs, os) => {
    const r = collate(input(vlm(['ABC-100'], { status: vs }), ocr([line('ABC-100', 0.9, 0, 0)], os)));
    const expected = vs === 'ok' && os === 'ok' ? 'high' : 'review';
    expect(r.confidence).toBe(expected);
    expect(bothReadersFailed(r)).toBe(vs !== 'ok' && os !== 'ok');
    expect(r.vlm.status).toBe(vs);
    expect(r.ocr.status).toBe(os);
  });
  it('縦の行がちょうど半分なら横書きの並び', () => {
    const lines = [line('上', 0.9, 300, 10, true), line('下', 0.9, 100, 40, false)];
    expect(orderOcrLines(lines).map((l) => l.text)).toEqual(['上', '下']);
  });
  it('縦の行の x が同じなら y の小さい順、横の帯の外の行は次の帯', () => {
    expect(orderOcrLines([line('2', 0.9, 100, 60, true), line('1', 0.9, 100, 10, true)]).map((l) => l.text)).toEqual(['1', '2']);
    expect(orderOcrLines([line('2', 0.9, 0, 16), line('1', 0.9, 50, 10)]).map((l) => l.text)).toEqual(['1', '2']);
    expect(orderOcrLines([line('b', 0.9, 30, 10), line('a', 0.9, 10, 10)]).map((l) => l.text)).toEqual(['a', 'b']);
  });
  it('多角形の無い行と確からしさが有限でない行', () => {
    const empty: OcrLine = { text: 'P', score: 0.9, poly: [], vertical: false };
    expect(orderOcrLines([empty, { ...empty, text: 'N', score: Number.NaN }]).map((l) => l.text)).toEqual(['P']);
    expect(meanScore([])).toBe(0);
  });
  it('items が null', () => {
    const r = collate(input(vlm(['ABC'], { items: null }), ocrText('ABC')));
    expect(r.confidence).toBe('high');
    expect(r.vlm.items).toEqual({});
  });
  const arrows: { kind: ArrowKind; angleDeg?: number }[] = [{ kind: 'none' }, { kind: 'one', angleDeg: 180 }, { kind: 'both' }, { kind: 'unknown' }];
  const expectedClass: Record<DirectionKind, string[]> = {
    none: ['absent', 'absent', 'absent', 'absent'],
    flow: ['absent', 'one', 'both', 'unknown'],
    arrow: ['absent', 'one', 'both', 'unknown'],
  };
  it.each((['none', 'flow', 'arrow'] as const).flatMap((d) => arrows.map((a, i) => [d, a.kind, i] as const)))('向きの読み方 %s と arrow %s', (d, _k, i) => {
    const r = collate(input(vlm(['N2'], { arrow: arrows[i]! }), ocrText('N2'), { direction: d, shape: PIPE }));
    expect(r.directionClass).toBe(expectedClass[d][i]);
    if (r.directionClass === 'one') [-1, 0, 0].forEach((x, k) => expect(r.direction3d![k]).toBeCloseTo(x, 12));
    else expect(r.direction3d).toBeNull();
  });
  it('flow の流れが軸から外れた角は unknown、arrow の one で角が無ければ unknown', () => {
    expect(collate(input(vlm(['N2'], { arrow: { kind: 'one', angleDeg: 90 } }), ocrText('N2'), { direction: 'flow', shape: PIPE })).directionClass).toBe('unknown');
    expect(collate(input(vlm(['N2'], { arrow: { kind: 'one' } }), ocrText('N2'), { direction: 'arrow' })).directionClass).toBe('unknown');
  });
  it('vlm の失敗は向きの読み方があれば unknown', () => {
    const r = collate(input(vlm(['N2'], { status: 'timeout', arrow: { kind: 'one', angleDeg: 0 } }), ocrText('N2'), { direction: 'arrow' }));
    expect(r.directionClass).toBe('unknown');
    expect(r.direction3d).toBeNull();
  });
});
