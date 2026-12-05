// Backend の bundle の入口(詳細設計 §72.6)。見本の bundle と本物の BundleReader を、偽の ReaderChild で BundleReaderClient につなぐ。
import { brotliDecompressSync } from 'node:zlib';
import { zipSync } from 'fflate';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SAMPLE_NVD_UUID, SAMPLE_SERIAL, type SampleBundle, makeSampleBundle, makeSampleNvd } from '../../../e2e/fake-ivion/sample-bundle.ts';
import { BUNDLE_SITE_ID } from '../../../src/main/bundle/bundle-rows.ts';
import { BundleSession } from '../../../src/main/bundle/bundle-session.ts';
import { BUNDLE_STAT_TIMEOUT_MS, BundleStore, bundleRecordKey, bundleScopeUrl, isRegularFile } from '../../../src/main/bundle/bundle-store.ts';
import { BundleReaderClient, type ExtractEvent, READER_START_TIMEOUT_MS } from '../../../src/main/bundle/reader-client.ts';
import type { BundleSummary } from '../../../src/main/bundle/reader-protocol.ts';
import { BundleReader, type BundleReaderDeps } from '../../../src/main/bundle/reader/bundle-reader.ts';
import { WORK_FREE_MARGIN_BYTES, WorkStore } from '../../../src/main/bundle/reader/work-store.ts';
import { type BackendDeps, registerIpc } from '../../../src/main/ipc.ts';
import { MaskBackend, registerMaskIpc } from '../../../src/main/mask/mask-backend.ts';
import { MEASURE_DIR } from '../../../src/main/measure-store.ts';
import { PhysicsIndexStore } from '../../../src/main/physics-index-store.ts';
import { SiteSession } from '../../../src/main/site-session.ts';
import { PHYSICS_INDEX_FORMAT, type PhysicsIndexKey } from '../../../src/shared/model-physics.ts';
import { BUNDLE_CAPABILITIES, type BundleProgress, CHANNELS, type ConnectivityChanged, IVION_CAPABILITIES } from '../../../src/shared/bridge-api.ts';
import type { ReaderOverlapMessage } from '../../../src/shared/overlap-api.ts';
import { readHierarchyChunk } from '../../../src/shared/potree-hierarchy.ts';
import { type BackendHarness, loggedIn, makeBackend } from '../backend-harness.ts';
import { fakeIpcMain } from '../fake-electron.ts';
import { useTmp } from '../helpers.ts';
import { json } from '../ivion-fake.ts';
import { ManualChild, ReaderBackedChild } from './reader-harness.ts';

const tmp = useTmp();
const T = { timeout: 60_000 };
let sample: SampleBundle;
let other: SampleBundle;
beforeAll(async () => {
  sample = await makeSampleBundle();
  other = await makeSampleBundle({ serial: 'sv-sample-0002' });
}, 120_000);

const file = (name: string): Buffer => sample.files.get(`${sample.datasetFolder}/${name}`)!;
const measurement = { id: 'm1', kind: 'point', name: 'n', visible: true, points: [[1, 2, 3]], createdAt: 0 } as const;

const kindOf = async (p: Promise<unknown> | (() => unknown)): Promise<string | null> => {
  try {
    await (typeof p === 'function' ? p() : p);
    return null;
  } catch (error) {
    return (error as { kind?: string }).kind ?? 'unknown';
  }
};

interface Harness extends BackendHarness {
  readonly bundles: BundleStore;
  readonly children: (ReaderBackedChild | ManualChild)[];
  readonly clients: BundleReaderClient[];
  readonly progress: BundleProgress[];
  /** overlapReceived に届いた組(handle と読み取りプロセスの知らせ。§74.3.1)。 */
  readonly overlaps: (readonly [number, ReaderOverlapMessage])[];
  /** overlapReceived が呼ばれた時の overlapBundle()?.handle(本物の OverlapBackend が受け取る前提。§74.3.1)。 */
  readonly overlapCurrent: (number | null)[];
  readonly connectivity: ConnectivityChanged[];
  readonly hooks: { readonly viewer: Hook; readonly ai: Hook; readonly mesh: Hook; readonly tiled: Hook; readonly bim: Hook; readonly plates: Hook; readonly bundleClosed: ReturnType<typeof vi.fn> };
  pick: string | null;
  /** 次の openReader で使う子を作る(既定は本物の BundleReader)。 */
  makeChild: () => ReaderBackedChild | ManualChild;
  place(bytes: Buffer, name?: string): string;
}

type Hook = Record<'siteOpened' | 'siteClosed' | 'sessionLost', ReturnType<typeof vi.fn>>;
const hook = (): Hook => ({ siteOpened: vi.fn(), siteClosed: vi.fn(), sessionLost: vi.fn() });

let harnesses: Harness[] = [];
afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    h.b.siteClose();
    // 読み取りの側の後始末(closed)を待つ。
    for (const c of h.children) if (c instanceof ReaderBackedChild) await c.closed;
  }
});

function harness(options: { readonly readerDeps?: BundleReaderDeps; readonly routes?: Parameters<typeof makeBackend>[1]; readonly fileExists?: BackendDeps['fileExists']; readonly physicsIndex?: BackendDeps['physicsIndex'] } = {}): Harness {
  const dir = tmp();
  const children: Harness['children'] = [];
  const clients: BundleReaderClient[] = [];
  const progress: BundleProgress[] = [];
  const overlaps: (readonly [number, ReaderOverlapMessage])[] = [];
  const overlapCurrent: (number | null)[] = [];
  const connectivity: ConnectivityChanged[] = [];
  const hooks = { viewer: hook(), ai: { ...hook(), instanceRemoved: vi.fn(async () => undefined), settingsChanged: vi.fn() }, mesh: hook(), tiled: hook(), bim: hook(), plates: hook(), bundleClosed: vi.fn() };
  let bundles!: BundleStore;
  // 試験が後から替える値(openReader と pickBundle はこれを読む)。
  const state = { pick: null as string | null, makeChild: (): ReaderBackedChild | ManualChild => new ReaderBackedChild(options.readerDeps) };
  const m = makeBackend(dir, options.routes, {
    deps: (settings): Partial<BackendDeps> => {
      bundles = new BundleStore(settings);
      return {
        bundles,
        pickBundle: async () => state.pick,
        openReader: ({ onExtract, onExit, onOverlap }) => {
          const child = state.makeChild();
          children.push(child);
          const client = new BundleReaderClient(child, onExtract, onExit, onOverlap);
          vi.spyOn(client, 'close');
          clients.push(client);
          return client;
        },
        bundleWorkRoot: join(dir, 'bundle-work'),
        sendBundleProgress: (e) => void progress.push(e),
        overlapReceived: (handle, message) => {
          overlaps.push([handle, message]);
          overlapCurrent.push(m.b.overlapBundle()?.handle ?? null);
        },
        ...(options.fileExists === undefined ? {} : { fileExists: options.fileExists }),
        ...(options.physicsIndex === undefined ? {} : { physicsIndex: options.physicsIndex }),
        sendConnectivity: (e) => void connectivity.push(e),
        viewer: hooks.viewer as unknown as NonNullable<BackendDeps['viewer']>,
        ai: hooks.ai as unknown as NonNullable<BackendDeps['ai']>,
        mesh: hooks.mesh as unknown as NonNullable<BackendDeps['mesh']>,
        tiled: hooks.tiled as unknown as NonNullable<BackendDeps['tiled']>,
        bim: hooks.bim as unknown as NonNullable<BackendDeps['bim']>,
        plates: hooks.plates as unknown as NonNullable<BackendDeps['plates']>,
        bundleClosed: hooks.bundleClosed,
      };
    },
  });
  let n = 0;
  const h = Object.assign(m, {
    bundles,
    children,
    clients,
    progress,
    overlaps,
    overlapCurrent,
    connectivity,
    hooks,
    place(bytes: Buffer, name = `b${++n}.bundle`): string {
      const path = join(dir, name);
      writeFileSync(path, bytes);
      return path;
    },
  }) as unknown as Harness;
  Object.defineProperties(h, {
    pick: { get: () => state.pick, set: (v: string | null) => void (state.pick = v) },
    makeChild: { get: () => state.makeChild, set: (v: () => ReaderBackedChild | ManualChild) => void (state.makeChild = v) },
  });
  harnesses.push(h);
  return h;
}

