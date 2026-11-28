// 2D フロアマップの回転の角度の丸め(詳細設計 §21.4.6・§21.4.11。単体試験仕様 test-unit/floor-map-rotate.yml)。
import { describe, expect, it } from 'vitest';
import { MAP_ROTATION_STEP_DEG, isMapRotation, normalizeMapRotation } from '../../src/shared/map-rotation.ts';

describe('UT-7800 normalizeMapRotation は 0.1° に丸めて (−180, 180] に収め、isMapRotation は丸めた値だけを受ける', () => {
  it('丸めと範囲', () => {
    expect(MAP_ROTATION_STEP_DEG).toBe(0.1);
    expect(normalizeMapRotation(12.34)).toBe(12.3);
    expect(normalizeMapRotation(12.36)).toBe(12.4);
    expect(normalizeMapRotation(180)).toBe(180);
    expect(normalizeMapRotation(-180)).toBe(180);
    expect(normalizeMapRotation(190)).toBe(-170);
    expect(normalizeMapRotation(-190)).toBe(170);
    expect(normalizeMapRotation(720.5)).toBe(0.5);
    expect(normalizeMapRotation(-359.9)).toBe(0.1);
    expect(Object.is(normalizeMapRotation(-0.04), 0)).toBe(true);
    expect(Object.is(normalizeMapRotation(-360), 0)).toBe(true);
  });
  it('有限でなければ 0', () => {
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) expect(normalizeMapRotation(v)).toBe(0);
  });
  it('isMapRotation', () => {
    for (const v of [0, 12.3, -179.9, 180]) expect(isMapRotation(v), String(v)).toBe(true);
    for (const v of [12.34, -180, 181, Number.NaN, '0', null]) expect(isMapRotation(v), String(v)).toBe(false);
  });
});
