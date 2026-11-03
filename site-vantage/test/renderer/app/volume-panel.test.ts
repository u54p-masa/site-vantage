// 体積の計測の節の条件の範囲と結果の表し方(詳細設計 §11.1・機能設計 §10.4.2・§10.4.5)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConditionState } from '../../../src/renderer/services/volume.service.ts';
import { DEFAULT_CONDITIONS } from '../../../src/renderer/services/volume.service.ts';
import { ceilingText, conditionIssues, conditionsValid, filledWarning, formatNumber, formatRatio } from '../../../src/renderer/app/volume-panel.ts';

const BOX = { min: [-50, -50, -3], max: [50, 50, 12] } as const;
const ja = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
/** 辞書の値に {name} を当てる(transloco と同じ形)。 */
const t = (key: string, params: Readonly<Record<string, unknown>> = {}): string => {
  const v = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], ja) as string;
  return v.replace(/\{(\w+)\}/g, (_m, k: string) => String(params[k]));
};

describe('UT-992 高さの上限と水平面の数値は受ける範囲の外で計算を押せず、範囲を出す', () => {
  const at = (patch: Partial<ConditionState>) => conditionIssues({ ...DEFAULT_CONDITIONS, ...patch }, BOX);
  it('a. 底面からの上限', () => {
    for (const [v, ok] of [[0.09, false], [0.1, true], [1000, true], [1000.01, false]] as const) {
      const i = at({ ceilingOn: true, ceilingRef: 'base', ceilingValue: v });
      expect(conditionsValid(i), String(v)).toBe(ok);
      if (!ok) expect(i.ceiling).toEqual({ min: 0.1, max: 1000 });
    }
  });
  it('b. サイトの座標の高さの上限 c. 水平面の数値', () => {
    for (const [v, ok] of [[-103.01, false], [-103, true], [112, true], [112.01, false]] as const) {
      const b = at({ ceilingOn: true, ceilingRef: 'site', ceilingValue: v });
      expect(conditionsValid(b), `ceiling ${v}`).toBe(ok);
      if (!ok) expect(b.ceiling).toEqual({ min: -103, max: 112 });
      const c = at({ base: 'horizontal', horizontal: 'value', horizontalValue: v });
      expect(conditionsValid(c), `horizontal ${v}`).toBe(ok);
      if (!ok) expect(c.horizontal).toEqual({ min: -103, max: 112 });
    }
  });
  it('d. 指定するのチェックを外すと数値によらず押せる', () => {
    expect(conditionsValid(at({ ceilingOn: false, ceilingRef: 'base', ceilingValue: 5000 }))).toBe(true);
    expect(conditionsValid(at({ ceilingOn: false, ceilingValue: null }))).toBe(true);
  });
});

describe('UT-993 結果の数値と条件の表し方', () => {
  it('数値・割合・上限', () => {
    expect([formatNumber(800.126), formatNumber(0.004), formatNumber(484), formatNumber(2.006)]).toEqual(['800.13', '0.00', '484.00', '2.01']);
    expect(formatRatio(0.2)).toBe('20.0');
    expect(filledWarning(0.2)).toBe(false);
    expect(filledWarning(0.2001)).toBe(true);
    expect(ceilingText(null, t)).toBe('なし');
    expect(ceilingText({ ref: 'base', height: 6 }, t)).toBe('底面から 6.00 m');
    expect(ceilingText({ ref: 'site', z: 12.5 }, t)).toBe('サイトの座標の高さ 12.50 m');
  });
});
