// 部材の当てはめの可否の判定(詳細設計 §18.3.2、機能設計 §17.3)。推論の部品の導入・調べ・能力の requestKinds と PC のメモリの総量から、
// 可否と理由のコードを求める純関数。AiService の status() と BimService の bim:prepare が同じものを使う。GPU の有無・variant・
// AI のラベル付けの判定(cpuOnly)を見ない。
import type { AiBimStatus, BimReason } from '../../shared/bim-api.ts';
import { CHECK_MIN_MEMORY_BYTES } from '../ai/install-check.ts';
import type { Capabilities, RequestKind } from '../ai/provider/inference-provider.ts';

/** 部材の当てはめに要る要求の種類(§18.3.3)。 */
export const BIM_REQUEST_KINDS: readonly RequestKind[] = ['bimFit', 'ifcExport', 'glbExport'];

export interface BimJudgeInput {
  /** 能力(調べの途中で未だ無ければ null)。ramMiB は調べの PC のメモリの総量(分からなければ省く)。 */
  readonly caps: Pick<Capabilities, 'reasons' | 'requestKinds' | 'ramMiB'> | null;
  /** 推論の部品が導入されているか(導入の管理が無い実装では真)。 */
  readonly installed: boolean;
}

const MIB = 1024 * 1024;

/** 部材の当てはめが使えて、requestKinds に bimObjects が無ければオブジェクト化だけ objectsUnsupported(§20.3.2)。 */
export function judgeBim(input: BimJudgeInput): AiBimStatus {
  // 部材の当てはめが使えないときは、オブジェクト化も同じ理由で使えない。
  const no = (reason: BimReason): AiBimStatus => ({ usable: false, reasons: [reason], objects: { available: false, reasons: [reason] } });
  const { caps } = input;
  if (!input.installed || (caps !== null && caps.reasons.includes('notInstalled'))) return no('notInstalled');
  if (caps === null) return no('probing');
  if (caps.ramMiB !== undefined && caps.ramMiB * MIB < CHECK_MIN_MEMORY_BYTES) return no('cpuFormUnusable');
  if (!BIM_REQUEST_KINDS.every((k) => caps.requestKinds.includes(k))) return no('bimUnsupported');
  const objects = caps.requestKinds.includes('bimObjects') ? { available: true, reasons: [] } : { available: false, reasons: ['objectsUnsupported' as const] };
  return { usable: true, reasons: [], objects };
}
