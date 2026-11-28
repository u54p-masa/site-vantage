// mesh-plan.ts(詳細設計 §17.4.1・§17.2.2・§17.9、機能設計 §16.5.1)。判定・パノラマの列・空きを直接渡す。
import { describe, expect, it } from 'vitest';
import {
  MESH_DISK,
  MESH_MEMORY,
  checkBuildInputs,
  checkDisk,
  checkMemory,
  estimateDiskBytes,
  estimateMemoryBytes,
  estimateRepresentatives,
  inferenceConditions,
  planStages,
  resolveDepth,
  selectPanoramas,
  type BuildInputs,
  type PlanImage,
} from '../../../src/main/mesh/mesh-plan.ts';
import { judgeMesh } from '../../../src/main/mesh/mesh-judge.ts';
import { DEFAULT_MESH_CONDITIONS, type AiMeshStatus } from '../../../src/shared/mesh-api.ts';
import { boxInLocal, expandBox, frameOfBox, localToSite } from '../../../src/shared/mesh-box.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

const box = { center: [0, 0, 1.5] as Vec3, size: [4, 4, 3] as Vec3, yaw: Math.PI / 4 };
const frame = frameOfBox(box);
const range = expandBox(boxInLocal(box));
const img = (imageId: number, position: Vec3, over: Partial<PlanImage> = {}): PlanImage => ({ imageId, datasetId: 1, position, hidden: false, ...over });
const ds = new Set([1]);

describe('UT-2017 使うパノラマは控えたデータセット・非表示でない・撮影位置が広げた範囲の中のもので、200 枚まで', () => {
  it('a・b は選ばれ、c・d・e は選ばれない。a が最初', () => {
    const r = selectPanoramas(
      [
        img(2, localToSite(frame, [2.9, 2.9, 2.4])),
        img(3, [3.5, 3.5, 1.5]),
        img(4, [0.1, 0, 1.5], { datasetId: 2 }),
        img(5, [0.1, 0, 1.5], { hidden: true }),
        img(1, [0, 0, 1.5]),
      ],
      ds,
      frame,
      range,
    );
    expect(r.ok && r.value.map((p) => p.imageId)).toEqual([1, 2]);
  });
  it('f 一直線に 0.01 m 間隔の 201 枚は中心に近い 200 枚が近い順', () => {
    const imgs = Array.from({ length: 201 }, (_, k) => img(1000 + 200 - k, localToSite(frame, [0.01 * (200 - k), 0, 0])));
    const r = selectPanoramas(imgs, ds, frame, range);
    expect(r.ok && r.value.map((p) => p.imageId)).toEqual(Array.from({ length: 200 }, (_, k) => 1000 + k));
  });
  it('g 1 枚も合わなければ noPanoramas', () => {
    expect(selectPanoramas([img(3, [3.5, 3.5, 1.5])], ds, frame, range)).toEqual({ ok: false, error: { kind: 'mesh', reason: 'noPanoramas' } });
  });
});

describe('UT-W1103 mesh-plan の境の分岐(見積もり 0・パノラマちょうど 200 枚・1 枚)', () => {
  it('a 見積もり 0 の代表の点の見積もりは 0', () => expect(estimateRepresentatives(0, range, 0.02)).toBe(0));
  it('b ちょうど 200 枚は全部、c 1 枚は 1 枚', () => {
    const imgs = Array.from({ length: 200 }, (_, k) => img(k, localToSite(frame, [0.01 * k, 0, 0])));
    const r = selectPanoramas(imgs, ds, frame, range);
    expect(r.ok && r.value).toHaveLength(200);
    const one = selectPanoramas([img(9, [0, 0, 1.5])], ds, frame, range);
    expect(one.ok && one.value).toHaveLength(1);
  });
  it('d 撮影位置が範囲の面の上は選ばれる', () => {
    const r = selectPanoramas([img(7, localToSite({ origin: frame.origin, yaw: 0 }, [0, 0, 2.5]))], ds, frame, range);
    expect(r.ok && r.value.map((p) => p.imageId)).toEqual([7]);
  });
});

const usable = { usable: true } as const;
const judge = (over: Partial<AiMeshStatus> = {}): AiMeshStatus => ({ variant: 'gpu', meshing: usable, holes: usable, mask: usable, pointing: usable, reasons: [], notices: [], ...over });