/** siteOpen がファイルの確かめ(非同期。§72.6.4)を終えて n 個目の読み取りプロセスを起こすまで待つ。 */
const untilReaders = (h: Harness, n: number) => vi.waitFor(() => expect(h.clients).toHaveLength(n), { timeout: 5000, interval: 1 });

/** 見本を置いて行を足し、選ぶ。 */
async function addAndSelect(h: Harness, bytes: Buffer = sample.bytes, name?: string) {
  h.pick = h.place(bytes, name);
  const view = (await h.b.bundlesAdd())!;
  h.b.instancesSelect(view.id);
  return view;
}

describe('UT-9302 bundlesAdd は pickBundle のパスで行を足し、instancesList に kind が bundle の行が出る', () => {
  it('取り消し(null)は行を足さずに null', async () => {
    const h = harness();
    h.pick = null;
    expect(await h.b.bundlesAdd()).toBeNull();
    expect(h.bundles.list()).toEqual([]);
    h.pick = h.place(sample.bytes, '現場.bundle');
    const view = await h.b.bundlesAdd();
    expect(view).toEqual({ id: h.bundles.list()[0]!.id, kind: 'bundle', url: '', name: '現場', path: h.pick, missing: false, auth: 'loggedIn', connectivity: 'online', reason: null, lastOnlineAt: null });
    const ivion = h.b.instancesAdd('https://x.example/iv', 'X');
    expect(ivion.kind).toBe('ivion');
    // IVION の行の後に bundle の行。
    expect((await h.b.instancesList()).instances.map((i) => i.kind)).toEqual(['ivion', 'bundle']);
    expect((await h.b.instancesList()).instances[1]).toEqual(view);
    // 中身は確かめない(確かめは開くとき)。
    h.pick = h.place(Buffer.from('zip ではない'), 'bad.bundle');
    expect((await h.b.bundlesAdd())?.name).toBe('bad');
    expect(h.children).toHaveLength(0);
  });
});

describe('UT-9303 bundle の行を選んで開く', () => {
  it('sitesList は 1 件、siteOpen は datasets 1 件・recordKey・capabilities は BUNDLE_CAPABILITIES(poi・geoRef・cache だけ false)。通信は 0 回', T, async () => {
    const h = harness();
    h.pick = h.place(sample.bytes);
    const view = (await h.b.bundlesAdd())!;
    expect(h.b.instancesSelect(view.id)).toEqual({ state: 'loggedIn' });
    expect((await h.b.instancesList()).selectedId).toBe(view.id);
    expect(await h.b.sitesList()).toEqual({ sites: [{ id: BUNDLE_SITE_ID, name: view.name, description: '' }] });
    const opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(opened.datasets).toHaveLength(1);
    expect(opened.recordKey).toBe(bundleRecordKey(SAMPLE_SERIAL));
    expect(opened.capabilities).toEqual(BUNDLE_CAPABILITIES);
    const { poi, geoRef, cache, ...others } = opened.capabilities;
    expect([poi, geoRef, cache]).toEqual([false, false, false]);
    expect(Object.values(others).every((v) => v === true)).toBe(true);
    // 開く口の誤り: ほかのサイトの ID・認証の口。
    expect(await kindOf(h.b.siteOpen(7))).toBe('invalidArgument');
    expect(await kindOf(() => h.b.authStart())).toBe('invalidArgument');
    expect(h.f.calls).toHaveLength(0);
  });
});

describe('UT-9304 開いた後の読みと、サイトを開いた知らせ', () => {
  it('datasetOpen・cloudReadHierarchy・cloudReadNode・siteModel が見本の値。viewer・AI・メッシュと 3D モデルの聞き手に知らせる', T, async () => {
    const h = harness();
    const changes: unknown[] = [];
    h.b.onSiteChanged((s) => void changes.push(s));
    await addAndSelect(h);
    const { handle } = await h.b.siteOpen(BUNDLE_SITE_ID);
    const ds = await h.b.datasetOpen(handle, 1);
    const size = ds.metadata.firstChunkSize;
    const read = { handle, datasetId: 1, layer: 'cloud' as const, offset: 0, size, requestId: 1 };
    const root = await h.b.cloudReadHierarchy(read);
    expect(Buffer.from(root)).toEqual(file('cloud/hierarchy.bin').subarray(0, size));
    const node = readHierarchyChunk(root, 'r', false).nodes.find((x) => x.size !== null && x.size > 0)!;
    const expected = brotliDecompressSync(file('cloud/octree.bin').subarray(node.offset!, node.offset! + node.size!));
    const out = await h.b.cloudReadNode({ ...read, offset: node.offset!, size: node.size!, requestId: 2, expectedBytes: expected.byteLength });
    expect(Buffer.from(out)).toEqual(expected);
    expect((await h.b.siteModel(handle)).floors.map((f) => f.name)).toEqual(['1F']);
    expect(h.b.readStatsForTest().decompressedCount).toBe(1);
    expect(h.hooks.viewer.siteOpened).toHaveBeenCalledTimes(1);
    expect(h.hooks.viewer.siteOpened.mock.calls[0]![0]).toMatchObject({ handle, siteId: BUNDLE_SITE_ID, pinned: null, offline: false, disk: null });
    expect(h.hooks.ai.siteOpened).toHaveBeenCalledTimes(1);
    expect(h.hooks.mesh.siteOpened).toHaveBeenCalledTimes(1);
    // 3D モデルの聞き手には開いたことと閉じたことを知らせる(詳細設計 §72.10)。
    const scope = { instanceUrl: bundleScopeUrl(bundleRecordKey(SAMPLE_SERIAL)), siteId: BUNDLE_SITE_ID };
    expect(changes).toEqual([{ handle, scope }]);
    h.b.siteClose();
    expect(changes).toEqual([{ handle, scope }, null]);
    expect(h.hooks.viewer.siteClosed).toHaveBeenCalledTimes(1);
    expect(h.hooks.ai.siteClosed).toHaveBeenCalledTimes(1);
    expect(h.clients[0]!.close).toHaveBeenCalled();
    expect(await kindOf(() => h.b.datasetOpen(handle, 1))).toBe('aborted');
  });
});

