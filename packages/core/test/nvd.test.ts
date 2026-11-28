// NVD の入力(詳細設計 §2.34・§4.75.1〜§4.75.4。test-unit/nvd.yml の UT-1968〜UT-1978)。合成 NVD(makeNvd・makeMaskBundle の nvd)で確かめる。
import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle, inspectBundle } from '../src/bundle/bundle.ts';
import { siteTransformOf, type SiteTransformJson } from '../src/bundle/transform.ts';
import { BundleEditorError, ERROR_CODES, WARNING_CODES, type BundleWarning } from '../src/errors.ts';
import { reportPathFor } from '../src/mask/report.ts';
import { exportBundle, roundtrip } from '../src/pipeline/pipeline.ts';
import type { ProgressEvent } from '../src/pipeline/progress.ts';
import { defaultProjectPath, initProject } from '../src/project/mask-project.ts';
import { ZipReader } from '../src/zip/reader.ts';
import {
  IDENTITY_SITE_TRANSFORM,
  NVD_EXTRA_ENTRIES,
  NVD_FOLDER,
  NVD_UUID,
  makeBundle,
  makeMaskBundle,
  makeMaskProject,
  makeNvd,
  makeTempDir,
  maskProjectText,
  prismVolume,
  rectMask2d,
  type SynthBundle,
  type TempDir,
} from './synth/index.ts';

let dir: TempDir;
beforeEach(async () => {
  dir = await makeTempDir('be-nvd-');
});
afterEach(async () => {
  await dir.dispose();
});

async function withOpen<T>(synth: SynthBundle, use: (bundle: Bundle, warnings: BundleWarning[]) => T | Promise<T>, name = 'in.nvd'): Promise<T> {
  const warnings: BundleWarning[] = [];
  const bundle = await Bundle.open(await dir.write(name, synth.bytes), { onWarning: (w) => warnings.push(w) });
  try {
    return await use(bundle, warnings);
  } finally {
    await bundle.close();
  }
}

async function openError(synth: SynthBundle): Promise<{ path: string; error: BundleEditorError }> {
  const path = await dir.write('in.nvd', synth.bytes);
  const error = await Bundle.open(path).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BundleEditorError);
  return { path, error: error as BundleEditorError };
}

async function expectMissing(synth: SynthBundle, missing: string): Promise<void> {
  const { path, error } = await openError(synth);
  expect(error.code).toBe(ERROR_CODES.STRUCTURE_MISSING);
  expect(error.params).toEqual({ path, missing });
}

/** エントリの名前と解凍した中身を zip の順で読む。 */
async function readEntries(path: string): Promise<{ name: string; data: Buffer }[]> {
  const reader = await ZipReader.open(path);
  try {
    const out: { name: string; data: Buffer }[] = [];
    for (const entry of reader.entries) out.push({ name: entry.name, data: await reader.readBuffer(entry) });
    return out;
  } finally {
    await reader.close();
  }
}

const IDENTITY = siteTransformOf(IDENTITY_SITE_TRANSFORM as SiteTransformJson);

describe('UT-1968 入力の種類は中身で決まり、最上位に bundle_*.json が無くフォルダが 1 つでその直下に dataset.json があるときだけ NVD になる', () => {
  it('UT-1968 1. a・b・c は nvd(拡張子を見ず、最上位のファイルを数えない)', async () => {
    for (const [synth, name] of [
      [makeNvd(), 'x.nvd'],
      [makeNvd(), 'x.zip'],
      [makeNvd({}, { extraEntries: [{ name: 'readme.txt', data: 'x' }] }), 'x.nvd'],
    ] as const) {
      await withOpen(synth, (bundle) => {
        expect(bundle.kind).toBe('nvd');
        expect(bundle.site.kind).toBe('nvd');
      }, name);
    }
  });

  it('UT-1968 1. d・e は bundle(e は NVD の形に定義を足したもの。.nvd の名前でも中身で決まる)', async () => {
    await withOpen(makeBundle(), (bundle) => expect(bundle.kind).toBe('bundle'), 'x.nvd');
    const e = makeBundle({ serial: 'a', datasets: [{ folder: NVD_FOLDER, panoramas: [] }] });
    await withOpen(e, (bundle) => {
      expect(bundle.kind).toBe('bundle');
      expect(bundle.site.serial).toBe('a');
    }, 'x.nvd');
  });

  it('UT-1968 2. f は定義が 2 つの今の誤り', async () => {
    await expectMissing(makeBundle({ bundleJson: 'duplicate' }), 'bundle_123.json, bundle_1239.json');
  });

  it('UT-1968 3. g・h・i・j は bundle_<serial>.json の欠落で、dataset.json を名指ししない', async () => {
    for (const synth of [
      makeBundle({ bundleJson: 'absent' }),
      makeNvd({ datasetJson: false }),
      makeNvd({ datasetJson: false, extraEntries: [{ name: 'sub/dataset.json', data: '{}' }] }),
      makeBundle({ bundleJson: 'absent', datasets: [], extraEntries: [{ name: 'dataset.json', data: '{}' }] }),
    ]) {
      await expectMissing(synth, 'bundle_<serial>.json');
    }
  });
});