describe('UT-2018 段階の予定は判定と条件の穴の補完から決め、飛ばす段階に理由を添える', () => {
  const states = (p: ReturnType<typeof planStages>) => Object.fromEntries(p.plan.map((i) => [i.stage, i.state === 'run' ? 'run' : `skip:${i.reason}`]));
  it('a 全部使える・holeFill 真', () => {
    const p = planStages(judge(), { holeFill: true });
    expect(p.plan.map((i) => i.state)).toEqual(Array(8).fill('run'));
    expect(p.mask).toEqual({ state: 'run' });
  });
  it('b holeFill 偽は段階 5 が conditionOff', () => {
    expect(states(planStages(judge(), { holeFill: false }))['holes']).toBe('skip:conditionOff');
  });
  it('c CPU のみの形', () => {
    const j = judgeMesh({ caps: { reasons: [], requestKinds: ['meshBuild'], methods: [], notices: [], depthReason: 'noGpu' }, installed: true, variant: 'cpu' });
    const p = planStages(j, { holeFill: true });
    expect(states(p)).toEqual({ read: 'run', thin: 'run', poisson: 'run', membrane: 'run', holes: 'skip:noGpu', clip: 'run', color: 'run', pointing: 'skip:noSentenceTier' });
    expect(p.mask).toEqual({ state: 'skip', reason: 'noSam' });
  });
  it('d 指摘だけ使えない', () => {
    const p = planStages(judge({ pointing: { usable: false, reason: 'noSentenceTier' } }), { holeFill: true });
    expect(p.plan.filter((i) => i.state === 'skip')).toEqual([{ stage: 'pointing', state: 'skip', reason: 'noSentenceTier' }]);
  });
});

describe('UT-2019 代表の点の見積もりは min(見積もり, 範囲の表面積 × 3 ÷ v²)', () => {
  const r = { center: [0, 0, 0] as Vec3, half: [2, 2, 1.5] as Vec3 };
  it('a〜c', () => {
    expect(estimateRepresentatives(1_000_000, r, 0.02)).toBe(600_000);
    expect(estimateRepresentatives(500_000, r, 0.02)).toBe(500_000);
    expect(estimateRepresentatives(600_000, r, 0.02)).toBe(600_000);
  });
});

describe('UT-2020 一時ディスクは見積もりが 10 GiB を超えるか、空きが見積もり + 2 GiB に満たなければ disk で拒む', () => {
  const E = estimateDiskBytes(10, 1_000_000);
  it('E がパノラマ 1 枚あたり 40 MiB と代表の点 × 2 × 16 バイトを含み、d パノラマを 1 枚増やすと 40 MiB 増える', () => {
    expect(E - estimateDiskBytes(0, 1_000_000)).toBe(400 * MiB);
    expect(estimateDiskBytes(0, 1_000_000)).toBeGreaterThanOrEqual(1_000_000 * 2 * 16);
    expect(estimateDiskBytes(11, 1_000_000) - E).toBe(40 * MiB);
  });
  it('a 空きが E + 2 GiB は通る、b 1 バイト少なければ disk で要る量を添える', () => {
    expect(checkDisk(E, E + 2 * GiB).ok).toBe(true);
    expect(checkDisk(E, E + 2 * GiB - 1)).toEqual({ ok: false, error: { kind: 'mesh', reason: 'disk', detail: E + 2 * GiB } });
  });
  it('c 見積もりが 10 GiB を超えれば空きが十分でも disk', () => {
    // 1 枚 40 MiB × 256 枚がちょうど 10 GiB。代表の点を 1 つ足すと 10 GiB を超える。
    expect(estimateDiskBytes(256, 0)).toBe(MESH_DISK.totalBytes);
    expect(checkDisk(estimateDiskBytes(256, 0), 1e15).ok).toBe(true);
    expect(checkDisk(estimateDiskBytes(256, 1), 1e15)).toMatchObject({ ok: false, error: { kind: 'mesh', reason: 'disk' } });
    expect(checkDisk(MESH_DISK.totalBytes + 1, 1e15).ok).toBe(false);
  });
});

