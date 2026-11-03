// styles.scss の原文照合(詳細設計 §1.4・機能設計 §2.11)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('UT-305 styles.scss は lib の tokens と base を @use で共有する', () => {
  const s = readFileSync(join(process.cwd(), 'src/renderer/styles.scss'), 'utf8');

  it('相対パスの @use があり、トークンの値の定義が無い', () => {
    expect(s).toContain("@use '../../../ng-apps/projects/lib/styles/tokens'");
    expect(s).toContain("@use '../../../ng-apps/projects/lib/styles/base'");
    expect(s).not.toMatch(/--app-bg\s*:/);
    expect(s).not.toMatch(/--surface\s*:/);
  });
});
