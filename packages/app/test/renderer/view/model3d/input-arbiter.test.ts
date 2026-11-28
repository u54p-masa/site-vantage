// input-arbiter.ts の step(詳細設計 §14.7、機能設計 §13.11.3)。純関数として直接呼び、事象の時刻と座標を試験が決める。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLICK_MOVE_PX, DOUBLE_CLICK_MS, DOUBLE_CLICK_PX } from '../../../../src/renderer/view/constants.ts';
import {
  type ArbiterCommand,
  type ArbiterContext,
  type ArbiterEvent,
  type ArbiterMode,
  type ArbiterState,
  IDLE,
  RELOCATE_HOLD_TIMEOUT_MS,
  step,
} from '../../../../src/renderer/view/model3d/input-arbiter.ts';

const CTX: ArbiterContext = { relocateMode: false, measureTool: false, menuOpen: false, gizmoHit: false, visibleModels: true };
const ctx = (over: Partial<ArbiterContext> = {}): ArbiterContext => ({ ...CTX, ...over });

const down = (x: number, y: number, button = 0, o: { ctrl?: boolean; time?: number } = {}): ArbiterEvent => ({ type: 'down', x, y, button, ctrl: o.ctrl ?? false, shift: false, alt: false, time: o.time ?? 0 });
const click = (x: number, y: number, button = 0, time = 0): ArbiterEvent => ({ type: 'click', x, y, button, time });
const up = (x: number, y: number, time = 0): ArbiterEvent => ({ type: 'up', x, y, time });
const types = (cs: readonly ArbiterCommand[]): string[] => cs.map((c) => c.type);

/** 事象を順に流し、最後の状態と全部の命令を返す。 */
function run(events: readonly (readonly [ArbiterEvent, ArbiterContext?])[], start: ArbiterState = IDLE): { state: ArbiterState; commands: ArbiterCommand[]; last: readonly ArbiterCommand[] } {
  let state = start;
  const commands: ArbiterCommand[] = [];
  let last: readonly ArbiterCommand[] = [];
  for (const [e, c] of events) {
    const r = step(state, e, c ?? CTX);
    state = r.state;
    last = r.commands;
    commands.push(...r.commands);
  }
  return { state, commands, last };
}

