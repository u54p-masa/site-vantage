// MeasureController(詳細設計 §13.5.4・§13.7.1・§13.9・§13.10)。描画の書き手・拾う源・フレームの口を差し替えて試す。
import { describe, expect, it, vi } from 'vitest';
import type { MeasureKind, MeasurePoint, Measurement } from '../../../src/shared/measure.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type MeasureCamera, MeasureController, type MeasureControllerEvents, type MeasureWriter, type SectionState } from '../../../src/renderer/view/measure-controller.ts';
import type { DrawItem } from '../../../src/renderer/view/measure-draw.ts';
import type { DrawnNode, PickHit, PickQuery, Pickable } from '../../../src/renderer/view/pick.ts';
import { FrameScheduler } from '../../../src/renderer/view/view-engine.ts';
import { queryAt } from './measure-fakes.ts';

const BASE = queryAt(100, 100);
const CAMERA: MeasureCamera = { viewProjection: BASE.viewProjection, width: 200, height: 200, near: 0.1, position: [0, 0, 0], focalPx: 100, rayDirection: (x, y) => queryAt(x, y).ray.direction };

/** サイト座標の点の画面の px(+Y を向くカメラ)。 */
const px = (p: Vec3): [number, number] => [100 + (p[0] / p[1]) * 100, 100 - (p[2] / p[1]) * 100];

function harness(o: { pick?: (q: PickQuery) => PickHit | null; label?: string | null; nodes?: () => readonly DrawnNode[]; labelClick?: (id: string) => boolean } = {}) {
  const pending: ((t: number) => void)[] = [];
  const frames = new FrameScheduler({ request: (cb) => pending.push(cb), cancel: () => undefined }, () => undefined);
  const requestRender = vi.spyOn(frames, 'requestRender');
  const picks: PickQuery[] = [];
  const pickable: Pickable = {
    pick: (q) => {
      picks.push(q);
      return o.pick === undefined ? { point: [q.x, 10, q.y], depth: 10, source: 'cloud' } : o.pick(q);
    },
  };
  const written: DrawItem[][] = [];
  const writer: MeasureWriter = { render: (items) => void written.push([...items]), labelAt: () => o.label ?? null };
  const log: [string, unknown][] = [];
  const events: MeasureControllerEvents = {
    add: (m) => void log.push(['add', m]),
    update: (m) => void log.push(['update', m]),
    select: (id) => void log.push(['select', id]),
    confirmRemove: (id) => void log.push(['confirmRemove', id]),
    tool: (k) => void log.push(['tool', k]),
    section: (s) => void log.push(['section', s]),
    cursor: (c) => void log.push(['cursor', c]),
    ...(o.labelClick === undefined ? {} : { labelClick: o.labelClick }),
  };
  let moving = false;
  let version = 5;
  let id = 0;
  const c = new MeasureController({
    frames,
    camera: () => CAMERA,
    pickables: () => [pickable],
    drawnNodes: o.nodes ?? (() => []),
    drawnVersion: () => version,
    moving: () => moving,
    writer,
    events,
    nameFor: (k: MeasureKind) => `${k} n`,
    newId: () => `id${++id}`,
  });
  /** 描く前の口を回す(フレームを 1 つ進める)。 */
  const frame = () => {
    for (const cb of pending.splice(0)) cb(0);
  };
  const of = (type: string) => log.filter(([t]) => t === type).map(([, v]) => v);
  return { c, frames, requestRender, picks, written, log, of, frame, setMoving: (v: boolean) => (moving = v), setVersion: (v: number) => (version = v), pending };
}

const meas = (id: string, points: MeasurePoint[], over: Partial<Measurement> = {}): Measurement => ({ id, kind: 'polyline', name: id, visible: true, points, createdAt: 0, ...over });

