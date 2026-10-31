// export の --progress-json の行(詳細設計 §3.5.1・§4.11。test-unit/cli-edit.yml の UT-640〜UT-642、test-unit/cli.yml の UT-901)。
// main に引数の列を渡し、標準出力・標準エラーの受け手を差し替えて行を見る。UT-640・UT-642 b は core の exportBundle を差し替え、
// UT-641・UT-642 a・c は本物の exportBundle を合成 bundle M で通す。
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as core from '@bundle-editor/core';
import type { ExportOptions, ExportResult, ProgressEvent } from '@bundle-editor/core';
import { makeBundleM, makeTempDir, type TempDir } from '../../core/test/synth/index.ts';
import { t } from '../src/i18n/t.ts';
import { main } from '../src/main.ts';
import type { OutputSink } from '../src/output/json.ts';

vi.mock('@bundle-editor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof core>();
  return { ...actual, exportBundle: vi.fn(actual.exportBundle) };
});

const exportMock = vi.mocked(core.exportBundle);

class Collector implements OutputSink {
  text = '';
  readonly isTTY: boolean;
  /** 書くたびに呼ぶ(行を受けた時点の観察)。 */
  onWrite: ((text: string) => void) | null = null;
  constructor(isTTY = false) {
    this.isTTY = isTTY;
  }
  write(text: string): boolean {
    this.text += text;
    this.onWrite?.(text);
    return true;
  }
}

const linesOf = (text: string): string[] => text.split('\n').filter((l) => l !== '');
const jsonLinesOf = (text: string): Record<string, unknown>[] => linesOf(text).map((l) => JSON.parse(l) as Record<string, unknown>);

let dir: TempDir;
beforeEach(async () => {
  dir = await makeTempDir('be-cli-progress-json-');
  const actual = await vi.importActual<typeof core>('@bundle-editor/core');
  exportMock.mockReset();
  exportMock.mockImplementation(actual.exportBundle);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await dir.dispose();
});

/** 合成 bundle M と、マスクの無いプロジェクト(init で作る)を置く。 */
async function placeInput(): Promise<{ input: string; project: string }> {
  const input = await dir.write('in.bundle', makeBundleM().bytes);
  const project = join(dir.path, 'in.mask.json');
  const init = await main(['init', input, '-o', project], { stdout: new Collector(), stderr: new Collector() });
  expect(init).toBe(0);
  return { input, project };
}

const fakeReport = { command: 'export', elapsedMs: 1500, volumes: [] } as unknown as ExportResult['report'];

describe('UT-640 --progress-json は標準エラーに progress・warning・renamed・result を 1 行 1 JSON で間引かずに出し、人が読む文言を出さず、標準出力は --json のまま', () => {
  it('UT-640 a・b', async () => {
    const events: ProgressEvent[] = Array.from({ length: 250 }, (_, i) => ({ phase: 'write', done: i + 1, total: 250, entry: `e${i}` }));
    const warnings: core.BundleWarning[] = [
      { code: core.WARNING_CODES.VOLUME_NOT_VISIBLE, params: { id: 'v1', name: 'ボリューム 1' } },
      { code: core.WARNING_CODES.MASK2D_NOT_VISIBLE, params: { id: 'm1' } },
    ];
    const committed = [
      { kind: 'bundle' as const, path: join(dir.path, 'out.bundle') },
      { kind: 'report' as const, path: join(dir.path, 'out.report.json') },
    ];
    exportMock.mockImplementation(async (o: ExportOptions) => {
      for (const e of events) o.onProgress?.(e);
      for (const w of warnings) o.onWarning?.(w);
      for (const c of committed) o.onCommitted?.(c);
      return { report: fakeReport, reportPath: committed[1]!.path, maxRssBytes: 104_857_600 } as unknown as ExportResult;
    });
    const run = async (argv: readonly string[]) => {
      const stdout = new Collector();
      const stderr = new Collector(true);
      const code = await main(argv, { stdout, stderr });
      return { code, stdout: stdout.text, stderr: stderr.text };
    };
    const base = ['export', 'in.bundle', '--project', 'p.mask.json', '-o', 'out.bundle', '--json'];
    const a = await run([...base, '--progress-json']);
    const b = await run(base);

    expect(a.code).toBe(0);
    const lines = jsonLinesOf(a.stderr);
    expect(lines.map((l) => l['t'])).toEqual([
      ...Array<string>(250).fill('progress'),
      'warning',
      'warning',
      'renamed',
      'renamed',
      'result',
    ]);
    lines.slice(0, 250).forEach((line, i) => {
      const { t: kind, ...rest } = line;
      expect(kind).toBe('progress');
      expect(rest).toEqual(events[i]);
    });
    expect(lines.slice(250, 252)).toEqual(warnings.map((w) => ({ t: 'warning', code: w.code, params: w.params })));
    expect(lines.slice(252, 254)).toEqual(committed.map((c) => ({ t: 'renamed', kind: c.kind, path: c.path })));
    const result = lines[254]!;
    expect(typeof result['maxRssBytes']).toBe('number');
    expect(typeof result['elapsedMs']).toBe('number');
    expect(result).toEqual({ t: 'result', maxRssBytes: 104_857_600, elapsedMs: 1500 });
    // 人が読む文言(警告)は出さない。
    for (const w of warnings) expect(a.stderr).not.toContain(t(`warning.${w.code}`, w.params));

    // 2. 標準出力は --progress-json の有無で同じ(レポートと同じ JSON 1 つ)。
    expect(a.stdout).toBe(b.stdout);
    expect(JSON.parse(a.stdout)).toEqual(fakeReport);

    // 3. 付けないときは JSON の行が無く、警告の文言が出る。
    expect(b.code).toBe(0);
    for (const line of linesOf(b.stderr)) expect(line.startsWith('{')).toBe(false);
    for (const w of warnings) expect(b.stderr).toContain(t(`warning.${w.code}`, w.params));
  });
});

