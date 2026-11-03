// ai-judge.ts(詳細設計 §15.5.5、機能設計 §14.2.7・§14.2.3)。
import { describe, expect, it } from 'vitest';
import { type JudgeInput, type ProbeDevice, compareVersions, judge, parseProbeOutput, parseProbeResult, pickDevice } from '../../../src/main/ai/ai-judge.ts';
import { type RecordRead, parseInstallRecord } from '../../../src/main/ai/inference-record.ts';
import { AI_JUDGE_REASONS } from '../../../src/shared/ai-api.ts';
import { SAM_FAST_MIB_DEFAULT, parseManifest } from '../../../src/main/ai/manifest.ts';
import { GB, MODEL_IDS, manifestJson, manifestValue, probeValue, recordValue } from './install-fixtures.ts';

const ok = (record = recordValue()): RecordRead => ({ state: 'ok', record });
const input = (over: Partial<JudgeInput> = {}): JudgeInput => ({ record: ok(), manifest: manifestValue(), probe: { kind: 'ok', result: probeValue() }, tier: 'auto', ...over });
const withProbe = (p: ReturnType<typeof probeValue>, over: Partial<JudgeInput> = {}): JudgeInput => input({ probe: { kind: 'ok', result: p }, ...over });

describe('judge', () => {
  it('UT-1687 判定は表の順に理由のコードを出す', () => {
    expect(judge(input())).toMatchObject({ judgement: 'usable', reasons: [] });
    const base = probeValue();
    const cases: [string, JudgeInput, string][] = [
      ['a', withProbe({ ...base, devices: [] }), 'noGpu'],
      ['b', withProbe({ ...base, devices: [{ ...base.devices[0]!, capability: [7, 4] }] }), 'noGpu'],
      ['c', withProbe({ ...base, driverCuda: '12.4' }), 'oldDriver'],
      ['d', withProbe({ ...base, cudaAvailable: false }), 'oldDriver'],
      ['e', withProbe({ ...base, models: { ...base.models, [MODEL_IDS.sam]: { revision: base.models[MODEL_IDS.sam]!.revision, complete: false } } }), 'noSamWeights'],
      ['f', withProbe(probeValue({ totalMiB: 8 * GB, freeMiB: 3.5 * GB - 1 })), 'lowMemory'],
      ['g', input({ record: { state: 'broken' } }), 'recordBroken'],
      ['h', input({ record: ok(recordValue(undefined, { current: { version: '1.2.3', form: 'native', apiVersion: 2, variant: 'gpu' } })) }), 'apiMismatch'],
      ['i', input({ probe: { kind: 'timeout' } }), 'probeTimeout'],
      ['j', input({ probe: { kind: 'failed' } }), 'probeFailed'],
    ];
    for (const [name, i, reason] of cases) expect(judge(i), name).toMatchObject({ judgement: 'unusable', reasons: [reason], methods: [], tiers: [], tier: null });
    expect(judge(input({ record: { state: 'missing' } }))).toMatchObject({ judgement: 'notInstalled', reasons: ['notInstalled'] });
  });

  it('UT-1688 選べる段は実際の空き VRAM と PC のメモリが閾値以上で Qwen が導入済みの段', () => {
    const three = recordValue(['sam', 'q2', 'q4', 'q8']);
    const all = recordValue(['sam', 'q2', 'q4', 'q8', 'q30']);
    const cases: [string, JudgeInput, number[], number | null][] = [
      ['a', withProbe(probeValue({ freeMiB: 7 * GB, ramMiB: 16 * GB }), { record: ok(three) }), [1, 2, 3], 3],
      ['b', withProbe(probeValue({ freeMiB: 7 * GB - 1, ramMiB: 16 * GB }), { record: ok(three) }), [1, 2], 2],
      ['c', withProbe(probeValue({ freeMiB: 7 * GB, ramMiB: 16 * GB }), { record: ok(recordValue(['sam', 'q2', 'q4'])) }), [1, 2], 2],
      ['d', withProbe(probeValue({ freeMiB: 24 * GB, totalMiB: 24 * GB, ramMiB: 32 * GB - 1 }), { record: ok(all) }), [1, 2, 3], 3],
      ['e', withProbe(probeValue({ freeMiB: 24 * GB, ramMiB: 32 * GB }), { record: ok(recordValue(['sam'])) }), [], null],
      ['f', withProbe(probeValue({ totalMiB: 6143, freeMiB: 5105, ramMiB: 32 * GB }), { record: ok(all) }), [1, 2], 2],
    ];
    for (const [name, i, tiers, auto] of cases) {
      const r = judge(i);
      expect(r, name).toMatchObject({ judgement: 'usable', tiers, autoTier: auto, tier: auto });
      // 総量を変えても結果が変わらない(判定に totalMiB を使わない)。
      const p = (i.probe as { result: ReturnType<typeof probeValue> }).result;
      for (const totalMiB of [1, 1_000_000]) expect(judge(withProbe({ ...p, devices: p.devices.map((d) => ({ ...d, totalMiB })) }, { record: i.record })), `${name} total`).toEqual({ ...r, device: { ...r.device!, totalMiB } });
    }
    const e = judge(cases[4]![1]);
    expect(e.reasons).toEqual(['noTier']);
    expect(e.methods).toEqual(['word']);
    expect(judge(cases[0]![1]).methods).toEqual(['word', 'sentence']);
  });

  it('UT-W906 SAM の速さの段: 使えるときだけ、実際の空きが閾値未満なら知らせ samSlow を出し、判定と理由は変えない', () => {
    const at = (freeMiB: number, over: Partial<JudgeInput> = {}) => judge(withProbe(probeValue({ freeMiB, ramMiB: 32 * GB }), over));
    expect(at(7_680).notices, 'a').toEqual([]);
    for (const [name, r] of [['b', at(7_679)], ['c', at(5_105)], ['f', at(5_105, { manifest: { ...manifestValue(), samFastMiB: undefined } })]] as const) {
      expect(r.notices, name).toEqual(['samSlow']);
      expect(r.judgement, name).toBe('usable');
      expect(r.reasons as readonly string[], name).not.toContain('samSlow');
    }
    expect(at(5_105, { manifest: { ...manifestValue(), samFastMiB: 4_000 } }).notices, 'd').toEqual([]);
    expect(judge(withProbe(probeValue({ freeMiB: 5_105 }), { record: { state: 'broken' } })).notices, 'e').toEqual([]);
    expect(manifestValue().samFastMiB, '既定').toBe(SAM_FAST_MIB_DEFAULT);
    for (const bad of [0, '7680']) expect(parseManifest(manifestJson({ samFastMiB: bad })), `g ${String(bad)}`).toEqual({ ok: false, reason: 'manifest' });
    expect(parseManifest(manifestJson({ samFastMiB: 9_000 }))).toMatchObject({ ok: true, manifest: { samFastMiB: 9_000 } });
  });

  it('UT-1689 設定の段が選べないときは自動へ戻し、理由を添え、入力を書き換えない', () => {
    const base = withProbe(probeValue({ freeMiB: 7 * GB, ramMiB: 16 * GB }));
    const settings = { aiLabel: { tier: 4 as const } };
    expect(judge({ ...base, tier: 'auto' })).toMatchObject({ tier: 3, tierFallback: [] });
    expect(judge({ ...base, tier: 2 })).toMatchObject({ tier: 2, autoTier: 3, tierFallback: [] });
    // c: 空きと PC は段 4 に足り、Qwen 30B だけが無い。
    const c = withProbe(probeValue({ freeMiB: 24 * GB, ramMiB: 32 * GB }), { tier: settings.aiLabel.tier });
    expect(judge(c)).toMatchObject({ tiers: [1, 2, 3], tier: 3, tierFallback: ['modelMissing'] });
    // d: 3 の後に空き 5 GB の機器へ替えて調べ直す。
    expect(judge({ ...base, tier: 3 })).toMatchObject({ tier: 3, tierFallback: [] });
    expect(judge(withProbe(probeValue({ freeMiB: 5 * GB }), { tier: 3 }))).toMatchObject({ tiers: [1, 2], tier: 2, tierFallback: ['gpuMemory'] });
    // 理由が重なれば全部(タスク §4.2 の 6)。
    expect(judge({ ...base, tier: 4 })).toMatchObject({ tier: 3, tierFallback: ['modelMissing', 'gpuMemory', 'hostMemory'] });
    expect(settings.aiLabel.tier).toBe(4);
  });

  it('UT-1690 使う GPU は実際の空きの最も大きい機器', () => {
    const big: ProbeDevice = { index: 0, name: 'big-total', totalMiB: 24 * GB, freeMiB: 6 * GB, capability: [8, 9] };
    const free: ProbeDevice = { index: 1, name: 'big-free', totalMiB: 12 * GB, freeMiB: 11 * GB, capability: [8, 6] };
    for (const devices of [[big, free], [{ ...free, index: 0 }, { ...big, index: 1 }]]) {
      const r = judge(withProbe({ ...probeValue(), devices }));
      expect(r.device?.name).toBe('big-free');
      expect(r.device?.index).toBe(devices.find((d) => d.name === 'big-free')!.index);
      // 空き 6 GB では段 3(7 GB)を選べないが、11 GB の機器で判定するので選べる。
      expect(r.tiers).toEqual([1, 2, 3]);
    }
  });
});

