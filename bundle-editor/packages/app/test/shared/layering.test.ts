// 依存の向き(詳細設計 §1.5・§1.7・§1.8・§1.10。test-unit/app-shared.yml の UT-432)。
// shared は自分と幾何の入口だけ、公開 API(@bundle-editor/core)は reader だけ、幾何の入口は shared・renderer・reader だけが import し、
// main はどちらも import しない。main・reader・renderer は互いを import しない。
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const CORE = '@bundle-editor/core';
const GEOMETRY = '@bundle-editor/core/geometry';
const PROCESSES = ['main', 'reader', 'renderer'];

interface Found {
  readonly area: string;
  readonly spec: string;
  readonly file: string;
}

function collect(src: string): Found[] {
  const found: Found[] = [];
  for (const file of tsFiles(src)) {
    const area = relative(src, file).split(sep)[0] as string;
    for (const m of readFileSync(file, 'utf8').matchAll(SPECIFIER)) found.push({ area, spec: (m[1] ?? m[2] ?? m[3]) as string, file: relative(src, file) });
  }
  return found;
}

/** 規則に反する指定子(1 件 1 行)。 */
function violations(found: readonly Found[]): string[] {
  const out: string[] = [];
  for (const f of found) {
    if (f.area === 'shared' && !f.spec.startsWith('./') && f.spec !== GEOMETRY) out.push(`shared: ${f.file} → ${f.spec}`);
    else if (f.spec === CORE && f.area !== 'reader') out.push(`core: ${f.file} → ${f.spec}`);
    else if (f.spec === GEOMETRY && !['shared', 'renderer', 'reader'].includes(f.area)) out.push(`geometry: ${f.file} → ${f.spec}`);
    else if (PROCESSES.includes(f.area) && PROCESSES.some((other) => other !== f.area && f.spec.includes(`/${other}/`))) out.push(`crossing: ${f.file} → ${f.spec}`);
  }
  return out;
}

describe('UT-432 依存の向き: shared は自分と幾何の入口だけ、公開 API は reader だけ、main は core を import せず、main・reader・renderer は互いを import しない', () => {
  it('UT-432 1〜3. packages/app/src の import の指定子', () => {
    const found = collect(join(process.cwd(), 'packages/app/src'));
    expect(found.length).toBeGreaterThan(0);
    expect(violations(found)).toEqual([]);
    expect(new Set(found.filter((f) => f.spec === CORE).map((f) => f.area))).toEqual(new Set(['reader']));
    // 幾何の入口を使う所が 1 つ以上ある(shared の pano-geometry.ts)。
    expect(found.some((f) => f.spec === GEOMETRY && f.area === 'shared')).toBe(true);
  });

  it('UT-432 4. 違反を作った写しでは 4 つの違反を 1 件ずつ報告する', () => {
    const root = mkdtempSync(join(tmpdir(), 'be-layering-'));
    try {
      const put = (path: string, text: string): void => {
        mkdirSync(join(root, path, '..'), { recursive: true });
        writeFileSync(join(root, path), text);
      };
      put('shared/x.ts', `import { a } from '${CORE}';\n`);
      put('renderer/y.ts', `import { b } from '${CORE}';\n`);
      put('main/z.ts', `import { c } from '${GEOMETRY}';\n`);
      put('renderer/w.ts', "import { d } from '../reader/v.ts';\n");
      put('reader/v.ts', `import { e } from '${CORE}';\nexport const d = e;\n`);
      expect(violations(collect(root)).sort()).toEqual(
        [
          `shared: ${join('shared', 'x.ts')} → ${CORE}`,
          `core: ${join('renderer', 'y.ts')} → ${CORE}`,
          `geometry: ${join('main', 'z.ts')} → ${GEOMETRY}`,
          `crossing: ${join('renderer', 'w.ts')} → ../reader/v.ts`,
        ].sort(),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
