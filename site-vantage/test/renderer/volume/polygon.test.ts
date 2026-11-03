// ポリゴンの判定と幾何(詳細設計 §11.3.1)。期待値は手計算。「遠い座標」は x・y に (1e7, −1e7) を足したもの。
import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { clipRect, pointInPolygon, pointSegmentDistance, polygonArea, rectFractionInPolygon, rectIntersectsPolygon, translate, validatePolygon, type Vec2 } from '../../../src/renderer/volume/polygon.ts';
import { siteBox } from '../../../src/renderer/view/site-fit.ts';

const FAR: Vec2 = [1e7, -1e7];
const far = (p: readonly Vec2[]): Vec2[] => p.map(([x, y]) => [x + FAR[0], y + FAR[1]]);
/** 判定は呼び手が原点の近くへ寄せて渡す(polygon-editor.ts と同じ)。 */
const judge = (p: readonly Vec2[], closed = true) => validatePolygon(translate(p, p[0]![0], p[0]![1]), closed);
const ngon = (n: number, r = 10): Vec2[] => Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]);
const L: Vec2[] = [
  [0, 0],
  [4, 0],
  [4, 1],
  [1, 1],
  [1, 4],
  [0, 4],
];

describe('UT-900 ポリゴンの受け付けは頂点 3〜200・交差なし・0.01 m 以上の間隔・面積 0.01 m² 以上', () => {
  const cases: [string, Vec2[], string | null][] = [
    ['頂点 2', ngon(2), 'tooSmall'],
    ['頂点 3', ngon(3), null],
    ['頂点 200', ngon(200, 100), null],
    ['頂点 201', ngon(201, 100), 'tooMany'],
    [
      '蝶ネクタイ',
      [
        [0, 0],
        [1, 1],
        [1, 0],
        [0, 1],
      ],
      'intersect',
    ],
    [
      '凸でない五角形',
      [
        [0, 0],
        [1, 0],
        [1.01, 0.5],
        [1, 1],
        [0, 1],
      ].map(([x, y]): Vec2 => [x!, y!]),
      null,
    ],
  ];
  // 頂点どうしの距離: 2 つの頂点を 0.01 と 0.0099 だけ離す(他の辺から十分離す)。
  const gap = (d: number): Vec2[] => [
    [0, 0],
    [0.5, 0],
    [0.5 + d, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  // 頂点と隣でない辺の距離: 下の辺 (0,0)-(2,0) の上 d の位置に頂点を置く。
  const nearEdge = (d: number): Vec2[] => [
    [0, 0],
    [2, 0],
    [2, 2],
    [1.2, 2],
    [1, d],
    [0.8, 2],
    [0, 2],
  ];
  // 面積 a の直角三角形。
  const tri = (a: number): Vec2[] => [
    [0, 0],
    [1, 0],
    [0, 2 * a],
  ];
  for (const shift of [false, true]) {
    const tag = shift ? '遠い座標' : '近い座標';
    it.each(cases)(`%s(${tag})`, (_n, p, want) => {
      expect(judge(shift ? far(p) : p)).toBe(want);
    });
    it(`頂点どうし・頂点と辺・面積の境界(${tag})`, () => {
      const f = (p: Vec2[]): Vec2[] => (shift ? far(p) : p);
      expect(judge(f(gap(0.0101)))).toBeNull();
      expect(judge(f(gap(0.0099)))).toBe('tooClose');
      expect(judge(f(nearEdge(0.0101)))).toBeNull();
      expect(judge(f(nearEdge(0.0099)))).toBe('tooClose');
      expect(judge(f(tri(0.0101)))).toBeNull();
      expect(judge(f(tri(0.0099)))).toBe('tooSmall');
    });
    if (!shift) {
      it('ちょうど 0.01 は受け付ける(近い座標)', () => {
        expect(judge(gap(0.01))).toBeNull();
        expect(judge(nearEdge(0.01))).toBeNull();
        expect(judge(tri(0.01))).toBeNull();
      });
    }
  }
});

describe('UT-901 内外は偶奇で決め、辺の上の点は内', () => {
  it.each([false, true])('遠い座標 %s', (shift) => {
    const poly = shift ? far(L) : L;
    const at = (x: number, y: number): boolean => pointInPolygon(x + (shift ? FAR[0] : 0), y + (shift ? FAR[1] : 0), poly);
    expect(at(0.5, 3)).toBe(true);
    expect(at(3, 3)).toBe(false);
    expect(at(2, 0)).toBe(true);
    expect(at(4, 1)).toBe(true);
    expect(at(-0.1, 2)).toBe(false);
  });
});

describe('UT-902 面積は相対座標の靴紐の公式の絶対値', () => {
  it('時計回りと反時計回り・L 字・遠い座標', () => {
    const sq: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    expect(polygonArea(sq)).toBe(100);
    expect(polygonArea([...sq].reverse())).toBe(100);
    expect(polygonArea(L)).toBe(7);
    for (const [p, want] of [
      [sq, 100],
      [L, 7],
    ] as const) {
      const f = far(p);
      const rel = translate(f, f[0]![0], f[0]![1]);
      expect(Math.abs(polygonArea(rel) - want) / want).toBeLessThan(1e-12);
    }
  });
});

describe('UT-903 格子の重みは格子とポリゴンの共通部分の面積と重心(凹のポリゴンを含む)', () => {
  it('三角形・L 字・含む・外', () => {
    const t = clipRect(
      [
        [0, 0],
        [1, 0],
        [0, 1],
      ],
      0,
      0,
      1,
      1,
    );
    expect(t.area).toBeCloseTo(0.5, 12);
    expect(t.cx).toBeCloseTo(1 / 3, 12);
    expect(t.cy).toBeCloseTo(1 / 3, 12);
    let sum = 0;
    for (const [x, y, w] of [
      [0, 0, 1],
      [1, 0, 1],
      [0, 1, 1],
      [1, 1, 0],
    ] as const) {
      const c = clipRect(L, x, y, x + 1, y + 1);
      expect(c.area).toBeCloseTo(w, 12);
      if (w > 0) {
        expect(c.cx).toBeCloseTo(x + 0.5, 12);
        expect(c.cy).toBeCloseTo(y + 0.5, 12);
      }
      sum += c.area;
    }
    // L 字の [0,2]² の内の面積は 3。
    expect(Math.abs(sum - 3)).toBeLessThan(1e-9);
    const big: Vec2[] = [
      [-5, -5],
      [5, -5],
      [5, 5],
      [-5, 5],
    ];
    const inner = clipRect(big, 0.2, 0.2, 0.4, 0.4);
    expect(inner.area).toBeCloseTo(0.04, 12);
    expect(inner.cx).toBeCloseTo(0.3, 12);
    expect(clipRect(big, 6, 6, 7, 7).area).toBe(0);
  });
});

describe('UT-904 ノードとの交わりはサイトへ移した箱の x・y を 0.3 m 広げた矩形で見て、z を見ない', () => {
  const poly: Vec2[] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];
  const grown = (x0: number, x1: number, y0: number, y1: number) => rectIntersectsPolygon({ x0: x0 - 0.3, y0: y0 - 0.3, x1: x1 + 0.3, y1: y1 + 0.3 }, poly);
  it('a〜g', () => {
    expect(grown(10.29, 11, 0, 1)).toBe(true);
    expect(grown(10.31, 11, 0, 1)).toBe(false);
    expect(grown(-5, 15, -5, 15)).toBe(true);
    expect(grown(4, 6, 4, 6)).toBe(true);
    expect(grown(-5, 15, 4, 6)).toBe(true);
    // f: z は見ない(矩形は x・y だけ)。g: データセットの箱を z 軸まわり 90° で移すと a の箱。
    const rot = new Matrix4().makeRotationZ(Math.PI / 2);
    const b = siteBox({ min: [0, -11, -1000], max: [1, -10.29, 1000] }, rot);
    expect(b.min[0]).toBeCloseTo(10.29, 9);
    expect(grown(b.min[0], b.max[0], b.min[1], b.max[1])).toBe(true);
  });
});

describe('UT-905 柱の中の割合は矩形とポリゴンの共通部分の面積 ÷ 矩形の面積', () => {
  it('1 と 0.5', () => {
    const poly: Vec2[] = [
      [-100, 0],
      [100, 0],
      [100, 100],
      [-100, 100],
    ];
    expect(rectFractionInPolygon({ x0: 0, y0: 20, x1: 10, y1: 30 }, poly)).toBeCloseTo(1, 12);
    expect(rectFractionInPolygon({ x0: 0, y0: -5, x1: 10, y1: 5 }, poly)).toBeCloseTo(0.5, 12);
  });
});

describe('UT-W500 交わりと間隔の判定の分岐', () => {
  it('重なる・端で触れる・平行・最近点', () => {
    // a. 同一直線上で重なる 2 辺(折り返し)。
    expect(
      validatePolygon(
        [
          [0, 0],
          [2, 0],
          [1, 0],
          [1, 1],
        ],
        false,
      ),
    ).not.toBeNull();
    // b. 端点で触れる隣でない 2 辺。
    expect(
      validatePolygon(
        [
          [0, 0],
          [2, 0],
          [2, 2],
          [1, 0],
        ],
        false,
      ),
    ).not.toBeNull();
    // c. 平行で離れた 2 辺は通る。
    expect(
      validatePolygon(
        [
          [0, 0],
          [2, 0],
          [2, 1],
          [0, 1],
        ],
        true,
      ),
    ).toBeNull();
    // d. 最近点が端点の外側なら端点までの距離、内側なら垂線の長さ。
    expect(pointSegmentDistance([3, 0.005], [0, 0], [2, 0])).toBeCloseTo(Math.hypot(1, 0.005), 12);
    expect(pointSegmentDistance([1, 0.005], [0, 0], [2, 0])).toBeCloseTo(0.005, 12);
    expect(pointSegmentDistance([1, 1], [1, 1], [1, 1])).toBe(0);
  });
});

describe('UT-W501 Sutherland–Hodgman の切り方の分岐', () => {
  it('格子の辺の上の頂点・重なる辺・角だけ・各辺の出入り', () => {
    // a. 頂点が格子の辺の上。
    const a = clipRect(
      [
        [0, 0],
        [1, 0.5],
        [0, 1],
      ],
      0,
      0,
      1,
      1,
    );
    expect(a.area).toBeCloseTo(0.5, 12);
    // b. 辺が格子の辺に重なる。
    const b = clipRect(
      [
        [0, 0],
        [2, 0],
        [2, 1],
        [0, 1],
      ],
      0,
      0,
      1,
      1,
    );
    expect(b.area).toBeCloseTo(1, 12);
    expect(b.cx).toBeCloseTo(0.5, 12);
    // c. 角だけを通る(面積 0 の切れ端で NaN を返さない)。
    const c = clipRect(
      [
        [1, 1],
        [2, 1],
        [2, 2],
      ],
      0,
      0,
      1,
      1,
    );
    expect(c.area).toBe(0);
    expect(Number.isNaN(c.cx)).toBe(false);
    // d. 4 辺をまたぐ菱形: 格子 [0,2]² と菱形 |x−1| + |y−1| ≤ 1.5 の共通部分。
    const d = clipRect(
      [
        [1, -0.5],
        [2.5, 1],
        [1, 2.5],
        [-0.5, 1],
      ],
      0,
      0,
      2,
      2,
    );
    expect(d.area).toBeCloseTo(4 - 4 * 0.125, 12);
    expect(d.cx).toBeCloseTo(1, 12);
    expect(d.cy).toBeCloseTo(1, 12);
  });
});
