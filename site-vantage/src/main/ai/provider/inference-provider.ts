// 推論の口の型(詳細設計 §15.17.2、機能設計 §14.16)。アプリの側(AiService・パノラマ・写し・保存・renderer)はこの型だけに依り、
// local の部品(推論の部品の起動・HTTP・導入)を import しない。実装を持たない(checkRequest の純関数だけ)。
// 型にパス・ポート・pid・鍵・資格情報・GPU の番号を持たせない。
import type { AiInstallOp, AiInstallProgress, AiJob, AiMethod, AiNoticeReason, AiReason, TierSetting } from '../../../shared/ai-api.ts';
import type { MeshReason, MeshVariant } from '../../../shared/mesh-api.ts';

export type { TierSetting };

/** 実装の種類。足すときは provider-registry.ts の PROVIDERS と settings-store.ts の受ける値にも足す(§15.17.5)。 */
export type ProviderKind = 'local';

/** 要求の種類。足すときはこの列挙と payload の共用体と結果の value に足し、既存の種類の形を変えない(機能設計 §14.16.6)。 */
export const REQUEST_KINDS = ['segment', 'translate', 'meshBuild', 'panoDepth', 'meshCompare', 'meshLod'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/** 通り道(詳細設計 §17.3.3・§19.3.3)。meshBuild・meshLod が cpu。 */
export type Lane = 'gpu' | 'cpu';
export const LANES: readonly Lane[] = ['gpu', 'cpu'];

/** 要求の通り道(プレートの読み取りの設計の形。site-vantage-plate ブランチで設計中)。 */
export function laneOf(request: { readonly kind: RequestKind }): Lane {
  return request.kind === 'meshBuild' || request.kind === 'meshLod' ? 'cpu' : 'gpu';
}

/** 入力を分けて送る種類(submit を使わず openInput で送る。§17.3.3・§19.3.3)。 */
export type InputKind = 'meshBuild' | 'meshLod';
export const isInputKind = (kind: RequestKind): kind is InputKind => kind === 'meshBuild' || kind === 'meshLod';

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

/** 深度推定の入力(パノラマの向きの正距円筒、行優先の RGB。§17.3.3)。 */
export interface PanoDepthPayload {
  readonly rgb: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** 見比べの指摘の入力(写真の面と描画の面の RGB の組)。 */
export interface MeshComparePayload {
  readonly faceSize: number;
  readonly faces: readonly { readonly face: number; readonly photo: Uint8Array; readonly render: Uint8Array }[];
}

/** requestId は crypto.randomUUID() の小文字の UUID。同じ requestId の投入は冪等。meshBuild は submit を使わず openInput で送る(§17.3.3)。 */
export type JobRequest =
  | { readonly requestId: string; readonly kind: 'segment'; readonly tier: number; readonly payload: SegmentPayload }
  | { readonly requestId: string; readonly kind: 'translate'; readonly tier: number; readonly payload: TranslatePayload }
  | { readonly requestId: string; readonly kind: 'panoDepth'; readonly tier: number; readonly payload: PanoDepthPayload }
  | { readonly requestId: string; readonly kind: 'meshCompare'; readonly tier: number; readonly payload: MeshComparePayload };

/** 入力を分けて送るジョブを開く要求(§17.3.3・§19.3.3)。header は MeshHeader か meshLod の見出し(JSON の値)。 */
export type InputOpenRequest =
  | { readonly requestId: string; readonly kind: 'meshBuild'; readonly header: MeshBuildHeader; readonly totalBytes: number }
  | { readonly requestId: string; readonly kind: 'meshLod'; readonly header: MeshLodHeader; readonly totalBytes: number };

/** 入力を閉じる(塊の数・全体の大きさ・全体の SHA-256 の 16 進)。 */
export interface InputClose {
  readonly parts: number;
  readonly totalBytes: number;
  readonly sha256: string;
}

/** meshBuild の見出しのうち checkRequest が見る部分(全体の形は mesh-input.ts の MeshHeader)。 */
export interface MeshBuildHeader {
  readonly points: { readonly count: number };
  readonly panoramas: readonly unknown[];
  readonly [key: string]: unknown;
}

/** meshLod の見出し(§19.3.3)。塊は vertices(float32 × 3、L)・colors(u8 × 3、4 の倍数へ 0 で詰める)・faces(u32 × 3)の順。 */
export interface MeshLodHeader {
  readonly version: 1;
  readonly box: { readonly center: readonly [number, number, number]; readonly half: readonly [number, number, number] };
  readonly lod: { readonly ratios: readonly number[] };
  readonly threads: number;
  readonly blobs: readonly { readonly name: string; readonly offset: number; readonly length: number }[];
  readonly [key: string]: unknown;
}

/** meshLod の上限(§19.3.3)。 */
export interface MeshLodLimits {
  readonly inputBytesMax: number;
  readonly facesMax: number;
}

export interface ModelInfo {
  readonly id: string;
  readonly revision: string;
  readonly licenseName: string;
}

/** meshBuild の上限(§17.3.3)。 */
export interface MeshBuildLimits {
  readonly inputBytesMax: number;
  readonly pointsMax: number;
  readonly panoramasMax: number;
  readonly concurrentMax: number;
}

export interface ProviderLimits {
  readonly faceSizeMax: number;
  readonly facesPerJobMax: number;
  readonly wordMax: number;
  readonly sentenceMax: number;
  /** meshBuild が無ければ null。省くのは meshBuild を持たない今までの実装(null と同じ)。 */
  readonly meshBuild?: MeshBuildLimits | null;
  /** meshLod が無ければ null。省くのは meshLod を持たない今までの実装(null と同じ。§19.3.3)。 */
  readonly meshLod?: MeshLodLimits | null;
  /** 推論の部品の作業の置き場の空き(調べの時点のバイト数)。分からなければ省く。 */
  readonly workFreeBytes?: number;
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
  /** 導入の記録の形(CPU のみの形は cpu。記録に無ければ gpu。§17.7.12)。省けば gpu。 */
  readonly variant?: MeshVariant;
  /** panoDepth を入れなかった理由(調べから。§17.3.2)。入れたか分からなければ省く。 */
  readonly depthReason?: 'noGpu' | 'noDepthModel' | 'gpuMemory' | null;
  /** 通り道ごとに同時に投入してよい数(省けば gpu 1・cpu 1)。 */
  readonly lanes?: Readonly<Record<Lane, number>>;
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
  /** 段の名前(meshBuild の進み。§17.3.3)。 */
  readonly stage?: string;
  /** 段の中の進み(0〜1)。 */
  readonly ratio?: number;
  /** 今のパノラマの番号。 */
  readonly detail?: number;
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

/** 深度推定の結果(depth は float32 × width × height、m)。 */
export interface PanoDepthValue {
  readonly status: FaceStatus;
  readonly depth: Float32Array | null;
  readonly model: string;
  readonly precision: string;
}

/** 見比べの指摘の結果。box は面の 0〜1000、dropped は読めずに捨てた項目の数。 */
export interface MeshCompareValue {
  readonly faces: readonly {
    readonly face: number;
    readonly status: FaceStatus;
    readonly items: readonly { readonly box: readonly number[]; readonly text: string }[];
    readonly dropped: number;
  }[];
  readonly model: string;
  readonly tier: number;
}

/** meshBuild の結果の控え(中身は resultPart で順に受ける)。 */
export interface InputResultValue {
  readonly parts: number;
  readonly totalBytes: number;
  readonly sha256: string;
}

/** reason は失敗の理由のコード(meshBuild は資源の gpuMemory・memory・disk、時間切れ timeout・失敗 buildFailed も。§17.3.3)。 */
export type JobResult =
  | { readonly ok: true; readonly kind: 'segment'; readonly value: SegmentValue }
  | { readonly ok: true; readonly kind: 'translate'; readonly value: { readonly phrase: string } }
  | { readonly ok: true; readonly kind: 'panoDepth'; readonly value: PanoDepthValue }
  | { readonly ok: true; readonly kind: 'meshCompare'; readonly value: MeshCompareValue }
  | { readonly ok: true; readonly kind: 'meshBuild'; readonly value: InputResultValue }
  | { readonly ok: true; readonly kind: 'meshLod'; readonly value: InputResultValue }
  | { readonly ok: false; readonly failure: FailureKind; readonly reason?: AiReason | MeshReason; readonly retryAfterMs?: number };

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
  /** 済み・失敗のジョブにだけ使う。受け取ったら控えを消す(meshBuild は最後の塊を受けたら消す)。 */
  result(jobId: string): Promise<JobResult>;
  rest(reason: RestReason): Promise<void>;
  /** 入力を分けて送るジョブを開く。同じ requestId には同じ jobId を返す。この時点では処理を始めない(§17.3.3)。 */
  openInput(request: InputOpenRequest): Promise<{ readonly jobId: string }>;
  /** 塊を 1 つ送る(32 MiB 以下)。番号の順に送り、同じ番号の送り直しは捨てられる。失敗は投げる。 */
  sendInputPart(jobId: string, seq: number, bytes: Uint8Array): Promise<void>;
  /** 閉じて処理を始めさせる。大きさとハッシュが合わなければ失敗(投げる)。 */
  closeInput(jobId: string, close: InputClose): Promise<void>;
  /** 済んだ meshBuild の結果の塊 seq(0 から)。 */
  resultPart(jobId: string, seq: number): Promise<Uint8Array>;
}

/** 導入の管理の値(AiStatus の installed・version・tokenSaved・job)。 */
export interface AdminInfo {
  readonly installed: boolean;
  readonly version: string | null;
  readonly tokenSaved: boolean;
  readonly job: AiJob | null;
  /** 今の版の導入の記録の形(記録に無ければ gpu。§17.7.12)。省けば gpu。 */
  readonly variant?: MeshVariant;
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

export type CheckReason = 'requestKind' | 'method' | 'faceSize' | 'faceCount' | 'textLength' | 'meshInput' | 'depthSize';

/** 深度推定の入力の大きさ(§17.3.3)。 */
export const PANO_DEPTH_SIZE = { width: 2048, height: 1024 } as const;
/** 見比べの面の大きさ。 */
export const MESH_COMPARE_FACE_SIZE = 1008;
export const MESH_COMPARE_FACES_MAX = 6;

/**
 * 能力に対する要求の確かめ(§15.17.2・§17.3.3)。通れば null。AiService・MeshService は投入の前にこれを通す。
 * meshBuild は submit で送らないので requestKind で拒み、openInput の見出しは checkInputOpen で確かめる。
 */
export function checkRequest(capabilities: Pick<Capabilities, 'requestKinds' | 'methods' | 'limits'>, request: JobRequest | { readonly kind: InputKind }): CheckReason | null {
  if (!('payload' in request)) return 'requestKind';
  if (!capabilities.requestKinds.includes(request.kind)) return 'requestKind';
  const { limits } = capabilities;
  if (request.kind === 'translate') return [...request.payload.text].length > limits.wordMax ? 'textLength' : null;
  if (request.kind === 'panoDepth') {
    const p = request.payload;
    return p.width !== PANO_DEPTH_SIZE.width || p.height !== PANO_DEPTH_SIZE.height || p.rgb.byteLength !== p.width * p.height * 3 ? 'depthSize' : null;
  }
  if (request.kind === 'meshCompare') {
    const p = request.payload;
    if (p.faces.length > MESH_COMPARE_FACES_MAX) return 'faceCount';
    const bytes = MESH_COMPARE_FACE_SIZE * MESH_COMPARE_FACE_SIZE * 3;
    if (p.faceSize !== MESH_COMPARE_FACE_SIZE || p.faces.some((f) => f.photo.byteLength !== bytes || f.render.byteLength !== bytes)) return 'faceSize';
    return null;
  }
  const p = request.payload;
  if (!capabilities.methods.includes(p.method)) return 'method';
  if (p.faceSize > limits.faceSizeMax) return 'faceSize';
  if (p.faces.length > limits.facesPerJobMax) return 'faceCount';
  const max = p.method === 'word' ? limits.wordMax : limits.sentenceMax;
  if ([...p.text].length > max) return 'textLength';
  return null;
}

/**
 * openInput の確かめ(§17.3.3・§19.3.3)。種類が能力に無い・上限が null なら requestKind、meshBuild の点の数・パノラマの数・入力の大きさ、
 * meshLod の面の数(faces の塊の長さ ÷ 12)・入力の大きさが上限を超えれば meshInput。
 */
export function checkInputOpen(capabilities: Pick<Capabilities, 'requestKinds' | 'limits'>, request: InputOpenRequest): CheckReason | null {
  if (request.kind === 'meshLod') {
    const l = capabilities.limits.meshLod ?? null;
    if (!capabilities.requestKinds.includes('meshLod') || l === null) return 'requestKind';
    const faces = (request.header.blobs.find((b) => b.name === 'faces')?.length ?? 0) / 12;
    return faces > l.facesMax || request.totalBytes > l.inputBytesMax ? 'meshInput' : null;
  }
  const m = capabilities.limits.meshBuild ?? null;
  if (request.kind !== 'meshBuild' || !capabilities.requestKinds.includes('meshBuild') || m === null) return 'requestKind';
  if (request.header.points.count > m.pointsMax || request.header.panoramas.length > m.panoramasMax || request.totalBytes > m.inputBytesMax) return 'meshInput';
  return null;
}

/**
 * 入力の操作(openInput・sendInputPart・closeInput・resultPart)の失敗。種別と理由のコードだけを持ち、原文を載せない(§17.3.3)。
 * cancelled は取り消し済み・知らないジョブ、unavailable は推論の部品に届かない(reason は inferenceDown・timeout など)、
 * badResponse は応答の不正、resource は資源の不足(reason は gpuMemory・memory・disk)。
 */
export class InputError extends Error {
  readonly failure: FailureKind;
  readonly reason: AiReason | MeshReason | undefined;
  constructor(failure: FailureKind, reason?: AiReason | MeshReason) {
    super(failure);
    this.name = 'InputError';
    this.failure = failure;
    this.reason = reason;
  }
}
