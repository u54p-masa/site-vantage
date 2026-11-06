// 起動直後のロゴ app-logo.ts の原文と同梱のフォント、viewport.ts の置き場(詳細設計 §1.4、機能設計 §2.5)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

describe('UT-6609 起動直後のロゴの原文(詳細設計 §1.4)', () => {
  const logo = source('src/renderer/app/app-logo.ts');

  it('SVG に testid・添え書き・主の文字・赤・右上がりを持ち、同梱のフォントを @font-face で読んで fallback を添える', () => {
    expect(logo).toContain('data-testid="app-logo"');
    expect(logo).toContain('>SiteVantage</text>');
    expect(logo).toContain('>3D SITE VIEWER</text>');
    expect(logo).toContain('#d7261e');
    expect(logo).toContain('rotate(-4 ');
    expect(logo).toMatch(/@font-face \{ font-family: 'SV Logo Anton'; src: url\('\/assets\/fonts\/Anton-Regular\.woff2'\) format\('woff2'\);/);
    expect(logo).toContain(`font-family: 'SV Logo Anton', Impact, 'Arial Black', sans-serif;`);
  });

  it('荒い縁のノイズは 2 本で、seed が 7 と 11 に固定されている', () => {
    const seeds = [...logo.matchAll(/<feTurbulence [^>]*seed="(\d+)"/g)].map((m) => Number(m[1]));
    expect(seeds).toEqual([7, 11]);
    expect(logo.match(/<feTurbulence /g)).toHaveLength(2);
    expect(logo).toContain('filter="url(#sv-logo-rough)"');
  });

  it('assets/fonts に woff2 と OFL.txt があり、angular.json が assets/fonts へ写す', () => {
    const font = readFileSync(join(process.cwd(), 'src/renderer/assets/fonts/Anton-Regular.woff2'));
    expect(font.subarray(0, 4).toString('latin1')).toBe('wOF2');
    expect(source('src/renderer/assets/fonts/OFL.txt')).toContain('SIL Open Font License');
    const assets = (JSON.parse(source('angular.json')) as { projects: { renderer: { architect: { build: { options: { assets: unknown[] } } } } } }).projects.renderer.architect.build.options.assets;
    expect(assets).toContainEqual({ glob: '**/*', input: 'src/renderer/assets/fonts', output: 'assets/fonts' });
  });

  it('viewport.ts は <sv-logo を 1 回だけ、案内の view-guide と同じ .splash の中でその前に置き、他のペインの案内の側には置かない', () => {
    const vp = source('src/renderer/app/viewport.ts');
    expect(vp.split('<sv-logo')).toHaveLength(2);
    const splash = vp.indexOf('<div class="guide splash">');
    const at = vp.indexOf('<sv-logo');
    const guide = vp.indexOf('data-testid="view-guide"');
    expect(splash).toBeGreaterThan(0);
    expect(splash).toBeLessThan(at);
    expect(at).toBeLessThan(guide);
    expect(vp.slice(vp.indexOf('data-testid="layout-pane-guide"') - 200, vp.indexOf('data-testid="layout-pane-guide"') + 200)).not.toContain('sv-logo');
    expect(vp).toMatch(/\.splash-logo \{ width: 50%; max-width: 520px; \}/);
  });
});
