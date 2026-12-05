// 編集から使うパノラマのマスクの口 PanoramaMaskSession(詳細設計 §3.12・§5.27。単体試験仕様 test-unit/core-edit-entry.yml の UT-554〜UT-558・UT-W150・UT-W203、test-unit/per-volume-settings.yml の UT-1107)。
// 期待は同じ入力を書き出しの側(nvrMask を InlinePool で回した結果・maskPanoramaWith の段の関数)に通した結果と照らす。
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { maskPanoramaWith } from '../src/mask/pano-mask.ts';
import { PanoramaMaskSession, type OverlayResult } from '../src/mask/pano-session.ts';
import { levelGeometry } from '../src/mask/projection.ts';
import { resolveExportSettings } from '../src/mask/settings.ts';
import type { ExportSettings, PanoMaskJob, PlannedVolume } from '../src/mask/types.ts';
import { NvrArchive } from '../src/nvr/nvr-archive.ts';
import { InlinePool } from '../src/workers/pool.ts';
import { timeout } from './timeout.ts';
import {
  LevelTargets,
  makeMaskNvr,
  maskPanoJob,
  plannedBoxVolume,
  plannedRectMask,
  sceneDepth,
  type MaskNvr,
  type MaskPanoJobOptions,
  type PixelSet,
  type SceneObject,
} from './synth/index.ts';

const ENTRY = 'd0/pano/00000.nvr';
const POSE = { sitePosition: [0, 0, 0], siteQuaternion: [1, 0, 0, 0] } as const;
const WALL: SceneObject[] = [{ type: 'plane', axis: 'x', value: 100 }];

const V1 = plannedBoxVolume('V1', [2, 4], [-1, 1], [-1, 1]) as PlannedVolume;
const V2 = plannedBoxVolume('V2', [150, 152], [-1, 1], [-1, 1]) as PlannedVolume;
const V2near = plannedBoxVolume('V2', [50, 52], [-1, 1], [-1, 1]) as PlannedVolume;
const V3 = plannedBoxVolume('V3', [-0.01, 0.01], [-0.01, 0.01], [100, 100.01]) as PlannedVolume;

const occlusionOf = (marginPx = 2, toleranceM = 0.1): ExportSettings['occlusion'] => ({ marginPx, toleranceM });
const job = (options: MaskPanoJobOptions): PanoMaskJob => maskPanoJob(options) as PanoMaskJob;

const nvrCache = new Map<string, Promise<MaskNvr>>();
function wallNvr(format: 'equirect' | 'cubemap', scene: readonly SceneObject[] = WALL, key = 'wall'): Promise<MaskNvr> {
  const id = `${format}:${key}`;
  let made = nvrCache.get(id);
  if (made === undefined) {
    made = makeMaskNvr({ format, depth: sceneDepth({ format, scene }) });
    nvrCache.set(id, made);
  }
  return made;
}

const open = (nvr: MaskNvr): Promise<PanoramaMaskSession> => PanoramaMaskSession.open(nvr.bytes, nvr.format, ENTRY, POSE);

/** 区分 c の画素の集合(face:x:y)。 */
function classPixels(result: OverlayResult, id: string, c: number): PixelSet {
  const set: PixelSet = new Set();
  for (const rect of result.volumes.find((v) => v.id === id)?.rects ?? []) {
    for (let y = 0; y < rect.height; y++) {
      for (let x = 0; x < rect.width; x++) if (rect.classes[y * rect.width + x] === c) set.add(`${rect.face}:${rect.x + x}:${rect.y + y}`);
    }
  }
  return set;
}

const sorted = (set: PixelSet): string[] => [...set].sort();
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const columnsAt = (set: PixelSet, y: number): number[] =>
  [...set]
    .map((key) => key.split(':').map(Number) as [number, number, number])
    .filter(([, , py]) => py === y)
    .map(([, x]) => x)
    .sort((a, b) => a - b);

async function codeOf(run: () => Promise<unknown>): Promise<{ code: string; params: unknown }> {
  const error = await run().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BundleEditorError);
  const e = error as BundleEditorError;
  return { code: e.code, params: e.params };
}

