// 調べの結果と導入の記録と段の表からの判定(詳細設計 §15.5.5、機能設計 §14.2.7・§14.2.3)。純関数。
// 段の閾値と比べるのは機器の実際の空き(freeMiB)で、総量と nvidia-smi の値は使わない。
import type { AiFallbackReason, AiJudgeReason, AiJudgement, AiMethod, AiNoticeReason, TierSetting } from '../../shared/ai-api.ts';
import type { InstallRecord, RecordRead } from './inference-record.ts';
import { INFERENCE_API_VERSION, type Manifest, type ManifestTier, SAM_FAST_MIB_DEFAULT, samModelIds } from './manifest.ts';

/** 計算能力の下限(機能設計 §14.2.7)。 */
export const MIN_CAPABILITY: readonly [number, number] = [7, 5];

/** CUDA の機器 1 つ(probe の出力の devices の要素)。capability は [major, minor]。 */
export interface ProbeDevice {
  readonly index: number;
  readonly name: string;
  readonly totalMiB: number;
  readonly freeMiB: number;
  readonly capability: readonly [number, number];
}

/** `python -m sv_inference probe` の最後の JSON の行(§15.5.5)。 */
export interface ProbeResult {
  readonly devices: readonly ProbeDevice[];
  /** ドライバの CUDA の版(例 "12.6")。分からなければ null。 */
  readonly driverCuda: string | null;
  readonly torch: string | null;
  readonly cudaAvailable: boolean;
  readonly llama: { readonly tag: string | null; readonly ok: boolean };
  readonly ramMiB: number;
  /** モデルの ID → キャッシュにある revision と、重みがそろっているか。 */
  readonly models: Readonly<Record<string, { readonly revision: string; readonly complete: boolean }>>;
  /** 読み込めた Open3D の版(読めなければ null。今までの推論の部品は省く。詳細設計 §17.7.12)。 */
  readonly open3d?: string | null;
  /** 深度推定の重みがそろっているか(省けば偽)。 */
  readonly depthWeights?: boolean;
  /** 推論の部品の作業の置き場の空き(バイト。分からなければ省く)。 */
  readonly workFreeBytes?: number;
  /** meshLod を受ける版の上限(詳細設計 §19.3.3)。受けない版は省くか null。 */
  readonly meshLod?: { readonly inputBytesMax: number; readonly facesMax: number } | null;
  /** 読み込めた IfcOpenShell・trimesh の版(部材の当てはめ。詳細設計 §18.7.11)。読めなければ null、今までの推論の部品は省く。 */
  readonly ifcopenshell?: string | null;
  readonly trimesh?: string | null;
  /** メッシュ化の面張りの子がオブジェクト化(--mode bim-objects)を受けるか(詳細設計 §20.7.11)。今までの推論の部品は省く。 */
  readonly bimObjects?: boolean;
}

/** 調べの結末。null(判定の入力)はまだ調べていない・調べている最中。 */
export type ProbeOutcome = { readonly kind: 'ok'; readonly result: ProbeResult } | { readonly kind: 'timeout' } | { readonly kind: 'failed' };

/** 判定に使う manifest の部分。 */
/** samFastMiB が無ければ SAM_FAST_MIB_DEFAULT(試験の組み立てを短くするため省いてよい)。 */
export type JudgeManifest = Pick<Manifest, 'tiers' | 'models' | 'compat'> & Partial<Pick<Manifest, 'samFastMiB' | 'open3d' | 'variant'>>;

export interface JudgeInput {
  readonly record: RecordRead;
  /** 記録の今の版の manifest。読めなければ null(記録の壊れとして扱う)。 */
  readonly manifest: JudgeManifest | null;
  readonly probe: ProbeOutcome | null;
  /** 設定の段。 */
  readonly tier: TierSetting;
  /** アプリが話せる口の版。既定は INFERENCE_API_VERSION。 */
  readonly apiVersion?: number;
}

export interface JudgeResult {
  readonly judgement: AiJudgement;
  /** 機能設計 §14.2.7 の表の順。 */
  readonly reasons: readonly AiJudgeReason[];
  readonly methods: readonly AiMethod[];
  /** 選べる段(昇順)。 */
  readonly tiers: readonly number[];
  readonly autoTier: number | null;
  /** 使う段。 */
  readonly tier: number | null;
  /** 設定の段を自動へ戻した理由(重なれば全部。modelMissing・gpuMemory・hostMemory の順)。戻していなければ空。 */
  readonly tierFallback: readonly AiFallbackReason[];
  /** 使う機器(実際の空きの最も大きいもの。CUDA_VISIBLE_DEVICES に入れる)。機器が無ければ null。 */
  readonly device: ProbeDevice | null;
  /** 知らせ。使えるときだけ、使う機器の実際の空きが samFastMiB 未満なら samSlow(判定と理由は変えない。詳細設計 §15.5.5)。 */
  readonly notices: readonly AiNoticeReason[];
}

const EMPTY = { methods: [], tiers: [], autoTier: null, tier: null, tierFallback: [], device: null, notices: [] } as const;

