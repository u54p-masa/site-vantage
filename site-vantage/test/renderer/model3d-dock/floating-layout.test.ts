// 浮いた窓の大きさと位置の純関数(詳細設計 §64.3。単体試験仕様 test-unit/model3d-floating.yml)。
import { describe, expect, it } from 'vitest';
import { FLOAT_HEAD_PX, FLOAT_MARGIN_PX, FLOAT_MIN_HEIGHT_PX, FLOAT_WIDTH_PX, clampFloat, dragFloat, floatMaxHeight, floatWidthToSave } from '../../../src/renderer/model3d-dock/floating-layout.ts';

const AREA = { width: 1000, height: 600 };

describe('UT-6950 clampFloat は窓を中央パネルの中へ挟み、dragFloat は動いた量を足して挟む', () => {
  it('定数と挟む', () => {
    expect([FLOAT_WIDTH_PX, FLOAT_HEAD_PX, FLOAT_MARGIN_PX, FLOAT_MIN_HEIGHT_PX]).toEqual([280, 26, 16, 64]);
    expect(clampFloat({ x: 100, y: 50 }, AREA)).toEqual({ x: 100, y: 50 });
    expect(clampFloat({ x: -20, y: -5 }, AREA)).toEqual({ x: 0, y: 0 });
    expect(clampFloat({ x: 900, y: 900 }, AREA)).toEqual({ x: 720, y: 574 });
    expect(clampFloat({ x: 900, y: 50 }, AREA, 400)).toEqual({ x: 600, y: 50 });
    expect(clampFloat({ x: 900, y: 50 }, AREA, 100)).toEqual({ x: 720, y: 50 });
    expect(clampFloat({ x: 50, y: 50 }, { width: 200, height: 20 })).toEqual({ x: 0, y: 0 });
    expect(clampFloat({ x: Number.NaN, y: Infinity }, AREA)).toEqual({ x: 0, y: 0 });
  });
  it('ドラッグ', () => {
    expect(dragFloat({ x: 100, y: 50 }, 30, -10, AREA)).toEqual({ x: 130, y: 40 });
    expect(dragFloat({ x: 100, y: 50 }, 2000, 2000, AREA)).toEqual({ x: 720, y: 574 });
    expect(dragFloat({ x: 100, y: 50 }, 2000, 0, AREA, 400)).toEqual({ x: 600, y: 50 });
  });
  it('伸縮で覚える幅', () => {
    expect([floatWidthToSave(300.6), floatWidthToSave(100), floatWidthToSave(Number.NaN)]).toEqual([301, 280, 280]);
  });
});

describe('UT-6951 floatMaxHeight は中央パネルの高さから余白を引き、見出しの高さを下回らない', () => {
  it('高さ', () => {
    expect(floatMaxHeight(AREA)).toBe(584);
    expect(floatMaxHeight({ width: 1, height: 10 })).toBe(26);
  });
});