describe('UT-1969 NVD と判定した後に dataset.json が JSON として読めなければ、そのエントリ名の STRUCTURE_MISSING で止める', () => {
  it('UT-1969', async () => {
    await expectMissing(makeNvd({ datasetJson: false, extraEntries: [{ name: 'dataset.json', data: '{' }] }), `${NVD_FOLDER}/dataset.json`);
  });
});

describe('UT-1970 NVD のサイトの値: 名前は dataset.name、serial は空でない文字列の dataset_uuid か無ければフォルダ名、データセットはフォルダ 1 件、サイト座標は単位変換', () => {
  it('UT-1970 1. a の名前と serial、2・3. entry・データセット・siteTransform', async () => {
    await withOpen(makeNvd({ name: 'n', panoramas: [{ name: '00000', position: [3, -4, 1.5], quaternion: [0.5, 0.5, 0.5, 0.5] }] }), (bundle) => {
      expect([bundle.site.name, bundle.site.serial]).toEqual(['n', NVD_UUID]);
      expect(bundle.site.entry.name).toBe(`${NVD_FOLDER}/dataset.json`);
      expect(bundle.site.datasets).toEqual([NVD_FOLDER]);
      expect(bundle.datasets.map((d) => d.folder)).toEqual([NVD_FOLDER]);
      expect(bundle.datasets[0]!.siteTransform).toEqual(IDENTITY);
      const p = bundle.datasets[0]!.panoramas[0]!;
      expect(p.sitePosition).toEqual([3, -4, 1.5]);
      expect(p.siteQuaternion).toEqual([0.5, 0.5, 0.5, 0.5]);
    });
  });

  it('UT-1970 1. b は name なしでサイト名が空', async () => {
    const body = JSON.stringify({ dataset: { dataset_uuid: NVD_UUID } });
    await withOpen(makeNvd({ datasetJson: false, extraEntries: [{ name: 'dataset.json', data: body }] }), (bundle) => {
      expect(bundle.site.name).toBe('');
    });
  });

  for (const [title, uuid] of [['c 空文字', ''], ['d 数', 7], ['e なし', null]] as const) {
    it(`UT-1970 1. ${title} の dataset_uuid は serial がフォルダ名`, async () => {
      await withOpen(makeNvd({ datasetUuid: uuid }), (bundle) => expect(bundle.site.serial).toBe(NVD_FOLDER));
    });
  }

  it('UT-1970 dataset.json がオブジェクトでなければ名前は空で serial はフォルダ名', async () => {
    await withOpen(makeNvd({ datasetJson: false, extraEntries: [{ name: 'dataset.json', data: '[]' }] }), (bundle) => {
      expect([bundle.site.name, bundle.site.serial]).toEqual(['', NVD_FOLDER]);
    });
  });
});

describe('UT-1971 NVD は alignment.json を読まず、エントリがあっても壊れていても単位変換で開く。bundle の欠落の誤りは変わらない', () => {
  it('UT-1971 1. a 壊れた alignment.json', async () => {
    const synth = makeNvd({ extraEntries: [{ name: 'alignment.json', data: '{' }] });
    await withOpen(synth, (bundle) => expect(bundle.datasets[0]!.siteTransform).toEqual(IDENTITY));
  });

  it('UT-1971 1. b 並進を持つ alignment.json', async () => {
    const synth = makeNvd({ siteTransform: { ...IDENTITY_SITE_TRANSFORM, tx: 1, ty: 2, tz: 3 } });
    await withOpen(synth, (bundle) => expect(bundle.datasets[0]!.siteTransform).toEqual(IDENTITY));
  });

  it('UT-1971 2. c bundle の site_transform が null は <エントリ名>#site_transform の欠落', async () => {
    await expectMissing(makeBundle({ datasets: [{ folder: 'ds-a', siteTransform: null }] }), 'ds-a/alignment.json#site_transform');
  });
});

