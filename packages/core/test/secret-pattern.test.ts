// mask/secret-pattern.ts と fillColor の値 secret(詳細設計 §4.16。test-unit/core-secret-pattern.yml の UT-1959・UT-1960)。
import { describe, expect, it } from 'vitest';
import { secretCellPx, secretCoverage, SECRET_CELL_DEG } from '../src/mask/secret-pattern.ts';
import { fillColorRgb } from '../src/mask/settings.ts';

describe('UT-1959 ㊙の模様は格子に繰り返し、マスの外周は白地で、1 マスは視角 5°', () => {
  it('UT-1959 繰り返しと余白と大きさ', () => {
    const cell = 40;
    expect(secretCoverage(3, 20, cell)).toBe(0);
    expect(secretCoverage(20, 3, cell)).toBe(0);
    const inside: number[] = [];
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) inside.push(secretCoverage(x, y, cell));
    expect(Math.max(...inside)).toBeGreaterThan(0.9);
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) expect(secretCoverage(x + cell * 3, y + cell * 2, cell)).toBe(inside[y * cell + x]);
    expect(SECRET_CELL_DEG).toBe(5);
    expect(secretCellPx('equirect', 7200)).toBe(100);
    expect(secretCellPx('equirect', 360)).toBe(12);
  });
  it('UT-1959 地の色は白(レポートの塗った色)', () => {
    expect(fillColorRgb('secret')).toEqual([255, 255, 255]);
  });
});