describe('UT-641 renamed の行は改名の後に出し、行を書いた時点でそのパスに出力が在る', () => {
  it('UT-641 合成 bundle M・マスクの無いプロジェクトで本物の exportBundle', async () => {
    const { input, project } = await placeInput();
    const out = join(dir.path, 'out.bundle');
    const stdout = new Collector();
    const stderr = new Collector();
    const seen: { kind: unknown; path: unknown; exists: boolean; partials: string[] }[] = [];
    stderr.onWrite = (text) => {
      for (const line of jsonLinesOf(text)) {
        if (line['t'] !== 'renamed') continue;
        seen.push({
          kind: line['kind'],
          path: line['path'],
          exists: existsSync(line['path'] as string),
          partials: readdirSync(dir.path).filter((f) => f.endsWith('.partial')),
        });
      }
    };
    const code = await main(['export', input, '--project', project, '-o', out, '--json', '--progress-json'], { stdout, stderr });
    expect(code).toBe(0);
    expect(seen.map((s) => [s.kind, s.path])).toEqual([
      ['bundle', out],
      ['report', join(dir.path, 'out.report.json')],
    ]);
    expect(seen.every((s) => s.exists)).toBe(true);
    expect(seen[1]!.partials).toEqual([]);
    const kinds = jsonLinesOf(stderr.text).map((l) => l['t']);
    expect(kinds.lastIndexOf('renamed')).toBeLessThan(kinds.indexOf('result'));
    expect(kinds.at(-1)).toBe('result');
  });
});

describe('UT-642 --progress-json で終了コード 2 のときは error の行を最後に 1 度出し、BundleEditorError 以外の例外は INTERNAL', () => {
  it('UT-642 a・c. 出力先が在る: --force なしは OUTPUT_EXISTS の error の行で 2、--force は error の行なしに 0', async () => {
    const { input, project } = await placeInput();
    const out = await dir.write('out.bundle', 'x');
    const stdout = new Collector();
    const stderr = new Collector();
    const code = await main(['export', input, '--project', project, '-o', out, '--json', '--progress-json'], { stdout, stderr });
    expect(code).toBe(2);
    const lines = jsonLinesOf(stderr.text);
    expect(lines.at(-1)).toMatchObject({ t: 'error', code: 'OUTPUT_EXISTS' });
    expect(lines.at(-1)!['params']).toEqual(expect.any(Object));
    expect(lines.filter((l) => l['t'] === 'error')).toHaveLength(1);
    expect(stderr.text).not.toContain(t('error.OUTPUT_EXISTS', { path: out }));
    expect(stdout.text).toBe('');

    const forced = new Collector();
    const forcedOut = new Collector();
    expect(await main(['export', input, '--project', project, '-o', out, '--json', '--progress-json', '--force'], { stdout: forcedOut, stderr: forced })).toBe(0);
    expect(jsonLinesOf(forced.text).some((l) => l['t'] === 'error')).toBe(false);
  });

  it('UT-642 b. BundleEditorError でない例外は error { code: INTERNAL } で 2', async () => {
    exportMock.mockRejectedValueOnce(new TypeError('boom'));
    const stderr = new Collector();
    const code = await main(['export', 'in.bundle', '--project', 'p.mask.json', '-o', 'out.bundle', '--json', '--progress-json'], {
      stdout: new Collector(),
      stderr,
    });
    expect(code).toBe(2);
    const lines = jsonLinesOf(stderr.text);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ t: 'error', code: 'INTERNAL' });
  });
});

describe('UT-901 VOXEL_LIMIT は辞書の文言に params を差し込んで 2 で終わり、--progress-json では error の行になり、段階名 aggregate は「色の集計」', () => {
  const params = { id: 'V1', name: '柱1', limit: 2000000, strengthCm: 2 };
  const throwing = async (options: ExportOptions): Promise<ExportResult> => {
    options.onProgress?.({ phase: 'aggregate', done: 1, total: 4, entry: 'd0/cloud/octree.bin' });
    throw new core.BundleEditorError(core.ERROR_CODES.VOXEL_LIMIT, params);
  };

  it('UT-901 1. a は 2 で、標準エラーに辞書の文言(柱1 と 2 cm)があり、標準出力は空', async () => {
    exportMock.mockImplementationOnce(throwing);
    const stdout = new Collector();
    const stderr = new Collector();
    const code = await main(['export', 'in.bundle', '--project', 'p', '-o', 'out.bundle'], { stdout, stderr });
    expect(code).toBe(2);
    const message = t('error.VOXEL_LIMIT', params);
    expect(stderr.text).toContain(message);
    expect(message).toContain('柱1');
    expect(message).toContain('2 cm');
    expect(stdout.text).toBe('');
  });

  it('UT-901 2. b は 2 で、最後の行が error { code: VOXEL_LIMIT, params }', async () => {
    exportMock.mockImplementationOnce(throwing);
    const stderr = new Collector();
    const code = await main(['export', 'in.bundle', '--project', 'p', '-o', 'out.bundle', '--json', '--progress-json'], { stdout: new Collector(), stderr });
    expect(code).toBe(2);
    const last = jsonLinesOf(stderr.text).at(-1)!;
    expect(last['t']).toBe('error');
    expect(last['code']).toBe('VOXEL_LIMIT');
    expect(last['params']).toEqual(params);
  });

  it('UT-901 3. 段階名 aggregate は「色の集計」', () => {
    expect(t('progress.aggregate')).toBe('色の集計');
  });
});
