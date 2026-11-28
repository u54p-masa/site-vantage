// メッシュ化の可否の判定(詳細設計 §17.3.2、機能設計 §16.2.4)。推論の部品の状態と能力の requestKinds から、メッシュ化・穴の補完・
// 写り込みのマスク・指摘の 4 つの可否と理由のコードを求める純関数。AiService の status() と MeshService の mesh:prepare が同じものを使う。
import type { AiMeshStatus, MeshAbility, MeshReason, MeshVariant } from '../../shared/mesh-api.ts';
import type { Capabilities } from '../ai/provider/inference-provider.ts';

export interface MeshJudgeInput {
  /** 能力(調べの途中で未だ無ければ null)。 */
  readonly caps: Pick<Capabilities, 'reasons' | 'requestKinds' | 'methods' | 'notices' | 'depthReason'> | null;
  /** 推論の部品が導入されているか(導入の管理が無い実装では真)。 */
  readonly installed: boolean;
  /** 導入の記録の形(記録に無ければ gpu)。 */
  readonly variant: MeshVariant;
}

const ok: MeshAbility = { usable: true };
const no = (reason: MeshReason): MeshAbility => ({ usable: false, reason });

/** holeFill は条件の穴の補完(切ったときは conditionOff。省けば行う)。 */
export function judgeMesh(input: MeshJudgeInput, holeFill = true): AiMeshStatus {
  const { caps, variant } = input;
  const all = (reason: MeshReason): AiMeshStatus => ({ variant, meshing: no(reason), holes: no(reason), mask: no(reason), pointing: no(reason), reasons: [reason], notices: [] });
  if (!input.installed || (caps !== null && caps.reasons.includes('notInstalled'))) return all('notInstalled');
  if (caps === null) return all('probing');
  const notices = [...caps.notices];
  if (!caps.requestKinds.includes('meshBuild')) return { ...all('meshUnsupported'), notices };
  const kinds = caps.requestKinds;
  const holes = kinds.includes('panoDepth') ? (holeFill ? ok : no('conditionOff')) : no(caps.depthReason ?? 'noGpu');
  const mask = kinds.includes('segment') && caps.methods.includes('word') ? ok : no('noSam');
  const pointing = kinds.includes('meshCompare') ? ok : no('noSentenceTier');
  return { variant, meshing: ok, holes, mask, pointing, reasons: [], notices };
}
