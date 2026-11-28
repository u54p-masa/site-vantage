// inspect のコマンド(詳細設計 §3.5・§3.6・§4.11。test-unit/cli.yml の UT-180・UT-181)。
// 本物の core と合成 bundle(core の makeBundle)を試験ごとの一時フォルダに置いて呼ぶ。期待する文言は t() で引く。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inspectBundle, type BundleWarning } from '@bundle-editor/core';
import { makeBundle, makeTempDir, type MakeBundleOptions, type TempDir } from '../../core/test/synth/index.ts';
import { t } from '../src/i18n/t.ts';
import { inspectCommand, renderInspect } from '../src/commands/inspect.ts';
import type { CliIO, OutputSink } from '../src/output/json.ts';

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

const newIO = (): { io: CliIO; stdout: Collector; stderr: Collector } => {
  const stdout = new Collector();
  const stderr = new Collector();
  return { io: { stdout, stderr }, stdout, stderr };
};

/** b: ds-b のパノラマ 00002 の表示の可否を欠いた変種(VISIBILITY_MISSING が出る)。 */
const visibilityMissing: MakeBundleOptions = {
  datasets: [
    { folder: 'ds-a', panoramas: [{ name: '00000' }, { name: '00001' }, { name: '00002' }] },
    { folder: 'ds-b', panoramas: [{ name: '00000' }, { name: '00001', hidden: true }, { name: '00002', hidden: 'absent' }] },
  ],
};

let dir: TempDir;
beforeEach(async () => {
  dir = await makeTempDir('be-cli-inspect-');
});
afterEach(async () => {
  await dir.dispose();
});

const run = async (options: MakeBundleOptions, json: boolean) => {
  const path = await dir.write('site.bundle', makeBundle(options).bytes);
  const { io, stdout, stderr } = newIO();
  const code = await inspectCommand(path, { json }, { io, signal: new AbortController().signal });
  return { path, code, stdout: stdout.text, stderr: stderr.text };
};

describe('UT-180 inspect は結果の表を標準出力へ、警告を標準エラーへ出して 0 で終わる', () => {
  it('UT-180 a. UT-30 の bundle: 0・サイト名・serial・データセットごとの行・合計、標準エラーは空', async () => {
    const { path, code, stdout, stderr } = await run({}, false);
    expect(code).toBe(0);
    expect(stderr).toBe('');
    const lines = stdout.split('\n');
    expect(lines).toContain(t('inspect.site', { name: 'S' }));
    expect(lines).toContain(t('inspect.serial', { serial: '123' }));
    const result = await inspectBundle(path);
    expect(lines).toContain(
      t('inspect.file', { path, size: result.file.size.toLocaleString('en-US'), entries: result.file.entries }),
    );
    expect(stdout).toContain(t('inspect.colFolder'));
    // データセットごとの行: フォルダ名・パノラマ数・hidden の数・点数・PLY の頂点数(列は空白 2 つ以上で区切る)。
    for (const d of result.datasets) {
      const row = lines.find((l) => l.startsWith(`${d.folder} `));
      expect(row, d.folder).toBeDefined();
      const cells = row!.split(/ {2,}/);
      expect(cells[0]).toBe(d.folder);
      expect(cells.slice(5)).toEqual([
        String(d.panoramaCount),
        String(d.hiddenCount),
        d.points === null ? t('inspect.none') : d.points.toLocaleString('en-US'),
        d.plyVertices === null ? t('inspect.none') : d.plyVertices.toLocaleString('en-US'),
      ]);
    }
    expect(result.datasets.map((d) => d.hiddenCount)).toEqual([0, 1]);
    expect(lines).toContain(
      t('inspect.totals', {
        datasets: 2,
        panoramas: 6,
        points: result.totals.points.toLocaleString('en-US'),
      }),
    );
  });

  it('UT-180 b. VISIBILITY_MISSING の変種: 0・警告は標準エラーにだけ出る', async () => {
    const { path, code, stdout, stderr } = await run(visibilityMissing, false);
    expect(code).toBe(0);
    const warnings: BundleWarning[] = [];
    await inspectBundle(path, { onWarning: (w) => warnings.push(w) });
    expect(warnings.map((w) => w.code)).toEqual(['VISIBILITY_MISSING']);
    const expected = t('warning.VISIBILITY_MISSING', warnings[0]!.params);
    expect(stderr).toBe(`${expected}\n`);
    expect(stdout).not.toContain(expected);
    expect(stdout).toContain(t('inspect.site', { name: 'S' }));
  });

  it('UT-180 補 パノラマの型の表示名・機種と点群・PLY の無いデータセットは「なし」', () => {
    const base = { datasetId: 'x', name: 'n', panoramaCount: 0, hiddenCount: 0, panoramas: [] };
    const text = renderInspect({
      command: 'inspect',
      file: { path: '/p', size: 1234567, entries: 3 },
      site: { name: 'S', serial: '1' },
      datasets: [
        { ...base, folder: 'f1', device: null, panoramaFormat: null, points: null, plyVertices: null },
        { ...base, folder: 'f2', device: 'd', panoramaFormat: 'equirect', points: 1, plyVertices: 2 },
        { ...base, folder: 'f3', device: 'd', panoramaFormat: 'cubemap', points: 1, plyVertices: 2 },
        { ...base, folder: 'f4', device: 'd', panoramaFormat: 'other', points: 1, plyVertices: 2 },
      ],
      totals: { datasets: 4, panoramas: 0, points: 3 },
      warnings: [],
    });
    const cells = (folder: string): string[] => text.split('\n').find((l) => l.startsWith(`${folder} `))!.split(/ {2,}/);
    expect(cells('f1')[3]).toBe(t('inspect.none'));
    expect(cells('f1')[4]).toBe(t('inspect.formatDefault'));
    expect(cells('f1').slice(7)).toEqual([t('inspect.none'), t('inspect.none')]);
    expect(cells('f2')[4]).toBe(t('inspect.formatEquirect'));
    expect(cells('f3')[4]).toBe(t('inspect.formatCubemap'));
    expect(cells('f4')[4]).toBe('other');
    expect(text).toContain(t('inspect.file', { path: '/p', size: '1,234,567', entries: 3 }));
  });
});

describe('UT-181 inspect --json は標準出力に JSON 1 つだけを出し、§3.6 の形を持つ', () => {
  it('UT-181 b の変種を --json: JSON 1 つ・inspectBundle の結果と同じ・警告は標準エラーにも出る', async () => {
    const { path, code, stdout, stderr } = await run(visibilityMissing, true);
    expect(code).toBe(0);
    expect(stdout.endsWith('}\n')).toBe(true);
    const value: unknown = JSON.parse(stdout);
    expect(JSON.stringify(value, null, 2)).toBe(stdout.slice(0, -1));
    const expected = await inspectBundle(path);
    expect(value).toEqual(JSON.parse(JSON.stringify(expected)));
    expect(Object.keys(value as object)).toEqual(['command', 'file', 'site', 'datasets', 'totals', 'warnings']);
    expect((value as { command: string }).command).toBe('inspect');
    expect(stderr).toBe(`${t('warning.VISIBILITY_MISSING', expected.warnings[0]!.params)}\n`);
  });
});
