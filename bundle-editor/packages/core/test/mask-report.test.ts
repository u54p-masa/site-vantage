// 書き出しのレポート(詳細設計 §4.18・§3.6。単体試験仕様 test-unit/mask-export.yml の UT-300〜UT-303)。
// 合成 bundle K(in.bundle)とプロジェクト(p.mask.json)を試験ごとの一時フォルダに置き、exportBundle を pool: 'inline' で呼ぶ。
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import yauzl from 'yauzl';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BundleEditorError, ERROR_CODES } from '../src/errors.ts';
import { reportPathFor } from '../src/mask/report.ts';
import { NvrArchive } from '../src/nvr/nvr-archive.ts';
import { exportBundle, type ExportResult } from '../src/pipeline/pipeline.ts';
import { parseHierarchy } from '../src/potree/hierarchy.ts';
import { parsePotreeMetadata } from '../src/potree/potree-cloud.ts';
import {
  makeMaskBundle,
  makeMaskProject,
  makeTempDir,
  MASK_K_GRID,
  maskProjectText,
  maskSetK,
  prismVolume,
  type MaskBundle,
  type TempDir,
} from './synth/index.ts';

let dir: TempDir;
let workDir: string;
beforeEach(async () => {
  dir = await makeTempDir('be-mask-report-');
  workDir = join(dir.path, 'work');
  await mkdir(workDir);
});
afterEach(async () => {
  await dir.dispose();
});

let bundleK: Promise<MaskBundle> | null = null;
const K = (): Promise<MaskBundle> => (bundleK ??= makeMaskBundle());
/** 変えたものとバイト列の違いを突き合わせる UT-303 の変種(synth/mask.ts の MASK_K_GRID)。 */
let bundleGrid: Promise<MaskBundle> | null = null;
const KGrid = (): Promise<MaskBundle> => (bundleGrid ??= makeMaskBundle(MASK_K_GRID));

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** in.bundle と p.mask.json を一時フォルダに置く(名前は変えられる)。 */
async function place(
  made: MaskBundle,
  content: { volumes?: Record<string, unknown>[]; masks2d?: Record<string, unknown>[] },
  names: { input?: string; project?: string } = {},
): Promise<{ input: string; project: string }> {
  const inputName = names.input ?? 'in.bundle';
  const input = await dir.write(inputName, made.bytes);
  const text = maskProjectText(makeMaskProject({ source: { fileName: inputName, size: made.bytes.length, serial: '777' }, ...content }));
  const project = await dir.write(names.project ?? 'p.mask.json', text);
  return { input, project };
}

const maskSet = (): { volumes: Record<string, unknown>[]; masks2d: Record<string, unknown>[] } => {
  const { V1, V2, M1 } = maskSetK();
  return { volumes: [V1, V2], masks2d: [M1] };
};

/** zip の全エントリを解凍して名前 → 中身にする。 */
async function readEntries(path: string): Promise<Map<string, Buffer>> {
  const zip = await yauzl.openPromise(path, { lazyEntries: true });
  const out = new Map<string, Buffer>();
  try {
    for await (const entry of zip.eachEntry()) {
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(c as Buffer);
      out.set(entry.fileName, Buffer.concat(chunks));
    }
  } finally {
    zip.close();
  }
  return out;
}

