// mesh-judge.ts(詳細設計 §17.3.2、機能設計 §16.2.4)。能力を直接渡す。
import { describe, expect, it } from 'vitest';
import { type MeshJudgeInput, judgeMesh } from '../../../src/main/mesh/mesh-judge.ts';
import type { RequestKind } from '../../../src/main/ai/provider/inference-provider.ts';

type Caps = NonNullable<MeshJudgeInput['caps']>;
const caps = (over: Partial<Caps> = {}): Caps => ({ reasons: [], requestKinds: ['segment', 'translate', 'meshBuild', 'panoDepth', 'meshCompare'], methods: ['word', 'sentence'], notices: [], ...over });
const input = (c: Caps | null, over: Partial<MeshJudgeInput> = {}): MeshJudgeInput => ({ caps: c, installed: true, variant: 'gpu', ...over });

describe('UT-2024 mesh-judge は推論の部品の状態と requestKinds から 4 つの判定と理由を決める', () => {
  it('a 4 つとも使える', () => {
    const j = judgeMesh(input(caps()));
    expect([j.meshing, j.holes, j.mask, j.pointing]).toEqual([{ usable: true }, { usable: true }, { usable: true }, { usable: true }]);
    expect(j.reasons).toEqual([]);
    expect(j.variant).toBe('gpu');
  });
  it('b 未導入は notInstalled', () => {
    const j = judgeMesh(input(caps(), { installed: false }));
    expect(j.meshing).toEqual({ usable: false, reason: 'notInstalled' });
    expect(j.reasons).toEqual(['notInstalled']);
    expect(judgeMesh(input(caps({ reasons: ['notInstalled'] }))).reasons).toEqual(['notInstalled']);
  });
  it('c 調べの途中は probing', () => expect(judgeMesh(input(null)).meshing).toEqual({ usable: false, reason: 'probing' }));
  it('d meshBuild が無いと meshUnsupported', () => expect(judgeMesh(input(caps({ requestKinds: ['segment', 'translate', 'panoDepth', 'meshCompare'] }))).meshing).toEqual({ usable: false, reason: 'meshUnsupported' }));
  it('e CPU のみの形はメッシュ化だけが使える', () => {
    const j = judgeMesh(input(caps({ requestKinds: ['meshBuild'], methods: [], depthReason: 'noGpu' }), { variant: 'cpu' }));
    expect(j.variant).toBe('cpu');
    expect(j.meshing.usable).toBe(true);
    expect(j.holes).toEqual({ usable: false, reason: 'noGpu' });
    expect(j.mask).toEqual({ usable: false, reason: 'noSam' });
    expect(j.pointing).toEqual({ usable: false, reason: 'noSentenceTier' });
  });
  it('f samSlow はマスクの可否を変えず、知らせに写す', () => {
    const j = judgeMesh(input(caps({ notices: ['samSlow'] })));
    expect(j.mask).toEqual(judgeMesh(input(caps())).mask);
    expect(j.notices).toEqual(['samSlow']);
  });
});

describe('UT-2025 穴の補完の使えない理由は調べの理由から noGpu・noDepthModel・gpuMemory を選び、条件で切れば conditionOff', () => {
  const noDepth = (depthReason: Caps['depthReason']) => judgeMesh(input(caps({ requestKinds: ['segment', 'translate', 'meshBuild', 'meshCompare'], depthReason }))).holes;
  it('a noGpu', () => expect(noDepth('noGpu')).toEqual({ usable: false, reason: 'noGpu' }));
  it('b noDepthModel', () => expect(noDepth('noDepthModel')).toEqual({ usable: false, reason: 'noDepthModel' }));
  it('c gpuMemory', () => expect(noDepth('gpuMemory')).toEqual({ usable: false, reason: 'gpuMemory' }));
  it('d panoDepth があり holeFill 偽は conditionOff', () => expect(judgeMesh(input(caps()), false).holes).toEqual({ usable: false, reason: 'conditionOff' }));
});

describe('UT-W1104 mesh-judge の組み合わせの分岐(マスクと指摘は能力だけで決まる)', () => {
  const flags = ['meshBuild', 'panoDepth', 'meshCompare', 'segment'] as const;
  for (let bits = 0; bits < 16; bits++) {
    for (const holeFill of [true, false]) {
      const kinds: RequestKind[] = flags.filter((_, i) => (bits >> i) & 1);
      it(`${kinds.join('+') || '(なし)'} holeFill ${String(holeFill)}`, () => {
        const j = judgeMesh(input(caps({ requestKinds: kinds })), holeFill);
        if (!kinds.includes('meshBuild')) {
          for (const a of [j.meshing, j.holes, j.mask, j.pointing]) expect(a).toEqual({ usable: false, reason: 'meshUnsupported' });
          return;
        }
        expect(j.meshing.usable).toBe(true);
        expect(j.holes.usable).toBe(kinds.includes('panoDepth') && holeFill);
        if (kinds.includes('panoDepth') && !holeFill) expect(j.holes.reason).toBe('conditionOff');
        expect(j.mask.usable).toBe(kinds.includes('segment'));
        expect(j.pointing.usable).toBe(kinds.includes('meshCompare'));
      });
    }
  }
});