describe('judge の分岐', () => {
  it('UT-W923 調べ null・記録 null・段が空・manifest null・設定の段の各組', () => {
    expect(judge(input({ probe: null }))).toMatchObject({ judgement: 'probing', reasons: [] });
    expect(judge(input({ probe: null, record: { state: 'missing' } })).judgement).toBe('notInstalled');
    expect(judge(input({ manifest: null }))).toMatchObject({ judgement: 'unusable', reasons: ['recordBroken'] });
    // 段の表が空: 段 1 の閾値が無いので語の指示も使えない。
    const samOnly = manifestValue({ tiers: [], models: [(manifestValue().models as unknown[])[0]] });
    expect(judge(input({ manifest: samOnly }))).toMatchObject({ judgement: 'unusable', reasons: ['lowMemory'] });
    // PC のメモリだけが足りない。
    expect(judge(withProbe(probeValue({ ramMiB: 16 * GB - 1 })))).toMatchObject({ reasons: ['lowMemory'] });
    // 選べる段が無いのに数値の段: 使う段は null で、戻しの理由を出す。
    expect(judge(withProbe(probeValue({ freeMiB: 4 * GB }), { record: ok(recordValue(['sam'])), tier: 1 }))).toMatchObject({ tiers: [], tier: null, tierFallback: ['modelMissing'] });
    // 表に無い段の番号は modelMissing。
    const full = manifestJson();
    const twoTiers = manifestValue({ tiers: (full['tiers'] as unknown[]).slice(0, 2), models: (full['models'] as unknown[]).slice(0, 3) });
    expect(judge(input({ manifest: twoTiers, tier: 3 }))).toMatchObject({ tier: 2, tierFallback: ['modelMissing'] });
    // llama-server が使えなければ Qwen の段は選べない。
    expect(judge(withProbe({ ...probeValue(), llama: { tag: 'b1', ok: false } }))).toMatchObject({ judgement: 'usable', tiers: [], reasons: ['noTier'] });
    // 記録の revision と違う重みは無いものとする。
    const p = probeValue();
    expect(judge(withProbe({ ...p, models: { ...p.models, [MODEL_IDS.sam]: { revision: 'x'.repeat(40), complete: true } } })).reasons).toEqual(['noSamWeights']);
    expect(judge(input({ record: ok(recordValue(['q2', 'q4'])) })).reasons).toEqual(['noSamWeights']);
    // SAM の行が manifest に無い(全部が段の qwen)。
    const m = manifestValue();
    expect(judge(input({ manifest: { ...m, models: m.models.filter((x) => x.id !== MODEL_IDS.sam) } })).reasons).toEqual(['noSamWeights']);
    // ドライバの版が分からない。
    expect(judge(withProbe({ ...probeValue(), driverCuda: null })).reasons).toEqual(['oldDriver']);
    // 機器も CUDA も無い: 理由を表の順に並べる。
    expect(judge(withProbe({ ...probeValue(), devices: [], cudaAvailable: false })).reasons).toEqual(['noGpu', 'oldDriver']);
    // WSL2 の形は wsl の互換の表を見る。
    const wslRecord = recordValue(undefined, { current: { version: '1.2.3', form: 'wsl', apiVersion: 1, variant: 'gpu' } });
    const strictWsl = manifestValue({ compat: { native: { table: 'n', minDriverCuda: '12.6' }, wsl: { table: 'w', minDriverCuda: '13.0' } } });
    expect(judge(input({ record: ok(wslRecord), manifest: strictWsl })).reasons).toEqual(['oldDriver']);
    expect(judge(input({ manifest: strictWsl })).reasons).toEqual([]);
  });

  it('UT-W923 compareVersions・pickDevice', () => {
    expect(compareVersions('12.6', '12.6')).toBe(0);
    expect(compareVersions('12.10', '12.6')).toBeGreaterThan(0);
    expect(compareVersions('12', '12.1')).toBeLessThan(0);
    const d = (index: number, freeMiB: number): ProbeDevice => ({ index, name: `g${index}`, totalMiB: 1, freeMiB, capability: [8, 0] });
    expect(pickDevice([])).toBeNull();
    expect(pickDevice([d(1, 5), d(0, 5)])?.index).toBe(0);
    expect(pickDevice([d(0, 5), d(1, 6)])?.index).toBe(1);
  });

  it('UT-W923 調べの出力の読み', () => {
    const raw = { devices: [{ index: 0, name: 'GPU', totalMiB: 6143, freeMiB: 5105, capability: '7.5' }], driverCuda: '12.8', torch: '2.11', cudaAvailable: true, llama: { tag: 'b12063', ok: true }, ramMiB: 32000, models: { a: { revision: 'r', complete: true } } };
    expect(parseProbeResult(raw)?.devices[0]?.capability).toEqual([7, 5]);
    expect(parseProbeResult({ ...raw, devices: [{ ...raw.devices[0], capability: [8, 6] }] })?.devices[0]?.capability).toEqual([8, 6]);
    expect(parseProbeResult({ ...raw, devices: [{ ...raw.devices[0], capability: 8.9 }] })?.devices[0]?.capability).toEqual([8, 9]);
    expect(parseProbeResult({ ...raw, driverCuda: 12.6 })?.driverCuda).toBe('12.6');
    expect(parseProbeResult({ ...raw, driverCuda: null, torch: null, llama: { tag: null, ok: false } })).not.toBeNull();
    const bad: unknown[] = [
      null,
      [],
      { ...raw, devices: 'x' },
      { ...raw, devices: [{ ...raw.devices[0], capability: 'x' }] },
      { ...raw, devices: [{ ...raw.devices[0], capability: true }] },
      { ...raw, devices: [{ ...raw.devices[0], freeMiB: -1 }] },
      { ...raw, devices: [{ ...raw.devices[0], index: 1.5 }] },
      { ...raw, devices: [null] },
      { ...raw, driverCuda: 'twelve' },
      { ...raw, torch: 5 },
      { ...raw, cudaAvailable: 'yes' },
      { ...raw, ramMiB: Number.NaN },
      { ...raw, llama: null },
      { ...raw, llama: { tag: 5, ok: true } },
      { ...raw, models: [] },
      { ...raw, models: { a: { revision: '', complete: true } } },
      { ...raw, devices: Array.from({ length: 17 }, () => raw.devices[0]) },
    ];
    for (const b of bad) expect(parseProbeResult(b)).toBeNull();
    expect(parseProbeOutput(`{"event":"x"}\n${JSON.stringify(raw)}\r\nnoise\n`)?.ramMiB).toBe(32000);
    expect(parseProbeOutput(`${JSON.stringify(raw)}\n{broken\n`)?.ramMiB).toBe(32000);
    expect(parseProbeOutput(`${JSON.stringify(raw)}\n{"devices":1}\n`)).toBeNull();
    expect(parseProbeOutput('no json')).toBeNull();
  });
});