/** フォルダの中のファイルの名前と SHA-256。 */
async function snapshot(path: string): Promise<[string, string][]> {
  const names = (await readdir(path, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name).sort();
  return Promise.all(names.map(async (n): Promise<[string, string]> => [n, sha256(await readFile(join(path, n)))]));
}

describe('UT-300 レポートの書き先は .bundle(大文字小文字を問わない)を .report.json に替え、それ以外は出力名に足す', () => {
  it.each([
    ['a', '/t/out.bundle', '/t/out.report.json'],
    ['b', '/t/OUT.BUNDLE', '/t/OUT.report.json'],
    ['c', '/t/out.zip', '/t/out.zip.report.json'],
    ['d', '/t/out.bundle.bak', '/t/out.bundle.bak.report.json'],
    ['e', '/t/out', '/t/out.report.json'],
    ['f', '/t/a.bundle.bundle', '/t/a.bundle.report.json'],
  ])('UT-300 1. %s: %s → %s', (_, output, want) => {
    expect(reportPathFor(output)).toBe(want);
  });
});

describe('UT-301 レポートの書き先は bundle の出力先の後に同じ判定に掛け、止まるときは何も作らない', () => {
  const run = async (
    names: { input?: string; project?: string },
    existing: readonly string[],
    force: boolean,
  ): Promise<{ error: unknown; before: [string, string][]; after: [string, string][]; work: string[] }> => {
    const made = await K();
    const { input, project } = await place(made, maskSet(), names);
    for (const name of existing) await writeFile(join(dir.path, name), `既存の ${name}\n`);
    const before = await snapshot(dir.path);
    const error = await exportBundle({ input, project, output: join(dir.path, 'out.bundle'), workDir, pool: 'inline', force }).then(
      () => null,
      (e: unknown) => e,
    );
    return { error, before, after: await snapshot(dir.path), work: await readdir(workDir) };
  };
  const expectStopped = (r: Awaited<ReturnType<typeof run>>, code: string, path: string): void => {
    expect(r.error).toBeInstanceOf(BundleEditorError);
    expect((r.error as BundleEditorError).code).toBe(code);
    expect((r.error as BundleEditorError).params['path']).toBe(path);
    expect(r.after).toEqual(r.before);
    expect(r.work).toEqual([]);
  };

  it('UT-301 1・2. a は OUTPUT_EXISTS(out.report.json)、b は OUTPUT_EXISTS(out.bundle)で、何も作らない', async () => {
    expectStopped(await run({}, ['out.report.json'], false), ERROR_CODES.OUTPUT_EXISTS, join(dir.path, 'out.report.json'));
  });

  it('UT-301 1・2. b は OUTPUT_EXISTS(out.bundle)', async () => {
    expectStopped(await run({}, ['out.bundle', 'out.report.json'], false), ERROR_CODES.OUTPUT_EXISTS, join(dir.path, 'out.bundle'));
  });

  it('UT-301 1・2. c・f はプロジェクトが out.report.json なら OUTPUT_SAME_AS_PROJECT(force でも)', async () => {
    expectStopped(await run({ project: 'out.report.json' }, [], false), ERROR_CODES.OUTPUT_SAME_AS_PROJECT, join(dir.path, 'out.report.json'));
  });

  it('UT-301 1・2. f は c に force でも OUTPUT_SAME_AS_PROJECT', async () => {
    expectStopped(await run({ project: 'out.report.json' }, [], true), ERROR_CODES.OUTPUT_SAME_AS_PROJECT, join(dir.path, 'out.report.json'));
  });

  it('UT-301 1・2. d は入力が out.report.json なら OUTPUT_SAME_AS_INPUT', async () => {
    expectStopped(await run({ input: 'out.report.json' }, [], false), ERROR_CODES.OUTPUT_SAME_AS_INPUT, join(dir.path, 'out.report.json'));
  });

  it('UT-301 3. e は a に force で out.bundle を書き、out.report.json がレポートに置き換わる', async () => {
    const r = await run({}, ['out.report.json'], true);
    expect(r.error).toBeNull();
    const text = await readFile(join(dir.path, 'out.report.json'), 'utf8');
    expect((JSON.parse(text) as { version: number }).version).toBe(1);
    expect(r.after.map(([n]) => n)).toContain('out.bundle');
    expect(r.work).toEqual([]);
  });
});

describe('UT-302 レポートは §3.6 の項目の並びで、2 字下げ・LF・末尾の改行 1 つで書き、結果の report と同じ値', () => {
  it('UT-302 1〜4. バイト列・キーの並び・source・project・output・時刻', async () => {
    const made = await K();
    const { input, project } = await place(made, maskSet());
    const output = join(dir.path, 'out.bundle');
    const result = await exportBundle({ input, project, output, workDir, pool: 'inline' });
    const bytes = await readFile(join(dir.path, 'out.report.json'));
    // 1.
    expect(bytes.toString('utf8')).toBe(`${JSON.stringify(result.report, null, 2)}\n`);
    expect(bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(false);
    expect(bytes.includes(0x0d)).toBe(false);
    expect(result.reportPath).toBe(join(dir.path, 'out.report.json'));
    // 2.
    expect(Object.keys(result.report)).toEqual([
      'version',
      'source',
      'project',
      'output',
      'settings',
      'startedAt',
      'elapsedMs',
      'panoramas',
      'pointClouds',
      'volumes',
      'warnings',
    ]);
    expect(result.report.version).toBe(1);
    // 3.
    expect(result.report.source).toEqual({ fileName: 'in.bundle', size: made.bytes.length, serial: '777' });
    expect(result.report.project).toEqual({ fileName: 'p.mask.json', sha256: sha256(await readFile(project)) });
    expect(result.report.project.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.report.output).toEqual({ fileName: 'out.bundle', size: (await readFile(output)).length });
    // 4.
    expect(result.report.startedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(result.report.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(result.maxRssBytes).toBeGreaterThan(0);
  });
});

describe('UT-303 レポートは変えたものだけを決まった並びで載せ、volumes は全部のボリュームを載せる', () => {
  let result: ExportResult;
  let input: Map<string, Buffer>;
  let output: Map<string, Buffer>;
  let made: MaskBundle;
  beforeEach(async () => {
    made = await KGrid();
    const { V1, V2, M1 } = maskSetK();
    const V3 = prismVolume('V3', [100, 101], [100, 101], [0, 1], { pointCloud: 'cut', panorama: 'none' });
    const placed = await place(made, { volumes: [V2, V1, V3], masks2d: [M1] });
    result = await exportBundle({ input: placed.input, project: placed.project, output: join(dir.path, 'out.bundle'), workDir, pool: 'inline' });
    [input, output] = await Promise.all([readEntries(placed.input), readEntries(join(dir.path, 'out.bundle'))]);
  });

  it('UT-303 1・2. panoramas[] は nvr の順・tiles は index の昇順・当たりはプロジェクトの並びで、(エントリ, タイル) の集合がバイト列の違うタイルと一致する', () => {
    const { panoramas } = result.report;
    expect(panoramas.length).toBeGreaterThan(0);
    const names = [...input.keys()];
    const order = panoramas.map((p) => names.indexOf(p.entry));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const projectOrder = ['V2', 'V1', 'V3', 'M1'];
    for (const p of panoramas) {
      const idx = p.tiles.map((t) => t.index);
      expect(idx).toEqual([...idx].sort((a, b) => a - b));
      for (const ids of [p.volumes, p.masks2d]) {
        const pos = ids.map((id) => projectOrder.indexOf(id));
        expect(pos).toEqual([...pos].sort((a, b) => a - b));
      }
      const cube = p.dataset === 'd1';
      for (const t of p.tiles) {
        if (cube) expect(t.face).toBeGreaterThanOrEqual(0), expect(t.face).toBeLessThanOrEqual(5);
        else expect(t.face).toBeNull();
      }
    }
    // 2. 出力と入力でバイト列の違う nvr のタイル。
    const changed: string[] = [];
    for (const [name, bytes] of input) {
      if (!name.endsWith('.nvr')) continue;
      const out = output.get(name) as Buffer;
      if (out.equals(bytes)) continue;
      const format = name.startsWith('d1/') ? 'cubemap' : 'equirect';
      const a = NvrArchive.parse(bytes, format);
      const b = NvrArchive.parse(out, format);
      for (const e of a.entries) if (!e.data.equals((b.entries[e.index] as (typeof b.entries)[number]).data)) changed.push(`${name}#${e.index}`);
    }
    expect(panoramas.flatMap((p) => p.tiles.map((t) => `${p.entry}#${t.index}`)).sort()).toEqual(changed.sort());
  });

  it('UT-303 3. pointClouds[] はデータセットの並びで nodes は元の offset の順、name の集合が圧縮済みのバイト列の違うノードと一致し、PLY を変えなければ null', () => {
    const { pointClouds } = result.report;
    expect(pointClouds.length).toBeGreaterThan(0);
    const folders = pointClouds.map((c) => c.dataset);
    expect(folders).toEqual([...folders].sort());
    for (const cloud of pointClouds) {
      const metadataText = (input.get(`${cloud.dataset}/cloud/metadata.json`) as Buffer).toString('utf8');
      const metadata = parsePotreeMetadata(metadataText);
      const before = parseHierarchy(input.get(`${cloud.dataset}/cloud/hierarchy.bin`) as Buffer, metadata.firstChunkSize).nodes;
      const after = parseHierarchy(output.get(`${cloud.dataset}/cloud/hierarchy.bin`) as Buffer, metadata.firstChunkSize).nodes;
      const octIn = input.get(`${cloud.dataset}/cloud/octree.bin`) as Buffer;
      const octOut = output.get(`${cloud.dataset}/cloud/octree.bin`) as Buffer;
      const differs = before
        .filter((n) => {
          const o = after.find((m) => m.name === n.name);
          return o === undefined || !octIn.subarray(n.offset, n.offset + n.size).equals(octOut.subarray(o.offset, o.offset + o.size));
        })
        .map((n) => n.name);
      expect(cloud.nodes.map((n) => n.name).sort()).toEqual(differs.sort());
      const offsets = cloud.nodes.map((n) => (before.find((m) => m.name === n.name) as (typeof before)[number]).offset);
      expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
      const plyName = `${cloud.dataset}/pointcloud-pcs.ply`;
      const plyIn = input.get(plyName);
      const plyChanged = plyIn !== undefined && !plyIn.equals(output.get(plyName) as Buffer);
      expect(cloud.ply === null).toBe(!plyChanged);
    }
  });

  it('UT-303 4. volumes[] は V2・V1・V3 で、V3 は panoramas 0・各数 0・color null、V2 の color は 8 ビットの [r, g, b]', () => {
    const { volumes } = result.report;
    expect(volumes.map((v) => v.id)).toEqual(['V2', 'V1', 'V3']);
    expect(volumes[2]).toEqual({
      id: 'V3',
      name: 'V3',
      panoramas: 0,
      removedPoints: 0,
      paintedPoints: 0,
      removedPlyVertices: 0,
      paintedPlyVertices: 0,
      color: null,
    });
    const color = volumes[0]?.color;
    expect(color).toHaveLength(3);
    for (const c of color ?? []) expect(Number.isInteger(c) && c >= 0 && c <= 255).toBe(true);
  });
});
