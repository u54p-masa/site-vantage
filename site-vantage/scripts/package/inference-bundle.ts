// exe に同梱する推論の部品の配布物とガイドを作業フォルダに置く(詳細設計 §15.5.6)。
// 配布物は package-inference.ts の packageInference で作り(中身のハッシュの一覧を manifest.json に書く)、ガイド SETUP.md を隣へ写す。
// 実行の環境とモデルの重みは入れない(要件 REQ-159)。
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { MANIFEST_BASE_FILE, PackageInferenceError, packageInference } from '../package-inference.ts';
import { isInferenceVersion } from '../../src/main/ai/inference-paths.ts';
import { PackageError } from './fetch.ts';
import { workPaths } from './stage.ts';

/** resources の下の同梱の置き場(src/main/ai/bundled-package.ts の BUNDLED_DIR と同じ)。 */
export const INFERENCE_RESOURCE_DIR = 'inference';
export const GUIDE_FILE = 'SETUP.md';

/** pyproject.toml の [project] の version を読む。無い・形が違えば PackageError。 */
export function readInferenceVersion(pyprojectPath: string): string {
  let text: string;
  try {
    text = readFileSync(pyprojectPath, 'utf8');
  } catch {
    throw new PackageError(`${pyprojectPath} を読めません`);
  }
  let table = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = /^\[([^\]]+)\]$/.exec(line);
    if (head !== null) {
      table = head[1]!.trim();
      continue;
    }
    const m = /^version\s*=\s*"([^"]*)"\s*$/.exec(line);
    if (table === 'project' && m !== null) {
      if (!isInferenceVersion(m[1])) throw new PackageError(`推論の部品の版が <数>.<数>.<数> ではありません: ${m[1]}`);
      return m[1];
    }
  }
  throw new PackageError(`${pyprojectPath} の [project] に version がありません`);
}

export interface StagedInference {
  readonly version: string;
  readonly zipPath: string;
  readonly guidePath: string;
}

/** source(site-vantage/inference)から配布物を作り、作業フォルダの resources/inference/ に zip と SETUP.md を置く。 */
export function stageInference(source: string, work: string): StagedInference {
  const version = readInferenceVersion(join(source, 'pyproject.toml'));
  let base: unknown;
  try {
    base = JSON.parse(readFileSync(join(source, MANIFEST_BASE_FILE), 'utf8'));
  } catch {
    throw new PackageError(`${join(source, MANIFEST_BASE_FILE)} を JSON として読めません`);
  }
  if (typeof base !== 'object' || base === null || Array.isArray(base)) throw new PackageError(`${MANIFEST_BASE_FILE} は JSON のオブジェクトにしてください`);
  const out = join(workPaths(work).resources, INFERENCE_RESOURCE_DIR);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  let zipPath: string;
  try {
    zipPath = packageInference({ source, base: base as Record<string, unknown>, version, out }).zipPath;
  } catch (error) {
    throw new PackageError(`推論の部品の配布物を作れません(${error instanceof PackageInferenceError ? error.message : String(error)})`);
  }
  const guidePath = join(out, GUIDE_FILE);
  try {
    copyFileSync(join(source, GUIDE_FILE), guidePath);
  } catch {
    throw new PackageError(`${join(source, GUIDE_FILE)} がありません`);
  }
  return { version, zipPath, guidePath };
}
