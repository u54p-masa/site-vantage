// NVD の入力(詳細設計 §2.34・§4.75.1〜§4.75.4)。開くときの判定と写像、既定の名前、書き出しのエントリと注記を、合成 NVD(makeNvd)で確かめる。
import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle, inspectBundle } from '../src/bundle/bundle.ts';
import { BundleEditorError, ERROR_CODES, WARNING_CODES, type BundleWarning } from '../src/errors.ts';
import { reportPathFor } from '../src/mask/report.ts';
import { exportBundle, roundtrip } from '../src/pipeline/pipeline.ts';
import { defaultProjectPath, initProject } from '../src/project/mask-project.ts';
import { ZipReader } from '../src/zip/reader.ts';
import { IDENTITY_SITE_TRANSFORM, NVD_FOLDER, NVD_UUID, makeBundle, makeNvd, makeTempDir, type SynthBundle, type TempDir } from './synth/index.ts';

let dir: TempDir;
beforeEach(async () => {
  dir = await makeTempDir('be-nvd-');
});
afterEach(async () => {
  await dir.dispose();
});

async function open(synth: SynthBundle, name = 'in.nvd', warnings: BundleWarning[] = []): Promise<Bundle> {
  return Bundle.open(await dir.write(name, synth.bytes), { onWarning: (w) => warnings.push(w) });
}

async function expectMissing(synth: SynthBundle, missing: string): Promise<void> {
  const path = await dir.write('in.nvd', synth.bytes);
  const error = await Bundle.open(path).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BundleEditorError);
  expect((error as BundleEditorError).code).toBe(ERROR_CODES.STRUCTURE_MISSING);
  expect((error as BundleEditorError).params).toEqual({ path, missing });
}

async function entryNames(path: string): Promise<string[]> {
  const reader = await ZipReader.open(path);
  try {
    return reader.entries.map((e) => e.name);
  } finally {
    await reader.close();
  }
}

async function entryBytes(path: string, name: string): Promise<Buffer> {
  const reader = await ZipReader.open(path);
  try {
    const entry = reader.entries.find((e) => e.name === name);
    if (entry === undefined) throw new Error(`no entry: ${name}`);
    return await reader.readBuffer(entry);
  } finally {
    await reader.close();
  }
}

describe('NVD の判定(§4.75.1)', () => {
  it('bundle_*.json が無く、最上位のフォルダが 1 つで直下に dataset.json があれば NVD', async () => {
    const bundle = await open(makeNvd());
    try {
      expect(bundle.kind).toBe('nvd');
      expect(bundle.site.kind).toBe('nvd');
    } finally {
      await bundle.close();
    }
  });

  it('拡張子は見ない(.zip でも NVD、.nvd の名前の bundle は bundle)', async () => {
    const nvd = await open(makeNvd(), 'a.zip');
    const named = await open(makeBundle(), 'b.nvd');
    try {
      expect(nvd.kind).toBe('nvd');
      expect(named.kind).toBe('bundle');
      expect(named.site.entry.name).toBe('bundle_123.json');
    } finally {
      await nvd.close();
      await named.close();
    }
  });

  it('最上位の直下のファイルは判定に数えない', async () => {
    const bundle = await open(makeNvd({}, { extraEntries: [{ name: 'readme.txt', data: 'x' }] }));
    try {
      expect(bundle.kind).toBe('nvd');
    } finally {
      await bundle.close();
    }
  });

  it('最上位に bundle_*.json があれば NVD の形でも bundle として読む', async () => {
    const synth = makeBundle({ datasets: [{ folder: 'only', panoramas: [] }] });
    const bundle = await open(synth);
    try {
      expect(bundle.kind).toBe('bundle');
      expect(bundle.site.serial).toBe('123');
    } finally {
      await bundle.close();
    }
  });

  it('bundle_*.json が 2 つなら今の誤りのまま', async () => {
    await expectMissing(makeBundle({ bundleJson: 'duplicate' }), 'bundle_123.json, bundle_1239.json');
  });

  it('最上位のフォルダが 2 つなら bundle_<serial>.json の欠落', async () => {
    await expectMissing(makeBundle({ bundleJson: 'absent' }), 'bundle_<serial>.json');
  });

  it('フォルダの直下に dataset.json が無ければ bundle_<serial>.json の欠落', async () => {
    await expectMissing(makeNvd({ datasetJson: false }), 'bundle_<serial>.json');
  });

  it('入れ子の dataset.json は数えない', async () => {
    await expectMissing(makeNvd({ datasetJson: false, extraEntries: [{ name: 'sub/dataset.json', data: '{}' }] }), 'bundle_<serial>.json');
  });

  it('フォルダが無い zip は bundle_<serial>.json の欠落', async () => {
    await expectMissing(makeBundle({ bundleJson: 'absent', datasets: [], extraEntries: [{ name: 'dataset.json', data: '{}' }] }), 'bundle_<serial>.json');
  });

  it('dataset.json が JSON として読めなければ dataset.json の欠落で止める(bundle の欠落に言い換えない)', async () => {
    await expectMissing(makeNvd({ datasetJson: false, extraEntries: [{ name: 'dataset.json', data: '{' }] }), `${NVD_FOLDER}/dataset.json`);
  });
});

