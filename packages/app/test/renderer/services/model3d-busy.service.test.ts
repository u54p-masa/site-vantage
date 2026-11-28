// model3d-busy.service.ts(詳細設計 §14.8.1、機能設計 §13.12.3)。
import { describe, expect, it } from 'vitest';
import { formatMb, Model3dBusyService } from '../../../src/renderer/services/model3d-busy.service.ts';

const MiB = 1024 * 1024;

describe('model3d-busy.service', () => {
  it('UT-1387 書き込みの操作は同時に 1 つで、処理中の札と読み込みの札の状態を持つ', async () => {
    const b = new Model3dBusyService();
    const lease = b.acquire('place')!;
    expect(b.acquire('remove')).toBeNull();
    expect(b.canWrite()).toBe(false);
    lease.stage('prepare');
    lease.progress(12.34 * MiB, 40 * MiB);
    expect(b.card()).toMatchObject({ kind: 'place', stage: 'prepare' });
    expect(`${formatMb(b.card()!.done!)} / ${formatMb(b.card()!.total!)}`).toBe('12.3 / 40.0');
    lease.stage('copy');
    expect(b.card()).toMatchObject({ stage: 'copy', done: null, total: null });
    // 札は 1 枚。
    expect(b.card()!.kind).toBe('place');
    const idle = b.whenIdle();
    lease.release();
    await idle;
    expect(b.card()).toBeNull();
    expect(b.canWrite()).toBe(true);
    lease.stage('remove');
    expect(b.card()).toBeNull();
    // 3 件の一括表示で 1 件を読み終える。
    b.beginLoad('a', 'A');
    b.beginLoad('b', 'B');
    b.beginLoad('c', 'C');
    b.endLoad('a');
    expect(b.loadCard()).toEqual({ done: 1, total: 3, names: ['B', 'C'] });
    b.endLoad('b');
    b.endLoad('c');
    expect(b.loadCard()).toBeNull();
  });

  it('取りやめは持ち手の signal を切る', () => {
    const b = new Model3dBusyService();
    const lease = b.acquire('duplicate')!;
    lease.targets(['x']);
    expect([...b.targets()]).toEqual(['x']);
    b.abortCurrent();
    expect(lease.signal.aborted).toBe(true);
    lease.release();
    expect(b.targets().size).toBe(0);
  });
});
