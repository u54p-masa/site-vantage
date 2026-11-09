// 3D 表示の入力の調停の状態機械(詳細設計 §14.7.2、機能設計 §13.11.3)。
// step(state, event, context) は次の状態と命令の列を返す純関数で、時計・カメラ・拾う口を内部で読まない(当たりの判定の結果は context が運ぶ)。
// 命令は Model3dController がギズモ・拾う口・場面の呼び出しに替える。
import { CLICK_MOVE_PX, DOUBLE_CLICK_MS, DOUBLE_CLICK_PX } from '../constants.ts';

/** 再配置の Ctrl + 左の抑止を解く時間切れ(ms。機能設計 §13.11.3)。 */
export const RELOCATE_HOLD_TIMEOUT_MS = 5_000;
/** 左の押下を pass するとき、表示中のモデルがあれば見回しを遅らせる量(px。詳細設計 §14.7.3)。 */
export const LOOK_DELAY_WITH_MODELS_PX = CLICK_MOVE_PX;

export type ArbiterMode = 'idle' | 'gizmo' | 'relocateHold' | 'pending' | 'clickWait' | 'menuOpen';

/** 押した位置と、そこから動いた最大の量(px)。 */
export interface ArbiterPress {
  readonly x: number;
  readonly y: number;
  readonly button: number;
  readonly moved: number;
}

export interface ArbiterState {
  readonly mode: ArbiterMode;
  /** 押している間の押下(gizmo・relocateHold・pending、clickWait の 2 回目)。 */
  readonly press: ArbiterPress | null;
  /** clickWait の 1 回目のクリック。 */
  readonly first: { readonly x: number; readonly y: number; readonly time: number } | null;
  /** 持ち手の lookDelayPx() が返す値(左の押下を pass したときに決める)。 */
  readonly lookDelayPx: number;
}

export const IDLE: ArbiterState = { mode: 'idle', press: null, first: null, lookDelayPx: 0 };

export interface ArbiterContext {
  /** 操作モードが再配置。 */
  readonly relocateMode: boolean;
  /** 計測の道具を選んでいる。 */
  readonly measureTool: boolean;
  /** 3D 表示のメニューが開いている(外から閉じたら偽)。 */
  readonly menuOpen: boolean;
  /** 押下の位置がギズモのハンドルに当たる(押下のときだけ意味を持つ)。 */
  readonly gizmoHit: boolean;
  /** 表示中のモデルがある。 */
  readonly visibleModels: boolean;
  /** スペースクリアのセッションの間: ギズモの当たりの押下だけを受け、Ctrl の再配置・クリックの選択・メニューを出さない(詳細設計 §62.22)。 */
  readonly gizmoOnly?: boolean;
}

/** 選択・メニュー・再配置を出さない間か(計測の道具・スペースクリアのセッション)。 */
const quiet = (c: ArbiterContext): boolean => c.measureTool || c.gizmoOnly === true;

export type ArbiterEvent =
  | { readonly type: 'down'; readonly x: number; readonly y: number; readonly button: number; readonly ctrl: boolean; readonly shift: boolean; readonly alt: boolean; readonly time: number }
  | { readonly type: 'move'; readonly x: number; readonly y: number }
  /** 取った押下を離した。 */
  | { readonly type: 'up'; readonly x: number; readonly y: number; readonly time: number }
  /** pass した押下を 3 px 以内で離した(CloudNavigator が判定する)。 */
  | { readonly type: 'click'; readonly x: number; readonly y: number; readonly button: number; readonly time: number }
  /** pointercancel・lostpointercapture。 */
  | { readonly type: 'cancel' }
  /** window の blur。 */
  | { readonly type: 'blur' }
  /** setTimer で置いた時計が切れた。 */
  | { readonly type: 'timeout' }
  | { readonly type: 'key'; readonly code: string }
  /** 利用者が視点を動かした。 */
  | { readonly type: 'viewChange' }
  /** メニューの項目を選んだ。 */
  | { readonly type: 'menuSelect' };

export type ArbiterCommand =
  | { readonly type: 'claim' }
  | { readonly type: 'pass' }
  | { readonly type: 'gizmoBegin'; readonly x: number; readonly y: number }
  | { readonly type: 'gizmoDrag'; readonly x: number; readonly y: number }
  /** cancelled なら押した時の変形へ戻す。 */
  | { readonly type: 'gizmoEnd'; readonly cancelled: boolean }
  | { readonly type: 'relocateAt'; readonly x: number; readonly y: number }
  | { readonly type: 'selectAt'; readonly x: number; readonly y: number }
  | { readonly type: 'openMenu'; readonly x: number; readonly y: number }
  | { readonly type: 'closeMenu' }
  | { readonly type: 'setTimer'; readonly ms: number }
  | { readonly type: 'clearTimer' };

