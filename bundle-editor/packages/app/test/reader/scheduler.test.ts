// reader/scheduler.ts(詳細設計 §4.21。test-unit/app-reader.yml の UT-460)。偽の仕事で、始まりと終わりを外から決める。
import { describe, expect, it } from 'vitest';
import { Scheduler } from '../../src/reader/scheduler.ts';
import type { Priority } from '../../src/shared/protocol.ts';

const LOW = new Set<Priority>(['cloudNode', 'map', 'prefetch']);

describe('UT-460 優先度の列は優先度の順・同じ優先度は来た順で、同時は 2 つまで、うち cloudNode・map・prefetch は 1 つまで', () => {
  it('UT-460 始まった順と走っている数', async () => {
    const scheduler = new Scheduler();
    const started: string[] = [];
    const running = new Map<string, { priority: Priority; finish: () => void }>();
    const order: string[] = [];
    const snapshots: { total: number; low: number; names: string[] }[] = [];
    const job = (name: string, priority: Priority) =>
      scheduler.submit(started.length + 1000 + order.push(name), priority, () => {
        started.push(name);
        return new Promise<void>((resolve) => running.set(name, { priority, finish: resolve }));
      });
    const all = [job('B1', 'current'), job('B2', 'current')];
    await Promise.resolve();
    for (const [name, p] of [['P1', 'prefetch'], ['A1', 'map'], ['C1', 'cloudNode'], ['K1', 'markers'], ['U1', 'current'], ['M1', 'move'], ['U2', 'current'], ['C2', 'cloudNode']] as const) {
      all.push(job(name, p));
    }
    const record = (): void => {
      const names = [...running.keys()];
      snapshots.push({ total: names.length, low: names.filter((n) => LOW.has(running.get(n)!.priority)).length, names });
    };
    record();
    const afterFinish: Record<string, string[]> = {};
    while (running.size > 0) {
      const [name, entry] = [...running.entries()].sort((a, b) => started.indexOf(a[0]) - started.indexOf(b[0]))[0]!;
      running.delete(name);
      entry.finish();
      await new Promise((r) => setTimeout(r, 0));
      afterFinish[name] = [...running.keys()];
      record();
    }
    await Promise.all(all);
    expect(started.slice(2)).toEqual(['M1', 'U1', 'U2', 'K1', 'C1', 'C2', 'A1', 'P1']);
    for (const s of snapshots) {
      expect(s.total).toBeLessThanOrEqual(2);
      expect(s.low).toBeLessThanOrEqual(1);
    }
    expect(afterFinish['K1']).toEqual(['C1']);
  });
});

describe('UT-W123 走っている仕事の取り消しは 1 回目だけ効き、2 回目と知らない id は false', () => {
  it('UT-W123 取り消しの戻り値と応答', async () => {
    const scheduler = new Scheduler();
    let finish!: (v: string) => void;
    const result = scheduler.submit(1, 'current', () => new Promise<string>((r) => (finish = r)));
    await Promise.resolve();
    expect(scheduler.running).toBe(1);
    expect([scheduler.cancel(1), scheduler.cancel(1), scheduler.cancel(2)]).toEqual([true, false, false]);
    await expect(result).rejects.toMatchObject({ code: 'ABORTED' });
    finish('late');
    await new Promise((r) => setTimeout(r, 0));
    expect(scheduler.running).toBe(0);
    expect(scheduler.cancel(1)).toBe(false);
  });
});