describe('NVD のサイトの値(§2.34.2)', () => {
  it('サイト名は dataset.name、serial は dataset_uuid、一覧はフォルダ 1 件、entry は dataset.json', async () => {
    const bundle = await open(makeNvd());
    try {
      expect(bundle.site.name).toBe('nvd-name');
      expect(bundle.site.serial).toBe(NVD_UUID);
      expect(bundle.site.datasets).toEqual([NVD_FOLDER]);
      expect(bundle.site.entry.name).toBe(`${NVD_FOLDER}/dataset.json`);
      expect(bundle.datasets.map((d) => d.folder)).toEqual([NVD_FOLDER]);
    } finally {
      await bundle.close();
    }
  });

  for (const [title, uuid] of [
    ['無い', undefined],
    ['空文字', ''],
    ['文字列でない', 42],
  ] as const) {
    it(`dataset_uuid が${title}なら serial はフォルダ名`, async () => {
      const bundle = await open(makeNvd({ datasetUuid: uuid ?? null }));
      try {
        expect(bundle.site.serial).toBe(NVD_FOLDER);
      } finally {
        await bundle.close();
      }
    });
  }

  it('dataset がオブジェクトでなければサイト名は空で serial はフォルダ名', async () => {
    const bundle = await open(makeNvd({ datasetJson: false, extraEntries: [{ name: 'dataset.json', data: '[]' }] }));
    try {
      expect(bundle.site.name).toBe('');
      expect(bundle.site.serial).toBe(NVD_FOLDER);
    } finally {
      await bundle.close();
    }
  });

  it('サイト座標はデータセット座標と同じで、hidden は null、PLY は null', async () => {
    const quaternion = [0.5, 0.5, 0.5, 0.5] as const;
    const bundle = await open(makeNvd({ panoramas: [{ name: '00000', position: [3, -4, 1.5], quaternion }] }));
    try {
      const ds = bundle.datasets[0]!;
      expect(ds.ply).toBeNull();
      const p = ds.panoramas[0]!;
      expect(p.position).toEqual([3, -4, 1.5]);
      expect(p.sitePosition).toEqual([3, -4, 1.5]);
      expect(p.siteQuaternion).toEqual([...quaternion]);
      expect(p.hidden).toBeNull();
    } finally {
      await bundle.close();
    }
  });

  it('alignment.json・panorama_visibility.json・PLY が無くても警告を出さない', async () => {
    const warnings: BundleWarning[] = [];
    const bundle = await open(makeNvd(), 'in.nvd', warnings);
    try {
      expect(warnings).toEqual([]);
      expect(bundle.warnings).toEqual([]);
    } finally {
      await bundle.close();
    }
  });

  it('alignment.json のエントリがあっても読まない(site_transform が別の値でも、null でも単位変換)', async () => {
    for (const siteTransform of [{ ...IDENTITY_SITE_TRANSFORM, tx: 100 }, null]) {
      const bundle = await open(makeNvd({ siteTransform, panoramas: [{ name: '00000', position: [1, 2, 3] }] }));
      try {
        expect(bundle.datasets[0]!.panoramas[0]!.sitePosition).toEqual([1, 2, 3]);
      } finally {
        await bundle.close();
      }
    }
  });

  it('panorama_visibility.json があれば今のとおり読み、番号が無い地点の警告も今のとおり出す', async () => {
    const warnings: BundleWarning[] = [];
    const bundle = await open(
      makeNvd({ visibility: [{ id: 0, hidden: true }] }),
      'in.nvd',
      warnings,
    );
    try {
      expect(bundle.datasets[0]!.panoramas.map((p) => p.hidden)).toEqual([true, null]);
      expect(warnings).toEqual([
        { code: WARNING_CODES.VISIBILITY_MISSING, params: { dataset: NVD_FOLDER, panorama: '00001', entry: `${NVD_FOLDER}/panorama_visibility.json` } },
      ]);
    } finally {
      await bundle.close();
    }
  });

  it('bundle では alignment.json と panorama_visibility.json が無いときの動きが変わらない', async () => {
    await expectMissing(makeBundle({ datasets: [{ folder: 'ds-a', siteTransform: 'absent' }] }), 'ds-a/alignment.json');
    const warnings: BundleWarning[] = [];
    const bundle = await open(makeBundle({ datasets: [{ folder: 'ds-a', visibility: 'absent' }] }), 'in.bundle', warnings);
    try {
      expect(warnings).toContainEqual({ code: WARNING_CODES.VISIBILITY_MISSING, params: { dataset: 'ds-a', panorama: '', entry: 'ds-a/panorama_visibility.json' } });
    } finally {
      await bundle.close();
    }
  });
});

