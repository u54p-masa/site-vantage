// --json の標準出力(詳細設計 §3.5・§3.6。test-unit/cli.yml の UT-190)。
// 本物の core と、同名のエントリを足した合成 bundle M の変種(duplicateEntry: true)で roundtrip --json を回す。
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeBundleM, makeTempDir, type TempDir } from '../../core/test/synth/index.ts';
import { roundtripCommand } from '../src/commands/roundtrip.ts';
import { t } from '../src/i18n/t.ts';
import { writeJson, writeWarning, type CliIO, type OutputSink } from '../src/output/json.ts';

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

let dir: TempDir;
beforeEach(async () => {
  dir = await makeTempDir('be-cli-json-');
});
afterEach(async () => {
  await dir.dispose();
});

describe('UT-190 --json のときは警告や進捗があっても標準出力は JSON 1 つだけ', () => {
  it('UT-190 標準エラーが端末・同名のエントリの変種を roundtrip --json: 標準出力は JSON 1 つ、警告と進捗は標準エラーだけ', async () => {
    const input = await dir.write('in.bundle', makeBundleM({ duplicateEntry: true }).bytes);
    const stdout = new Collector(true);
    const stderr = new Collector(true);
    const io: CliIO = { stdout, stderr };
    const code = await roundtripCommand(
      input,
      { output: join(dir.path, 'out.bundle'), json: true, recompress: false, jobs: 1, force: false, workDir: dir.path },
      { io, signal: new AbortController().signal },
    );
    expect(code).toBe(0);
    expect(stdout.text.endsWith('}\n')).toBe(true);
    const value = JSON.parse(stdout.text) as { command: string };
    expect(value.command).toBe('roundtrip');
    expect(JSON.stringify(value, null, 2)).toBe(stdout.text.slice(0, -1));
    const warning = t('warning.DUPLICATE_ENTRY_NAME', { entry: 'extra/dup.txt' });
    expect(stderr.text).toContain(warning);
    expect(stderr.text).toMatch(/\r/);
    expect(stdout.text).not.toContain(warning);
    expect(stdout.text).not.toMatch(/\r/);
  });

  it('UT-190 補 writeJson は JSON 1 つと改行 1 つ、writeWarning は辞書の文言 1 行', () => {
    const out = new Collector();
    writeJson(out, {
      command: 'inspect',
      file: { path: '/p', size: 1, entries: 1 },
      site: { name: 'S', serial: '1' },
      datasets: [],
      totals: { datasets: 0, panoramas: 0, points: 0 },
      warnings: [],
    });
    expect(out.text.match(/\n/g)?.length).toBe(out.text.split('\n').length - 1);
    expect(JSON.parse(out.text)).toMatchObject({ command: 'inspect' });
    expect(out.text.endsWith('}\n')).toBe(true);
    const err = new Collector();
    writeWarning(err, { code: 'NVR_NOT_LISTED', params: { entry: 'a/pano/9.nvr' } });
    expect(err.text).toBe(`${t('warning.NVR_NOT_LISTED', { entry: 'a/pano/9.nvr' })}\n`);
  });
});
