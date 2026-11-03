// 計測の操作の状態機械(詳細設計 §13.9.1、状態と遷移の正は機能設計 §12.7)。step(state, event) が次の状態と、呼び手が行う命令の列を返す。
// 時刻と座標とピックの結果は事象が運び、内部で時計とカメラを読まない。
import { MEASURE_LIMITS, type MeasureKind, type MeasurePoint, type Measurement, pointCountRange } from '../../shared/measure.ts';

/** クリックの閾値・見回しを遅らせる量(px)。 */
export const CLICK_PX = 3;
/** ダブルクリックの間隔(ms)と距離(px)。 */
export const DOUBLE_CLICK_MS = 400;
export const DOUBLE_CLICK_PX = 3;
/** 点の印の当たり(px)。 */
export const HANDLE_HIT_PX = 8;

export type ToolMode = 'idle' | 'armed' | 'placing' | 'dragging';

interface LastClick {
  readonly x: number;
  readonly y: number;
  readonly time: number;
  /** placed は点を置いた、finished はそのクリックで計測を終えた。 */
  readonly result: 'placed' | 'finished';
}

/** ドラッグを始める前の状態(戻り先)。 */
export interface RestState {
  readonly mode: 'idle' | 'armed' | 'placing';
  readonly kind: MeasureKind | null;
  readonly placing: Measurement | null;
  readonly lastClick: LastClick | null;
}

export interface DragState {
  readonly back: RestState;
  /** 動かしている計測(点を動かした写し)。 */
  readonly measurement: Measurement;
  readonly index: number;
  /** 押した時の点。 */
  readonly original: MeasurePoint;
  readonly startX: number;
  readonly startY: number;
  readonly moved: boolean;
}

export type ToolState = (RestState & { readonly drag?: undefined }) | { readonly mode: 'dragging'; readonly kind: MeasureKind | null; readonly placing: Measurement | null; readonly lastClick: LastClick | null; readonly drag: DragState };

export const IDLE: ToolState = { mode: 'idle', kind: null, placing: null, lastClick: null };

/** 新しい計測の id と名前(呼び手が決める)。 */
export interface Fresh {
  readonly id: string;
  readonly name: string;
}

export type ToolEvent =
  /** 種類の選び。null で外す。full はそのサイトの件数が上限に達している。 */
  | { readonly type: 'arm'; readonly kind: MeasureKind | null; readonly full: boolean }
  | { readonly type: 'click'; readonly x: number; readonly y: number; readonly time: number; readonly hit: MeasurePoint | null; readonly label: string | null; readonly fresh: Fresh }
  | { readonly type: 'hover' }
  | { readonly type: 'handleDown'; readonly x: number; readonly y: number; readonly measurement: Measurement; readonly index: number }
  | { readonly type: 'dragMove'; readonly x: number; readonly y: number; readonly hit: MeasurePoint | null }
  /** 離す。click は離した位置のクリック(押した印から 3 px を超えて動かさずに離したとき、armed・placing では点を置くのに使う)。 */
  | { readonly type: 'up'; readonly click?: Omit<Extract<ToolEvent, { type: 'click' }>, 'type'> }
  | { readonly type: 'key'; readonly code: string; readonly selectedId: string | null }
  | { readonly type: 'stop' };

export type ToolCommand =
  /** 置き終えた計測(保存して選ぶ)。 */
  | { readonly type: 'add'; readonly measurement: Measurement }
  /** 点を動かした計測(保存する)。 */
  | { readonly type: 'update'; readonly measurement: Measurement }
  | { readonly type: 'select'; readonly id: string | null }
  | { readonly type: 'confirmRemove'; readonly id: string };

export interface StepResult {
  readonly state: ToolState;
  readonly commands: readonly ToolCommand[];
  /** キーを受けたか(既定の動作を止める)。 */
  readonly handled: boolean;
}

const result = (state: ToolState, commands: readonly ToolCommand[] = [], handled = false): StepResult => ({ state, commands, handled });

/** 道具を選んでいる間は見回しを 3 px を超えてから始める(§13.9.2)。 */
export function lookDelayPx(state: ToolState): number {
  return state.mode === 'armed' || state.mode === 'placing' ? CLICK_PX : 0;
}

/** 戻り先の状態。 */
function rest(state: ToolState): RestState {
  return { mode: state.mode === 'dragging' ? state.drag.back.mode : state.mode, kind: state.kind, placing: state.placing, lastClick: state.lastClick };
}

function withPoint(m: Measurement, index: number, p: MeasurePoint): Measurement {
  const points = [...m.points];
  points[index] = p;
  return { ...m, points };
}

function finish(state: RestState, m: Measurement, last: LastClick | null): StepResult {
  return result({ mode: 'armed', kind: state.kind, placing: null, lastClick: last === null ? null : { ...last, result: 'finished' } }, [
    { type: 'add', measurement: m },
    { type: 'select', id: m.id },
  ]);
}

const near = (a: LastClick, x: number, y: number, time: number): boolean => time - a.time <= DOUBLE_CLICK_MS && Math.hypot(x - a.x, y - a.y) <= DOUBLE_CLICK_PX;

