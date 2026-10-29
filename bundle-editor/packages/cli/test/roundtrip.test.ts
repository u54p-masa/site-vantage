// roundtrip のコマンド(詳細設計 §3.5・§3.6・§4.11。test-unit/cli.yml の UT-182)。
// 本物の core と合成 bundle M を試験ごとの一時フォルダに置いて呼ぶ。core の roundtrip は既定で本物を通し、
// 表示の分岐を見る補の試験だけ結果の値を差し替える。期待する文言は t() で引く。
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as core from '@bundle-editor/core';
import type { Mismatch, RoundtripOptions, RoundtripResult } from '@bundle-editor/core';
import { makeBundleM, makeTempDir, type TempDir } from '../../core/test/synth/index.ts';
import { formatLocation, renderRoundtrip, roundtripCommand } from '../src/commands/roundtrip.ts';
import { t } from '../src/i18n/t.ts';
import type { CliIO, CommandContext, OutputSink } from '../src/output/json.ts';

vi.mock('@bundle-editor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof core>();
  return { ...actual, roundtrip: vi.fn(actual.roundtrip) };
});

class Collector implements OutputSink {
  text = '';
  readonly isTTY: boolean;
  constructor(isTTY = false) {
    this.isTTY = isTTY;
  }
  write(text: string): boolean {
    this.text += text;
    return true;
  }
}

const newContext = (isTTY = false): { context: CommandContext; stdout: Collector; stderr: Collector } => {
  const stdout = new Collector();
  const stderr = new Collector(isTTY);
  const io: CliIO = { stdout, stderr };
  return { context: { io, signal: new AbortController().signal }, stdout, stderr };
};

let dir: TempDir;
beforeEach(async () => {
  dir = await makeTempDir('be-cli-roundtrip-');
});
afterEach(async () => {
  await dir.dispose();
  vi.mocked(core.roundtrip).mockClear();
});

/** 人が読む結果に、種類ごとの行・検証・所要時間・最大メモリ・結論の行があることを見る。 */
const expectHumanLines = (text: string, result: RoundtripResult): void => {
  const lines = text.split('\n');
  const kinds = [
    ['roundtrip.kindNvr', result.kinds.nvr],
    ['roundtrip.kindOctree', result.kinds.octree],
    ['roundtrip.kindPly', result.kinds.ply],
    ['roundtrip.kindCopied', result.kinds.copied],
  ] as const;
  for (const [key, count] of kinds) {
    const row = lines.find((l) => l.startsWith(`${t(key)} `));
    expect(row, key).toBeDefined();
    expect(row!.split(/ {2,}/).slice(1)).toEqual([count.total, count.match, count.mismatch].map((n) => n.toLocaleString('en-US')));
  }
  expect(lines).toContain(t('roundtrip.verify', { entries: result.verify.entries, match: result.verify.match, mismatch: result.verify.mismatch }));
  expect(lines.some((l) => l.startsWith(t('roundtrip.elapsed', { seconds: '' }).replace(/ 秒$/, '')))).toBe(true);
  expect(lines.some((l) => l.startsWith(t('roundtrip.maxRss', { megabytes: '' }).replace(/ MB$/, '')))).toBe(true);
  expect(lines).toContain(result.result === 'match' ? t('roundtrip.resultMatch') : t('roundtrip.resultMismatch'));
};

/** 最後に core の roundtrip が返した結果。 */
const lastResult = async (): Promise<RoundtripResult> => {
  const results = vi.mocked(core.roundtrip).mock.results;
  return (await results.at(-1)!.value) as RoundtripResult;
};

const options = (output: string | undefined, json: boolean) => ({
  ...(output === undefined ? {} : { output }),
  json,
  recompress: false,
  jobs: 1,
  force: false,
  workDir: dir.path,
});

const highBitBundle = () => makeBundleM({ cloud: { highBit: { node: 'r1', point: 2, word: 'high', bit: 48 } } });

