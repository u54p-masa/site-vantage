// measure-tool.ts の状態機械(詳細設計 §13.9.1、状態と遷移の正は機能設計 §12.7)。
import { describe, expect, it } from 'vitest';
import type { MeasureKind, MeasurePoint, Measurement } from '../../../src/shared/measure.ts';
import { IDLE, type ToolEvent, type ToolState, lookDelayPx, step } from '../../../src/renderer/view/measure-tool.ts';

let seq = 0;
const P = (i: number): MeasurePoint => [i, i * 2, i * 3];
/** 当たりのあるクリック(既定は前のクリックから 1 秒後・離れた位置)。 */
const click = (hit: MeasurePoint | null, o: { x?: number; y?: number; time?: number; label?: string | null } = {}): ToolEvent => {
  seq += 1000;
  return { type: 'click', x: o.x ?? seq % 997, y: o.y ?? 0, time: o.time ?? seq, hit, label: o.label ?? null, fresh: { id: `id${seq}`, name: `n${seq}` } };
};
const arm = (kind: MeasureKind | null, full = false): ToolEvent => ({ type: 'arm', kind, full });
const key = (code: string, selectedId: string | null = null): ToolEvent => ({ type: 'key', code, selectedId });
/** 事象を順に当て、最後の結果と命令の全部を返す。 */
function run(state: ToolState, events: ToolEvent[]) {
  let s = state;
  const commands: unknown[] = [];
  let handled = false;
  for (const e of events) {
    const r = step(s, e);
    s = r.state;
    commands.push(...r.commands);
    handled = r.handled;
  }
  return { state: s, commands, handled };
}
const armed = (kind: MeasureKind) => step(IDLE, arm(kind)).state;
const placing = (kind: MeasureKind, n: number) => run(armed(kind), Array.from({ length: n }, (_, i) => click(P(i)))).state;
const sel: Measurement = { id: 'X', kind: 'orthogonal', name: 'X', visible: true, points: [P(0), P(1)], createdAt: 0 };

