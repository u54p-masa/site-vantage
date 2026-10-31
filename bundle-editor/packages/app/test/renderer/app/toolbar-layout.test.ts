// 道具の行と右下の欄が重ならない置き方(機能設計 §2.17、詳細設計 §4.22。test-unit/app-toolbar-layout.yml の UT-1220〜UT-1222)。
// 部品は試験で組み立てないので、置き方の判定は純関数 toolbarLayout で、折り返しの指定と配線は原文で照らす。
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { availableToolbarWidth, toolbarLayout } from '../../../src/renderer/app/edit-toolbar.ts';
import { source } from './component-world.ts';

describe('UT-1220 toolbarLayout は右下の欄の横に最も広い 1 つが収まれば横に置き、収まらなければ欄の上へ積んでビューの幅いっぱいで折り返す', () => {
  it('UT-1220 1. 横に置く: ビュー 980・欄 600×30 で残り 352 が min-content 352 以上なら幅 352・下端 8', () => {
    expect(availableToolbarWidth(980, 600)).toBe(352);
    expect(toolbarLayout(980, { width: 600, height: 30 }, 352)).toEqual({ maxWidth: 352, bottom: 8 });
    expect(toolbarLayout(980, { width: 600, height: 30 }, 100)).toEqual({ maxWidth: 352, bottom: 8 });
  });

  it('UT-1220 2. 積む: 残りが min-content を 1 px でも下回れば幅はビュー − 16、下端は 8 + 欄の高さ + 6', () => {
    expect(toolbarLayout(980, { width: 600, height: 30 }, 353)).toEqual({ maxWidth: 964, bottom: 44 });
    expect(toolbarLayout(980, { width: 861, height: 31 }, 120)).toEqual({ maxWidth: 964, bottom: 45 });
  });

  it('UT-1220 3. 欄がビューより広い(残り 0)ときも積み、欄の高さは折り返した後の高さを使う', () => {
    expect(toolbarLayout(340, { width: 484, height: 107 }, 1)).toEqual({ maxWidth: 324, bottom: 121 });
  });

  it('UT-1220 4. 欄が無い(幅 0)ときは min-content によらず横の扱いで、幅はビュー − 16・下端 8。ビューが 16 未満なら幅 0', () => {
    expect(toolbarLayout(980, { width: 0, height: 0 }, 2000)).toEqual({ maxWidth: 964, bottom: 8 });
    expect(toolbarLayout(10, { width: 0, height: 0 }, 50)).toEqual({ maxWidth: 0, bottom: 8 });
  });
});

describe('UT-1221 EditToolbar は置き方を幅の上限と下端の位置で当て、中身は折り返し、min-content を測って中身の変化でも見直す', () => {
  const toolbar = source('edit-toolbar.ts');

  it('UT-1221 1. host は layout() の maxWidth を max-width に、bottom を bottom に当てる', () => {
    expect(toolbar).toContain("host: { '[style.max-width.px]': 'layout()?.maxWidth ?? null', '[style.bottom.px]': 'layout()?.bottom ?? null' },");
  });

  it('UT-1221 2. 道具の行は flex で折り返し、ボタンと label は 1 つの中では折り返さない', () => {
    const bar = /\n\s*\.bar \{([^}]*)\}/.exec(toolbar)?.[1] ?? '';
    expect(bar).toContain('display: flex;');
    expect(bar).toContain('flex-wrap: wrap;');
    expect(toolbar).toContain('.bar button, label { white-space: nowrap; }');
  });

  it('UT-1221 3. ビュー・右下の欄・道具の行の大きさの変化で toolbarLayout を当て直し、min-content は幅を一時的に min-content にして測って戻す', () => {
    expect(toolbar).toContain('toolbarLayout(view.clientWidth, { width: box?.width ?? 0, height: box?.height ?? 0 }, minContentWidth(bar))');
    expect(toolbar).toContain('observer.observe(view);');
    expect(toolbar).toContain('if (bar !== null) observer.observe(bar);');
    expect(toolbar).toContain('observer?.observe(corner);');
    expect(toolbar).toContain("bar.style.width = 'min-content';");
    expect(toolbar).toContain('bar.style.width = prev;');
  });
});

describe('UT-1222 Viewport の右下の欄はビューの幅 − 16 に収めて右寄せで折り返し、項目の中では折り返さない', () => {
  const viewport = source('viewport.ts');

  it('UT-1222 1. .corner は右下 8 px・flex・折り返し・右寄せ・最大幅 calc(100% - 16px)', () => {
    const corner = /\n\s*\.corner \{([^}]*)\}/.exec(viewport)?.[1] ?? '';
    for (const decl of ['position: absolute;', 'right: 8px;', 'bottom: 8px;', 'display: flex;', 'flex-wrap: wrap;', 'justify-content: flex-end;', 'max-width: calc(100% - 16px);']) {
      expect(corner).toContain(decl);
    }
  });

  it('UT-1222 2. 欄の直下の項目(表示点数・各 label)は white-space: nowrap', () => {
    expect(viewport).toContain('.corner > * { white-space: nowrap; }');
  });
});
