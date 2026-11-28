// cache-service.ts のサイトごとのダウンロードの足し分(詳細設計 §49.3)。仕事は偽の runJob、記録は一時フォルダの実物。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CacheService, type CacheHost } from '../../../src/main/cache/cache-service.ts';
import type { PinJobContext } from '../../../src/main/cache/pin-job.ts';
import { LEDGER_FILE, newPin, parseLedger, type PinRecord, serializeLedger } from '../../../src/main/cache/pin-ledger.ts';
import { SettingsStore } from '../../../src/main/settings-store.ts';
import type { PinSource } from '../../../src/main/site-session.ts';
import type { PinState } from '../../../src/shared/cache-api.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
afterEach(() => vi.restoreAllMocks());

const INSTANCE = 'inst-a';
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5));
};
const pinOf = (id: string, siteId: number, state: PinState, includePois = false): PinRecord => ({ ...newPin(id, INSTANCE, siteId, `site${siteId}`, includePois), state });

function makeService(dir: string, pins: PinRecord[], runJob: (ctx: PinJobContext) => Promise<void>, host: { loggedIn?: boolean; offline?: boolean } = {}) {
  mkdirSync(join(dir, 'cache'), { recursive: true });
  writeFileSync(join(dir, 'cache', LEDGER_FILE), serializeLedger(pins));
  const svc = new CacheService({ dir: join(dir, 'cache'), settings: new SettingsStore(dir), now: () => Date.now(), send: () => undefined, runJob });
  const h: CacheHost = {
    instanceName: () => 'Inst',
    loggedIn: () => host.loggedIn ?? true,
    offline: () => host.offline ?? false,
    openSource: () => ({ close: () => undefined }) as unknown as PinSource,
    siteBody: () => new Uint8Array(0),
  };
  svc.bind(h);
  return svc;
}

describe('UT-6110 CacheService.refresh は確認の後に差分があれば取り直しへ続け、差分が無ければ完了のまま', () => {
  it('a. diff なら check → fetch で done、b. done なら check だけで done', async () => {
    const calls: [string, string][] = [];
    const runJob = async (ctx: PinJobContext): Promise<void> => {
      calls.push([ctx.pin.id, ctx.mode]);
      ctx.pin.state = ctx.mode === 'check' ? (ctx.pin.id === 'a' ? 'diff' : 'done') : 'done';
    };
    const svc = makeService(tmp(), [pinOf('a', 1, 'done'), pinOf('b', 2, 'done')], runJob);
    await svc.ready;
    await svc.refresh('a');
    await flush();
    expect(calls).toEqual([
      ['a', 'check'],
      ['a', 'fetch'],
    ]);
    expect(svc.pin('a')!.state).toBe('done');
    await svc.refresh('b');
    await flush();
    expect(calls.slice(2)).toEqual([['b', 'check']]);
    expect(svc.pin('b')!.state).toBe('done');
    await svc.close();
  });
});

describe('UT-6111 CacheService.refresh は確認できない状態・列にある・ログインが無い・オフラインを拒む', () => {
  it('a・b・e は invalidArgument、c は forbidden、d は offline で、仕事を呼ばない', async () => {
    const runJob = vi.fn(() => new Promise<void>(() => undefined));
    const svc = makeService(tmp(), [pinOf('run', 9, 'done'), pinOf('a', 1, 'stopped'), pinOf('b', 2, 'done')], runJob);
    await svc.ready;
    await svc.check('run');
    await flush();
    await svc.check('b');
    await expect(svc.refresh('a')).rejects.toMatchObject({ kind: 'invalidArgument' });
    await expect(svc.refresh('b')).rejects.toMatchObject({ kind: 'invalidArgument' });
    await expect(svc.refresh('none')).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(runJob).toHaveBeenCalledTimes(1);
    for (const [host, kind] of [[{ loggedIn: false }, 'forbidden'], [{ offline: true }, 'offline']] as const) {
      const job = vi.fn(async () => undefined);
      const other = makeService(tmp(), [pinOf('c', 3, 'done')], job, host);
      await other.ready;
      await expect(other.refresh('c')).rejects.toMatchObject({ kind });
      await flush();
      expect(job).not.toHaveBeenCalled();
      await other.close();
    }
  });
});

describe('UT-6112 POI を含めない PIN は check・resume・refresh で includePois が真になり、台帳に書かれる', () => {
  it('仕事に渡る PIN と view の行と読み直した台帳がどれも真', async () => {
    const seen: boolean[] = [];
    const runJob = async (ctx: PinJobContext): Promise<void> => {
      seen.push(ctx.pin.includePois);
      ctx.pin.state = 'done';
    };
    const dir = tmp();
    const svc = makeService(dir, [pinOf('c', 1, 'done'), pinOf('r', 2, 'stopped'), pinOf('f', 3, 'done')], runJob);
    await svc.ready;
    await svc.check('c');
    await svc.resume('r');
    await svc.refresh('f');
    await flush();
    expect(seen).toEqual([true, true, true]);
    expect(svc.view().pins.map((p) => p.includePois)).toEqual([true, true, true]);
    await svc.close();
    const pins = parseLedger(readFileSync(join(dir, 'cache', LEDGER_FILE), 'utf8'))!;
    expect(pins.map((p) => [p.id, p.includePois])).toEqual([
      ['c', true],
      ['r', true],
      ['f', true],
    ]);
  });
});

describe('UT-6113 refresh の確認を取り消すと取り直しへ続かない', () => {
  it('仕事は check の 1 回だけで、終わりは done', async () => {
    const modes: string[] = [];
    const runJob = (ctx: PinJobContext): Promise<void> =>
      new Promise<void>((_resolve, reject) => {
        modes.push(ctx.mode);
        ctx.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const svc = makeService(tmp(), [pinOf('a', 1, 'done')], runJob);
    await svc.ready;
    await svc.refresh('a');
    await flush();
    expect(svc.pin('a')!.state).toBe('checking');
    await svc.cancel('a');
    await flush();
    expect(modes).toEqual(['check']);
    expect(svc.pin('a')!.state).toBe('done');
    await svc.close();
  });
});