describe('UT-554 PanoramaMaskSession.open は壊れた nvr・深度を書き出しと同じコードで拒み、正しい nvr は開く', () => {
  it.each(['equirect', 'cubemap'] as const)('UT-554 %s', async (format) => {
    const good = await wallNvr(format);
    const session = await open(good);
    expect(session.format).toBe(format);

    const zeroHead = Buffer.from(good.bytes);
    zeroHead.fill(0, 0, 16);
    const brokenDepth = await makeMaskNvr({
      format,
      depth: sceneDepth({ format, scene: WALL }),
      entry: (k) => (k === (format === 'equirect' ? 128 : 192) ? Buffer.alloc(64) : undefined),
    });
    const V = [plannedBoxVolume('V', [2, 4], [-1, 1], [-1, 1])];
    for (const [bytes, code] of [
      [zeroHead, 'NVR_FORMAT'],
      [brokenDepth.bytes, 'DEPTH_FORMAT'],
    ] as const) {
      const a = await codeOf(() => PanoramaMaskSession.open(bytes, format, ENTRY, POSE));
      const b = await codeOf(() => maskPanoramaWith(bytes, job({ format, volumes: V })));
      expect(a.code).toBe(code);
      expect(a).toEqual(b);
    }
  });
});

describe('UT-555 overlay の区分 1 は書き出しの対象(1 px の広げの前)と同じ画素、区分 2 は当たるが壁で隠れる画素で、当たらないボリュームは矩形を返さない', () => {
  it('UT-555 1〜3', async () => {
    const nvr = await wallNvr('equirect');
    const session = await open(nvr);
    const result = await session.overlay([V1, V2, V3], occlusionOf(), { level: 3, coarse: false });
    const targets = new LevelTargets();
    await maskPanoramaWith(nvr.bytes, job({ format: 'equirect', volumes: [V1] as never }), { onTile: targets.onTile });

    // 1. V1 の区分 1 は広げる前の対象と完全一致し、広げた後とは一致しない。
    const v1 = classPixels(result, 'V1', 1);
    expect(sorted(v1)).toEqual(sorted(targets.beforeOf(3)));
    expect(sorted(v1)).not.toEqual(sorted(targets.afterOf(3)));
    for (const y of [127, 128]) expect(columnsAt(v1, y)).toEqual(range(218, 293));
    expect(classPixels(result, 'V1', 2).size).toBe(0);

    // 2. V2 は壁の向こうで区分 2 だけ。手前へ動かすと区分 1。
    expect(classPixels(result, 'V2', 1).size).toBe(0);
    expect(classPixels(result, 'V2', 2).size).toBeGreaterThan(0);
    const near = await session.overlay([V2near], occlusionOf(), { level: 3, coarse: false });
    expect(classPixels(near, 'V2', 1).size).toBeGreaterThan(0);

    // 3. V3 は矩形を返さない。矩形の外に区分の画素は無い(矩形の中だけを返す形なので、矩形の大きさと区分の画素の外接が一致する)。
    expect(result.volumes.find((v) => v.id === 'V3')?.rects).toEqual([]);
    for (const v of result.volumes) {
      for (const rect of v.rects) {
        let minX = Infinity;
        let maxX = -1;
        let minY = Infinity;
        let maxY = -1;
        for (let y = 0; y < rect.height; y++) {
          for (let x = 0; x < rect.width; x++) {
            if (rect.classes[y * rect.width + x] === 0) continue;
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
          }
        }
        expect([minX, maxX, minY, maxY]).toEqual([0, rect.width - 1, 0, rect.height - 1]);
      }
    }
  });
});