describe('UT-1972 NVD で panorama_visibility.json と pointcloud-pcs.ply が無くても警告を出さず、visibility があれば今のとおり読む', () => {
  it('UT-1972 1. a 警告 0 件・hidden は全部 null・PLY なし', async () => {
    await withOpen(makeNvd(), (bundle, warnings) => {
      expect(warnings).toEqual([]);
      expect(bundle.warnings).toEqual([]);
      expect(bundle.datasets[0]!.panoramas.map((p) => p.hidden)).toEqual([null, null]);
      expect(bundle.datasets[0]!.ply).toBeNull();
    });
  });

  it('UT-1972 2. b ファイルの値を読み、番号が無い地点の警告が出る', async () => {
    await withOpen(makeNvd({ visibility: [{ id: 0, hidden: true }] }), (bundle, warnings) => {
      expect(bundle.datasets[0]!.panoramas.map((p) => p.hidden)).toEqual([true, null]);
      expect(warnings).toEqual([
        { code: WARNING_CODES.VISIBILITY_MISSING, params: { dataset: NVD_FOLDER, panorama: '00001', entry: `${NVD_FOLDER}/panorama_visibility.json` } },
      ]);
    });
  });

  it('UT-1972 3. c bundle は VISIBILITY_MISSING が出る', async () => {
    await withOpen(makeBundle({ datasets: [{ folder: 'ds-a', visibility: 'absent' }] }), (_bundle, warnings) => {
      expect(warnings).toEqual([{ code: WARNING_CODES.VISIBILITY_MISSING, params: { dataset: 'ds-a', panorama: '', entry: 'ds-a/panorama_visibility.json' } }]);
    });
  });
});

describe('UT-1973 panorama_format の equirectangular は入力の種類によらず equirect に読み、元の値は panoramaFormatRaw と inspect に残る', () => {
  it('UT-1973 1. a NVD の equirectangular は nvr も開ける', async () => {
    await withOpen(makeNvd(), async (bundle) => {
      expect([bundle.datasets[0]!.panoramaFormat, bundle.datasets[0]!.panoramaFormatRaw]).toEqual(['equirect', 'equirectangular']);
      await expect(bundle.openPanoramaNvr(0, 0)).resolves.toBeDefined();
    });
  });

  for (const [title, raw, format] of [
    ['b', 'equirectangular', 'equirect'],
    ['c', 'equirect', 'equirect'],
    ['d', 'Equirectangular', 'Equirectangular'],
  ] as const) {
    it(`UT-1973 1. ${title} bundle の ${raw} は ${format}`, async () => {
      await withOpen(makeBundle({ datasets: [{ folder: 'ds-a', panoramaFormat: raw, panoramas: [] }] }), (bundle) => {
        expect(bundle.kind).toBe('bundle');
        expect([bundle.datasets[0]!.panoramaFormat, bundle.datasets[0]!.panoramaFormatRaw]).toEqual([format, raw]);
      });
    });
  }

  it('UT-1973 2. a の inspectBundle は equirectangular を出す', async () => {
    const result = await inspectBundle(await dir.write('in.nvd', makeNvd({ name: 'n' }).bytes));
    expect(result.site).toEqual({ name: 'n', serial: NVD_UUID });
    expect(result.datasets.map((d) => d.panoramaFormat)).toEqual(['equirectangular']);
    expect(result.warnings).toEqual([]);
  });
});

let outputs = 0;

/** プロジェクトを置いて書き出す。 */
async function runExport(
  synth: SynthBundle,
  serial: string,
  content: { readonly volumes?: readonly Record<string, unknown>[]; readonly masks2d?: readonly Record<string, unknown>[] } = {},
  inputName = 'in.nvd',
) {
  const input = await dir.write(inputName, synth.bytes);
  const project = await dir.write('p.mask.json', maskProjectText(makeMaskProject({ source: { fileName: inputName, size: synth.bytes.length, serial }, ...content })));
  outputs += 1;
  const output = join(dir.path, `out${outputs}.nvd`);
  const heard: BundleWarning[] = [];
  const progress: ProgressEvent[] = [];
  const result = await exportBundle({ input, project, output, pool: 'inline', onWarning: (w) => heard.push(w), onProgress: (e) => progress.push(e) });
  return { input, output, heard, progress, result };
}

