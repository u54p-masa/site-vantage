// ビューの固定のボタンの原文と辞書(詳細設計 §60.5。単体試験仕様 test-unit/view-lock.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-6711 固定のボタンの原文と辞書: 3 つのボタンを向きのボタンの組の後に点群の表示の間だけ置いて setViewLock へ配線し、向き・ドールハウス・オービットを固定の間に無効にし、辞書に 4 つの鍵がある', () => {
  it('原文', () => {
    const vp = read('app/viewport.ts');
    for (const s of [
      "'view-lock-' + b",
      'data-testid="view-lock"',
      "[attr.aria-label]=\"i18n.t('view.lockLabel')\"",
      '[attr.aria-pressed]="viewLock() === b"',
      '(click)="toggleViewLock(b)"',
      '<sv-view-lock-icon [name]="b" />',
      "lockButtons = ['top', 'bottom', 'side'] as const",
      "setViewLock(this.viewLock() === lock ? 'none' : lock)",
      'viewLockChanged: (lock) => this.viewLock.set(lock)',
    ])
      expect(vp, s).toContain(s);
    // 組は向きのボタンの組の後、同じ点群の表示の @if の中。
    const orient = vp.indexOf('class="modes orient"');
    const lock = vp.indexOf('class="modes view-lock"');
    expect(orient).toBeGreaterThan(0);
    expect(lock).toBeGreaterThan(orient);
    expect(vp.slice(orient, lock)).not.toContain('@if');
    for (const id of ['view-dollhouse-toggle', 'view-orbit']) expect(vp, id).toMatch(new RegExp(`data-testid="${id}"[^>]*\\[disabled\\]="[^"]*viewLock\\(\\) !== 'none'`));
    expect(vp).toMatch(/'view-orient-' \+ b" \[disabled\]="[^"]*viewLock\(\) !== 'none'"/);
    // 平行投影は固定の間も押せる。
    expect(vp).not.toMatch(/data-testid="view-projection"[^>]*\[disabled\]="[^"]*viewLock/);
    const icon = read('app/view-lock-icon.ts');
    for (const s of ["selector: 'sv-view-lock-icon'", 'ORIENT_ICONS[this.name()]', "name() === 'side'"]) expect(icon, s).toContain(s);
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const view = (JSON.parse(read(`i18n/${lang}.json`)) as { view: Record<string, unknown> }).view;
      for (const k of ['lockLabel', 'lockTop', 'lockBottom', 'lockSide']) expect(typeof view[k], `${lang} ${k}`).toBe('string');
    }
  });
});
