// renderer/app/viewport.ts のビューの知らせの配線(詳細設計 §5.22・§5.24。test-unit/app-renderer.yml の UT-671)。
// 部品は試験で組み立てないので、message の算出の原文を照らす(dataset-open.test.ts の UT-512 g と同じ扱い)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('UT-671 ビューの知らせは、パノラマ表示の間、地点の表示の失敗・重ね表示の失敗・プレビューの失敗の順で 1 つ出す', () => {
  it('UT-671 1・2', () => {
    const src = readFileSync(join(process.cwd(), 'packages/app/src/renderer/app/viewport.ts'), 'utf8');
    const body = src.slice(src.indexOf('protected readonly message = computed('), src.indexOf('protected readonly levelText'));
    const at = (pattern: RegExp): number => {
      const m = pattern.exec(body);
      expect(m, String(pattern)).not.toBeNull();
      return (m as RegExpExecArray).index;
    };
    // 1. プレビューの失敗は PreviewService.error を読み、パノラマ表示のときだけ edit.previewFailed で出す。
    const preview = at(
      /const previewError = this\.preview\.error\(\);\s*if \(previewError !== null && this\.nav\.mode\(\) === 'pano'\) return this\.i18n\.t\('edit\.previewFailed', \{ message: this\.#errors\.error\(previewError\) \}\);/,
    );
    // 2. 順位は地点の表示の失敗 → 重ね表示の失敗 → プレビューの失敗 → 地点なし。
    const pano = at(/return this\.i18n\.t\('view\.panoFailed'/);
    const overlay = at(/return this\.i18n\.t\('edit\.overlayFailed'/);
    const none = at(/return this\.i18n\.t\('view\.noPanorama'\)/);
    expect(pano < overlay && overlay < preview && preview < none).toBe(true);
  });
});
