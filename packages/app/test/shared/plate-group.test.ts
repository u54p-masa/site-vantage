// shared/plate-group.ts(詳細設計 §16.3.1・§16.5.2)。parseGroup の境界と matchPlace の当て。
import { describe, expect, it } from 'vitest';
import type { PlaceResult } from '../../src/shared/plate-api.ts';
import { GROUP_FIELDS, type PlaceRule, checkGroupField, groupDisplayName, isBuiltinGroupId, matchPlace, parseGroup } from '../../src/shared/plate-group.ts';

const rule = (r: Partial<PlaceRule> = {}): PlaceRule => ({
  facing: 'any', toleranceDeg: 10, floorHeight: null, ceilingMax: null, cylinder: 'any', radius: null, wall: 'any', size: null, ...r,
});

/** 通る定義。 */
const valid = (): Record<string, unknown> => ({
  id: 'g1',
  rev: 3,
  builtin: false,
  enabled: true,
  name: '銘板',
  color: 5,
  detect: { prompt: 'Find nameplates.', samWord: 'nameplate' },
  place: [rule()],
  items: [
    { key: 'model', name: '型番', column: 'model' },
    { key: 'serial', name: '製造番号', column: null },
  ],
  hint: { text: '', script: 'latin', vertical: false },
  direction: 'none',
});

const withKey = (path: string, value: unknown): Record<string, unknown> => {
  const g = structuredClone(valid());
  const keys = path.split('.');
  let o: Record<string, unknown> = g;
  for (const k of keys.slice(0, -1)) o = (/^\d+$/.test(k) ? (o as unknown as unknown[])[Number(k)] : o[k]) as Record<string, unknown>;
  const last = keys.at(-1)!;
  if (value === undefined) delete o[last];
  else if (/^\d+$/.test(last)) (o as unknown as unknown[])[Number(last)] = value;
  else o[last] = value;
  return g;
};

const issueOf = (v: unknown): { key: string; reason: string } | null => {
  const r = parseGroup(v);
  return r.ok ? null : r.issue;
};

const items = (n: number): unknown[] => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, name: `項目${i}`, column: null }));

describe('UT-1800 parseGroup の形と範囲', () => {
  it('通る定義はそのまま通り、builtin は ID で決まる', () => {
    const r = parseGroup(valid());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.rev).toBe(3);
      expect(r.value.builtin).toBe(false);
    }
  });
  it.each([
    ['a', true], ['a'.repeat(32), true], ['a'.repeat(33), false], ['-ab', false], ['ab-', false], ['Ab', false], ['a-b', true],
  ])('id %s → %s', (id, pass) => {
    expect(issueOf(withKey('id', id))).toEqual(pass ? null : { key: 'id', reason: 'pattern' });
  });
  it.each([
    ['', false], ['あ'.repeat(64), true], ['あ'.repeat(65), false],
  ])('name の字数 %#', (name, pass) => {
    expect(issueOf(withKey('name', name))).toEqual(pass ? null : { key: 'name', reason: 'length' });
  });
  it('name の {ja, en} は両方が要る', () => {
    expect(issueOf(withKey('name', { ja: '銘板', en: 'Plate' }))).toBeNull();
    expect(issueOf(withKey('name', { ja: '銘板' }))).toEqual({ key: 'name.en', reason: 'missing' });
    expect(issueOf(withKey('name', { en: 'Plate' }))).toEqual({ key: 'name.ja', reason: 'missing' });
  });
  it.each([
    [-1, 'range'], [0, null], [11, null], [12, 'range'], [1.5, 'type'],
  ])('color %s', (color, reason) => {
    expect(issueOf(withKey('color', color))).toEqual(reason === null ? null : { key: 'color', reason });
  });
  it.each([
    [0, null], [90, null], [91, 'range'],
  ])('toleranceDeg %s', (tol, reason) => {
    expect(issueOf(withKey('place.0.toleranceDeg', tol))).toEqual(reason === null ? null : { key: 'place[0].toleranceDeg', reason });
  });
  it.each([
    [[2, 1], 'order'], [[-1, 30], null], [[-1.1, 1], 'range'],
  ])('floorHeight %j', (span, reason) => {
    expect(issueOf(withKey('place.0.floorHeight', span))).toEqual(reason === null ? null : { key: 'place[0].floorHeight', reason });
  });
  it.each([
    [[0.4, 10], 'range'], [[0.5, 10], null], [[1, 200], null], [[1, 201], 'range'],
  ])('radius %j', (span, reason) => {
    expect(issueOf(withKey('place.0.radius', span))).toEqual(reason === null ? null : { key: 'place[0].radius', reason });
  });
  it.each([
    [[1, 500], null], [[1, 501], 'range'],
  ])('size %j', (span, reason) => {
    expect(issueOf(withKey('place.0.size', span))).toEqual(reason === null ? null : { key: 'place[0].size', reason });
  });
  it('items は 1〜16 個', () => {
    expect(issueOf(withKey('items', []))).toEqual({ key: 'items', reason: 'length' });
    expect(issueOf(withKey('items', items(1)))).toBeNull();
    expect(issueOf(withKey('items', items(16)))).toBeNull();
    expect(issueOf(withKey('items', items(17)))).toEqual({ key: 'items', reason: 'length' });
  });
  it('items のキーと column は重ならず、null の column の重なりは許す', () => {
    expect(issueOf(withKey('items', [{ key: 'a', name: 'A', column: null }, { key: 'a', name: 'B', column: null }]))).toEqual({ key: 'items[1].key', reason: 'duplicate' });
    expect(issueOf(withKey('items', [{ key: 'a', name: 'A', column: 'model' }, { key: 'b', name: 'B', column: 'model' }]))).toEqual({ key: 'items[1].column', reason: 'duplicate' });
    expect(issueOf(withKey('items', [{ key: 'a', name: 'A', column: null }, { key: 'b', name: 'B', column: null }]))).toBeNull();
  });
  it('place は 1〜4 個', () => {
    expect(issueOf(withKey('place', []))).toEqual({ key: 'place', reason: 'length' });
    expect(issueOf(withKey('place', [rule(), rule(), rule(), rule()]))).toBeNull();
    expect(issueOf(withKey('place', [rule(), rule(), rule(), rule(), rule()]))).toEqual({ key: 'place', reason: 'length' });
  });
});

