// shared/ai-api.ts(詳細設計 §15.9)。チャネル・理由のコード・引数の検証関数。
import { describe, expect, it } from 'vitest';
import { isAiInstallDetail, isAiInstallProgress } from '../../src/shared/ai-api.ts';
import {
  AI_CHANNELS,
  AI_EVENTS,
  AI_FALLBACK_REASONS,
  AI_INSTALL_REASONS,
  AI_NOTICE_REASONS,
  AI_JUDGE_REASONS,
  AI_REASONS,
  AI_SKIP_REASONS,
  AI_STOP_REASONS,
  isAiHandle,
  bundledOffer,
  compareInferenceVersions,
  isAiInstallOp,
  isAiInstallSource,
  isAiPromptText,
  isAiRequestId,
  isAiToken,
  isLabelId,
  isLabelRecordInput,
  normalizeAiLabelName,
  parseAiPrepare,
  parseAiSegment,
  parseCloudVersionIds,
  parseConsentIds,
  parseLabelSave,
} from '../../src/shared/ai-api.ts';

const hex = (c: string): string => c.repeat(64);

/** labels:save の正しい記録の中身。 */
function labelRecord(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    name: '消火器',
    color: 3,
    createdAt: '2026-11-03T00:00:00.000Z',
    method: 'word',
    prompt: '消火器',
    samPrompt: 'fire extinguisher',
    models: [{ id: 'sam3.1', revision: '1'.repeat(40) }],
    tier: 2,
    precision: 'bf16',
    form: 'native',
    conditions: { radius: 15, ratio: 0.5, threshold: 0.5 },
    panoramas: [{ imageId: 1, radius: 15 }],
    skipped: { panoNetwork: 1 },
    datasets: { '1': { metadataSha256: hex('a'), hierarchySha256: hex('b'), octreeLength: 10 }, '2': null },
    pointCount: 3,
    bounds: { min: [0, 0, 0], max: [1, 2, 3] },
    ...over,
  };
}

describe('UT-1770 ai と labels のチャネルと理由のコードの集合が決めたものと完全一致する', () => {
  it('1. R→M の 17 本と M→R の 2 本', () => {
    expect(Object.values(AI_CHANNELS).sort()).toEqual(
      [
        'ai:status', 'ai:install', 'ai:install-consent', 'ai:install-cancel', 'ai:token-set', 'ai:token-clear', 'ai:open-guide', 'ai:open-install-log', 'ai:panoramas', 'ai:prepare', 'ai:segment-pano', 'ai:cancel', 'ai:cloud-version',
        'labels:list', 'labels:load', 'labels:save', 'labels:rename', 'labels:delete',
      ].sort(),
    );
    expect(Object.values(AI_EVENTS).sort()).toEqual(['ai:changed', 'ai:install-progress']);
  });

  it('2. 理由のコードが §15.9.2 の表の 5 区分の和と一致する', () => {
    expect([...AI_JUDGE_REASONS]).toEqual(['notInstalled', 'noGpu', 'oldDriver', 'noSamWeights', 'lowMemory', 'recordBroken', 'apiMismatch', 'probeTimeout', 'probeFailed', 'noTier', 'providerLimits', 'cpuOnly']);
    expect([...AI_FALLBACK_REASONS]).toEqual(['modelMissing', 'gpuMemory', 'hostMemory']);
    expect([...AI_SKIP_REASONS]).toEqual(['panoNetwork', 'panoNotFound', 'panoCorrupt', 'faceFormat', 'faceTimeout', 'faceModel', 'responseShape']);
    expect([...AI_STOP_REASONS]).toEqual([
      'inferenceDown', 'inferenceResponse', 'startFailed', 'wslNetwork', 'portConflict', 'gpuMemory', 'cloudUnreadable', 'memory', 'disk', 'tooBroad', 'workFile', 'translateFailed',
      'providerAuth', 'providerRateLimit', 'providerQuota', 'providerUnavailable',
    ]);
    expect([...AI_INSTALL_REASONS]).toEqual(['unsupportedOs', 'noGpu', 'oldDriver', 'lowMemory', 'noDisk', 'noWsl', 'wslNoGpu', 'packageHash', 'manifest', 'envFailed', 'verifyFailed', 'gated', 'fetchFailed', 'cancelled', 'noUv', 'verifyTorch', 'verifyCuda', 'verifySam', 'verifyLlamaMissing', 'verifyLlamaTag', 'verifyLlamaCuda', 'verifyOpen3d']);
    expect([...AI_NOTICE_REASONS]).toEqual(['samSlow']);
    const union = new Set([...AI_JUDGE_REASONS, ...AI_FALLBACK_REASONS, ...AI_SKIP_REASONS, ...AI_STOP_REASONS, ...AI_NOTICE_REASONS, ...AI_INSTALL_REASONS]);
    expect([...AI_REASONS].sort()).toEqual([...union].sort());
    expect(new Set(AI_REASONS).size).toBe(AI_REASONS.length);
  });
});