function click(state: RestState, e: Extract<ToolEvent, { type: 'click' }>): StepResult {
  if (state.mode === 'idle') return result(state, [{ type: 'select', id: e.label }]);
  const kind = state.kind!;
  const range = pointCountRange(kind);
  const last = state.lastClick;
  const double = last !== null && near(last, e.x, e.y, e.time);
  const here: LastClick = { x: e.x, y: e.y, time: e.time, result: 'placed' };
  if (state.mode === 'armed') {
    // 決まった数で終えた直後のダブルクリックの 2 回目は捨てる。
    if (double && last.result === 'finished') return result({ ...state, lastClick: null });
    if (e.hit === null) return result(state);
    const m: Measurement = { id: e.fresh.id, kind, name: e.fresh.name, visible: true, points: [e.hit], createdAt: Math.round(e.time), ...(kind === 'section' ? { width: MEASURE_LIMITS.sectionWidth.default } : {}) };
    if (range.max === 1) return finish(state, m, here);
    return result({ mode: 'placing', kind, placing: m, lastClick: here });
  }
  const placing = state.placing!;
  if (double && last.result === 'placed') {
    // 点を足さずに終える。下限に満たなければ何もしない。
    if (placing.points.length < range.min) return result({ ...state, lastClick: null });
    return finish(state, placing, here);
  }
  if (e.hit === null) return result(state);
  const next: Measurement = { ...placing, points: [...placing.points, e.hit] };
  if (next.points.length >= range.max) return finish(state, next, here);
  return result({ ...state, placing: next, lastClick: here });
}

function key(state: ToolState, e: Extract<ToolEvent, { type: 'key' }>): StepResult {
  if (state.mode === 'dragging') {
    if (e.code !== 'Escape') return result(state);
    // 押した時の点へ戻してやめる。
    return result(state.drag.back, [], true);
  }
  switch (e.code) {
    case 'Enter': {
      if (state.mode !== 'placing') return result(state);
      const m = state.placing!;
      if (m.kind !== 'distance' && m.kind !== 'area') return result(state, [], true);
      if (m.points.length < pointCountRange(m.kind).min) return result(state, [], true);
      return finish(state, m, null);
    }
    case 'Backspace': {
      if (state.mode !== 'placing') return result(state);
      const m = state.placing!;
      if (m.points.length <= 1) return result({ mode: 'armed', kind: state.kind, placing: null, lastClick: null }, [], true);
      return result({ ...state, placing: { ...m, points: m.points.slice(0, -1) }, lastClick: null }, [], true);
    }
    case 'Escape':
      if (state.mode === 'placing') return result({ mode: 'armed', kind: state.kind, placing: null, lastClick: null }, [], true);
      if (state.mode === 'armed') return result(IDLE, [], true);
      return result(state);
    case 'Delete':
      if (state.mode === 'placing' || e.selectedId === null) return result(state);
      return result(state, [{ type: 'confirmRemove', id: e.selectedId }], true);
    default:
      return result(state);
  }
}

/** 状態機械の 1 歩(詳細設計 §13.9.1)。 */
export function step(state: ToolState, e: ToolEvent): StepResult {
  switch (e.type) {
    case 'stop':
      return result(IDLE);
    case 'arm': {
      const base = rest(state.mode === 'dragging' ? state.drag.back : state);
      if (e.kind === null || e.kind === base.kind) return result(IDLE);
      if (e.full) return result({ ...base, mode: base.mode === 'placing' ? 'armed' : base.mode, placing: null });
      return result({ mode: 'armed', kind: e.kind, placing: null, lastClick: null });
    }
    case 'hover':
      return result(state);
    case 'click':
      return state.mode === 'dragging' ? result(state) : click(state, e);
    case 'key':
      return key(state, e);
    case 'handleDown': {
      if (state.mode === 'dragging') return result(state);
      const original = e.measurement.points[e.index];
      if (original === undefined) return result(state);
      return result({ mode: 'dragging', kind: state.kind, placing: state.placing, lastClick: state.lastClick, drag: { back: rest(state), measurement: e.measurement, index: e.index, original, startX: e.x, startY: e.y, moved: false } });
    }
    case 'dragMove': {
      if (state.mode !== 'dragging') return result(state);
      const d = state.drag;
      if (!d.moved && Math.hypot(e.x - d.startX, e.y - d.startY) <= CLICK_PX) return result(state);
      // 拾えない位置では直前の点に留める。
      const measurement = e.hit === null ? d.measurement : withPoint(d.measurement, d.index, e.hit);
      return result({ ...state, drag: { ...d, measurement, moved: true } });
    }
    case 'up': {
      if (state.mode !== 'dragging') return result(state);
      const d = state.drag;
      if (!d.moved) {
        // armed・placing では動かさずに離したら、選んだ計測の印の上でも点を置く(ドラッグは 3 px を超えて動かしたときだけ)。
        if (e.click !== undefined && (d.back.mode === 'armed' || d.back.mode === 'placing')) return click(d.back, { type: 'click', ...e.click });
        return result(d.back);
      }
      if (d.back.mode === 'placing') return result({ ...d.back, placing: d.measurement });
      return result(d.back, [{ type: 'update', measurement: d.measurement }]);
    }
  }
}
