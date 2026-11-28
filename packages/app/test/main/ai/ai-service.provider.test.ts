// ai-service.ts の推論の口の使い方(詳細設計 §15.17.3、機能設計 §14.16)。偽の推論の口(test/main/ai/fake-provider.ts)で AiService を回す。
import * as childProcess from 'node:child_process';
import * as http from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { noticeTexts } from '../../../src/renderer/app/ai-label-section.ts';
import type { JobRequest, ProviderKind } from '../../../src/main/ai/provider/inference-provider.ts';
import { type AiStatus, isAiReason } from '../../../src/shared/ai-api.ts';
import { makeService, prepareReq, segmentReq, faceMask } from './ai-service-harness.ts';
import { FakeProvider, failureResult, fakeCapabilities, segmentResult } from './fake-provider.ts';

// 切り出しの結果のまとめ(face-merge.ts の実物)は重く、並べて流すと既定の 5 秒を超えうる。
vi.setConfig({ testTimeout: 120_000 });


vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>();
  return { ...real, spawn: vi.fn(real.spawn) };
});
vi.mock('node:http', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:http')>();
  return { ...real, request: vi.fn(real.request) };
});

/** 面の番号で決まるマスクを 1 つずつ返す切り出しの結果。 */
const maskedResult = (req: JobRequest) => {
  const r = segmentResult(req, { objects: 1 });
  if (!r.ok || r.kind !== 'segment' || req.kind !== 'segment') return r;
  return { ...r, value: { ...r.value, faces: r.value.faces.map((f) => ({ ...f, objects: [{ score: 0.9, mask: faceMask(f.face) }] })) } };
};

describe('UT-1629 失敗の種別と面の状態は決めた理由のコードへ写り、remote だけの種別も実行を止める', () => {
  it('切り出しのジョブ a〜i と、訳のジョブの b', async () => {
    const cases = [
      ['a', () => segmentResultWith({ 2: 'badFormat' }), { kind: 'skipped', reason: 'faceFormat' }],
      ['b', () => failureResult('unavailable'), { kind: 'inference', reason: 'inferenceDown' }],
      ['c', () => failureResult('unavailable', 'wslNetwork'), { kind: 'inference', reason: 'wslNetwork' }],
      ['d', () => failureResult('badResponse'), { kind: 'inference', reason: 'inferenceResponse' }],
      ['e', () => failureResult('resource'), { kind: 'inference', reason: 'gpuMemory' }],
      ['f', () => failureResult('authRequired'), { kind: 'inference', reason: 'providerAuth' }],
      ['g', () => failureResult('rateLimited', undefined, 1500), { kind: 'inference', reason: 'providerRateLimit', retryAfterMs: 1500 }],
      ['h', () => failureResult('quotaExceeded'), { kind: 'inference', reason: 'providerQuota' }],
      ['i', () => failureResult('cancelled'), { kind: 'aborted' }],
    ] as const;
    let current: (req: JobRequest) => ReturnType<typeof failureResult> = () => failureResult('unavailable');
    const segmentResultWith = (statuses: Record<number, 'badFormat'>) => (req: JobRequest) => segmentResult(req, { statuses });
    const provider = new FakeProvider({ script: (req) => current(req) });
    const { service } = makeService({ provider });
    let id = 0;
    for (const [label, make, expected] of cases) {
      const made = make();
      current = typeof made === 'function' ? made : () => made;
      const r = await service.segmentPano(segmentReq({ requestId: ++id }));
      expect(r, label).toEqual({ ok: false, error: expected });
      if (!r.ok && 'reason' in r.error) expect(isAiReason(r.error.reason), label).toBe(true);
    }
    current = () => failureResult('unavailable');
    expect(await service.prepare(prepareReq('消火器'))).toEqual({ ok: false, error: { kind: 'inference', reason: 'inferenceDown' } });
  });
});

describe('UT-1698 偽の推論の口に替えると、AiService は子プロセスと HTTP を起こさずに能力に従って動く', () => {
  class OtherProvider extends FakeProvider {
    // 実装の種類は今 local だけなので、試験の種類 fake を型の外から与える。
    override readonly kind = 'fake' as unknown as ProviderKind;
  }

  it('能力のまま状態を作り、訳・切り出し・導入を能力と口のとおりに扱う', async () => {
    const caps = fakeCapabilities({ tiers: [1], autoTier: 1, tier: 1, requestKinds: ['segment'], methods: ['word'], limits: { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 } });
    const provider = new OtherProvider({ caps, script: (req) => maskedResult(req) });
    const { service, sent } = makeService({ provider, admin: null });
    service.start();
    await vi.waitFor(() => expect(service.status().judgement).toBe('usable'));
    const s = service.aiStatus();
    expect(s.ok && s.value).toMatchObject({ provider: 'fake', tiers: [1], autoTier: 1, modes: ['word'] });
    expect(await service.prepare(prepareReq('fire extinguisher'))).toEqual({ ok: true, value: { samPrompt: 'fire extinguisher' } });
    expect(await service.prepare(prepareReq('消火器'))).toEqual({ ok: false, error: { kind: 'inference', reason: 'noTier' } });
    expect(provider.submitted.filter((r) => r.kind === 'translate')).toEqual([]);
    const r = await service.segmentPano(segmentReq());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.union.byteLength).toBe(1024 * 1024);
      expect(r.value.edge.byteLength).toBe(1024 * 1024);
      expect(r.value.objects).toBeGreaterThan(0);
      expect(r.value.union.some((b) => b !== 0)).toBe(true);
      expect(r.value.pose).toEqual({ position: [10, 2, 3], quaternion: [1, 0, 0, 0] });
    }
    expect(await service.install('install')).toEqual({ ok: false, error: { kind: 'unsupported' } });
    expect(vi.mocked(childProcess.spawn)).not.toHaveBeenCalled();
    expect(vi.mocked(http.request)).not.toHaveBeenCalled();
    expect(sent.every((e) => (e.payload as AiStatus).provider === 'fake')).toBe(true);
  });
});