describe('UT-1771 ai の引数の検証関数の境界', () => {
  const prepare = (text: unknown, method = 'word', count: unknown = 1) => parseAiPrepare({ handle: 1, method, text, count });
  const segment = (over: Record<string, unknown>) => parseAiSegment({ handle: 1, imageId: 5, method: 'word', text: 'chair', threshold: 0.5, requestId: 1, ...over });

  it('ai:install の操作', () => {
    expect(['install', 'continueWsl', 'continueOlder', 'other'].map(isAiInstallOp)).toEqual([true, true, true, false]);
    expect(['update', 'rollback', 'remove'].every(isAiInstallOp)).toBe(true);
  });

  it('ai:token-set は 8・256 字だけ通し、7・257 字と . を含む 8 字を拒む', () => {
    expect(['a'.repeat(7), 'a'.repeat(8), 'a'.repeat(256), 'a'.repeat(257), 'abc.defg'].map(isAiToken)).toEqual([false, true, true, false, false]);
    expect(isAiToken('hf_AZaz09-_')).toBe(true);
  });

  it('ai:prepare の語は 1・64 字、文は 500 字、枚数は 1・100,000 枚だけ通す', () => {
    expect(['', 'a', 'a'.repeat(64), 'a'.repeat(65)].map((t) => prepare(t) !== null)).toEqual([false, true, true, false]);
    expect(prepare('消'.repeat(64))).not.toBeNull();
    expect([prepare('a'.repeat(500), 'sentence'), prepare('a'.repeat(501), 'sentence')].map((r) => r !== null)).toEqual([true, false]);
    expect([prepare('fire\nextinguisher'), prepare('fire\textinguisher'), prepare('a\u007f'), prepare('a\u0085')].every((r) => r === null)).toBe(true);
    expect([0, 1, 100_000, 100_001].map((n) => prepare('a', 'word', n) !== null)).toEqual([false, true, true, false]);
    expect(prepare('a')).toEqual({ handle: 1, method: 'word', text: 'a', count: 1 });
  });

  it('ai:segment-pano のしきい値は 0.1・0.15・0.9、要求 ID は 1 だけを通す', () => {
    expect([0.05, 0.1, 0.15, 0.12, 0.9, 0.95].map((threshold) => segment({ threshold }) !== null)).toEqual([false, true, true, false, true, false]);
    expect([0, 1, 2 ** 53].map((requestId) => segment({ requestId }) !== null)).toEqual([false, true, false]);
    expect([0, 1, 2 ** 53].map(isAiRequestId)).toEqual([false, true, false]);
  });

  it('ai:install-consent は 64 件の重ならない ID だけを通し、65 件と重複を拒む', () => {
    const ids = Array.from({ length: 64 }, (_, i) => `m${i}`);
    expect(parseConsentIds(ids)).toEqual(ids);
    expect(parseConsentIds([...ids, 'm64'])).toBeNull();
    expect(parseConsentIds(['a', 'a'])).toBeNull();
    expect(parseConsentIds([])).toEqual([]);
  });
});