describe('UT-9305 同じ serial の別のパスの bundle は記録を共有する', () => {
  it('計測を足して閉じ、別の行で開くと同じ計測が出る', T, async () => {
    const h = harness();
    await addAndSelect(h, sample.bytes, 'one.bundle');
    const first = await h.b.siteOpen(BUNDLE_SITE_ID);
    h.b.measurePut(first.handle, measurement);
    h.b.siteClose();
    // 閉じた後の計測の口は aborted(鍵を取り違えない)。
    expect(await kindOf(() => h.b.measureList(first.handle))).toBe('aborted');
    const second = await addAndSelect(h, sample.bytes, 'two.bundle');
    expect(h.bundles.list()).toHaveLength(2);
    const opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(opened.recordKey).toBe(first.recordKey);
    expect(h.b.measureList(opened.handle).measurements.map((x) => x.id)).toEqual(['m1']);
    expect(h.b.localSite(opened.handle)).toEqual({ instanceId: first.recordKey, siteId: BUNDLE_SITE_ID });
    expect(h.b.selectedInstanceId()).toBe(first.recordKey);
    expect(second.id).not.toBe(h.bundles.list()[0]!.id);
  });
});

describe('UT-9306 bundle の行を消しても記録は残る', () => {
  it('measurements/<鍵>/ が残り、足し直して開くと計測が出る', T, async () => {
    const h = harness();
    const view = await addAndSelect(h, sample.bytes, 'keep.bundle');
    const opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    h.b.measurePut(opened.handle, measurement);
    await h.b.instancesRemove(view.id);
    expect(await h.b.instancesList()).toEqual({ instances: [], selectedId: null });
    expect(h.clients[0]!.close).toHaveBeenCalled();
    expect(readdirSync(join(h.dir, MEASURE_DIR, opened.recordKey))).not.toEqual([]);
    // 作業フォルダも消さない。
    expect(readdirSync(join(h.dir, 'bundle-work'))).not.toEqual([]);
    await addAndSelect(h, sample.bytes, 'keep.bundle');
    const again = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(h.b.measureList(again.handle).measurements.map((x) => x.id)).toEqual(['m1']);
    // 無い行の削除は invalidArgument。
    expect(await kindOf(h.b.instancesRemove(view.id))).toBe('invalidArgument');
  });
});

describe('UT-9307 bundle を開いている間の IVION にしか無い口', () => {
  it('poisCreate・cachePin は unsupported、poisList は空、siteGeoRef は null(placementScope は UT-9851)', T, async () => {
    const h = harness();
    const view = await addAndSelect(h);
    const { handle } = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(await kindOf(() => h.b.poisCreate(handle, []))).toBe('unsupported');
    expect(await kindOf(() => h.b.cachePin(handle, false))).toBe('unsupported');
    expect((await h.b.poisList(handle)).pois).toEqual([]);
    expect(await h.b.siteGeoRef(handle)).toBeNull();
    // インスタンスの ID を受ける口に bundle の行の ID が来ても落ちない。
    expect(await kindOf(h.b.cacheDownload({ instanceId: view.id, siteId: BUNDLE_SITE_ID }))).toBe('unsupported');
    expect(await kindOf(h.b.cacheDeleteScope({ instanceId: view.id, siteId: null, keepPins: true }))).toBe('unsupported');
    expect(await kindOf(() => h.b.cachePin(handle + 1, false))).toBe('aborted');
  });
});

describe('UT-9308 settingsUpdate のクロップは、開いている bundle の鍵なら受ける', () => {
  it('開いていない鍵は invalidArgument', T, async () => {
    const h = harness();
    await addAndSelect(h);
    const box = { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 } as const;
    const key = bundleRecordKey(SAMPLE_SERIAL);
    expect(await kindOf(h.b.settingsUpdate({ crop: { instanceId: key, siteId: BUNDLE_SITE_ID, box } }))).toBe('invalidArgument');
    await h.b.siteOpen(BUNDLE_SITE_ID);
    const updated = await h.b.settingsUpdate({ crop: { instanceId: key, siteId: BUNDLE_SITE_ID, box } });
    expect(updated.settings.crops).toEqual([{ instanceId: key, siteId: BUNDLE_SITE_ID, box }]);
    expect(await kindOf(h.b.settingsUpdate({ crop: { instanceId: bundleRecordKey('other'), siteId: BUNDLE_SITE_ID, box } }))).toBe('invalidArgument');
    expect(await kindOf(h.b.settingsUpdate({ dollhouse: { instanceId: bundleRecordKey('other'), siteId: BUNDLE_SITE_ID, state: null } } as never))).toBe('invalidArgument');
    h.b.siteClose();
    expect(await kindOf(h.b.settingsUpdate({ crop: { instanceId: key, siteId: BUNDLE_SITE_ID, box } }))).toBe('invalidArgument');
  });
});

describe('UT-9309 開けない bundle', () => {
  it('ファイルが無い行は missing で notFound。zip でないファイルは失敗し、その後も IVION のサイトを開ける', { timeout: 120_000 }, async () => {
    const h = harness();
    const gone = await addAndSelect(h, sample.bytes, 'gone.bundle');
    rmSync(gone.path!);
    expect((await h.b.instancesList()).instances.find((i) => i.id === gone.id)?.missing).toBe(true);
    expect(await kindOf(h.b.siteOpen(BUNDLE_SITE_ID))).toBe('notFound');
    expect(h.children).toHaveLength(0);
    await addAndSelect(h, Buffer.from('zip ではない'), 'bad.bundle');
    expect(await kindOf(h.b.siteOpen(BUNDLE_SITE_ID))).toBe('invalid');
    expect(h.clients.at(-1)!.close).toHaveBeenCalled();
    loggedIn(h);
    await h.b.sitesList();
    const opened = await h.b.siteOpen(7);
    expect(opened.datasets).toHaveLength(1);
    expect((await h.b.instancesList()).instances.find((i) => i.kind === 'ivion')?.missing).toBeUndefined();
  });
});

describe('UT-9800 site.nvd の行を足して開く: 行の名前は site、データセット 1 つ、capabilities は bundle のもの、記録の鍵は dataset_uuid から。階と地図の本文は空(詳細設計 §75.1)', () => {
  it('siteOpen・siteModel・ビューアの口の site_model と tiled_maps', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const h = harness();
    const view = await addAndSelect(h, nvd.bytes, 'site.nvd');
    expect(view.name).toBe('site');
    const opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(opened.datasets).toHaveLength(1);
    expect(opened.capabilities).toEqual(BUNDLE_CAPABILITIES);
    expect(opened.recordKey).toBe(bundleRecordKey(SAMPLE_NVD_UUID));
    expect((await h.b.siteModel(opened.handle)).floors).toEqual([]);
    const site = h.hooks.viewer.siteOpened.mock.calls.at(-1)![0] as { readonly source: { readApi(kind: string): Promise<Uint8Array> } };
    const body = async (kind: string): Promise<unknown> => JSON.parse(new TextDecoder().decode(await site.source.readApi(kind)));
    expect(await body('site_model')).toEqual([]);
    expect(await body('tiled_maps')).toEqual([]);
  });
});

describe('UT-9806 開いた入力の中身の種類が maskBundle の kind に載る(NVD は nvd、見本の bundle は bundle。詳細設計 §75.2)', () => {
  it('site.nvd を開き、閉じて見本の bundle を開く', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const h = harness();
    await addAndSelect(h, nvd.bytes, 'site.nvd');
    await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(h.b.maskBundle()?.kind).toBe('nvd');
    h.b.siteClose();
    await addAndSelect(h);
    await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(h.b.maskBundle()?.kind).toBe('bundle');
  });
});

