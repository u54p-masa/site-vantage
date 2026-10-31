// 正距円筒の表示の辞書と部品の原文(詳細設計 §1.15・§2.18。test-unit/app-pano-equirect.yml の UT-W308)。部品は試験で組み立てないので原文を照らす。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8');
const dict = JSON.parse(read('packages/app/src/renderer/i18n/ja.json')) as Record<string, Record<string, string>>;
const lookup = (key: string): string | undefined => {
  const [ns, k] = key.split('.');
  return dict[ns as string]?.[k as string];
};

describe('UT-W308 辞書と部品の原文: 見せ方と読み値・経度の差の文言が辞書にあり、切り替えはパノラマ表示の間だけ出し、状態の欄は「・正距円筒」を添える', () => {
  it('UT-W308 1. 引くキーは辞書にあり、文言が合う', () => {
    const viewport = read('packages/app/src/renderer/app/viewport.ts');
    const status = read('packages/app/src/renderer/app/status-panel.ts');
    const toolbar = read('packages/app/src/renderer/app/edit-toolbar.ts');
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
    const viewport = read('packages/app/src/renderer/app/viewport.ts');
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
