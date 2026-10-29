// init と export のコマンド(詳細設計 §3.5・§3.6・§3.7・§5.6。test-unit/cli.yml の UT-183・UT-191・UT-192)。
// 本物の core と合成 bundle M を試験ごとの一時フォルダに置いて呼ぶ。期待する文言は t() で引く。
// UT-192 だけは core の exportBundle を差し替える(既定は本物を呼ぶ vi.fn。vi.mock は巻き上げられるのでファイル全体に掛かる)。
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BundleEditorError, ERROR_CODES, exportBundle, type ExportOptions, type ExportResult } from '@bundle-editor/core';
import { makeBundleM, makeTempDir, type TempDir } from '../../core/test/synth/index.ts';
import { exportCommand, renderExport } from '../src/commands/export.ts';
import { initCommand } from '../src/commands/init.ts';
import { t } from '../src/i18n/t.ts';
import type { CliIO, CommandContext, OutputSink } from '../src/output/json.ts';

vi.mock('@bundle-editor/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@bundle-editor/core')>();
  return { ...original, exportBundle: vi.fn(original.exportBundle) };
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

const newContext = (): { context: CommandContext; stdout: Collector; stderr: Collector } => {
  const stdout = new Collector();
  const stderr = new Collector();
  const io: CliIO = { stdout, stderr };
  return { context: { io, signal: new AbortController().signal }, stdout, stderr };
};

let dir: TempDir;
let bundle: string;
beforeEach(async () => {
  dir = await makeTempDir('be-cli-init-');
  bundle = await dir.write('site.bundle', makeBundleM().bytes);
});
afterEach(async () => {
  await dir.dispose();
});

const init = async (): Promise<{ code: number; stdout: string; stderr: string; project: string }> => {
  const { context, stdout, stderr } = newContext();
  const code = await initCommand(bundle, { force: false }, context);
  return { code, stdout: stdout.text, stderr: stderr.text, project: join(dir.path, 'site.mask.json') };
};

const exportOptions = (output: string, json: boolean) => ({
  project: join(dir.path, 'site.mask.json'),
  output,
  json,
  jobs: 1,
  force: false,
  workDir: dir.path,
});