describe('UT-9310 覚えたパスのファイルが別の serial の bundle に替わる', () => {
  it('recordKey が新しい serial のもので、前の計測は出ない', T, async () => {
    const h = harness();
    const view = await addAndSelect(h, sample.bytes, 'swap.bundle');
    const first = await h.b.siteOpen(BUNDLE_SITE_ID);
    h.b.measurePut(first.handle, measurement);
    h.b.siteClose();
    writeFileSync(view.path!, other.bytes);
    const opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(opened.recordKey).toBe(bundleRecordKey(other.serial));
    expect(opened.recordKey).not.toBe(first.recordKey);
    expect(h.b.measureList(opened.handle).measurements).toEqual([]);
  });
});

describe('UT-9311 siteOpen の途中で instancesSelect を呼ぶ', () => {
  it('siteOpen は aborted で、読み取りプロセスの close が呼ばれる', T, async () => {
    const h = harness();
    await addAndSelect(h);
    const opening = h.b.siteOpen(BUNDLE_SITE_ID);
    await untilReaders(h, 1);
    h.b.instancesSelect(null);
    expect(h.clients[0]!.close).toHaveBeenCalled();
    expect(await kindOf(opening)).toBe('aborted');
    expect(h.hooks.viewer.siteOpened).not.toHaveBeenCalled();
    // 2 つ目の siteOpen も前の読み取りプロセスを閉じる。
    const view = await addAndSelect(h);
    const a = h.b.siteOpen(BUNDLE_SITE_ID);
    await untilReaders(h, 2);
    const b = h.b.siteOpen(BUNDLE_SITE_ID);
    expect(h.clients[1]!.close).toHaveBeenCalled();
    expect(await kindOf(a)).toBe('aborted');
    expect((await b).datasets).toHaveLength(1);
    // 開く途中で行を消しても残らない。
    h.b.siteClose();
    const c = h.b.siteOpen(BUNDLE_SITE_ID);
    await untilReaders(h, 4);
    await h.b.instancesRemove(view.id);
    expect(await kindOf(c)).toBe('aborted');
    expect(h.clients.every((x) => vi.mocked(x.close).mock.calls.length > 0)).toBe(true);
  });
});

describe('UT-9312 解凍の通知が sendBundleProgress に datasetId 付きで届く', () => {
  it('running と done', T, async () => {
    const h = harness();
    await addAndSelect(h);
    const { handle } = await h.b.siteOpen(BUNDLE_SITE_ID);
    await h.b.datasetOpen(handle, 1);
    const total = file('cloud/hierarchy.bin').length + file('cloud/octree.bin').length;
    expect(h.progress.at(-1)).toEqual({ handle, datasetId: 1, done: total, total, state: 'done' });
    expect(h.progress[0]).toMatchObject({ handle, datasetId: 1, state: 'running' });
  });
});

describe('UT-9313 IVION の siteOpen の戻り', () => {
  it('recordKey はインスタンスの ID、capabilities は mask・overlap のほか全部 true', async () => {
    const h = harness();
    const v = loggedIn(h);
    await h.b.sitesList();
    const opened = await h.b.siteOpen(7);
    expect(opened.recordKey).toBe(v.id);
    expect(opened.capabilities).toEqual(IVION_CAPABILITIES);
    const { mask, overlap, ...others } = opened.capabilities;
    expect([mask, overlap]).toEqual([false, false]);
    expect(Object.values(others).every((x) => x === true)).toBe(true);
  });
});

/** 本物の読み手で見本を開いた要約(解凍の前。ready は偽)。 */
async function freshSummary(): Promise<BundleSummary> {
  const sent: unknown[] = [];
  const reader = new BundleReader((m) => void sent.push(m));
  const dir = tmp();
  const path = join(dir, 's.bundle');
  writeFileSync(path, sample.bytes);
  await reader.handle({ t: 'open', id: 1, path, workRoot: join(dir, 'w'), workLimitBytes: 1e12 });
  const opened = sent.find((m) => (m as { t: string }).t === 'opened') as { summary: BundleSummary };
  await reader.handle({ t: 'close' });
  return opened.summary;
}

describe('UT-9327 セッションを作る前に届いた解凍の通知と子の終了を、作った後に渡す(詳細設計 §72.5.3)', () => {
  it('a. opened の直後の done を落とさず、datasetOpen が返る', T, async () => {
    const summary = await freshSummary();
    expect(summary.datasets[0]!.cloud?.ready).toBe(false);
    const h = harness();
    await addAndSelect(h);
    const child = new ManualChild();
    h.makeChild = () => child;
    const opening = h.b.siteOpen(BUNDLE_SITE_ID);
    await untilReaders(h, 1);
    const open = child.sent[0] as { t: 'open'; id: number };
    expect(open.t).toBe('open');
    const done: ExtractEvent = { t: 'extract', dataset: 0, done: 10, total: 10, state: 'done' };
    child.emit({ t: 'opened', id: open.id, summary });
    child.emit(done);
    const { handle } = await opening;
    const ds = await h.b.datasetOpen(handle, 1);
    expect(ds.metadata.firstChunkSize).toBeGreaterThan(0);
    expect(h.progress).toEqual([{ handle, datasetId: 1, done: 10, total: 10, state: 'done' }]);
    child.exit();
  });

  it('b. opened の直後の子の終了を落とさず、datasetOpen は invalid', T, async () => {
    const summary = await freshSummary();
    const h = harness();
    await addAndSelect(h);
    const child = new ManualChild();
    h.makeChild = () => child;
    const opening = h.b.siteOpen(BUNDLE_SITE_ID);
    await untilReaders(h, 1);
    const open = child.sent[0] as { t: 'open'; id: number };
    child.emit({ t: 'opened', id: open.id, summary });
    // opened が届いた直後(Backend がセッションを作る前)に子が終わる。exit は届いていない知らせを捨てるので、届いた後に呼ぶ。
    queueMicrotask(() => child.exit());
    const { handle } = await opening;
    expect(await kindOf(() => h.b.datasetOpen(handle, 1))).toBe('invalid');
  });
});

describe('UT-9328 bundle を開いている間に IVION のインスタンスの状態が変わっても bundle を閉じない', () => {
  it('ログインと、接続できなくなった知らせ', T, async () => {
    const h = harness({ routes: { '/api/user': () => { throw new TypeError('fetch failed'); } } });
    await addAndSelect(h);
    const { handle } = await h.b.siteOpen(BUNDLE_SITE_ID);
    // 選んでいない IVION のインスタンスがログインし、利用者の情報の読みで接続できなくなる。
    h.b.setTokensForTest('https://x.example/iv', { accessToken: 'opaque', refreshToken: 'r' });
    await vi.waitFor(() => expect(h.connectivity.some((e) => e.connectivity === 'offline')).toBe(true));
    expect(h.connectivity.every((e) => e.closedSiteId === undefined)).toBe(true);
    expect((await h.b.datasetOpen(handle, 1)).metadata.firstChunkSize).toBeGreaterThan(0);
    expect(h.clients[0]!.close).not.toHaveBeenCalled();
    expect(h.hooks.viewer.siteClosed).not.toHaveBeenCalled();
  });
});

