// 正距円筒の表示の辞書と部品の原文(詳細設計 §1.15・§2.18。test-unit/app-pano-equirect.yml の UT-W308)。部品は試験で組み立てないので原文を照らす。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8');
const dict = JSON.parse(read('packages/bundle-editor-app/src/renderer/i18n/ja.json')) as Record<string, Record<string, string>>;
const lookup = (key: string): string | undefined => {
  const [ns, k] = key.split('.');
  return dict[ns as string]?.[k as string];
};

describe('UT-W308 辞書と部品の原文: 見せ方と読み値・経度の差の文言が辞書にあり、切り替えはパノラマ表示の間だけ出し、状態の欄は「・正距円筒」を添える', () => {
  it('UT-W308 1. 引くキーは辞書にあり、文言が合う', () => {
    const viewport = read('packages/bundle-editor-app/src/renderer/app/viewport.ts');
    const status = read('packages/bundle-editor-app/src/renderer/app/status-panel.ts');
    const toolbar = read('packages/bundle-editor-app/src/renderer/app/edit-toolbar.ts');
    const viewKeys = [...`${viewport}\n${status}`.matchAll(/'((?:view|status)\.[A-Za-z]+)'/g)].map((m) => m[1]!);
    for (const k of ['view.panoViewNormal', 'view.panoViewEquirect', 'view.panoName', 'view.planeCursor', 'view.planeZoom', 'status.equirectSuffix']) expect(viewKeys).toContain(k);
    // 知らせの行の経度の差の文言(NOTICE_KEYS が引くキー)。
    const notice = /NOTICE_KEYS = \{([^}]*)\}/.exec(toolbar)?.[1] ?? '';
    const editKeys = [...notice.matchAll(/'(edit\.[A-Za-z]+)'/g)].map((m) => m[1]!);
    expect(editKeys).toContain('edit.rejectLonSpan');
    for (const k of [...viewKeys, ...editKeys]) expect((lookup(k) ?? '').length, k).toBeGreaterThan(0);
    expect([lookup('view.panoViewNormal'), lookup('view.panoViewEquirect'), lookup('status.equirectSuffix')]).toEqual(['通常', '正距円筒', '・正距円筒']);
  });

  it('UT-W308 2. 切り替えのボタンはパノラマ表示の条件の中にだけある', () => {
    const viewport = read('packages/bundle-editor-app/src/renderer/app/viewport.ts');
    const at = viewport.indexOf('data-testid="pano-view-switch"');
    expect(at).toBeGreaterThan(0);
    expect(viewport.split('pano-view-equirect').length - 1).toBe(1);
    const guard = viewport.lastIndexOf('@if (', at);
    expect(viewport.slice(guard, viewport.indexOf('{', guard))).toMatch(/nav\.mode\(\) === 'pano'/);
    // 条件のブロックが閉じる前にボタンがある。
    const close = viewport.indexOf('\n    }\n', at);
    expect(viewport.indexOf('pano-view-equirect')).toBeLessThan(close);
    expect(viewport.indexOf('pano-view-normal')).toBeGreaterThan(guard);
  });
});

