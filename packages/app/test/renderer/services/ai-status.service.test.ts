// ai-status.service.ts の導入の源とガイドの口・段の始まりの時刻とログの口(詳細設計 §15.10.1・§15.9.1・§15.5.6・§15.5.8)。偽の橋で試す。
import { describe, expect, it, vi } from 'vitest';
import type { AiStatusBridge } from '../../../src/renderer/services/ai-status.service.ts';
import { AiStatusService } from '../../../src/renderer/services/ai-status.service.ts';
import { err, ok } from '../../../src/shared/result.ts';
import type { AiInstallProgress } from '../../../src/shared/ai-api.ts';

function bridge(guide: Awaited<ReturnType<AiStatusBridge['aiOpenGuide']>>, log: Awaited<ReturnType<AiStatusBridge['aiOpenInstallLog']>> = ok(undefined)) {
  const value = {
    aiStatus: vi.fn<AiStatusBridge['aiStatus']>(async () => err('unsupported')),
    aiInstall: vi.fn<AiStatusBridge['aiInstall']>(async () => ok(undefined)),
    aiInstallConsent: vi.fn<AiStatusBridge['aiInstallConsent']>(async () => ok(undefined)),
    aiInstallCancel: vi.fn<AiStatusBridge['aiInstallCancel']>(async () => ok(undefined)),
    aiTokenSet: vi.fn<AiStatusBridge['aiTokenSet']>(async () => ok(undefined)),
    aiTokenClear: vi.fn<AiStatusBridge['aiTokenClear']>(async () => ok(undefined)),
    aiOpenGuide: vi.fn<AiStatusBridge['aiOpenGuide']>(async () => guide),
    aiOpenInstallLog: vi.fn<AiStatusBridge['aiOpenInstallLog']>(async () => log),
    onAiChanged: () => () => undefined,
    onAiInstallProgress: () => () => undefined,
  } satisfies AiStatusBridge;
  return value;
}

describe('UT-2816 状態のサービスが源とガイドの口を橋へ渡す', () => {
  it('a・b. install は (操作, 源) を渡し、源の既定は file', async () => {
    const b = bridge(ok({ opened: 'file' }));
    const s = new AiStatusService(b);
    await s.install('install', 'bundled');
    await s.install('continueOlder');
    expect(b.aiInstall.mock.calls).toEqual([
      ['install', 'bundled'],
      ['continueOlder', 'file'],
    ]);
  });

  it('c. ガイドを開けなければ actionError に種別、d. 開けたら null', async () => {
    const failed = new AiStatusService(bridge(err('notFound')));
    await failed.openGuide();
    expect(failed.actionError()).toEqual({ kind: 'notFound' });
    const opened = new AiStatusService(bridge(ok({ opened: 'folder' })));
    await opened.openGuide();
    expect(opened.actionError()).toBeNull();
  });
});

describe('UT-7912 段の始まりの時刻と導入のログの口(詳細設計 §15.5.8)', () => {
  it('段の変わった進みを受けた時刻を覚え、同じ段の進み・細かい進みでは変えず、導入を始めると消す。ログを開けなければ actionError', async () => {
    let fire: (p: AiInstallProgress) => void = () => undefined;
    const b = { ...bridge(ok({ opened: 'file' }), err('notFound')), onAiInstallProgress: (l: (p: AiInstallProgress) => void) => ((fire = l), () => undefined) };
    let t = 1000;
    const s = new AiStatusService(b, () => t);
    expect(s.stageSince()).toBeNull();
    fire({ stage: 'env', done: 0, total: 3 });
    expect(s.stageSince()).toBe(1000);
    t = 5000;
    fire({ stage: 'env', done: 1, total: 3, detail: { kind: 'resolve', total: 4 } });
    expect(s.stageSince()).toBe(1000);
    expect(s.installProgress()?.detail).toEqual({ kind: 'resolve', total: 4 });
    t = 9000;
    fire({ stage: 'verifyEnv', done: 0, total: 1 });
    expect(s.stageSince()).toBe(9000);
    await s.install('install');
    expect(s.stageSince()).toBeNull();
    await s.openInstallLog();
    expect(b.aiOpenInstallLog).toHaveBeenCalledTimes(1);
    expect(s.actionError()).toEqual({ kind: 'notFound' });
  });
});