describe('input-arbiter', () => {
  it('UT-1470 step() の押下の優先の順はギズモ → 再配置 → その他(視点へ渡す)', () => {
    const a = step(IDLE, down(10, 10, 0, { ctrl: true }), ctx({ gizmoHit: true, relocateMode: true }));
    expect(a.state.mode).toBe('gizmo');
    expect(a.commands).toEqual([{ type: 'claim' }, { type: 'gizmoBegin', x: 10, y: 10 }]);

    const b = step(IDLE, down(10, 10, 0, { ctrl: true }), ctx({ relocateMode: true }));
    expect(b.state.mode).toBe('relocateHold');
    expect(b.commands).toEqual([{ type: 'claim' }, { type: 'setTimer', ms: 5_000 }]);
    expect(RELOCATE_HOLD_TIMEOUT_MS).toBe(5_000);

    for (const [e, c] of [
      [down(10, 10, 0), ctx({ relocateMode: true })],
      [down(10, 10, 0), ctx()],
      [down(10, 10, 2), ctx({ gizmoHit: true })],
      [down(10, 10, 1), ctx()],
    ] as const) {
      const r = step(IDLE, e, c);
      expect(r.state.mode).toBe('pending');
      expect(r.commands).toEqual([{ type: 'pass' }]);
    }
  });

  it('UT-1471 計測の道具を選んでいる間はギズモの当たりを偽にし、選択とメニューの持ち手は pass だけ', () => {
    const tool = ctx({ measureTool: true, gizmoHit: true, relocateMode: false });
    const forbidden = ['gizmoBegin', 'selectAt', 'openMenu', 'relocateAt'];
    const sequences: (readonly [ArbiterEvent, ArbiterContext])[][] = [
      [[down(10, 10, 0), tool]],
      [[down(10, 10, 0), tool], [click(11, 10, 0), tool]],
      [[down(10, 10, 2), tool], [click(11, 10, 2), tool]],
      [[down(10, 10, 0), tool], [click(10, 10, 0, 0), tool], [down(10, 10, 0, { time: 100 }), tool], [click(10, 10, 0, 100), tool]],
      // 再配置のモードの文脈でも、道具がある間は出さない。
      [[down(10, 10, 0, { ctrl: true }), { ...tool, relocateMode: true }], [click(10, 10, 0, 0), { ...tool, relocateMode: true }], [down(10, 10, 0, { time: 100 }), { ...tool, relocateMode: true }], [click(10, 10, 0, 100), { ...tool, relocateMode: true }]],
    ];
    for (const seq of sequences) {
      const r = run(seq);
      for (const c of r.commands) expect(forbidden).not.toContain(c.type);
      expect(r.commands.every((c) => c.type === 'pass')).toBe(true);
    }
    // 道具を外すとギズモが戻り、押下が gizmoBegin になる。
    expect(types(step(IDLE, down(10, 10, 0), ctx({ gizmoHit: true })).commands)).toEqual(['claim', 'gizmoBegin']);
  });

  it('UT-1472 再配置のモードの左クリックは選択を 400 ms 遅らせ、その間の 3 px 以内の 2 回目で再配置にする', () => {
    const rc = ctx({ relocateMode: true });
    const first = run([
      [down(100, 100, 0, { time: 0 }), rc],
      [click(100, 100, 0, 0), rc],
    ]);
    expect(first.state.mode).toBe('clickWait');
    expect(first.last).toEqual([{ type: 'setTimer', ms: 400 }]);
    expect(types(first.commands)).not.toContain('selectAt');

    for (const [t, dx, ok] of [
      [399, 2, true],
      [400, 3, true],
      [400, 4, false],
    ] as const) {
      const r = run([
        [down(100 + dx, 100, 0, { time: t }), rc],
        [click(100 + dx, 100, 0, t), rc],
      ], first.state);
      if (ok) {
        expect(r.commands).toEqual([{ type: 'pass' }, { type: 'clearTimer' }, { type: 'relocateAt', x: 100 + dx, y: 100 }]);
        expect(r.state.mode).toBe('idle');
      } else {
        expect(types(r.commands)).not.toContain('relocateAt');
        // 1 回目の選択を出し、2 回目を新しいクリックとして待つ。
        expect(r.commands).toContainEqual({ type: 'selectAt', x: 100, y: 100 });
        expect(r.state.mode).toBe('clickWait');
      }
    }
    // 2 回目を送らずに 400 ms の時間切れ。
    const d = step(first.state, { type: 'timeout' }, rc);
    expect(d.commands).toEqual([{ type: 'selectAt', x: 100, y: 100 }]);
    expect(d.state.mode).toBe('idle');
    // ちょうど 3 px は斜めでもユークリッド距離で見る(2.83 は同じ位置、3.16 は違う)。
    expect(types(run([[down(102, 102, 0, { time: 10 }), rc], [click(102, 102, 0, 10), rc]], first.state).commands)).toContain('relocateAt');
    expect(types(run([[down(103, 101, 0, { time: 10 }), rc], [click(103, 101, 0, 10), rc]], first.state).commands)).not.toContain('relocateAt');
  });

  it('UT-1473 右ボタンを 3 px 以内で離すとメニューを開き、3 px を超えたら開かない', () => {
    // 押下の後の移動は持ち手に届かないので、試験は up(取った押下の離し)と move で距離を渡す。
    const press = step(IDLE, down(50, 50, 2), CTX).state;
    for (const [x, y] of [
      [50, 50],
      [53, 50],
      [52, 52],
    ] as const) {
      const r = step(press, up(x, y), CTX);
      expect(r.commands).toEqual([{ type: 'openMenu', x, y }]);
      expect(r.state.mode).toBe('menuOpen');
    }
    const d = step(press, up(53, 51), CTX);
    expect(d.commands).toEqual([]);
    expect(d.state.mode).toBe('idle');
    const e = run([[{ type: 'move', x: 54, y: 50 }], [{ type: 'move', x: 50, y: 50 }], [up(50, 50)]], press);
    expect(e.commands).toEqual([]);
    expect(e.state.mode).toBe('idle');
    // CloudNavigator が判定したクリック(3 px 以内)でも同じに開く。
    expect(step(press, click(51, 51, 2), CTX).commands).toEqual([{ type: 'openMenu', x: 51, y: 51 }]);
  });

  it('UT-1474 通常のモードの左を 3 px 以内で離すとすぐ選び、3 px を超えたら何もしない', () => {
    const press = step(IDLE, down(20, 20, 0), CTX).state;
    const a = step(press, up(23, 20), CTX);
    expect(a.commands).toEqual([{ type: 'selectAt', x: 23, y: 20 }]);
    expect(a.state.mode).toBe('idle');
    expect(types(a.commands)).not.toContain('setTimer');
    const b = step(press, up(23, 21), CTX);
    expect(b.commands).toEqual([]);
    expect(b.state.mode).toBe('idle');
    // ダブルクリックは 2 回の selectAt だけ。
    const dbl = run([[down(20, 20, 0, { time: 0 })], [click(20, 20, 0, 0)], [down(20, 20, 0, { time: 100 })], [click(20, 20, 0, 100)]]);
    expect(dbl.commands.filter((c) => c.type === 'selectAt')).toHaveLength(2);
    expect(types(dbl.commands)).not.toContain('relocateAt');
  });

  it('UT-1475 再配置の Ctrl + 左は離す位置で決め、取り消し・フォーカスの喪失・5 秒で状態を残さない', () => {
    const rc = ctx({ relocateMode: true });
    const hold = step(IDLE, down(10, 10, 0, { ctrl: true }), rc).state;
    expect(hold.mode).toBe('relocateHold');
    const a = step(hold, up(12, 12), rc);
    expect(a.commands).toEqual([{ type: 'clearTimer' }, { type: 'relocateAt', x: 12, y: 12 }]);
    expect(a.state.mode).toBe('idle');
    for (const e of [up(14, 10), { type: 'cancel' }, { type: 'blur' }, { type: 'timeout' }] as ArbiterEvent[]) {
      const r = step(hold, e, rc);
      expect(types(r.commands)).not.toContain('relocateAt');
      expect(r.state.mode).toBe('idle');
      // 後の押下が普通に振り分けられる。
      expect(step(r.state, down(10, 10, 0), CTX).state.mode).toBe('pending');
      expect(step(r.state, down(10, 10, 0, { ctrl: true }), rc).state.mode).toBe('relocateHold');
    }
  });

  it('UT-1476 ギズモのドラッグは始め・動き・終わりの命令を出し、取り消しでも終える', () => {
    const g = ctx({ gizmoHit: true });
    const r = run([[down(0, 0, 0), g], [{ type: 'move', x: 5, y: 0 }], [{ type: 'move', x: 9, y: 0 }], [up(9, 0)]]);
    expect(r.commands).toEqual([
      { type: 'claim' },
      { type: 'gizmoBegin', x: 0, y: 0 },
      { type: 'gizmoDrag', x: 5, y: 0 },
      { type: 'gizmoDrag', x: 9, y: 0 },
      { type: 'gizmoEnd', cancelled: false },
    ]);
    expect(r.state.mode).toBe('idle');
    const c = run([[down(0, 0, 0), g], [{ type: 'move', x: 5, y: 0 }], [{ type: 'cancel' }]]);
    expect(c.last).toEqual([{ type: 'gizmoEnd', cancelled: true }]);
    expect(c.state.mode).toBe('idle');
    expect(types(r.commands)).not.toContain('pass');
    expect(types(c.commands)).not.toContain('pass');
  });

  it('UT-1477 メニューは Escape・外の押下・視点の操作・項目の選択で閉じ、Escape は開いているときだけ受ける', () => {
    const open = ctx({ menuOpen: true });
    const menu = run([[down(5, 5, 2)], [up(5, 5), open]]).state;
    expect(menu.mode).toBe('menuOpen');
    const esc = step(menu, { type: 'key', code: 'Escape' }, open);
    expect(esc.commands).toEqual([{ type: 'closeMenu' }, { type: 'claim' }]);
    for (const e of [down(100, 100, 0), { type: 'viewChange' }, { type: 'menuSelect' }] as ArbiterEvent[]) {
      const r = step(menu, e, open);
      expect(r.commands[0]).toEqual({ type: 'closeMenu' });
      expect(r.state.mode).toBe('idle');
    }
    expect(esc.state.mode).toBe('idle');
    // idle のキーは受けない(計測の持ち手へ渡る)。
    for (const code of ['Escape', 'Enter', 'Delete']) {
      const r = step(IDLE, { type: 'key', code }, CTX);
      expect(r.commands).toEqual([{ type: 'pass' }]);
    }
    // 外からメニューを閉じていたら Escape を受けない。
    expect(step(menu, { type: 'key', code: 'Escape' }, CTX).commands).toEqual([{ type: 'pass' }]);
  });

  it('UT-1478 左の押下を pass するとき、表示中のモデルがあれば lookDelayPx を 3、無ければ 0 にする', () => {
    const withModels = step(IDLE, down(0, 0, 0), ctx({ visibleModels: true })).state;
    expect(withModels.lookDelayPx).toBe(3);
    const without = step(IDLE, down(0, 0, 0), ctx({ visibleModels: false })).state;
    expect(without.lookDelayPx).toBe(0);
    // 右の押下で値を変えない。
    expect(step(withModels, down(0, 0, 2), ctx({ visibleModels: false })).state.lookDelayPx).toBe(3);
    expect(step(without, down(0, 0, 2), ctx({ visibleModels: true })).state.lookDelayPx).toBe(0);
  });

  it('UT-1481 ダブルクリックの 400 ms と 3 px は constants.ts の 1 か所に置いて計測と共有する', () => {
    expect(DOUBLE_CLICK_MS).toBe(400);
    expect(DOUBLE_CLICK_PX).toBe(3);
    expect(CLICK_MOVE_PX).toBe(3);
    const source = readFileSync(join(process.cwd(), 'src/renderer/view/model3d/input-arbiter.ts'), 'utf8');
    const code = source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).not.toMatch(/\b400\b/);
    expect(code).not.toMatch(/(?<![\w.])3(?![\w.])/);
    expect(source).toMatch(/import \{[^}]*CLICK_MOVE_PX[^}]*DOUBLE_CLICK_MS[^}]*DOUBLE_CLICK_PX[^}]*\} from '\.\.\/constants\.ts'/);
  });

  it('UT-W870 input-arbiter の全状態 × 事象の遷移', () => {
    const modes: ArbiterMode[] = ['idle', 'gizmo', 'relocateHold', 'pending', 'clickWait', 'menuOpen'];
    const states: Record<ArbiterMode, ArbiterState> = {
      idle: IDLE,
      gizmo: { mode: 'gizmo', press: { x: 0, y: 0, button: 0, moved: 0 }, first: null, lookDelayPx: 0 },
      relocateHold: { mode: 'relocateHold', press: { x: 0, y: 0, button: 0, moved: 0 }, first: null, lookDelayPx: 0 },
      pending: { mode: 'pending', press: { x: 0, y: 0, button: 0, moved: 0 }, first: null, lookDelayPx: 3 },
      clickWait: { mode: 'clickWait', press: null, first: { x: 0, y: 0, time: 0 }, lookDelayPx: 0 },
      menuOpen: { mode: 'menuOpen', press: null, first: null, lookDelayPx: 0 },
    };
    const events: ArbiterEvent[] = [
      down(1, 1, 0),
      down(1, 1, 0, { ctrl: true }),
      down(1, 1, 2),
      { type: 'move', x: 2, y: 2 },
      up(1, 1, 10),
      up(50, 50, 10),
      click(1, 1, 0, 10),
      click(1, 1, 2, 10),
      { type: 'cancel' },
      { type: 'timeout' },
      { type: 'key', code: 'Escape' },
      { type: 'key', code: 'Enter' },
      { type: 'blur' },
      { type: 'viewChange' },
      { type: 'menuSelect' },
    ];
    const contexts = [ctx(), ctx({ relocateMode: true, gizmoHit: true, menuOpen: true }), ctx({ measureTool: true, menuOpen: true })];
    // 状態を変えずに命令を出さない組(決めた遷移の他)。
    const inert: Partial<Record<ArbiterMode, readonly ArbiterEvent['type'][]>> = {
      idle: ['move', 'up', 'click', 'cancel', 'timeout', 'blur', 'viewChange', 'menuSelect'],
      gizmo: ['timeout', 'viewChange', 'menuSelect', 'click'],
      relocateHold: ['viewChange', 'menuSelect', 'click'],
      pending: ['timeout', 'viewChange', 'menuSelect'],
      clickWait: ['blur', 'viewChange', 'menuSelect'],
      menuOpen: ['move', 'up', 'click', 'cancel', 'timeout', 'blur'],
    };
    for (const mode of modes) {
      for (const e of events) {
        for (const c of contexts) {
          const before = structuredClone(states[mode]);
          const frozen = Object.freeze({ ...states[mode] });
          const r = step(frozen, e, mode === 'menuOpen' ? { ...c, menuOpen: true } : c);
          expect(frozen).toEqual(before);
          expect(modes).toContain(r.state.mode);
          if (inert[mode]?.includes(e.type) === true) {
            expect(r.commands, `${mode} ${e.type}`).toEqual([]);
            expect(r.state, `${mode} ${e.type}`).toEqual(mode === 'menuOpen' || mode === 'idle' ? states[mode] : before);
          }
        }
      }
    }
  });
});

