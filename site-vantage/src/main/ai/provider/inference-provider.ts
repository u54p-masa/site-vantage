// 推論の口の型(詳細設計 §15.17.2・§16.4.1、機能設計 §14.16・§15.9)。アプリの側(AiService・パノラマ・写し・保存・renderer)はこの型だけに依り、
// local の部品(推論の部品の起動・HTTP・導入)を import しない。実装を持たない(checkRequest の純関数だけ)。
// 型にパス・ポート・pid・鍵・資格情報・GPU の番号を持たせない。
import type { AiInstallOp, AiInstallProgress, AiInstallSource, AiJob, AiMethod, AiNoticeReason, AiReason, TierSetting } from '../../../shared/ai-api.ts';
import type { MeshReason, MeshVariant } from '../../../shared/mesh-api.ts';
import type { ArrowKind, PlateStopReason, Reader } from '../../../shared/plate-api.ts';
import type { DirectionKind, Script } from '../../../shared/plate-group.ts';

export type { TierSetting };

/** 実装の種類。足すときは provider-registry.ts の PROVIDERS と settings-store.ts の受ける値にも足す(§15.17.5)。 */
export type ProviderKind = 'local';

/** 要求の種類。足すときはこの列挙と payload の共用体と結果の value に足し、既存の種類の形を変えない(機能設計 §14.16.6)。 */
// plateDetect・readText はプレートの読み取り(詳細設計 §16.4.1)、meshBuild・panoDepth・meshCompare はメッシュ化(§17.3.3)、meshLod はタイル化メッシュ(§19.3.3)、
// bimFit・ifcExport・glbExport は部材の当てはめ(§18.3.3)、bimObjects は部材の残りの点群のオブジェクト化(§20.3.3)。
export const REQUEST_KINDS = ['segment', 'translate', 'plateDetect', 'readText', 'meshBuild', 'panoDepth', 'meshCompare', 'meshLod', 'bimFit', 'ifcExport', 'glbExport', 'bimObjects'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/** 通り道(§16.4.1・§16.4.2・§17.3.3)。通り道ごとに Capabilities.lanes の数まで同時に投入してよい。 */
export type Lane = 'gpu' | 'cpu';
export const LANES: readonly Lane[] = ['gpu', 'cpu'];

/** CPU だけで動く種類(§17.3.3・§18.3.3)。 */
const CPU_KINDS: ReadonlySet<RequestKind> = new Set(['meshBuild', 'meshLod', 'bimFit', 'ifcExport', 'glbExport', 'bimObjects']);

/** readText の ocr と meshBuild・meshLod・bimFit・ifcExport・glbExport は cpu、plateDetect・segment・translate・readText の vlm・panoDepth・meshCompare は gpu(§16.4.1・§17.3.3・§18.3.3)。 */
export function laneOf(request: JobRequest | { readonly kind: Exclude<RequestKind, 'readText'> }): Lane {
  if (request.kind === 'readText') return request.payload.reader === 'ocr' ? 'cpu' : 'gpu';
  return CPU_KINDS.has(request.kind) ? 'cpu' : 'gpu';
}

/** 段とモデルを使わず tier を持たない種類(§18.3.3)。 */
export type TierlessKind = 'ifcExport' | 'glbExport';

/** 入力を分けて送る種類(submit を使わず openInput で送る。§17.3.3・§19.3.3)。 */
export type InputKind = 'meshBuild' | 'meshLod' | 'bimFit' | 'bimObjects';
export const isInputKind = (kind: RequestKind): kind is InputKind => kind === 'meshBuild' || kind === 'meshLod' || kind === 'bimFit' || kind === 'bimObjects';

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

/** plateDetect の探すグループ 1 つ(§16.4.1)。prompt は Qwen3-VL への探す指示、samWord は SAM 3.1 の語。 */
export interface PlateDetectGroup {
  readonly id: string;
  readonly prompt: string;
  readonly samWord: string;
}

/** プレートを探す(§16.4.1)。face は 6 面の 0〜5 か細かく探す 24 面の 0〜23、groups は 1〜8 個。 */
export interface PlateDetectPayload {
  readonly faceSize: number;
  readonly faces: readonly FaceImage[];
  readonly groups: readonly PlateDetectGroup[];
  readonly threshold: number;
}

/** 文字を読む(§16.4.1)。rgb は width × height × 3 バイトの切り出し。items・hint・direction は vlm だけ。 */
export interface ReadTextPayload {
  readonly reader: Reader;
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
  readonly script: Script;
  readonly vertical: boolean;
  /** 読む項目のキーと名前。 */
  readonly items?: readonly { readonly key: string; readonly name: string }[];
  /** 読み方のヒント(グループの hint.text)。 */
  readonly hint?: string;
  /** 向きの読み方。 */
  readonly direction?: DirectionKind;
}

/** requestId は crypto.randomUUID() の小文字の UUID。同じ requestId の投入は冪等。meshBuild・meshLod は submit を使わず openInput で送る(§17.3.3)。 */
export type JobRequest =
  | { readonly requestId: string; readonly kind: 'segment'; readonly tier: number; readonly payload: SegmentPayload }
  | { readonly requestId: string; readonly kind: 'translate'; readonly tier: number; readonly payload: TranslatePayload }
  | { readonly requestId: string; readonly kind: 'plateDetect'; readonly tier: number; readonly payload: PlateDetectPayload }
  | { readonly requestId: string; readonly kind: 'readText'; readonly tier: number; readonly payload: ReadTextPayload }
  | { readonly requestId: string; readonly kind: 'panoDepth'; readonly tier: number; readonly payload: PanoDepthPayload }
  | { readonly requestId: string; readonly kind: 'meshCompare'; readonly tier: number; readonly payload: MeshComparePayload }
  | { readonly requestId: string; readonly kind: 'ifcExport'; readonly payload: IfcExportPayload }
  | { readonly requestId: string; readonly kind: 'glbExport'; readonly payload: GlbExportPayload };

/** 書き出しの部材(サイト座標。§18.3.3)。storeyKey は ifcExport だけ。 */
export interface ExportMember {
  readonly id: string;
  readonly kind: 'wall' | 'floor' | 'ceiling' | 'column' | 'pipe';
  readonly params: unknown;
  readonly state: string;
  readonly confidence: number;
  readonly defaultThickness: boolean;
  readonly external: { readonly plateRecordId: string | null; readonly equipmentKey: string | null; readonly poiId: string | null };
  readonly storeyKey?: string;
}

/** 書き出しのオブジェクト(§20.3.3)。box の中心はサイト座標、glb は記録に属するファイルの GLB の Base64。storeyKey・state などは ifcExport だけ。 */
export interface ExportObject {
  readonly id: string;
  readonly name: string;
  readonly box: { readonly center: readonly [number, number, number]; readonly size: readonly [number, number, number]; readonly yaw: number };
  readonly glb: string;
  readonly state?: string;
  readonly confidence?: number;
  readonly points?: number;
  readonly touching?: readonly string[];
  readonly labelName?: string | null;
  readonly external?: { readonly plateRecordId: string | null; readonly equipmentKey: string | null; readonly poiId: string | null };
  readonly storeyKey?: string;
}

/** IFC の書き出し(§18.3.3・§20.3.3)。guids は要素の鍵 → UUID、names は部材の ID → 表示名。 */
export interface IfcExportPayload {
  readonly members: readonly ExportMember[];
  readonly objects: readonly ExportObject[];
  readonly storeys: readonly { readonly key: string; readonly building: string; readonly name: string; readonly elevation: number }[];
  readonly siteName: string;
  readonly guids: Readonly<Record<string, string>>;
  readonly names: Readonly<Record<string, string>>;
}

/** GLB の書き出し(§18.3.3)。colors は種類 → #rrggbb。 */
export interface GlbExportPayload {
  readonly members: readonly ExportMember[];
  readonly objects: readonly ExportObject[];
  readonly names: Readonly<Record<string, string>>;
  readonly colors: Readonly<Record<string, string>>;
}

/** 入力を分けて送るジョブを開く要求(§17.3.3・§19.3.3)。header は MeshHeader か meshLod の見出し(JSON の値)。 */
export type InputOpenRequest =
  | { readonly requestId: string; readonly kind: 'meshBuild'; readonly header: MeshBuildHeader; readonly totalBytes: number }
  | { readonly requestId: string; readonly kind: 'meshLod'; readonly header: MeshLodHeader; readonly totalBytes: number }
  | { readonly requestId: string; readonly kind: 'bimFit'; readonly header: BimFitHeader; readonly totalBytes: number }
  | { readonly requestId: string; readonly kind: 'bimObjects'; readonly header: BimObjectsHeader; readonly totalBytes: number };

/** bimFit の見出し(§18.3.3)。座標は origin からの相対。塊は positions(float32 × 3、L)・kinds(u8、4 の倍数へ 0 で詰める)の順。 */
export interface BimFitHeader {
  readonly version: 1;
  readonly origin: readonly [number, number, number];
  readonly range: { readonly center: readonly [number, number, number]; readonly size: readonly [number, number, number]; readonly yaw: number };
  readonly labelKinds: readonly string[];
  readonly conditions: Readonly<Record<string, number>>;
  readonly panoramas: readonly { readonly imageId: number; readonly position: readonly [number, number, number] }[];
  readonly threads: number;
  readonly points: { readonly count: number; readonly format: 1 };
  readonly blobs: readonly { readonly name: string; readonly offset: number; readonly length: number }[];
  readonly [key: string]: unknown;
}

/** bimFit の上限(§18.3.3・§18.9)。 */
export const BIM_FIT_LIMITS = { pointsMax: 30_000_000, panoramasMax: 10_000, exportMembersMax: 10_000 } as const;

/** 部材の当てはめの部材の写し(固めた部材。座標は origin からの相対。§20.3.3)。 */
export interface BimObjectsHeaderMember {
  readonly id: string;
  readonly kind: 'wall' | 'floor' | 'ceiling' | 'column' | 'pipe';
  readonly params: unknown;
  readonly defaultThickness: boolean;
}

/** オブジェクトの外接箱(中心は origin からの相対。§20.2.1)。 */
export interface BimObjectsHeaderBox {
  readonly center: readonly [number, number, number];
  readonly size: readonly [number, number, number];
  readonly yaw: number;
}

/**
 * bimObjects の見出し(§20.3.3)。座標はすべて origin からの相対。range は run だけ、targets は join・split(blob は対象の GLB の塊の名前 glb-<n>)、
 * plane は split だけ。塊は positions(float32 × 3)・colors(u8 × 3)・labels(u8)・対象ごとの glb-<n> の順で、u8 の塊と GLB は 4 の倍数へ 0 で詰める(§20.3.4)。
 */
export interface BimObjectsHeader {
  readonly version: 1;
  readonly origin: readonly [number, number, number];
  readonly mode: 'run' | 'join' | 'split';
  readonly range?: { readonly center: readonly [number, number, number]; readonly size: readonly [number, number, number]; readonly yaw: number };
  readonly targets?: readonly { readonly id: string; readonly box: BimObjectsHeaderBox; readonly blob: string }[];
  readonly plane?: { readonly point: readonly [number, number, number]; readonly normal: readonly [number, number, number] };
  readonly members: readonly BimObjectsHeaderMember[];
  readonly labels: readonly { readonly no: number; readonly name: string }[];
  readonly conditions: Readonly<Record<string, number>>;
  readonly panoramas: readonly { readonly position: readonly [number, number, number] }[];
  readonly threads: number;
  readonly points: { readonly count: number; readonly format: 2 };
  readonly blobs: readonly { readonly name: string; readonly offset: number; readonly length: number }[];
  readonly [key: string]: unknown;
}

/** bimObjects の上限(§20.3.3)。 */
export const BIM_OBJECTS_LIMITS = { pointsMax: 30_000_000, membersMax: 10_000, labelsMax: 255, joinMin: 2, joinMax: 20 } as const;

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
  /** readText の切り出しの長辺の上限(px。§16.4.1)。 */
  readonly readTextLongSideMax: number;
}

