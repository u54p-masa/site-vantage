// 計測の編集と表示の操作(詳細設計 §13.18、機能設計 §12.18)。純関数・描画の列・サービス・コントローラ・ギズモの持ち手と、配線の原文。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { normalizeSettings } from '../../../src/main/settings-store.ts';
import type { SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { parseSettingsPatch } from '../../../src/shared/bridge-api.ts';
import { DEFAULT_MEASURE_DISPLAY, type MeasureKind, type MeasurePoint, type Measurement, parseMeasureDisplay, parseMeasurement } from '../../../src/shared/measure.ts';
import { ok } from '../../../src/shared/result.ts';
import { interpolate } from '../../../src/renderer/services/i18n.service.ts';
import { MeasureService } from '../../../src/renderer/services/measure.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { type MeasureCamera, MeasureController, type MeasureWriter } from '../../../src/renderer/view/measure-controller.ts';
import { type DrawCamera, type DrawInput, type DrawItem, drawList } from '../../../src/renderer/view/measure-draw.ts';
import { HELPER_PLANE_HALF_M, MEASURE_COLORS, duplicateMeasurement, groupByFolder, helperPlane, measureCenter, nextColor, normalizeFolder, normalizeNote, rotateMeasurement, translateMeasurement, withinLimits } from '../../../src/renderer/view/measure-edit.ts';
import { createLabelFormatter } from '../../../src/renderer/view/measure-format.ts';
import { MeasureGizmoInput, type MeasureGizmoDeps, yawOf } from '../../../src/renderer/view/measure-gizmo.ts';
import type { PickQuery, Pickable } from '../../../src/renderer/view/pick.ts';
import { FrameScheduler } from '../../../src/renderer/view/view-engine.ts';
import { queryAt } from './measure-fakes.ts';
import { flush } from '../services/service-fakes.ts';

const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');
const CAM: DrawCamera = { viewProjection: queryAt(100, 100).viewProjection, width: 200, height: 200, near: 0.1 };
const ja = JSON.parse(source('src/renderer/i18n/ja.json')) as Record<string, unknown>;
const t = (key: string, params: Readonly<Record<string, unknown>> = {}): string => interpolate(key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], ja) as string, params);
const LABELS = createLabelFormatter({ length: 2, area: 1, angle: 0 }, t);
const m = (kind: MeasureKind, points: MeasurePoint[], over: Partial<Measurement> = {}): Measurement => ({ id: kind, kind, name: kind, visible: true, points, createdAt: 0, ...(kind === 'section' ? { width: 0.4 } : {}), ...over });
const draw = (over: Partial<DrawInput>): DrawItem[] => drawList({ measurements: [], selectedId: null, placing: null, candidate: null, camera: CAM, labels: LABELS, ...over });
const labels = (items: DrawItem[]) => items.filter((i): i is Extract<DrawItem, { type: 'label' }> => i.type === 'label');
const DISPLAY = { names: false, segments: true, cursor: false, plane: false };

describe('UT-9031 計測の色・説明・フォルダの検証', () => {
  const base = { id: 'a', kind: 'polyline', name: 'n', visible: true, points: [[0, 0, 0], [1, 0, 0]], createdAt: 1 };
  it('形の合う値は読み、無い項目は返さない', () => {
    expect(parseMeasurement({ ...base, color: '#1a2b3c', note: '説明', folder: 'A 棟' })).toEqual({ ...base, color: '#1a2b3c', note: '説明', folder: 'A 棟' });
    const plain = parseMeasurement(base)!;
    expect('color' in plain || 'note' in plain || 'folder' in plain).toBe(false);
    expect(parseMeasurement({ ...base, note: 'あ'.repeat(1000), folder: 'ふ'.repeat(100) })).not.toBeNull();
  });
  it.each([
    ['大文字の色', { color: '#1A2B3C' }],
    ['3 桁の色', { color: '#abc' }],
    ['数の色', { color: 0xff0000 }],
    ['空の説明', { note: '' }],
    ['1,001 字の説明', { note: 'あ'.repeat(1001) }],
    ['空のフォルダ', { folder: '' }],
    ['前後に空白のあるフォルダ', { folder: ' A' }],
    ['101 字のフォルダ', { folder: 'ふ'.repeat(101) }],
  ])('%s は拒む', (_name, over) => {
    expect(parseMeasurement({ ...base, ...over })).toBeNull();
  });
});