describe('judge の CPU のみの形(詳細設計 §17.7.12)', () => {
  it('UT-2027 variant cpu の記録では AI のラベル付けを unusable(cpuOnly)にし、段・方式を空にする', () => {
    const cpu = recordValue([], { current: { version: '1.2.3', form: 'native', apiVersion: 1, variant: 'cpu' } });
    const noGpu = probeValue({ devices: [], cudaAvailable: false, driverCuda: null, torch: null, llama: { tag: null, ok: false }, models: {} });
    const empty = { methods: [], tiers: [], autoTier: null, tier: null, tierFallback: [], notices: [] };
    // a. variant cpu の記録と GPU の無い調べ。b. 同じ記録で GPU を持つ調べ。
    expect(judge(withProbe(noGpu, { record: ok(cpu) }))).toMatchObject({ judgement: 'unusable', reasons: ['cpuOnly'], ...empty });
    expect(judge(withProbe(probeValue(), { record: ok(cpu) }))).toMatchObject({ judgement: 'unusable', reasons: ['cpuOnly'], ...empty });
    // c. variant gpu の記録。d. variant の無い今までの記録(読みで gpu)。
    expect(judge(input())).toMatchObject({ judgement: 'usable', reasons: [] });
    const legacy = parseInstallRecord(JSON.parse(JSON.stringify({ ...recordValue(), current: { version: '1.2.3', form: 'native', apiVersion: 1 } })));
    expect(legacy?.current.variant).toBe('gpu');
    expect(judge(input({ record: ok(legacy!) }))).toMatchObject({ judgement: 'usable', reasons: [] });
    expect(AI_JUDGE_REASONS).toContain('cpuOnly');
  });

  it('調べの出力に Open3D の版・深度推定の重み・作業の置き場の空きを読む(今までの出力は省く)', () => {
    const base = JSON.parse(JSON.stringify(probeValue())) as Record<string, unknown>;
    expect(parseProbeResult(base)).not.toHaveProperty('open3d');
    expect(parseProbeResult({ ...base, open3d: '0.19.0', depthWeights: true, workFreeBytes: 5 })).toMatchObject({ open3d: '0.19.0', depthWeights: true, workFreeBytes: 5 });
    expect(parseProbeResult({ ...base, open3d: null })).toMatchObject({ open3d: null });
    for (const bad of [{ open3d: 3 }, { depthWeights: 'yes' }, { workFreeBytes: -1 }]) expect(parseProbeResult({ ...base, ...bad }), JSON.stringify(bad)).toBeNull();
  });
});
