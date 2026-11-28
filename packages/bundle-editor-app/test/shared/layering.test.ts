// 依存の向き(詳細設計 §1.5・§1.7・§1.8・§1.10。test-unit/app-shared.yml の UT-432)。
// shared は自分と幾何の入口だけ、公開 API(@bundle-editor/core)は reader だけ、幾何の入口は shared・renderer・reader だけが import し、
// main はどちらも import しない。main・reader・renderer は互いを import しない。
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
/** reader が呼ばない sharp を辿る口(詳細設計 §1.8 の不変条件)。 */
const SHARP_REACH = /\b(PanoramaMaskSession|checkExportOutput|exportBundle)\b/;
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
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(SPECIFIER)) found.push({ area, spec: (m[1] ?? m[2] ?? m[3]) as string, file: relative(src, file) });
    // reader の原文の sharp を辿る口の名前は、指定子の代わりに「名前」として拾う。
    if (area === 'reader') {
      const names = new Set([...text.matchAll(new RegExp(SHARP_REACH, 'g'))].map((m) => m[1] as string));
      for (const name of names) found.push({ area, spec: `name:${name}`, file: relative(src, file) });
    }
  }
  return found;
}

/** 規則に反する指定子(1 件 1 行)。 */
function violations(found: readonly Found[]): string[] {
  const out: string[] = [];
  for (const f of found) {
    if (f.spec.startsWith('name:')) out.push(`sharp: ${f.file} → ${f.spec.slice(5)}`);
    else if (f.spec.startsWith('@bundle-editor/cli') || f.spec.includes('packages/cli')) out.push(`cli: ${f.file} → ${f.spec}`);
    else if (f.area === 'shared' && !f.spec.startsWith('./') && f.spec !== GEOMETRY) out.push(`shared: ${f.file} → ${f.spec}`);
    else if (f.spec === CORE && f.area !== 'reader') out.push(`core: ${f.file} → ${f.spec}`);
    else if (f.spec === GEOMETRY && !['shared', 'renderer', 'reader'].includes(f.area)) out.push(`geometry: ${f.file} → ${f.spec}`);
    else if (PROCESSES.includes(f.area) && PROCESSES.some((other) => other !== f.area && f.spec.includes(`/${other}/`))) out.push(`crossing: ${f.file} → ${f.spec}`);
  }
  return out;
}

describe('UT-432 依存の向き: shared は自分と幾何の入口だけ、公開 API は reader だけ、main は core のどちらの入口も指さず、CLI のコードはどこも import せず、reader は sharp を辿る口を呼ばない', () => {
  it('UT-432 1〜3. packages/bundle-editor-app/src の import の指定子', () => {
    const found = collect(join(process.cwd(), 'packages/bundle-editor-app/src'));
    expect(found.length).toBeGreaterThan(0);
    expect(violations(found)).toEqual([]);
    expect(new Set(found.filter((f) => f.spec === CORE).map((f) => f.area))).toEqual(new Set(['reader']));
    expect(existsSync(join(process.cwd(), 'packages/bundle-editor-app/src/exporter'))).toBe(false);
    // 幾何の入口を使う所が 1 つ以上ある(shared の pano-geometry.ts)。
    expect(found.some((f) => f.spec === GEOMETRY && f.area === 'shared')).toBe(true);
  });

  it('UT-432 4. 違反を作った写しでは 5 つの違反を 1 件ずつ報告する', () => {
    const root = mkdtempSync(join(tmpdir(), 'be-layering-'));
    try {
      const put = (path: string, text: string): void => {
        mkdirSync(join(root, path, '..'), { recursive: true });
        writeFileSync(join(root, path), text);
      };
      put('shared/x.ts', `import { a } from '${CORE}';\n`);
      put('renderer/y.ts', `import { b } from '${CORE}';\n`);
      put('main/z.ts', `import type { C } from '${GEOMETRY}';\n`);
      put('renderer/w.ts', "import { d } from '@bundle-editor/cli';\n");
      put('reader/v.ts', `import { checkExportOutput } from '${CORE}';\nexport const d = checkExportOutput;\n`);
      expect(violations(collect(root)).sort()).toEqual(
        [
          `shared: ${join('shared', 'x.ts')} → ${CORE}`,
          `core: ${join('renderer', 'y.ts')} → ${CORE}`,
          `geometry: ${join('main', 'z.ts')} → ${GEOMETRY}`,
          `cli: ${join('renderer', 'w.ts')} → @bundle-editor/cli`,
          `sharp: ${join('reader', 'v.ts')} → checkExportOutput`,
        ].sort(),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
