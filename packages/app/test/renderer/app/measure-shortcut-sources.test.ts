// 計測の数字のキーと種類のボタンの並びの配線の原文(詳細設計 §13.16.4、機能設計 §12.4・§12.16.2)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

describe('UT-8962 Viewport は window の keydown で数字のキーを受け、受ける条件を満たすときだけ種類を選ぶ', () => {
  it('配線と条件', () => {
    const vp = source('src/renderer/app/viewport.ts');
    expect(vp).toContain(`'(window:keydown)': 'measureShortcut($event)'`);
    const body = vp.slice(vp.indexOf('protected measureShortcut(e: KeyboardEvent)'), vp.indexOf('protected dragOver('));
    for (const s of [
      'e.repeat',
      '!this.measure.open()',
      'this.volume.measuring()',
      'this.#instances.dialog() !== null',
      'this.measure.confirm() !== null',
      "focus === 'text' || focus === 'select' || focus === 'slider'",
      'shortcutKind(e, this.measure.tool())',
      'e.preventDefault()',
      'this.measure.selectTool(kind)',
    ]) {
      expect(body, s).toContain(s);
    }
  });
});

describe('UT-8963 計測の節は種類のボタンを IVION の 13 種の行と独自の 4 種の行に分け、ツールチップにキーを添える', () => {
  it('並びとツールチップ', () => {
    const panel = source('src/renderer/app/measure-panel.ts');
    expect(panel).toContain('kindGroups: readonly (readonly MeasureKind[])[] = [IVION_MEASURE_KINDS, MEASURE_KINDS.filter((k) => !IVION_MEASURE_KINDS.includes(k))]');
    expect(panel).toContain(`[attr.data-testid]="$index === 0 ? 'measure-kinds-ivion' : 'measure-kinds-own'"`);
    expect(panel).toContain(`[title]="measure.full() ? i18n.t('measure.full') : kindTitle(k)"`);
    expect(panel).toContain(`this.i18n.t('measure.kindKey', { name, key })`);
  });
});