describe('UT-182 roundtrip は不一致 0 件で 0、1 件以上で 1 を返し、--json は §3.6 の形', () => {
  it('UT-182 a. 合成 bundle M を -o で: 0・種類ごとの行・検証・所要時間・最大メモリ・一致の結論', async () => {
    const input = await dir.write('in.bundle', makeBundleM().bytes);
    const out = join(dir.path, 'out.bundle');
    const { context, stdout } = newContext();
    expect(await roundtripCommand(input, options(out, false), context)).toBe(0);
    expect(existsSync(out)).toBe(true);
    const result = await lastResult();
    expectHumanLines(stdout.text, result);
    expect(stdout.text).toContain(t('roundtrip.output', { path: out, size: statSync(out).size.toLocaleString('en-US') }));
    expect(stdout.text).not.toContain(t('roundtrip.mismatches'));
  });

  it('UT-182 b. 語の上位ビットに値がある点の変種(pipeline の不一致の試験と同じ入力)を -o で: 1・out.bundle は書かれ・不一致の箇所の行がある', async () => {
    const input = await dir.write('in.bundle', highBitBundle().bytes);
    const out = join(dir.path, 'out.bundle');
    const { context, stdout } = newContext();
    expect(await roundtripCommand(input, options(out, false), context)).toBe(1);
    expect(existsSync(out)).toBe(true);
    const result = await lastResult();
    expectHumanLines(stdout.text, result);
    const lines = stdout.text.split('\n');
    expect(lines).toContain(t('roundtrip.mismatches'));
    expect(result.mismatches.length).toBeGreaterThan(0);
    for (const m of result.mismatches) expect(lines).toContain(t('roundtrip.mismatchLine', { entry: m.entry, location: formatLocation(m) }));
    expect(lines).toContain(
      t('roundtrip.mismatchLine', { entry: 'ds-a/cloud/octree.bin', location: t('roundtrip.locNode', { node: 'r1', byteOffset: 38 }) }),
    );
  });

  const jsonKeys = ['command', 'input', 'output', 'recompress', 'result', 'kinds', 'mismatches', 'verify', 'elapsedMs', 'maxRssBytes'];

  it('UT-182 c. a を --json・-o なしで: 0・JSON 1 つ・output.path は null・result は match', async () => {
    const input = await dir.write('in.bundle', makeBundleM().bytes);
    const { context, stdout } = newContext();
    expect(await roundtripCommand(input, options(undefined, true), context)).toBe(0);
    expect(stdout.text.endsWith('}\n')).toBe(true);
    const value = JSON.parse(stdout.text) as Record<string, unknown>;
    expect(Object.keys(value).sort()).toEqual([...jsonKeys].sort());
    expect(value['command']).toBe('roundtrip');
    expect((value['output'] as { path: unknown }).path).toBeNull();
    expect(value['result']).toBe('match');
  });

  it('UT-182 d. b を --json で: 1・JSON 1 つ・result は mismatch', async () => {
    const input = await dir.write('in.bundle', highBitBundle().bytes);
    const out = join(dir.path, 'out.bundle');
    const { context, stdout } = newContext();
    expect(await roundtripCommand(input, options(out, true), context)).toBe(1);
    expect(existsSync(out)).toBe(true);
    const value = JSON.parse(stdout.text) as Record<string, unknown>;
    expect(Object.keys(value).sort()).toEqual([...jsonKeys].sort());
    expect(value['result']).toBe('mismatch');
    expect((value['mismatches'] as unknown[]).length).toBeGreaterThan(0);
  });
});

/** 差し替え用の結果。 */
const fakeResult = (overrides: Partial<RoundtripResult> = {}): RoundtripResult => {
  const count = { total: 1, match: 1, mismatch: 0 };
  return {
    command: 'roundtrip',
    input: { path: '/in.bundle', size: 2048, entries: 3 },
    output: { path: null, size: 2048 },
    recompress: false,
    result: 'match',
    kinds: { nvr: count, octree: count, ply: count, copied: count },
    mismatches: [],
    verify: { entries: 3, match: 3, mismatch: 0, mismatches: [] },
    elapsedMs: 2345,
    maxRssBytes: 300 * 1024 * 1024,
    ...overrides,
  };
};

