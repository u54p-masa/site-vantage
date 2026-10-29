// 依存の向き(詳細設計 §1.5・§1.7。test-unit/app-shared.yml の UT-432)。
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const path = join(dir, d.name);
    if (d.isDirectory()) return tsFiles(path);
    return d.isFile() && d.name.endsWith('.ts') ? [path] : [];
  });
}

const SPECIFIER = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;

describe('UT-432 依存の向き: shared は Node・DOM・three・Electron を、renderer は core を import せず、main・reader・renderer は互いを import しない', () => {
  it('UT-432 import の指定子', () => {
    const src = join(process.cwd(), 'packages/app/src');
    const found: { area: string; spec: string; file: string }[] = [];
    for (const file of tsFiles(src)) {
      const area = relative(src, file).split(sep)[0] as string;
      for (const m of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
        found.push({ area, spec: (m[1] ?? m[2] ?? m[3]) as string, file });
      }
    }
    expect(found.length).toBeGreaterThan(0);
    const shared = found.filter((f) => f.area === 'shared');
    expect(shared.filter((f) => !f.spec.startsWith('./'))).toEqual([]);
    expect(new Set(found.filter((f) => f.spec === '@bundle-editor/core').map((f) => f.area))).toEqual(new Set(['reader']));
    const crossing = found.filter((f) =>
      ['main', 'reader', 'renderer'].some((other) => other !== f.area && ['main', 'reader', 'renderer'].includes(f.area) && f.spec.includes(`/${other}/`)),
    );
    expect(crossing).toEqual([]);
  });
});