const nvdMaskBundle = () =>
  makeMaskBundle({
    nvd: { uuid: NVD_UUID, extraEntries: NVD_EXTRA_ENTRIES },
    datasets: () => [
      {
        folder: NVD_FOLDER,
        format: 'equirect',
        siteTransform: {},
        panoramas: [
          { name: '00000', position: [0, 0, 1.5], quaternion: [1, 0, 0, 0] },
          { name: '00001', position: [4, 0, 1.5], quaternion: [1, 0, 0, 0] },
        ],
        // 同じノードに複数の点があるので、切り取りが「1 点は残す」だけで終わらず八分木の中身が変わる。
        potree: { rgbMax: [255, 255, 255], points: [{ position: [0, 0, 0] }, { position: [0.125, 0, 0] }, { position: [0.25, 0, 0] }, { position: [4, 4, 4] }] },
        ply: null,
      },
    ],
  });

describe('UT-1974 NVD の書き出しは元のエントリの名前と順番を保ち、定義のファイルを足さず、マスクが当たった nvr と八分木の他は元のバイト列のまま', () => {
  it('UT-1974 1・2・4. a マスクなしは名前の列と全エントリの中身が元と一致し、進捗の open の entry は dataset.json', async () => {
    const { input, output, progress } = await runExport(makeNvd(), NVD_UUID);
    expect(await readEntries(output)).toEqual(await readEntries(input));
    expect(progress.filter((e) => e.phase === 'open').map((e) => e.entry)).toEqual([`${NVD_FOLDER}/dataset.json`]);
  });

  it('UT-1974 1・3. b マスクありは変わるエントリの集合がマスクの当たった nvr と八分木だけ', async () => {
    const synth = await nvdMaskBundle();
    const { input, output, result } = await runExport(synth, NVD_UUID, {
      volumes: [prismVolume('V1', [-0.5, 0.5], [-0.5, 0.5], [-0.5, 0.5], { pointCloud: 'cut', panorama: 'blur' })],
      masks2d: [rectMask2d('M1', { dataset: NVD_FOLDER, index: 1 }, [-10, 10], [-10, 10])],
    });
    const [before, after] = await Promise.all([readEntries(input), readEntries(output)]);
    expect(after.map((e) => e.name)).toEqual(before.map((e) => e.name));
    expect(after.map((e) => e.name).filter((n) => /bundle_|alignment\.json|panorama_visibility\.json/.test(n))).toEqual([]);
    const { report } = result;
    expect(report.panoramas.length).toBeGreaterThan(0);
    expect(report.pointClouds[0]!.nodes.length).toBeGreaterThan(0);
    const expected = [
      ...report.panoramas.map((p) => p.entry),
      `${NVD_FOLDER}/cloud/hierarchy.bin`,
      `${NVD_FOLDER}/cloud/metadata.json`,
      `${NVD_FOLDER}/cloud/octree.bin`,
    ];
    const changed = before.filter((e, i) => !after[i]!.data.equals(e.data)).map((e) => e.name);
    expect(changed.sort()).toEqual(expected.sort());
    for (const name of ['dataset.json', ...NVD_EXTRA_ENTRIES.map((e) => e.name as string)]) expect(changed).not.toContain(`${NVD_FOLDER}/${name}`);
  });
});

describe('UT-1975 NVD の roundtrip はエントリの名前と順番を保って比較に合格する', () => {
  it('UT-1975', async () => {
    const input = await dir.write('in.nvd', makeNvd().bytes);
    const output = join(dir.path, 'rt.nvd');
    const report = await roundtrip({ input, output, pool: 'inline' });
    expect(report.result).toBe('match');
    expect((await readEntries(output)).map((e) => e.name)).toEqual((await readEntries(input)).map((e) => e.name));
  });
});