describe('UT-183 export と init は完了を表示して 0 で終わる', () => {
  it('UT-183 a. init(書き先の指定なし)は site.mask.json を作り、完了の文言と書き先のパスを出して 0', async () => {
    const { code, stdout, stderr, project } = await init();
    expect(code).toBe(0);
    expect(existsSync(project)).toBe(true);
    expect(stdout).toBe(`${t('init.done', { path: project })}\n`);
    expect(stderr).toBe('');
    const saved = JSON.parse(readFileSync(project, 'utf8')) as { source: { fileName: string; serial: string } };
    expect(saved.source).toMatchObject({ fileName: 'site.bundle', serial: '123' });
  });

  it('UT-183 補 init -o は指定の書き先に作り、既にあれば --force が無いと OUTPUT_EXISTS を投げる', async () => {
    const out = join(dir.path, 'other.mask.json');
    const first = newContext();
    expect(await initCommand(bundle, { output: out, force: false }, first.context)).toBe(0);
    expect(first.stdout.text).toBe(`${t('init.done', { path: out })}\n`);
    const second = newContext();
    await expect(initCommand(bundle, { output: out, force: false }, second.context)).rejects.toMatchObject({
      code: ERROR_CODES.OUTPUT_EXISTS,
    });
    await expect(initCommand(bundle, { output: out, force: true }, newContext().context)).resolves.toBe(0);
    expect(second.stdout.text).toBe('');
  });

  it('UT-183 b. init の後に export(bundle の指定なし)は out.bundle と out.report.json を作り、完了の文言を出して 0', async () => {
    await init();
    const out = join(dir.path, 'out.bundle');
    const { context, stdout } = newContext();
    const code = await exportCommand(undefined, exportOptions(out, false), context);
    expect(code).toBe(0);
    expect(existsSync(out)).toBe(true);
    expect(existsSync(join(dir.path, 'out.report.json'))).toBe(true);
    expect(stdout.text.split('\n')[0]).toBe(t('export.done', { path: 'out.bundle', size: statSync(out).size.toLocaleString('en-US') }));
    expect(stdout.text).toContain(t('export.report', { path: join(dir.path, 'out.report.json') }));
  });

  it('UT-183 c. export --json(出力先は別名)の標準出力全体が out-json.report.json の中身とバイト一致し、version が 1', async () => {
    await init();
    const out = join(dir.path, 'out-json.bundle');
    const { context, stdout } = newContext();
    const code = await exportCommand(undefined, exportOptions(out, true), context);
    expect(code).toBe(0);
    expect(stdout.text).toBe(readFileSync(join(dir.path, 'out-json.report.json'), 'utf8'));
    expect(stdout.text.endsWith('}\n')).toBe(true);
    expect((JSON.parse(stdout.text) as { version: number }).version).toBe(1);
  });

  it('UT-183 補 export の識別の大きさの違いは警告を標準エラーへ出して 0(--json でも標準出力は JSON だけ)', async () => {
    const { project } = await init();
    const saved = JSON.parse(readFileSync(project, 'utf8')) as { source: { size: number } };
    const actual = saved.source.size;
    saved.source.size = actual + 1;
    writeFileSync(project, JSON.stringify(saved));
    const out = join(dir.path, 'warn.bundle');
    const { context, stdout, stderr } = newContext();
    expect(await exportCommand(bundle, exportOptions(out, true), context)).toBe(0);
    expect(stderr.text).toBe(`${t('warning.PROJECT_SOURCE_SIZE_DIFFERS', { expected: actual + 1, actual })}\n`);
    const value = JSON.parse(stdout.text) as { warnings: { code: string }[] };
    expect(value.warnings.map((w) => w.code)).toEqual(['PROJECT_SOURCE_SIZE_DIFFERS']);
  });

  it('UT-183 補 init の失敗は BundleEditorError のまま投げる(表示は main.ts)', async () => {
    const { context, stdout } = newContext();
    const error = await initCommand(join(dir.path, 'none.bundle'), { force: false }, context).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BundleEditorError);
    expect((error as BundleEditorError).code).toBe(ERROR_CODES.INPUT_NOT_FOUND);
    expect(stdout.text).toBe('');
  });
});

/** UT-191 の手で組んだ結果。 */
function handResult(): ExportResult {
  const tile = (index: number, level: number) => ({ index, level, face: null, row: 0, col: 0 });
  const volume = { panoramas: 0, removedPoints: 0, paintedPoints: 0, removedPlyVertices: 0, paintedPlyVertices: 0 };
  return {
    report: {
      version: 1,
      source: { fileName: 'in.bundle', size: 1, serial: '123' },
      project: { fileName: 'p.mask.json', sha256: '0'.repeat(64) },
      output: { fileName: 'out.bundle', size: 1234 },
      settings: { panorama: { method: 'gaussian', strengthDeg: 0.5 }, pointCloud: { color: 'average' }, occlusion: { marginPx: 2, toleranceM: 0.1 } },
      startedAt: '2026-10-29T00:00:00.000Z',
      elapsedMs: 1500,
      panoramas: [
        { dataset: 'd0', index: 0, entry: 'd0/pano/00000.nvr', volumes: [], masks2d: [], tiles: [tile(0, 0), tile(96, 3), tile(97, 3)] },
        { dataset: 'd0', index: 1, entry: 'd0/pano/00001.nvr', volumes: [], masks2d: [], tiles: [tile(98, 3)] },
      ],
      pointClouds: [
        {
          dataset: 'd0',
          nodes: ['r', 'r0', 'r1'].map((name) => ({ name, pointsBefore: 5, pointsAfter: 4, paintedPoints: 0, keptOne: false })),
          ply: { verticesBefore: 10, verticesAfter: 7, paintedVertices: 2 },
        },
      ],
      volumes: [
        { ...volume, id: 'V1', name: '柱1', removedPoints: 1_234_567, removedPlyVertices: 3, color: null },
        { ...volume, id: 'V2', name: '柱2', paintedPoints: 5, paintedPlyVertices: 2, color: [1, 2, 3] },
      ],
      warnings: [],
    },
    reportPath: '/t/out.report.json',
    maxRssBytes: 104_857_600,
  };
}