describe('UT-1772 labels と ai:cloud-version の引数の検証関数の境界', () => {
  it('ai:cloud-version の ID は 64 件まで', () => {
    const ids = Array.from({ length: 64 }, (_, i) => i);
    expect(parseCloudVersionIds(ids)).toEqual(ids);
    expect(parseCloudVersionIds([...ids, 64])).toBeNull();
  });

  it('labels:load のラベル ID は 128 字まで', () => {
    expect(['a'.repeat(128), 'a'.repeat(129), ''].map(isLabelId)).toEqual([true, false, false]);
  });

  it('labels:rename の名前は前後の空白を除いて 1〜64 字', () => {
    expect(['', '   ', ' a ', 'a'.repeat(64), 'a'.repeat(65)].map(normalizeAiLabelName)).toEqual([null, null, 'a', 'a'.repeat(64), null]);
  });

  it('labels:save は記録の型違いを拒み、置き換える ID の null と文字列を通す', () => {
    const points = new Uint8Array(4);
    expect(parseLabelSave({ handle: 1, record: labelRecord(), points, replaceId: null })).not.toBeNull();
    expect(parseLabelSave({ handle: 1, record: labelRecord(), points, replaceId: 'L1' })).toMatchObject({ replaceId: 'L1' });
    for (const over of [{ color: 12 }, { name: '' }, { method: 'other' }, { tier: '2' }, { pointCount: -1 }, { bounds: { min: [2, 0, 0], max: [1, 1, 1] } }, { datasets: { x: null } }, { conditions: { radius: 15, ratio: 0.5 } }, { createdAt: 'yesterday' }]) {
      expect(parseLabelSave({ handle: 1, record: labelRecord(over), points, replaceId: null }), JSON.stringify(over)).toBeNull();
    }
    expect(parseLabelSave({ handle: 1, record: labelRecord(), points, replaceId: 1 })).toBeNull();
    expect(parseLabelSave({ handle: 1, record: labelRecord(), points: [1, 2], replaceId: null })).toBeNull();
  });
});

describe('UT-W965 ai-api の検証関数の分岐', () => {
  const prepareOk = { handle: 1, method: 'word', text: 'a', count: 1 };
  const segmentOk = { handle: 1, imageId: 0, method: 'sentence', text: 'a chair', threshold: 0.5, requestId: 1 };
  const saveOk = { handle: 1, record: labelRecord(), points: new Uint8Array(0), replaceId: null };
  const variants = (base: Record<string, unknown>): unknown[] => [
    null,
    undefined,
    [],
    'x',
    ...Object.keys(base).flatMap((k) => {
      const { [k]: _drop, ...missing } = base;
      return [missing, { ...base, [k]: null }, { ...base, [k]: { bad: true } }];
    }),
    { ...base, extra: 1 },
  ];

  it('欠落・型違い・null・余分なキーをどの検証関数も拒む', () => {
    expect(parseAiPrepare(prepareOk)).not.toBeNull();
    for (const v of variants(prepareOk)) expect(parseAiPrepare(v), JSON.stringify(v)).toBeNull();
    expect(parseAiSegment(segmentOk)).not.toBeNull();
    for (const v of variants(segmentOk)) expect(parseAiSegment(v), JSON.stringify(v)).toBeNull();
    expect(parseLabelSave(saveOk)).not.toBeNull();
    // replaceId の null は通す値なので、null にした組だけは除く。
    for (const v of variants(saveOk).filter((x) => x !== null && JSON.stringify(x) !== JSON.stringify({ ...saveOk, replaceId: null }))) expect(parseLabelSave(v), JSON.stringify(v)).toBeNull();
    expect(parseLabelSave(null)).toBeNull();
    const rec = labelRecord();
    for (const v of variants(rec)) expect(isLabelRecordInput(v), JSON.stringify(v)).toBe(false);
    expect(isLabelRecordInput(rec)).toBe(true);
    // 中の組の型違い・余分なキー。
    for (const over of [
      { models: [{ id: 'a' }] },
      { models: [{ id: 'a', revision: 'b', extra: 1 }] },
      { models: Array.from({ length: 17 }, () => ({ id: 'a', revision: 'b' })) },
      { panoramas: [{ imageId: -1, radius: 1 }] },
      { panoramas: 'x' },
      { skipped: { panoNetwork: 1.5 } },
      { skipped: [] },
      { datasets: { '1': { metadataSha256: 'x', hierarchySha256: hex('b'), octreeLength: 1 } } },
      { conditions: { radius: 'a', ratio: 1, threshold: 1 } },
      { bounds: { min: [0, 0], max: [1, 1, 1] } },
      { bounds: { min: [0, 0, 0], max: [1, 1, 1], extra: 1 } },
      { precision: 'x'.repeat(65) },
      { prompt: 'x'.repeat(501) },
      { createdAt: 'x'.repeat(65) },
      { schemaVersion: 2 },
      { pointCount: 20_000_001 },
    ]) expect(isLabelRecordInput(labelRecord(over)), JSON.stringify(over)).toBe(false);
    expect(parseLabelSave({ ...saveOk, points: new Uint8Array(128 * 1024 * 1024 + 1) })).toBeNull();
    // 単独の検証関数。
    expect([isAiHandle(0), isAiHandle(1), isAiHandle(1.5), isAiHandle('1')]).toEqual([false, true, false, false]);
    expect([isAiPromptText('word', 1), isAiPromptText('sentence', 'ok')]).toEqual([false, true]);
    expect([parseConsentIds('a'), parseConsentIds([1]), parseConsentIds([''])]).toEqual([null, null, null]);
    expect([parseCloudVersionIds('1'), parseCloudVersionIds([-1]), parseCloudVersionIds([1.5])]).toEqual([null, null, null]);
    expect([normalizeAiLabelName(1), isLabelId(1)]).toEqual([null, false]);
  });
});

