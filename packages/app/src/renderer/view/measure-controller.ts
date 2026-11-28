// 計測の配線(詳細設計 §13.5.4・§13.7.1・§13.9・§13.10)。状態機械・ピック・描画の列・断面の走査をつなぎ、ポインタとキーを受ける。Angular を知らない。
// 計測の列は setMeasurements で写しを受け、命令はイベントで返す。点を動かしている間は自分の写しの点を使い、離して更新を出すまで外からの列で上書きしない。
import { MEASURE_LIMITS, type MeasureKind, type MeasurePoint, type Measurement } from '../../shared/measure.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { type ClaimPress, type PointerClaim, isPlainLeft } from './cloud-navigator.ts';
import { type DrawCamera, type DrawDisplay, type DrawItem, type LabelFormatter, drawList, projectPoint } from './measure-draw.ts';
import { constrainPoint } from './measure-plane.ts';
import { SECTION_STEP_POINTS, SectionScan, type SectionResult } from './measure-section.ts';
import { HANDLE_HIT_PX, IDLE, type ToolCommand, type ToolEvent, type ToolMode, type ToolState, lookDelayPx, step } from './measure-tool.ts';
import { type DrawnNode, PICK_RADIUS_PX, type PickHit, type Pickable, pickNearest } from './pick.ts';
import type { ViewEngine } from './view-engine.ts';

/** ピックと描画に使うカメラ(詳細設計 §13.5.1)。 */
export interface MeasureCamera extends DrawCamera {
  /** 視点(サイト座標)。 */
  readonly position: Vec3;
  /** 縦の焦点距離(px)。 */
  readonly focalPx: number;
  /** 画面の px の視線の単位の向き。 */
  rayDirection(x: number, y: number): Vec3;
  /** 画面の px の光線(在れば起点も px ごと。平行投影。詳細設計 §53.6)。 */
  ray?(x: number, y: number): { readonly origin: Vec3; readonly dir: Vec3 };
  /** 平行投影(PickQuery.ortho と同じ)。 */
  readonly ortho?: { readonly metersPerPx: number };
}

/** 描画の列の書き手(measure-overlay.ts)。 */
export interface MeasureWriter {
  render(items: readonly DrawItem[]): void;
  /** 書いたラベルの矩形でクリックの当たりを答える(最後に書いたものが上)。 */
  labelAt(x: number, y: number): string | null;
}

export type SectionState =
  | { readonly id: string; readonly status: 'scanning'; readonly scanned: number; readonly total: number }
  | { readonly id: string; readonly status: 'done'; readonly result: SectionResult; readonly stale: boolean };

export interface MeasureControllerEvents {
  add(measurement: Measurement): void;
  update(measurement: Measurement): void;
  select(id: string | null): void;
  confirmRemove(id: string): void;
  /** 選んでいる種類が変わった(止める事象で外れたときも)。 */
  tool(kind: MeasureKind | null): void;
  section(state: SectionState | null): void;
  /** カーソルの形('' は既定)。 */
  cursor(cursor: string): void;
  /** ラベルのクリックの受け手(画面から拾うモード。詳細設計 §63.5.2)。真を返すと引き取り、計測を選ばない。 */
  labelClick?(id: string): boolean;
  /** 置いている途中の計測が変わった(点のドラッグ中は動かしている写し。2D フロアマップが描く。詳細設計 §13.17.2)。 */
  placing?(measurement: Measurement | null): void;
  /** 点を動かしている保存済みの計測の写しが変わった(離す・戻すと null。2D フロアマップが描く。詳細設計 §13.21.2)。 */
  preview?(measurement: Measurement | null): void;
}

export interface MeasureControllerDeps {
  readonly frames: Pick<ViewEngine, 'onBeforeRender' | 'requestRender'>;
  /** カメラが無ければ null。 */
  camera(): MeasureCamera | null;
  pickables(): readonly Pickable[];
  /** 断面の走査に使う描いているノードと、その組の版。 */
  drawnNodes(): readonly DrawnNode[];
  drawnVersion(): number;
  /** 視点を動かしている間は真(ホバーのピックをしない)。 */
  moving(): boolean;
  readonly writer: MeasureWriter;
  readonly events: MeasureControllerEvents;
  /** 新しい計測の既定の名前。 */
  nameFor(kind: MeasureKind): string;
  newId(): string;
  /** ホバーの道具を出さない間(全体の移動のギズモのハンドルの上。省けば偽。機能設計 §12.18.3)。 */
  toolsBlocked?(): boolean;
  /** クロップの外の点を落とす口(このブランチでは渡さない)。 */
  readonly accept?: (p: Vec3) => boolean;
}