describe('UT-7459 gizmoOnly の間はギズモの当たりの押下だけを受ける', () => {
  it('a〜e', () => {
    const g = ctx({ gizmoOnly: true });
    // a
    const a = run([[down(10, 10), { ...g, gizmoHit: true }], [{ type: 'move', x: 20, y: 10 }, g], [up(20, 10, 5), g]]);
    expect(types(a.commands)).toEqual(['claim', 'gizmoBegin', 'gizmoDrag', 'gizmoEnd']);
    // b
    const b = run([[down(10, 10), g], [click(11, 10, 0, 5), g]]);
    expect(types(b.commands)).toEqual(['pass']);
    // c
    const rg = { ...g, relocateMode: true };
    const c = run([[down(10, 10, 0, { ctrl: true }), rg], [up(10, 10, 5), rg]]);
    expect(c.state.mode).not.toBe('relocateHold');
    expect(types(c.commands)).not.toContain('relocateAt');
    const c2 = run([[down(10, 10, 0, { time: 0 }), rg], [click(10, 10, 0, 10), rg], [down(10, 10, 0, { time: 100 }), rg], [click(10, 10, 0, 110), rg]]);
    expect(types(c2.commands)).not.toContain('relocateAt');
    expect(types(c2.commands)).not.toContain('selectAt');
    // d
    const d = run([[down(10, 10, 2), g], [click(10, 10, 2, 5), g]]);
    expect(types(d.commands)).not.toContain('openMenu');
    // e. gizmoOnly 偽は今までどおり
    const n = ctx({ gizmoOnly: false });
    expect(types(run([[down(10, 10), n], [click(11, 10, 0, 5), n]]).commands)).toContain('selectAt');
    const rn = { ...n, relocateMode: true };
    expect(types(run([[down(10, 10, 0, { ctrl: true }), rn], [up(10, 10, 5), rn]]).commands)).toContain('relocateAt');
    expect(types(run([[down(10, 10, 2), n], [click(10, 10, 2, 5), n]]).commands)).toContain('openMenu');
  });
});