describe('UT-2800 推論の部品の版を数として左から比べる', () => {
  it('a は負、b は 0、c と d は正(文字列の比べでない)', () => {
    expect(compareInferenceVersions('1.2.3', '1.10.0')).toBe(-1);
    expect(compareInferenceVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareInferenceVersions('2.0.0', '1.99.99')).toBe(1);
    expect(compareInferenceVersions('0.1.0', '0.0.9')).toBe(1);
  });
});

describe('UT-2801 同梱の版で勧める操作', () => {
  it('未導入は install、同梱の版が新しければ update、他は null', () => {
    expect(bundledOffer(false, null, '0.2.0')).toBe('install');
    expect(bundledOffer(true, '0.1.0', '0.2.0')).toBe('update');
    expect(bundledOffer(true, '0.2.0', '0.2.0')).toBeNull();
    expect(bundledOffer(true, '0.3.0', '0.2.0')).toBeNull();
    expect(bundledOffer(false, null, null)).toBeNull();
    expect(bundledOffer(true, null, '0.2.0')).toBeNull();
  });

  it('ai:install の源の検証は bundled と file だけを通す', () => {
    expect(['bundled', 'file', 'zip', 1, undefined].map(isAiInstallSource)).toEqual([true, true, false, false, false]);
  });
});

describe('UT-7905 段の中の細かい進みの形の確かめ(詳細設計 §15.5.8)', () => {
  it('種別・名前・大きさ・数・percent の形が合うものだけを通し、進みは detail が無いか形の合うときだけ通す', () => {
    const good = [
      { kind: 'python', name: 'cpython-3.12.16-linux-x86_64-gnu', sizeMiB: 32.9 },
      { kind: 'download', name: 'torch', sizeMiB: 2400, done: 1, total: 3 },
      { kind: 'fetchFile', percent: 100 },
      { kind: 'extract' },
      { kind: 'script', name: 'setup-root.sh' },
      { kind: 'installDone', done: 5, total: 5 },
    ];
    for (const d of good) expect(isAiInstallDetail(d), JSON.stringify(d)).toBe(true);
    const bad: unknown[] = [
      null,
      [],
      { kind: 'unknown' },
      { kind: 'download', name: 'C:\\Users\\x' },
      { kind: 'download', name: '' },
      { kind: 'download', name: 'a'.repeat(81) },
      { kind: 'download', name: 'hf token' },
      { kind: 'download', sizeMiB: -1 },
      { kind: 'download', sizeMiB: Number.NaN },
      { kind: 'fetchFile', percent: 101 },
      { kind: 'download', done: 3, total: 2 },
      { kind: 'download', done: 1.5 },
      { kind: 'venv', text: 'raw line' },
    ];
    for (const d of bad) expect(isAiInstallDetail(d), JSON.stringify(d)).toBe(false);
    expect(isAiInstallProgress({ stage: 'env', done: 1, total: 3 })).toBe(true);
    expect(isAiInstallProgress({ stage: 'env', done: 1, total: 3, detail: { kind: 'venv' } })).toBe(true);
    expect(isAiInstallProgress({ stage: 'env', done: 1, total: 3, detail: { kind: 'venv', text: 'x' } })).toBe(false);
  });
});