/** 試験の口が読む道具の状態。 */
export interface ToolSnapshot {
  readonly mode: ToolMode;
  readonly kind: MeasureKind | null;
  readonly placing: Measurement | null;
}

export class MeasureController implements PointerClaim {
  readonly #deps: MeasureControllerDeps;
  #state: ToolState = IDLE;
  #list: readonly Measurement[] = [];
  #selectedId: string | null = null;
  #labels: LabelFormatter = { main: () => '', segment: () => '', total: () => '' };
  /** 最新のホバーの位置と、まだピックしていないか。 */
  #hover: readonly [number, number] | null = null;
  #hoverDirty = false;
  #candidate: MeasurePoint | null = null;
  /** 面へ寄せる前に拾った点(寄せた点と違うときだけ。青の点線)。 */
  #guide: MeasurePoint | null = null;
  /** 印の上にいる(カーソルの形)。 */
  #overHandle = false;
  #cursor = '';
  /** 走っている断面の走査の印。 */
  #scanToken: object | null = null;
  #section: SectionState | null = null;
  #sectionVersion = 0;
  /** 表示の設定(名前・区間の長さ・カーソルの座標・補助平面。機能設計 §12.18.5)。 */
  #display: DrawDisplay = { names: false, segments: true, cursor: false, plane: false };
  /** ホバーの道具を出す計測(道具を選んでいないときにラベルの上にいる。機能設計 §12.18.3)。 */
  #hoverId: string | null = null;
  /** ギズモで動かしている間の写し(描画と印に使い、離すまで外の列で上書きしない。機能設計 §12.18.1)。 */
  #preview: Measurement | null = null;

  constructor(deps: MeasureControllerDeps) {
    this.#deps = deps;
  }

  get state(): ToolState {
    return this.#state;
  }

  /** 道具を選んでいる(置いている途中・点のドラッグ中を含む。待機でない)。パノラマの表示の入力の振り分けが読む(詳細設計 §13.15.2)。 */
  get active(): boolean {
    return this.#state.mode !== 'idle';
  }

  get candidate(): MeasurePoint | null {
    return this.#candidate;
  }

  snapshot(): ToolSnapshot {
    const s = this.#state;
    return { mode: s.mode, kind: s.kind, placing: s.mode === 'dragging' && s.drag.back.mode === 'placing' ? s.drag.measurement : s.placing };
  }

  /** 計測の写しと選択を受ける。 */
  setMeasurements(list: readonly Measurement[], selectedId: string | null): void {
    this.#list = list;
    this.#selectedId = selectedId;
    this.#deps.frames.requestRender();
  }

  setDisplay(display: DrawDisplay): void {
    this.#display = display;
    this.#deps.frames.requestRender();
  }

  /** ギズモで動かしている計測の写し(null で外の列へ戻す)。 */
  setPreview(m: Measurement | null): void {
    this.#preview = m;
    this.#deps.frames.requestRender();
  }

  /** ホバーの道具を出している計測(試験の口)。 */
  get hoverId(): string | null {
    return this.#hoverId;
  }

  /** 最後のホバーの位置で拾った点(Ctrl+V の貼る先。canvas の外・拾えなければ null。機能設計 §12.18.2)。 */
  hoverPoint(): MeasurePoint | null {
    const h = this.#hover;
    return h === null ? null : (this.pickAt(h[0], h[1])?.point ?? null);
  }

  setFormatter(labels: LabelFormatter): void {
    this.#labels = labels;
    this.#deps.frames.requestRender();
  }

