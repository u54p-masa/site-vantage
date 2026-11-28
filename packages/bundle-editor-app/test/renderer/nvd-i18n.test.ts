// アプリの辞書の NVD のキー(詳細設計 §2.34.3。test-unit/nvd.yml の UT-2010)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('UT-2010 アプリの辞書の NVD のキーの文言が設計どおりで、app.bundleFilter は残る', () => {
  it('UT-2010 文言', () => {
    const d = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8'));
    expect(d.app.openFilter).toMatch(/bundle.*NVD/);
    expect(d.app.nvdFilter).toBe('NVD');
    expect(d.app.bundleFilter).toBe('NavVis bundle');
    expect(d.export.nvdNote).toBe('qualitymap.png などの上面の図は元のまま写しました。切り取った物の形が残っていることがあります');
    expect(d.export.openExportedNvd).toBe('書き出した NVD を開く');
    expect(d.map.topViewBuilding).toBe('上面図を作っています…');
    expect(d.appWarning.TOP_VIEW_UNAVAILABLE).toBe('上面図を作れませんでした: {dataset}');
  });
});