describe('UT-9329 空きの不足の数字が IPC の戻りに載る(詳細設計 §72.5.1)', () => {
  it('siteOpen の失敗は error.stats に needBytes・freeBytes を持つ', T, async () => {
    const h = harness({ readerDeps: { store: (root) => new WorkStore(root, { freeBytes: async () => 1000 }) } });
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    registerIpc(ipcMain, () => contents, h.b);
    const call = (ch: string, ...a: unknown[]) => routes.get(ch)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...a);
    h.pick = h.place(sample.bytes);
    const added = (await call(CHANNELS.bundlesAdd)) as { ok: true; value: { id: string } };
    expect(added.ok).toBe(true);
    await call(CHANNELS.instancesSelect, added.value.id);
    const need = file('cloud/hierarchy.bin').length + file('cloud/octree.bin').length + WORK_FREE_MARGIN_BYTES;
    expect(await call(CHANNELS.siteOpen, BUNDLE_SITE_ID)).toEqual({ ok: false, error: { kind: 'noSpace', stats: { needBytes: need, freeBytes: 1000 } } });
    expect(h.clients[0]!.close).toHaveBeenCalled();
    // bundlesAdd はパスを受け取らない(引数は捨てる)。
    h.pick = null;
    expect(await call(CHANNELS.bundlesAdd, '/etc/passwd')).toEqual({ ok: true, value: null });
    expect(existsSync(join(h.dir, 'bundle-work'))).toBe(true);
  });
});

describe('UT-9330 読めないパスの bundle の行があっても入口の一覧を返す(詳細設計 §72.6.4)', () => {
  it('権限の無いフォルダの中の行は missing が真で、IVION の行も返り、siteOpen は notFound', T, async () => {
    const h = harness();
    const ivion = h.b.instancesAdd('https://x.example/iv', 'X');
    const locked = join(h.dir, 'locked');
    mkdirSync(locked);
    const path = join(locked, 'in.bundle');
    writeFileSync(path, sample.bytes);
    h.pick = path;
    const view = (await h.b.bundlesAdd())!;
    expect(view.missing).toBe(false);
    chmodSync(locked, 0o000);
    try {
      const list = await h.b.instancesList();
      expect(list.instances.map((i) => i.id)).toEqual([ivion.id, view.id]);
      expect(list.instances[1]!.missing).toBe(true);
      // 同じパスを足し直しても例外にならない。
      expect((await h.b.bundlesAdd())?.missing).toBe(true);
      h.b.instancesSelect(view.id);
      expect(await kindOf(h.b.siteOpen(BUNDLE_SITE_ID))).toBe('notFound');
      expect(h.children).toHaveLength(0);
    } finally {
      chmodSync(locked, 0o700);
    }
  });
});

describe('UT-9340 読み取りプロセスが起動の合図を返さないと、siteOpen は時間切れで invalid を返し、その後に別の bundle を開ける(詳細設計 §72.6.4)', () => {
  it('合図の無い子は kill され、選び直した bundle は開く', T, async () => {
    // ファイルの確かめは待たずに済ませる(偽のタイマーで確かめの時間切れが先に来ないように。§72.6.4)。
    const h = harness({ fileExists: async () => true });
    await addAndSelect(h);
    const silent = new ManualChild({ ready: false });
    h.makeChild = () => silent;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const opening = kindOf(() => h.b.siteOpen(BUNDLE_SITE_ID));
      for (let i = 0; i < 20 && h.clients.length === 0; i++) await Promise.resolve();
      expect(h.clients).toHaveLength(1);
      vi.advanceTimersByTime(READER_START_TIMEOUT_MS);
      expect(await opening).toBe('invalid');
    } finally {
      vi.useRealTimers();
    }
    expect(silent.kills).toBe(1);
    h.makeChild = () => new ReaderBackedChild();
    const other = await addAndSelect(h, sample.bytes, 'other.bundle');
    expect((await h.b.instancesList()).selectedId).toBe(other.id);
    const opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(opened.datasets).toHaveLength(1);
  });
});

describe('UT-9347 応答しない置き場の bundle の行があっても、時間切れの後に入口の一覧を返す(詳細設計 §72.6.4)', () => {
  it('その行は missing が真で、IVION の行も返る。bundlesAdd も時間切れで missing、siteOpen は notFound', T, async () => {
    // 応答しない stat の置き場(切れた NAS など)。そのパスの確かめは解決しない。
    const hung = new Set<string>();
    // 偽のタイマーの間は本物の stat の完了を待てない(負荷が高いと時間切れが先に来る)ので、応答する行の確かめは
    // 偽のタイマーの前に本物の stat で済ませた値を返す。
    const checked = new Map<string, boolean>();
    const h = harness({
      fileExists: (path) => (hung.has(path) ? new Promise<boolean>(() => undefined) : checked.has(path) ? Promise.resolve(checked.get(path)!) : isRegularFile(path)),
    });
    const ivion = h.b.instancesAdd('https://x.example/iv', 'X');
    const ok = await addAndSelect(h, sample.bytes, 'ok.bundle');
    checked.set(ok.path!, await isRegularFile(ok.path!));
    const far = join(h.dir, 'far.bundle');
    hung.add(far);
    h.pick = far;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let added: Awaited<ReturnType<typeof h.b.bundlesAdd>> | undefined;
      void h.b.bundlesAdd().then((v) => void (added = v));
      await vi.advanceTimersByTimeAsync(BUNDLE_STAT_TIMEOUT_MS - 1);
      expect(added).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(added?.missing).toBe(true);

      let list: Awaited<ReturnType<typeof h.b.instancesList>> | undefined;
      void h.b.instancesList().then((v) => void (list = v));
      await vi.advanceTimersByTimeAsync(BUNDLE_STAT_TIMEOUT_MS - 1);
      // 時間切れの前は返らない(返らないのは応答しない行の確かめだけで、ほかの行は待たずに済んでいる)。
      expect(list).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(list?.instances.map((i) => i.id)).toEqual([ivion.id, ok.id, added!.id]);
      expect(list?.instances.map((i) => i.missing)).toEqual([undefined, false, true]);
      expect(list?.selectedId).toBe(ok.id);

      h.b.instancesSelect(added!.id);
      const opening = kindOf(h.b.siteOpen(BUNDLE_SITE_ID));
      await vi.advanceTimersByTimeAsync(BUNDLE_STAT_TIMEOUT_MS);
      expect(await opening).toBe('notFound');
      expect(h.children).toHaveLength(0);
      // 確かめを待つ間に選択が変われば、確かめの後に aborted で、読み取りプロセスを起こさない。
      const waiting = kindOf(h.b.siteOpen(BUNDLE_SITE_ID));
      h.b.instancesSelect(ok.id);
      await vi.advanceTimersByTimeAsync(BUNDLE_STAT_TIMEOUT_MS);
      expect(await waiting).toBe('aborted');
      expect(h.children).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('UT-9353 開けた bundle の警告の件数と種類(コードだけ)を main の記録へ 1 行出す(詳細設計 §72.6.4)', () => {
  it('読めない site_model.json は SITE_MODEL_UNREADABLE。パスとエントリ名は出さない。警告が無ければ出さない', T, async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const h = harness();
      await addAndSelect(h);
      await h.b.siteOpen(BUNDLE_SITE_ID);
      expect(errors.mock.calls.filter(([line]) => String(line).includes('bundleWarnings'))).toEqual([]);

      const input: Record<string, Uint8Array> = {};
      for (const [name, bytes] of sample.files) input[name] = new Uint8Array(bytes);
      input[`bundle_${SAMPLE_SERIAL}/site_model.json`] = new TextEncoder().encode('これは JSON ではない');
      const view = await addAndSelect(h, Buffer.from(zipSync(input)), 'warn.bundle');
      await h.b.siteOpen(BUNDLE_SITE_ID);
      const lines = errors.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('bundleWarnings'));
      expect(lines).toEqual(['[site-vantage] bundleWarnings count=1 codes=SITE_MODEL_UNREADABLE']);
      expect(lines.join('\n')).not.toContain(view.path!);
      expect(lines.join('\n')).not.toContain('site_model.json');
    } finally {
      errors.mockRestore();
    }
  });
});

describe('UT-9356 instancesList の IVION の行と選択は、bundle の行の確かめを待った後の状態(詳細設計 §72.6.4)', () => {
  it('待つ間のログインと選択の変化が戻りに入る。待つ間に消えた行は入らず、足された行は missing が偽で入る', T, async () => {
    const hung = new Set<string>();
    const h = harness({ fileExists: (path) => (hung.has(path) ? new Promise<boolean>(() => undefined) : isRegularFile(path)) });
    const ivion = h.b.instancesAdd('https://x.example/iv', 'X');
    const gone = await addAndSelect(h, sample.bytes, 'gone.bundle');
    const far = join(h.dir, 'far.bundle');
    hung.add(far);
    h.pick = far;
    const farRow = (await h.b.bundlesAdd())!;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let list: Awaited<ReturnType<typeof h.b.instancesList>> | undefined;
      void h.b.instancesList().then((v) => void (list = v));
      // 確かめを待つ間に、IVION のインスタンスがログイン済みになって選ばれ、bundle の行が 1 つ消えて 1 つ足される。
      h.b.setTokensForTest('https://x.example/iv', { accessToken: 'opaque', refreshToken: 'r' });
      h.b.instancesSelect(ivion.id);
      await h.b.instancesRemove(gone.id);
      h.pick = h.place(sample.bytes, 'late.bundle');
      const late = (await h.b.bundlesAdd())!;
      await vi.advanceTimersByTimeAsync(BUNDLE_STAT_TIMEOUT_MS);
      expect(list?.instances[0]).toMatchObject({ id: ivion.id, auth: 'loggedIn' });
      expect(list?.selectedId).toBe(ivion.id);
      expect(list?.instances.map((i) => i.id)).toEqual([ivion.id, farRow.id, late.id]);
      expect(list?.instances.map((i) => i.missing)).toEqual([undefined, true, false]);
    } finally {
      vi.useRealTimers();
    }
  });
});

