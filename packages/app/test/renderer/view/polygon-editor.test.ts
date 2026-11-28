// ポリゴンの操作の状態機械と仮の高さ(詳細設計 §11.7・機能設計 §10.4.4)。
import { Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import { EMPTY_EDITOR, addVertex, closePolygon, commitDrag, previewInsert, previewMove, provisionalHeight, removeVertex, type EditorState } from '../../../src/renderer/view/polygon-editor.ts';
import type { Vec2 } from '../../../src/renderer/volume/polygon.ts';

const place = (pts: Vec2[]): EditorState => pts.reduce<EditorState>((s, p) => {
  const r = addVertex(s, p);
  if (!r.ok) throw new Error(r.reason);
  return r.state;
}, EMPTY_EDITOR);

describe('UT-985 置く・閉じるで交差・近すぎ・数・面積に当たる操作は受け付けず、状態を変えない', () => {
  it('a〜f', () => {
    const s = place([[0, 0], [10, 0], [10, 10]]);
    expect(addVertex(s, [5, -5])).toEqual({ ok: false, reason: 'intersect' });
    expect(addVertex(s, [10.005, 10])).toEqual({ ok: false, reason: 'tooClose' });
    const many = place(Array.from({ length: 200 }, (_, i): Vec2 => [100 * Math.cos((2 * Math.PI * i) / 200), 100 * Math.sin((2 * Math.PI * i) / 200)]));
    expect(addVertex(many, [0, 0])).toEqual({ ok: false, reason: 'tooMany' });
    // d. 閉じる辺 (8,2)→(0,0) が辺 (5,0)→(5,5) と交わる形。
    const crossing = place([[0, 0], [5, 0], [5, 5], [-5, 5], [-5, -5], [5, -5], [8, 2]]);
    expect(closePolygon(crossing)).toEqual({ ok: false, reason: 'intersect' });
    const thin = place([[0, 0], [1, 0], [0.5, 0.0101]]);
    expect(closePolygon(thin)).toEqual({ ok: false, reason: 'tooSmall' });
    expect(closePolygon(place([[0, 0], [1, 0]]))).toEqual({ ok: false, reason: 'tooSmall' });
    // 状態は呼び手が保つ(関数は元の状態を書き換えない)。
    expect(s.vertices).toHaveLength(3);
  });
});

describe('UT-986 動かす・足すのドラッグは仮の形と判定を返し、離して拒否なら操作の前に戻す', () => {
  const sq = (): EditorState => {
    const r = closePolygon(place([[0, 0], [10, 0], [10, 10], [0, 10]]));
    if (!r.ok) throw new Error(r.reason);
    return r.state;
  };
  it('a〜e', () => {
    const s = sq();
    const bad = previewMove(s, 2, [-5, 5]);
    expect(bad.issue).toBe('intersect');
    expect(bad.state.vertices[2]).toEqual([-5, 5]);
    expect(commitDrag(bad)).toEqual({ ok: false, reason: 'intersect' });
    // b. 交わる位置を通って交わらない位置で離す。
    previewMove(s, 2, [-5, 5]);
    const good = previewMove(s, 2, [12, 12]);
    expect(commitDrag(good)).toEqual({ ok: true, state: { ...s, vertices: [[0, 0], [10, 0], [12, 12], [0, 10]], selected: 2 } });
    const ins = previewInsert(s, 0, [5, -2]);
    expect(ins.issue).toBeNull();
    expect(ins.state.vertices).toHaveLength(5);
    expect(ins.state.vertices[1]).toEqual([5, -2]);
    const tri = closePolygon(place([[0, 0], [10, 0], [0, 10]]));
    expect(tri.ok && removeVertex(tri.state, 0)).toEqual({ ok: false, reason: 'tooSmall' });
    // e. 消すと辺が交わる凹の五角形。
    const five = closePolygon(place([[0, 0], [10, 0], [10, 10], [5, 1], [0, 10]]));
    expect(five.ok).toBe(true);
    if (five.ok) {
      // 頂点 (10,0) を消すと (0,0)→(10,10) が (5,1)→… と交わる。
      expect(removeVertex(five.state, 1)).toEqual({ ok: false, reason: 'intersect' });
      expect(five.state.vertices).toHaveLength(5);
    }
  });
});

describe('UT-987 仮の高さは描いている点の水平 0.3 m 以内の z の下位 10%、無ければ null', () => {
  it('a・b', () => {
    const matrix = new Matrix4().makeTranslation(100, 0, 0);
    // データセット座標 (0.1, 0, z) の点は、原点 (0, 0, 0) を足して行列で (100.1, 0, z)。
    const positions = Float32Array.from(Array.from({ length: 20 }, (_, i) => [0.1, 0, i + 1]).flat());
    const nodes = [
      { box: { min: [100, -1, 0] as const, max: [101, 1, 20] as const }, offset: [0, 0, 0] as const, matrix, positions },
      { box: { min: [500, 500, 0] as const, max: [501, 501, 1] as const }, offset: [400, 500, 0] as const, matrix, positions: Float32Array.of(0, 0, -9) },
    ];
    expect(provisionalHeight(nodes, 100, 0)).toBe(2);
    expect(provisionalHeight(nodes, 50, 50)).toBeNull();
  });
});
