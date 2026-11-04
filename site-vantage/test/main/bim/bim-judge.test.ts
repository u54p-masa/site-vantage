// src/main/bim/bim-judge.ts(詳細設計 §18.3.2)。能力の写しを直接渡す。
import { describe, expect, it } from 'vitest';
import { CHECK_MIN_MEMORY_BYTES } from '../../../src/main/ai/install-check.ts';
import type { Capabilities, RequestKind } from '../../../src/main/ai/provider/inference-provider.ts';
import { judgeBim } from '../../../src/main/bim/bim-judge.ts';

const MIN_MIB = CHECK_MIN_MEMORY_BYTES / (1024 * 1024);
/** requestKinds に bimObjects が無いときのオブジェクト化(§20.3.2)。 */
const OBJ_NO = { available: false, reasons: ['objectsUnsupported'] };
const KINDS: RequestKind[] = ['meshBuild', 'bimFit', 'ifcExport', 'glbExport'];

/** 能力の判定に使う部分(GPU・形は judgeBim の入力の型に無いので、渡す口自体を持たない)。 */
const caps = (over: Partial<Pick<Capabilities, 'reasons' | 'requestKinds' | 'ramMiB'>> = {}): Pick<Capabilities, 'reasons' | 'requestKinds' | 'ramMiB'> => ({
  reasons: [],
  requestKinds: KINDS,
  ramMiB: MIN_MIB,
  ...over,
});

describe('UT-2230 bim-judge は推論の部品・CPU のみの形・要求の種類・調べ中から可否と理由を決め、GPU を見ない', () => {
  it('UT-2230 a ramMiB が CHECK_MIN_MEMORY_BYTES ちょうどで 3 つの種類がそろえば可', () => {
    expect(judgeBim({ caps: caps(), installed: true })).toEqual({ usable: true, reasons: [], objects: OBJ_NO });
  });

  it('UT-2230 b 推論の部品が notInstalled', () => {
    expect(judgeBim({ caps: caps(), installed: false })).toEqual({ usable: false, reasons: ['notInstalled'], objects: { available: false, reasons: ['notInstalled'] } });
    expect(judgeBim({ caps: caps({ reasons: ['notInstalled'], requestKinds: [] }), installed: true })).toEqual({ usable: false, reasons: ['notInstalled'], objects: { available: false, reasons: ['notInstalled'] } });
    expect(judgeBim({ caps: null, installed: false })).toEqual({ usable: false, reasons: ['notInstalled'], objects: { available: false, reasons: ['notInstalled'] } });
  });

  it('UT-2230 c ramMiB が 1 MiB 少なければ cpuFormUnusable', () => {
    expect(judgeBim({ caps: caps({ ramMiB: MIN_MIB - 1 }), installed: true })).toEqual({ usable: false, reasons: ['cpuFormUnusable'], objects: { available: false, reasons: ['cpuFormUnusable'] } });
  });

  it('UT-2230 d requestKinds に ifcExport が無ければ bimUnsupported', () => {
    expect(judgeBim({ caps: caps({ requestKinds: ['bimFit', 'glbExport'] }), installed: true })).toEqual({ usable: false, reasons: ['bimUnsupported'], objects: { available: false, reasons: ['bimUnsupported'] } });
  });

  it('UT-2230 e 調べの途中は probing', () => {
    expect(judgeBim({ caps: null, installed: true })).toEqual({ usable: false, reasons: ['probing'], objects: { available: false, reasons: ['probing'] } });
  });

  it('UT-2230 f・g GPU の有無と variant で結果が変わらない', () => {
    const base: Capabilities['place'] = { form: 'native', gpu: null };
    for (const place of [base, { form: 'native' as const, gpu: { name: 'RTX', totalMiB: 8192, freeMiB: 8000 } }]) {
      for (const variant of ['cpu', 'gpu'] as const) {
        // judgeBim は place・variant・noGpu の理由を見ない(余分な項目を足しても同じ結果)。
        const c = { ...caps({ reasons: place.gpu === null ? ['noGpu'] : [] }), place, variant };
        expect(judgeBim({ caps: c, installed: true }), `${String(place.gpu !== null)} ${variant}`).toEqual({ usable: true, reasons: [], objects: OBJ_NO });
      }
    }
  });
});

describe('UT-2650 bim-judge は部材の当てはめが使えて bimObjects が無ければオブジェクト化だけ objectsUnsupported', () => {
  it('UT-2650 a bimFit・ifcExport・glbExport・bimObjects がそろえば部材もオブジェクトも可', () => {
    expect(judgeBim({ caps: caps({ requestKinds: [...KINDS, 'bimObjects'] }), installed: true })).toEqual({ usable: true, reasons: [], objects: { available: true, reasons: [] } });
  });
  it('UT-2650 b bimObjects が無ければ部材が可で objects が {available: false, reasons: [objectsUnsupported]}', () => {
    expect(judgeBim({ caps: caps(), installed: true })).toEqual({ usable: true, reasons: [], objects: { available: false, reasons: ['objectsUnsupported'] } });
  });
  it('UT-2650 c 推論の部品が notInstalled なら部材が notInstalled で objects も使えない', () => {
    const r = judgeBim({ caps: caps({ reasons: ['notInstalled'], requestKinds: [...KINDS, 'bimObjects'] }), installed: true });
    expect(r.usable).toBe(false);
    expect(r.reasons).toEqual(['notInstalled']);
    expect(r.objects.available).toBe(false);
  });
});