/** OCR の部品の状態(local の表示と理由のため。§16.9.1)。installed は導入の記録に在る、ok は調べが通った。 */
export interface OcrInfo {
  readonly installed: boolean;
  readonly ok: boolean;
  readonly version: string | null;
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
  /** readText の使える読み手(§16.4.1)。 */
  readonly readers: readonly Reader[];
  /** 通り道ごとに同時に投入してよい数(§16.4.1)。 */
  readonly lanes: { readonly gpu: number; readonly cpu: number };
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
  /** OCR の部品の状態。持たない実装では readers に ocr があるかで決める。 */
  readonly ocr?: OcrInfo;
  /** PC のメモリの総量(MiB。調べから。部材の当てはめの cpuFormUnusable の判定。詳細設計 §18.3.2)。分からなければ省く。 */
  readonly ramMiB?: number;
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

/** プレート 1 つ(§16.4.1)。box は 0〜1000 の正規化、groups は候補と確からしさ、mask は面の 1 ビットの格子(SegmentObject と同じ形)。 */
export interface PlateBox {
  readonly box: readonly [number, number, number, number];
  readonly groups: readonly { readonly id: string; readonly score: number }[];
  readonly mask: Uint8Array;
}

export interface PlateFaceResult {
  readonly face: number;
  readonly status: FaceStatus;
  readonly plates: readonly PlateBox[];
  readonly boxesInvalid: number;
  readonly boxesOverLimit: number;
}

export interface PlateDetectValue {
  readonly faces: readonly PlateFaceResult[];
  readonly tier: number;
  readonly precision: string;
  readonly models: readonly ModelInfo[];
}

export interface ReadTextVlm {
  readonly readable: boolean;
  readonly lines: readonly string[];
  readonly items: Readonly<Record<string, string>>;
  readonly arrow: { readonly kind: ArrowKind; readonly angleDeg?: number };
}

export interface ReadTextOcrLine {
  readonly text: string;
  readonly score: number;
  /** 4 点(切り出しの画素)。 */
  readonly poly: readonly (readonly [number, number])[];
  readonly vertical: boolean;
}

/** 文字を読んだ結果(§16.4.1)。status の失敗は飛ばさずにその読み手の失敗として返す。vlm・ocr は status が ok のときその読み手の側だけ持つ。 */
export interface ReadTextValue {
  readonly status: FaceStatus;
  /** 読んだモデル。main の時間切れ・推論の部品のモデルの失敗で応答が無ければ null。 */
  readonly model: { readonly id: string; readonly revision: string } | null;
  readonly vlm?: ReadTextVlm;
  readonly ocr?: { readonly lines: readonly ReadTextOcrLine[] };
}

/** 失敗の理由は §15.9.2 のコードと、プレートの読み取りの止めるコード(ocrStartFailed。§16.9.2)と、メッシュ化の理由のコード(meshBuild は資源の gpuMemory・memory・disk、時間切れ timeout・失敗 buildFailed も。§17.3.3)。 */
export type JobFailureReason = AiReason | PlateStopReason | MeshReason;

export type JobResult =
  | { readonly ok: true; readonly kind: 'segment'; readonly value: SegmentValue }
  | { readonly ok: true; readonly kind: 'translate'; readonly value: { readonly phrase: string } }
  | { readonly ok: true; readonly kind: 'plateDetect'; readonly value: PlateDetectValue }
  | { readonly ok: true; readonly kind: 'readText'; readonly value: ReadTextValue }
  | { readonly ok: true; readonly kind: 'panoDepth'; readonly value: PanoDepthValue }
  | { readonly ok: true; readonly kind: 'meshCompare'; readonly value: MeshCompareValue }
  | { readonly ok: true; readonly kind: 'meshBuild'; readonly value: InputResultValue }
  | { readonly ok: true; readonly kind: 'meshLod'; readonly value: InputResultValue }
  | { readonly ok: true; readonly kind: 'bimFit'; readonly value: InputResultValue }
  | { readonly ok: true; readonly kind: 'bimObjects'; readonly value: InputResultValue }
  | { readonly ok: true; readonly kind: 'ifcExport'; readonly value: IfcExportValue }
  | { readonly ok: true; readonly kind: 'glbExport'; readonly value: GlbExportValue }
  | { readonly ok: false; readonly failure: FailureKind; readonly reason?: JobFailureReason; readonly retryAfterMs?: number };

/** IFC の書き出しの結果(§18.3.3)。schemaInvalid では bytes が null で invalid に部材の ID。counts は出した要素の種類ごとの数。 */
export interface IfcExportValue {
  readonly status: 'ok' | 'schemaInvalid';
  readonly bytes: Uint8Array | null;
  readonly invalid: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
}

export interface GlbExportValue {
  readonly bytes: Uint8Array;
  readonly count: number;
}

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
  /** exe に同梱の推論の部品の版(無ければ null。§15.5.6)。 */
  readonly bundledVersion: string | null;
}

