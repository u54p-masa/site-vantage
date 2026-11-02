// CLI の NVD(詳細設計 §3.21.1・§4.75.3)。main に引数を渡し、本物の core と合成 NVD(makeNvd)で流す。
import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeBundleM, makeNvd, makeTempDir, NVD_FOLDER, NVD_UUID, type SynthBundle, type TempDir } from '../../core/test/synth/index.ts';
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

describe('CLI の NVD', () => {
  it('辞書の注記は機能設計 §2.34.5 の文言で、接頭の「警告:」を付けない', () => {
    expect(t('warning.NVD_TOP_IMAGES_COPIED')).toBe(NOTE);
  });

  it('引数の説明は bundle か NVD を指す', () => {
    expect(t('cli.argBundle')).toBe('bundle か NVD のファイル');
    expect(t('cli.argExportBundle')).toBe('bundle か NVD のファイル(省けばプロジェクトファイルの隣から探す)');
    expect(t('cli.optExportOutput')).toBe('書き出す bundle か NVD');
  });

  it('inspect は NVD を開き、型の名前の元の値を出して標準エラーへ何も出さない', async () => {
    const input = await dir.write('in.nvd', makeNvd().bytes);
    const { code, stdout, stderr } = await run('inspect', input);
    expect(code).toBe(0);
    expect(stdout).toContain(t('inspect.site', { name: 'nvd-name' }));
    expect(stdout).toContain(t('inspect.serial', { serial: NVD_UUID }));
    expect(stdout).toContain(NVD_FOLDER);
    expect(stdout).toContain('equirectangular');
    expect(stderr).toBe('');
  });

  it('inspect --json の形は変わらない(kind を足さない)', async () => {
    const input = await dir.write('in.nvd', makeNvd().bytes);
    const json = JSON.parse((await run('inspect', input, '--json')).stdout) as Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual(['command', 'datasets', 'file', 'site', 'totals', 'warnings']);
    expect(json['site']).toEqual({ name: 'nvd-name', serial: NVD_UUID });
  });

  it('init は省けば <元の名前>.mask.json に書く', async () => {
    const input = await dir.write('site.nvd', makeNvd().bytes);
    expect((await run('init', input)).code).toBe(0);
    expect(JSON.parse(await fsp.readFile(join(dir.path, 'site.mask.json'), 'utf8')).source.serial).toBe(NVD_UUID);
  });

  it('roundtrip は元と一致して 0 を返す', async () => {
    const input = await dir.write('in.nvd', makeNvd().bytes);
    const { code, stdout } = await run('roundtrip', input, '-o', join(dir.path, 'rt.nvd'));
    expect(code).toBe(0);
    expect(stdout).toContain(t('roundtrip.resultMatch'));
  });

  it('export の完了の表示は最大メモリの行の後に注記を 1 行足し、標準エラーには出さず、0 を返す', async () => {
    const { code, stdout, stderr } = await exportOf(makeNvd(), 'in.nvd', 'out.nvd');
    expect(code).toBe(0);
    const lines = stdout.trimEnd().split('\n');
    expect(lines.at(-1)).toBe(NOTE);
    expect(lines.at(-2)).toMatch(/^最大メモリ/);
    expect(lines.filter((l) => l === NOTE)).toHaveLength(1);
    expect(stderr).not.toContain(NOTE);
    expect(lines).toContain(t('export.report', { path: join(dir.path, 'out.report.json') }));
  });

  it('export --json はレポートの warnings で読め、注記の文言は標準出力に足さない', async () => {
    const { code, stdout } = await exportOf(makeNvd(), 'in.nvd', 'out.nvd', '--json');
    expect(code).toBe(0);
    const report = JSON.parse(stdout) as { warnings: unknown };
    expect(report.warnings).toEqual([{ code: 'NVD_TOP_IMAGES_COPIED', params: {} }]);
    expect(stdout).not.toContain(NOTE);
  });

  it('--progress-json の warning の行に注記は出ない', async () => {
    const { code, stderr } = await exportOf(makeNvd(), 'in.nvd', 'out.nvd', '--progress-json');
    expect(code).toBe(0);
    const rows = stderr.split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { type?: string; code?: string });
    expect(rows.length).toBeGreaterThan(0);
    expect(stderr).not.toContain('NVD_TOP_IMAGES_COPIED');
  });

  it('bundle の export の完了の表示には注記を出さない', async () => {
    const { code, stdout } = await exportOf(makeBundleM(), 'in.bundle', 'out.bundle');
    expect(code).toBe(0);
    expect(stdout).not.toContain(NOTE);
    expect(stdout.trimEnd().split('\n').at(-1)).toMatch(/^最大メモリ/);
  });
});