describe('UT-1037 点群の表示設定は表示点数の次に点の色の選び口(カラー / データセットの色)を置き、選び方の変化で refreshCloudColor を呼び、辞書は 3 つのキーを持つ', () => {
  it('UT-1037 1 選び口の並びと配線', () => {
    const viewport = read('packages/bundle-editor-app/src/renderer/app/viewport.ts');
    const at = (s: string): number => viewport.indexOf(s);
    expect(viewport.split('data-testid="cloud-color-mode"').length - 1).toBe(1);
    // 点群表示の側にあり、表示点数の後・点の大きさ・上限の前。
    expect(at('data-testid="cloud-counts"')).toBeLessThan(at('data-testid="cloud-color-mode"'));
    expect(at('data-testid="cloud-color-mode"')).toBeLessThan(at('data-testid="cloud-point-size-mode"'));
    expect(at('data-testid="cloud-point-size-mode"')).toBeLessThan(at('data-testid="cloud-budget"'));
    expect(at("nav.mode() === 'cloud'")).toBeLessThan(at('data-testid="cloud-color-mode"'));
    const block = viewport.slice(at('data-testid="cloud-color-mode"'), at('data-testid="cloud-point-size-mode"'));
    expect(block).toContain('(change)="setColorMode($event)"');
    expect(block).toContain('@for (m of settings.pointColorModes; track m)');
    expect(block).toContain('[selected]="m === settings.colorMode()"');
    expect(block).toContain("i18n.t(m === 'rgb' ? 'cloud.colorRgb' : 'cloud.colorDataset')");
    expect(viewport.slice(viewport.lastIndexOf('<label>', at('data-testid="cloud-color-mode"')), at('data-testid="cloud-color-mode"'))).toContain("i18n.t('cloud.color')");
    expect(viewport).toMatch(/this\.settings\.setColorMode\(\(event\.target as HTMLSelectElement\)\.value\);/);
    // 選び方の effect は refreshCloudColor だけを呼ぶ(選び直さない)。
    expect(viewport).toMatch(/effect\(\(\) => \{\s*this\.settings\.colorMode\(\);\s*untracked\(\(\) => this\.#controller\?\.refreshCloudColor\(\)\);\s*\}\);/);
  });

  it('UT-1037 2 辞書', () => {
    expect([lookup('cloud.color'), lookup('cloud.colorRgb'), lookup('cloud.colorDataset')]).toEqual(['点の色', 'カラー', 'データセットの色']);
  });
});

describe('UT-1049 右下の点群の欄は点の色の次・点の大きさの前にエッジの強調の ON / OFF(cloud-edl)を置き、変化で refreshEdl を呼び、辞書を持つ', () => {
  it('UT-1049 1 欄の並びと配線', () => {
    const viewport = read('packages/bundle-editor-app/src/renderer/app/viewport.ts');
    const at = (s: string): number => viewport.indexOf(s);
    expect(viewport.split('data-testid="cloud-edl"').length - 1).toBe(1);
    expect(at('} @else {')).toBeLessThan(at('data-testid="cloud-edl"'));
    expect(at('data-testid="cloud-color-mode"')).toBeLessThan(at('data-testid="cloud-edl"'));
    expect(at('data-testid="cloud-edl"')).toBeLessThan(at('data-testid="cloud-point-size-mode"'));
    const line = viewport.slice(viewport.lastIndexOf('<label>', at('data-testid="cloud-edl"')), viewport.indexOf('</label>', at('data-testid="cloud-edl"')));
    expect(line).toContain('<input type="checkbox" data-testid="cloud-edl" [checked]="settings.edl()" (change)="setEdl($event)" />');
    expect(line).toContain("i18n.t('cloud.edl')");
    expect(viewport).toMatch(/this\.settings\.setEdl\(\(event\.target as HTMLInputElement\)\.checked\);/);
    // ON / OFF の effect は refreshEdl だけを呼ぶ(選び直さない)。
    expect(viewport).toMatch(/effect\(\(\) => \{\s*this\.settings\.edl\(\);\s*untracked\(\(\) => this\.#controller\?\.refreshEdl\(\)\);\s*\}\);/);
  });

  it('UT-1049 2 辞書', () => {
    expect(lookup('cloud.edl')).toBe('エッジの強調');
  });
});

describe('UT-1317 Viewport は selectedFloors の変化で refreshFloor を呼び、点群の階の切り取りの語が view のソースに残らない', () => {
  it('UT-1317 a effect', () => {
    expect(read('packages/bundle-editor-app/src/renderer/app/viewport.ts')).toMatch(/this\.#floors\.selectedFloors\(\);\s*untracked\(\(\) => this\.#controller\?\.refreshFloor\(\)\);/);
  });
  it('UT-1317 b 語が無い', () => {
    for (const file of ['view-controller.ts', 'cloud-view.ts', 'cloud-material.ts', 'lod-selector.ts', 'point-pick.ts']) {
      const src = read(`packages/bundle-editor-app/src/renderer/view/${file}`);
      for (const word of ['floorClip', 'setClip', 'FloorClip', 'boxMeetsClip', 'uZMin', 'uZMax', 'uClip']) expect(src.includes(word), `${file} ${word}`).toBe(false);
    }
  });
  it('UT-1317 c 依存の型', () => {
    expect(read('packages/bundle-editor-app/src/renderer/view/view-controller.ts')).toContain("Pick<FloorService, 'selectedFloors' | 'follow'>");
  });
});

describe('UT-1531 右下の点群の欄は上限の前に preset の選び口、後ろに調整の欄の開閉を置き、調整の欄は be-strength-input の 3 組で、値の変化で選び直す', () => {
  const viewport = (): string => read('packages/bundle-editor-app/src/renderer/app/viewport.ts');

  it('UT-1531 1. 並びと be-strength-input の組', () => {
    const src = viewport();
    const at = (s: string): number => src.indexOf(s);
    expect(at('data-testid="cloud-point-size-mode"')).toBeLessThan(at('data-testid="cloud-quality-preset"'));
    expect(at('data-testid="cloud-quality-preset"')).toBeLessThan(at('data-testid="cloud-budget"'));
    expect(at('data-testid="cloud-budget"')).toBeLessThan(at('data-testid="cloud-quality-more"'));
    expect(src).toContain('@if (qualityOpen())');
    expect(src).toMatch(/qualityOpen = signal\(false\)/);
    for (const [id, value, setter, parse] of [
      ['cloud-quality-range', 'settings.range()', 'settings.setRange($event)', 'parseRange'],
      ['cloud-quality-depth', 'settings.maxDepth()', 'settings.setMaxDepth($event)', 'parseDepth'],
      ['cloud-quality-min-node', 'settings.minNodePixels()', 'settings.setMinNodePixels($event)', 'parseMinNode'],
    ] as const) {
      const tag = new RegExp(`<be-strength-input testId="${id}"[^>]*>`).exec(src)?.[0] ?? '';
      expect(tag).toContain(`[value]="${value}"`);
      expect(tag).toContain(`(committed)="${setter}"`);
      expect(tag).toContain(`[parse]="${parse}"`);
    }
  });

  it('UT-1531 2. 「カスタム」は custom のときだけ出す disabled の選択肢で、preset の選び口は setPreset へ渡す', () => {
    const src = viewport();
    const custom = src.indexOf('value="custom"');
    expect(src.slice(src.lastIndexOf('@if', custom), custom)).toContain("settings.qualityPreset() === 'custom'");
    expect(src.slice(custom, src.indexOf('>', custom))).toContain('disabled');
    expect(src).toContain('this.settings.setPreset((event.target as HTMLSelectElement).value)');
  });

  it('UT-1531 3. 上限と品質の値を同じ effect で見て refreshCloudSettings を呼ぶ', () => {
    const src = viewport();
    const call = src.indexOf('this.#controller?.refreshCloudSettings()');
    const head = src.slice(src.lastIndexOf('effect(() => {', call), call);
    for (const s of ['budget', 'range', 'maxDepth', 'minNodePixels']) expect(head).toContain(`this.settings.${s}();`);
  });

  it('UT-1531 4. 辞書の文言', () => {
    const cloud = dict['cloud'] as unknown as Record<string, unknown>;
    expect(cloud['qualityPreset']).toEqual({ highPerformance: '表示速度優先', balanced: 'バランス', highQuality: '表示品質優先', outdoor: 'アウトドア', custom: 'カスタム' });
    expect([cloud['quality'], cloud['qualityMore'], cloud['qualityRange'], cloud['qualityDepth'], cloud['qualityMinNode']]).toEqual(['表示クオリティ', 'その他の設定', '範囲 (m)', '詳細度(八分木)', '最小ノードサイズ (px)']);
  });
});
