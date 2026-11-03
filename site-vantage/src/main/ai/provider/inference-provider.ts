// 推論の口の型(詳細設計 §15.17.2、機能設計 §14.16)。アプリの側(AiService・パノラマ・写し・保存・renderer)はこの型だけに依り、
// local の部品(推論の部品の起動・HTTP・導入)を import しない。実装を持たない(checkRequest の純関数だけ)。
// 型にパス・ポート・pid・鍵・資格情報・GPU の番号を持たせない。
import type { AiInstallOp, AiInstallProgress, AiJob, AiMethod, AiNoticeReason, AiReason, TierSetting } from '../../../shared/ai-api.ts';

export type { TierSetting };

/** 実装の種類。足すときは provider-registry.ts の PROVIDERS と settings-store.ts の受ける値にも足す(§15.17.5)。 */
export type ProviderKind = 'local';

/** 要求の種類。足すときはこの列挙と payload の共用体と結果の value に足し、既存の種類の形を変えない(機能設計 §14.16.6)。 */
export const REQUEST_KINDS = ['segment', 'translate'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/** 失敗の種別。最後の 3 つは remote だけが返す(local は返さない)。 */
export const FAILURE_KINDS = ['cancelled', 'unavailable', 'badResponse', 'resource', 'authRequired', 'rateLimited', 'quotaExceeded'] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

/** 面の画像 1 枚(RGB 8 ビットの行優先。faceSize × faceSize × 3 バイト)。 */
export interface FaceImage {
  readonly face: number;
  readonly rgb: Uint8Array;
}

export interface SegmentPayload {
  readonly method: AiMethod;
  readonly text: string;
  readonly threshold: number;
  readonly faceSize: number;
  readonly faces: readonly FaceImage[];
}

export interface TranslatePayload {
  readonly text: string;
}

/** requestId は crypto.randomUUID() の小文字の UUID。同じ requestId の投入は冪等。 */
export type JobRequest =
  | { readonly requestId: string; readonly kind: 'segment'; readonly tier: number; readonly payload: SegmentPayload }
  | { readonly requestId: string; readonly kind: 'translate'; readonly tier: number; readonly payload: TranslatePayload };

export interface ModelInfo {
  readonly id: string;
  readonly revision: string;
  readonly licenseName: string;
}

export interface ProviderLimits {
  readonly faceSizeMax: number;
  readonly facesPerJobMax: number;
  readonly wordMax: number;
  readonly sentenceMax: number;
}

/** 担い手の表示。local は形と GPU の名前とメモリ(freeMiB は調べのときの実際の空き)。 */
export interface ProviderPlace {
  readonly form: 'native' | 'wsl' | null;
  readonly gpu: { readonly name: string; readonly totalMiB: number; readonly freeMiB: number } | null;
}

export interface Capabilities {
  readonly available: boolean;
  /** 判定の理由のコード(詳細設計 §15.9.2 の判定)。 */
  readonly reasons: readonly AiReason[];
  readonly requestKinds: readonly RequestKind[];
  readonly methods: readonly AiMethod[];
  /** 選べる段。 */
  readonly tiers: readonly number[];
  readonly autoTier: number | null;
  /** 使う段(選べなければ null)。 */
  readonly tier: number | null;
  /** 保存した段を自動へ戻した理由(重なれば全部)。戻していなければ空。 */
  readonly tierFallback: readonly AiReason[];
  readonly models: readonly ModelInfo[];
  readonly precision: string | null;
  readonly limits: ProviderLimits;
  /** 知らせ(使えるが注意の要るもの。local は SAM が遅い GPU の samSlow。詳細設計 §15.5.5)。 */
  readonly notices: readonly AiNoticeReason[];
  /** BCP 47 の言語の列。'*' は問わない。 */
  readonly languages: { readonly word: readonly string[]; readonly sentence: readonly string[]; readonly translateFrom: readonly string[] };
  readonly place: ProviderPlace;
}

export type ProviderStateName = 'unavailable' | 'stopped' | 'preparing' | 'idle' | 'busy' | 'stopping' | 'failed';
export type PreparingStage = 'starting' | 'verifying' | 'loading' | 'connecting';

/** stage は preparing のときだけ持つ。 */
export interface ProviderState {
  readonly state: ProviderStateName;
  readonly stage?: PreparingStage;
}

export type JobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface JobEvent {
  readonly jobId: string;
  readonly state: JobState;
  readonly done: number;
  readonly total: number;
}

export type JobStatus = Omit<JobEvent, 'jobId'> | { readonly state: 'unknown' };

export type FaceStatus = 'ok' | 'badFormat' | 'timeout' | 'modelFailed';

/** 物 1 つ。box は文の指示の箱(0〜1000 の正規化)、mask は面の 1 ビットの格子(行優先・上位ビットが先。faceSize² / 8 バイト)。 */
export interface SegmentObject {
  readonly score: number;
  readonly box?: readonly [number, number, number, number];
  readonly mask: Uint8Array;
}

export interface FaceResult {
  readonly face: number;
  readonly status: FaceStatus;
  readonly objects: readonly SegmentObject[];
  readonly boxesInvalid: number;
  readonly boxesOverLimit: number;
}

export interface SegmentValue {
  readonly faces: readonly FaceResult[];
  readonly tier: number;
  readonly precision: string;
  readonly models: readonly ModelInfo[];
}

export type JobResult =
  | { readonly ok: true; readonly kind: 'segment'; readonly value: SegmentValue }
  | { readonly ok: true; readonly kind: 'translate'; readonly value: { readonly phrase: string } }
  | { readonly ok: false; readonly failure: FailureKind; readonly reason?: AiReason; readonly retryAfterMs?: number };

export type RestReason = 'idle' | 'quit' | 'tierChange' | 'recordReload';

export interface InferenceProvider {
  readonly kind: ProviderKind;
  capabilities(preferredTier: TierSetting): Promise<Capabilities>;
  state(): ProviderState;
  /** 解除の関数を返す。 */
  onState(listener: (state: ProviderState) => void): () => void;
  /** 同じ requestId には同じ jobId を返し、2 つ目のジョブを作らない。 */
  submit(request: JobRequest): Promise<{ readonly jobId: string }>;
  onJob(listener: (event: JobEvent) => void): () => void;
  /** 知らない ID は {state: 'unknown'}。 */
  status(jobId: string): Promise<JobStatus>;
  /** 受けた時点で解ける(担い手の止まりを待たない)。 */
  cancel(jobId: string): Promise<void>;
  /** 済み・失敗のジョブにだけ使う。受け取ったら控えを消す。 */
  result(jobId: string): Promise<JobResult>;
  rest(reason: RestReason): Promise<void>;
}

/** 導入の管理の値(AiStatus の installed・version・tokenSaved・job)。 */
export interface AdminInfo {
  readonly installed: boolean;
  readonly version: string | null;
  readonly tokenSaved: boolean;
  readonly job: AiJob | null;
}

/** local の導入と token の管理(§15.17.3)。remote の実装は持たない(ai:install 系は unsupported)。 */
export interface LocalAdmin {
  info(): AdminInfo;
  /** 値が変わったとき(記録の書き換え・ジョブの開始と終わり・token の保存と消去)。 */
  onChanged(listener: () => void): () => void;
  onProgress(listener: (progress: AiInstallProgress) => void): () => void;
  /** 導入・更新では OS のファイルの選択を出す。選択を取りやめたら aborted の失敗を投げる。 */
  install(op: AiInstallOp): Promise<void>;
  consent(modelIds: readonly string[], agreed: boolean): Promise<void>;
  cancelInstall(): Promise<void>;
  tokenSet(token: string): Promise<void>;
  tokenClear(): Promise<void>;
  /** 未完の片付け(詳細設計 §15.5.4)。設定の画面の初回の ai:status とアプリの起動の後に呼ぶ。 */
  cleanup(): Promise<void>;
}

export type CheckReason = 'requestKind' | 'method' | 'faceSize' | 'faceCount' | 'textLength';

/** 能力に対する要求の確かめ(§15.17.2)。通れば null。AiService は投入の前にこれを通す。 */
export function checkRequest(capabilities: Pick<Capabilities, 'requestKinds' | 'methods' | 'limits'>, request: JobRequest): CheckReason | null {
  if (!capabilities.requestKinds.includes(request.kind)) return 'requestKind';
  const { limits } = capabilities;
  if (request.kind === 'translate') return [...request.payload.text].length > limits.wordMax ? 'textLength' : null;
  const p = request.payload;
  if (!capabilities.methods.includes(p.method)) return 'method';
  if (p.faceSize > limits.faceSizeMax) return 'faceSize';
  if (p.faces.length > limits.facesPerJobMax) return 'faceCount';
  const max = p.method === 'word' ? limits.wordMax : limits.sentenceMax;
  if ([...p.text].length > max) return 'textLength';
  return null;
}