describe('UT-1801 文字列の数え方と改行', () => {
  it('a. 前後に空白のある 64 字の名前は通り、空白を除いた値になる', () => {
    const r = parseGroup(withKey('name', `  ${'名'.repeat(64)}\t `));
    expect(r.ok && r.value.name).toBe('名'.repeat(64));
  });
  it('b. 絵文字(サロゲートの対)64 個はコードポイントで 64 字', () => {
    expect(issueOf(withKey('name', '😀'.repeat(64)))).toBeNull();
    expect(issueOf(withKey('name', '😀'.repeat(65)))).toEqual({ key: 'name', reason: 'length' });
  });
  it('c. prompt と hint.text の改行は通る', () => {
    expect(issueOf(withKey('detect.prompt', 'line1\nline2\r\nline3'))).toBeNull();
    expect(issueOf(withKey('hint.text', 'a\nb'))).toBeNull();
  });
  it('d. name と items の name の改行は拒む', () => {
    expect(issueOf(withKey('name', 'a\nb'))).toEqual({ key: 'name', reason: 'control' });
    expect(issueOf(withKey('items', [{ key: 'a', name: 'x\ny', column: null }]))).toEqual({ key: 'items[0].name', reason: 'control' });
  });
  it('e. prompt のタブ・U+0007 は拒む', () => {
    expect(issueOf(withKey('detect.prompt', 'a\tb'))).toEqual({ key: 'detect.prompt', reason: 'control' });
    expect(issueOf(withKey('detect.prompt', 'a\u0007b'))).toEqual({ key: 'detect.prompt', reason: 'control' });
  });
});

describe('UT-1802 flow は全部の規則が円筒の上を要るときだけ', () => {
  const g = (direction: string, place: PlaceRule[]): Record<string, unknown> => ({ ...valid(), direction, place });
  it('a. flow で 1 つの required は通る', () => {
    expect(issueOf(g('flow', [rule({ cylinder: 'required' })]))).toBeNull();
  });
  it('b. flow で片方が any は拒み、arrow なら通る', () => {
    const place = [rule({ cylinder: 'required' }), rule({ cylinder: 'any' })];
    expect(issueOf(g('flow', place))).toEqual({ key: 'direction', reason: 'flowRule' });
    expect(issueOf(g('arrow', place))).toBeNull();
  });
  it('c. flow で forbidden は拒む', () => {
    expect(issueOf(g('flow', [rule({ cylinder: 'forbidden' })]))).toEqual({ key: 'direction', reason: 'flowRule' });
  });
});