const stop = (judgement: AiJudgement, reason: AiJudgeReason, device: ProbeDevice | null = null): JudgeResult => ({ ...EMPTY, judgement, reasons: [reason], device });

/** 版の文字列の数の並びで比べる(a < b なら負)。 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const capabilityOk = (c: readonly [number, number]): boolean => c[0] > MIN_CAPABILITY[0] || (c[0] === MIN_CAPABILITY[0] && c[1] >= MIN_CAPABILITY[1]);

/** 実際の空きの最も大きい機器(同じなら番号の小さいほう)。 */
export function pickDevice(devices: readonly ProbeDevice[]): ProbeDevice | null {
  let best: ProbeDevice | null = null;
  for (const d of devices) if (best === null || d.freeMiB > best.freeMiB || (d.freeMiB === best.freeMiB && d.index < best.index)) best = d;
  return best;
}

/** 記録の revision の重みが調べでそろっているか。 */
function modelReady(id: string, record: InstallRecord, probe: ProbeResult): boolean {
  const installed = record.models[id];
  const found = probe.models[id];
  return installed !== undefined && found !== undefined && found.complete && found.revision === installed.revision;
}

/** 段がその機器・PC で選べない理由(空なら選べる)。 */
function tierBlocks(t: ManifestTier, device: ProbeDevice, record: InstallRecord, probe: ProbeResult): AiFallbackReason[] {
  const out: AiFallbackReason[] = [];
  if (!probe.llama.ok || !modelReady(t.qwen, record, probe)) out.push('modelMissing');
  if (device.freeMiB < t.gpuMiB) out.push('gpuMemory');
  if (probe.ramMiB < t.ramMiB) out.push('hostMemory');
  return out;
}

/** 機能設計 §14.2.7 の表の順に判定する。 */
export function judge(input: JudgeInput): JudgeResult {
  const { record: read, probe, manifest } = input;
  if (read.state === 'missing') return stop('notInstalled', 'notInstalled');
  if (read.state === 'broken' || manifest === null) return stop('unusable', 'recordBroken');
  const record = read.record;
  if (record.current.apiVersion !== (input.apiVersion ?? INFERENCE_API_VERSION)) return stop('unusable', 'apiMismatch');
  // CPU のみの形では AI のラベル付けを使えない(段・方式を空にする。詳細設計 §17.7.12)。
  if (record.current.variant === 'cpu') return stop('unusable', 'cpuOnly');
  if (probe === null) return { ...EMPTY, judgement: 'probing', reasons: [] };
  if (probe.kind === 'timeout') return stop('unusable', 'probeTimeout');
  if (probe.kind === 'failed') return stop('unusable', 'probeFailed');

  const p = probe.result;
  const reasons: AiJudgeReason[] = [];
  const usableDevices = p.devices.filter((d) => capabilityOk(d.capability));
  const device = pickDevice(usableDevices);
  if (device === null) reasons.push('noGpu');
  const minDriver = manifest.compat[record.current.form].minDriverCuda;
  if (!p.cudaAvailable || p.driverCuda === null || compareVersions(p.driverCuda, minDriver) < 0) reasons.push('oldDriver');
  const sam = samModelIds(manifest);
  if (sam.length === 0 || !sam.every((id) => modelReady(id, record, p))) reasons.push('noSamWeights');
  // メモリと段は使える機器があり CUDA が使えるときだけ見る(機器が無ければ空きを測れない)。
  if (device === null || reasons.includes('oldDriver')) return { ...EMPTY, judgement: 'unusable', reasons, device: device ?? pickDevice(p.devices) };

  const tiers = [...manifest.tiers].sort((a, b) => a.tier - b.tier);
  const lowest = tiers[0];
  if (lowest === undefined || device.freeMiB < lowest.gpuMiB || p.ramMiB < lowest.ramMiB) reasons.push('lowMemory');
  if (reasons.length > 0) return { ...EMPTY, judgement: 'unusable', reasons, device };

  const selectable = tiers.filter((t) => tierBlocks(t, device, record, p).length === 0).map((t) => t.tier);
  const autoTier = selectable.length === 0 ? null : selectable[selectable.length - 1]!;
  let tier = autoTier;
  let tierFallback: AiFallbackReason[] = [];
  if (input.tier !== 'auto') {
    if (selectable.includes(input.tier)) tier = input.tier;
    else {
      const wanted = tiers.find((t) => t.tier === input.tier);
      tierFallback = wanted === undefined ? ['modelMissing'] : tierBlocks(wanted, device, record, p);
    }
  }
  if (selectable.length === 0) reasons.push('noTier');
  return {
    judgement: 'usable',
    reasons,
    methods: selectable.length === 0 ? ['word'] : ['word', 'sentence'],
    tiers: selectable,
    autoTier,
    tier,
    tierFallback,
    device,
    notices: device.freeMiB < (manifest.samFastMiB ?? SAM_FAST_MIB_DEFAULT) ? ['samSlow'] : [],
  };
}

