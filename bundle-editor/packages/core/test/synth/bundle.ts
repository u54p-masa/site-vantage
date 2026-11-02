// 合成の bundle(詳細設計 §2.2・§5.7)。上の部品(makeZip・makeNvr・makePotree・makePly)を組む。
// M6 型(フォルダ名 = dataset_id・正距円筒・PLY あり)と VLX 型(<uuid>=<dataset_id>・キューブ・PLY なし)。
import { makeNvr, type SynthNvr } from './nvr.ts';
import { makePly, type MakePlyOptions, type SynthPly } from './ply.ts';
import { makePotree, type MakePotreeOptions, type SynthPotree } from './potree.ts';
import { makeZip, type SynthZip, type SynthZipEntry } from './zip.ts';

export type SynthVec3 = readonly [number, number, number];
/** [w, x, y, z]。 */
export type SynthQuat = readonly [number, number, number, number];

/** 恒等の site_transform。 */
export const IDENTITY_SITE_TRANSFORM = {
  r11: 1, r12: 0, r13: 0,
  r21: 0, r22: 1, r23: 0,
  r31: 0, r32: 0, r33: 1,
  tx: 0, ty: 0, tz: 0,
} as const;

export interface SynthPanoramaSpec {
  /** 元の桁の文字列("00000")。 */
  readonly name: string;
  readonly position?: SynthVec3;
  readonly quaternion?: SynthQuat;
  /** panorama_visibility.json の hidden。'absent' はその id を書かない(既定 false)。 */
  readonly hidden?: boolean | 'absent';
  /** nvr の中身。null は nvr のエントリを置かない(既定は makeNvr の型どおり)。 */
  readonly nvr?: Buffer | null;
  /** false なら info/<n>-info.json を置かない。 */
  readonly info?: boolean;
}

export type CloudFile = 'metadata' | 'hierarchy' | 'octree';

export interface SynthDatasetSpec {
  /** フォルダ名(bundle_<serial>.json の datasets の値)。 */
  readonly folder: string;
  /** 既定はフォルダ名の = より後ろ(無ければフォルダ名)。 */
  readonly datasetId?: string;
  readonly name?: string;
  readonly device?: string;
  /** dataset.dataset_uuid。null は書かない(既定は書かない)。文字列以外も置ける。 */
  readonly datasetUuid?: unknown;
  /** artifacts.panorama_format。null は書かない(既定は M6 で書かず、VLX で cubemap)。 */
  readonly panoramaFormat?: string | null;
  /** alignment.json の site_transform。null は null を書き、'absent' は alignment.json を置かない。 */
  readonly siteTransform?: Readonly<Record<string, unknown>> | null | 'absent';
  /** 既定は 00000〜00002 の 3 件。 */
  readonly panoramas?: readonly SynthPanoramaSpec[];
  /** pano/info.list の中身の上書き。null は info.list を置かない。 */
  readonly infoListText?: string | null;
  /** panorama_visibility.json の上書き。'absent' は置かない。 */
  readonly visibility?: 'absent' | readonly unknown[];
  /** 点群。null は置かない(既定は makePotree の既定。VLX は属性 position・intensity・rgb)。 */
  readonly cloud?: MakePotreeOptions | null;
  /** cloud/ の 3 エントリのうち置かないもの。 */
  readonly omitCloud?: readonly CloudFile[];
  /** PLY。null は置かない(既定は M6 で makePly の既定、VLX で null)。 */
  readonly ply?: MakePlyOptions | null;
  /** false なら dataset.json を置かない。 */
  readonly datasetJson?: boolean;
  /** dataset.json を 2 つ置く(2 つ目の name は second)。 */
  readonly duplicateDatasetJson?: boolean;
  /** metadata-backup/dataset.json(name "backup")と metadata-backup/alignment.json(site_transform null)を置く。 */
  readonly metadataBackup?: boolean;
  /** フォルダの中に足すエントリ(名前はフォルダからの相対)。 */
  readonly extraEntries?: readonly SynthZipEntry[];
}