describe('UT-1803 SAM の語', () => {
  it.each([
    ['nameplate', true], ['room sign', true], ['pipe-label', true], [`a${'b'.repeat(63)}`, true], [`a${'b'.repeat(64)}`, false], ['', false], ['1abc', false], ['銘板', false], ['a_b', false],
  ])('%s → %s', (w, pass) => {
    expect(issueOf(withKey('detect.samWord', w))).toEqual(pass ? null : { key: 'detect.samWord', reason: 'pattern' });
  });
});

describe('UT-W1000 parseGroup の欠け・型違い・余分', () => {
  it('定義でない値', () => {
    expect(issueOf(null)).toEqual({ key: '', reason: 'type' });
    expect(issueOf([])).toEqual({ key: '', reason: 'type' });
  });
  it.each(GROUP_FIELDS.map((k) => [k]))('%s の欠け・null', (k) => {
    expect(issueOf(withKey(k, undefined))).toEqual({ key: k, reason: 'missing' });
    const r = issueOf(withKey(k, null));
    expect(r?.key.startsWith(k)).toBe(true);
    expect(r?.reason).toBe('type');
  });
  it('余分なキーは拒み、rev と builtin は省略できる', () => {
    expect(issueOf({ ...valid(), extra: 1 })).toEqual({ key: 'extra', reason: 'extra' });
    const { rev: _rev, builtin: _b, ...rest } = valid();
    const r = parseGroup(rest);
    expect(r.ok && r.value.rev).toBe(1);
  });
  it('rev と builtin の型違い', () => {
    expect(issueOf(withKey('rev', 0))).toEqual({ key: 'rev', reason: 'range' });
    expect(issueOf(withKey('rev', 1.5))).toEqual({ key: 'rev', reason: 'type' });
    expect(issueOf(withKey('rev', '1'))).toEqual({ key: 'rev', reason: 'type' });
    expect(issueOf(withKey('builtin', 'yes'))).toEqual({ key: 'builtin', reason: 'type' });
  });
  it('builtin の値は信じず ID で決める', () => {
    const r = parseGroup({ ...valid(), id: 'room-sign', builtin: false });
    expect(r.ok && r.value.builtin).toBe(true);
    const u = parseGroup({ ...valid(), builtin: true });
    expect(u.ok && u.value.builtin).toBe(false);
  });
  it.each([
    ['name', 5, 'name', 'type'],
    ['name', { ja: 1, en: 'x' }, 'name.ja', 'type'],
    ['name', { ja: 'x', en: '' }, 'name.en', 'length'],
    ['name', { ja: 'x', en: 'y', fr: 'z' }, 'name.fr', 'extra'],
    ['enabled', 'yes', 'enabled', 'type'],
    ['color', '1', 'color', 'type'],
    ['detect', { prompt: 'x' }, 'detect.samWord', 'missing'],
    ['detect', { prompt: '', samWord: 'a' }, 'detect.prompt', 'length'],
    ['detect', { prompt: 'x'.repeat(501), samWord: 'a' }, 'detect.prompt', 'length'],
    ['detect', { prompt: 'x', samWord: 1 }, 'detect.samWord', 'type'],
    ['detect', { prompt: 1, samWord: 'a' }, 'detect.prompt', 'type'],
    ['place', 'x', 'place', 'type'],
    ['place', [1], 'place[0]', 'type'],
    ['place', [{ ...rule(), more: 1 }], 'place[0].more', 'extra'],
    ['place', [{ ...rule(), facing: 'side' }], 'place[0].facing', 'range'],
    ['place', [{ ...rule(), facing: 1 }], 'place[0].facing', 'type'],
    ['place', [{ ...rule(), toleranceDeg: '1' }], 'place[0].toleranceDeg', 'type'],
    ['place', [{ ...rule(), floorHeight: [1] }], 'place[0].floorHeight', 'type'],
    ['place', [{ ...rule(), floorHeight: [1, 2, 3] }], 'place[0].floorHeight', 'type'],
    ['place', [{ ...rule(), floorHeight: [1, 'x'] }], 'place[0].floorHeight', 'type'],
    ['place', [{ ...rule(), floorHeight: 1 }], 'place[0].floorHeight', 'type'],
    ['place', [{ ...rule(), ceilingMax: 11 }], 'place[0].ceilingMax', 'range'],
    ['place', [{ ...rule(), ceilingMax: 'x' }], 'place[0].ceilingMax', 'type'],
    ['place', [{ ...rule(), cylinder: 'yes' }], 'place[0].cylinder', 'range'],
    ['place', [{ ...rule(), radius: [2, 1] }], 'place[0].radius', 'order'],
    ['place', [{ ...rule(), wall: 'maybe' }], 'place[0].wall', 'range'],
    ['place', [{ ...rule(), size: [0.4, 1] }], 'place[0].size', 'range'],
    ['items', 'x', 'items', 'type'],
    ['items', [1], 'items[0]', 'type'],
    ['items', [{ key: 'a', name: 'A' }], 'items[0].column', 'missing'],
    ['items', [{ key: 1, name: 'A', column: null }], 'items[0].key', 'type'],
    ['items', [{ key: 'A', name: 'A', column: null }], 'items[0].key', 'pattern'],
    ['items', [{ key: 'a', name: '', column: null }], 'items[0].name', 'length'],
    ['items', [{ key: 'a', name: 'A', column: 'other' }], 'items[0].column', 'range'],
    ['hint', 'x', 'hint', 'type'],
    ['hint', { text: '' }, 'hint.script', 'missing'],
    ['hint', { text: 'x'.repeat(501), script: 'latin', vertical: false }, 'hint.text', 'length'],
    ['hint', { text: '', script: 'greek', vertical: false }, 'hint.script', 'range'],
    ['hint', { text: '', script: 'latin', vertical: 'no' }, 'hint.vertical', 'type'],
    ['hint', { text: 1, script: 'latin', vertical: false }, 'hint.text', 'type'],
    ['direction', 'left', 'direction', 'range'],
  ])('%s = %j → %s %s', (field, value, key, reason) => {
    expect(issueOf(withKey(field, value))).toEqual({ key, reason });
    // 欄ごとの確かめも同じ理由を返し、例外を投げない。
    expect(checkGroupField(field as (typeof GROUP_FIELDS)[number], value)).toEqual({ key, reason });
  });
  it('表示の名前と初めのグループの ID', () => {
    expect(groupDisplayName('銘板', 'en')).toBe('銘板');
    expect(groupDisplayName({ ja: '銘板', en: 'Plate' }, 'en')).toBe('Plate');
    expect(isBuiltinGroupId('pipe-marker')).toBe(true);
    expect(isBuiltinGroupId('g1')).toBe(false);
  });
  it('欄ごとの確かめは通る値に null を返す', () => {
    for (const k of GROUP_FIELDS) expect(checkGroupField(k, valid()[k])).toBeNull();
  });
});

