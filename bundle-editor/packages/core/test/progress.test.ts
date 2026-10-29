// 進捗イベント(詳細設計 §3.4)。roundtrip を通す試験は書き出しの流れの実装を待つ。
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { roundtrip } from '../src/pipeline/pipeline.ts';
import type { ProgressEvent, ProgressPhase } from '../src/pipeline/progress.ts';
import { makeBundleM, makeTempDir, type SynthBundle, type TempDir } from './synth/index.ts';

let dir: TempDir;

beforeEach(async () => {
  dir = await makeTempDir('be-progress-');
});

afterEach(async () => {
  await dir.dispose();
});

/** 変換の単位の数: パノラマの nvr(地図の nvr は数えない)+ 実ノード + PLY。 */
function transformUnits(bundle: SynthBundle): number {
  return bundle.datasets.reduce((sum, d) => sum + d.nvrs.size + (d.potree?.nodes.length ?? 0) + (d.ply === null ? 0 : 1), 0);
}

describe('UT-147 進捗は open → transform と write の交互 → verify の順で、総数は変換の単位とエントリ数', () => {
  // TODO(書き出しの流れの実装後に skip を外す): roundtrip が未実装の間は流せない。
  it.skip('UT-147 合成 bundle M の roundtrip(output あり)の進捗の順・総数・件数', async () => {
    const bundle = makeBundleM();
    const input = await dir.write('in.bundle', bundle.bytes);
    const events: ProgressEvent[] = [];
    await roundtrip({ input, output: join(dir.path, 'out.bundle'), workDir: dir.path, pool: 'inline', onProgress: (e) => events.push(e) });

    // 1. 順: open → (transform と write) → verify。verify の後に transform・write が来ない。
    const phases = events.map((e) => e.phase);
    const lastOpen = phases.lastIndexOf('open');
    const firstVerify = phases.indexOf('verify');
    expect(lastOpen).toBeGreaterThanOrEqual(0);
    expect(firstVerify).toBeGreaterThan(lastOpen);
    expect(phases.slice(0, lastOpen + 1).every((p) => p === 'open')).toBe(true);
    expect(phases.slice(lastOpen + 1, firstVerify).every((p) => p === 'transform' || p === 'write')).toBe(true);
    expect(phases.slice(firstVerify).every((p) => p === 'verify')).toBe(true);
    const middle = phases.slice(lastOpen + 1, firstVerify);
    const switches = middle.filter((p, i) => i > 0 && p !== middle[i - 1]).length;
    expect(switches).toBeGreaterThanOrEqual(1);

    // 2. 総数: transform = nvr 4 + 実ノード数の合計 + PLY 2、write と verify = エントリ数。
    expect(bundle.datasets.reduce((n, d) => n + d.nvrs.size, 0)).toBe(4);
    expect(bundle.datasets.filter((d) => d.ply !== null)).toHaveLength(2);
    const totalOf = (phase: ProgressPhase): number[] => [...new Set(events.filter((e) => e.phase === phase).map((e) => e.total))];
    expect(totalOf('transform')).toEqual([transformUnits(bundle)]);
    expect(totalOf('write')).toEqual([bundle.entries.length]);
    expect(totalOf('verify')).toEqual([bundle.entries.length]);

    // 3. done は 1 ずつ増えて最後が total。各イベントに entry がある。
    for (const phase of ['open', 'transform', 'write', 'verify'] as const) {
      const ofPhase = events.filter((e) => e.phase === phase);
      expect(ofPhase.map((e) => e.done)).toEqual(ofPhase.map((_, i) => i + 1));
      expect(ofPhase.at(-1)?.done).toBe(ofPhase.at(-1)?.total);
    }
    expect(events.every((e) => typeof e.entry === 'string' && e.entry.length > 0)).toBe(true);
  });
});