describe('UT-191 export の表示は結果の report・reportPath・maxRssBytes から、変えたものの数・ボリュームの行・レポートのパス・所要時間・最大メモリを組む', () => {
  const lines = renderExport(handResult()).split('\n');

  it('UT-191 1. 変えたパノラマ 2・段 0 のタイル 1・段 3 のタイル 3・変えたノード 3・切り取った点 1,234,567・塗った点 5、PLY の変えた頂点は切り取り + 塗りの 5', () => {
    expect(lines.slice(0, 8)).toEqual([
      t('export.done', { path: 'out.bundle', size: '1,234' }),
      t('export.panoramas', { count: '2' }),
      t('export.tiles', { level: 0, count: '1' }),
      t('export.tiles', { level: 3, count: '3' }),
      t('export.nodes', { count: '3' }),
      t('export.removedPoints', { count: '1,234,567' }),
      t('export.paintedPoints', { count: '5' }),
      t('export.plyVertices', { count: '5' }),
    ]);
  });

  it('UT-191 2. ボリュームの行は V1・V2 の順で name が入り、V2 の色 (1, 2, 3)、V1 の色は無い値の表示 -(roundtrip と同じ)', () => {
    expect(lines[8]).toBe(t('export.volumes'));
    const rows = lines.slice(10, 12);
    expect(rows[0]?.startsWith('柱1')).toBe(true);
    expect(rows[1]?.startsWith('柱2')).toBe(true);
    expect(rows[0]?.trimEnd().endsWith(' -')).toBe(true);
    expect(rows[1]?.endsWith(t('export.color', { r: 1, g: 2, b: 3 }))).toBe(true);
    expect(t('export.none')).toBe('-');
  });

  it('UT-191 3. レポートのパス /t/out.report.json・所要時間 1.5 秒・最大メモリ 100 MB の行があり、export.kinds を引かない', () => {
    expect(lines.slice(-4)).toEqual([
      t('export.report', { path: '/t/out.report.json' }),
      t('export.elapsed', { seconds: '1.5' }),
      t('export.maxRss', { megabytes: '100' }),
      '',
    ]);
    expect(() => t('export.kinds')).toThrow();
  });
});

describe('UT-192 export は aggregate の進捗とマスクの警告 5 種を辞書の文言で標準エラーへ出す', () => {
  const WARNINGS = [
    { code: 'MASK2D_NVR_MISSING', params: { id: 'M1', dataset: 'd1', panorama: '00001', entry: 'd1/pano/00001.nvr' } },
    { code: 'VOLUME_NOT_VISIBLE', params: { id: 'V1', name: '柱1' } },
    { code: 'VOLUME_NO_POINTS', params: { id: 'V2', name: '柱2' } },
    { code: 'VOLUME_NO_POINTS_GRAY', params: { id: 'V3', name: '柱3' } },
    { code: 'MASK2D_NOT_VISIBLE', params: { id: 'M2' } },
  ] as const;

  it('UT-192 1・2. 標準エラーに aggregate の進捗の行と 5 件の警告の文言がこの順で 1 行ずつあり、標準出力に含まない。終了コード 0', async () => {
    vi.mocked(exportBundle).mockImplementationOnce(async (options: ExportOptions) => {
      options.onProgress?.({ phase: 'aggregate', done: 1, total: 3, entry: 'd0/cloud/octree.bin' });
      for (const w of WARNINGS) options.onWarning?.(w);
      return handResult();
    });
    const stdout = new Collector();
    const stderr = new Collector(true);
    const code = await exportCommand('in.bundle', exportOptions(join(dir.path, 'out.bundle'), false), {
      io: { stdout, stderr },
      signal: new AbortController().signal,
    });
    expect(code).toBe(0);
    const progressLine = t('progress.line', { phase: t('progress.aggregate'), done: 1, total: 3, entry: 'd0/cloud/octree.bin' });
    const lines = stderr.text.split(/[\r\n]/).map((l) => l.trim()).filter((l) => l !== '');
    expect(lines).toEqual([progressLine, ...WARNINGS.map((w) => t(`warning.${w.code}`, w.params))]);
    expect(stdout.text).not.toContain(progressLine);
    for (const w of WARNINGS) expect(stdout.text).not.toContain(t(`warning.${w.code}`, w.params));
    expect(stdout.text).toBe(renderExport(handResult()));
  });
});
