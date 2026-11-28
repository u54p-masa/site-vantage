// cad-status.service.ts(詳細設計 §67.6・§67.8.1)。TestBed を使わずクラスを直接作り、偽の橋(cad の口)で試す。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAD_BADGE_DONE_MS, CadStatusService, type CadStatusBridge } from '../../../src/renderer/services/cad-status.service.ts';
import type { CadInstallProgress, CadStatus } from '../../../src/shared/cad-api.ts';
import { type Result, err, ok } from '../../../src/shared/result.ts';

const NOT_INSTALLED: CadStatus = { installed: false, version: null, pythonVersion: null, ocpVersion: null, bundledVersion: '0.1.0', updateOffered: false, diskBytes: null, broken: null, job: null, converting: false };
const INSTALLED: CadStatus = { ...NOT_INSTALLED, installed: true, version: '0.1.0', diskBytes: 100 };

function fakeBridge(first: Result<CadStatus> = ok(NOT_INSTALLED)) {
  let changed: ((s: CadStatus) => void) | null = null;
  let progress: ((p: CadInstallProgress) => void) | null = null;
  const bridge = {
    cadStatus: vi.fn<CadStatusBridge['cadStatus']>(async () => first),
    cadInstall: vi.fn<CadStatusBridge['cadInstall']>(async () => ok(undefined)),
    cadInstallCancel: vi.fn<CadStatusBridge['cadInstallCancel']>(async () => ok(undefined)),
    cadConvert: vi.fn<CadStatusBridge['cadConvert']>(async () => err('busy')),
    cadConvertCancel: vi.fn<CadStatusBridge['cadConvertCancel']>(async () => ok(undefined)),
    onCadChanged: vi.fn<CadStatusBridge['onCadChanged']>((l) => {
      changed = l;
      return () => undefined;
    }),
    onCadInstallProgress: vi.fn<CadStatusBridge['onCadInstallProgress']>((l) => {
      progress = l;
      return () => undefined;
    }),
  };
  return { bridge, emitChanged: (s: CadStatus) => changed!(s), emitProgress: (p: CadInstallProgress) => progress!(p) };
}

afterEach(() => vi.useRealTimers());

describe('UT-7161 renderer の状態のサービスは cad:changed と進みを写し、操作を橋へ渡し、lastConvert を持つ', () => {
  it('a〜f', async () => {
    const f = fakeBridge();
    const s = new CadStatusService(f.bridge);
    await s.load();
    expect(s.status()).toEqual(NOT_INSTALLED);
    f.emitChanged({ ...NOT_INSTALLED, job: { op: 'install', stage: 'env' } });
    f.emitChanged(INSTALLED);
    expect(s.status()).toEqual(INSTALLED);
    f.emitProgress({ stage: 'env', done: 1, total: 3 });
    expect(s.installProgress()).toEqual({ stage: 'env', done: 1, total: 3 });
    await s.install('install');
    await s.install('update');
    await s.install('remove');
    expect(f.bridge.cadInstall.mock.calls.map((c) => c[0])).toEqual(['install', 'update', 'remove']);
    await s.cancelInstall();
    expect(f.bridge.cadInstallCancel).toHaveBeenCalledTimes(1);
    f.bridge.cadInstall.mockResolvedValueOnce(err('cad', { reason: 'noDisk' }));
    await s.install('install');
    expect(s.actionError()).toEqual({ kind: 'cad', reason: 'noDisk' });
    s.recordConvert({ method: 'native', ms: 1200, fallback: null }, 'part.step');
    expect(s.lastConvert()).toEqual({ method: 'native', ms: 1200, fallback: null, label: 'part.step' });
    // ネイティブの口は橋へそのまま渡す。
    const buffer = new ArrayBuffer(3);
    await s.cadConvert('req-1', 'step', buffer);
    expect(f.bridge.cadConvert).toHaveBeenCalledWith('req-1', 'step', buffer);
    await s.cadConvertCancel('req-1');
    expect(f.bridge.cadConvertCancel).toHaveBeenCalledWith('req-1');
  });
});

