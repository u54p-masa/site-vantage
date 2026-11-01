// renderer/app/busy-clock.ts の経過の秒数と、Viewport の札・EditToolbar の回る印の置き方(詳細設計 §4.22。test-unit/app-edit-branches.yml の UT-935〜UT-939)。
// 部品は試験で組み立てないので、札と回る印の配線は原文を照らす。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BusyClock } from '../../../src/renderer/app/busy-clock.ts';
import { t } from '../edit/fixtures.ts';
import { source, tagWith } from './component-world.ts';

describe('UT-935 BusyClock は真になった時刻から 1 秒ごとに経過の秒を数え、真が続く間は数え直さず、偽と dispose で止める', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-10-31T00:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('UT-935 1. 真にすると 0 から始まり、999 ms で 0、1,000 ms で 1、2,500 ms で 2', () => {
    const c = new BusyClock();
    c.set(true);
    expect(c.seconds()).toBe(0);
    vi.advanceTimersByTime(999);
    expect(c.seconds()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(c.seconds()).toBe(1);
    vi.advanceTimersByTime(1500);
    expect(c.seconds()).toBe(2);
    c.dispose();
  });

  it('UT-935 2. 真が続く間にもう一度真にしても数え直さない', () => {
    const c = new BusyClock();
    c.set(true);
    vi.advanceTimersByTime(2000);
    c.set(true);
    expect(c.seconds()).toBe(2);
    vi.advanceTimersByTime(1000);
    expect(c.seconds()).toBe(3);
    c.dispose();
  });

  it('UT-935 3. 偽にすると刻みが止まり、もう一度真にすると 0 から数え直す', () => {
    const c = new BusyClock();
    c.set(true);
    vi.advanceTimersByTime(3000);
    c.set(false);
    vi.advanceTimersByTime(5000);
    expect(c.seconds()).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
    c.set(true);
    expect(c.seconds()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(c.seconds()).toBe(1);
    c.dispose();
  });

  it('UT-935 4. dispose で刻みが止まり、走っていないときの偽と dispose は何もしない', () => {
    const c = new BusyClock();
    c.set(false);
    c.dispose();
    expect([c.seconds(), vi.getTimerCount()]).toEqual([0, 0]);
    c.set(true);
    expect(vi.getTimerCount()).toBe(1);
    c.dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(3000);
    expect(c.seconds()).toBe(0);
  });
});

describe('UT-936 Viewport の札は busy の間だけ出し、上端の中央に強調色の地で、回る印と経過の秒数を添える', () => {
  const viewport = source('viewport.ts');

  it('UT-936 1. 札(preview-busy)は preview.busy() の条件の中にあり、秒数を BusyClock から差し込む', () => {
    const tag = tagWith(viewport, 'data-testid="preview-busy"');
    expect(tag).toContain('class="badge"');
    const at = viewport.indexOf('data-testid="preview-busy"');
    const guard = viewport.lastIndexOf('@if (', at);
    expect(viewport.slice(guard, viewport.indexOf('{', guard))).toBe('@if (preview.busy()) ');
    const line = viewport.slice(at, viewport.indexOf('\n', at));
    expect(line).toContain('<span class="spin" aria-hidden="true"></span>');
    expect(line).toContain("i18n.t('edit.previewBusy', { seconds: busyClock.seconds() })");
    expect(viewport.split('data-testid="preview-busy"').length - 1).toBe(1);
  });

  it('UT-936 2. 札は上端の中央に強調色の地で置く', () => {
    const rule = /\n\s*\.badge \{([^}]*)\}/.exec(viewport)?.[1] ?? '';
    for (const d of ['align-self: center', 'background: var(--accent)']) expect(rule).toContain(d);
    expect(rule).not.toContain('top:');
    expect(viewport.indexOf('beViewBelow')).toBeLessThan(viewport.indexOf('data-testid="preview-busy"'));
  });

  it('UT-936 3. busy を effect で BusyClock.set へ渡し、部品を壊す時に dispose する', () => {
    expect(viewport).toMatch(/effect\(\(\) => \{\n\s*const busy = this\.preview\.busy\(\);\n\s*untracked\(\(\) => this\.busyClock\.set\(busy\)\);\n\s*\}\);/);
    const destroy = viewport.slice(viewport.indexOf('ngOnDestroy(): void {'));
    expect(destroy.slice(0, destroy.indexOf('\n  }\n'))).toContain('this.busyClock.dispose();');
  });
});

describe('UT-937 札の文言 edit.previewBusy は辞書にあり、秒数を差し込む', () => {
  it('UT-937 1. 0 秒・12 秒の文言', () => {
    expect(t('edit.previewBusy', { seconds: 0 })).toBe('ぼかしのプレビューを作成中… 0 秒');
    expect(t('edit.previewBusy', { seconds: 12 })).toBe('ぼかしのプレビューを作成中… 12 秒');
  });
});

describe('UT-938 EditToolbar はパノラマ表示の「ぼかしのプレビュー」の右に、busy の間だけ回る印を出す', () => {
  const toolbar = source('edit-toolbar.ts');

  it('UT-938 1. 回る印(preview-busy-spin)はパノラマ表示の枝の中で、切り替えの label の後、preview.busy() の条件の中にだけある', () => {
    const head = toolbar.indexOf("@if (nav.mode() === 'cloud') {");
    const pano = toolbar.indexOf('} @else {', head);
    const at = toolbar.indexOf('data-testid="preview-busy-spin"');
    expect(toolbar.split('data-testid="preview-busy-spin"').length - 1).toBe(1);
    expect(at).toBeGreaterThan(pano);
    expect(at).toBeGreaterThan(toolbar.indexOf('</label>', toolbar.indexOf('data-testid="toggle-preview"')));
    expect(at).toBeLessThan(toolbar.indexOf('<be-pano-blur-settings'));
    const guard = toolbar.lastIndexOf('@if (', at);
    expect(guard).toBeGreaterThan(pano);
    expect(toolbar.slice(guard, toolbar.indexOf('{', guard))).toBe('@if (preview.busy()) ');
    expect(tagWith(toolbar, 'data-testid="preview-busy-spin"')).toContain('class="spin"');
    expect(toolbar).toContain('protected readonly preview = inject(PreviewService);');
  });
});

describe('UT-939 回る印は CSS の回転で描き、prefers-reduced-motion のときは回さない', () => {
  it.each(['viewport.ts', 'edit-toolbar.ts'])('UT-939 1. %s', (name) => {
    const src = source(name);
    const spin = /\n\s*\.spin \{([^}]*)\}/.exec(src)?.[1] ?? '';
    expect(spin).toContain('animation: be-spin 0.8s linear infinite');
    expect(src).toContain('@keyframes be-spin { to { transform: rotate(360deg); } }');
    expect(src).toContain('@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }');
  });
});