describe('UT-9032 計測の表示の設定の検証と読み', () => {
  it('5 つの真偽値をそろえた値だけを受け、設定のファイルは項目ごとに既定へ戻して読む', () => {
    const d = { names: true, segments: false, cursor: true, magnifier: false, plane: true };
    expect(parseMeasureDisplay(d)).toEqual(d);
    expect(parseMeasureDisplay({ ...d, extra: true })).toBeNull();
    expect(parseMeasureDisplay({ names: true })).toBeNull();
    expect(parseMeasureDisplay({ ...d, plane: 1 })).toBeNull();
    expect(parseMeasureDisplay(null)).toBeNull();
    expect(parseSettingsPatch({ measureDisplay: d })).toEqual({ measureDisplay: d });
    expect(parseSettingsPatch({ measureDisplay: { names: true } })).toBeNull();
    expect(DEFAULT_MEASURE_DISPLAY).toEqual({ names: false, segments: true, cursor: false, magnifier: true, plane: false });
    expect(normalizeSettings({ version: 1 }).measureDisplay).toEqual(DEFAULT_MEASURE_DISPLAY);
    expect(normalizeSettings({ version: 1, measureDisplay: { names: true, segments: 'x', plane: true } }).measureDisplay).toEqual({ ...DEFAULT_MEASURE_DISPLAY, names: true, plane: true });
    expect(normalizeSettings({ version: 1, measureDisplay: 'x' }).measureDisplay).toEqual(DEFAULT_MEASURE_DISPLAY);
  });
});

describe('UT-9033 全体の移動と水平の回転', () => {
  const a = m('distanceHorizontal', [[1, 2, 3], [3, 2, 3]]);
  it('重心・移動・回転', () => {
    expect(measureCenter(a.points)).toEqual([2, 2, 3]);
    expect(measureCenter([])).toEqual([0, 0, 0]);
    expect(translateMeasurement(a, [0.5, -1, 2]).points).toEqual([[1.5, 1, 5], [3.5, 1, 5]]);
    expect(translateMeasurement(a, [0, 0, 0])).toBe(a);
    const r = rotateMeasurement(a, [2, 2, 3], Math.PI / 2).points;
    expect(r[0]![0]).toBeCloseTo(2, 12);
    expect(r[0]![1]).toBeCloseTo(1, 12);
    expect(r[1]![0]).toBeCloseTo(2, 12);
    expect(r[1]![1]).toBeCloseTo(3, 12);
    // 高さは変えない(横の種類の面を保つ)。
    expect(r.map((p) => p[2])).toEqual([3, 3]);
    expect(rotateMeasurement(a, [0, 0, 0], 0)).toBe(a);
    // 元の計測は書き換えない。
    expect(a.points).toEqual([[1, 2, 3], [3, 2, 3]]);
  });
  it('座標の上限', () => {
    expect(withinLimits(a)).toBe(true);
    expect(withinLimits(translateMeasurement(a, [2e8, 0, 0]))).toBe(false);
  });
});

describe('UT-9034 複製', () => {
  const src = m('section', [[0, 0, 0], [2, 1, 0]], { id: 's', name: '断面 1', visible: false, color: '#e53935', note: 'n', folder: 'F', createdAt: 5 });
  it('新しい id・名前・時刻で表示を入れ、色・説明・フォルダ・帯の幅を写す。at があれば 1 点目をそこへ', () => {
    const fresh = { id: 'c', name: '断面 2', createdAt: 9 };
    expect(duplicateMeasurement(src, fresh, null)).toEqual({ ...src, id: 'c', name: '断面 2', createdAt: 9, visible: true });
    expect(duplicateMeasurement(src, fresh, [10, 10, 1]).points).toEqual([[10, 10, 1], [12, 11, 1]]);
  });
});

