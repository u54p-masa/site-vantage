// CLI の NVD(詳細設計 §3.21.1・§4.75.3。test-unit/nvd.yml の UT-1979〜UT-1983)。main に引数を渡し、本物の core と合成 NVD(makeNvd)で流す。
import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ExportResult } from '@bundle-editor/core';
import { makeBundle, makeBundleM, makeNvd, makeTempDir, NVD_UUID, type SynthBundle, type TempDir } from '../../core/test/synth/index.ts';
import { renderExport } from '../src/commands/export.ts';
import { t } from '../src/i18n/t.ts';
import { main } from '../src/main.ts';
import type { OutputSink } from '../src/output/json.ts';

class Collector implements OutputSink {
  text = '';
  readonly isTTY = false;
  write(text: string): boolean {
    this.text += text;
    return true;
  }
}

const NOTE = 'qualitymap.png などの上面の図は元のまま写しました。切り取った物の形が残っていることがあります';

async function run(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const stdout = new Collector();
  const stderr = new Collector();
  const code = await main(args, { stdout, stderr });
  return { code, stdout: stdout.text, stderr: stderr.text };
}

let dir: TempDir;
beforeEach(async () => {
  dir = await makeTempDir('be-cli-nvd-');
});
afterEach(async () => {
  await dir.dispose();
});

/** 入力を置いて init でプロジェクトを作り、export を流す(追加の引数は末尾へ)。 */
async function exportOf(synth: SynthBundle, inputName: string, outputName: string, ...extra: string[]) {
  const input = await dir.write(inputName, synth.bytes);
  const project = join(dir.path, 'p.mask.json');
  expect((await run('init', input, '-o', project)).code).toBe(0);
  return run('export', input, '--project', project, '-o', join(dir.path, outputName), ...extra);
}

describe('UT-1979 renderExport はレポートにコードがあるときだけ最大メモリの行の後に注記を 1 行足す', () => {
  const result = (warnings: ExportResult['report']['warnings']): ExportResult =>
    ({
      report: {
        output: { fileName: 'out.nvd', size: 1 },
        elapsedMs: 1000,
        panoramas: [],
        pointClouds: [],
        volumes: [],
        masks2d: [],
        warnings,
      },
      reportPath: '/t/out.report.json',
      maxRssBytes: 1_048_576,
    }) as unknown as ExportResult;

  it('UT-1979 1・2', () => {
    const a = renderExport(result([{ code: 'NVD_TOP_IMAGES_COPIED', params: {} }])).trimEnd().split('\n');
    const b = renderExport(result([])).trimEnd().split('\n');
    expect(a.at(-1)).toBe(t('warning.NVD_TOP_IMAGES_COPIED'));
    expect(a.at(-2)).toBe(t('export.maxRss', { megabytes: '1' }));
    expect(a.filter((l) => l === NOTE)).toHaveLength(1);
    expect(a.slice(0, -1)).toEqual(b);
  });
});

describe('UT-1980 CLI の export に NVD を渡すと終了コード 0 で完了の表示の末尾だけに注記を出し、標準エラーの警告と --progress-json の warning には出さない', () => {
  it('UT-1980 1. a export', async () => {
    const { code, stdout, stderr } = await exportOf(makeNvd(), 'in.nvd', 'out.nvd');
    expect(code).toBe(0);
    expect(stdout.trimEnd().split('\n').at(-1)).toBe(NOTE);
    expect(stderr).not.toContain(NOTE);
  });

  it('UT-1980 2. b export --json', async () => {
    const { code, stdout } = await exportOf(makeNvd(), 'in.nvd', 'out.nvd', '--json');
    expect(code).toBe(0);
    expect((JSON.parse(stdout) as { warnings: unknown }).warnings).toEqual([{ code: 'NVD_TOP_IMAGES_COPIED', params: {} }]);
  });

  it('UT-1980 3. c --progress-json の warning の行に無い', async () => {
    const { code, stderr } = await exportOf(makeNvd(), 'in.nvd', 'out.nvd', '--progress-json');
    expect(code).toBe(0);
    const rows = stderr.split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(rows.length).toBeGreaterThan(0);
    expect(stderr).not.toContain('NVD_TOP_IMAGES_COPIED');
    expect(stderr).not.toContain(NOTE);
  });

  it('UT-1980 4. d bundle の出力に文言が無い', async () => {
    const { code, stdout } = await exportOf(makeBundleM(), 'in.bundle', 'out.bundle');
    expect(code).toBe(0);
    expect(stdout).not.toContain(NOTE);
  });
});

describe('UT-1981 CLI の inspect・roundtrip・init は NVD を受け、--json の形は bundle と同じキーの集合', () => {
  const keysOf = (stdout: string): string[] => Object.keys(JSON.parse(stdout) as object).sort();

  it('UT-1981 1. a inspect --json', async () => {
    const nvd = await run('inspect', await dir.write('x.nvd', makeNvd().bytes), '--json');
    const bundle = await run('inspect', await dir.write('x.bundle', makeBundle().bytes), '--json');
    expect([nvd.code, bundle.code]).toEqual([0, 0]);
    expect(keysOf(nvd.stdout)).toEqual(keysOf(bundle.stdout));
    expect((JSON.parse(nvd.stdout) as { datasets: { panoramaFormat: string }[] }).datasets[0]!.panoramaFormat).toBe('equirectangular');
  });

  it('UT-1981 1. b roundtrip --json', async () => {
    const nvd = await run('roundtrip', await dir.write('x.nvd', makeNvd().bytes), '--json');
    const bundle = await run('roundtrip', await dir.write('x.bundle', makeBundle().bytes), '--json');
    expect([nvd.code, bundle.code]).toEqual([0, 0]);
    expect(keysOf(nvd.stdout)).toEqual(keysOf(bundle.stdout));
  });

  it('UT-1981 2. c init は隣に x.mask.json を作る', async () => {
    const { code } = await run('init', await dir.write('x.nvd', makeNvd().bytes));
    expect(code).toBe(0);
    const project = JSON.parse(await fsp.readFile(join(dir.path, 'x.mask.json'), 'utf8')) as { source: { serial: string } };
    expect(project.source.serial).toBe(NVD_UUID);
  });
});

describe('UT-1982 export で入力を省くと NVD もプロジェクトが記録したファイル名で探す', () => {
  it('UT-1982', async () => {
    const input = await dir.write('x.nvd', makeNvd().bytes);
    expect((await run('init', input)).code).toBe(0);
    const output = join(dir.path, 'x_masked.nvd');
    const { code } = await run('export', '--project', join(dir.path, 'x.mask.json'), '-o', output);
    expect(code).toBe(0);
    expect((await fsp.stat(output)).isFile()).toBe(true);
    expect((await fsp.stat(join(dir.path, 'x_masked.report.json'))).isFile()).toBe(true);
  });
});

describe('UT-1983 CLI の辞書: 注記の文言は接頭の警告の語を持たず、引数の説明は bundle か NVD を指す', () => {
  it('UT-1983 1・2', () => {
    expect(t('warning.NVD_TOP_IMAGES_COPIED')).toBe(NOTE);
    expect(t('warning.NVD_TOP_IMAGES_COPIED').startsWith('警告:')).toBe(false);
    for (const key of ['cli.argBundle', 'cli.argExportBundle', 'cli.optExportOutput']) expect(t(key)).toContain('NVD');
  });
});