describe('UT-556 overlay は ±180° をまたぐ範囲を継ぎ目で 2 つの矩形に分け、キューブは面ごとに矩形を返し、粗いは区分を出す段の大きさを変えない', () => {
  // 隠れない場面(深度 0 は距離なしで見える)。
  const OPEN: SceneObject[] = [];
  const Vback = plannedBoxVolume('V', [-4, -2], [-1, 1], [-1, 1]) as PlannedVolume;

  it('UT-556 1. 正距円筒で経度 180° の柱は 2 つの矩形で、列 0 と列 W − 1 を 1 つずつ含み重ならない', async () => {
    const session = await open(await wallNvr('equirect', OPEN, 'open'));
    const result = await session.overlay([Vback], occlusionOf(), { level: 3, coarse: false });
    const rects = result.volumes[0]?.rects ?? [];
    expect(rects).toHaveLength(2);
    const W = result.width;
    const has = (col: number) => rects.filter((r) => r.x <= col && col < r.x + r.width).length;
    expect(has(0)).toBe(1);
    expect(has(W - 1)).toBe(1);
    const [a, b] = rects as [(typeof rects)[number], (typeof rects)[number]];
    expect(a.x + a.width <= b.x || b.x + b.width <= a.x).toBe(true);
  });

  it('UT-556 2. キューブの前と右の面にまたがる柱は面 {0, 3} の矩形', async () => {
    const session = await open(await wallNvr('cubemap', OPEN, 'open'));
    const V = plannedBoxVolume('V', [2.5, 3.5], [-3.5, -2.5], [-0.5, 0.5]) as PlannedVolume;
    const result = await session.overlay([V], occlusionOf(), { level: 3, coarse: false });
    expect([...new Set(result.volumes[0]?.rects.map((r) => r.face))].sort()).toEqual([0, 3]);
  });

  it('UT-556 3. 段の大きさは levelGeometry のその段と一致し、隠れの無い場面では段 2 の粗いと精密の区分が一致する', async () => {
    const session = await open(await wallNvr('equirect', OPEN, 'open'));
    const coarse0 = await session.overlay([Vback], occlusionOf(), { level: 0, coarse: true });
    const coarse2 = await session.overlay([Vback], occlusionOf(), { level: 2, coarse: true });
    const fine2 = await session.overlay([Vback], occlusionOf(), { level: 2, coarse: false });
    const g0 = levelGeometry('equirect', 0, 8, 8);
    const g2 = levelGeometry('equirect', 2, 32, 32);
    expect([coarse0.width, coarse0.height]).toEqual([g0.width, g0.height]);
    expect([coarse2.width, coarse2.height]).toEqual([g2.width, g2.height]);
    expect([fine2.width, fine2.height]).toEqual([g2.width, g2.height]);
    for (const c of [1, 2]) expect(sorted(classPixels(coarse2, 'V', c))).toEqual(sorted(classPixels(fine2, 'V', c)));
    expect(classPixels(fine2, 'V', 1).size).toBeGreaterThan(0);
  });
});

describe('UT-557 hits は同じ入力の nvrMask の当たりと一致し、渡したボリュームをパノラマへの処理によらず当てるものとして数える', () => {
  const blurOf = (v: PlannedVolume): PlannedVolume => ({ ...v, panorama: { method: 'gaussian', strengthDeg: 1.0, fillColor: '#808080' } });
  const noneOf = (v: PlannedVolume): PlannedVolume => ({ ...v, panorama: { method: 'none', strengthDeg: 1.0, fillColor: '#808080' } });

  async function exportHits(nvr: MaskNvr, volumes: readonly PlannedVolume[], marginPx: number, toleranceM: number): Promise<string[]> {
    const pool = new InlinePool();
    try {
      const result = await pool.run({
        kind: 'nvrMask',
        job: job({ format: nvr.format, volumes: volumes.map(blurOf) as never, marginPx, toleranceM }),
        bytes: Buffer.from(nvr.bytes),
      });
      if (result.kind !== 'nvrMask') throw new Error('nvrMask の結果のはず');
      return [...result.hits.volumes];
    } finally {
      await pool.close();
    }
  }

  it.each(['equirect', 'cubemap'] as const)('UT-557 1. %s で a は {V1}、b は {V1, V2} と nvrMask の当たりに一致する', async (format) => {
    const nvr = await wallNvr(format);
    const session = await open(nvr);
    // パノラマへの処理が「無し」のボリュームを渡しても当てるものとして数える。
    const a = await session.hits([V1, V2, V3].map(noneOf), occlusionOf());
    expect([...a.volumes].sort()).toEqual(['V1']);
    expect([...a.volumes].sort()).toEqual((await exportHits(nvr, [V1, V2, V3], 2, 0.1)).sort());
    const b = await session.hits([V1, V2near, V3], occlusionOf());
    expect([...b.volumes].sort()).toEqual(['V1', 'V2']);
    expect([...b.volumes].sort()).toEqual((await exportHits(nvr, [V1, V2near, V3], 2, 0.1)).sort());
  });

  it('UT-557 2. 隠れの設定の 4 通りとも nvrMask の当たりと一致し、toleranceM 60 では V2 が当たる', async () => {
    const nvr = await wallNvr('equirect');
    const session = await open(nvr);
    for (const marginPx of [0, 6]) {
      for (const toleranceM of [0, 60]) {
        const got = [...(await session.hits([V1, V2, V3], occlusionOf(marginPx, toleranceM))).volumes].sort();
        expect(got, `${marginPx} ${toleranceM}`).toEqual((await exportHits(nvr, [V1, V2, V3], marginPx, toleranceM)).sort());
        expect(got.includes('V2'), `${marginPx} ${toleranceM}`).toBe(toleranceM === 60);
      }
    }
  });
});