describe('UT-9035 色のスポイト・説明とフォルダの入力', () => {
  it('今の色と違う候補から乱数で選ぶ', () => {
    expect(MEASURE_COLORS).toHaveLength(8);
    expect(MEASURE_COLORS.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
    expect(MEASURE_COLORS).not.toContain('#1a73e8');
    expect(MEASURE_COLORS).not.toContain('#f57c00');
    expect(nextColor(undefined, () => 0)).toBe(MEASURE_COLORS[0]);
    expect(nextColor(MEASURE_COLORS[0], () => 0)).toBe(MEASURE_COLORS[1]);
    expect(nextColor(undefined, () => 0.9999)).toBe(MEASURE_COLORS[7]);
    for (let i = 0; i < 20; i++) expect(nextColor(MEASURE_COLORS[3], () => i / 20)).not.toBe(MEASURE_COLORS[3]);
  });
  it('前後の空白を落とし、空は外す(null)、上限を超えたら取りやめ(undefined)', () => {
    expect(normalizeNote('  a  ')).toBe('a');
    expect(normalizeNote('   ')).toBeNull();
    expect(normalizeNote('あ'.repeat(1001))).toBeUndefined();
    expect(normalizeFolder(' F ')).toBe('F');
    expect(normalizeFolder('')).toBeNull();
    expect(normalizeFolder('ふ'.repeat(101))).toBeUndefined();
  });
});

describe('UT-9036 一覧のフォルダの並び', () => {
  it('フォルダに入れない計測を作った順に先へ、その後にフォルダを名前の順、中は作った順', () => {
    const list = [m('point', [[0, 0, 0]], { id: '1', folder: 'b' }), m('point', [[0, 0, 0]], { id: '2' }), m('point', [[0, 0, 0]], { id: '3', folder: 'a' }), m('point', [[0, 0, 0]], { id: '4', folder: 'b' }), m('point', [[0, 0, 0]], { id: '5' })];
    expect(groupByFolder(list).map((g) => [g.folder, g.items.map((x) => x.id)])).toEqual([
      [null, ['2', '5']],
      ['a', ['3']],
      ['b', ['1', '4']],
    ]);
    expect(groupByFolder([m('point', [[0, 0, 0]], { folder: 'x' })]).map((g) => g.folder)).toEqual(['x']);
    expect(groupByFolder([])).toEqual([]);
  });
});

describe('UT-9037 補助平面の形', () => {
  const h = HELPER_PLANE_HALF_M;
  it('横は 1 点目を中心にした水平の正方形、縦は 1・2 点目を通る鉛直の面、決まらなければ null', () => {
    expect(helperPlane('areaHorizontal', [[1, 2, 3]])).toEqual([
      [1 - h, 2 - h, 3],
      [1 + h, 2 - h, 3],
      [1 + h, 2 + h, 3],
      [1 - h, 2 + h, 3],
    ]);
    expect(helperPlane('distanceHorizontal', [])).toBeNull();
    expect(helperPlane('distanceFree', [[0, 0, 0]])).toBeNull();
    expect(helperPlane('distanceVertical', [[0, 0, 0]])).toBeNull();
    expect(helperPlane('areaVertical', [[0, 0, 0]])).toBeNull();
    expect(helperPlane('rectangleVertical', [[0, 0, 0], [0, 0, 5]])).toBeNull();
    expect(helperPlane('rectangleVertical', [[0, 0, 1], [3, 0, 2]])).toEqual([
      [-h, 0, 1 - h],
      [3 + h, 0, 1 - h],
      [3 + h, 0, 1 + h],
      [-h, 0, 1 + h],
    ]);
  });
});

describe('UT-9038 描画の列: 計測の色', () => {
  it('色を持つ計測の線・面・印に色を添え、選んだ計測と色の無い計測には添えない', () => {
    const area = m('areaFree', [[-1, 10, 0], [1, 10, 0], [0, 10, 1]], { id: 'c', color: '#43a047' });
    const items = draw({ measurements: [area, m('polyline', [[-1, 10, -1], [1, 10, -1]], { id: 'p' })] });
    const tinted = items.filter((i) => 'tint' in i && i.tint !== undefined);
    expect(new Set(tinted.map((i) => i.type))).toEqual(new Set(['path', 'fill', 'marker']));
    expect(tinted.every((i) => 'id' in i && i.id === 'c' && 'tint' in i && i.tint === '#43a047')).toBe(true);
    expect(draw({ measurements: [area], selectedId: 'c' }).some((i) => 'tint' in i && i.tint !== undefined)).toBe(false);
  });
});

describe('UT-9039 描画の列: 名前と区間の長さの表示', () => {
  const poly = m('polyline', [[-1, 10, 0], [0, 10, 0], [1, 10, 0]], { name: 'P 1' });
  const rect = m('rectangleHorizontal', [[-1, 10, 0], [1, 10, 0], [1, 12, 0]], { id: 'r', name: 'R 1' });
  const sec = m('section', [[-1, 10, 0], [1, 10, 0]], { id: 's', name: 'S 1' });
  it('名前は主な値の前の行に出し(断面は重ねない)、区間の長さを切るとポリラインの区間と長方形の辺のラベルが消える', () => {
    const on = labels(draw({ measurements: [poly, rect, sec], display: { ...DISPLAY, names: true } }));
    expect(on.filter((l) => l.main === true).map((l) => l.text)).toEqual(['P 1\n計 2.00 m', 'R 1\n4.0 m²', 'S 1 幅 0.40 m']);
    expect(on.filter((l) => l.main !== true)).toHaveLength(4);
    const off = labels(draw({ measurements: [poly, rect, sec], display: { ...DISPLAY, segments: false } }));
    expect(off.map((l) => l.text)).toEqual(['計 2.00 m', '4.0 m²', 'S 1 幅 0.40 m']);
    // 省けば今までどおり(名前なし・区間あり)。
    expect(labels(draw({ measurements: [poly] })).map((l) => l.text)).toEqual(['1.00 m', '1.00 m', '計 2.00 m']);
  });
});

describe('UT-9040 描画の列: カーソルの座標と補助平面', () => {
  it('カーソルの座標は入れているときだけ候補の位置に出し、補助平面は置いている横・縦の種類の面を候補より下に描く', () => {
    const cand: MeasurePoint = [0, 10, 0];
    expect(labels(draw({ candidate: cand })).length).toBe(0);
    const c = labels(draw({ candidate: cand, display: { ...DISPLAY, cursor: true } }));
    expect(c.map((l) => ({ ...l, x: Math.round(l.x), y: Math.round(l.y) }))).toEqual([{ type: 'label', key: 'cursor', id: '', x: 100, y: 100, text: 'X 0.00  Y 10.00  Z 0.00', color: 'normal', anchor: 'cursor' }]);
    const placing = m('areaHorizontal', [[0, 10, -1]], { id: 'pl' });
    expect(draw({ placing, candidate: cand }).some((i) => 'color' in i && i.color === 'plane')).toBe(false);
    const items = draw({ placing, candidate: cand, display: { ...DISPLAY, plane: true } });
    const plane = items.filter((i) => 'color' in i && i.color === 'plane');
    expect(plane.map((i) => i.type)).toContain('fill');
    expect(plane.map((i) => i.type)).toContain('path');
    // 面は最初に描く(計測の線・候補より下)。
    expect(items[0]).toMatchObject({ type: 'fill', key: 'plane:fill', color: 'plane' });
    expect(draw({ placing: m('distanceFree', [[0, 10, -1]]), candidate: cand, display: { ...DISPLAY, plane: true } }).some((i) => 'color' in i && i.color === 'plane')).toBe(false);
  });
});

describe('UT-9041 描画の列: ホバーの道具', () => {
  it('hoverId の計測の主な値のラベルの位置に道具を 1 つ、列の最後に置く。置いている計測・表示を切った計測には出さない', () => {
    const d = m('distanceFree', [[-1, 10, 0], [1, 10, 0]], { id: 'd' });
    const items = draw({ measurements: [d], hoverId: 'd' });
    const main = labels(items).find((l) => l.main === true)!;
    expect(items.at(-1)).toEqual({ type: 'tools', key: 'tools', id: 'd', x: main.x, y: main.y });
    expect(draw({ measurements: [d], hoverId: null }).some((i) => i.type === 'tools')).toBe(false);
    expect(draw({ measurements: [{ ...d, visible: false }], hoverId: 'd' }).some((i) => i.type === 'tools')).toBe(false);
    expect(draw({ measurements: [], placing: d, hoverId: 'd' }).some((i) => i.type === 'tools')).toBe(false);
  });
});

type Api = Pick<SiteVantageBridge, 'measureList' | 'measurePut' | 'measureRemove'>;

async function service(list: Measurement[] = []) {
  const api = {
    measureList: vi.fn<Api['measureList']>(async () => ok({ measurements: list, loadFailed: false })),
    measurePut: vi.fn<Api['measurePut']>(async (_h, measurement) => ok({ measurement, saved: true })),
    measureRemove: vi.fn<Api['measureRemove']>(async () => ok({ saved: true })),
  } satisfies Api;
  let id = 0;
  const s = new MeasureService({ bridge: api, notices: new NoticeService(), kindName: (k) => k, newId: () => `n${++id}`, now: () => 77, random: () => 0 });
  await s.siteChanged(1);
  return { s, api };
}

describe('UT-9042 MeasureService の色・説明・フォルダ', () => {
  it('色を変え、説明とフォルダを入れ・外し、変わらない入力と上限を超えた入力は書かない。フォルダの表示の入切は中の計測だけを変える', async () => {
    const { s, api } = await service([m('polyline', [[0, 0, 0], [1, 0, 0]], { id: 'a' }), m('point', [[0, 0, 0]], { id: 'b', folder: 'F' }), m('point', [[0, 0, 0]], { id: 'c', folder: 'F' })]);
    s.recolor('a');
    expect(s.measurements()[0]!.color).toBe(MEASURE_COLORS[0]);
    s.recolor('a');
    expect(s.measurements()[0]!.color).toBe(MEASURE_COLORS[1]);
    s.setNote('a', '  メモ ');
    expect(s.measurements()[0]!.note).toBe('メモ');
    s.setNote('a', 'メモ');
    s.setNote('a', 'あ'.repeat(1001));
    s.setNote('a', '');
    expect('note' in s.measurements()[0]!).toBe(false);
    s.setFolder('a', ' G ');
    expect(s.measurements()[0]!.folder).toBe('G');
    s.setFolder('a', '');
    expect('folder' in s.measurements()[0]!).toBe(false);
    await flush();
    const writes = api.measurePut.mock.calls.length;
    s.setFolderVisible('F', false);
    expect(s.measurements().map((x) => x.visible)).toEqual([true, false, false]);
    await flush();
    expect(api.measurePut.mock.calls.length).toBe(writes + 2);
    s.recolor('none');
    s.setNote('none', 'x');
  });
});

describe('UT-9043 MeasureService の写しと貼り', () => {
  it('選んでいる計測を写し、貼ると次の番号の名前・新しい id で足して選ぶ。写していない・上限・閉じたサイトでは貼らない', async () => {
    const { s } = await service([m('distanceFree', [[0, 0, 0], [1, 0, 0]], { id: 'a', name: 'distanceFree 1', color: '#e53935' })]);
    expect(s.paste(null)).toBe(false);
    expect(s.copy()).toBe(false);
    s.select('a');
    expect(s.copy()).toBe(true);
    expect(s.paste([5, 5, 5])).toBe(true);
    const c = s.measurements()[1]!;
    expect(c).toEqual({ id: 'n1', kind: 'distanceFree', name: 'distanceFree 2', visible: true, points: [[5, 5, 5], [6, 5, 5]], createdAt: 77, color: '#e53935' });
    expect(s.selectedId()).toBe('n1');
    expect(s.paste(null)).toBe(true);
    expect(s.measurements()[2]!.points).toEqual([[0, 0, 0], [1, 0, 0]]);
    expect(s.paste([3e8, 0, 0])).toBe(false);
    await s.siteChanged(null);
    expect(s.paste(null)).toBe(false);
    // 写しはサイトを閉じても残る。
    expect(s.clipboard()?.id).toBe('a');
  });
});

function controller(label: string | null, blocked = false) {
  const pending: ((t: number) => void)[] = [];
  const frames = new FrameScheduler({ request: (cb) => pending.push(cb), cancel: () => undefined }, () => undefined);
  const written: DrawItem[][] = [];
  const writer: MeasureWriter = { render: (items) => void written.push([...items]), labelAt: () => label };
  const BASE = queryAt(100, 100);
  const camera: MeasureCamera = { viewProjection: BASE.viewProjection, width: 200, height: 200, near: 0.1, position: [0, 0, 0], focalPx: 100, rayDirection: (x, y) => queryAt(x, y).ray.direction };
  const pickable: Pickable = { pick: (q: PickQuery) => ({ point: [q.x, 10, q.y], depth: 10, source: 'cloud' }) };
  const noop = () => undefined;
  const c = new MeasureController({
    frames,
    camera: () => camera,
    pickables: () => [pickable],
    drawnNodes: () => [],
    drawnVersion: () => 0,
    moving: () => false,
    writer,
    events: { add: noop, update: noop, select: noop, confirmRemove: noop, tool: noop, section: noop, cursor: noop },
    nameFor: (k) => k,
    newId: () => 'x',
    toolsBlocked: () => blocked,
  });
  return { c, written };
}

describe('UT-9044 MeasureController のホバーの道具・写しの描画・貼る先', () => {
  const d = m('distanceFree', [[-1, 10, 0], [1, 10, 0]], { id: 'd' });
  it('道具を選んでいない間にラベルの上にいれば hoverId にし、道具を選ぶ・ギズモの上では出さない', () => {
    const h = controller('d');
    h.c.setMeasurements([d], null);
    h.c.hover(100, 100);
    expect(h.c.hoverId).toBe('d');
    h.c.render();
    expect(h.written.at(-1)!.at(-1)).toMatchObject({ type: 'tools', id: 'd' });
    h.c.hover(null, null);
    expect(h.c.hoverId).toBeNull();
    h.c.setTool('point');
    h.c.hover(100, 100);
    expect(h.c.hoverId).toBeNull();
    const b = controller('d', true);
    b.c.setMeasurements([d], null);
    b.c.hover(100, 100);
    expect(b.c.hoverId).toBeNull();
  });
  it('setPreview の写しを描き、null で外の列へ戻す。hoverPoint は最後のホバーの位置で拾う', () => {
    const h = controller(null);
    h.c.setMeasurements([d], null);
    h.c.setPreview(translateMeasurement(d, [0, 0, 1]));
    h.c.render();
    const markersOf = () => h.written.at(-1)!.filter((i) => i.type === 'marker').map((i) => Math.round((i as { y: number }).y));
    expect(markersOf()).toEqual([90, 90]);
    h.c.setPreview(null);
    h.c.render();
    expect(markersOf()).toEqual([100, 100]);
    h.c.setDisplay({ ...DISPLAY, names: true });
    h.c.render();
    expect(labels(h.written.at(-1)!)[0]!.text).toContain('distanceFree\n');
    expect(h.c.hoverPoint()).toBeNull();
    h.c.hover(30, 40);
    expect(h.c.hoverPoint()).toEqual([30, 10, 40]);
  });
});

/** ギズモの偽物(代理の物を begin・drag で直接動かす)。 */
function fakeGizmo() {
  let target: Object3D | null = null;
  let moveTo: ((proxy: Object3D, x: number, y: number) => void) | null = null;
  let start: { position: [number, number, number]; quaternion: [number, number, number, number] } | null = null;
  const g = {
    onChange: null as (() => void) | null,
    space: 'local' as 'world' | 'local',
    axes: null as ReadonlySet<string> | null,
    moveWithRotate: false,
    hoveredAxis: null as string | null,
    hitAxis: 'x' as string | null,
    attached: 0,
    get target() {
      return target;
    },
    attach: vi.fn((t: Object3D) => {
      target = t;
      g.attached++;
    }),
    detach: vi.fn(() => {
      target = null;
    }),
    update: vi.fn(),
    hitTest: vi.fn(() => g.hitAxis),
    hover: vi.fn((axis: string | null) => {
      g.hoveredAxis = axis;
    }),
    begin: vi.fn((axis: string) => {
      if (target === null) return false;
      start = { position: [target.position.x, target.position.y, target.position.z], quaternion: [target.quaternion.x, target.quaternion.y, target.quaternion.z, target.quaternion.w] };
      moveTo = axis === 'rz' ? (p, x) => p.quaternion.setFromAxisAngle({ x: 0, y: 0, z: 1 } as never, x / 100) : (p, x) => p.position.set(start!.position[0] + x / 100, start!.position[1], start!.position[2]);
      return true;
    }),
    drag: vi.fn((x: number, y: number) => {
      if (target === null || moveTo === null) return false;
      moveTo(target, x, y);
      g.onChange?.();
      return true;
    }),
    end: vi.fn(() => {
      const moved = start !== null;
      start = null;
      moveTo = null;
      return moved;
    }),
    cancel: vi.fn(() => {
      if (target !== null && start !== null) {
        target.position.set(...start.position);
        target.quaternion.set(...start.quaternion);
        g.onChange?.();
      }
      start = null;
      moveTo = null;
    }),
  };
  return g;
}

function gizmoHarness(target: Measurement | null) {
  const gizmo = fakeGizmo();
  const previews: (Measurement | null)[] = [];
  const commits: Measurement[] = [];
  let current = target;
  const input = new MeasureGizmoInput({
    gizmo: gizmo as unknown as MeasureGizmoDeps['gizmo'],
    target: () => current,
    camera: () => ({}) as never,
    size: () => ({ width: 200, height: 200 }),
    preview: (x) => void previews.push(x),
    commit: (x) => void commits.push(x),
    requestRender: () => undefined,
  });
  return { input, gizmo, previews, commits, setTarget: (x: Measurement | null) => (current = x) };
}

const press = { button: 0, shift: false, ctrl: false, alt: false, meta: false } as never;

describe('UT-9045 MeasureGizmoInput の移動・回転・取り消し', () => {
  const d = m('distanceHorizontal', [[0, 0, 1], [2, 0, 1]], { id: 'd' });
  it('描く前に重心へ移動の形(水平の回転つき・サイトの軸)で付け、計測が無くなれば外す', () => {
    const h = gizmoHarness(d);
    h.input.prepareFrame();
    expect(h.gizmo.attach).toHaveBeenCalledWith(h.input.proxy, 'translate');
    expect(h.gizmo.space).toBe('world');
    expect(h.gizmo.moveWithRotate).toBe(true);
    expect(h.input.proxy.position.toArray()).toEqual([1, 0, 1]);
    expect(h.input.targetId).toBe('d');
    h.setTarget(null);
    h.input.prepareFrame();
    expect(h.gizmo.detach).toHaveBeenCalled();
    expect(h.input.targetId).toBeNull();
  });
  it('X の矢印のドラッグは写しを描き、離したときに 1 回だけ保存する', () => {
    const h = gizmoHarness(d);
    h.input.prepareFrame();
    expect(h.input.down(0, 0, 0, press)).toBe(true);
    expect(h.input.dragging).toBe(true);
    h.input.move(50, 0);
    h.input.prepareFrame();
    expect(h.previews.at(-1)!.points).toEqual([[0.5, 0, 1], [2.5, 0, 1]]);
    expect(h.commits).toEqual([]);
    h.input.up();
    expect(h.previews.at(-1)).toBeNull();
    expect(h.commits.map((x) => x.points)).toEqual([[[0.5, 0, 1], [2.5, 0, 1]]]);
    expect(h.input.dragging).toBe(false);
  });
  it('円弧のドラッグは重心を通る鉛直の軸のまわりに回し、ドラッグ中の Escape は戻して保存しない', () => {
    const h = gizmoHarness(d);
    h.input.prepareFrame();
    h.gizmo.hitAxis = 'rz';
    expect(h.input.down(0, 0, 0, press)).toBe(true);
    h.input.move(Math.PI * 50, 0);
    h.input.prepareFrame();
    const p = h.previews.at(-1)!.points;
    expect(p[0]![0]).toBeCloseTo(1, 9);
    expect(p[0]![1]).toBeCloseTo(-1, 9);
    expect(p[0]![2]).toBe(1);
    expect(h.input.key('Escape')).toBe(true);
    expect(h.previews.at(-1)).toBeNull();
    expect(h.input.dragging).toBe(false);
    h.input.up();
    expect(h.commits).toEqual([]);
    expect(h.input.key('Escape')).toBe(false);
  });
  it('修飾キー・左以外のボタン・当たりの無い押下・ギズモを付けていない間は取らない', () => {
    const h = gizmoHarness(d);
    expect(h.input.down(0, 0, 0, press)).toBe(false);
    h.input.prepareFrame();
    expect(h.input.down(0, 0, 0, { ...(press as object), ctrl: true } as never)).toBe(false);
    expect(h.input.down(0, 0, 0, { ...(press as object), button: 2 } as never)).toBe(false);
    h.gizmo.hitAxis = null;
    expect(h.input.down(0, 0, 0, press)).toBe(false);
    expect(h.input.lookDelayPx()).toBe(0);
  });
  it('yawOf は鉛直の軸のまわりの四元数の角', () => {
    const o = new Object3D();
    o.quaternion.setFromAxisAngle({ x: 0, y: 0, z: 1 } as never, 0.7);
    expect(yawOf(o.quaternion)).toBeCloseTo(0.7, 12);
  });
});

describe('UT-9046 配線の原文: Ctrl+C・Ctrl+V、ギズモの持ち手、拡大鏡、ホバーの道具', () => {
  it('Viewport は入力欄の外で Ctrl+C を写しに、置いている途中とドラッグの間でない Ctrl+V をホバーの点への貼りに使う', () => {
    const vp = source('src/renderer/app/viewport.ts');
    const body = vp.slice(vp.indexOf('protected measureShortcut(e: KeyboardEvent)'), vp.indexOf('protected dragOver('));
    const focus = body.indexOf("focus === 'text' || focus === 'select' || focus === 'slider'");
    const copy = body.indexOf('this.measure.copy()');
    expect(focus).toBeGreaterThan(0);
    expect(copy).toBeGreaterThan(focus);
    for (const s of ["(e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.code === 'KeyC' || e.code === 'KeyV')", "mode === 'placing' || mode === 'dragging' || (this.#measureGizmo?.dragging ?? false)", 'this.measure.paste(m?.hoverPoint() ?? null)']) expect(body, s).toContain(s);
  });
  it('ギズモの持ち手は計測の持ち手の直前とパノラマの表示の列の先頭に入り、選んで表示を入れ道具を選んでいない計測にだけ付く', () => {
    const sv = source('src/renderer/view/site-view-controller.ts');
    const use = sv.slice(sv.indexOf('useMeasureGizmo(gizmo: PointerClaim)'), sv.indexOf('useHideSession(hide: SiteHideSession)'));
    expect(use).toContain('this.#claims.indexOf(this.measure)');
    expect(use).toContain('this.#claims.splice(at, 0, claim)');
    expect(use).toContain('this.#panoClaims.unshift(claim)');
    const vp = source('src/renderer/app/viewport.ts');
    expect(vp).toContain('return s !== null && s.visible && !m.active && this.hide.session() === null ? s : null;');
    expect(vp).toContain('commit: (x) => this.measure.update(x)');
    expect(vp).toContain("toolsBlocked: () => (this.#measureGizmoView?.hoveredAxis ?? null) !== null || (this.#measureGizmo?.dragging ?? false)");
  });
  it('拡大鏡は点群の表示でもカーソルを追い、表示の設定で切れる', () => {
    const pv = source('src/renderer/view/pano-view-controller.ts');
    const cloud = pv.slice(pv.indexOf('if (this.#current === null) {\n        // 点群の表示'), pv.indexOf('hoverAt(e);\n        return;\n      }\n      // カーソルの円盤'));
    expect(cloud).toContain('this.#magnifierAt = onCanvas(e) ? local(e) : null;');
    const drawMag = pv.slice(pv.indexOf('  #drawMagnifier(): void {'), pv.indexOf('  get magnifier()'));
    expect(drawMag).toContain('this.#deps.magnifierOn?.() === false');
    expect(drawMag).not.toContain('this.#current === null');
    expect(source('src/renderer/app/viewport.ts')).toContain('magnifierOn: () => this.#settings.settings().measureDisplay.magnifier');
  });
  it('ホバーの道具のボタンは色・非表示・削除(確認)をサービスへ渡す', () => {
    const vp = source('src/renderer/app/viewport.ts');
    for (const s of ["if (action === 'color') measure.recolor(id);", "else if (action === 'hide') measure.setVisible(id, false);", 'else measure.requestRemove(id);']) expect(vp).toContain(s);
    const ov = source('src/renderer/view/measure-overlay.ts');
    for (const s of ["for (const action of ['color', 'hide', 'remove'] as const)", "b.dataset['testid'] = `measure-hover-${action}`", "el.addEventListener('pointerleave'", 'if (!this.#toolsHovered) this.#removeTools();']) expect(ov).toContain(s);
  });
});
