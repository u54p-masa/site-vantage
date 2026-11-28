// mask-service の worker の中身 MaskServiceWorker のセッションの持ち方(詳細設計 §4.11.1・§2.12。test-unit/cli-edit.yml の UT-W181)。
// worker を主スレッドでつなぎ、PanoramaMaskSession.open と session.overlay の呼び出しを数える。
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PanoramaMaskSession } from '@bundle-editor/core';
import type { Volume } from '@bundle-editor/core/geometry';
import { makeMaskBundle, makeTempDir, prismVolume, type TempDir } from '../../core/test/synth/index.ts';
import { MaskServiceWorker, type FromWorker, type ToWorker, type WorkerRole } from '../src/mask-service/worker.ts';
import { timeout } from '../../core/test/timeout.ts';

// 全体を並べて流す負荷の下では、合成 nvr の sharp の処理と worker の往復が既定の 5 秒を超えうる。
vi.setConfig({ testTimeout: timeout(60_000), hookTimeout: timeout(60_000) });

const V1 = prismVolume('V1', [9, 11], [4, 6], [0, 3]) as unknown as Volume;
const V3 = prismVolume('V3', [9, 11], [-6, -4], [0, 3]) as unknown as Volume;

let tmp: TempDir;
let bundlePath: string;
beforeAll(async () => {
  tmp = await makeTempDir('be-mask-worker-');
  // d0 に nvr を持つ地点を 17 置く(後回しの worker の 16 地点の控えを溢れさせるため)。
  const made = await makeMaskBundle({
    datasets: (defaults) => [
      {
        ...defaults[0]!,
        potree: null,
        ply: null,
        panoramas: Array.from({ length: 17 }, (_, i) => ({ name: String(i).padStart(5, '0'), position: [i, 0, 1.5] as const, quaternion: [1, 0, 0, 0] as const })),
      },
    ],
  });
  bundlePath = await tmp.write('site.bundle', made.bytes);
});
afterAll(async () => {
  await tmp.dispose();
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** worker を主スレッドでつなぎ、res を id で待てるようにする。 */
function connect(role: WorkerRole) {
  const received: FromWorker[] = [];
  let listener: ((m: ToWorker) => void) | null = null;
  new MaskServiceWorker(
    {
      postMessage: (m) => received.push(m),
      onMessage: (l) => {
        listener = l;
      },
    },
    { bundlePath, role },
  );
  let nextId = 1;
  const run = async (op: 'overlay' | 'count', args: unknown): Promise<FromWorker> => {
    const id = nextId++;
    listener!({ t: 'run', id, op, args });
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const res = received.find((m) => m.t === 'res' && m.id === id);
      if (res !== undefined) return res;
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    throw new Error('応答が無い');
  };
  return { run, received };
}

const pano = (index: number) => ({ dataset: 'd0', index });
const overlayArgs = (index: number, key: string, coarse: boolean, volume: Volume = V1) => ({
  pano: pano(index),
  volumes: [{ id: 'v', key, volume }],
  occlusion: {},
  level: coarse ? 0 : 2,
  coarse,
});

describe('UT-W181 急ぐ worker のセッションは今の地点の 1 つ、後回しは最近の 16 地点を持ち、急ぐ worker の見えの段は鍵と精密 / 粗いで控える', () => {
  it('UT-W181 a. 急ぐ側に P・P・Q・P の overlay は open 3 回', async () => {
    const open = vi.spyOn(PanoramaMaskSession, 'open');
    const w = connect('urgent');
    for (const index of [0, 0, 1, 0]) expect(await w.run('overlay', overlayArgs(index, 'k', false))).toMatchObject({ ok: true });
    expect(open).toHaveBeenCalledTimes(3);
  });

  it('UT-W181 b. 同じ地点で同じ鍵の精密・精密・粗い・別の鍵の精密は見えの段の計算 3 回', async () => {
    const overlay = vi.spyOn(PanoramaMaskSession.prototype, 'overlay');
    const w = connect('urgent');
    const results = [];
    for (const args of [overlayArgs(0, 'k', false), overlayArgs(0, 'k', false), overlayArgs(0, 'k', true), overlayArgs(0, 'k3', false, V3)]) {
      results.push(await w.run('overlay', args));
    }
    expect(results.every((r) => r.t === 'res' && r.ok)).toBe(true);
    expect(overlay).toHaveBeenCalledTimes(3);
    // 控えから返した値は 1 回目と同じ。
    expect(results[1]).toEqual({ ...results[0], id: (results[1] as { id: number }).id });
  });

  it('UT-W181 c. 後回し側に 17 地点を 1 回ずつ count した後の 1 地点目と 17 地点目は open 1 回', async () => {
    const open = vi.spyOn(PanoramaMaskSession, 'open');
    const w = connect('deferred');
    const count = (indexes: number[]) => ({ volumes: [{ key: 'k', volume: V1 }], occlusion: {}, items: indexes.map((i) => ({ pano: pano(i), keys: ['k'] })) });
    expect(await w.run('count', count(Array.from({ length: 17 }, (_, i) => i)))).toMatchObject({ ok: true });
    expect(open).toHaveBeenCalledTimes(17);
    expect(await w.run('count', count([0, 16]))).toMatchObject({ ok: true });
    expect(open).toHaveBeenCalledTimes(18);
    expect(w.received.filter((m) => m.t === 'counted')).toHaveLength(19);
  });
});