describe('UT-182 補 表示の分岐(結果の値を差し替えて見る)', () => {
  it('UT-182 補 location の形ごとの文言', () => {
    const cases: [Mismatch, string][] = [
      [
        { kind: 'nvr', entry: 'e', location: { part: 'entry', index: 3, type: 'image', level: 1, face: 2, row: 0, col: 1 } },
        t('roundtrip.locNvrEntry', { index: 3, type: t('roundtrip.tileImage'), level: 1, face: 2, row: 0, col: 1 }),
      ],
      [
        { kind: 'nvr', entry: 'e', location: { part: 'entry', index: 4, type: 'depth', level: null, face: null, row: 0, col: 0 } },
        t('roundtrip.locNvrEntry', { index: 4, type: t('roundtrip.tileDepth'), level: '-', face: '-', row: 0, col: 0 }),
      ],
      [{ kind: 'nvr', entry: 'e', location: { part: 'magic' } }, t('roundtrip.locNvrMagic')],
      [{ kind: 'nvr', entry: 'e', location: { part: 'sizeTable' } }, t('roundtrip.locNvrSizeTable')],
      [{ kind: 'nvr', entry: 'e', location: { part: 'footer' } }, t('roundtrip.locNvrFooter')],
      [{ kind: 'octree', entry: 'e', location: { node: 'r12', byteOffset: 1000 } }, t('roundtrip.locNode', { node: 'r12', byteOffset: '1,000' })],
      [
        { kind: 'octree', entry: 'e', location: { file: 'hierarchy.bin', byteOffset: 5 } },
        t('roundtrip.locFile', { file: 'hierarchy.bin', byteOffset: 5 }),
      ],
      [{ kind: 'ply', entry: 'e', location: { part: 'header', byteOffset: 7 } }, t('roundtrip.locPlyHeader', { byteOffset: 7 })],
      [{ kind: 'ply', entry: 'e', location: { part: 'trailer', byteOffset: 8 } }, t('roundtrip.locPlyTrailer', { byteOffset: 8 })],
      [{ kind: 'ply', entry: 'e', location: { part: 'vertex', vertex: 9 } }, t('roundtrip.locPlyVertex', { vertex: 9 })],
      [{ kind: 'copied', entry: 'e', location: { byteOffset: 10 } }, t('roundtrip.locBytes', { byteOffset: 10 })],
    ];
    for (const [mismatch, expected] of cases) expect(formatLocation(mismatch)).toBe(expected);
  });

  it('UT-182 補 出力なし・再圧縮・検証の不一致の理由・所要時間と最大メモリ', () => {
    const reasons = ['name', 'order', 'size', 'crc', 'missing', 'extra', 'content'] as const;
    const result = fakeResult({
      recompress: true,
      result: 'mismatch',
      verify: {
        entries: 3,
        match: 0,
        mismatch: reasons.length,
        mismatches: reasons.map((reason, index) => ({ index, entry: `x${index}`, reason })),
      },
    });
    const text = renderRoundtrip(result);
    const lines = text.split('\n');
    expect(lines).toContain(t('roundtrip.outputNone'));
    expect(lines).toContain(t('roundtrip.recompress'));
    expect(lines).toContain(t('roundtrip.input', { path: '/in.bundle', size: '2,048', entries: 3 }));
    const reasonKeys = ['reasonName', 'reasonOrder', 'reasonSize', 'reasonCrc', 'reasonMissing', 'reasonExtra', 'reasonContent'];
    reasons.forEach((_, index) =>
      expect(lines).toContain(t('roundtrip.verifyLine', { index, entry: `x${index}`, reason: t(`roundtrip.${reasonKeys[index]!}`) })),
    );
    expect(lines).toContain(t('roundtrip.elapsed', { seconds: '2.3' }));
    expect(lines).toContain(t('roundtrip.maxRss', { megabytes: 300 }));
    expect(lines).toContain(t('roundtrip.resultMismatch'));
    expectHumanLines(text, result);
  });

  it('UT-182 補 core へ渡す options と、警告・進捗は標準エラーへ(-o・--work-dir の省略)', async () => {
    vi.mocked(core.roundtrip).mockImplementationOnce(async (o: RoundtripOptions) => {
      o.onProgress?.({ phase: 'write', done: 1, total: 2, entry: 'a' });
      o.onWarning?.({ code: 'DUPLICATE_ENTRY_NAME', params: { entry: 'dup' } });
      return fakeResult();
    });
    const { context, stdout, stderr } = newContext(true);
    const code = await roundtripCommand('/in.bundle', { json: false, recompress: true, jobs: 3, force: true }, context);
    expect(code).toBe(0);
    const passed = vi.mocked(core.roundtrip).mock.calls[0]![0];
    expect(passed).toMatchObject({ input: '/in.bundle', jobs: 3, force: true, recompress: true, signal: context.signal });
    expect('output' in passed).toBe(false);
    expect('workDir' in passed).toBe(false);
    expect(stderr.text).toContain(`${t('warning.DUPLICATE_ENTRY_NAME', { entry: 'dup' })}\n`);
    expect(stderr.text).toContain(t('progress.line', { phase: t('progress.write'), done: 1, total: 2, entry: 'a' }));
    // 警告の前に進捗の行を消している(警告の行は \r の上書きに混ざらない)。
    expect(stderr.text).toMatch(/\r +\r警告/);
    expect(stdout.text).toContain(t('roundtrip.resultMatch'));
  });

  it('UT-182 補 core の例外はそのまま投げ、標準出力に何も書かない', async () => {
    const error = new core.BundleEditorError(core.ERROR_CODES.INTERNAL, { message: 'x' });
    vi.mocked(core.roundtrip).mockRejectedValueOnce(error);
    const { context, stdout } = newContext(true);
    await expect(roundtripCommand('/in.bundle', options(undefined, true), context)).rejects.toBe(error);
    expect(stdout.text).toBe('');
  });
});
