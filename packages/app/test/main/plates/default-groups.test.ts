// main/plates/default-groups.ts(機能設計 §15.3.2、詳細設計 §16.3.1)。初めの 5 つのグループの定義。
import { describe, expect, it } from 'vitest';
import { DEFAULT_GROUPS, defaultGroup } from '../../../src/main/plates/default-groups.ts';
import { BUILTIN_GROUP_IDS, parseGroup } from '../../../src/shared/plate-group.ts';

describe('UT-1812 初めの 5 つのグループ', () => {
  it('1. ID が機能設計の表の 5 つ', () => {
    expect(DEFAULT_GROUPS.map((g) => g.id)).toEqual(['equipment-nameplate', 'room-sign', 'floor-sign', 'ceiling-sign', 'pipe-marker']);
    expect(DEFAULT_GROUPS.map((g) => g.id)).toEqual([...BUILTIN_GROUP_IDS]);
  });
  it('2. 名前が {ja, en} で空でない', () => {
    for (const g of DEFAULT_GROUPS) {
      expect(typeof g.name).toBe('object');
      const name = g.name as { ja: string; en: string };
      expect(name.ja.length).toBeGreaterThan(0);
      expect(name.en.length).toBeGreaterThan(0);
    }
  });
  it('3. ceiling-sign は規則 2 つ(下向き ±15°・縦 ±20° で、どちらも天井から 1.0 m 以内)', () => {
    const place = defaultGroup('ceiling-sign')!.place;
    expect(place).toHaveLength(2);
    expect(place[0]).toMatchObject({ facing: 'down', toleranceDeg: 15, ceilingMax: 1.0 });
    expect(place[1]).toMatchObject({ facing: 'vertical', toleranceDeg: 20, ceilingMax: 1.0 });
  });
  it('4. pipe-marker は円筒の上が要り半径 1〜40 cm、向きは flow', () => {
    const g = defaultGroup('pipe-marker')!;
    expect(g.place).toHaveLength(1);
    expect(g.place[0]).toMatchObject({ cylinder: 'required', radius: [1, 40] });
    expect(g.direction).toBe('flow');
  });
  it('5. floor-sign と ceiling-sign は arrow、他は none', () => {
    expect(Object.fromEntries(DEFAULT_GROUPS.map((g) => [g.id, g.direction]))).toEqual({
      'equipment-nameplate': 'none', 'room-sign': 'none', 'floor-sign': 'arrow', 'ceiling-sign': 'arrow', 'pipe-marker': 'flow',
    });
  });
  it('機能設計の表の場所の条件と SAM の語', () => {
    expect(defaultGroup('equipment-nameplate')!.place[0]).toMatchObject({ facing: 'any', wall: 'off', floorHeight: [0, 4], size: [2, 60] });
    expect(defaultGroup('room-sign')!.place[0]).toMatchObject({ facing: 'vertical', toleranceDeg: 20, wall: 'on', floorHeight: [0.8, 2.8], size: [5, 120] });
    expect(defaultGroup('floor-sign')!.place[0]).toMatchObject({ facing: 'up', toleranceDeg: 15 });
    expect(DEFAULT_GROUPS.map((g) => g.detect.samWord)).toEqual(['nameplate', 'room sign', 'floor marking', 'hanging sign', 'pipe label']);
  });
  it('6. 全部 parseGroup を通り、rev 1・builtin・有効', () => {
    for (const g of DEFAULT_GROUPS) {
      const r = parseGroup(g);
      expect(r).toEqual({ ok: true, value: g });
      expect(g).toMatchObject({ rev: 1, builtin: true, enabled: true });
    }
  });
  it('初めの ID でなければ null', () => {
    expect(defaultGroup('g1')).toBeNull();
  });
});