export interface ArbiterStep {
  readonly state: ArbiterState;
  readonly commands: readonly ArbiterCommand[];
}

const CLAIM: ArbiterCommand = { type: 'claim' };
const PASS: ArbiterCommand = { type: 'pass' };
const CLEAR_TIMER: ArbiterCommand = { type: 'clearTimer' };

const same = (state: ArbiterState, commands: readonly ArbiterCommand[] = []): ArbiterStep => ({ state, commands });
const idle = (state: ArbiterState, commands: readonly ArbiterCommand[] = []): ArbiterStep => ({ state: { ...IDLE, lookDelayPx: state.lookDelayPx }, commands });
const within = (dx: number, dy: number, px: number): boolean => Math.hypot(dx, dy) <= px;
const moved = (p: ArbiterPress, x: number, y: number): number => Math.max(p.moved, Math.hypot(x - p.x, y - p.y));

/** 押下を順 1・2 に当て、当たらなければ視点の操作へ渡す(機能設計 §13.11.3 の順)。first は clickWait の 1 回目を持ち越す。 */
function dispatchDown(state: ArbiterState, e: Extract<ArbiterEvent, { type: 'down' }>, c: ArbiterContext, first: ArbiterState['first']): ArbiterStep {
  const press: ArbiterPress = { x: e.x, y: e.y, button: e.button, moved: 0 };
  const left = e.button === 0;
  // 計測の道具を選んでいる間はギズモの当たりを常に偽にし、再配置も受けない(詳細設計 §14.7.3)。
  if (left && !c.measureTool && c.gizmoHit) {
    return { state: { mode: 'gizmo', press, first: null, lookDelayPx: state.lookDelayPx }, commands: [...(first === null ? [] : [CLEAR_TIMER]), CLAIM, { type: 'gizmoBegin', x: e.x, y: e.y }] };
  }
  if (left && !quiet(c) && c.relocateMode && e.ctrl) {
    return { state: { mode: 'relocateHold', press, first: null, lookDelayPx: state.lookDelayPx }, commands: [...(first === null ? [] : [CLEAR_TIMER]), CLAIM, { type: 'setTimer', ms: RELOCATE_HOLD_TIMEOUT_MS }] };
  }
  const lookDelayPx = left ? (c.visibleModels ? LOOK_DELAY_WITH_MODELS_PX : 0) : state.lookDelayPx;
  return { state: { mode: first === null ? 'pending' : 'clickWait', press, first, lookDelayPx }, commands: [PASS] };
}

/** 3 px 以内で離した押下(pending)の振り分け。 */
function released(state: ArbiterState, x: number, y: number, button: number, time: number, c: ArbiterContext): ArbiterStep {
  // 計測の道具の間は選択もメニューも出さない(順 3 の計測が受ける)。スペースクリアのセッションの間も出さない(§62.22)。
  if (quiet(c)) return idle(state);
  if (button === 0) {
    if (c.relocateMode) return { state: { mode: 'clickWait', press: null, first: { x, y, time }, lookDelayPx: state.lookDelayPx }, commands: [{ type: 'setTimer', ms: DOUBLE_CLICK_MS }] };
    return idle(state, [{ type: 'selectAt', x, y }]);
  }
  if (button === 2) return { state: { ...IDLE, mode: 'menuOpen', lookDelayPx: state.lookDelayPx }, commands: [{ type: 'openMenu', x, y }] };
  return idle(state);
}

