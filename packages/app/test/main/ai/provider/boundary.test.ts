// 推論の口の依存の向き(詳細設計 §15.17.1、機能設計 §14.16.1)。アプリの側の原文の静的・動的な import を集めて確かめる。
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/** アプリの側の src/main/ai/ のファイル。 */
const APP_SIDE = ['ai-service.ts', 'pano-source.ts', 'pano-worker.ts', 'pano-protocol.ts', 'nvr.ts', 'image-decode.ts', 'equirect.ts', 'cube-faces.ts', 'face-merge.ts', 'cloud-version.ts', 'label-repository.ts'];

/** local の部品と実装の表(アプリの側から import しない)。 */
const FORBIDDEN = [
  'local-provider', 'inference-process', 'inference-client', 'hmac', 'frames', 'listen-check', 'wsl', 'install-job', 'install-check', 'inference-record', 'inference-paths', 'manifest', 'hf-token-store', 'ai-judge',
  'provider-registry',
];

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tsFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
}

/** 静的(import・export … from・import type)と動的(import(…))の指す先。 */
function importsOf(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g)) out.push(m[1]!);
  for (const m of source.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) out.push(m[1]!);
  for (const m of source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]!);
  return out;
}

const forbiddenOf = (spec: string): string | undefined => {
  const base = spec.split('/').at(-1)!.replace(/\.ts$/, '');
  return FORBIDDEN.find((f) => base === f);
};

describe('UT-1769 アプリの側のファイルは推論の口の型だけを import し、local の部品を import しない', () => {
  const root = process.cwd();
  const files = [...APP_SIDE.map((f) => join(root, 'src/main/ai', f)), ...tsFiles(join(root, 'src/shared')), ...tsFiles(join(root, 'src/renderer'))];

  it('local の部品と provider-registry を指す import が 0 件', () => {
    expect(files.length).toBeGreaterThan(APP_SIDE.length);
    const hits = files.flatMap((f) =>
      importsOf(readFileSync(f, 'utf8'))
        .filter((s) => forbiddenOf(s) !== undefined)
        .map((s) => `${relative(root, f)} → ${s}`),
    );
    expect(hits).toEqual([]);
  });

  it('ai-service.ts は provider/inference-provider を import する', () => {
    const specs = importsOf(readFileSync(join(root, 'src/main/ai/ai-service.ts'), 'utf8'));
    expect(specs).toContain('./provider/inference-provider.ts');
    expect(specs.filter((s) => s.includes('/provider/'))).toEqual(['./provider/inference-provider.ts']);
  });

  it('集める式は静的・型・動的・再輸出の import を拾う(自己確かめ)', () => {
    const sample = "import { a } from './x/local-provider.ts';\nimport type { B } from '../hmac.ts';\nexport { c } from './wsl.ts';\nconst m = await import('./provider-registry.ts');\nimport './frames.ts';";
    expect(importsOf(sample).map(forbiddenOf)).toEqual(['local-provider', 'hmac', 'wsl', 'frames', 'provider-registry']);
  });
});
