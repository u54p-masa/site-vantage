// 出力先の判定(詳細設計 §4.10)。判定はファイルを 1 つも作らない段で行う。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { link, mkdir, readdir, readFile, rm, symlink } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BundleEditorError, type ErrorCode } from '../src/errors.ts';
import { reportPathFor } from '../src/mask/report.ts';
import { checkExportOutput, checkOutput, normalizeForCompare, tempSiblingPath, type OutputGuardInput } from '../src/pipeline/output-guard.ts';
import { makeTempDir, type TempDir } from './synth/index.ts';

let dir: TempDir;

beforeEach(async () => {
  dir = await makeTempDir('be-guard-');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await dir.dispose();
});

/** 判定を呼んで、拒否されたらそのコードを、通れば null を返す。 */
async function codeOf(input: OutputGuardInput): Promise<ErrorCode | null> {
  try {
    await checkOutput(input);
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(BundleEditorError);
    return (error as BundleEditorError).code;
  }
}

/** フォルダの下の全ファイルの名前(再帰)。 */
async function listAll(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true });
  return entries.map(String).sort();
}

const sha256 = async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex');

describe('UT-131 出力先の判定は同じファイル・親フォルダが無い・既にあるを、ファイルを作らずに順に止める', () => {
  it('UT-131 a〜j の判定のコードと、判定の前後で一時フォルダが変わらないこと', async () => {
    const input = await dir.write('in.bundle', 'bundle-bytes');
    const project = await dir.write('p.mask.json', '{"version":1}');
    const existing = await dir.write('out.bundle', 'old');
    await mkdir(join(dir.path, 'sub'));
    const symlinkPath = join(dir.path, 'link.bundle');
    await symlink(input, symlinkPath);
    const hardlinkPath = join(dir.path, 'hard.bundle');
    await link(input, hardlinkPath);
    const relativeViaSub = `${relative(process.cwd(), dir.path)}/sub/../in.bundle`;

    const filesBefore = await listAll(dir.path);
    const inputHash = await sha256(input);
    const projectHash = await sha256(project);

    const cases: [string, OutputGuardInput, ErrorCode | null][] = [
      ['a', { input, output: input }, 'OUTPUT_SAME_AS_INPUT'],
      ['b', { input, output: relativeViaSub }, 'OUTPUT_SAME_AS_INPUT'],
      ['c', { input, output: symlinkPath }, 'OUTPUT_SAME_AS_INPUT'],
      ['d', { input, output: hardlinkPath }, 'OUTPUT_SAME_AS_INPUT'],
      ['e', { input, output: join(dir.path, 'nodir', 'out.bundle') }, 'OUTPUT_DIR_NOT_FOUND'],
      ['f', { input, output: existing }, 'OUTPUT_EXISTS'],
      ['g', { input, output: existing, force: true }, null],
      ['h', { input, output: join(dir.path, 'new.bundle') }, null],
      ['i', { input, output: project, project }, 'OUTPUT_SAME_AS_PROJECT'],
      ['j-a', { input, output: input, force: true }, 'OUTPUT_SAME_AS_INPUT'],
      ['j-d', { input, output: hardlinkPath, force: true }, 'OUTPUT_SAME_AS_INPUT'],
      ['j-i', { input, output: project, project, force: true }, 'OUTPUT_SAME_AS_PROJECT'],
    ];
    const actual = [];
    for (const [label, args] of cases) actual.push([label, await codeOf(args)]);
    expect(actual).toEqual(cases.map(([label, , code]) => [label, code]));

    expect(await listAll(dir.path)).toEqual(filesBefore);
    expect(await sha256(input)).toBe(inputHash);
    expect(await sha256(project)).toBe(projectHash);
  });

  it('UT-131 通るときは出力先の絶対パスと在るかを返す(g・h)', async () => {
    const input = await dir.write('in.bundle', 'x');
    const existing = await dir.write('out.bundle', 'old');
    const real = fs.realpathSync(dir.path);
    expect(await checkOutput({ input, output: existing, force: true })).toEqual({ path: join(real, 'out.bundle'), exists: true });
    expect(await checkOutput({ input, output: join(dir.path, 'new.bundle') })).toEqual({ path: join(real, 'new.bundle'), exists: false });
  });
});

describe('UT-W40 win32・darwin では NFC と小文字化をしてから比べ、linux では区別する', () => {
  it('UT-W40 a. win32 で大文字小文字違いは同じ b. darwin で NFD と NFC の違いは同じ c. linux では区別する', async () => {
    const input = await dir.write('Ａbc.bundle', 'x');
    const nfc = await dir.write('が.bundle', 'y'); // NFC の「が」
    const caseDiff = join(dir.path, 'ａBC.bundle');
    const nfd = join(dir.path, 'が.bundle'); // NFD の「が」

    expect(await codeOf({ input, output: caseDiff, platform: 'win32' })).toBe('OUTPUT_SAME_AS_INPUT');
    expect(await codeOf({ input: nfc, output: nfd, platform: 'darwin' })).toBe('OUTPUT_SAME_AS_INPUT');
    expect(await codeOf({ input, output: caseDiff, platform: 'linux' })).toBeNull();
  });

  it('UT-W40 正規化の関数は win32・darwin だけ NFC と小文字化をする', () => {
    const s = 'Aが.Bundle';
    expect(normalizeForCompare(s, 'win32')).toBe('aが.bundle');
    expect(normalizeForCompare(s, 'darwin')).toBe('aが.bundle');
    expect(normalizeForCompare(s, 'linux')).toBe(s);
  });
});

