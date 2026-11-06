// 1 つの姿勢の当たりの判定(詳細設計 §65.9。単体試験仕様 test-unit/model-physics.yml)。偽の ShapePort と手で並べた代表点の索引で試す。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { judgeContact, type ContactSettings } from '../../../src/renderer/physics/contact.ts';
import { FLOOR, ID, SETTINGS, makeIndex, modelM, other, toI } from './physics-fakes.ts';

const S: ContactSettings = { clearance: SETTINGS.clearance, targets: SETTINGS.targets, outside: SETTINGS.outside };
const at = (p: Vec3) => ({ position: toI(p), quaternion: ID });

describe('UT-7022 点群の当たりは表面への距離がクリアランス未満の点で、支持の点は当たらず、接触点は近い順に 64 まで', () => {
  it('a. 床の上の M(z 0.02)は床の点だけなら当たり無し', () => {
    expect(judgeContact(makeIndex(FLOOR), modelM(), at([0, 0, 0.02]), [], S, true).hit).toBe(false);
  });
  it('b. x 0.269・z 0.3 の点は種類 cloud・接触点 1', () => {
    const r = judgeContact(makeIndex([...FLOOR, [0.269, 0, 0.3]]), modelM(), at([0, 0, 0.02]), [], S, true);
    expect(r).toMatchObject({ hit: true, kind: 'cloud' });
    expect(r.contacts).toHaveLength(1);
  });
  it('c. 側面からクリアランスちょうどの点は当たらない(未満で判定)', () => {
    const r = judgeContact(makeIndex([[0.28125, 0, 0.75]]), modelM(), at([0, 0, 0.5]), [], { ...S, clearance: 0.03125 }, true);
    expect(r.hit).toBe(false);
  });
  it('d. 200 点は接触点つきで近い順の 64 点、打ち切りでは集めない', () => {
    const near = Array.from({ length: 200 }, (_, i): Vec3 => [0.25 + 0.001 + (0.0189 * i) / 199, -0.2 + (0.4 * i) / 199, 0.3]);
    const idx = makeIndex(near);
    const shape = modelM();
    const r = judgeContact(idx, shape, at([0, 0, 0.02]), [], S, true);
    expect(r.contacts).toHaveLength(64);
    const d = r.contacts.map((p) => p[0] - 0.25);
    expect(d).toEqual([...d].sort((a, b) => a - b));
    expect(d[63]!).toBeLessThan(0.25 + 0.001 + 0.0189 * 0.33);
    const before = shape.calls.closest;
    const cut = judgeContact(idx, shape, at([0, 0, 0.02]), [], S, false);
    expect(cut).toMatchObject({ hit: true, kind: 'cloud', contacts: [] });
    expect(shape.calls.closest - before).toBe(1);
  });
  it('e. targets.cloud 偽なら当たり無し', () => {
    const r = judgeContact(makeIndex([[0.269, 0, 0.3]]), modelM(), at([0, 0, 0.02]), [], { ...S, targets: { cloud: false, models: true } }, true);
    expect(r.hit).toBe(false);
  });
});

describe('UT-7023 モデル同士は表示中・読み込み済み・範囲の中・動いていない相手のうち外接箱が重なるものにだけ交差を問う', () => {
  const idx = makeIndex([]);
  it('a. 外接箱が重なり交差を返す B は種類 model・相手 B・接触点は重なりの中心', () => {
    const B = modelM();
    const r = judgeContact(idx, modelM(), at([0, 0, 0]), [other('B', B, [0.4, 0, 0])], S, true);
    expect(r).toMatchObject({ hit: true, kind: 'model', models: ['B'] });
    expect(r.contacts).toHaveLength(1);
    // 重なりは x [0.15, 0.25]・y [−0.25, 0.25]・z [0, 0.5](I では z −1 を足す)
    [0.2, 0, -0.75].forEach((v, a) => expect(r.contacts[0]![a]).toBeCloseTo(v, 9));
  });
  it('b〜g. 非表示・読み込み中・範囲の外・重ならない・いっしょに動く相手には問わず、重なるが交わらない相手は問うが当たり無し', () => {
    const shapes = { C: modelM(), E: modelM(), F: modelM(), G: modelM(), H: modelM() };
    const me = modelM();
    // 交差は自分の形に問う。重なる G にだけ問い、交わらないと答える。
    me.intersectAnswer = false;
    const r = judgeContact(
      idx,
      me,
      at([0, 0, 0]),
      [
        other('C', shapes.C, [0.4, 0, 0], { visible: false }),
        other('D', null, [0.4, 0, 0]),
        other('E', shapes.E, [9, 0, 0]),
        other('F', shapes.F, [2, 0, 0]),
        other('G', shapes.G, [0.4, 0, 0]),
        other('H', shapes.H, [0.4, 0, 0], { moving: true }),
      ],
      S,
      true,
    );
    expect(r.hit).toBe(false);
    expect(me.calls.intersects).toBe(1);
  });
  it('h. targets.models 偽なら交差を問わない', () => {
    const me = modelM();
    const r = judgeContact(idx, me, at([0, 0, 0]), [other('B', modelM(), [0.4, 0, 0])], { ...S, targets: { cloud: true, models: false } }, true);
    expect(r.hit).toBe(false);
    expect(me.calls.intersects).toBe(0);
  });
});

describe('UT-7024 outside が stop で外接箱の 8 隅のどれかが範囲の外なら edge、判定は縁 → 点群 → モデルの順', () => {
  it('a. x の最大 5.25 は edge・接触点 0', () => {
    expect(judgeContact(makeIndex([]), modelM(), at([5, 0, 0.02]), [], S, true)).toEqual({ hit: true, kind: 'edge', contacts: [], models: [] });
  });
  it('b. x の最大 5.0 は edge でない', () => {
    expect(judgeContact(makeIndex([]), modelM(), at([4.75, 0, 0.02]), [], S, true).kind).not.toBe('edge');
  });
  it('c. free なら edge でない', () => {
    expect(judgeContact(makeIndex([]), modelM(), at([5, 0, 0.02]), [], { ...S, outside: 'free' }, true).kind).not.toBe('edge');
  });
  it('d. 範囲の外で点群にも当たる姿勢は edge', () => {
    expect(judgeContact(makeIndex([[5.1, 0, 0.3]]), modelM(), at([5, 0, 0.02]), [], S, true).kind).toBe('edge');
  });
  it('e. 点群とモデルの両方に当たる姿勢を打ち切りでは cloud でモデルの交差を問わない', () => {
    const me = modelM();
    const r = judgeContact(makeIndex([[0.269, 0, 0.3]]), me, at([0, 0, 0.02]), [other('B', modelM(), [0.4, 0, 0.02])], S, false);
    expect(r.kind).toBe('cloud');
    expect(me.calls.intersects).toBe(0);
  });
});