/** 書き出しの口は使わない(作り物)MaskBackend。pick はダイアログが返すパス。 */
function maskBackendOf(h: Harness, pick: () => string | null = () => null): MaskBackend {
  return new MaskBackend({
    current: () => h.b.maskBundle(),
    tools: { locate: async () => ({ ok: false, reason: 'nodeNotFound' }) },
    exportHost: { busy: false, start: async () => 'unavailable', abort: () => undefined, whenIdle: async () => undefined },
    pickSave: async () => {
      const path = pick();
      return path === null ? null : { path, confirmed: false };
    },
    reveal: () => undefined,
    addBundle: (path) => h.b.bundleAddPath(path),
    send: () => undefined,
  });
}

describe('UT-9401 マスクの IPC は開いた bundle にだけ通る(詳細設計 §73.3)', () => {
  it('bundle を開いた後 maskLoad が通り、閉じた後・IVION のサイトでは unsupported。capabilities.mask は bundle で真、IVION で偽', T, async () => {
    const h = harness();
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    registerIpc(ipcMain, () => contents, h.b);
    registerMaskIpc(ipcMain, () => contents, maskBackendOf(h));
    const call = (ch: string, ...a: unknown[]) => routes.get(ch)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...a);
    const view = await addAndSelect(h);
    const opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(opened.capabilities.mask).toBe(true);
    expect(h.b.maskBundle()).toMatchObject({ handle: opened.handle, path: view.path });
    // パスは bundle の隣の <名前>.mask.json(表示のための文字列)。
    expect(await call(CHANNELS.maskLoad, opened.handle)).toEqual({ ok: true, value: { kind: 'none', path: join(h.dir, 'b1.mask.json') } });
    expect(await call(CHANNELS.maskLoad, opened.handle + 1)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.maskLoad, 'x')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    h.b.siteClose();
    expect(h.b.maskBundle()).toBeNull();
    expect(await call(CHANNELS.maskLoad, opened.handle)).toEqual({ ok: false, error: { kind: 'unsupported' } });

    const ivion = loggedIn(h);
    h.b.instancesSelect(ivion.id);
    await h.b.sitesList();
    const site = await h.b.siteOpen(7);
    expect(site.capabilities.mask).toBe(false);
    expect(h.b.maskBundle()).toBeNull();
    expect(await call(CHANNELS.maskLoad, site.handle)).toEqual({ ok: false, error: { kind: 'unsupported' } });
    expect(await call(CHANNELS.maskSave, site.handle, [])).toEqual({ ok: false, error: { kind: 'unsupported' } });
    expect(await call(CHANNELS.maskReset, site.handle)).toEqual({ ok: false, error: { kind: 'unsupported' } });
  });
});

describe('UT-9465 Backend はサイトを閉じるたび(siteClose・入口の選び替え・行の削除・別のサイトを開く)に bundleClosed を呼び、bundleAddPath は bundlesAdd と同じ行を足す。本物の読み取りプロセスで出力先の確かめが符号を返す(詳細設計 §73.8)', () => {
  it('bundleClosed の呼び出しと bundleAddPath・exportPick', T, async () => {
    const h = harness();
    const view = await addAndSelect(h);
    const count = (): number => h.hooks.bundleClosed.mock.calls.length;
    const before = count();
    const opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    // 開く前に siteClose を通る。
    expect(count()).toBeGreaterThan(before);
    let n = count();
    h.b.siteClose();
    expect(count()).toBe(n + 1);
    await h.b.siteOpen(BUNDLE_SITE_ID);
    n = count();
    h.b.instancesSelect(view.id);
    expect(count()).toBe(n + 1);
    n = count();
    await h.b.instancesRemove(view.id);
    expect(count()).toBe(n + 1);
    expect(opened.handle).toBeGreaterThan(0);

    // bundleAddPath は bundlesAdd と同じ行(同じパスなら同じ行)。
    const path = h.place(sample.bytes, 'out.bundle');
    const added = await h.b.bundleAddPath(path);
    expect(added).toMatchObject({ path, kind: 'bundle' });
    h.pick = path;
    expect((await h.b.bundlesAdd())!.id).toBe(added.id);

    // 本物の読み取りプロセスの checkOutput: 入力と同じ出力先は rejected、別の名前は通る。
    h.b.instancesSelect(added.id);
    const site = await h.b.siteOpen(BUNDLE_SITE_ID);
    let pick: string | null = path;
    const mask = maskBackendOf(h, () => pick);
    expect(await mask.exportPick(site.handle)).toEqual({ rejected: 'OUTPUT_SAME_AS_INPUT' });
    pick = join(h.dir, 'none', 'x.bundle');
    expect(await mask.exportPick(site.handle)).toEqual({ rejected: 'OUTPUT_DIR_NOT_FOUND' });
    pick = join(h.dir, 'out_masked.bundle');
    expect(await mask.exportPick(site.handle)).toEqual({ output: pick, report: join(h.dir, 'out_masked.report.json'), existing: [], confirmed: false, kind: 'bundle' });
  });
});