const result = (r: Partial<PlaceResult> = {}): PlaceResult => ({
  facing: 90, floorHeight: 1.5, ceilingDistance: 1.0, onCylinder: false, cylinderRadius: null, onWall: true, size: 0.2, place: 'wall', unknown: [], ...r,
});

/** ceiling-sign の 2 つの規則(下向き ±15°・縦 ±20°、どちらも天井から 1.0 m 以内)。 */
const CEILING_RULES = [rule({ facing: 'down', toleranceDeg: 15, ceilingMax: 1.0 }), rule({ facing: 'vertical', toleranceDeg: 20, ceilingMax: 1.0 })];
const ROOM_RULES = [rule({ facing: 'vertical', toleranceDeg: 20, floorHeight: [0.8, 2.8], wall: 'on', size: [5, 120] })];

describe('UT-1813 matchPlace', () => {
  it('a. 下向き・天井 null は合い、unknown に ceilingDistance', () => {
    expect(matchPlace(CEILING_RULES, result({ facing: 180, ceilingDistance: null }))).toEqual({ match: true, unknown: ['ceilingDistance'] });
  });
  it('b. 縦・天井から 0.9 m は合う', () => {
    expect(matchPlace(CEILING_RULES, result({ facing: 90, ceilingDistance: 0.9 }))).toEqual({ match: true, unknown: [] });
  });
  it('c. 縦・天井から 1.1 m は合わない', () => {
    expect(matchPlace(CEILING_RULES, result({ facing: 90, ceilingDistance: 1.1 }))).toEqual({ match: false, unknown: [] });
  });
  it('d. 上向きは合わない', () => {
    expect(matchPlace(CEILING_RULES, result({ facing: 0, ceilingDistance: 0.5 }))).toEqual({ match: false, unknown: [] });
  });
  it('room-sign に床からの高さだけが null の壁の上の縦は合い、unknown に floorHeight', () => {
    expect(matchPlace(ROOM_RULES, result({ facing: 90, floorHeight: null, onWall: true, size: 0.3 }))).toEqual({ match: true, unknown: ['floorHeight'] });
  });
});