describe('UT-1739 面の組は能力の面の数の上限ごとに分けて順に投入し、面の番号でまとめる', () => {
  const runWith = async (facesPerJobMax: number) => {
    const order: { faces: number[]; held: number }[] = [];
    const provider = new FakeProvider({
      caps: fakeCapabilities({ limits: { faceSizeMax: 1008, facesPerJobMax, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 } }),
      script: (req) => {
        if (req.kind === 'segment') order.push({ faces: req.payload.faces.map((f) => f.face), held: provider.heldJobs().length });
        return maskedResult(req);
      },
    });
    // 要求 ID は本物の randomUUID(小文字の UUID)。
    const { service } = makeService({ provider, deps: { randomUUID: undefined as unknown as () => string } });
    const r = await service.segmentPano(segmentReq());
    return { r, order, provider };
  };

  it('a 6 は 1 回、b 4 は 2 回、c 1 は 6 回で、前のジョブの後に次を投入し、まとめた結果が同じ', async () => {
    const a = await runWith(6);
    const b = await runWith(4);
    const c = await runWith(1);
    expect(a.order.map((o) => o.faces)).toEqual([[0, 1, 2, 3, 4, 5]]);
    expect(b.order.map((o) => o.faces)).toEqual([[0, 1, 2, 3], [4, 5]]);
    expect(c.order.map((o) => o.faces)).toEqual([[0], [1], [2], [3], [4], [5]]);
    // 投入の時点で控えにあるのはそのジョブだけ(前のジョブは結果を受けて消えている)。
    for (const x of [a, b, c]) expect(x.order.every((o) => o.held === 1)).toBe(true);
    const ids = [a, b, c].flatMap((x) => x.provider.submitted.map((s) => s.requestId));
    expect(new Set(ids).size).toBe(9);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    for (const x of [a, b, c]) expect(x.r.ok).toBe(true);
    if (a.r.ok && b.r.ok && c.r.ok) {
      for (const x of [b.r.value, c.r.value]) {
        expect(Buffer.from(x.union).equals(Buffer.from(a.r.value.union))).toBe(true);
        expect(Buffer.from(x.edge).equals(Buffer.from(a.r.value.edge))).toBe(true);
        expect(x.objects).toBe(a.r.value.objects);
      }
    }
  });

  it('d faceSizeMax 512 は投入せず、判定が unusable で providerLimits', async () => {
    const provider = new FakeProvider({ caps: fakeCapabilities({ limits: { faceSizeMax: 512, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 } }) });
    const { service } = makeService({ provider });
    expect(await service.segmentPano(segmentReq())).toEqual({ ok: false, error: { kind: 'inference', reason: 'providerLimits' } });
    expect(provider.submitted).toEqual([]);
    expect(service.status()).toMatchObject({ judgement: 'unusable', reasons: ['providerLimits'] });
  });

  it('e 結果の面の数を 1 つ減らして返すと skipped の responseShape', async () => {
    const provider = new FakeProvider({
      script: (req) => {
        const r = segmentResult(req);
        return r.ok && r.kind === 'segment' ? { ...r, value: { ...r.value, faces: r.value.faces.slice(1) } } : r;
      },
    });
    const { service } = makeService({ provider });
    expect(await service.segmentPano(segmentReq())).toEqual({ ok: false, error: { kind: 'skipped', reason: 'responseShape' } });
  });
});

describe('UT-W907 知らせ samSlow は能力から AiStatus へ写り、節と設定の推論の部品の画面に SAM が遅い旨を出す', () => {
  const dict = (lang: 'ja' | 'en'): { aiLabel: { notice: Record<string, string>; install: Record<string, string> } } => JSON.parse(readFileSync(join(process.cwd(), `src/renderer/i18n/${lang}.json`), 'utf8'));

  it('a・b 能力の notices がそのまま AiStatus.notices になり、節の文言の関数が知らせの文言を返す', async () => {
    for (const [name, notices] of [['a', ['samSlow']], ['b', []]] as const) {
      const provider = new FakeProvider({ caps: fakeCapabilities({ notices }) });
      const { service } = makeService({ provider, admin: null });
      service.start();
      await vi.waitFor(() => expect(service.status().judgement).toBe('usable'));
      expect(service.status().notices, name).toEqual(notices);
      for (const lang of ['ja', 'en'] as const) {
        const d = dict(lang);
        const t = (key: string): string => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], d) as string;
        expect(noticeTexts(service.status(), t), `${name} ${lang}`).toEqual(notices.map(() => d.aiLabel.notice['samSlow']));
      }
      await service.shutdown();
    }
  });

  it('設定の推論の部品の画面は推奨の表記を出し、ja・en の両方に知らせと推奨の文言がある', () => {
    const dialog = readFileSync(join(process.cwd(), 'src/renderer/app/inference-dialog.ts'), 'utf8');
    expect(dialog).toContain("i18n.t('aiLabel.install.recommended')");
    expect(dialog).toContain("'aiLabel.notice.' + n");
    for (const lang of ['ja', 'en'] as const) {
      const d = dict(lang);
      expect(d.aiLabel.install['recommended'], lang).toMatch(/8 GB/);
      expect(d.aiLabel.notice['samSlow'], lang).toBeTruthy();
    }
  });
});