describe('UT-9766 Backend は overlap の知らせに handle を付けて overlapReceived へ渡し、セッションを作る前に届いたものは控えて後で渡す。overlapBundle は開いた bundle の handle・読み取りプロセス・データセットの数を返す(詳細設計 §74.3.1)', () => {
  const PREPARING: ReaderOverlapMessage = { t: 'overlap', generation: 0, state: 'preparing', percent: 0, levelsDone: 0, levelsTotal: 0, table: null };
  const DONE: ReaderOverlapMessage = { ...PREPARING, state: 'done', percent: 100 };

  it('a opened の直後の知らせを落とさず、作った後の知らせもそのまま渡す。overlapBundle は閉じると null', T, async () => {
    const summary = await freshSummary();
    const h = harness();
    await addAndSelect(h);
    const child = new ManualChild();
    h.makeChild = () => child;
    const opening = h.b.siteOpen(BUNDLE_SITE_ID);
    await untilReaders(h, 1);
    expect(h.b.overlapBundle()).toBeNull();
    const open = child.sent[0] as { t: 'open'; id: number };
    child.emit({ t: 'opened', id: open.id, summary });
    child.emit(PREPARING);
    const { handle, capabilities } = await opening;
    expect(capabilities.overlap).toBe(true);
    expect(h.overlaps).toEqual([[handle, PREPARING]]);
    // 控えた知らせを渡す時には overlapBundle が既にその handle を返す(本物の OverlapBackend は current() の handle で受け取るかを決める)。
    expect(h.overlapCurrent).toEqual([handle]);
    child.emit(DONE);
    await vi.waitFor(() => expect(h.overlaps).toEqual([[handle, PREPARING], [handle, DONE]]));
    expect(h.overlapCurrent).toEqual([handle, handle]);
    const bundle = h.b.overlapBundle();
    expect(bundle).toEqual({ handle, reader: h.clients[0], datasetCount: summary.datasets.length });
    // 読み取りプロセスへの口は本物の client(id − 1 の位置を送る相手)。
    bundle!.reader.overlapHidden([0]);
    expect(child.sent.at(-1)).toEqual({ t: 'overlapHidden', datasets: [0] });
    h.b.siteClose();
    expect(h.b.overlapBundle()).toBeNull();
    child.exit();
  });

  it('b IVION のサイトでは overlapBundle は null、capabilities.overlap は偽', T, async () => {
    const h = harness();
    const ivion = loggedIn(h);
    h.b.instancesSelect(ivion.id);
    await h.b.sitesList();
    const site = await h.b.siteOpen(7);
    expect(site.capabilities.overlap).toBe(false);
    expect(h.b.overlapBundle()).toBeNull();
    expect(h.overlaps).toEqual([]);
  });
});

/** 開いた bundle と、知らせの 1 回目の引数。 */
async function openSample(h: Harness) {
  const view = await addAndSelect(h);
  const opened = await h.b.siteOpen(BUNDLE_SITE_ID);
  const scope = { instanceUrl: `https://bundle.invalid/${bundleRecordKey(SAMPLE_SERIAL)}`, siteId: BUNDLE_SITE_ID };
  return { view, opened, scope };
}

const firstArg = (hk: Hook): Record<string, unknown> => hk.siteOpened.mock.calls[0]![0] as Record<string, unknown>;

describe('UT-9851 bundle を開くと placementScope が bundle の置き場所の範囲を返す(詳細設計 §72.10)', () => {
  it('instanceUrl は https://bundle.invalid/<記録の鍵>、siteId は BUNDLE_SITE_ID', T, async () => {
    const h = harness();
    const { opened, scope } = await openSample(h);
    expect(h.b.placementScope(opened.handle)).toEqual(scope);
    expect(scope.instanceUrl).toBe(bundleScopeUrl(opened.recordKey));
    expect(await kindOf(() => h.b.placementScope(opened.handle + 1))).toBe('aborted');
  });
});

describe('UT-9852 bundle を開くと AI・メッシュ・タイル化メッシュ・BIM に BundleSession と bundle の範囲を知らせる(詳細設計 §72.10)', () => {
  it('siteOpened が 1 回ずつ、source は開いた BundleSession、scope は UT-9851 と同じ', T, async () => {
    const h = harness();
    const { opened, scope } = await openSample(h);
    let source: unknown = null;
    for (const name of ['ai', 'mesh', 'tiled', 'bim'] as const) {
      const hk = h.hooks[name];
      expect(hk.siteOpened, name).toHaveBeenCalledTimes(1);
      const arg = firstArg(hk);
      expect(arg['handle'], name).toBe(opened.handle);
      expect(arg['scope'], name).toEqual(scope);
      expect(arg['source'], name).toBeInstanceOf(BundleSession);
      expect((arg['source'] as BundleSession).handle, name).toBe(opened.handle);
      source ??= arg['source'];
      expect(arg['source'], name).toBe(source);
    }
    expect(h.f.calls).toHaveLength(0);
  });
});

describe('UT-9853 bundle を開くとプレートに記録の鍵をインスタンスの ID として知らせる(詳細設計 §72.10)', () => {
  it('plates.siteOpened の instanceId は bundleRecordKey(serial)、source は BundleSession', T, async () => {
    const h = harness();
    const { opened, scope } = await openSample(h);
    expect(h.hooks.plates.siteOpened).toHaveBeenCalledTimes(1);
    const arg = firstArg(h.hooks.plates);
    expect(arg['instanceId']).toBe(bundleRecordKey(SAMPLE_SERIAL));
    expect(arg['scope']).toEqual(scope);
    expect(arg['handle']).toBe(opened.handle);
    expect(arg['source']).toBeInstanceOf(BundleSession);
  });
});

describe('UT-9854 bundle を開くとビューアへの知らせは 1 回だけで、PIN・オフライン・ディスクのキャッシュは無い(詳細設計 §72.10)', () => {
  it('viewer.siteOpened は 1 回、pinned: null・offline: false・disk: null', T, async () => {
    const h = harness();
    const { opened } = await openSample(h);
    expect(h.hooks.viewer.siteOpened).toHaveBeenCalledTimes(1);
    const arg = firstArg(h.hooks.viewer);
    expect(arg).toMatchObject({ handle: opened.handle, siteId: BUNDLE_SITE_ID, pinned: null, offline: false, disk: null });
    expect(arg['source']).toBeInstanceOf(BundleSession);
  });
});

describe('UT-9855 bundle を閉じると全部のサービスの siteClosed が 1 回ずつ呼ばれ、placementScope は aborted(詳細設計 §72.10)', () => {
  it('ai・plates・mesh・tiled・bim・viewer', T, async () => {
    const h = harness();
    const { opened } = await openSample(h);
    h.b.siteClose();
    for (const name of ['ai', 'plates', 'mesh', 'tiled', 'bim', 'viewer'] as const) expect(h.hooks[name].siteClosed, name).toHaveBeenCalledTimes(1);
    expect(await kindOf(() => h.b.placementScope(opened.handle))).toBe('aborted');
  });
});

