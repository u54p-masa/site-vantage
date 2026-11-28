// renderer/app/viewport.ts のビューの知らせの配線(詳細設計 §5.22・§5.24。test-unit/app-renderer.yml の UT-671)と、
// 点群を消したデータセットの配線と文言(詳細設計 §5.39。test-unit/app-cloud-dataset-visibility.yml の UT-1006)。
// 部品は試験で組み立てないので、message の算出の原文を照らす(dataset-open.test.ts の UT-512 g と同じ扱い)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('UT-671 ビューの知らせは、パノラマ表示の間、地点の表示の失敗・重ね表示の失敗・プレビューの失敗の順で 1 つ出す', () => {
  it('UT-671 1・2', () => {
    const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app/viewport.ts'), 'utf8');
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

describe('UT-1006 Viewport は消している集合の変化で refreshCloudVisibility と強調の求め直しを呼び、点群表示ですべて消したときは作業領域の知らせの次に cloud.noVisibleDataset を出し、辞書は目と文言の 2 つのキーを持つ', () => {
  const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app/viewport.ts'), 'utf8');

  it('UT-1006 1 消している集合の effect と強調の effect', () => {
    expect(src).toMatch(/effect\(\(\) => \{\s*this\.#style\.hiddenClouds\(\);\s*untracked\(\(\) => this\.#controller\?\.refreshCloudVisibility\(\)\);\s*\}\);/);
    const highlight = src.slice(src.indexOf('// 点の強調'), src.indexOf('#scheduleHighlight(on'));
    expect(highlight).toContain('this.#style.hiddenClouds();');
  });

  it('UT-1006 2 ビューの文言の順と条件', () => {
    const body = src.slice(src.indexOf('protected readonly message = computed('), src.indexOf('protected readonly levelText'));
    const work = body.indexOf("return this.i18n.t('cloud.workDirUnavailable')");
    const none = body.search(/if \(this\.nav\.mode\(\) === 'cloud' && this\.#style\.cloudsAllHidden\(\)\) return this\.i18n\.t\('cloud\.noVisibleDataset'\);/);
    expect(work).toBeGreaterThan(-1);
    expect(none).toBeGreaterThan(work);
  });

  it('UT-1006 3 辞書', () => {
    const ja = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, Record<string, unknown>>;
    expect([ja['list']!['cloudTitle'], ja['cloud']!['noVisibleDataset']]).toEqual(['点群を出す・消す(Alt を押しながらで、このデータセットだけを出す)', '点群を出しているデータセットがありません']);
  });
});