describe('UT-1976 NVD の書き出しのレポートの warnings の末尾に NVD_TOP_IMAGES_COPIED が 1 件載り、onWarning へは渡らず、bundle では載らない', () => {
  const NOTE = { code: WARNING_CODES.NVD_TOP_IMAGES_COPIED, params: {} };
  const reportOf = async (path: string) => JSON.parse(await fsp.readFile(path, 'utf8')) as { version: number; warnings: { code: string; params: unknown }[] };

  it('UT-1976 1・4. a マスクなし', async () => {
    const { heard, result } = await runExport(makeNvd(), NVD_UUID);
    expect((await reportOf(result.reportPath)).warnings).toEqual([NOTE]);
    expect(heard).toEqual([]);
  });

  it('UT-1976 2・4. b マスクの警告は手前に残り、末尾に 1 件だけ載る', async () => {
    const far = prismVolume('V1', [1000, 1001], [1000, 1001], [0, 1], { pointCloud: 'cut', panorama: 'blur' });
    const { heard, result } = await runExport(await nvdMaskBundle(), NVD_UUID, { volumes: [far] });
    const codes = (await reportOf(result.reportPath)).warnings.map((w) => w.code);
    expect(codes).toContain(WARNING_CODES.VOLUME_NOT_VISIBLE);
    expect(codes.at(-1)).toBe(WARNING_CODES.NVD_TOP_IMAGES_COPIED);
    expect(codes.filter((c) => c === WARNING_CODES.NVD_TOP_IMAGES_COPIED)).toHaveLength(1);
    expect(heard.map((w) => w.code)).toEqual(codes.slice(0, -1));
  });

  it('UT-1976 3・4. c bundle には載らず、レポートの version は同じ', async () => {
    const a = await runExport(makeNvd(), NVD_UUID);
    const version = (await reportOf(a.result.reportPath)).version;
    const c = await runExport(makeBundle(), '123', {}, 'in.bundle');
    const report = await reportOf(c.result.reportPath);
    expect(report.warnings.map((w) => w.code)).not.toContain(WARNING_CODES.NVD_TOP_IMAGES_COPIED);
    expect(report.version).toBe(version);
  });

  it('UT-1976 拡張子を変えた NVD でも載る', async () => {
    const { result } = await runExport(makeNvd(), NVD_UUID, {}, 'in.zip');
    expect(result.report.warnings).toEqual([NOTE]);
  });
});

describe('UT-1977 レポートとプロジェクトの既定の名前は .bundle と同じように .nvd(大文字小文字を問わない)を除いて作る', () => {
  for (const [input, report, project] of [
    ['/d/a.nvd', '/d/a.report.json', '/d/a.mask.json'],
    ['/d/a.NVD', '/d/a.report.json', '/d/a.mask.json'],
    ['/d/a.bundle', '/d/a.report.json', '/d/a.mask.json'],
    ['/d/a.zip', '/d/a.zip.report.json', '/d/a.zip.mask.json'],
    ['/d/a.nvd.zip', '/d/a.nvd.zip.report.json', '/d/a.nvd.zip.mask.json'],
  ] as const) {
    it(`UT-1977 ${input}`, () => {
      expect(reportPathFor(input)).toBe(report);
      expect(defaultProjectPath(input)).toBe(project);
    });
  }
});

describe('UT-1978 NVD のプロジェクトは source に名前・バイト数・dataset_uuid を記録し、照合は bundle と同じ', () => {
  it('UT-1978 1. source とキーの集合、既定の書き先', async () => {
    const synth = makeNvd();
    const input = await dir.write('site.nvd', synth.bytes);
    const { path } = await initProject(input);
    expect(path).toBe(join(dir.path, 'site.mask.json'));
    const json = JSON.parse(await fsp.readFile(path, 'utf8')) as Record<string, unknown>;
    expect(json).toEqual({ version: 3, source: { fileName: 'site.nvd', size: synth.bytes.length, serial: NVD_UUID }, volumes: [], masks2d: [], export: {} });
    const bundleInput = await dir.write('site.bundle', makeBundle().bytes);
    const other = JSON.parse(await fsp.readFile((await initProject(bundleInput, join(dir.path, 'b.mask.json'))).path, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual(Object.keys(other).sort());
  });

  it('UT-1978 2. a 同じ NVD は合格、b dataset_uuid が違えば PROJECT_SOURCE_MISMATCH', async () => {
    const input = await dir.write('in.nvd', makeNvd().bytes);
    const { path: project } = await initProject(input);
    const a = await exportBundle({ input, project, output: join(dir.path, 'a.nvd'), pool: 'inline' });
    expect(a.report.source.serial).toBe(NVD_UUID);
    const changed = makeNvd({ datasetUuid: 'uuid-2' });
    await dir.write('in.nvd', changed.bytes);
    await expect(exportBundle({ input, project, output: join(dir.path, 'b.nvd'), pool: 'inline' })).rejects.toMatchObject({
      code: ERROR_CODES.PROJECT_SOURCE_MISMATCH,
      params: { expected: NVD_UUID, actual: 'uuid-2' },
    });
  });
});
