// POI のダブルクリックの受け口の原文と辞書(詳細設計 §39.4。単体試験仕様 test-unit/poi-jump.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-4930 受け口の原文: 行のダブルクリックが poi.jump を呼び、パノラマの表示のダブルクリックが poiDouble を呼び、viewport が setJump と poiIdAt を使い、辞書に知らせの 2 つの鍵がある', () => {
  it('原文', () => {
    expect(read('app/poi-tools.ts')).toMatch(/onDouble\(id: number, unregistered: boolean\): void \{[\s\S]*?this\.poi\.jump\(id\)/);
    expect(read('view/pano-view-controller.ts')).toMatch(/const dbl = [\s\S]*?this\.#deps\.events\.poiDouble\?\.\(/);
    const vp = read('app/viewport.ts');
    for (const s of ['this.poi.setJump(', 'jumpToPoi(', 'controller.poiIdAt(', 'poiDouble:', "canvas.addEventListener('dblclick', onDouble)", 'this.poi.setJump(null)']) expect(vp, s).toContain(s);
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const notice = (JSON.parse(read(`i18n/${lang}.json`)) as { notice: Record<string, unknown> }).notice;
      expect(typeof notice['poiJumpNoPano'], lang).toBe('string');
      expect(typeof notice['poiJumpNotVisible'], lang).toBe('string');
    }
  });
});
