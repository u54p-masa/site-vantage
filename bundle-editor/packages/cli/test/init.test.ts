// init と export のコマンド(詳細設計 §3.5・§3.6・§5.6。test-unit/cli.yml の UT-183)。
// 本物の core と合成 bundle M を試験ごとの一時フォルダに置いて呼ぶ。期待する文言は t() で引く。
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BundleEditorError, ERROR_CODES } from '@bundle-editor/core';
import { makeBundleM, makeTempDir, type TempDir } from '../../core/test/synth/index.ts';
import { exportCommand, renderExport } from '../src/commands/export.ts';
import { initCommand } from '../src/commands/init.ts';
import { t } from '../src/i18n/t.ts';
import type { CliIO, CommandContext, OutputSink } from '../src/output/json.ts';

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

  it('UT-183 b. init の後に export(bundle の指定なし)は out.bundle を作り、完了の文言を出して 0', async () => {
    await init();
    const out = join(dir.path, 'out.bundle');
    const { context, stdout } = newContext();
    const code = await exportCommand(undefined, exportOptions(out, false), context);
    expect(code).toBe(0);
    expect(existsSync(out)).toBe(true);
    expect(stdout.text.split('\n')[0]).toBe(t('export.done', { path: out, size: statSync(out).size.toLocaleString('en-US') }));
  });

  it('UT-183 c. export --json(出力先は別名)は JSON 1 つで §3.6 の形を持つ', async () => {
    await init();
    const out = join(dir.path, 'out-json.bundle');
    const { context, stdout } = newContext();
    const code = await exportCommand(undefined, exportOptions(out, true), context);
    expect(code).toBe(0);
    const value = JSON.parse(stdout.text) as Record<string, unknown>;
    expect(stdout.text.endsWith('}\n')).toBe(true);
    expect(Object.keys(value).sort()).toEqual(['command', 'elapsedMs', 'input', 'kinds', 'output', 'project', 'warnings'].sort());
    expect(value['command']).toBe('export');
    expect(value['output']).toEqual({ path: out, size: statSync(out).size });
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

  it('UT-183 補 export の完了の表示は件数と所要時間の行を持つ', () => {
    const text = renderExport({
      command: 'export',
      input: { path: '/in', size: 1, entries: 2 },
      project: '/p.mask.json',
      output: { path: '/out', size: 1234 },
      kinds: { copied: 1, nvr: 2, octree: 3, ply: 4 },
      elapsedMs: 1500,
      warnings: [],
    });
    expect(text).toBe(
      [
        t('export.done', { path: '/out', size: '1,234' }),
        t('export.kinds', { copied: 1, nvr: 2, octree: 3, ply: 4 }),
        t('export.elapsed', { seconds: '1.5' }),
        '',
      ].join('\n'),
    );
  });

  it('UT-183 補 init の失敗は BundleEditorError のまま投げる(表示は main.ts)', async () => {
    const { context, stdout } = newContext();
    const error = await initCommand(join(dir.path, 'none.bundle'), { force: false }, context).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BundleEditorError);
    expect((error as BundleEditorError).code).toBe(ERROR_CODES.INPUT_NOT_FOUND);
    expect(stdout.text).toBe('');
  });
});