describe('UT-W1002 matchPlace の分岐', () => {
  it.each([
    ['up', 15, 15, true], ['up', 15, 15.1, false],
    ['down', 15, 165, true], ['down', 15, 164.9, false],
    ['vertical', 20, 70, true], ['vertical', 20, 110, true], ['vertical', 20, 69.9, false],
    ['any', 0, 45, true],
  ] as const)('facing %s ±%s に θ %s → %s', (facing, tol, theta, match) => {
    expect(matchPlace([rule({ facing, toleranceDeg: tol })], result({ facing: theta })).match).toBe(match);
  });
  it('facing が null は通して名前を残し、円筒の上なら向きを問わない', () => {
    expect(matchPlace([rule({ facing: 'up' })], result({ facing: null }))).toEqual({ match: true, unknown: ['facing'] });
    expect(matchPlace([rule({ facing: 'up' })], result({ facing: 90, onCylinder: true }))).toEqual({ match: true, unknown: [] });
  });
  it('floorHeight の範囲は両端を含む', () => {
    const r = [rule({ floorHeight: [0.8, 2.8] })];
    expect(matchPlace(r, result({ floorHeight: 0.8 })).match).toBe(true);
    expect(matchPlace(r, result({ floorHeight: 2.8 })).match).toBe(true);
    expect(matchPlace(r, result({ floorHeight: 0.79 })).match).toBe(false);
    expect(matchPlace(r, result({ floorHeight: 2.81 })).match).toBe(false);
  });
  it('ceilingMax の端と null', () => {
    expect(matchPlace([rule({ ceilingMax: 1 })], result({ ceilingDistance: 1 })).match).toBe(true);
    expect(matchPlace([rule()], result({ ceilingDistance: null }))).toEqual({ match: true, unknown: [] });
  });
  it.each([
    ['required', true, true], ['required', false, false], ['forbidden', true, false], ['forbidden', false, true], ['any', true, true], ['any', false, true],
  ] as const)('cylinder %s に onCylinder %s → %s', (cylinder, on, match) => {
    expect(matchPlace([rule({ cylinder })], result({ onCylinder: on, cylinderRadius: on ? 0.05 : null })).match).toBe(match);
  });
  it('cylinder の null は通して名前を残す', () => {
    expect(matchPlace([rule({ cylinder: 'required' })], result({ onCylinder: null }))).toEqual({ match: true, unknown: ['cylinder'] });
  });
  it('円筒の半径(cm)の範囲は両端を含み、半径が null なら確かめない', () => {
    const r = [rule({ cylinder: 'required', radius: [1, 40] })];
    expect(matchPlace(r, result({ onCylinder: true, cylinderRadius: 0.01 })).match).toBe(true);
    expect(matchPlace(r, result({ onCylinder: true, cylinderRadius: 0.4 })).match).toBe(true);
    expect(matchPlace(r, result({ onCylinder: true, cylinderRadius: 0.41 })).match).toBe(false);
    expect(matchPlace(r, result({ onCylinder: true, cylinderRadius: null })).match).toBe(true);
  });
  it.each([
    ['on', true, true], ['on', false, false], ['off', true, false], ['off', false, true], ['any', false, true],
  ] as const)('wall %s に onWall %s → %s', (wall, on, match) => {
    expect(matchPlace([rule({ wall })], result({ onWall: on })).match).toBe(match);
  });
  it('wall の null は通して名前を残す', () => {
    expect(matchPlace([rule({ wall: 'off' })], result({ onWall: null }))).toEqual({ match: true, unknown: ['wall'] });
  });
  it('size(cm)の範囲は両端を含み、null は通して名前を残す', () => {
    const r = [rule({ size: [5, 120] })];
    expect(matchPlace(r, result({ size: 0.05 })).match).toBe(true);
    expect(matchPlace(r, result({ size: 1.2 })).match).toBe(true);
    expect(matchPlace(r, result({ size: 0.049 })).match).toBe(false);
    expect(matchPlace(r, result({ size: 1.21 })).match).toBe(false);
    expect(matchPlace(r, result({ size: null }))).toEqual({ match: true, unknown: ['size'] });
  });
  it('規則が空なら合わず、前の規則が外れても後の規則で合う', () => {
    expect(matchPlace([], result())).toEqual({ match: false, unknown: [] });
    expect(matchPlace([rule({ wall: 'off' }), rule({ wall: 'on', floorHeight: [0, 1] })], result({ onWall: true, floorHeight: null }))).toEqual({ match: true, unknown: ['floorHeight'] });
  });
});
