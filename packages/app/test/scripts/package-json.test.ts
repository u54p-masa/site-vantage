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

describe('UT-338 package.json は core・CLI の版にそろえ、core の依存を持たない', () => {
  const sv = read('package.json');
  // 直下の package.json(devDependencies)と core・CLI の依存を合わせたもの(bundle-editor のアプリは統合の手順 5 で消した)。
  const rootPkg = read('../../package.json');
  const core = read('../core/package.json');
  const cli = read('../cli/package.json');
  const deps = (p: Pkg): Record<string, string> => ({ ...p.dependencies, ...p.devDependencies });

  it('1. 名前が site-vantage', () => {
    expect(sv.name).toBe('site-vantage');
  });

  it('2. @bundle-editor/core が無い', () => {
    expect('@bundle-editor/core' in deps(sv)).toBe(false);
  });

  it('3. core・CLI と共通の依存の版が同じ値', () => {
    const mine = deps(sv);
    const theirs = Object.entries({ ...deps(rootPkg), ...deps(core), ...deps(cli) }).filter(([k]) => k in mine);
    expect(theirs.length).toBeGreaterThanOrEqual(7);
    for (const [k, v] of theirs) expect(mine[k], k).toBe(v);
  });

  it('4. scripts が揃う', () => {
    for (const k of ['test', 'test:coverage', 'build', 'typecheck', 'test:e2e', 'package:win', 'test:inference']) expect(k in sv.scripts, k).toBe(true);
    // 推論の部品の pytest(uv.lock を持たないので inference/.venv に試験用の extra を入れて流す)。
    expect(sv.scripts['test:inference']).toMatch(/^cd inference && .*uv pip install -e \".\[test\]\".* pytest$/);
  });
});

describe('UT-339 vitest の除外が決めたものと一致する', () => {
  it('対象が test/**/*.test.ts で、除外がある', () => {
    const s = readFileSync(join(process.cwd(), 'vitest.config.ts'), 'utf8');
    expect(s).toContain("include: ['test/**/*.test.ts']");
    for (const w of ["'src/main/main.ts'", "'src/renderer/app/*.ts'", "'src/renderer/app/!(mesh-tiled)/**'", "'src/renderer/app/mesh-tiled/!(tile-map-geom).ts'", 'view-engine', 'cloud-view', 'cloud-material', 'node-decoder.worker', 'volume-layer', "'src/renderer/volume/volume.worker.ts'"]) expect(s, w).toContain(w);
    // AI のラベル付けの worker の入口とパノラマの印(詳細設計 §15.14)。
    const exclude = /exclude:\s*\[([\s\S]*?)\]/.exec(s)?.[1] ?? '';
    for (const w of ["'src/main/ai/pano-worker.ts'", "'src/renderer/ai/label.worker.ts'", "'src/renderer/view/pano-markers.ts'"]) expect(exclude, w).toContain(w);
  });

  it('2. 3D モデルの worker の入口と WebGL の描画を除き、偽の保存先と失敗の包みは除かない', () => {
    const s = readFileSync(join(process.cwd(), 'vitest.config.ts'), 'utf8');
    const exclude = /exclude:\s*\[([\s\S]*?)\]/.exec(s)?.[1] ?? '';
    for (const w of ["'src/renderer/view/model3d/occt.worker.ts'", "'src/renderer/view/model3d/preview-engine.ts'"]) expect(exclude, w).toContain(w);
    for (const w of ['memory-storage', 'faulty-storage']) expect(exclude.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n'), w).not.toContain(w);
  });
});

describe('UT-1320 angular.json は 2 つの wasm を決めた場所へ写し、package.json の依存の版は mmview2 にそろう', () => {
  interface Asset { readonly glob: string; readonly input: string; readonly output: string }
  it('1. assets の 2 行', () => {
    const angular = JSON.parse(readFileSync(join(process.cwd(), 'angular.json'), 'utf8')) as { projects: { renderer: { architect: { build: { options: { assets: (Asset | string)[] } } } } } };
    const assets = angular.projects.renderer.architect.build.options.assets.filter((a): a is Asset => typeof a === 'object');
    expect(assets).toContainEqual({ glob: 'web-ifc.wasm', input: 'node_modules/web-ifc', output: 'wasm/web-ifc' });
    expect(assets).toContainEqual({ glob: 'occt-import-js.wasm', input: 'node_modules/occt-import-js/dist', output: 'wasm/occt' });
  });

  it('2・3. 依存の版', () => {
    const sv = read('package.json');
    const lock = JSON.parse(readFileSync(join(process.cwd(), '../../ng-apps/package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string }> };
    for (const name of ['fflate', 'urdf-loader', 'web-ifc']) {
      const resolved = lock.packages[`node_modules/${name}`]?.version;
      expect(resolved, name).toBeDefined();
      expect(sv.dependencies?.[name], name).toBe(resolved);
    }
    expect(sv.dependencies?.['occt-import-js']).toBe('file:../../ng-apps/occt-import-js-0.0.23-4gb.3.tgz');
  });
});

describe('UT-3912 package.json に package:linux と package:all がある', () => {
  it('入口と続けて流す形', () => {
    const sv = read('package.json');
    expect(sv.scripts['package:win']).toBe('node scripts/package-win.ts');
    expect(sv.scripts['package:linux']).toBe('node scripts/package-linux.ts');
    expect(sv.scripts['package:all']).toBe('node scripts/package-win.ts && node scripts/package-linux.ts');
  });
});