describe('UT-W41 判定の順は 同じファイル → 親フォルダが無い → 既にある で、dev と ino の比較は出力先が在るときだけ行う', () => {
  it('UT-W41 a. 出力先 = 入力は OUTPUT_EXISTS ではなく OUTPUT_SAME_AS_INPUT b. 出力先 = プロジェクトは OUTPUT_SAME_AS_PROJECT', async () => {
    const input = await dir.write('in.bundle', 'x');
    const project = await dir.write('p.mask.json', '{}');
    expect(await codeOf({ input, output: input })).toBe('OUTPUT_SAME_AS_INPUT');
    expect(await codeOf({ input, output: project, project })).toBe('OUTPUT_SAME_AS_PROJECT');
  });

  it('UT-W41 c. 出力先が無ければ出力先への stat(bigint)を呼ばず d. 在れば呼ぶ', async () => {
    const input = await dir.write('in.bundle', 'x');
    const existing = await dir.write('out.bundle', 'old');
    const real = fs.realpathSync(dir.path);
    const stat = vi.spyOn(fs.promises, 'stat');
    const bigintStatsOf = (path: string): number =>
      stat.mock.calls.filter(([p, o]) => p === path && (o as { bigint?: boolean } | undefined)?.bigint === true).length;

    await checkOutput({ input, output: join(dir.path, 'new.bundle') });
    expect(bigintStatsOf(join(real, 'new.bundle'))).toBe(0);

    await checkOutput({ input, output: existing, force: true });
    expect(bigintStatsOf(join(real, 'out.bundle'))).toBe(1);
  });
});

describe('出力先の判定の残りの枝', () => {
  it('入力が無ければ INPUT_NOT_FOUND、親がファイルなら OUTPUT_DIR_NOT_FOUND、壊れたリンクは既にあるとみなす', async () => {
    const input = await dir.write('in.bundle', 'x');
    const file = await dir.write('file', 'f');
    const dangling = join(dir.path, 'dangling.bundle');
    await symlink(join(dir.path, 'missing-target'), dangling);
    expect(await codeOf({ input: join(dir.path, 'missing.bundle'), output: join(dir.path, 'o.bundle') })).toBe('INPUT_NOT_FOUND');
    expect(await codeOf({ input, output: join(file, 'o.bundle') })).toBe('OUTPUT_DIR_NOT_FOUND');
    expect(await codeOf({ input, output: dangling })).toBe('OUTPUT_EXISTS');
    expect(await codeOf({ input, output: dangling, force: true })).toBeNull();
    // プロジェクトファイルが無い・出力先と違うときは通る
    expect(await codeOf({ input, output: join(dir.path, 'o.bundle'), project: join(dir.path, 'none.json') })).toBeNull();
  });
});

describe('一時ファイルの名前(詳細設計 §2.7)', () => {
  it('書き先と同じフォルダの .<名前>.<pid>-<乱数><suffix> で、呼ぶたびに違う', () => {
    const a = tempSiblingPath('/x/out/new.bundle', '.partial');
    const b = tempSiblingPath('/x/out/new.bundle', '.partial');
    expect(a).toMatch(new RegExp(`^/x/out/\\.new\\.bundle\\.${process.pid}-[0-9a-f]{12}\\.partial$`));
    expect(tempSiblingPath('/x/p.mask.json', '.tmp')).toMatch(new RegExp(`^/x/\\.p\\.mask\\.json\\.${process.pid}-[0-9a-f]{12}\\.tmp$`));
    expect(a).not.toBe(b);
  });
});

describe('UT-559 checkExportOutput は出力とレポートの在りかを返し、同じファイル・親フォルダが無い・プロジェクトと同じは書き出しと同じコードで投げ、何も書かない', () => {
  it('UT-559 1〜3', async () => {
    const input = await dir.write('in.bundle', 'bundle-bytes');
    const project = await dir.write('p.mask.json', '{"version":1}');
    const real = fs.realpathSync(dir.path);
    const out = join(dir.path, 'out.bundle');
    const check = (output: string) => checkExportOutput({ input, project, output });
    const snapshot = async (): Promise<[string, string][]> =>
      Promise.all((await listAll(dir.path)).map(async (name): Promise<[string, string]> => [name, await sha256(join(dir.path, name))]));

    // 1. 既にあるものの集合(a 空・b bundle・c report・d 両方)とパス。
    const existingOf = async (): Promise<readonly string[]> => {
      const before = await snapshot();
      const result = await check(out);
      expect(result.output).toBe(join(real, 'out.bundle'));
      expect(result.report).toBe(reportPathFor(join(real, 'out.bundle')));
      expect(await snapshot()).toEqual(before);
      return result.existing;
    };
    expect(await existingOf()).toEqual([]);
    await dir.write('out.bundle', 'old');
    expect(await existingOf()).toEqual(['bundle']);
    await rm(out);
    await dir.write('out.report.json', '{}');
    expect(await existingOf()).toEqual(['report']);
    await dir.write('out.bundle', 'old');
    expect(await existingOf()).toEqual(['bundle', 'report']);

    // 2. e 入力と同じ・f 無いフォルダの下・g プロジェクトと同じ(UT-131 と同じコード)。3. 何も書かない。
    const before = await snapshot();
    for (const [output, code] of [
      [input, 'OUTPUT_SAME_AS_INPUT'],
      [join(dir.path, 'nodir', 'out.bundle'), 'OUTPUT_DIR_NOT_FOUND'],
      [project, 'OUTPUT_SAME_AS_PROJECT'],
    ] as const) {
      const error = await check(output).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BundleEditorError);
      expect((error as BundleEditorError).code).toBe(code);
    }
    expect(await snapshot()).toEqual(before);
  });
});