  /** 種類のボタン(null で外す)。 */
  setTool(kind: MeasureKind | null): void {
    if (kind === this.#state.kind && this.#state.mode !== 'idle') return;
    if (kind === null && this.#state.mode === 'idle') return;
    this.#apply({ type: 'arm', kind, full: this.#list.length >= MEASURE_LIMITS.perSite });
    // 上限で選べなかったときも、呼び手の写しを今の種類へ戻す。
    const now = this.#state.mode === 'idle' ? null : this.#state.kind;
    if (now !== kind) this.#deps.events.tool(now);
  }

  /** 止める(サイトの切り替え・データセットの表示の切り替え・入力の止め)。置いている計測とドラッグを捨て、道具を外す。 */
  stop(): void {
    if (this.#state.mode === 'idle') return;
    this.#apply({ type: 'stop' });
  }

  #apply(event: ToolEvent): boolean {
    const before = this.#state;
    const placingBefore = this.snapshot().placing;
    const previewBefore = this.#dragPreview();
    const r = step(before, event);
    this.#state = r.state;
    for (const c of r.commands) this.#command(c);
    if (before.kind !== r.state.kind || (before.mode === 'idle') !== (r.state.mode === 'idle')) this.#deps.events.tool(r.state.mode === 'idle' ? null : r.state.kind);
    const placingAfter = this.snapshot().placing;
    if (placingAfter !== placingBefore) this.#deps.events.placing?.(placingAfter);
    const previewAfter = this.#dragPreview();
    if (previewAfter !== previewBefore) this.#deps.events.preview?.(previewAfter);
    if (r.state.mode === 'idle' || r.state.mode === 'dragging') this.#setCandidate(null);
    this.#hoverDirty = true;
    this.#updateCursor();
    this.#deps.frames.requestRender();
    return r.handled;
  }

  /** 点を動かしている保存済みの計測の写し(置いている途中の計測のドラッグは placing で知らせるので含めない)。 */
  #dragPreview(): Measurement | null {
    const s = this.#state;
    return s.mode === 'dragging' && s.drag.back.mode !== 'placing' ? s.drag.measurement : null;
  }

  #command(c: ToolCommand): void {
    const e = this.#deps.events;
    switch (c.type) {
      case 'add':
        e.add(c.measurement);
        break;
      case 'update':
        e.update(c.measurement);
        break;
      case 'select':
        e.select(c.id);
        break;
      case 'confirmRemove':
        e.confirmRemove(c.id);
        break;
    }
  }

  #updateCursor(): void {
    const mode = this.#state.mode;
    const cursor = mode === 'dragging' ? 'grabbing' : this.#overHandle ? 'grab' : mode === 'armed' || mode === 'placing' ? 'crosshair' : '';
    if (cursor === this.#cursor) return;
    this.#cursor = cursor;
    this.#deps.events.cursor(cursor);
  }

  /** 描く計測の列(ドラッグ中は動かしている写しを使う)。 */
  #shown(): { readonly list: readonly Measurement[]; readonly placing: Measurement | null } {
    const s = this.#state;
    const pv = this.#preview;
    if (pv !== null && s.mode !== 'dragging') return { list: this.#list.map((m) => (m.id === pv.id ? pv : m)), placing: s.placing };
    if (s.mode !== 'dragging') return { list: this.#list, placing: s.placing };
    const d = s.drag;
    if (d.back.mode === 'placing') return { list: this.#list, placing: d.measurement };
    return { list: this.#list.map((m) => (m.id === d.measurement.id ? d.measurement : m)), placing: s.placing };
  }

  /** 候補を置く: 置いている計測があれば次の点として面へ寄せ、寄せた点と拾った点が違えば青の点線の起点を控える。 */
  #setCandidate(raw: MeasurePoint | null): void {
    const placing = this.#state.mode === 'placing' ? this.#state.placing : null;
    const q = raw === null || placing === null ? raw : constrainPoint(placing.kind, placing.points, placing.points.length, raw);
    this.#candidate = q;
    this.#guide = raw !== null && q !== null && q !== raw && Math.hypot(q[0] - raw[0], q[1] - raw[1], q[2] - raw[2]) > 1e-9 ? raw : null;
  }

  /** px が置いている計測の始点の印(8 px の中)の上か(多角形を閉じる)。 */
  #onFirst(x: number, y: number): boolean {
    const s = this.#state;
    const placing = s.mode === 'placing' ? s.placing : s.mode === 'dragging' && s.drag.back.mode === 'placing' ? s.drag.back.placing : null;
    const first = placing?.points[0];
    const cam = this.#deps.camera();
    if (first === undefined || cam === null) return false;
    const q = projectPoint(cam, first);
    return q !== null && Math.hypot(q.x - x, q.y - y) <= HANDLE_HIT_PX * (1 + 1e-9);
  }

  /** 指定した px のピック。カメラが無ければ null。 */
  pickAt(x: number, y: number): PickHit | null {
    const cam = this.#deps.camera();
    if (cam === null) return null;
    return pickNearest(this.#deps.pickables(), {
      x,
      y,
      radius: PICK_RADIUS_PX,
      width: cam.width,
      height: cam.height,
      viewProjection: cam.viewProjection,
      near: cam.near,
      ray: this.#ray(cam, x, y),
      focalPx: cam.focalPx,
      ...(cam.ortho === undefined ? {} : { ortho: cam.ortho }),
      ...(this.#deps.accept === undefined ? {} : { accept: this.#deps.accept }),
    });
  }

  #ray(cam: MeasureCamera, x: number, y: number): { readonly origin: Vec3; readonly direction: Vec3 } {
    const r = cam.ray?.(x, y);
    return r === undefined ? { origin: cam.position, direction: cam.rayDirection(x, y) } : { origin: r.origin, direction: r.dir };
  }

