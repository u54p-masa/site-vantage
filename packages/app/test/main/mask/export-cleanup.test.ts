// main/mask/export-cleanup.ts と CLI の removeLeftoversSync の突き合わせ(詳細設計 §73.8。単体試験仕様 test-unit/mask.yml の UT-9450)。bundle-editor の export-cleanup.test.ts を移したもの。
// CLI の入口(packages/cli/src/main.ts)は @bundle-editor/core を core の dist として読むので import しない(dist が無い checkout でも通すため)。
// 代わりに、CLI の規則の値(作業領域の頭 WORK_DIR_PREFIX・.partial の名前の正規表現)と removeLeftoversSync の判定の行を原文から読み、
// その値で組んだ CLI の規則を同じ配置に当てる。.partial の名前は core の tempSiblingPath(output-guard.ts。sharp にも core の入口にも届かない)で作る。
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, type Dirent } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { tempSiblingPath } from '../../../../core/src/pipeline/output-guard.ts';
import { CLI_WORK_DIR_PREFIX, PARTIAL_NAME, cleanupExport } from '../../../src/main/mask/export-cleanup.ts';

const source = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const CLI_MAIN = source('../../../../cli/src/main.ts');
const CORE_PIPELINE = source('../../../../core/src/pipeline/pipeline.ts');
const CORE_INDEX = source('../../../../core/src/index.ts');

/** core の WORK_DIR_PREFIX の値(pipeline.ts の定義の文字列)。 */
const CORE_WORK_DIR_PREFIX = /^export const WORK_DIR_PREFIX = '([^']+)';$/m.exec(CORE_PIPELINE)?.[1];
/** CLI の PARTIAL_NAME(main.ts の正規表現の文字列)。 */
const CLI_PARTIAL_NAME = (() => {
  const m = /^const PARTIAL_NAME = \/(.+)\/;$/m.exec(CLI_MAIN);
  return m === null ? null : new RegExp(m[1]!);
})();
/** CLI の removeLeftoversSync の本体(次の関数の前まで)。 */
const CLI_REMOVE_BODY = /export function removeLeftoversSync\([^)]*\): void \{([\s\S]*?)\n\}/.exec(CLI_MAIN)?.[1] ?? '';

/** 原文から読んだ値で組んだ CLI の removeLeftoversSync の規則(判定の行が原文と同じことは UT-9450 d で見る)。 */
function cliRemoveLeftovers(dirs: readonly string[], pid: number): void {
  const workPrefix = `${CORE_WORK_DIR_PREFIX}${pid}-`;
  for (const dir of new Set(dirs)) {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const isWorkDir = entry.isDirectory() && entry.name.startsWith(workPrefix);
      const isPartial = entry.isFile() && CLI_PARTIAL_NAME!.exec(entry.name)?.[1] === String(pid);
      if (!isWorkDir && !isPartial) continue;
      rmSync(join(dir, entry.name), { recursive: true, force: true });
    }
  }
}

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

/** 出力先 D と OS の一時フォルダの代わり T を作り、UT-9450 の配置を置く。 */
function place(): { D: string; T: string } {
  const root = mkdtempSync(join(tmpdir(), 'sv-mask-export-cleanup-'));
  roots.push(root);
  const D = join(root, 'D');
  const T = join(root, 'T');
  mkdirSync(D);
  mkdirSync(T);
  // core の tempSiblingPath と同じ形(.<名前>.<pid>-<乱数>.partial)。
  for (const name of ['.out.bundle.700-a1b2.partial', '.out.report.json.700-c3d4.partial', '.out.bundle.701-e5f6.partial', 'out.bundle', 'out.report.json']) writeFileSync(join(D, name), 'x');
  for (const name of ['bundle-editor-700-a', 'bundle-editor-701-b', 'bundle-editor-app-700-c']) mkdirSync(join(T, name));
  writeFileSync(join(T, 'bundle-editor-700-a', 'octree.bin'), 'x');
  writeFileSync(join(T, 'bundle-editor-700-f'), 'x');
  return { D, T };
}

const left = (dir: string): Set<string> => new Set(readdirSync(dir));

describe('UT-9450 後片付けは出力先と OS の一時フォルダから CLI の pid の .partial と bundle-editor-<pid>- の作業領域を消し、renamed のパスを消し、残りは CLI の removeLeftoversSync と一致する', () => {
  it('UT-9450 a〜e', () => {
    const a = place();
    cleanupExport({ outputDir: a.D, tmpDir: a.T, pid: 700, renamed: [join(a.D, 'out.bundle')] });
    expect(left(a.D)).toEqual(new Set(['.out.bundle.701-e5f6.partial', 'out.report.json']));
    expect(left(a.T)).toEqual(new Set(['bundle-editor-701-b', 'bundle-editor-app-700-c', 'bundle-editor-700-f']));

    // b: 同じ配置の写しに CLI の規則を当てる(.partial と作業領域についての残りが一致する)。
    const b = place();
    const D2 = `${b.D}2`;
    const T2 = `${b.T}2`;
    cpSync(b.D, D2, { recursive: true });
    cpSync(b.T, T2, { recursive: true });
    cliRemoveLeftovers([D2, T2], 700);
    cleanupExport({ outputDir: b.D, tmpDir: b.T, pid: 700, renamed: [] });
    expect(left(b.D)).toEqual(left(D2));
    expect(left(b.T)).toEqual(left(T2));

    // c: renamed が空なら out.bundle は残り、それ以外は a と同じ。
    const c = place();
    cleanupExport({ outputDir: c.D, tmpDir: c.T, pid: 700, renamed: [] });
    expect(left(c.D)).toEqual(new Set(['.out.bundle.701-e5f6.partial', 'out.report.json', 'out.bundle']));
    expect(left(c.T)).toEqual(left(a.T));

    // d: CLI の規則の値と判定は app と同じ(作業領域の頭は core の WORK_DIR_PREFIX、.partial は CLI の PARTIAL_NAME)。
    expect(CORE_WORK_DIR_PREFIX).toBe(CLI_WORK_DIR_PREFIX);
    expect(CLI_PARTIAL_NAME?.source).toBe(PARTIAL_NAME.source);
    expect(CLI_PARTIAL_NAME?.flags).toBe(PARTIAL_NAME.flags);
    // CLI が読む WORK_DIR_PREFIX は core の入口が pipeline.ts から出すもの。
    expect(CLI_MAIN).toMatch(/^import \{[^}]*\bWORK_DIR_PREFIX\b[^}]*\} from '@bundle-editor\/core';$/m);
    expect(CORE_INDEX).toContain("export { WORK_DIR_PREFIX } from './pipeline/pipeline.ts';");
    for (const line of ['const workPrefix = `${WORK_DIR_PREFIX}${pid}-`;', 'entry.isDirectory() && entry.name.startsWith(workPrefix)', 'entry.isFile() && PARTIAL_NAME.exec(entry.name)?.[1] === String(pid)', 'for (const dir of new Set(dirs))']) {
      expect(CLI_REMOVE_BODY, line).toContain(line);
    }

    // e: core の tempSiblingPath が作る .partial(この試験のプロセスの pid)は、CLI の規則でも app でも消える。
    const e = place();
    const partial = tempSiblingPath(join(e.D, 'out.bundle'), '.partial');
    writeFileSync(partial, 'x');
    expect(CLI_PARTIAL_NAME!.exec(basename(partial))?.[1]).toBe(String(process.pid));
    cleanupExport({ outputDir: e.D, tmpDir: e.T, pid: process.pid, renamed: [] });
    expect(left(e.D).has(basename(partial))).toBe(false);
  });
});
