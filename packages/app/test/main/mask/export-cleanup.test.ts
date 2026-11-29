// main/mask/export-cleanup.ts と CLI の removeLeftoversSync の突き合わせ(詳細設計 §73.8。単体試験仕様 test-unit/mask.yml の UT-9450)。bundle-editor の export-cleanup.test.ts を移したもの。
// CLI の原文は型を辿らせずに読む(packages/app は CLI と core を依存に持たない。CLI は @bundle-editor/core を直下の node_modules から core の dist として読むので、
// この試験は core の dist を要る。packages/app の npm run build か、直下の npm run build が作る)。
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupExport } from '../../../src/main/mask/export-cleanup.ts';

/** CLI の入口の原文(packages/cli/src/main.ts)。名前を変数に置き、型検査に CLI の原文を辿らせない。 */
const CLI_MAIN = fileURLToPath(new URL('../../../../cli/src/main.ts', import.meta.url));
const { removeLeftoversSync } = (await import(CLI_MAIN)) as { removeLeftoversSync(dirs: readonly string[], pid?: number): void };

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
  it('UT-9450 a・b・c', () => {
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
    removeLeftoversSync([D2, T2], 700);
    cleanupExport({ outputDir: b.D, tmpDir: b.T, pid: 700, renamed: [] });
    expect(left(b.D)).toEqual(left(D2));
    expect(left(b.T)).toEqual(left(T2));

    // c: renamed が空なら out.bundle は残り、それ以外は a と同じ。
    const c = place();
    cleanupExport({ outputDir: c.D, tmpDir: c.T, pid: 700, renamed: [] });
    expect(left(c.D)).toEqual(new Set(['.out.bundle.701-e5f6.partial', 'out.report.json', 'out.bundle']));
    expect(left(c.T)).toEqual(left(a.T));
  });
});
