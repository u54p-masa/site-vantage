// cad-convert-badge.ts の原文と辞書の照合(詳細設計 §67.8.1・§67.13)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src', 'renderer', p), 'utf8');

describe('UT-7173 札の部品は phase で出し分け、running のときだけ中止を出す', () => {
  it('原文と辞書', () => {
    const src = read('app/model3d/cad-convert-badge.ts');
    expect(src).toContain("selector: 'sv-cad-convert-badge'");
    expect(src).toContain('@if (cad.badge(); as b) {');
    expect(src).toContain('data-testid="cad-convert-badge"');
    expect(src).toContain('[attr.data-phase]="b.phase"');
    expect(src).toContain("[attr.data-method]=\"b.phase === 'done' ? b.method : null\"");
    const running = src.slice(src.indexOf("@if (b.phase === 'running') {"), src.indexOf('} @else {'));
    const done = src.slice(src.indexOf('} @else {'), src.indexOf('</div>\n    }\n  `'));
    expect(running).toContain('b.label');
    expect(running).toContain("'cadConvert.engine.' + b.engine");
    expect(running).toContain('elapsed()');
    expect(running).toContain('data-testid="cad-convert-badge-cancel"');
    expect(running).toContain('(click)="cad.badgeCancel()"');
    expect(done).not.toContain('cad-convert-badge-cancel');
    expect(done).toContain("'cadConvert.method.' + b.method");
    expect(done).toContain('seconds(b.ms)');
    // 札は中止のボタンだけ押下を受ける。
    expect(src).toMatch(/\.card \{[^}]*pointer-events: none;/);
    expect(src).toMatch(/\.btn \{ pointer-events: auto; \}/);
    // viewport の <sv-load-badge /> の隣に置く。
    expect(read('app/viewport.ts')).toMatch(/<sv-load-badge \/>\s*\n\s*<sv-cad-convert-badge \/>/);
    const keys = [...src.matchAll(/'(cadConvert\.[A-Za-z.]+?)'/g)].map((m) => m[1]!).filter((k) => !k.endsWith('.'));
    expect(keys).toEqual(expect.arrayContaining(['cadConvert.badge.running', 'cadConvert.badge.elapsed', 'cadConvert.badge.cancel', 'cadConvert.badge.done']));
    for (const lang of ['ja', 'en']) {
      const d = JSON.parse(read(`i18n/${lang}.json`)) as { cadConvert: { badge: Record<string, string> } };
      for (const k of ['running', 'elapsed', 'cancel', 'done']) expect(d.cadConvert.badge[k], `${lang} ${k}`).toBeTypeOf('string');
    }
  });
});

describe('UT-7181 札の入れ物 .cards はモーダルの幕と枠より上の層に置き、押下を受けない', () => {
  it('viewport.ts の styles の原文', () => {
    const src = read('app/viewport.ts');
    const styles = src.slice(src.indexOf('styles: `'));
    const rule = /\n\s*\.cards \{([^}]*)\}/.exec(styles)?.[1] ?? '';
    expect(rule).toContain('z-index: calc(var(--z-modal) + 3);');
    expect(rule).toContain('pointer-events: none;');
    expect(rule).toContain('transform: translateX(-50%);');
    // 札の中で押下を受けるのは「中止」だけ。
    const badge = read('app/model3d/cad-convert-badge.ts');
    expect(badge.match(/pointer-events: auto/g) ?? []).toHaveLength(1);
    expect(badge).toContain('.btn { pointer-events: auto; }');
    expect(badge.match(/<button /g) ?? []).toHaveLength(1);
    expect(badge).toContain('data-testid="cad-convert-badge-cancel"');
  });
});
