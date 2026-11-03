// package.json と vitest.config.ts の原文照合(詳細設計 §1.1)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

interface Pkg {
  readonly name: string;
  readonly scripts: Record<string, string>;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}
const read = (p: string): Pkg => JSON.parse(readFileSync(join(process.cwd(), p), 'utf8')) as Pkg;

describe('UT-338 package.json は bundle-editor の版にそろえ、core の依存を持たない', () => {
  const sv = read('package.json');
  const be = read('../bundle-editor/packages/app/package.json');
  const deps = (p: Pkg): Record<string, string> => ({ ...p.dependencies, ...p.devDependencies });

  it('1. 名前が site-vantage', () => {
    expect(sv.name).toBe('site-vantage');
  });

  it('2. @bundle-editor/core が無い', () => {
    expect('@bundle-editor/core' in deps(sv)).toBe(false);
  });

  it('3. 共通の依存の版が同じ値', () => {
    const mine = deps(sv);
    const theirs = Object.entries(deps(be)).filter(([k]) => k in mine);
    expect(theirs.length).toBeGreaterThan(10);
    for (const [k, v] of theirs) expect(mine[k], k).toBe(v);
  });

  it('4. scripts が揃う', () => {
    for (const k of ['test', 'test:coverage', 'build', 'typecheck', 'test:e2e', 'package:win']) expect(k in sv.scripts, k).toBe(true);
  });
});

describe('UT-339 vitest の除外が決めたものと一致する', () => {
  it('対象が test/**/*.test.ts で、除外がある', () => {
    const s = readFileSync(join(process.cwd(), 'vitest.config.ts'), 'utf8');
    expect(s).toContain("include: ['test/**/*.test.ts']");
    for (const w of ["'src/main/main.ts'", "'src/renderer/app/**'", 'view-engine', 'cloud-view', 'cloud-material', 'node-decoder.worker', 'volume-layer', "'src/renderer/volume/volume.worker.ts'"]) expect(s, w).toContain(w);
  });
});
