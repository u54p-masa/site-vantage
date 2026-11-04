// オブジェクト化の全体の進み具合(機能設計 §19.11.1、詳細設計 §20.5.2)。読み取り・点の除去・塊の分割・面張りを 3 : 1 : 1 : 5 の重みで並べる純関数。
// 読み取りは送った点 ÷ 見積もり、除去と分割は推論の部品の進み、面張りは済んだ塊 ÷ 塊の総数。段の境で同じ値になり、棒は戻らない。

/** 段の重み(合計 10)。 */
export const BIM_OBJECT_WEIGHTS = { read: 3, remove: 1, cluster: 1, mesh: 5 } as const;
export type BimObjectStage = keyof typeof BIM_OBJECT_WEIGHTS;
const ORDER: readonly BimObjectStage[] = ['read', 'remove', 'cluster', 'mesh'];
const TOTAL = 10;

export interface BimObjectProgress {
  readonly stage: BimObjectStage;
  /** 全体の棒(0〜1)。 */
  readonly overall: number;
}

const clamp = (r: number): number => (Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0);

/** 段と段の中の進み(mesh は done ÷ total を ratio に渡すか、done・total を渡す)から全体の棒。 */
export function objectProgress(stage: BimObjectStage, ratio: number, mesh?: { readonly done: number; readonly total: number }): BimObjectProgress {
  let r = clamp(ratio);
  if (stage === 'mesh' && mesh !== undefined) r = mesh.total > 0 ? clamp(mesh.done / mesh.total) : 0;
  let before = 0;
  for (const s of ORDER) {
    if (s === stage) break;
    before += BIM_OBJECT_WEIGHTS[s];
  }
  return { stage, overall: (before + BIM_OBJECT_WEIGHTS[stage] * r) / TOTAL };
}