describe('型の名前の正規化(§2.34.3)', () => {
  it('equirectangular は equirect に読み、元の値を残し、nvr を開ける', async () => {
    const bundle = await open(makeNvd());
    try {
      const ds = bundle.datasets[0]!;
      expect(ds.panoramaFormatRaw).toBe('equirectangular');
      expect(ds.panoramaFormat).toBe('equirect');
      await expect(bundle.openPanoramaNvr(0, 0)).resolves.toBeDefined();
    } finally {
      await bundle.close();
    }
  });

  it('正規化は入力の種類を見ない(bundle でも equirect に読む)', async () => {
    const bundle = await open(makeBundle({ datasets: [{ folder: 'ds-a', panoramaFormat: 'equirectangular' }] }), 'in.bundle');
    try {
      expect(bundle.kind).toBe('bundle');
      expect(bundle.datasets[0]!.panoramaFormat).toBe('equirect');
    } finally {
      await bundle.close();
    }
  });

  it('他の値は今のまま(無ければ equirect、知らない値は文字列のまま)', async () => {
    for (const [raw, expected] of [
      [null, 'equirect'],
      ['cubemap', 'cubemap'],
      ['Equirectangular', 'Equirectangular'],
    ] as const) {
      const bundle = await open(makeNvd({ panoramaFormat: raw, panoramas: [] }));
      try {
        expect(bundle.datasets[0]!.panoramaFormatRaw).toBe(raw);
        expect(bundle.datasets[0]!.panoramaFormat).toBe(expected);
      } finally {
        await bundle.close();
      }
    }
  });

  it('inspect は元の値を出し、サイトの値を写し、警告を出さない', async () => {
    const result = await inspectBundle(await dir.write('in.nvd', makeNvd().bytes));
    expect(result.site).toEqual({ name: 'nvd-name', serial: NVD_UUID });
    expect(result.datasets.map((d) => [d.folder, d.panoramaFormat, d.hiddenCount, d.plyVertices])).toEqual([[NVD_FOLDER, 'equirectangular', 0, null]]);
    expect(result.warnings).toEqual([]);
  });
});

describe('既定の名前(§4.75.4)', () => {
  for (const [input, expected] of [
    ['/t/out.nvd', '/t/out.report.json'],
    ['/t/OUT.NVD', '/t/OUT.report.json'],
    ['/t/out.bundle', '/t/out.report.json'],
    ['/t/out.nvd.bak', '/t/out.nvd.bak.report.json'],
    ['/t/a.nvd.nvd', '/t/a.nvd.report.json'],
    ['/t/nvd', '/t/nvd.report.json'],
  ] as const) {
    it(`reportPathFor(${input}) は ${expected}`, () => {
      expect(reportPathFor(input)).toBe(expected);
    });
  }

  for (const [input, expected] of [
    ['/t/site.nvd', '/t/site.mask.json'],
    ['/t/SITE.NVD', '/t/SITE.mask.json'],
    ['/t/site.bundle', '/t/site.mask.json'],
    ['/t/site.zip', '/t/site.zip.mask.json'],
    ['/t/site.nvd.bak', '/t/site.nvd.bak.mask.json'],
  ] as const) {
    it(`defaultProjectPath(${input}) は ${expected}`, () => {
      expect(defaultProjectPath(input)).toBe(expected);
    });
  }

  it('initProject は NVD の名前・大きさ・serial(dataset_uuid)で作り、既定の書き先は <元の名前>.mask.json', async () => {
    const synth = makeNvd();
    const input = await dir.write('site.nvd', synth.bytes);
    const result = await initProject(input);
    expect(result.path).toBe(join(dir.path, 'site.mask.json'));
    expect(JSON.parse(await fsp.readFile(result.path, 'utf8')).source).toEqual({ fileName: 'site.nvd', size: synth.bytes.length, serial: NVD_UUID });
  });

  it('拡張子を変えた NVD の隣のファイルは名前で決まる(a.zip.mask.json)', async () => {
    const input = await dir.write('a.zip', makeNvd().bytes);
    expect((await initProject(input)).path).toBe(join(dir.path, 'a.zip.mask.json'));
  });
});