export interface MakeBundleOptions {
  /** 既定 M6。 */
  readonly type?: 'M6' | 'VLX';
  readonly name?: string;
  readonly serial?: string;
  /** 既定は型ごと(M6 は 2 件・2 件目の 00001 が hidden、VLX は 1 件・パノラマ 2 件)。 */
  readonly datasets?: readonly SynthDatasetSpec[];
  /** bundle_<serial>.json の datasets の上書き(一覧にあるのにエントリが無いフォルダの変種など)。 */
  readonly listedFolders?: readonly string[];
  /** 'absent' は bundle_<serial>.json を置かず、'duplicate' は別の serial のものをもう 1 つ置く(NVD の形は makeNvd)。 */
  readonly bundleJson?: 'normal' | 'absent' | 'duplicate';
  /** maps/building_1/maps-0.nvr(地図の nvr)を置く。 */
  readonly mapsNvr?: boolean;
  /** 最後に足すエントリ。 */
  readonly extraEntries?: readonly SynthZipEntry[];
  /** エントリごとの書き方を変える(格納・データディスクリプタ・CRC のずれなど)。 */
  readonly entryOptions?: (entry: SynthZipEntry, index: number) => SynthZipEntry;
  /** エントリの並びを変える(点群のまとまりの交差など)。 */
  readonly reorder?: (entries: readonly SynthZipEntry[]) => SynthZipEntry[];
  readonly comment?: string;
}

export interface SynthBundleDataset {
  readonly folder: string;
  readonly spec: SynthDatasetSpec;
  /** パノラマの名前("00000")→ nvr。 */
  readonly nvrs: ReadonlyMap<string, SynthNvr | Buffer>;
  readonly potree: SynthPotree | null;
  readonly ply: SynthPly | null;
}

export interface SynthBundle {
  readonly bytes: Buffer;
  readonly zip: SynthZip;
  /** zip に渡したエントリ(並び替えと entryOptions の後)。 */
  readonly entries: readonly SynthZipEntry[];
  readonly name: string;
  readonly serial: string;
  readonly datasets: readonly SynthBundleDataset[];
}

const json = (v: unknown): string => JSON.stringify(v);

const defaultPanoramas = (count: number): SynthPanoramaSpec[] =>
  Array.from({ length: count }, (_, i) => ({ name: String(i).padStart(5, '0') }));

/** 型ごとの既定のデータセット。 */
export function defaultDatasets(type: 'M6' | 'VLX'): SynthDatasetSpec[] {
  if (type === 'VLX') {
    return [{ folder: '0f8e2c1a-7d4b-4e1f-9a3c-5b6d7e8f9a0b=ds1', panoramas: defaultPanoramas(2) }];
  }
  return [
    { folder: 'ds-a', panoramas: defaultPanoramas(3) },
    { folder: 'ds-b', panoramas: [{ name: '00000' }, { name: '00001', hidden: true }, { name: '00002' }] },
  ];
}