/** local の導入と token の管理(§15.17.3)。remote の実装は持たない(ai:install 系は unsupported)。 */
export interface LocalAdmin {
  info(): AdminInfo;
  /** 値が変わったとき(記録の書き換え・ジョブの開始と終わり・token の保存と消去)。 */
  onChanged(listener: () => void): () => void;
  onProgress(listener: (progress: AiInstallProgress) => void): () => void;
  /** 導入・更新では、源が file なら OS のファイルの選択を出し(取りやめたら aborted の失敗を投げる)、bundled なら同梱の配布物を使う(§15.5.6)。既定は file。 */
  install(op: AiInstallOp, source?: AiInstallSource): Promise<void>;
  consent(modelIds: readonly string[], agreed: boolean): Promise<void>;
  cancelInstall(): Promise<void>;
  tokenSet(token: string): Promise<void>;
  tokenClear(): Promise<void>;
  /** 未完の片付け(詳細設計 §15.5.4)。設定の画面の初回の ai:status とアプリの起動の後に呼ぶ。 */
  cleanup(): Promise<void>;
  /** 開くべき導入のログのパス(無ければ null。詳細設計 §15.5.8)。省いた実装ではログを開けない。 */
  installLogPath?(): string | null;
}

export type CheckReason = 'requestKind' | 'method' | 'faceSize' | 'faceCount' | 'textLength' | 'reader' | 'imageSize' | 'groupCount' | 'meshInput' | 'depthSize' | 'bimInput' | 'tooLarge';

