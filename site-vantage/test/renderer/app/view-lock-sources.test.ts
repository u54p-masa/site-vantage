// ビューの固定のボタンの原文と辞書(詳細設計 §60.5。単体試験仕様 test-unit/view-lock.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-6711 固定の選択肢の原文と辞書: 3 つの選択肢を視点の操作のパネルの向きの段の後に置いて setViewLock へ配線し、向き・ドールハウス・オービットを固定の間に無効にし、辞書に 4 つの鍵がある', () => {
  it('原文', () => {
    const vp = read('app/viewport.ts');
    for (const s of [
      '<sv-view-ops-menu [lock]="viewLock()"',
      'lockOps(lock, noBox || plan || this.hide.editing())',
      "else if (op.kind === 'lock') this.toggleViewLock(op.lock);",
      "setViewLock(this.viewLock() === lock ? 'none' : lock)",
      'viewLockChanged: (lock) => this.viewLock.set(lock)',
    ])
      expect(vp, s).toContain(s);
    // 段は向きの段の後。
    expect(vp.indexOf('lockOps(lock')).toBeGreaterThan(vp.indexOf('orientOps(ORIENT_BUTTONS'));
    // 固定の間はオービット・向き・ドールハウス(表示設定のパネルの行)を押せない。平行投影は押せる。
    expect(vp).toMatch(/id: 'view-orbit'[^}]*disabled: [^}]*lock !== 'none'/);
    expect(vp).toContain("orientOps(ORIENT_BUTTONS, noBox || plan || this.hide.editing() || lock !== 'none')");
    expect(vp).toMatch(/dollhouseRow = computed\(\(\) => \(\{ on: this\.dollhouse\.isDollhouse\(\), disabled: [^}]*this\.viewLock\(\) !== 'none' \}\)\)/);
    expect(vp).not.toMatch(/id: 'view-projection'[^}]*lock/);
    const menu = read('app/view-ops-menu.ts');
    for (const s of ["VIEW_LOCK_OPS: readonly ViewLockOn[] = ['top', 'bottom', 'side']", "id: 'view-lock-' + b", 'on: lock === b', "title: 'view.lockTop'", "title: 'view.lockBottom'", "title: 'view.lockSide'", 'title: VIEW_OPS_TITLES.lock', "lock: 'view.lockLabel'"]) expect(menu, s).toContain(s);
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