  /** 点の画面の px(近平面より手前は null)。 */
  screenOf(points: readonly MeasurePoint[]): ({ readonly x: number; readonly y: number } | null)[] {
    const cam = this.#deps.camera();
    return points.map((p) => {
      if (cam === null) return null;
      const q = projectPoint(cam, p);
      return q === null ? null : { x: q.x, y: q.y };
    });
  }

  /** 印の当たり: 選んだ計測と置いている計測の点だけを見て、画面で近い方を取る。 */
  #handleAt(x: number, y: number): { readonly measurement: Measurement; readonly index: number } | null {
    const cam = this.#deps.camera();
    if (cam === null) return null;
    const { list, placing } = this.#shown();
    const targets: Measurement[] = [];
    const selected = list.find((m) => m.id === this.#selectedId && m.visible);
    if (selected !== undefined && selected.id !== placing?.id) targets.push(selected);
    if (placing !== null) targets.push(placing);
    let best: { measurement: Measurement; index: number } | null = null;
    // ちょうど 8 px を行列の丸めで落とさないよう、10⁻⁹ の比だけ許す。
    let bestD = HANDLE_HIT_PX * (1 + 1e-9);
    for (const m of targets) {
      m.points.forEach((p, index) => {
        const q = projectPoint(cam, p);
        if (q === null) return;
        const d = Math.hypot(q.x - x, q.y - y);
        if (d <= bestD) {
          bestD = d;
          best = { measurement: m, index };
        }
      });
    }
    return best;
  }

  // ---- PointerClaim ----

  /** 左ボタンで修飾キーの無い押下だけを受ける(他のボタン・修飾キーは 3D モデルと視点の操作へ渡す。詳細設計 §13.9.2・§14.7.1)。 */
  down(x: number, y: number, _time?: number, press?: ClaimPress): boolean {
    if (!isPlainLeft(press)) return false;
    const hit = this.#handleAt(x, y);
    if (hit === null) return false;
    this.#apply({ type: 'handleDown', x, y, measurement: hit.measurement, index: hit.index });
    return true;
  }