/** 書き出しの要求の本文の上限(§20.3.3)。 */
export const EXPORT_BODY_MAX_BYTES = 64 * 1024 * 1024;

/** 書き出しの要求の本文({requestId, payload} の JSON)の大きさの見積もり。requestId は 0 として数える。 */
export const exportBodyBytes = (payload: unknown): number => new TextEncoder().encode(JSON.stringify({ requestId: 0, payload })).byteLength;

/** bimObjects の見出しの確かめ(§20.3.3)。形 2・モードごとの range・targets・plane・部材とラベルと点の数の上限。 */
function checkObjectsHeader(h: BimObjectsHeader): boolean {
  if (h.points.format !== 2 || h.points.count > BIM_OBJECTS_LIMITS.pointsMax) return false;
  if (h.members.length > BIM_OBJECTS_LIMITS.membersMax || h.labels.length > BIM_OBJECTS_LIMITS.labelsMax) return false;
  const targets = h.targets?.length ?? 0;
  if (h.mode === 'run') return h.range !== undefined;
  if (h.mode === 'join') return targets >= BIM_OBJECTS_LIMITS.joinMin && targets <= BIM_OBJECTS_LIMITS.joinMax;
  return h.mode === 'split' && targets === 1 && h.plane !== undefined;
}

/** plateDetect の 1 要求のグループの数(§16.4.1)。 */
export const PLATE_DETECT_GROUPS_MAX = 8;
/** 深度推定の入力の大きさ(§17.3.3)。 */
export const PANO_DEPTH_SIZE = { width: 2048, height: 1024 } as const;
/** 見比べの面の大きさ。 */
export const MESH_COMPARE_FACE_SIZE = 1008;
export const MESH_COMPARE_FACES_MAX = 6;