describe('UT-9856 bundle の siteOpen の capabilities は新しい BUNDLE_CAPABILITIES で、IVION のサイトの知らせの引数は今と同じ(詳細設計 §72.10)', () => {
  it('bundle と IVION', T, async () => {
    const h = harness();
    const { opened } = await openSample(h);
    expect(opened.capabilities).toEqual({ poi: false, geoRef: false, cache: false, aiLabel: true, mesh: true, bim: true, plate: true, model3d: true, mask: true, overlap: true });
    h.b.siteClose();
    for (const hk of Object.values(h.hooks)) if ('siteOpened' in hk) hk.siteOpened.mockClear();
    const v = loggedIn(h);
    await h.b.sitesList();
    const site = await h.b.siteOpen(7);
    const scope = { instanceUrl: 'https://x.example/iv', siteId: 7 };
    expect(h.b.placementScope(site.handle)).toEqual(scope);
    for (const name of ['ai', 'mesh', 'tiled', 'bim', 'plates', 'viewer'] as const) expect(h.hooks[name].siteOpened, name).toHaveBeenCalledTimes(1);
    // 読み込みの口は開いた IVION のサイトの SiteSession で、全部のサービスに同じものを渡す。
    const source = firstArg(h.hooks.ai)['source'];
    expect(source).toBeInstanceOf(SiteSession);
    expect(firstArg(h.hooks.ai)).toEqual({ handle: site.handle, scope, source });
    expect(firstArg(h.hooks.plates)).toEqual({ handle: site.handle, scope, instanceId: v.id, source });
    for (const name of ['mesh', 'tiled', 'bim'] as const) {
      const arg = firstArg(h.hooks[name]);
      expect(Object.keys(arg).sort(), name).toEqual(name === 'bim' ? ['crop', 'handle', 'readFloors', 'scope', 'siteName', 'source'] : ['crop', 'handle', 'readFloors', 'scope', 'source']);
      expect(arg['handle'], name).toBe(site.handle);
      expect(arg['scope'], name).toEqual(scope);
      expect(arg['source'], name).toBe(source);
      // クロップは置いていないので null。
      expect((arg['crop'] as () => unknown)(), name).toBeNull();
    }
    expect((firstArg(h.hooks.bim)['siteName'] as () => string)()).toBe('S');
    // IVION のサイトはディスクのキャッシュの読み書きの口を持つ(bundle は null。UT-9854)。
    expect(firstArg(h.hooks.viewer)).toEqual({ handle: site.handle, siteId: 7, source, pinned: null, offline: false, disk: { read: expect.any(Function), write: expect.any(Function) } });
  });
});

describe('UT-9857 bundle を開くと BIM の siteName は bundle の行の名前(詳細設計 §72.10)', () => {
  it('siteName()', T, async () => {
    const h = harness();
    h.pick = h.place(sample.bytes, '現場A.bundle');
    const view = (await h.b.bundlesAdd())!;
    h.b.instancesSelect(view.id);
    await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(view.name).toBe('現場A');
    expect((firstArg(h.hooks.bim)['siteName'] as () => string)()).toBe('現場A');
  });
});

describe('UT-9858 bundle を開いた後に IVION のサイトを開くと、置き場所の範囲は IVION のインスタンスのもの(詳細設計 §72.10)', () => {
  it('placementScope と各サービスの scope が混ざらない', T, async () => {
    const h = harness();
    const { opened, scope: bundleScope } = await openSample(h);
    expect(h.b.placementScope(opened.handle)).toEqual(bundleScope);
    const v = loggedIn(h);
    await h.b.sitesList();
    const site = await h.b.siteOpen(7);
    const scope = { instanceUrl: 'https://x.example/iv', siteId: 7 };
    expect(h.b.placementScope(site.handle)).toEqual(scope);
    expect(await kindOf(() => h.b.placementScope(opened.handle))).toBe('aborted');
    const last = h.hooks.ai.siteOpened.mock.calls.at(-1)![0] as Record<string, unknown>;
    const source = last['source'];
    expect(source).toBeInstanceOf(SiteSession);
    expect(last).toEqual({ handle: site.handle, scope, source });
    expect(h.hooks.plates.siteOpened.mock.calls.at(-1)![0]).toEqual({ handle: site.handle, scope, instanceId: v.id, source });
  });
});

/** 開いている bundle の BundleSession(AI の siteOpened の最後の source)。 */
const lastSession = (h: Harness): BundleSession => (h.hooks.ai.siteOpened.mock.calls.at(-1)![0] as { readonly source: BundleSession }).source;

describe('UT-9914 bundle を開くと BundleSession に bundle の種を渡し、同じファイルなら開き直しても版が同じ、置き換えると違う。NVD も同じ(詳細設計 §72.10.5)', () => {
  it('見本の bundle は版を持ち、閉じて開き直すと同じ版、ファイルの更新の時刻が変わると違う版', T, async () => {
    const h = harness();
    await addAndSelect(h);
    await h.b.siteOpen(BUNDLE_SITE_ID);
    const version = lastSession(h).datasetVersionOf(1);
    expect(version).toMatch(/^[0-9a-f]{64}$/);
    h.b.siteClose();
    await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(lastSession(h).datasetVersionOf(1)).toBe(version);
    h.b.siteClose();
    // 同じ中身で置き換えた(時刻が変わった)。
    const path = h.pick!;
    writeFileSync(path, sample.bytes);
    utimesSync(path, new Date(2_000_000_000_000), new Date(2_000_000_000_000));
    await h.b.siteOpen(BUNDLE_SITE_ID);
    const replaced = lastSession(h).datasetVersionOf(1);
    expect(replaced).toMatch(/^[0-9a-f]{64}$/);
    expect(replaced).not.toBe(version);
  });

  it('NVD も版を持ち、開き直すと同じ版、更新の時刻が変わると違う版', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const h = harness();
    await addAndSelect(h, nvd.bytes, 'site.nvd');
    await h.b.siteOpen(BUNDLE_SITE_ID);
    const version = lastSession(h).datasetVersionOf(1);
    expect(version).toMatch(/^[0-9a-f]{64}$/);
    h.b.siteClose();
    await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(lastSession(h).datasetVersionOf(1)).toBe(version);
    h.b.siteClose();
    utimesSync(h.pick!, new Date(2_000_000_000_000), new Date(2_000_000_000_000));
    await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(lastSession(h).datasetVersionOf(1)).toMatch(/^[0-9a-f]{64}$/);
    expect(lastSession(h).datasetVersionOf(1)).not.toBe(version);
  });
});

describe('UT-9915 bundle でも簡易物理の索引が main の置き場所に書かれ、開き直すと読める(詳細設計 §72.10.5)', () => {
  it('書いた索引を、閉じて開き直した同じ bundle で physicsIndexOpen が開き、同じバイト列を返す。ファイルを置き換えると開かない', T, async () => {
    const dir = tmp();
    const h = harness({ physicsIndex: new PhysicsIndexStore(dir) });
    await addAndSelect(h);
    const key: PhysicsIndexKey = {
      format: PHYSICS_INDEX_FORMAT,
      mode: 'points',
      box: { center: [0, 0, 1], size: [10, 10, 4], yaw: 0 },
      voxel: 0.05,
      occupancyMin: 1,
      margin: 0.2,
      cell: 0.25,
      datasets: [1],
      hide: [],
      clouds: [{ datasetId: 1, points: 10, boundingBox: { min: [0, 0, 0], max: [1, 1, 1] }, firstChunkSize: 22, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], visibilityFirstChunkSize: null }],
    } as unknown as PhysicsIndexKey;
    const body = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    let opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(h.b.physicsIndexOpen(opened.handle, key)).toBeNull();
    expect(h.b.physicsIndexPutBegin(opened.handle, key, body.byteLength)).toBe(true);
    expect(h.b.physicsIndexPutChunk(opened.handle, 0, body.slice().buffer)).toBe(true);
    expect(h.b.physicsIndexPutEnd(opened.handle)).toBe(true);
    h.b.siteClose();
    opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(h.b.physicsIndexOpen(opened.handle, key)).toBe(body.byteLength);
    expect(new Uint8Array(h.b.physicsIndexRead(opened.handle, 0, body.byteLength)!)).toEqual(body);
    h.b.siteClose();
    const path = h.pick!;
    utimesSync(path, new Date(2_000_000_000_000), new Date(2_000_000_000_000));
    opened = await h.b.siteOpen(BUNDLE_SITE_ID);
    expect(h.b.physicsIndexOpen(opened.handle, key)).toBeNull();
  });
});
