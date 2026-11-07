// scripts/package/inference-bundle.ts(詳細設計 §15.5.6)。一時フォルダに推論の部品の元を作り、作業フォルダへ置く。
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { readInferenceVersion, stageInference } from '../../../scripts/package/inference-bundle.ts';
import { PackageError } from '../../../scripts/package/fetch.ts';
import { inferenceSource, put } from './fixtures.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'sv-bundle-'));
  dirs.push(d);
  return d;
};
const source = (): string => inferenceSource(tmp());

describe('UT-2817 組み立てで同梱の配布物とガイドを置く', () => {
  it('resources/inference/ に zip と SETUP.md だけを置き、zip に基の値と試験を入れない', () => {
    const work = tmp();
    const r = stageInference(source(), work);
    const dir = join(work, 'resources', 'inference');
    expect(readdirSync(dir).sort()).toEqual(['SETUP.md', 'site-vantage-inference-0.4.0.zip']);
    expect(r).toEqual({ version: '0.4.0', zipPath: join(dir, 'site-vantage-inference-0.4.0.zip'), guidePath: join(dir, 'SETUP.md') });
    const zip = unzipSync(readFileSync(r.zipPath));
    expect(Object.keys(zip).sort()).toEqual(['SETUP.md', 'install/install.sh', 'manifest.json', 'pyproject.toml', 'requirements-cpu-linux.lock', 'requirements-cpu-win.lock', 'samples/mesh/reference.json', 'src/sv_inference/__main__.py']);
    expect((JSON.parse(new TextDecoder().decode(zip['manifest.json'])) as { version: string }).version).toBe('0.4.0');
    expect(readFileSync(join(dir, 'SETUP.md'), 'utf8')).toBe('# ガイド\n');
  });

  it('基の値が無い・ガイドが無いときは PackageError', () => {
    const noBase = source();
    rmSync(join(noBase, 'manifest-base.json'));
    expect(() => stageInference(noBase, tmp())).toThrow(PackageError);
    const noGuide = source();
    rmSync(join(noGuide, 'SETUP.md'));
    expect(() => stageInference(noGuide, tmp())).toThrow(PackageError);
    const badBase = source();
    put(join(badBase, 'manifest-base.json'), '[]');
    expect(() => stageInference(badBase, tmp())).toThrow(PackageError);
    const invalid = source();
    put(join(invalid, 'manifest-base.json'), '{"format":1}');
    expect(() => stageInference(invalid, tmp())).toThrow(/推論の部品の配布物を作れません/);
  });
});

describe('UT-2818 推論の部品の版を pyproject から読む', () => {
  it('a は [project] の version、b〜d は PackageError', () => {
    const d = tmp();
    put(join(d, 'a.toml'), '[project]\nname = "x"\nversion = "0.4.0"\n');
    expect(readInferenceVersion(join(d, 'a.toml'))).toBe('0.4.0');
    put(join(d, 'b.toml'), '[project]\nname = "x"\n\n[tool.x]\nversion = "0.4.0"\n');
    expect(() => readInferenceVersion(join(d, 'b.toml'))).toThrow(PackageError);
    put(join(d, 'c.toml'), '[project]\nversion = "0.4"\n');
    expect(() => readInferenceVersion(join(d, 'c.toml'))).toThrow(PackageError);
    expect(() => readInferenceVersion(join(d, 'missing.toml'))).toThrow(PackageError);
  });
});