describe('UT-2021 PC のメモリは係数 × 代表の点 + 係数 × 4^深さで見積もり、深さが自動なら autoDepth の値を使う', () => {
  const reps = 600_000;
  it('a depth 10・b depth auto(autoDepth 11)', () => {
    expect(estimateMemoryBytes(reps, 10)).toBe(MESH_MEMORY.perRepresentativeBytes * reps + MESH_MEMORY.perDepthCellBytes * 4 ** 10);
    const r = { center: [0, 0, 0] as Vec3, half: [6, 4, 2] as Vec3 };
    const d = resolveDepth({ depth: 'auto', voxelSize: 0.01 }, r);
    expect(d).toEqual({ value: 11, auto: true });
    expect(estimateMemoryBytes(reps, d.value)).toBe(MESH_MEMORY.perRepresentativeBytes * reps + MESH_MEMORY.perDepthCellBytes * 4 ** 11);
    expect(resolveDepth({ depth: 10, voxelSize: 0.01 }, r)).toEqual({ value: 10, auto: false });
  });
  it('c 等しい空きは通り、d 1 バイト少なければ memory で要る量を添える', () => {
    const need = estimateMemoryBytes(reps, 10);
    expect(checkMemory(need, need).ok).toBe(true);
    expect(checkMemory(need, need - 1)).toEqual({ ok: false, error: { kind: 'mesh', reason: 'memory', detail: need } });
  });
});

const inputs = (over: Partial<BuildInputs> = {}): BuildInputs => ({
  received: { chunks: 3, points: 2_500_000 },
  request: { chunks: 3, representatives: 2_500_000, boxPoints: 1_000 },
  panoramas: [{ state: 'ready', hasDepth: true }, { state: 'ready', hasDepth: true }, { state: 'skipped' }],
  ...over,
});

describe('UT-2022 checkBuildInputs は塊と点の数の一致・箱の中の点 1,000・奥行きのあるパノラマ 1 枚を確かめる', () => {
  it('a 通る', () => expect(checkBuildInputs(inputs()).ok).toBe(true));
  it('b boxPoints 999 は tooFewPoints', () => expect(checkBuildInputs(inputs({ request: { chunks: 3, representatives: 2_500_000, boxPoints: 999 } }))).toEqual({ ok: false, error: { kind: 'mesh', reason: 'tooFewPoints' } }));
  it('c 全パノラマが飛ばしたは noDepth', () => expect(checkBuildInputs(inputs({ panoramas: [{ state: 'skipped' }, { state: 'skipped' }, { state: 'skipped' }] }))).toEqual({ ok: false, error: { kind: 'mesh', reason: 'noDepth' } }));
});

describe('UT-2026 checkBuildInputs は塊・点の数の不一致と準備の途中のパノラマを inputIncomplete で拒む', () => {
  const incomplete = { ok: false, error: { kind: 'mesh', reason: 'inputIncomplete' } };
  it('a representatives 2,499,999', () => expect(checkBuildInputs(inputs({ request: { chunks: 3, representatives: 2_499_999, boxPoints: 1_000 } }))).toEqual(incomplete));
  it('b 届いた塊 2', () => expect(checkBuildInputs(inputs({ received: { chunks: 2, points: 2_500_000 } }))).toEqual(incomplete));
  it('c 1 枚が準備の途中', () => expect(checkBuildInputs(inputs({ panoramas: [{ state: 'ready', hasDepth: true }, { state: 'pending' }, { state: 'skipped' }] }))).toEqual(incomplete));
  it('d 不一致に boxPoints 999 と全パノラマが飛ばしたを重ねても inputIncomplete が先', () => {
    expect(checkBuildInputs({ received: { chunks: 2, points: 2_500_000 }, request: { chunks: 3, representatives: 2_500_000, boxPoints: 999 }, panoramas: [{ state: 'skipped' }] })).toEqual(incomplete);
  });
});

describe('UT-2023 推論の部品へ渡す条件は控えた条件に、スレッドの数(論理コアの数)と乱数の種 0 を足したもの', () => {
  it('threads 12・seed 0 で他のキーを持たない', () => {
    const c = inferenceConditions(DEFAULT_MESH_CONDITIONS, 12);
    expect(c).toEqual({ ...DEFAULT_MESH_CONDITIONS, threads: 12, seed: 0 });
    expect(Object.keys(c).sort()).toEqual(['densityPercent', 'depth', 'distanceThreshold', 'holeFill', 'opacity', 'seed', 'threads', 'voxelSize']);
  });
});