/**
 * 能力に対する要求の確かめ(§15.17.2・§16.4.1・§17.3.3)。通れば null。AiService・PlateService・MeshService は投入の前にこれを通す。
 * readers を渡さない呼び手(プレートの読み取りを知らない試験)では readText を読み手で拒む。
 * meshBuild・meshLod は submit で送らないので requestKind で拒み、openInput の見出しは checkInputOpen で確かめる。
 */
export function checkRequest(capabilities: Pick<Capabilities, 'requestKinds' | 'methods' | 'limits'> & Partial<Pick<Capabilities, 'readers'>>, request: JobRequest | { readonly kind: InputKind }): CheckReason | null {
  if (!('payload' in request)) return 'requestKind';
  if (!capabilities.requestKinds.includes(request.kind)) return 'requestKind';
  // 書き出しの部材の数(§18.3.3)と本文の大きさ(§20.3.3)。
  if (request.kind === 'ifcExport' || request.kind === 'glbExport') {
    if (request.payload.members.length > BIM_FIT_LIMITS.exportMembersMax) return 'bimInput';
    return exportBodyBytes(request.payload) > EXPORT_BODY_MAX_BYTES ? 'tooLarge' : null;
  }
  const { limits } = capabilities;
  if (request.kind === 'translate') return [...request.payload.text].length > limits.wordMax ? 'textLength' : null;
  if (request.kind === 'readText') {
    const r = request.payload;
    if (!(capabilities.readers ?? []).includes(r.reader)) return 'reader';
    return Math.max(r.width, r.height) > limits.readTextLongSideMax ? 'imageSize' : null;
  }
  if (request.kind === 'plateDetect') {
    const d = request.payload;
    if (d.groups.length === 0 || d.groups.length > PLATE_DETECT_GROUPS_MAX) return 'groupCount';
    if (d.faceSize > limits.faceSizeMax) return 'faceSize';
    return d.faces.length > limits.facesPerJobMax ? 'faceCount' : null;
  }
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
 * meshLod の面の数(faces の塊の長さ ÷ 12)・入力の大きさが上限を超えれば meshInput、bimFit の点の数・パノラマの数が上限を超えれば bimInput(§18.3.3)。
 */
export function checkInputOpen(capabilities: Pick<Capabilities, 'requestKinds' | 'limits'>, request: InputOpenRequest): CheckReason | null {
  if (request.kind === 'bimObjects') {
    if (!capabilities.requestKinds.includes('bimObjects')) return 'requestKind';
    return checkObjectsHeader(request.header) ? null : 'bimInput';
  }
  if (request.kind === 'bimFit') {
    if (!capabilities.requestKinds.includes('bimFit')) return 'requestKind';
    return request.header.points.count > BIM_FIT_LIMITS.pointsMax || request.header.panoramas.length > BIM_FIT_LIMITS.panoramasMax ? 'bimInput' : null;
  }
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
  readonly reason: JobFailureReason | undefined;
  constructor(failure: FailureKind, reason?: JobFailureReason) {
    super(failure);
    this.name = 'InputError';
    this.failure = failure;
    this.reason = reason;
  }
}