// ---- probe の出力の読み ----

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isMiB = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const shortText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 256;

/** 計算能力を [major, minor] へ。"7.5"・7.5・[7, 5] を受ける。 */
function capability(v: unknown): readonly [number, number] | null {
  if (Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n) && n >= 0)) return [v[0] as number, v[1] as number];
  const s = typeof v === 'number' && Number.isFinite(v) ? v.toFixed(1) : v;
  if (typeof s !== 'string') return null;
  const m = /^(\d{1,2})\.(\d{1,2})$/.exec(s);
  return m === null ? null : [Number(m[1]), Number(m[2])];
}

function device(v: unknown): ProbeDevice | null {
  if (!isRecord(v)) return null;
  const { index, name, totalMiB, freeMiB } = v;
  const cap = capability(v['capability']);
  if (!Number.isSafeInteger(index) || (index as number) < 0 || !shortText(name) || !isMiB(totalMiB) || !isMiB(freeMiB) || cap === null) return null;
  return { index: index as number, name, totalMiB, freeMiB, capability: cap };
}

/** 調べの結果の値を確かめる。形が違えば null(調べの失敗として扱う)。 */
export function parseProbeResult(v: unknown): ProbeResult | null {
  if (!isRecord(v) || !Array.isArray(v['devices']) || v['devices'].length > 16) return null;
  const devices = v['devices'].map(device);
  if (devices.some((d) => d === null)) return null;
  const driver = typeof v['driverCuda'] === 'number' ? String(v['driverCuda']) : v['driverCuda'];
  if (driver !== null && !(typeof driver === 'string' && /^\d{1,3}(\.\d{1,3}){0,2}$/.test(driver))) return null;
  const torch = v['torch'];
  if (torch !== null && !shortText(torch)) return null;
  if (typeof v['cudaAvailable'] !== 'boolean' || !isMiB(v['ramMiB'])) return null;
  const llama = v['llama'];
  if (!isRecord(llama) || typeof llama['ok'] !== 'boolean' || (llama['tag'] !== null && !shortText(llama['tag']))) return null;
  if (!isRecord(v['models'])) return null;
  const models: Record<string, { revision: string; complete: boolean }> = {};
  for (const [id, m] of Object.entries(v['models'])) {
    if (!isRecord(m) || !shortText(m['revision']) || typeof m['complete'] !== 'boolean') return null;
    models[id] = { revision: m['revision'], complete: m['complete'] };
  }
  // メッシュ化の調べ(§17.7.12)。今までの推論の部品は持たないので、省いたら足さない。
  const open3d = v['open3d'];
  if (open3d !== undefined && open3d !== null && !shortText(open3d)) return null;
  const depthWeights = v['depthWeights'];
  if (depthWeights !== undefined && typeof depthWeights !== 'boolean') return null;
  const workFree = v['workFreeBytes'];
  if (workFree !== undefined && !(typeof workFree === 'number' && Number.isSafeInteger(workFree) && workFree >= 0)) return null;
  // タイル化メッシュの粗さの段(§19.3.3)。受けない版は省く。
  const lod = v['meshLod'];
  const posInt = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
  if (lod !== undefined && lod !== null && !(isRecord(lod) && posInt(lod['inputBytesMax']) && posInt(lod['facesMax']))) return null;
  // 部材の当てはめの調べ(§18.7.11)。
  const ifc = v['ifcopenshell'];
  const tri = v['trimesh'];
  if ((ifc !== undefined && ifc !== null && !shortText(ifc)) || (tri !== undefined && tri !== null && !shortText(tri))) return null;
  const objects = v['bimObjects'];
  if (objects !== undefined && typeof objects !== 'boolean') return null;
  return {
    devices: devices as ProbeDevice[],
    driverCuda: driver as string | null,
    torch: torch as string | null,
    cudaAvailable: v['cudaAvailable'],
    llama: { tag: llama['tag'] as string | null, ok: llama['ok'] },
    ramMiB: v['ramMiB'],
    models,
    ...(open3d === undefined ? {} : { open3d: open3d as string | null }),
    ...(depthWeights === undefined ? {} : { depthWeights }),
    ...(workFree === undefined ? {} : { workFreeBytes: workFree as number }),
    ...(lod === undefined ? {} : { meshLod: lod === null ? null : { inputBytesMax: lod['inputBytesMax'] as number, facesMax: lod['facesMax'] as number } }),
    ...(ifc === undefined ? {} : { ifcopenshell: ifc as string | null }),
    ...(tri === undefined ? {} : { trimesh: tri as string | null }),
    ...(objects === undefined ? {} : { bimObjects: objects }),
  };
}

/** 標準出力から最後の JSON の行を読み、調べの結果にする。無い・形が違えば null。 */
export function parseProbeOutput(stdout: string): ProbeResult | null {
  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (!line.startsWith('{')) continue;
    try {
      return parseProbeResult(JSON.parse(line));
    } catch {
      continue;
    }
  }
  return null;
}
