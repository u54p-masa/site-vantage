// ai-status.service.ts の導入の源とガイドの口(詳細設計 §15.10.1・§15.9.1・§15.5.6)。偽の橋で試す。
import { describe, expect, it, vi } from 'vitest';
import type { AiStatusBridge } from '../../../src/renderer/services/ai-status.service.ts';
import { AiStatusService } from '../../../src/renderer/services/ai-status.service.ts';
import { err, ok } from '../../../src/shared/result.ts';

function bridge(guide: Awaited<ReturnType<AiStatusBridge['aiOpenGuide']>>) {
  const value = {
    aiStatus: vi.fn<AiStatusBridge['aiStatus']>(async () => err('unsupported')),
    aiInstall: vi.fn<AiStatusBridge['aiInstall']>(async () => ok(undefined)),
    aiInstallConsent: vi.fn<AiStatusBridge['aiInstallConsent']>(async () => ok(undefined)),
    aiInstallCancel: vi.fn<AiStatusBridge['aiInstallCancel']>(async () => ok(undefined)),
    aiTokenSet: vi.fn<AiStatusBridge['aiTokenSet']>(async () => ok(undefined)),
    aiTokenClear: vi.fn<AiStatusBridge['aiTokenClear']>(async () => ok(undefined)),
    aiOpenGuide: vi.fn<AiStatusBridge['aiOpenGuide']>(async () => guide),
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