export function makeBundle(options: MakeBundleOptions = {}): SynthBundle {
  const type = options.type ?? 'M6';
  const name = options.name ?? 'S';
  const serial = options.serial ?? '123';
  const specs = options.datasets ?? defaultDatasets(type);
  const listed = options.listedFolders ?? specs.map((d) => d.folder);
  const entries: SynthZipEntry[] = [];
  const datasets: SynthBundleDataset[] = [];

  const bundleJson = options.bundleJson ?? 'normal';
  if (bundleJson !== 'absent') entries.push({ name: `bundle_${serial}.json`, data: json({ name, serial, datasets: listed }) });
  if (bundleJson === 'duplicate') entries.push({ name: `bundle_${serial}9.json`, data: json({ name, serial: `${serial}9`, datasets: listed }) });

  for (const d of specs) {
    const f = d.folder;
    const format = d.panoramaFormat === undefined ? (type === 'VLX' ? 'cubemap' : null) : d.panoramaFormat;
    const nvrFormat = format === 'cubemap' ? 'cubemap' : 'equirect';
    const datasetId = d.datasetId ?? (f.includes('=') ? f.slice(f.indexOf('=') + 1) : f);
    const datasetBody = {
      dataset: {
        dataset_id: datasetId,
        name: d.name ?? `name-${datasetId}`,
        ...(d.datasetUuid === undefined || d.datasetUuid === null ? {} : { dataset_uuid: d.datasetUuid }),
      },
      artifacts: format === null ? {} : { panorama_format: format },
      device: { serial: d.device ?? (type === 'VLX' ? 'VLX-G11' : 'M6-001') },
    };
    if (d.datasetJson !== false) entries.push({ name: `${f}/dataset.json`, data: json(datasetBody) });
    if (d.duplicateDatasetJson) {
      entries.push({ name: `${f}/dataset.json`, data: json({ ...datasetBody, dataset: { dataset_id: datasetId, name: 'second' } }) });
    }
    if (d.siteTransform !== 'absent') {
      const st = d.siteTransform === undefined ? IDENTITY_SITE_TRANSFORM : d.siteTransform;
      entries.push({
        name: `${f}/alignment.json`,
        data: json({ transform: IDENTITY_SITE_TRANSFORM, name: datasetId, parent: { site_transform: null }, site_transform: st }),
      });
    }

    const panoramas = d.panoramas ?? defaultPanoramas(3);
    panoramas.forEach((p, i) => {
      if (p.info === false) return;
      entries.push({
        name: `${f}/info/${p.name}-info.json`,
        data: json({ cam_head: { position: p.position ?? [i, 2 * i, 1.5], quaternion: p.quaternion ?? [1, 0, 0, 0] } }),
      });
    });
    if (d.infoListText !== null) {
      entries.push({ name: `${f}/pano/info.list`, data: d.infoListText ?? panoramas.map((p) => `${p.name}-info.json\n`).join('') });
    }
    const nvrs = new Map<string, SynthNvr | Buffer>();
    for (const p of panoramas) {
      if (p.nvr === null) continue;
      const nvr = p.nvr ?? makeNvr({ format: nvrFormat });
      nvrs.set(p.name, nvr);
      entries.push({ name: `${f}/pano/${p.name}.nvr`, data: Buffer.isBuffer(nvr) ? nvr : nvr.bytes });
    }
    if (d.visibility !== 'absent') {
      const vis =
        d.visibility ??
        panoramas
          .filter((p) => p.hidden !== 'absent')
          .map((p) => ({ hidden: p.hidden === true, id: Number(p.name), user_hidden: false }));
      entries.push({ name: `${f}/panorama_visibility.json`, data: json(vis) });
    }

    let potree: SynthPotree | null = null;
    if (d.cloud !== null) {
      potree = makePotree(
        d.cloud ?? (type === 'VLX' ? { attributes: ['position', 'intensity', 'rgb'] } : {}),
      );
      const omit = new Set(d.omitCloud ?? []);
      if (!omit.has('metadata')) entries.push({ name: `${f}/cloud/metadata.json`, data: potree.metadataText });
      if (!omit.has('hierarchy')) entries.push({ name: `${f}/cloud/hierarchy.bin`, data: potree.hierarchy });
      if (!omit.has('octree')) entries.push({ name: `${f}/cloud/octree.bin`, data: potree.octree });
    }

    let ply: SynthPly | null = null;
    const plyOptions = d.ply === undefined ? (type === 'VLX' ? null : {}) : d.ply;
    if (plyOptions !== null) {
      ply = makePly(plyOptions);
      entries.push({ name: `${f}/pointcloud-pcs.ply`, data: ply.bytes });
    }

    if (d.metadataBackup) {
      entries.push({ name: `${f}/metadata-backup/dataset.json`, data: json({ ...datasetBody, dataset: { dataset_id: datasetId, name: 'backup' } }) });
      entries.push({ name: `${f}/metadata-backup/alignment.json`, data: json({ site_transform: null }) });
    }
    for (const e of d.extraEntries ?? []) {
      entries.push({ ...e, name: typeof e.name === 'string' ? `${f}/${e.name}` : Buffer.concat([Buffer.from(`${f}/`), e.name]) });
    }
    datasets.push({ folder: f, spec: d, nvrs, potree, ply });
  }

  if (options.mapsNvr) entries.push({ name: 'maps/building_1/maps-0.nvr', data: makeNvr({ format: 'equirect', entryCount: 4 }).bytes });
  entries.push(...(options.extraEntries ?? []));

  const reordered = options.reorder ? options.reorder(entries) : entries;
  const finalEntries = options.entryOptions ? reordered.map((e, i) => options.entryOptions!(e, i)) : reordered;
  const zip = makeZip(finalEntries, options.comment === undefined ? {} : { comment: options.comment });
  return { bytes: zip.bytes, zip, entries: finalEntries, name, serial, datasets };
}