  move(x: number, y: number): void {
    if (this.#state.mode !== 'dragging') return;
    this.#apply({ type: 'dragMove', x, y, hit: this.pickAt(x, y)?.point ?? null });
  }

  up(x: number, y: number, time: number): void {
    const s = this.#state;
    // 動かさずに離したら、armed・placing ではその位置のクリックとして点を置く(状態機械が決める)。
    const back = s.mode === 'dragging' && !s.drag.moved ? s.drag.back : null;
    if (back === null || back.mode === 'idle' || back.kind === null) {
      this.#apply({ type: 'up' });
      return;
    }
    this.#apply({ type: 'up', click: { x, y, time, hit: this.pickAt(x, y)?.point ?? null, label: null, fresh: { id: this.#deps.newId(), name: this.#deps.nameFor(back.kind) }, onFirst: this.#onFirst(x, y) } });
  }

  cancel(): void {
    if (this.#state.mode === 'dragging') this.#apply({ type: 'key', code: 'Escape', selectedId: this.#selectedId });
  }

  hover(x: number | null, y: number | null): void {
    this.#hover = x === null || y === null ? null : [x, y];
    this.#hoverDirty = true;
    const over = this.#hover !== null && this.#handleAt(this.#hover[0], this.#hover[1]) !== null;
    if (over !== this.#overHandle) {
      this.#overHandle = over;
      this.#updateCursor();
    }
    const hadCandidate = this.#candidate !== null;
    if (this.#hover === null) this.#setCandidate(null);
    // ホバーの道具: 道具を選んでいない間に、計測のラベルの上にいる(印の上は点のドラッグを優先して出さない)。
    const tools = this.#hover !== null && this.#state.mode === 'idle' && !over && !this.#deps.moving() && this.#deps.toolsBlocked?.() !== true ? this.#deps.writer.labelAt(this.#hover[0], this.#hover[1]) : null;
    if (tools !== this.#hoverId) {
      this.#hoverId = tools;
      this.#deps.frames.requestRender();
    }
    // 候補の輪を求める状態(道具を選んでいる・取っ手の上)か、出している輪を消すときだけ描き直す。他のホバーで点群ごと描き直さない(詳細設計 §21.4.14)。
    const mode = this.#state.mode;
    if (mode === 'armed' || mode === 'placing' || over || hadCandidate) this.#deps.frames.requestRender();
  }

  click(x: number, y: number, time: number, press?: ClaimPress): void {
    const s = this.#state;
    if (s.mode === 'dragging' || !isPlainLeft(press)) return;
    const armed = s.mode === 'armed' || s.mode === 'placing';
    const hit = armed ? (this.pickAt(x, y)?.point ?? null) : null;
    // ラベルで選ぶのは道具を選んでいないときだけ(§13.9.1)。
    const label = armed ? null : this.#deps.writer.labelAt(x, y);
    if (label !== null && this.#deps.events.labelClick?.(label) === true) return;
    const kind = s.kind;
    const fresh = armed && kind !== null ? { id: this.#deps.newId(), name: this.#deps.nameFor(kind) } : { id: '', name: '' };
    this.#apply({ type: 'click', x, y, time, hit, label, fresh, onFirst: armed && this.#onFirst(x, y) });
  }

  /**
   * 2D フロアマップのクリックで点を置く(詳細設計 §13.17.2)。hit は地図で決めた点(高さを含む)、x・y は地図の canvas の px(ダブルクリックの判定にだけ使う)、
   * onFirst は置いている計測の始点の印の上か。道具を選んでいない・点のドラッグ中は何もしない。面へ寄せるのは状態機械が行う。
   */
  placeAt(hit: MeasurePoint, x: number, y: number, time: number, onFirst: boolean): void {
    const s = this.#state;
    if ((s.mode !== 'armed' && s.mode !== 'placing') || s.kind === null) return;
    this.#apply({ type: 'click', x, y, time, hit, label: null, fresh: { id: this.#deps.newId(), name: this.#deps.nameFor(s.kind) }, onFirst });
  }

  /**
   * 2D フロアマップの点の印の押下(詳細設計 §13.21.2)。measurement・index は地図で当てた点、x・y は地図の canvas の px(3 px の動きの判定に使う)。
   * ドラッグ中は受けない。受けたら真。
   */
  mapDown(measurement: Measurement, index: number, x: number, y: number): boolean {
    if (this.#state.mode === 'dragging' || measurement.points[index] === undefined) return false;
    this.#apply({ type: 'handleDown', x, y, measurement, index });
    return true;
  }

  /** 地図のドラッグの移動(hit は地図で拾った点。面へ寄せるのは状態機械)。 */
  mapMove(x: number, y: number, hit: MeasurePoint | null): void {
    if (this.#state.mode !== 'dragging') return;
    this.#apply({ type: 'dragMove', x, y, hit });
  }

  /** 地図のドラッグを離す。click は動かさずに離したときの置きの点(armed・placing なら状態機械が点を置く。null なら置かない)。 */
  mapUp(click: { readonly point: MeasurePoint; readonly x: number; readonly y: number; readonly time: number; readonly onFirst: boolean } | null): void {
    const s = this.#state;
    if (s.mode !== 'dragging') return;
    const back = !s.drag.moved ? s.drag.back : null;
    if (click === null || back === null || back.mode === 'idle' || back.kind === null) {
      this.#apply({ type: 'up' });
      return;
    }
    this.#apply({ type: 'up', click: { x: click.x, y: click.y, time: click.time, hit: click.point, label: null, fresh: { id: this.#deps.newId(), name: this.#deps.nameFor(back.kind) }, onFirst: click.onFirst } });
  }

  /** 点のドラッグ中か(地図が Escape と押下の振り分けに読む)。 */
  get dragging(): boolean {
    return this.#state.mode === 'dragging';
  }

  key(code: string): boolean {
    return this.#apply({ type: 'key', code, selectedId: this.#selectedId });
  }

  lookDelayPx(): number {
    return lookDelayPx(this.#state);
  }

  // ---- 描く ----

  /** 描く前(beforeEachRender)に呼ぶ: ホバーのピックと描画の列の書き直し(§13.5.4・§13.8)。 */
  render(): void {
    const cam = this.#deps.camera();
    const mode = this.#state.mode;
    if (this.#deps.moving()) {
      // 視点が動いている間は輪を消し、止まったら求め直す。
      this.#setCandidate(null);
      this.#hoverDirty = true;
    } else if (this.#hoverDirty) {
      this.#hoverDirty = false;
      const h = this.#hover;
      const wants = mode === 'armed' || mode === 'placing' || (mode === 'idle' && this.#overHandle);
      this.#setCandidate(h !== null && wants ? (this.pickAt(h[0], h[1])?.point ?? null) : null);
    }
    this.#checkStale();
    if (cam === null) {
      this.#deps.writer.render([]);
      return;
    }
    const { list, placing } = this.#shown();
    if (mode !== 'idle' || this.#deps.moving()) this.#hoverId = null;
    this.#deps.writer.render(drawList({ measurements: list, selectedId: this.#selectedId, placing, candidate: this.#candidate, guide: this.#guide, camera: cam, labels: this.#labels, display: this.#display, hoverId: this.#hoverId }));
  }

  // ---- 断面 ----

  get section(): SectionState | null {
    return this.#section;
  }

  /** 断面を求める(null で走っている走査を捨てて閉じる)。1 フレームに 200 万点ずつ走査する(§13.7.1)。 */
  scanSection(m: Measurement | null): void {
    this.#scanToken = null;
    if (m === null || m.kind !== 'section' || m.points.length < 2) {
      this.#setSection(null);
      return;
    }
    const token = {};
    this.#scanToken = token;
    this.#sectionVersion = this.#deps.drawnVersion();
    const scan = new SectionScan(this.#deps.drawnNodes(), m.points[0]!, m.points[1]!, m.width ?? MEASURE_LIMITS.sectionWidth.default, this.#deps.accept === undefined ? {} : { accept: this.#deps.accept });
    this.#setSection({ id: m.id, status: 'scanning', scanned: 0, total: scan.totalPoints });
    this.#deps.frames.onBeforeRender(() => {
      if (this.#scanToken !== token) return false;
      const result = scan.step(SECTION_STEP_POINTS);
      if (result === null) {
        this.#setSection({ id: m.id, status: 'scanning', scanned: scan.scanned, total: scan.totalPoints });
        return true;
      }
      this.#scanToken = null;
      this.#setSection({ id: m.id, status: 'done', result, stale: this.#deps.drawnVersion() !== this.#sectionVersion });
      return false;
    });
  }

  #setSection(state: SectionState | null): void {
    this.#section = state;
    this.#deps.events.section(state);
  }

  /** 図を出している間に描いているノードの組が変われば stale を真にする(自動では求め直さない)。 */
  #checkStale(): void {
    const s = this.#section;
    if (s === null || s.status !== 'done' || s.stale) return;
    if (this.#deps.drawnVersion() !== this.#sectionVersion) this.#setSection({ ...s, stale: true });
  }
}