/** 入力の調停の 1 歩。引数の state を書き換えない。 */
export function step(state: ArbiterState, event: ArbiterEvent, context: ArbiterContext): ArbiterStep {
  // 外からメニューを閉じていたら idle として扱う。
  const s: ArbiterState = state.mode === 'menuOpen' && !context.menuOpen ? { ...IDLE, lookDelayPx: state.lookDelayPx } : state;
  switch (s.mode) {
    case 'idle':
      if (event.type === 'down') return dispatchDown(s, event, context, null);
      if (event.type === 'key') return same(s, [PASS]);
      return same(s);

    case 'gizmo':
      switch (event.type) {
        case 'move':
          return same({ ...s, press: s.press === null ? null : { ...s.press, moved: moved(s.press, event.x, event.y) } }, [{ type: 'gizmoDrag', x: event.x, y: event.y }]);
        case 'up':
          return idle(s, [{ type: 'gizmoEnd', cancelled: false }]);
        case 'cancel':
        case 'blur':
          return idle(s, [{ type: 'gizmoEnd', cancelled: true }]);
        case 'key':
          return event.code === 'Escape' ? idle(s, [{ type: 'gizmoEnd', cancelled: true }, CLAIM]) : same(s, [PASS]);
        case 'down':
          return same(s, [CLAIM]);
        default:
          return same(s);
      }

    case 'relocateHold':
      switch (event.type) {
        case 'move':
          return same({ ...s, press: s.press === null ? null : { ...s.press, moved: moved(s.press, event.x, event.y) } });
        case 'up':
          if (s.press !== null && moved(s.press, event.x, event.y) <= CLICK_MOVE_PX) return idle(s, [CLEAR_TIMER, { type: 'relocateAt', x: event.x, y: event.y }]);
          return idle(s, [CLEAR_TIMER]);
        case 'cancel':
        case 'blur':
          return idle(s, [CLEAR_TIMER]);
        case 'timeout':
          return idle(s);
        case 'key':
          return same(s, [PASS]);
        case 'down':
          return same(s, [CLAIM]);
        default:
          return same(s);
      }

    case 'pending':
      switch (event.type) {
        case 'down':
          return dispatchDown(s, event, context, null);
        case 'move':
          return same({ ...s, press: s.press === null ? null : { ...s.press, moved: moved(s.press, event.x, event.y) } });
        case 'up':
        case 'click': {
          const p = s.press;
          const button = event.type === 'click' ? event.button : (p?.button ?? 0);
          if (p !== null && moved(p, event.x, event.y) > CLICK_MOVE_PX) return idle(s);
          return released(s, event.x, event.y, button, event.time, context);
        }
        case 'cancel':
        case 'blur':
          return idle(s);
        case 'key':
          return same(s, [PASS]);
        default:
          // 視点の操作は押下の後の見回しで、状態を変えない(3 px を超えたかは離す位置で見る)。
          return same(s);
      }

    case 'clickWait': {
      const first = s.first;
      if (first === null) return idle(s);
      switch (event.type) {
        case 'down':
          return dispatchDown(s, event, context, first);
        case 'move':
          return same({ ...s, press: s.press === null ? null : { ...s.press, moved: moved(s.press, event.x, event.y) } });
        case 'up':
        case 'click': {
          const p = s.press;
          const button = event.type === 'click' ? event.button : (p?.button ?? 0);
          if (p !== null && moved(p, event.x, event.y) > CLICK_MOVE_PX) return same({ ...s, press: null });
          const delayed: ArbiterCommand = { type: 'selectAt', x: first.x, y: first.y };
          if (quiet(context)) return idle(s, [CLEAR_TIMER]);
          if (button === 0 && event.time - first.time <= DOUBLE_CLICK_MS && within(event.x - first.x, event.y - first.y, DOUBLE_CLICK_PX)) {
            // 2 回目のクリック: 選択を出さずに再配置にする(詳細設計 §14.7.3)。
            return idle(s, [CLEAR_TIMER, { type: 'relocateAt', x: event.x, y: event.y }]);
          }
          // ダブルクリックにならない: 1 回目の選択を出してから、この離しを新しいクリックとして扱う。
          const rest = released({ ...s, mode: 'pending', press: null, first: null }, event.x, event.y, button, event.time, context);
          return { state: rest.state, commands: [CLEAR_TIMER, delayed, ...rest.commands] };
        }
        case 'timeout':
          return idle(s, [{ type: 'selectAt', x: first.x, y: first.y }]);
        case 'cancel':
          return same({ ...s, press: null });
        case 'key':
          return same(s, [PASS]);
        default:
          return same(s);
      }
    }

    case 'menuOpen':
      switch (event.type) {
        case 'key':
          return event.code === 'Escape' ? idle(s, [{ type: 'closeMenu' }, CLAIM]) : same(s, [PASS]);
        case 'down':
          return idle(s, [{ type: 'closeMenu' }, PASS]);
        case 'viewChange':
        case 'menuSelect':
          return idle(s, [{ type: 'closeMenu' }]);
        default:
          return same(s);
      }
  }
}