describe('UT-561 hits の examinedTiles は全ボリュームが当たった時点で打ち切った数で、当たらないボリュームを足すと増え、当たりは変わらない', () => {
  it('UT-561 1・2', async () => {
    const session = await open(await wallNvr('equirect'));
    const N = 128;
    const a = await session.hits([V1], occlusionOf());
    const b = await session.hits([V1, V2], occlusionOf());
    const c = await session.hits([V1, V3], occlusionOf());
    expect(a.examinedTiles).toBeGreaterThanOrEqual(1);
    expect(a.examinedTiles).toBeLessThan(N);
    expect(b.examinedTiles).toBeGreaterThan(a.examinedTiles);
    expect(c.examinedTiles).toBeGreaterThan(a.examinedTiles);
    for (const r of [a, b, c]) expect(r.volumes).toEqual(['V1']);
  });
});

describe('UT-558 preview は最上段の変わるタイルだけを返し、バイト列は書き出しの同じ番号のタイルと一致し、signal の中断は ABORTED', () => {
  const M1 = plannedRectMask('M1', [5, 15], [0, 10]);
  const gridNvr = (): Promise<MaskNvr> => makeMaskNvr({ format: 'equirect', version: Buffer.from([0, 0, 2]), content: 'grid' });
  const settingsOf = (method: 'gaussian' | 'mosaic' | 'fill', fillColor?: string): ExportSettings =>
    resolveExportSettings({ panorama: { method, ...(fillColor === undefined ? {} : { fillColor }) } });
  /** a の 5 つの設定(fill は fillColor 省く・#1f2a44・average)。 */
  const CASES: readonly { readonly method: 'gaussian' | 'mosaic' | 'fill'; readonly fillColor?: string }[] = [
    { method: 'gaussian' },
    { method: 'mosaic' },
    { method: 'fill' },
    { method: 'fill', fillColor: '#1f2a44' },
    { method: 'fill', fillColor: 'average' },
  ];

  it('UT-558 1. 5 つの設定とも、番号の集合は {107, 108} で、バイト列と MIME が nvrMask の梱包した nvr の同じエントリと一致する', async () => {
    const nvr = await gridNvr();
    const session = await PanoramaMaskSession.open(nvr.bytes, 'equirect', ENTRY, POSE);
    for (const { method, fillColor } of CASES) {
      const label = `${method} ${fillColor ?? '(省く)'}`;
      const j = job({ masks2d: [M1], method, ...(fillColor === undefined ? {} : { fillColor }) });
      const tiles = await session.preview([], j.masks2d, settingsOf(method, fillColor));
      const outcome = await maskPanoramaWith(nvr.bytes, j);
      if (!outcome.changed) throw new Error(`${label} は変えたはず`);
      const top = outcome.tiles.filter((t) => t.level === 3).map((t) => t.index);
      expect(top, label).toEqual([107, 108]);
      expect(tiles.map((t) => t.index), label).toEqual(top);
      const packed = NvrArchive.parse(Buffer.from(outcome.bytes), 'equirect');
      for (const tile of tiles) {
        expect(tile.mime).toBe('image/jpeg');
        expect(tile.data.equals(packed.entries[tile.index]!.data), `${label} ${tile.index}`).toBe(true);
      }
    }
  });

  it('UT-558 2. 符号化し直しても元と同じタイルしか無い単色の nvr は空の配列', async () => {
    const same = await makeMaskNvr({ format: 'equirect', content: 'solid', solidColor: [128, 128, 128] });
    const session = await PanoramaMaskSession.open(same.bytes, 'equirect', ENTRY, POSE);
    expect(await session.preview([], job({ masks2d: [M1], method: 'fill' }).masks2d, settingsOf('fill'))).toEqual([]);
  });

  it('UT-558 3. 中断済みの signal と、最初のタイルを返す前に中断した signal は ABORTED', async () => {
    const nvr = await gridNvr();
    const session = await PanoramaMaskSession.open(nvr.bytes, 'equirect', ENTRY, POSE);
    const done = new AbortController();
    done.abort();
    expect((await codeOf(() => session.preview([], [M1], settingsOf('gaussian'), { signal: done.signal }))).code).toBe('ABORTED');
    const later = new AbortController();
    const running = session.preview([], [M1], settingsOf('gaussian'), { signal: later.signal });
    later.abort();
    expect((await codeOf(() => running)).code).toBe('ABORTED');
  });
});

