// init と export のコマンド(詳細設計 §3.5・§3.6・§3.7・§5.6。test-unit/cli.yml の UT-183・UT-191・UT-192・UT-900、test-unit/core-vertical-volume.yml の UT-1175)。
// 本物の core と合成 bundle M を試験ごとの一時フォルダに置いて呼ぶ。期待する文言は t() で引く。
// UT-192 だけは core の exportBundle を差し替える(既定は本物を呼ぶ vi.fn。vi.mock は巻き上げられるのでファイル全体に掛かる)。
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BundleEditorError, ERROR_CODES, exportBundle, type ExportOptions, type ExportResult } from '@bundle-editor/core';
import { makeBundleM, makeTempDir, prismVolume, type TempDir } from '../../core/test/synth/index.ts';
import { cloudProcessText, exportCommand, panoramaProcessText, renderExport } from '../src/commands/export.ts';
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

  it('UT-183 c. export --json(出力先は別名)の標準出力全体が out-json.report.json の中身とバイト一致し、version が 2', async () => {
    await init();
    const out = join(dir.path, 'out-json.bundle');
    const { context, stdout } = newContext();
    const code = await exportCommand(undefined, exportOptions(out, true), context);
    expect(code).toBe(0);
    expect(stdout.text).toBe(readFileSync(join(dir.path, 'out-json.report.json'), 'utf8'));
    expect(stdout.text.endsWith('}\n')).toBe(true);
    expect((JSON.parse(stdout.text) as { version: number }).version).toBe(3);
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
  const volume = { orientation: 'horizontal' as const, panoramas: 0, removedPoints: 0, paintedPoints: 0, removedPlyVertices: 0, paintedPlyVertices: 0 };
  return {
    report: {
      version: 3,
      source: { fileName: 'in.bundle', size: 1, serial: '123' },
      project: { fileName: 'p.mask.json', sha256: '0'.repeat(64) },
      output: { fileName: 'out.bundle', size: 1234 },
      settings: { occlusion: { marginPx: 2, toleranceM: 0.1 } },
      startedAt: '2026-10-29T00:00:00.000Z',
      elapsedMs: 1500,
      panoramas: [
        { dataset: 'd0', index: 0, entry: 'd0/pano/00000.nvr', volumes: [], masks2d: [], tiles: [tile(0, 0), tile(96, 3), tile(97, 3)], fills: [] },
        { dataset: 'd0', index: 1, entry: 'd0/pano/00001.nvr', volumes: [], masks2d: [], tiles: [tile(98, 3)], fills: [] },
      ],
      pointClouds: [
        {
          dataset: 'd0',
          nodes: ['r', 'r0', 'r1'].map((name) => ({ name, pointsBefore: 5, pointsAfter: 4, paintedPoints: 0, keptOne: false })),
          ply: { verticesBefore: 10, verticesAfter: 7, paintedVertices: 2 },
        },
      ],
      volumes: [
        {
          ...volume,
          id: 'V1',
          name: '柱1',
          panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
          pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
          removedPoints: 1_234_567,
          removedPlyVertices: 3,
          color: null,
        },
        {
          ...volume,
          id: 'V2',
          name: '柱2',
          panorama: { method: 'fill', strengthDeg: 2.5, fillColor: 'average' },
          pointCloud: { method: 'fill', strengthCm: 5, fillColor: '#010203' },
          paintedPoints: 5,
          paintedPlyVertices: 2,
          color: [1, 2, 3],
        },
        {
          ...volume,
          id: 'V3',
          name: '柱3',
          panorama: { method: 'none', strengthDeg: 1, fillColor: '#808080' },
          pointCloud: { method: 'blur', strengthCm: 12, fillColor: '#808080' },
          color: null,
        },
        {
          ...volume,
          id: 'V4',
          name: '柱4',
          panorama: { method: 'mosaic', strengthDeg: 0.5, fillColor: '#808080' },
          pointCloud: { method: 'mosaic', strengthCm: 30, fillColor: 'average' },
          color: null,
        },
      ],
      masks2d: [
        { id: 'M1', panorama: { method: 'gaussian', strengthDeg: 0.5, fillColor: '#808080' }, panoramas: 1 },
        { id: 'M2', panorama: { method: 'fill', strengthDeg: 1, fillColor: 'average' }, panoramas: 0 },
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

  it('UT-191 2. ボリュームの行は V1・V2・V3 の順で name が入り、V2 の色 (1, 2, 3)、V1・V3 の色は無い値の表示 -(roundtrip と同じ)', () => {
    expect(lines[8]).toBe(t('export.volumes'));
    const rows = lines.slice(10, 14);
    expect(rows[0]?.startsWith('柱1')).toBe(true);
    expect(rows[1]?.startsWith('柱2')).toBe(true);
    expect(rows[2]?.startsWith('柱3')).toBe(true);
    expect(rows[0]?.trimEnd().endsWith(' -')).toBe(true);
    expect(rows[2]?.trimEnd().endsWith(' -')).toBe(true);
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

describe('UT-1108 export の表示のボリュームの行は、パノラマへの処理と点群への処理の方式をアプリと同じ表示名で、値を添えて出す', () => {
  it('UT-1108 1. 処理の表記の表(8 通り)が完全一致する', () => {
    const pano = (method: 'gaussian' | 'mosaic' | 'fill' | 'none', strengthDeg: number, fillColor: string): string => panoramaProcessText({ method, strengthDeg, fillColor });
    const cloud = (method: 'cut' | 'blur' | 'mosaic' | 'fill', strengthCm: number, fillColor: string): string => cloudProcessText({ method, strengthCm, fillColor });
    expect([
      pano('gaussian', 1, '#808080'),
      pano('mosaic', 0.5, '#808080'),
      pano('fill', 2.5, '#010203'),
      pano('fill', 2.5, 'average'),
      pano('none', 1, '#808080'),
      cloud('cut', 5, '#808080'),
      cloud('blur', 12, '#808080'),
      cloud('mosaic', 30, 'average'),
      cloud('fill', 5, '#010203'),
      cloud('fill', 5, 'average'),
    ]).toEqual(['ぼかす 1.0°', 'モザイク 0.5°', 'べた塗り #010203', 'べた塗り 平均色', '無し', '切り取り', 'ぼかす 12 cm', 'モザイク 30 cm', 'べた塗り #010203', 'べた塗り 平均色']);
  });

  it('UT-1108 2. 見出しに 2 つの処理の列があり、V1〜V4 の行は名前・向きの後にパノラマ・点群の処理の表記をこの順で持つ', () => {
    const lines = renderExport(handResult()).split('\n');
    expect(lines[9]?.split(/ {2,}/).slice(0, 4)).toEqual([t('export.colName'), t('export.colOrientation'), t('export.colPanoramaProcess'), t('export.colCloudProcess')]);
    const cells = lines.slice(10, 14).map((l) => l.split(/ {2,}/).slice(0, 4));
    expect(cells).toEqual([
      ['柱1', '水平', 'ぼかす 1.0°', '切り取り'],
      ['柱2', '水平', 'べた塗り 平均色', 'べた塗り #010203'],
      ['柱3', '水平', '無し', 'ぼかす 12 cm'],
      ['柱4', '水平', 'モザイク 0.5°', 'モザイク 30 cm'],
    ]);
  });
});

describe('UT-1657 CLI の export は 2D マスクの表で id・処理・写ったパノラマの数を出し、2D マスクが無ければ表を出さない', () => {
  it('UT-1657 1. 表の行', () => {
    const lines = renderExport(handResult()).split('\n');
    const at = lines.indexOf(t('export.masks2d'));
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]?.split(/ {2,}/).map((x) => x.trim())).toEqual([t('export.colId'), t('export.colPanoramaProcess'), t('export.colPanoramas')]);
    expect(lines.slice(at + 2, at + 4).map((l) => l.split(/ {2,}/).map((x) => x.trim()))).toEqual([
      ['M1', 'ぼかす 0.5°', '1'],
      ['M2', 'べた塗り 平均色', '0'],
    ]);
  });

  it('UT-1657 2. 2D マスクが無ければ見出しも出さない', () => {
    const base = handResult();
    const lines = renderExport({ ...base, report: { ...base.report, masks2d: [] } }).split('\n');
    expect(lines).not.toContain(t('export.masks2d'));
  });
});

describe('UT-1175 CLI の export の表は名前の次に「向き」の列を持ち、水平・垂直を出す', () => {
  it('UT-1175 1・2. 見出しの列の並びと、水平の板・壁の掲示の向き', () => {
    const base = handResult();
    const [first, second] = base.report.volumes;
    const result: ExportResult = {
      ...base,
      report: {
        ...base.report,
        volumes: [
          { ...first!, name: '水平の板', orientation: 'horizontal' },
          { ...second!, name: '壁の掲示', orientation: 'vertical' },
        ],
      },
    };
    const lines = renderExport(result).split('\n');
    expect(lines[9]?.split(/ {2,}/).map((c) => c.trim())).toEqual(['名前', '向き', 'パノラマへの処理', '点群への処理', 'パノラマ', '切り取った点', '塗った点', 'PLY の変えた頂点', '色']);
    const rows = lines.slice(10, 12).map((l) => l.split(/ {2,}/).slice(0, 2));
    expect(rows).toEqual([
      ['水平の板', '水平'],
      ['壁の掲示', '垂直'],
    ]);
  });
});

describe('UT-192 export は aggregate の進捗とマスクの警告 6 種を辞書の文言で標準エラーへ出す', () => {
  const WARNINGS = [
    { code: 'PROJECT_LEGACY_MIGRATED', params: { volumes: 2, masks2d: 0 } },
    { code: 'MASK2D_NVR_MISSING', params: { id: 'M1', dataset: 'd1', panorama: '00001', entry: 'd1/pano/00001.nvr' } },
    { code: 'VOLUME_NOT_VISIBLE', params: { id: 'V1', name: '柱1' } },
    { code: 'VOLUME_NO_POINTS', params: { id: 'V2', name: '柱2' } },
    { code: 'VOLUME_NO_POINTS_GRAY', params: { id: 'V3', name: '柱3' } },
    { code: 'MASK2D_NOT_VISIBLE', params: { id: 'M2' } },
  ] as const;

  it('UT-192 1・2. 標準エラーに aggregate の進捗の行と 6 件の警告の文言がこの順で 1 行ずつあり、標準出力に含まない。終了コード 0', async () => {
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
    // 読み替えの警告には volumes の値が差し込まれる。
    expect(lines[1]).toContain('2');
    expect(lines[1]).not.toContain('{volumes}');
    expect(stdout.text).not.toContain(progressLine);
    for (const w of WARNINGS) expect(stdout.text).not.toContain(t(`warning.${w.code}`, w.params));
    expect(stdout.text).toBe(renderExport(handResult()));
  });
});

describe('UT-900 init は版 2・export {} で書き、版 1 のプロジェクトの export は読み替えの警告を出してプロジェクトファイルを書き換えず、版 2 のレポートを出す', () => {
  it('UT-900 1. a は version 2・export {} で、fillColor・strengthCm・"color": の文字列が無い', async () => {
    const a = await init();
    const text = readFileSync(a.project, 'utf8');
    expect((JSON.parse(text) as { version: unknown }).version).toBe(3);
    expect((JSON.parse(text) as { export: unknown }).export).toEqual({});
    for (const word of ['fillColor', 'strengthCm', '"color":']) expect(text).not.toContain(word);
  });

  /** init の後、点を含まない blurColor の柱と版 1 の export を書き、version を 1 にした p.mask.json。 */
  const legacyProject = async (): Promise<string> => {
    const a = await init();
    const value = JSON.parse(readFileSync(a.project, 'utf8')) as Record<string, unknown>;
    value['version'] = 1;
    value['volumes'] = [prismVolume('V1', [500, 501], [500, 501], [500, 501], { pointCloud: 'blurColor', panorama: 'none' })];
    value['export'] = { pointCloud: { color: 'average' } };
    const path = join(dir.path, 'p.mask.json');
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    return path;
  };

  it('UT-900 2. b は 0 で、標準エラーに読み替えの警告が 1 行、JSON は version 2・ボリュームの点群が fill・average、p.mask.json は変わらない', async () => {
    const project = await legacyProject();
    const before = readFileSync(project);
    const { context, stdout, stderr } = newContext();
    const code = await exportCommand(undefined, { ...exportOptions(join(dir.path, 'out.bundle'), true), project }, context);
    expect(code).toBe(0);
    const warning = t('warning.PROJECT_LEGACY_MIGRATED', { volumes: 1, masks2d: 0 });
    expect(stderr.text.split('\n').filter((l) => l === warning)).toHaveLength(1);
    const report = JSON.parse(stdout.text) as { version: number; settings: unknown; volumes: { pointCloud: unknown }[] };
    expect(report.version).toBe(3);
    expect(report.settings).toEqual({ occlusion: { marginPx: 2, toleranceM: 0.1 } });
    expect(report.volumes[0]?.pointCloud).toEqual({ method: 'fill', strengthCm: 5, fillColor: 'average' });
    expect(readFileSync(project).equals(before)).toBe(true);
  });

  it('UT-900 3. c(--progress-json)の読み替えの warning の行は 1 行だけ', async () => {
    const project = await legacyProject();
    const { context, stderr } = newContext();
    const code = await exportCommand(undefined, { ...exportOptions(join(dir.path, 'out2.bundle'), true), project, progressJson: true }, context);
    expect(code).toBe(0);
    const warnings = stderr.text
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l) as { t: string; code?: string })
      // 点の無いボリュームの VOLUME_NO_POINTS_GRAY も出るので、読み替えの警告の行だけを数える。
      .filter((l) => l.t === 'warning' && l.code === 'PROJECT_LEGACY_MIGRATED');
    expect(warnings).toEqual([{ t: 'warning', code: 'PROJECT_LEGACY_MIGRATED', params: { volumes: 1, masks2d: 0 } }]);
  });
});