describe('step', () => {
  it('UT-1125 状態機械: 種類を選ぶ・外す・上限で選べない', () => {
    expect(step(IDLE, arm('polyline')).state).toMatchObject({ mode: 'armed', kind: 'polyline' });
    expect(step(armed('polyline'), arm(null)).state).toEqual(IDLE);
    expect(step(armed('polyline'), arm('areaFree')).state).toMatchObject({ mode: 'armed', kind: 'areaFree' });
    expect(step(armed('polyline'), key('Escape')).state).toEqual(IDLE);
    expect(step(IDLE, arm('point', false)).state.mode).toBe('armed');
    const full = step(IDLE, arm('point', true));
    expect(full.state.mode).toBe('idle');
    expect(full.commands).toEqual([]);
  });

  it('UT-1126 決まった数で終わる種類は最後の点で追加と選択の命令を出し、armed に留まる', () => {
    for (const [kind, n] of [['point', 1], ['orthogonal', 2], ['azimuth', 2], ['section', 2], ['angle', 3], ['circle', 3]] as const) {
      let s = armed(kind);
      for (let i = 0; i < n; i++) {
        const r = step(s, click(P(i)));
        s = r.state;
        if (i < n - 1) {
          expect(r.state.mode, kind).toBe('placing');
          expect(r.commands).toEqual([]);
          continue;
        }
        expect(r.state).toMatchObject({ mode: 'armed', kind });
        const add = r.commands[0] as { type: 'add'; measurement: Measurement };
        expect(r.commands).toEqual([add, { type: 'select', id: add.measurement.id }]);
        expect(add.measurement.kind).toBe(kind);
        expect(add.measurement.points).toEqual(Array.from({ length: n }, (_, j) => P(j)));
        if (kind === 'section') expect(add.measurement.width).toBe(0.5);
        else expect('width' in add.measurement).toBe(false);
      }
    }
  });

  it('UT-1127 当たりの無いクリックは点を置かない', () => {
    const a = armed('polyline');
    expect(step(a, click(null))).toEqual({ state: a, commands: [], handled: false });
    const p = placing('polyline', 1);
    const r = step(p, click(null));
    expect(r.state.placing!.points).toHaveLength(1);
    expect(r.commands).toEqual([]);
  });

  it('UT-1128 距離と面積は Enter とダブルクリックで終え、下限に満たなければ何もしない', () => {
    const noop = (s: ToolState, e: ToolEvent) => {
      const r = step(s, e);
      expect(r.state.mode).toBe('placing');
      expect(r.state.placing!.points).toHaveLength(s.placing!.points.length);
      expect(r.commands).toEqual([]);
    };
    noop(placing('polyline', 1), key('Enter'));
    noop(placing('areaFree', 2), key('Enter'));
    for (const [kind, n] of [['polyline', 3], ['areaFree', 3]] as const) {
      const r = step(placing(kind, n), key('Enter'));
      expect(r.state.mode).toBe('armed');
      expect((r.commands[0] as { measurement: Measurement }).measurement.points).toHaveLength(n);
      expect(r.commands[1]).toMatchObject({ type: 'select' });
    }
    // e〜g: 2 点目のクリックの後の同じ当たりのクリック。
    const second = (dt: number, dx: number) => {
      const s1 = step(armed('polyline'), click(P(0), { x: 0, time: 0 })).state;
      const s2 = step(s1, click(P(1), { x: 50, y: 50, time: 1000 })).state;
      return step(s2, click(P(1), { x: 50 + dx, y: 50, time: 1000 + dt }));
    };
    const e = second(400, 3);
    expect(e.state.mode).toBe('armed');
    expect((e.commands[0] as { measurement: Measurement }).measurement.points).toEqual([P(0), P(1)]);
    for (const [dt, dx] of [[401, 0], [100, 3.01]] as const) {
      const r = second(dt, dx);
      expect(r.state.mode).toBe('placing');
      expect(r.state.placing!.points).toHaveLength(3);
    }
    // h. 1 点目の後の速いクリック。
    const h1 = step(armed('polyline'), click(P(0), { x: 5, time: 0 })).state;
    noop(h1, click(P(0), { x: 5, time: 100 }));
  });

  it('UT-1129 終えた直後のダブルクリックの 2 回目は次の計測を始めない', () => {
    const s1 = step(armed('orthogonal'), click(P(0), { x: 0, time: 0 })).state;
    const done = step(s1, click(P(1), { x: 50, time: 1000 })).state;
    expect(done.mode).toBe('armed');
    const a = step(done, click(P(1), { x: 53, time: 1400 }));
    expect(a.state.mode).toBe('armed');
    expect(a.commands).toEqual([]);
    const b = step(done, click(P(1), { x: 50, time: 1401 }));
    expect(b.state.mode).toBe('placing');
    expect(b.state.placing!.points).toEqual([P(1)]);
    // c. distance をダブルクリックで終えた後の 3 回目の速いクリック。
    let s = step(armed('polyline'), click(P(0), { x: 0, time: 0 })).state;
    s = step(s, click(P(1), { x: 80, time: 1000 })).state;
    s = step(s, click(P(1), { x: 80, time: 1200 })).state;
    expect(s.mode).toBe('armed');
    const c = step(s, click(P(1), { x: 80, time: 1350 }));
    expect(c.state.mode).toBe('armed');
    expect(c.commands).toEqual([]);
  });

  it('UT-1130 点の数が 200 に達したら終える', () => {
    for (const kind of ['polyline', 'areaFree'] as const) {
      const s199 = placing(kind, 199);
      expect(s199.mode).toBe('placing');
      expect(s199.placing!.points).toHaveLength(199);
      const r = step(s199, click(P(199)));
      expect(r.state.mode).toBe('armed');
      expect((r.commands[0] as { measurement: Measurement }).measurement.points).toHaveLength(200);
    }
  });

  it('UT-1131 Backspace は最後の点を取り消し、Escape は置いている計測をやめて道具も外す', () => {
    let s = placing('polyline', 3);
    const seen: (number | string)[] = [];
    for (let i = 0; i < 3; i++) {
      const r = step(s, key('Backspace'));
      expect(r.handled).toBe(true);
      s = r.state;
      seen.push(s.mode === 'placing' ? s.placing!.points.length : s.mode);
    }
    expect(seen).toEqual([2, 1, 'armed']);
    const b = step(placing('areaFree', 2), key('Escape'));
    expect(b.state).toMatchObject({ mode: 'idle', kind: null, placing: null });
    expect(b.handled).toBe(true);
    expect(b.commands).toEqual([]);
    const c = step(armed('polyline'), key('Backspace'));
    expect(c.state.mode).toBe('armed');
    expect(c.commands).toEqual([]);
  });

  it('UT-1132 点のドラッグは離すと更新を 1 回出し、Escape で押した時の点へ戻す', () => {
    const start = run(IDLE, [
      { type: 'handleDown', x: 0, y: 0, measurement: sel, index: 1 },
      { type: 'dragMove', x: 10, y: 0, hit: P(5) },
      { type: 'dragMove', x: 20, y: 0, hit: P(6) },
    ]).state;
    expect(start.mode).toBe('dragging');
    expect(start.mode === 'dragging' && start.drag.measurement.points[1]).toEqual(P(6));
    const a = step(start, { type: 'up' });
    expect(a.state).toEqual(IDLE);
    expect(a.commands).toEqual([{ type: 'update', measurement: { ...sel, points: [P(0), P(6)] } }]);
    const b = step(start, key('Escape'));
    expect(b.state).toEqual(IDLE);
    expect(b.commands).toEqual([]);
    const c = run(start, [{ type: 'dragMove', x: 30, y: 0, hit: null }, { type: 'up' }]);
    expect(c.commands).toEqual([{ type: 'update', measurement: { ...sel, points: [P(0), P(6)] } }]);
    const d = run(IDLE, [{ type: 'handleDown', x: 0, y: 0, measurement: sel, index: 1 }, { type: 'dragMove', x: 3, y: 0, hit: P(9) }, { type: 'up' }]);
    expect(d.state).toEqual(IDLE);
    expect(d.commands).toEqual([]);
  });

  it('UT-1142 armed と placing では印を押して 3 px を超えて動かさずに離すと、その位置のクリックとして点を置く', () => {
    const up = (hit: MeasurePoint | null, time = 5000): ToolEvent => ({ type: 'up', click: { x: 0, y: 0, time, hit, label: null, fresh: { id: 'f', name: 'f' } } });
    const press: ToolEvent = { type: 'handleDown', x: 0, y: 0, measurement: sel, index: 1 };
    // a. armed: 選んだ計測の点の上から距離を始める。
    const a = run(armed('polyline'), [press, { type: 'dragMove', x: 3, y: 0, hit: P(9) }, up(P(1))]);
    expect(a.state.mode).toBe('placing');
    expect(a.state.placing!.points).toEqual([P(1)]);
    expect(a.commands).toEqual([]);
    // b. placing: 選んだ計測の点を 2 点目に置く。
    const p = placing('polyline', 1);
    const b = run(p, [press, up(P(1))]);
    expect(b.state.placing!.points).toEqual([P(0), P(1)]);
    // c. 決まった数で終わる種類はそこで終える。
    const c = run(armed('point'), [press, up(P(1))]);
    expect(c.state.mode).toBe('armed');
    expect(c.commands[0]).toMatchObject({ type: 'add', measurement: { points: [P(1)] } });
    // d. 当たりが無ければ点を置かない。e. idle は何もしない。f. 3 px を超えて動かせばドラッグ(更新)。
    expect(run(armed('polyline'), [press, up(null)]).state.mode).toBe('armed');
    const e = run(IDLE, [press, up(P(1))]);
    expect(e.state).toEqual(IDLE);
    expect(e.commands).toEqual([]);
    const f = run(armed('polyline'), [press, { type: 'dragMove', x: 3.01, y: 0, hit: P(9) }, up(P(9))]);
    expect(f.state.mode).toBe('armed');
    expect(f.commands).toEqual([{ type: 'update', measurement: { ...sel, points: [P(0), P(9)] } }]);
  });

  it('UT-1133 ドラッグの戻り先は押した時の状態で、置いている途中のドラッグは保存しない', () => {
    const a = run(armed('angle'), [{ type: 'handleDown', x: 0, y: 0, measurement: sel, index: 0 }, { type: 'dragMove', x: 10, y: 0, hit: P(7) }, { type: 'up' }]);
    expect(a.state).toMatchObject({ mode: 'armed', kind: 'angle' });
    expect(a.commands).toHaveLength(1);
    const p = placing('polyline', 2);
    const drag = [{ type: 'handleDown', x: 0, y: 0, measurement: p.placing!, index: 0 }, { type: 'dragMove', x: 10, y: 0, hit: P(8) }] as ToolEvent[];
    const b = run(p, [...drag, { type: 'up' }]);
    expect(b.state.mode).toBe('placing');
    expect(b.state.placing!.points).toEqual([P(8), P(1)]);
    expect(b.commands).toEqual([]);
    const c = run(p, [...drag, key('Escape')]);
    expect(c.state.mode).toBe('placing');
    expect(c.state.placing!.points).toEqual([P(0), P(1)]);
  });

  it('UT-1134 ラベルの当たりで選ぶのは idle のクリックだけ', () => {
    expect(step(IDLE, click(null, { label: 'X' })).commands).toEqual([{ type: 'select', id: 'X' }]);
    expect(step(IDLE, click(null)).commands).toEqual([{ type: 'select', id: null }]);
    const c = step(IDLE, click(P(1)));
    expect(c.commands).toEqual([{ type: 'select', id: null }]);
    expect(c.state.mode).toBe('idle');
    const d = step(armed('point'), click(P(1), { label: 'X' }));
    expect(d.commands[0]).toMatchObject({ type: 'add' });
    expect(d.commands).not.toContainEqual({ type: 'select', id: 'X' });
  });

  it('UT-1135 Delete は選んだ計測の削除の確認を出し、止める事象は置いている計測とドラッグを捨てる', () => {
    const a = step(IDLE, key('Delete', 'X'));
    expect(a.commands).toEqual([{ type: 'confirmRemove', id: 'X' }]);
    expect(a.handled).toBe(true);
    expect(step(IDLE, key('Delete')).commands).toEqual([]);
    const stop: ToolEvent = { type: 'stop' };
    for (const s of [placing('polyline', 2), armed('polyline')]) {
      const r = step(s, stop);
      expect(r.state).toEqual(IDLE);
      expect(r.commands).toEqual([]);
    }
    const dragging = run(IDLE, [{ type: 'handleDown', x: 0, y: 0, measurement: sel, index: 1 }, { type: 'dragMove', x: 10, y: 0, hit: P(5) }]).state;
    const d = step(dragging, stop);
    expect(d.state).toEqual(IDLE);
    expect(d.commands).toEqual([]);
    expect(sel.points[1]).toEqual(P(1));
  });

  it('UT-W703 measure-tool の受けない組み合わせは状態をそのまま返す', () => {
    const dragging = run(IDLE, [{ type: 'handleDown', x: 0, y: 0, measurement: sel, index: 1 }]).state;
    const cases: [ToolState, ToolEvent][] = [
      [IDLE, key('Enter')],
      [IDLE, key('Backspace')],
      [IDLE, key('Escape')],
      [IDLE, { type: 'up' }],
      [IDLE, { type: 'dragMove', x: 1, y: 1, hit: P(1) }],
      [armed('polyline'), key('Enter')],
      [armed('polyline'), { type: 'up' }],
      [dragging, click(P(1))],
      [dragging, key('Enter')],
      [dragging, key('Backspace')],
      [IDLE, { type: 'hover' }],
    ];
    for (const [s, e] of cases) {
      const r = step(s, e);
      expect(r.state).toBe(s);
      expect(r.commands).toEqual([]);
    }
  });

  it('lookDelayPx は道具を選んでいる間 3、他は 0', () => {
    expect([lookDelayPx(IDLE), lookDelayPx(armed('point')), lookDelayPx(placing('polyline', 1))]).toEqual([0, 3, 3]);
  });
});