describe('UT-W150 hits は対象を持つ最初のタイルを書き出しと同じく復号し、復号できなければ書き出しと同じコードで止まる', () => {
  it('UT-W150 1〜3', async () => {
    const base = { format: 'equirect' as const, version: Buffer.from([0, 0, 2]), content: 'grid' as const };
    const nvr = await makeMaskNvr(base);
    const Vt = plannedBoxVolume('Vt', [2, 4], [-1, 1], [-1, 1]) as PlannedVolume;
    const outcome = await maskPanoramaWith(nvr.bytes, job({ volumes: [Vt] as never }));
    if (!outcome.changed) throw new Error('変えたはず');
    const indices = outcome.tiles.map((t) => t.index);
    const t0 = Math.min(...indices);
    const t1 = Math.max(...indices);
    expect(t0).toBeLessThan(t1);

    // 1. 壊していない nvr は {Vt}。
    expect((await (await PanoramaMaskSession.open(nvr.bytes, 'equirect', ENTRY, POSE)).hits([Vt], occlusionOf())).volumes).toEqual(['Vt']);

    // 2. t0 を壊すと TILE_FORMAT { entry, index: t0 } で、nvrMask と同じ。
    const brokenFirst = await makeMaskNvr({ ...base, entry: (k) => (k === t0 ? Buffer.alloc(64) : undefined) });
    const hitsError = await codeOf(async () => (await PanoramaMaskSession.open(brokenFirst.bytes, 'equirect', ENTRY, POSE)).hits([Vt], occlusionOf()));
    expect(hitsError).toEqual({ code: 'TILE_FORMAT', params: { entry: ENTRY, index: t0 } });
    expect(await codeOf(() => maskPanoramaWith(brokenFirst.bytes, job({ volumes: [Vt] as never })))).toEqual(hitsError);

    // 3. t1 だけを壊すと hits は投げずに {Vt}、nvrMask は index t1 の TILE_FORMAT。
    const brokenLast = await makeMaskNvr({ ...base, entry: (k) => (k === t1 ? Buffer.alloc(64) : undefined) });
    expect((await (await PanoramaMaskSession.open(brokenLast.bytes, 'equirect', ENTRY, POSE)).hits([Vt], occlusionOf())).volumes).toEqual(['Vt']);
    expect(await codeOf(() => maskPanoramaWith(brokenLast.bytes, job({ volumes: [Vt] as never })))).toEqual({
      code: 'TILE_FORMAT',
      params: { entry: ENTRY, index: t1 },
    });
  });
});