describe('UT-7164 札の値は badgeStart → badgeEngine → badgeDone で移り、done の 5 秒後に消え、重なりは後の変換が札を取る', () => {
  it('a〜f', () => {
    vi.useFakeTimers();
    let t = 1000;
    const s = new CadStatusService(fakeBridge().bridge, () => t);
    expect(s.badge()).toBeNull();
    const cancel = vi.fn();
    s.badgeStart('part.step', 'native', cancel);
    expect(s.badge()).toEqual({ phase: 'running', label: 'part.step', engine: 'native', startedAt: 1000 });
    s.badgeEngine('wasm');
    expect(s.badge()).toMatchObject({ phase: 'running', engine: 'wasm' });
    s.badgeCancel();
    expect(cancel).toHaveBeenCalledTimes(1);
    s.badgeDone('native', 1200);
    expect(s.badge()).toEqual({ phase: 'done', label: 'part.step', method: 'native', ms: 1200 });
    s.badgeCancel();
    expect(cancel).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CAD_BADGE_DONE_MS - 1);
    expect(s.badge()?.phase).toBe('done');
    vi.advanceTimersByTime(1);
    expect(s.badge()).toBeNull();
    expect(CAD_BADGE_DONE_MS).toBe(5000);
    // e. badgeClear。
    s.badgeStart('part.step', 'native', vi.fn());
    s.badgeClear();
    expect(s.badge()).toBeNull();
    // f. 重なり。
    t = 2000;
    const a = s.badgeStart('A', 'native', vi.fn());
    t = 3000;
    const b = s.badgeStart('B', 'wasm', vi.fn());
    s.badgeDone('native', 10, a);
    s.badgeEngine('native', a);
    s.badgeClear(a);
    expect(s.badge()).toEqual({ phase: 'running', label: 'B', engine: 'wasm', startedAt: 3000 });
    s.badgeDone('wasm', 20, b);
    expect(s.badge()).toEqual({ phase: 'done', label: 'B', method: 'wasm', ms: 20 });
    // 次の badgeStart は 5 秒の時計を止めてから札を取る。
    s.badgeStart('C', 'native', vi.fn());
    vi.advanceTimersByTime(CAD_BADGE_DONE_MS);
    expect(s.badge()?.phase).toBe('running');
  });
});

describe('UT-W3032 renderer の状態のサービスの分岐', () => {
  it('最初の cadStatus が err・ダイアログの開閉・中止の失敗・中止(cancelled・aborted)を失敗に出さない', async () => {
    const f = fakeBridge(err('server'));
    const s = new CadStatusService(f.bridge);
    await s.load();
    expect(s.status()).toBeNull();
    s.openDialog();
    expect(s.dialogOpen()).toBe(true);
    expect(f.bridge.cadStatus).toHaveBeenCalledTimes(2);
    s.closeDialog();
    expect(s.dialogOpen()).toBe(false);
    f.bridge.cadInstallCancel.mockResolvedValueOnce(err('busy'));
    await s.cancelInstall();
    expect(s.actionError()).toEqual({ kind: 'busy' });
    f.bridge.cadInstall.mockResolvedValueOnce(err('cad', { reason: 'cancelled' }));
    await s.install('install');
    expect(s.actionError()).toBeNull();
    f.bridge.cadInstall.mockResolvedValueOnce(err('aborted'));
    await s.install('update');
    expect(s.actionError()).toBeNull();
    // 取り除きは進みを消さない。
    f.emitProgress({ stage: 'cleanup', done: 0, total: 1 });
    await s.install('remove');
    expect(s.installProgress()).toEqual({ stage: 'cleanup', done: 0, total: 1 });
    // 札が無いときの engine・done は何もしない。既定の時計。
    const plain = new CadStatusService(fakeBridge().bridge);
    plain.badgeEngine('wasm');
    plain.badgeDone('wasm', 1);
    expect(plain.badge()).toBeNull();
    plain.badgeStart('x', 'wasm', vi.fn());
    expect((plain.badge() as { startedAt: number }).startedAt).toBeGreaterThan(0);
  });
});

describe('UT-7186 試験の口の変換の回数 convertCount は badgeStart(ネイティブ・wasm)で 1 増え、終わり・消し・再利用の記録では増えない', () => {
  it('ネイティブと wasm で 1 回ずつ → 2', () => {
    vi.useFakeTimers();
    const s = new CadStatusService(fakeBridge().bridge, () => 0);
    expect(s.convertCount()).toBe(0);
    const a = s.badgeStart('A.step', 'native', vi.fn());
    expect(s.convertCount()).toBe(1);
    s.badgeDone('native', 100, a);
    const b = s.badgeStart('B.iges', 'wasm', vi.fn());
    expect(s.convertCount()).toBe(2);
    s.badgeClear(b);
    s.recordConvert({ method: 'reused', ms: 5, fallback: null }, 'C.step');
    vi.advanceTimersByTime(CAD_BADGE_DONE_MS + 1);
    expect(s.convertCount()).toBe(2);
  });
});