describe('NVD の書き出しと往復(§4.75.3・§5.58.2)', () => {
  const qualitymap = { name: 'qualitymap.png', data: Buffer.from([9, 8, 7]) };

  async function exportOf(synth: SynthBundle, inputName = 'in.nvd', volumes: readonly unknown[] = []) {
    const input = await dir.write(inputName, synth.bytes);
    const { path: project } = await initProject(input);
    if (volumes.length > 0) {
      const json = JSON.parse(await fsp.readFile(project, 'utf8')) as Record<string, unknown>;
      await fsp.writeFile(project, JSON.stringify({ ...json, volumes }));
    }
    const output = join(dir.path, 'out.nvd');
    const heard: BundleWarning[] = [];
    const result = await exportBundle({ input, project, output, jobs: 1, onWarning: (w) => heard.push(w) });
    return { input, output, heard, result };
  }

  it('エントリの名前と順番を保ち、定義のファイルを足さず、dataset.json を変えない', async () => {
    const synth = makeNvd({ extraEntries: [qualitymap] });
    const { input, output, result } = await exportOf(synth);
    const names = await entryNames(output);
    expect(names).toEqual(await entryNames(input));
    expect(names.filter((n) => /bundle_|alignment\.json|panorama_visibility\.json/.test(n))).toEqual([]);
    expect(await entryBytes(output, `${NVD_FOLDER}/dataset.json`)).toEqual(await entryBytes(input, `${NVD_FOLDER}/dataset.json`));
    expect(await entryBytes(output, `${NVD_FOLDER}/qualitymap.png`)).toEqual(qualitymap.data);
    expect(result.reportPath).toBe(join(dir.path, 'out.report.json'));
    expect(result.report.version).toBe(3);
  });

  it('マスクが無くても注記をレポートの warnings の末尾へ 1 件載せ、onWarning へは渡さない', async () => {
    const { heard, result } = await exportOf(makeNvd());
    expect(result.report.warnings).toEqual([{ code: WARNING_CODES.NVD_TOP_IMAGES_COPIED, params: {} }]);
    expect(heard).toEqual([]);
    const written = JSON.parse(await fsp.readFile(result.reportPath, 'utf8')) as { warnings: unknown };
    expect(written.warnings).toEqual([{ code: WARNING_CODES.NVD_TOP_IMAGES_COPIED, params: {} }]);
  });

  it('マスクがあるときは書き終えた後の警告の後ろに注記を載せる', async () => {
    const volume = {
      id: 'v1',
      name: 't',
      orientation: 'horizontal',
      shape: { type: 'rect', center: [1000, 1000], width: 1, depth: 1, rotationDeg: 0 },
      zBottom: 0,
      zTop: 1,
      pointCloud: { method: 'cut' },
      panorama: { method: 'none' },
    };
    const { heard, result } = await exportOf(makeNvd(), 'in.nvd', [volume]);
    expect(result.report.warnings.map((w) => w.code)).toEqual([WARNING_CODES.VOLUME_NO_POINTS, WARNING_CODES.NVD_TOP_IMAGES_COPIED]);
    expect(heard.map((w) => w.code)).toEqual([WARNING_CODES.VOLUME_NO_POINTS]);
  });

  it('bundle の書き出しでは注記を出さない', async () => {
    const { result } = await exportOf(makeBundle(), 'in.bundle');
    expect(result.report.warnings.map((w) => w.code)).not.toContain(WARNING_CODES.NVD_TOP_IMAGES_COPIED);
  });

  it('拡張子を変えた NVD でも注記を出す', async () => {
    const { result } = await exportOf(makeNvd(), 'in.zip');
    expect(result.report.warnings.map((w) => w.code)).toEqual([WARNING_CODES.NVD_TOP_IMAGES_COPIED]);
  });

  it('roundtrip は定義のファイルが無くても元と一致する', async () => {
    const input = await dir.write('in.nvd', makeNvd({ extraEntries: [qualitymap] }).bytes);
    const output = join(dir.path, 'rt.nvd');
    const report = await roundtrip({ input, output, jobs: 1 });
    expect(report.result).toBe('match');
    expect(await entryNames(output)).toEqual(await entryNames(input));
  });
});
