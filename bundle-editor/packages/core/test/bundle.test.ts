// bundle の構造の読みと inspect(詳細設計 §2.2・§3.6・§4.3。test-unit/bundle.yml の UT-30〜UT-39・UT-42・UT-W10・UT-W11)。
// 入力は makeBundle で試験ごとの一時フォルダに作る。警告は onWarning で集める。四元数は [w, x, y, z]。
import { promises as fsp } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bundle, inspectBundle, PLY_HEADER_LIMIT, type DatasetInfo } from '../src/bundle/bundle.ts';
import { BundleEditorError, type BundleWarning } from '../src/errors.ts';
import { ZipReader } from '../src/zip/reader.ts';
import {
  DEFAULT_PLY_VERTICES,
  IDENTITY_SITE_TRANSFORM,
  makeBundle,
  makeNvr,
  makePly,
  type MakeBundleOptions,
  type MakePlyOptions,
  type SynthBundle,
  type SynthDatasetSpec,
  type SynthNvr,
} from './synth/index.ts';
import { makeTempDir, type TempDir } from './synth/util.ts';

let tmp: TempDir;

beforeEach(async () => {
  tmp = await makeTempDir('be-bundle-');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await tmp.dispose();
});

interface Opened {
  readonly synth: SynthBundle;
  readonly path: string;
  readonly bundle: Bundle;
  readonly warnings: BundleWarning[];
}

/** 合成の bundle を一時フォルダに書いて開く。 */
async function openSynth(options: MakeBundleOptions = {}, name = 'site.bundle'): Promise<Opened> {
  const synth = makeBundle(options);
  const path = await tmp.write(name, synth.bytes);
  const warnings: BundleWarning[] = [];
  const bundle = await Bundle.open(path, { onWarning: (w) => warnings.push(w) });
  return { synth, path, bundle, warnings };
}

/** 失敗するはずの呼び出しの例外を BundleEditorError として受け取る。 */
async function caught(fn: () => Promise<unknown>): Promise<BundleEditorError> {
  return fn().then(
    () => expect.unreachable('例外にならなかった'),
    (e: unknown) => {
      expect(e).toBeInstanceOf(BundleEditorError);
      return e as BundleEditorError;
    },
  );
}

/** 開けないはずの bundle の例外。 */
async function openError(options: MakeBundleOptions): Promise<BundleEditorError> {
  const path = await tmp.write('broken.bundle', makeBundle(options).bytes);
  return caught(() => Bundle.open(path));
}

/** 合成のエントリの zip の中の番号(同名なら最初のもの)。 */
function indexOf(synth: SynthBundle, name: string): number {
  const i = synth.entries.findIndex((e) => e.name === name);
  expect(i).toBeGreaterThanOrEqual(0);
  return i;
}

function single(spec: SynthDatasetSpec): MakeBundleOptions {
  return { datasets: [spec] };
}

function dataset(bundle: Bundle, i = 0): DatasetInfo {
  const d = bundle.datasets[i];
  if (d === undefined) throw new Error(`データセット ${i} が無い`);
  return d;
}