describe('MeasureController', () => {
  it('UT-4312 道具を選んでいない・取っ手の上でない・輪を出していないホバーでは描き直しを求めない', () => {
    const h = harness();
    h.c.render();
    h.requestRender.mockClear();
    h.c.hover(10, 10);
    h.c.hover(null, null);
    expect(h.requestRender).not.toHaveBeenCalled();
    // 道具を選ぶと求める(候補の輪)。
    h.c.setTool('polyline');
    h.c.render();
    h.requestRender.mockClear();
    h.c.hover(30, 40);
    expect(h.requestRender).toHaveBeenCalledTimes(1);
    h.c.render();
    expect(h.c.candidate).not.toBeNull();
    // 外へ出ると(輪を出していたので)消すために求める。
    h.requestRender.mockClear();
    h.c.hover(null, null);
    expect(h.requestRender).toHaveBeenCalledTimes(1);
  });

  it('UT-1180 ホバーのピックは描く前に、カーソルが動き視点が止まっているときだけ行う', () => {
    const h = harness();
    h.c.setTool('polyline');
    h.c.render();
    h.picks.length = 0;
    h.requestRender.mockClear();
    h.c.hover(10, 10);
    h.c.hover(20, 20);
    h.c.hover(30, 40);
    expect(h.picks).toHaveLength(0);
    expect(h.requestRender).toHaveBeenCalled();
    h.requestRender.mockClear();
    h.c.render();
    // ピックの結果は同じフレームで書くので、描画を求め直さない。
    expect(h.requestRender).not.toHaveBeenCalled();
    expect(h.picks.map((q) => [q.x, q.y])).toEqual([[30, 40]]);
    expect(h.c.candidate).toEqual([30, 10, 40]);
    // b. hover なしの描画は前の候補を使う。
    h.c.render();
    expect(h.picks).toHaveLength(1);
    expect(h.c.candidate).toEqual([30, 10, 40]);
    // c. 視点を動かしている間は拾わず、輪を消す。
    h.setMoving(true);
    h.c.hover(50, 50);
    h.c.render();
    expect(h.picks).toHaveLength(1);
    expect(h.c.candidate).toBeNull();
    expect(h.written.at(-1)!.some((i) => i.type === 'candidate')).toBe(false);
    h.setMoving(false);
    // d. canvas を出た。
    h.c.hover(null, null);
    h.c.render();
    expect(h.c.candidate).toBeNull();
  });

  it('UT-1181 クリックはそのたびにピックして状態機械へ渡し、命令をイベントで返す', () => {
    const h = harness({ pick: (q) => (q.x === 50 ? { point: [1, 2, 3], depth: 5, source: 'cloud' } : null), label: 'L' });
    h.c.setTool('point');
    h.c.click(60, 60, 1000);
    expect(h.of('add')).toEqual([]);
    h.c.click(50, 60, 2000);
    const added = h.of('add') as Measurement[];
    expect(added).toHaveLength(1);
    expect(added[0]!.points).toEqual([[1, 2, 3]]);
    expect(added[0]!.name).toBe('point n');
    expect(h.of('select')).toEqual([added[0]!.id]);
    // idle のクリックはラベルの計測を選ぶ(ピックしない)。
    h.c.setTool(null);
    const before = h.picks.length;
    h.c.click(70, 70, 5000);
    expect(h.of('select').at(-1)).toBe('L');
    expect(h.picks).toHaveLength(before);
  });

  it('UT-8734 ラベルのクリックの受け手が真を返すと計測を選ばず、偽なら選び、道具を選んでいる間とラベルの無いクリックでは受け手を呼ばない', () => {
    let claim = true;
    const seen: string[] = [];
    const h = harness({ pick: () => ({ point: [1, 2, 3], depth: 5, source: 'cloud' }), label: 'L', labelClick: (id) => (seen.push(id), claim) });
    // a. 受け手が引き取る: 選ばない。
    h.c.click(70, 70, 1000);
    expect(seen).toEqual(['L']);
    expect(h.of('select')).toEqual([]);
    // b. 受け手が引き取らない: 今までどおり選ぶ。
    claim = false;
    h.c.click(70, 70, 2000);
    expect(seen).toEqual(['L', 'L']);
    expect(h.of('select')).toEqual(['L']);
    // c. 道具を選んでいる間はラベルを見ないので受け手を呼ばず、点を置く。
    claim = true;
    h.c.setTool('point');
    h.c.click(50, 60, 3000);
    expect(seen).toEqual(['L', 'L']);
    expect(h.of('add')).toHaveLength(1);
    // d. ラベルの無いクリックは受け手を呼ばない(選択を外す)。
    const g = harness({ label: null, labelClick: (id) => (seen.push(id), true) });
    g.c.click(70, 70, 1000);
    expect(seen).toEqual(['L', 'L']);
    expect(g.of('select')).toEqual([null]);
  });

  it('UT-1182 印の当たりは選んだ計測と置いている計測の点を 8 px で見て近い方を取る', () => {
    const sel = meas('s', [[0, 10, 0], [2, 10, 0]]);
    const other = meas('o', [[1, 10, 0], [3, 10, 0]]);
    const make = (list: Measurement[], selected: string | null) => {
      const h = harness();
      h.c.setMeasurements(list, selected);
      return h;
    };
    const [x0, y0] = px([0, 10, 0]);
    expect(make([sel], 's').c.down(x0 + 8, y0)).toBe(true);
    expect(make([sel], 's').c.down(x0 + 8.01, y0)).toBe(false);
    const a = make([sel], 's');
    a.c.down(x0 + 8, y0);
    expect(a.c.state.mode).toBe('dragging');
    expect(a.c.state.mode === 'dragging' && a.c.state.drag.index).toBe(0);
    expect(make([sel, other], 's').c.down(...px([1, 10, 0]))).toBe(false);
    expect(make([{ ...sel, visible: false }], 's').c.down(x0, y0)).toBe(false);
    // c. 置いている計測の点(3 px)が選んだ計測の点(7 px)より近い。
    const h = harness({ pick: () => ({ point: [0, 10, 1], depth: 10, source: 'cloud' }) });
    h.c.setMeasurements([sel], 's');
    h.c.setTool('polyline');
    h.c.click(0, 0, 1000);
    // 選んだ計測の点 (100, 100) から 7 px、置いている計測の点 (100, 90) から 3 px。
    expect(h.c.down(100, 93)).toBe(true);
    const st = h.c.state;
    expect(st.mode === 'dragging' && st.drag.back.mode).toBe('placing');
  });

  it('UT-1183 ドラッグの間は外からの列で動かしている点を上書きしない', () => {
    const x = meas('x', [[0, 10, 0], [2, 10, 0]]);
    const h = harness({ pick: () => ({ point: [1, 10, 1], depth: 10, source: 'cloud' }) });
    h.c.setMeasurements([x], 'x');
    h.c.down(...px([2, 10, 0]));
    h.c.move(150, 50);
    h.c.setMeasurements([x], 'x');
    h.c.render();
    const markers = h.written.at(-1)!.filter((i) => i.type === 'marker' && i.id === 'x');
    expect(markers.map((i) => (i.type === 'marker' ? [Math.round(i.x), Math.round(i.y)] : null))).toEqual([px([0, 10, 0]), px([1, 10, 1])]);
    h.c.up(150, 50, 9000);
    expect((h.of('update')[0] as Measurement).points).toEqual([[0, 10, 0], [1, 10, 1]]);
  });

  it('UT-1142 道具を選んでいる間は、選んだ計測の印の上でも動かさずに離せば点を置く', () => {
    const sel = meas('s', [[0, 10, 0], [2, 10, 0]]);
    const h = harness({ pick: () => ({ point: [0, 10, 0], depth: 10, source: 'cloud' }) });
    h.c.setMeasurements([sel], 's');
    h.c.setTool('polyline');
    // armed: 印を押して 2 px だけ動かして離すと、離した位置で拾った点を置く(ドラッグにしない)。
    expect(h.c.down(100, 100)).toBe(true);
    h.c.move(102, 100);
    h.c.up(102, 100, 1000);
    expect(h.c.state.mode).toBe('placing');
    expect(h.c.state.placing!.points).toEqual([[0, 10, 0]]);
    expect(h.of('update')).toEqual([]);
    // idle では何もしない(点を置かず、更新も出さない)。
    const idle = harness();
    idle.c.setMeasurements([sel], 's');
    expect(idle.c.down(100, 100)).toBe(true);
    idle.c.up(100, 100, 1000);
    expect(idle.c.state.mode).toBe('idle');
    expect(idle.log.filter(([t]) => t === 'add' || t === 'update' || t === 'select')).toEqual([]);
  });

  it('UT-1184 lookDelayPx は道具を選んでいる間 3、他は 0 で、key は受けたときだけ真', () => {
    const h = harness();
    expect(h.c.lookDelayPx()).toBe(0);
    h.c.setTool('polyline');
    expect(h.c.lookDelayPx()).toBe(3);
    h.c.click(10, 10, 1000);
    expect(h.c.state.mode).toBe('placing');
    expect(h.c.lookDelayPx()).toBe(3);
    expect(h.c.key('Backspace')).toBe(true);
    h.c.setTool(null);
    expect(h.c.key('Delete')).toBe(false);
    expect(h.c.key('Enter')).toBe(false);
  });

  it('UT-1176 走査の後に drawnVersion が変わると stale が真になり、自動で求め直さない', () => {
    let reads = 0;
    const node: DrawnNode = { transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], min: [0, 0, 0], box: { min: [0, -1, 0], max: [10, 1, 1] }, count: 2, positions: new Float32Array([1, 0, 0, 2, 0, 0]), colors: new Uint8Array(6) };
    const h = harness({ nodes: () => (reads++, [node]) });
    const sec = meas('s', [[0, 0, 0], [10, 0, 0]], { kind: 'section', width: 0.5 });
    h.c.scanSection(sec);
    h.frame();
    const done = () => h.of('section').at(-1) as SectionState;
    expect(done()).toMatchObject({ status: 'done', stale: false });
    h.c.render();
    expect(done()).toMatchObject({ stale: false });
    h.setVersion(6);
    h.c.render();
    expect(done()).toMatchObject({ status: 'done', stale: true });
    expect(reads).toBe(1);
    h.c.scanSection(sec);
    h.frame();
    expect(done()).toMatchObject({ status: 'done', stale: false });
    expect(reads).toBe(2);
  });

  it('UT-1185 断面は 1 フレームに 200 万点ずつ走査し、終わるまで描画を続けさせ、求め直しと閉じるで捨てる', () => {
    const n = 5_000_000;
    const positions = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) positions[i * 3] = (i / n) * 10;
    const node: DrawnNode = { transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], min: [0, 0, 0], box: { min: [0, -1, -1], max: [10, 1, 1] }, count: n, positions, colors: new Uint8Array(n * 3) };
    const h = harness({ nodes: () => [node] });
    const sec = meas('s', [[0, 0, 0], [10, 0, 0]], { kind: 'section', width: 0.5 });
    const last = () => h.of('section').at(-1) as SectionState;
    h.c.scanSection(sec);
    h.frame();
    expect(last()).toMatchObject({ status: 'scanning', scanned: 2_000_000, total: n });
    expect(h.pending).toHaveLength(1);
    h.frame();
    expect(last()).toMatchObject({ status: 'scanning', scanned: 4_000_000 });
    h.frame();
    expect(last()).toMatchObject({ status: 'done' });
    // a・b. 求め直し・幅の変更は前の走査を捨てて新しく始める。
    h.c.scanSection(sec);
    h.frame();
    h.c.scanSection({ ...sec, width: 1 });
    h.frame();
    expect(last()).toMatchObject({ status: 'scanning', scanned: 2_000_000 });
    // c. 閉じる。
    h.c.scanSection(null);
    expect(last()).toBeNull();
    h.frame();
    expect(last()).toBeNull();
    // d. 止める事象(サイトの切り替え)も走査を捨てる。
    h.c.scanSection(sec);
    h.c.scanSection(null);
    h.frame();
    expect(last()).toBeNull();
  }, 60_000);

  it('道具の変化・止める事象・カーソルの形をイベントで返す', () => {
    const h = harness();
    h.c.setTool('areaFree');
    expect(h.of('tool')).toEqual(['areaFree']);
    expect(h.of('cursor')).toEqual(['crosshair']);
    h.c.stop();
    expect(h.of('tool')).toEqual(['areaFree', null]);
    h.c.stop();
    expect(h.of('tool')).toHaveLength(2);
    // 上限で選べなければ写しを戻す。
    h.c.setMeasurements(Array.from({ length: 1000 }, (_, i) => meas(`m${i}`, [[0, 10, 0], [1, 10, 0]])), null);
    h.c.setTool('point');
    expect(h.of('tool').at(-1)).toBeNull();
    expect(h.c.snapshot()).toEqual({ mode: 'idle', kind: null, placing: null });
    const [s0, s1] = h.c.screenOf([[0, 10, 0], [0, -1, 0]]);
    expect(s0!.x).toBeCloseTo(100, 9);
    expect(s0!.y).toBeCloseTo(100, 9);
    expect(s1).toBeNull();
  });
});