describe('UT-W203 カメラを囲むボリュームは視線ごとの判定を省いても、区分が書き出しの対象(視線ごとに rayEntry で判定する側)と一致する', () => {
  // 隠れない場面(深度 0 は距離なし)と壁の場面。カメラは原点。
  const Vc = plannedBoxVolume('Vc', [-0.5, 0.5], [-0.4, 0.3], [-0.2, 0.6]) as PlannedVolume;
  // 外接球はカメラを含む(円錐が全周)が、柱はカメラを含まない(多角形の外)。近道に入ってはいけない側。
  const Vside = plannedBoxVolume('Vs', [0.2, 1], [0.2, 1], [-3, 3]) as PlannedVolume;
  // 高さの外(z の板の外)。外接球はカメラを含む。
  const Vabove = plannedBoxVolume('Va', [-0.5, 0.5], [-0.5, 0.5], [0.1, 3]) as PlannedVolume;

  for (const format of ['equirect', 'cubemap'] as const) {
    it(`UT-W203 ${format}: Vc は全画素が区分 1 で書き出しの対象と一致し、円錐が全周でも柱の外の Vs・Va は書き出しの対象と一致する`, async () => {
      const nvr = await wallNvr(format);
      const session = await open(nvr);
      const result = await session.overlay([Vc, Vside, Vabove], occlusionOf(), { level: 3, coarse: false });
      for (const v of [Vc, Vside, Vabove]) {
        const targets = new LevelTargets();
        await maskPanoramaWith(nvr.bytes, job({ format, volumes: [v] as never }), { onTile: targets.onTile });
        expect(sorted(classPixels(result, v.id, 1)), v.id).toEqual(sorted(targets.beforeOf(3)));
        expect(classPixels(result, v.id, 2).size, v.id).toBe(0);
      }
      // Vc は段の全画素(隠れない)。Vs・Va は一部だけ(近道に入っていない)。
      const faces = format === 'equirect' ? 1 : 6;
      expect(classPixels(result, 'Vc', 1).size).toBe(faces * result.width * result.height);
      for (const id of ['Vs', 'Va']) {
        const size = classPixels(result, id, 1).size;
        expect(size, id).toBeGreaterThan(0);
        expect(size, id).toBeLessThan(faces * result.width * result.height);
      }
    });
  }
});

describe('UT-1107 preview はボリュームごとのパノラマへの処理で当て、「無し」のボリュームを除き、書き出しの同じ番号のタイルとバイト一致する', () => {
  type PanoProc = { readonly method: 'gaussian' | 'mosaic' | 'fill' | 'none'; readonly strengthDeg: number; readonly fillColor: string };
  const V = (id: string, panorama: PanoProc) => plannedBoxVolume(id, [10, 11], [-0.5, 0.5], [-0.5, 0.5], { panorama }) as unknown as PlannedVolume;
  const M = plannedRectMask('M', [0, 10], [0, 10]);
  const red: PanoProc = { method: 'fill', strengthDeg: 1, fillColor: '#ff0000' };
  const mosaic: PanoProc = { method: 'mosaic', strengthDeg: 2, fillColor: '#808080' };
  const none: PanoProc = { method: 'none', strengthDeg: 1, fillColor: '#808080' };

  it('UT-1107 1・2. [V べた塗り赤, W 無し] と M(ぼかす)の preview は、W を除いた書き出しの最上段と一致し、W を渡さない preview と同じ', async () => {
    const nvr = await makeMaskNvr({ format: 'equirect', version: Buffer.from([0, 0, 2]), content: 'grid' });
    const session = await PanoramaMaskSession.open(nvr.bytes, 'equirect', ENTRY, POSE);
    const settings = resolveExportSettings({ panorama: { method: 'gaussian' } });
    for (const first of [red, mosaic]) {
      const label = first.method;
      const tiles = await session.preview([V('V', first), V('W', none)], [M], settings);
      const without = await session.preview([V('V', first)], [M], settings);
      const outcome = await maskPanoramaWith(nvr.bytes, job({ volumes: [V('V', first)] as never, masks2d: [M], method: 'gaussian', keepVolumeProcess: true }));
      if (!outcome.changed) throw new Error(`${label} は変えたはず`);
      const top = outcome.tiles.filter((t) => t.level === 3).map((t) => t.index);
      expect(tiles.map((t) => t.index), label).toEqual(top);
      expect(without.map((t) => t.index), label).toEqual(top);
      const packed = NvrArchive.parse(Buffer.from(outcome.bytes), 'equirect');
      tiles.forEach((tile, i) => {
        expect(tile.data.equals(packed.entries[tile.index]!.data), `${label} ${tile.index}`).toBe(true);
        expect(tile.data.equals(without[i]!.data), `${label} ${tile.index}`).toBe(true);
      });
    }
    // 無しのボリュームだけなら空。
    expect(await session.preview([V('W', none)], [], settings)).toEqual([]);
  }, timeout(30_000));
});