/** makeNvd の既定のフォルダ(<uuid>=<dataset_id>)。 */
export const NVD_FOLDER = 'u=d1';
export const NVD_UUID = 'uuid-1';

/** NVD にあって加工しないエントリ(test-unit/nvd.yml の冒頭。フォルダからの相対)。 */
export const NVD_EXTRA_ENTRIES: readonly SynthZipEntry[] = [
  { name: 'qualitymap.png', data: Buffer.from([1, 2, 3]) },
  { name: 'maps/qualitymap_small.png', data: Buffer.from([4, 5, 6]) },
  { name: 'mapped_space/a', data: 'mapped' },
  { name: 'artifacts/trace.csv', data: 'trace' },
  { name: 'logs/a', data: 'log' },
  { name: 'pano/pano_masks/a.png', data: Buffer.from([7, 8, 9]) },
];

/**
 * 合成 NVD(§2.34.2): 全エントリが 1 つのフォルダの下で、bundle_*.json・alignment.json・panorama_visibility.json・PLY が無く、
 * panorama_format が equirectangular。上書きはデータセットの指定で渡す(alignment.json を置く変種は siteTransform)。
 */
export function makeNvd(dataset: Partial<SynthDatasetSpec> = {}, options: Omit<MakeBundleOptions, 'datasets' | 'bundleJson' | 'type'> = {}): SynthBundle {
  return makeBundle({
    ...options,
    type: 'M6',
    bundleJson: 'absent',
    datasets: [
      {
        folder: NVD_FOLDER,
        name: 'nvd-name',
        datasetUuid: NVD_UUID,
        panoramaFormat: 'equirectangular',
        siteTransform: 'absent',
        visibility: 'absent',
        ply: null,
        panoramas: defaultPanoramas(2),
        extraEntries: NVD_EXTRA_ENTRIES,
        ...dataset,
      },
    ],
  });
}

/** 合成 bundle M の変種の指定。データセットの上書き(両方のデータセットに当てる)と、M 全体の変種。 */
export interface BundleMVariant extends Partial<SynthDatasetSpec> {
  /** extra/dup.txt を 2 件足す(同名のエントリの変種。既定の M は同名のエントリを持たない)。 */
  readonly duplicateEntry?: boolean;
}

/**
 * 合成 bundle M(test-unit/pipeline.yml の冒頭): M6 型・データセット 2 件(各パノラマ 2 件・点群は木 T・PLY あり)、
 * maps/ の地図 nvr、metadata-backup/ の同名ファイル、データディスクリプタ付きのエントリ、UTF-8 フラグの名前、
 * 格納(方式 0)のエントリを含む。同名のエントリは既定では持たず、duplicateEntry: true で extra/dup.txt を 2 件足す。
 */
export function bundleMOptions(variant: BundleMVariant = {}): MakeBundleOptions {
  const { duplicateEntry, ...overrides } = variant;
  return {
    type: 'M6',
    datasets: [
      { folder: 'ds-a', panoramas: defaultPanoramas(2), metadataBackup: true, ...overrides },
      { folder: 'ds-b', panoramas: [{ name: '00000' }, { name: '00001', hidden: true }], ...overrides },
    ],
    mapsNvr: true,
    extraEntries: [
      { name: 'extra/descriptor.json', data: json({ a: 1 }), dataDescriptor: true },
      { name: 'extra/日本語の名前.txt', data: 'utf8', utf8: true },
      ...(duplicateEntry === true
        ? [
            { name: 'extra/dup.txt', data: 'first' },
            { name: 'extra/dup.txt', data: 'second' },
          ]
        : []),
      { name: 'extra/stored.bin', data: Buffer.from([1, 2, 3, 4, 5]), method: 0 },
    ],
  };
}

export function makeBundleM(variant: BundleMVariant = {}): SynthBundle {
  return makeBundle(bundleMOptions(variant));
}

/** 合成 bundle V(test-unit/pipeline.yml の冒頭): VLX 型・データセット 1 件(キューブのパノラマ 2 件・属性 position・intensity・rgb・PLY なし)。 */
export function makeBundleV(): SynthBundle {
  return makeBundle({ type: 'VLX' });
}