describe('UT-8960 置いている計測の始点の印のクリックと、面へ寄せた候補と青の点線', () => {
  /** px をそのまま拾う点へ(px(p) の逆)。 */
  const exact = (q: PickQuery): PickHit => ({ point: [(q.x - 100) / 10, 10, (100 - q.y) / 10], depth: 10, source: 'cloud' });
  it('多角形は始点の印(8 px の中)のクリックで閉じ、離れた位置では点を足す', () => {
    const h = harness({ pick: exact });
    h.c.setTool('areaFree');
    h.c.click(50, 50, 1000);
    h.c.click(150, 50, 2000);
    h.c.click(150, 150, 3000);
    h.c.click(57, 50, 4000);
    expect(h.of('add')).toHaveLength(1);
    expect((h.of('add')[0] as Measurement).points).toHaveLength(3);
    // 印を押して動かさずに離したときも同じ。
    h.c.click(50, 50, 6000);
    h.c.click(150, 50, 7000);
    h.c.click(150, 150, 8000);
    expect(h.c.down(51, 50, 9000, { button: 0, shift: false, ctrl: false, alt: false, pointerId: 1 })).toBe(true);
    h.c.up(51, 50, 9050);
    expect(h.of('add')).toHaveLength(2);
    // ポリラインは始点で閉じない。
    h.c.setTool('polyline');
    h.c.click(50, 50, 11000);
    h.c.click(150, 50, 12000);
    h.c.click(150, 150, 13000);
    h.c.click(51, 50, 14000);
    expect(h.c.snapshot().placing?.points).toHaveLength(4);
  });
  it('水平の距離は 2 点目の候補を 1 点目の高さへ寄せ、拾った点から青の点線を描く', () => {
    const h = harness({ pick: exact });
    h.c.setTool('distanceHorizontal');
    h.c.click(100, 100, 1000);
    h.c.hover(150, 50);
    h.c.render();
    expect(h.c.candidate).toEqual([5, 10, 0]);
    const last = h.written.at(-1)!;
    expect(last.some((i) => i.type === 'path' && i.key.startsWith('guide:') && i.color === 'guide')).toBe(true);
    // 同じ高さのホバーでは点線を描かない。
    h.c.hover(150, 100);
    h.c.render();
    expect(h.written.at(-1)!.some((i) => i.type === 'path' && i.key.startsWith('guide:'))).toBe(false);
  });
});