describe('UT-30 Bundle.open は M6 型の bundle からサイト・データセット・パノラマ・点群と PLY のエントリを返す', () => {
  it('UT-30 サイト・データセット・パノラマ・点群と PLY のエントリ', async () => {
    const { synth, bundle, warnings } = await openSynth();
    try {
      expect(bundle.site.name).toBe('S');
      expect(bundle.site.serial).toBe('123');
      expect(bundle.site.datasets).toEqual(['ds-a', 'ds-b']);
      expect(bundle.site.entry.name).toBe('bundle_123.json');
      expect(bundle.datasets.map((d) => d.folder)).toEqual(['ds-a', 'ds-b']);

      for (const [i, folder] of ['ds-a', 'ds-b'].entries()) {
        const d = dataset(bundle, i);
        expect(d.position).toBe(i);
        expect(d.datasetId).toBe(folder);
        expect(d.name).toBe(`name-${folder}`);
        expect(d.device).toBe('M6-001');
        expect(d.panoramaFormatRaw).toBeNull();
        expect(d.panoramaFormat).toBe('equirect');

        expect(d.panoramas.map((p) => p.index)).toEqual([0, 1, 2]);
        expect(d.panoramas.map((p) => p.name)).toEqual(['00000', '00001', '00002']);
        d.panoramas.forEach((p, k) => {
          expect(p.position).toEqual([k, 2 * k, 1.5]);
          expect(p.quaternion).toEqual([1, 0, 0, 0]);
          // site_transform は恒等。
          expect(p.sitePosition).toEqual([k, 2 * k, 1.5]);
          expect(p.siteQuaternion).toEqual([1, 0, 0, 0]);
          expect(p.nvrEntry?.name).toBe(`${folder}/pano/${p.name}.nvr`);
          expect(p.nvrEntry?.index).toBe(indexOf(synth, `${folder}/pano/${p.name}.nvr`));
        });
        expect(d.panoramas.map((p) => p.hidden)).toEqual(folder === 'ds-b' ? [false, true, false] : [false, false, false]);

        expect(d.cloud).not.toBeNull();
        expect(d.cloud?.metadata.index).toBe(indexOf(synth, `${folder}/cloud/metadata.json`));
        expect(d.cloud?.hierarchy.index).toBe(indexOf(synth, `${folder}/cloud/hierarchy.bin`));
        expect(d.cloud?.octree.index).toBe(indexOf(synth, `${folder}/cloud/octree.bin`));
        expect(d.cloud?.points).toBe(synth.datasets[i]?.potree?.points);
        expect(d.ply?.index).toBe(indexOf(synth, `${folder}/pointcloud-pcs.ply`));
      }
      expect(warnings).toEqual([]);
      expect(bundle.warnings).toEqual([]);
    } finally {
      await bundle.close();
    }
  });

  it('UT-30 補 サイト座標は site_transform で移す(位置 R·p + t、向き q(R) ⊗ q)', async () => {
    // z 軸まわり +90°・並進 (1, 2, 3)。パノラマ 0 の位置 (0, 0, 1.5)・向き [1,0,0,0]、パノラマ 1 の位置 (1, 2, 1.5)。
    const siteTransform = { ...IDENTITY_SITE_TRANSFORM, r11: 0, r12: -1, r21: 1, r22: 0, tx: 1, ty: 2, tz: 3 };
    const { bundle } = await openSynth(single({ folder: 'ds-a', siteTransform }));
    try {
      const [p0, p1] = dataset(bundle).panoramas;
      expect(p1?.position).toEqual([1, 2, 1.5]);
      const sp = p1?.sitePosition ?? [];
      [-1, 3, 4.5].forEach((v, k) => expect(sp[k]).toBeCloseTo(v, 9));
      const sq = p0?.siteQuaternion ?? [];
      [Math.SQRT1_2, 0, 0, Math.SQRT1_2].forEach((v, k) => expect(sq[k]).toBeCloseTo(v, 9));
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-31 VLX 型(<uuid>=<dataset_id> のフォルダ・cubemap・PLY なし)を読む', () => {
  it('UT-31 フォルダ名はそのまま・datasetId は dataset.json の値・cubemap・PLY は null', async () => {
    const { bundle, warnings } = await openSynth({ type: 'VLX' });
    try {
      expect(bundle.datasets).toHaveLength(1);
      const d = dataset(bundle);
      expect(d.folder).toBe('0f8e2c1a-7d4b-4e1f-9a3c-5b6d7e8f9a0b=ds1');
      expect(d.datasetId).toBe('ds1');
      expect(d.device).toBe('VLX-G11');
      expect(d.panoramaFormatRaw).toBe('cubemap');
      expect(d.panoramaFormat).toBe('cubemap');
      expect(d.panoramas).toHaveLength(2);
      expect(d.cloud).not.toBeNull();
      expect(d.ply).toBeNull();
      expect(warnings).toEqual([]);
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-32 info.list の空行を無視し、行の先頭の数字の並びをパノラマの番号にする', () => {
  it('UT-32 空行と末尾の空行を無視し、番号 0 と 12', async () => {
    const { bundle, warnings } = await openSynth(
      single({
        folder: 'ds-a',
        panoramas: [{ name: '00000' }, { name: '00012' }],
        infoListText: '00000-info.json\n\n00012-info.json\n\n',
      }),
    );
    try {
      const ps = dataset(bundle).panoramas;
      expect(ps.map((p) => p.index)).toEqual([0, 12]);
      expect(ps.map((p) => p.name)).toEqual(['00000', '00012']);
      expect(ps.map((p) => p.nvrEntry?.name)).toEqual(['ds-a/pano/00000.nvr', 'ds-a/pano/00012.nvr']);
      expect(warnings).toEqual([]);
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-33 食い違いは警告 PANO_NVR_MISSING・PANO_INFO_MISSING・NVR_NOT_LISTED・VISIBILITY_MISSING にして処理を続ける', () => {
  const three = [{ name: '00000' }, { name: '00001' }, { name: '00002' }];

  it('UT-33 a info.list の 00001 の nvr が無いと PANO_NVR_MISSING で、nvrEntry は null', async () => {
    const { bundle, warnings } = await openSynth(
      single({ folder: 'ds-a', panoramas: [{ name: '00000' }, { name: '00001', nvr: null }, { name: '00002' }] }),
    );
    try {
      expect(warnings).toEqual([
        { code: 'PANO_NVR_MISSING', params: { dataset: 'ds-a', panorama: '00001', entry: 'ds-a/pano/00001.nvr' } },
      ]);
      const ps = dataset(bundle).panoramas;
      expect(ps.map((p) => p.name)).toEqual(['00000', '00001', '00002']);
      expect(ps[1]?.nvrEntry).toBeNull();
      expect(ps.map((p) => p.hidden)).toEqual([false, false, false]);
    } finally {
      await bundle.close();
    }
  });

  it('UT-33 b 00002 の info の JSON が無いと PANO_INFO_MISSING で一覧から外す', async () => {
    const { bundle, warnings } = await openSynth(
      single({ folder: 'ds-a', panoramas: [{ name: '00000' }, { name: '00001' }, { name: '00002', info: false }] }),
    );
    try {
      expect(warnings).toEqual([
        { code: 'PANO_INFO_MISSING', params: { dataset: 'ds-a', panorama: '00002', entry: 'ds-a/info/00002-info.json' } },
      ]);
      expect(dataset(bundle).panoramas.map((p) => p.name)).toEqual(['00000', '00001']);
    } finally {
      await bundle.close();
    }
  });

  it('UT-33 c pano/00009.nvr が info.list に無いと NVR_NOT_LISTED', async () => {
    const nvr = makeNvr({ format: 'equirect' }).bytes;
    const { bundle, warnings } = await openSynth(
      single({ folder: 'ds-a', panoramas: three, extraEntries: [{ name: 'pano/00009.nvr', data: nvr }] }),
    );
    try {
      expect(warnings).toEqual([{ code: 'NVR_NOT_LISTED', params: { dataset: 'ds-a', entry: 'ds-a/pano/00009.nvr' } }]);
      expect(dataset(bundle).panoramas.map((p) => p.name)).toEqual(['00000', '00001', '00002']);
    } finally {
      await bundle.close();
    }
  });

  it('UT-33 d panorama_visibility.json が無いと VISIBILITY_MISSING で、全パノラマの hidden が null', async () => {
    const { bundle, warnings } = await openSynth(single({ folder: 'ds-a', panoramas: three, visibility: 'absent' }));
    try {
      expect(warnings).toEqual([
        { code: 'VISIBILITY_MISSING', params: { dataset: 'ds-a', panorama: '', entry: 'ds-a/panorama_visibility.json' } },
      ]);
      const ps = dataset(bundle).panoramas;
      expect(ps.map((p) => p.hidden)).toEqual([null, null, null]);
      expect(ps.map((p) => p.nvrEntry?.name)).toEqual(['ds-a/pano/00000.nvr', 'ds-a/pano/00001.nvr', 'ds-a/pano/00002.nvr']);
    } finally {
      await bundle.close();
    }
  });

  it('UT-33 e panorama_visibility.json に 00000 の id が無いと VISIBILITY_MISSING で、00000 だけ hidden が null', async () => {
    const { bundle, warnings } = await openSynth(
      single({ folder: 'ds-a', panoramas: [{ name: '00000', hidden: 'absent' }, { name: '00001', hidden: true }, { name: '00002' }] }),
    );
    try {
      expect(warnings).toEqual([
        { code: 'VISIBILITY_MISSING', params: { dataset: 'ds-a', panorama: '00000', entry: 'ds-a/panorama_visibility.json' } },
      ]);
      expect(dataset(bundle).panoramas.map((p) => p.hidden)).toEqual([null, true, false]);
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-34 構造の読みで同名のエントリがあれば最初のものを使い、DUPLICATE_ENTRY_NAME を出す', () => {
  it('UT-34 dataset.json が 2 つあれば 1 つ目の name を使い、警告は 1 件', async () => {
    const { bundle, warnings } = await openSynth(single({ folder: 'ds-a', name: 'first', duplicateDatasetJson: true }));
    try {
      expect(dataset(bundle).name).toBe('first');
      expect(warnings).toEqual([{ code: 'DUPLICATE_ENTRY_NAME', params: { entry: 'ds-a/dataset.json' } }]);
    } finally {
      await bundle.close();
    }
  });

  it('UT-34 補 構造の外の同名にも出す(同じ名前が 3 つでも 1 件)', async () => {
    const { bundle, warnings } = await openSynth({
      extraEntries: [
        { name: 'extra/dup.txt', data: '1' },
        { name: 'extra/dup.txt', data: '2' },
        { name: 'extra/dup.txt', data: '3' },
      ],
    });
    try {
      expect(warnings).toEqual([{ code: 'DUPLICATE_ENTRY_NAME', params: { entry: 'extra/dup.txt' } }]);
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-35 構造の欠落は STRUCTURE_MISSING、info.list が無いデータセットはパノラマ 0 件', () => {
  const cases: readonly (readonly [string, MakeBundleOptions, string])[] = [
    ['a bundle_<serial>.json が無い', { bundleJson: 'absent' }, 'bundle_<serial>.json'],
    ['b bundle_<serial>.json が 2 つある(2 つのエントリ名を示す)', { bundleJson: 'duplicate' }, 'bundle_123.json, bundle_1239.json'],
    ['c 一覧のフォルダの下にエントリが無い', { datasets: [{ folder: 'ds-a' }], listedFolders: ['ds-a', 'ds-none'] }, 'ds-none'],
    ['d dataset.json が無い', single({ folder: 'ds-a', datasetJson: false }), 'ds-a/dataset.json'],
    ['e alignment.json が無い', single({ folder: 'ds-a', siteTransform: 'absent' }), 'ds-a/alignment.json'],
    ['f site_transform が null', single({ folder: 'ds-a', siteTransform: null }), 'ds-a/alignment.json#site_transform'],
    [
      'g site_transform の数が 11 個',
      single({ folder: 'ds-a', siteTransform: Object.fromEntries(Object.entries(IDENTITY_SITE_TRANSFORM).filter(([k]) => k !== 'tz')) }),
      'ds-a/alignment.json#site_transform',
    ],
    ['h tx が文字列', single({ folder: 'ds-a', siteTransform: { ...IDENTITY_SITE_TRANSFORM, tx: '0' } }), 'ds-a/alignment.json#site_transform'],
    ['i cloud/ の hierarchy.bin だけが無い', single({ folder: 'ds-a', omitCloud: ['hierarchy'] }), 'ds-a/cloud/hierarchy.bin'],
  ];

  for (const [title, options, missing] of cases) {
    it(`UT-35 ${title}は STRUCTURE_MISSING`, async () => {
      const err = await openError(options);
      expect(err.code).toBe('STRUCTURE_MISSING');
      expect(err.params['missing']).toBe(missing);
    });
  }

  it('UT-35 j info.list が無いデータセットはエラーにならず、パノラマ 0 件', async () => {
    const { bundle } = await openSynth({
      datasets: [{ folder: 'ds-a', infoListText: null }, { folder: 'ds-b' }],
    });
    try {
      expect(dataset(bundle, 0).panoramas).toEqual([]);
      expect(dataset(bundle, 1).panoramas).toHaveLength(3);
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-36 パノラマの nvr として扱うのは一覧のデータセット直下の pano/<数字>.nvr だけで、metadata-backup/ の同名ファイルは読まない', () => {
  it('UT-36 maps/・pano/abc.nvr・一覧に無いフォルダの nvr はパノラマに当たらず、metadata-backup/ は読まない', async () => {
    const nvr = makeNvr({ format: 'equirect' }).bytes;
    const { bundle, warnings } = await openSynth({
      datasets: [{ folder: 'ds-a', metadataBackup: true, extraEntries: [{ name: 'pano/abc.nvr', data: nvr }] }],
      mapsNvr: true,
      extraEntries: [{ name: 'other/pano/00000.nvr', data: nvr }],
    });
    try {
      const d = dataset(bundle);
      expect(d.panoramas.map((p) => p.nvrEntry?.name)).toEqual(['ds-a/pano/00000.nvr', 'ds-a/pano/00001.nvr', 'ds-a/pano/00002.nvr']);
      expect(warnings).toEqual([]);
      expect(d.name).toBe('name-ds-a');
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-37 panorama_format は無ければ equirect、cubemap はそのまま、それ以外は文字列のまま持ち、nvr を開く時に NVR_TYPE', () => {
  it('UT-37 a 無い → equirect、b cubemap、c fisheye のまま。c の nvr を開くと NVR_TYPE', async () => {
    const { bundle } = await openSynth({
      datasets: [
        { folder: 'ds-a', panoramaFormat: null },
        { folder: 'ds-b', panoramaFormat: 'cubemap' },
        { folder: 'ds-c', panoramaFormat: 'fisheye' },
      ],
    });
    try {
      expect(bundle.datasets.map((d) => d.panoramaFormat)).toEqual(['equirect', 'cubemap', 'fisheye']);
      expect(bundle.datasets.map((d) => d.panoramaFormatRaw)).toEqual([null, 'cubemap', 'fisheye']);
      const err = await caught(() => bundle.openPanoramaNvr(2, 0));
      expect(err.code).toBe('NVR_TYPE');
      expect(err.params['entry']).toBe('ds-c/pano/00000.nvr');
      expect(err.params['format']).toBe('fisheye');
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-38 PLY のヘッダだけを読む口は頂点数を返す', () => {
  it('UT-38 頂点 7 件(ゼロ詰め 10 桁)の頂点数 7', async () => {
    const vertices = [...DEFAULT_PLY_VERTICES, ...DEFAULT_PLY_VERTICES.slice(0, 2)];
    expect(vertices).toHaveLength(7);
    const { synth, bundle } = await openSynth(single({ folder: 'ds-a', ply: { vertices } }));
    try {
      expect(synth.datasets[0]?.ply?.bytes.toString('latin1')).toContain('element vertex 0000000007\n');
      expect(await bundle.readPlyVertexCount(0)).toBe(7);
      expect(await bundle.readPlyVertexCount(dataset(bundle))).toBe(7);
    } finally {
      await bundle.close();
    }
  });

  it('UT-38 補 PLY が無ければ null', async () => {
    const { bundle } = await openSynth({ type: 'VLX' });
    try {
      expect(await bundle.readPlyVertexCount(0)).toBeNull();
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-39 パノラマの nvr を NvrArchive で、点群を作業領域へ取り出して PotreeCloud で開ける', () => {
  it('UT-39 a データセット 0 のパノラマ 1 の nvr はエントリ 160 件で、梱包が元のバイト列と一致', async () => {
    const { synth, bundle } = await openSynth();
    try {
      const archive = await bundle.openPanoramaNvr(0, 1);
      expect(archive.entries).toHaveLength(160);
      const original = synth.datasets[0]?.nvrs.get('00001') as SynthNvr;
      expect(archive.pack().equals(original.bytes)).toBe(true);
      // PanoramaInfo を渡しても同じ。
      const again = await bundle.openPanoramaNvr(dataset(bundle), dataset(bundle).panoramas[1] as never);
      expect(again.pack().equals(original.bytes)).toBe(true);
    } finally {
      await bundle.close();
    }
  });

  it('UT-39 b データセット 0 の点群を取り出して開くと、ノードの一覧と octree.bin の大きさが元と一致', async () => {
    const { synth, bundle } = await openSynth();
    try {
      const cloud = await bundle.openCloud(0, tmp.path);
      expect(cloud).not.toBeNull();
      try {
        const potree = synth.datasets[0]?.potree;
        expect(cloud?.nodes.map((n) => n.name)).toEqual(potree?.nodes.map((n) => n.name));
        expect(cloud?.nodes.map((n) => [n.offset, n.size, n.pointCount])).toEqual(
          potree?.nodes.map((n) => [n.offset, n.size, n.pointCount]),
        );
        expect(cloud?.octreePath.startsWith(tmp.path)).toBe(true);
        expect((await fsp.stat(cloud?.octreePath ?? '')).size).toBe(potree?.octree.length);
      } finally {
        await cloud?.close();
      }
    } finally {
      await bundle.close();
    }
  });

  it('UT-39 補 点群が無ければ null、nvr が無いパノラマを開くと STRUCTURE_MISSING', async () => {
    const { bundle } = await openSynth(
      single({ folder: 'ds-a', cloud: null, panoramas: [{ name: '00000', nvr: null }] }),
    );
    try {
      expect(await bundle.openCloud(0, tmp.path)).toBeNull();
      const err = await caught(() => bundle.openPanoramaNvr(0, 0));
      expect(err.code).toBe('STRUCTURE_MISSING');
      expect(err.params['missing']).toBe('ds-a/pano/00000.nvr');
    } finally {
      await bundle.close();
    }
  });

  it('UT-39 補 hierarchy の誤りの POTREE_FORMAT は entry に hierarchy.bin の名前を入れて投げ直す', async () => {
    // firstChunkSize を hierarchy.bin の長さより大きくする(22 の倍数のまま)。
    const { bundle } = await openSynth(single({ folder: 'ds-a', cloud: { firstChunkSize: 22 * 1000 } }));
    try {
      const err = await caught(() => bundle.openCloud(0, tmp.path));
      expect(err.code).toBe('POTREE_FORMAT');
      expect(err.params['entry']).toBe('ds-a/cloud/hierarchy.bin');
    } finally {
      await bundle.close();
    }
  });

  it('UT-39 補 metadata.json の誤りは Bundle.open で POTREE_FORMAT になり、entry に metadata.json の名前が入る', async () => {
    const err = await openError(single({ folder: 'ds-a', cloud: { encoding: 'DEFAULT' } }));
    expect(err.code).toBe('POTREE_FORMAT');
    expect(err.params).toEqual({ entry: 'ds-a/cloud/metadata.json', reason: 'encoding' });
  });
});

describe('UT-42 inspectBundle はファイル・サイト・データセット・パノラマ・合計・警告を §3.6 の形で返す', () => {
  it('UT-42 a M6 型の bundle', async () => {
    const synth = makeBundle({
      datasets: [
        { folder: 'ds-a', cloud: { points: 15 } },
        { folder: 'ds-b', cloud: { points: 15 }, panoramas: [{ name: '00000' }, { name: '00001', hidden: true }, { name: '00002' }] },
      ],
    });
    const path = await tmp.write('site.bundle', synth.bytes);
    const result = await inspectBundle(path);
    expect(result.command).toBe('inspect');
    expect(result.file).toEqual({ path, size: synth.bytes.length, entries: synth.entries.length });
    expect(result.site).toEqual({ name: 'S', serial: '123' });
    expect(result.datasets).toHaveLength(2);
    const [a, b] = result.datasets;
    expect(a).toMatchObject({
      folder: 'ds-a',
      datasetId: 'ds-a',
      name: 'name-ds-a',
      device: 'M6-001',
      panoramaFormat: null,
      panoramaCount: 3,
      hiddenCount: 0,
      points: 15,
      plyVertices: 5,
    });
    expect(b).toMatchObject({ folder: 'ds-b', panoramaCount: 3, hiddenCount: 1, points: 15, plyVertices: 5 });
    expect(Object.keys(a ?? {}).sort()).toEqual(
      ['datasetId', 'device', 'folder', 'hiddenCount', 'name', 'panoramaCount', 'panoramaFormat', 'panoramas', 'plyVertices', 'points'].sort(),
    );
    expect(b?.panoramas).toEqual([
      { index: 0, name: '00000', position: [0, 0, 1.5], orientation: [1, 0, 0, 0], hidden: false },
      { index: 1, name: '00001', position: [1, 2, 1.5], orientation: [1, 0, 0, 0], hidden: true },
      { index: 2, name: '00002', position: [2, 4, 1.5], orientation: [1, 0, 0, 0], hidden: false },
    ]);
    expect(result.totals).toEqual({ datasets: 2, panoramas: 6, points: 30 });
    expect(result.warnings).toEqual([]);
  });

  it('UT-42 b VLX 型で panorama_visibility.json が無い', async () => {
    const synth = makeBundle({ type: 'VLX', datasets: [{ folder: 'u=ds1', panoramas: [{ name: '00000' }, { name: '00001' }], visibility: 'absent' }] });
    const path = await tmp.write('vlx.bundle', synth.bytes);
    const seen: BundleWarning[] = [];
    const result = await inspectBundle(path, { onWarning: (w) => seen.push(w) });
    const d = result.datasets[0];
    expect(d?.plyVertices).toBeNull();
    expect(d?.panoramaFormat).toBe('cubemap');
    expect(d?.panoramas.map((p) => p.hidden)).toEqual([null, null]);
    expect(d?.hiddenCount).toBe(0);
    const expected = [{ code: 'VISIBILITY_MISSING', params: { dataset: 'u=ds1', panorama: '', entry: 'u=ds1/panorama_visibility.json' } }];
    expect(result.warnings).toEqual(expected);
    expect(seen).toEqual(expected);
  });

  it('UT-42 補 点群の無いデータセットの points は null で、合計には 0 として数える', async () => {
    const synth = makeBundle({ datasets: [{ folder: 'ds-a', cloud: null, ply: null }] });
    const path = await tmp.write('site.bundle', synth.bytes);
    const result = await inspectBundle(path);
    expect(result.datasets[0]?.points).toBeNull();
    expect(result.datasets[0]?.plyVertices).toBeNull();
    expect(result.totals).toEqual({ datasets: 1, panoramas: 3, points: 0 });
  });
});

describe('UT-W10 Bundle.open は構造の JSON だけを解凍し、nvr・octree.bin・PLY の本体を開かない', () => {
  it('UT-W10 解凍して読んだエントリは構造の JSON だけ', async () => {
    const synth = makeBundle();
    const path = await tmp.write('site.bundle', synth.bytes);
    const read: string[] = [];
    const record = (entry: unknown): void => {
      read.push(typeof entry === 'number' ? (synth.entries[entry]?.name as string) : (entry as { name: string }).name);
    };
    const original = {
      openReadStream: ZipReader.prototype.openReadStream,
      openRawStream: ZipReader.prototype.openRawStream,
      extractToFile: ZipReader.prototype.extractToFile,
    };
    const raw: string[] = [];
    const extracted: string[] = [];
    vi.spyOn(ZipReader.prototype, 'openReadStream').mockImplementation(function (this: ZipReader, entry) {
      record(entry);
      return original.openReadStream.call(this, entry);
    });
    vi.spyOn(ZipReader.prototype, 'openRawStream').mockImplementation(function (this: ZipReader, entry) {
      raw.push(String(entry));
      return original.openRawStream.call(this, entry);
    });
    vi.spyOn(ZipReader.prototype, 'extractToFile').mockImplementation(function (this: ZipReader, entry, dest) {
      extracted.push(String(entry));
      return original.extractToFile.call(this, entry, dest);
    });

    const bundle = await Bundle.open(path);
    await bundle.close();

    const expected = ['bundle_123.json'];
    for (const f of ['ds-a', 'ds-b']) {
      expected.push(
        `${f}/dataset.json`,
        `${f}/alignment.json`,
        `${f}/pano/info.list`,
        `${f}/info/00000-info.json`,
        `${f}/info/00001-info.json`,
        `${f}/info/00002-info.json`,
        `${f}/panorama_visibility.json`,
        `${f}/cloud/metadata.json`,
      );
    }
    expect([...new Set(read)].sort()).toEqual(expected.sort());
    expect(read).toHaveLength(expected.length);
    expect(raw).toEqual([]);
    expect(extracted).toEqual([]);
  });
});

describe('UT-W11 PLY のヘッダは解凍の先頭 64 KiB の中に end_header の行末があれば読め、無ければ PLY_FORMAT', () => {
  /** end_header の \n がちょうど target バイト目(1 始まり)に来る PLY。 */
  function plyWithHeaderLength(target: number): MakePlyOptions {
    const base = makePly({ comments: [''] }).headerLength;
    const options: MakePlyOptions = { comments: ['x'.repeat(target - base)] };
    expect(makePly(options).headerLength).toBe(target);
    return options;
  }

  it('UT-W11 a end_header の \\n がちょうど 65,536 バイト目なら頂点数を返す', async () => {
    const { bundle } = await openSynth(single({ folder: 'ds-a', ply: plyWithHeaderLength(PLY_HEADER_LIMIT) }));
    try {
      expect(PLY_HEADER_LIMIT).toBe(65536);
      expect(await bundle.readPlyVertexCount(0)).toBe(5);
    } finally {
      await bundle.close();
    }
  });

  it('UT-W11 b 65,537 バイト目なら PLY_FORMAT', async () => {
    const { bundle } = await openSynth(single({ folder: 'ds-a', ply: plyWithHeaderLength(PLY_HEADER_LIMIT + 1) }));
    try {
      const err = await caught(() => bundle.readPlyVertexCount(0));
      expect(err.code).toBe('PLY_FORMAT');
      expect(err.params['entry']).toBe('ds-a/pointcloud-pcs.ply');
    } finally {
      await bundle.close();
    }
  });

  it('UT-W11 c end_header が無ければ PLY_FORMAT', async () => {
    const { bundle } = await openSynth(single({ folder: 'ds-a', ply: { omitEndHeader: true } }));
    try {
      const err = await caught(() => bundle.readPlyVertexCount(0));
      expect(err.code).toBe('PLY_FORMAT');
      expect(err.params['entry']).toBe('ds-a/pointcloud-pcs.ply');
    } finally {
      await bundle.close();
    }
  });
});

describe('Bundle.open の入力の検査(仕様のケースに無い分岐)', () => {
  it('入力が無い・フォルダなら INPUT_NOT_FOUND', async () => {
    const missing = `${tmp.path}/none.bundle`;
    expect((await caught(() => Bundle.open(missing))).params).toEqual({ path: missing });
    expect((await caught(() => Bundle.open(tmp.path))).code).toBe('INPUT_NOT_FOUND');
  });

  it('構造の JSON が JSON として読めなければ STRUCTURE_MISSING(params にエントリ名)', async () => {
    const synth = makeBundle(single({ folder: 'ds-a' }));
    const broken = makeBundle({
      ...single({ folder: 'ds-a' }),
      entryOptions: (e) => (e.name === 'ds-a/dataset.json' ? { ...e, data: '{' } : e),
    });
    expect(synth.entries.length).toBe(broken.entries.length);
    const path = await tmp.write('broken.bundle', broken.bytes);
    const err = await caught(() => Bundle.open(path));
    expect(err.code).toBe('STRUCTURE_MISSING');
    expect(err.params['missing']).toBe('ds-a/dataset.json');
  });

  for (const [title, entry, data] of [
    ['bundle_<serial>.json の datasets が配列でない', 'bundle_123.json', '{"name":"S","serial":"123","datasets":"ds-a"}'],
    ['info の JSON の cam_head.position が 3 個の数でない', 'ds-a/info/00001-info.json', '{"cam_head":{"position":[1,2],"quaternion":[1,0,0,0]}}'],
    ['panorama_visibility.json が配列でない', 'ds-a/panorama_visibility.json', '{}'],
  ] as const) {
    it(`${title}なら STRUCTURE_MISSING(params にエントリ名)`, async () => {
      const path = await tmp.write(
        'broken.bundle',
        makeBundle({ ...single({ folder: 'ds-a' }), entryOptions: (e) => (e.name === entry ? { ...e, data } : e) }).bytes,
      );
      const err = await caught(() => Bundle.open(path));
      expect(err.code).toBe('STRUCTURE_MISSING');
      expect(err.params['missing']).toBe(entry);
    });
  }

  it('serial が無ければファイル名から取り、構造の JSON の先頭の BOM を許す', async () => {
    const { bundle } = await openSynth({
      ...single({ folder: 'ds-a' }),
      entryOptions: (e) =>
        e.name === 'bundle_123.json'
          ? { ...e, data: '\ufeff{"name":"S","datasets":["ds-a"]}' }
          : e,
    });
    try {
      expect(bundle.site.serial).toBe('123');
      expect(dataset(bundle).folder).toBe('ds-a');
    } finally {
      await bundle.close();
    }
  });

  it('dataset.json に dataset・device・artifacts が無ければ datasetId・name は空文字、機種・型の元の値は null', async () => {
    const { bundle } = await openSynth({
      ...single({ folder: 'ds-a' }),
      entryOptions: (e) => (e.name === 'ds-a/dataset.json' ? { ...e, data: '{}' } : e),
    });
    try {
      expect(dataset(bundle)).toMatchObject({ datasetId: '', name: '', device: null, panoramaFormatRaw: null, panoramaFormat: 'equirect' });
    } finally {
      await bundle.close();
    }
  });

  it('範囲外のデータセットの位置は INTERNAL', async () => {
    const { bundle } = await openSynth();
    try {
      expect((await caught(() => bundle.openCloud(9, tmp.path))).code).toBe('INTERNAL');
      expect((await caught(() => bundle.openPanoramaNvr(0, 9))).code).toBe('INTERNAL');
    } finally {
      await bundle.close();
    }
  });
});

/** info/<n>-info.json を書き換えるデータセット(makeBundle の info: false と extraEntries で置く)。 */
function infoDataset(folder: string, infos: readonly unknown[], siteTransform?: Readonly<Record<string, unknown>>): SynthDatasetSpec {
  return {
    folder,
    ...(siteTransform === undefined ? {} : { siteTransform }),
    panoramas: infos.map((_, i) => ({ name: String(i).padStart(5, '0'), info: false })),
    extraEntries: infos.map((info, i) => ({ name: `info/${String(i).padStart(5, '0')}-info.json`, data: JSON.stringify(info) })),
  };
}

const CAM_HEAD = { position: [0, 0, 1.5], quaternion: [1, 0, 0, 0] };

function expectVec(actual: readonly number[] | null, expected: readonly number[]): void {
  expect(actual).not.toBeNull();
  expect(actual).toHaveLength(expected.length);
  expected.forEach((v, i) => expect(Math.abs((actual as readonly number[])[i]! - v)).toBeLessThanOrEqual(1e-9));
}

describe('UT-400 PanoramaInfo は info の JSON の footprint.position を footprint に、§4.3 の変換で移したものを siteFootprint に持つ', () => {
  it('UT-400 恒等と z 軸まわり +90°・並進 (1, 2, 3) のデータセット', async () => {
    const rot90 = { r11: 0, r12: -1, r13: 0, r21: 1, r22: 0, r23: 0, r31: 0, r32: 0, r33: 1, tx: 1, ty: 2, tz: 3 };
    const { bundle, warnings } = await openSynth({
      datasets: [
        infoDataset('ds-a', [{ cam_head: CAM_HEAD, footprint: { position: [1, 2, 0] } }]),
        infoDataset('ds-b', [{ cam_head: CAM_HEAD, footprint: { position: [1, 0, 0] } }], rot90),
      ],
    });
    try {
      const a = dataset(bundle, 0).panoramas[0]!;
      expect(a.footprint).toEqual([1, 2, 0]);
      expectVec(a.siteFootprint, [1, 2, 0]);
      const b = dataset(bundle, 1).panoramas[0]!;
      expect(b.footprint).toEqual([1, 0, 0]);
      expectVec(b.siteFootprint, [1, 3, 3]);
      expectVec(b.sitePosition, [1, 2, 4.5]);
      expect(warnings).toEqual([]);
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-401 footprint が無い・位置が 3 個の数でないときは footprint・siteFootprint とも null で、エラーにも警告にもしない', () => {
  it('UT-401 a〜g は null、h は [0, 0, 0]、他の値は footprint を変えない bundle と同じ', async () => {
    const footprints: readonly (unknown | 'absent')[] = [
      'absent',
      null,
      {},
      { position: [1, 2] },
      { position: [1, 2, 3, 4] },
      { position: [1, '2', 3] },
      { position: '1,2,3' },
      { position: [0, 0, 0] },
    ];
    const infos = footprints.map((f) => (f === 'absent' ? { cam_head: CAM_HEAD } : { cam_head: CAM_HEAD, footprint: f }));
    const plain = footprints.map(() => ({ cam_head: CAM_HEAD }));
    const { bundle, warnings } = await openSynth({
      datasets: [infoDataset('ds-a', infos.slice(0, 3)), infoDataset('ds-b', infos.slice(3))],
    });
    const control = await Bundle.open(await tmp.write('plain.bundle', makeBundle({
      datasets: [infoDataset('ds-a', plain.slice(0, 3)), infoDataset('ds-b', plain.slice(3))],
    }).bytes));
    try {
      const all = bundle.datasets.flatMap((d) => d.panoramas.map((p) => ({ key: `${d.folder}/${p.name}`, p })));
      const nulls = all.filter(({ p }) => p.footprint === null && p.siteFootprint === null).map(({ key }) => key);
      expect(nulls).toEqual(['ds-a/00000', 'ds-a/00001', 'ds-a/00002', 'ds-b/00000', 'ds-b/00001', 'ds-b/00002', 'ds-b/00003']);
      const h = dataset(bundle, 1).panoramas[4]!;
      expect(h.footprint).toEqual([0, 0, 0]);
      expect(warnings).toEqual([]);
      const strip = (b: Bundle) =>
        b.datasets.flatMap((d) => d.panoramas.map((p) => ({ s: p.sitePosition, q: p.siteQuaternion, h: p.hidden })));
      expect(strip(bundle)).toEqual(strip(control));
    } finally {
      await bundle.close();
      await control.close();
    }
  });
});
