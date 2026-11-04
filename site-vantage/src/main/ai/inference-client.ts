// 推論の部品への HTTP の 1 要求(詳細設計 §15.2・§16.4.2)。署名・時刻のずれの補正・応答の署名と形の確かめ・本文の上限・時間切れを持ち、状態は持たない。
// Node の http.request で 127.0.0.1 へ直接、要求ごとの接続(agent: false)で送る。Electron の net と通信専用セッションは通さない(§15.2.4)。
// 失敗は種別だけを返し、鍵・本文・例外の原文を載せない(機能設計 §14.3.5)。
import { type IncomingMessage, request as httpRequest } from 'node:http';
import { FRAMES_CONTENT_TYPE, buildFrames, readFrames } from './frames.ts';
import { randomNonce, signRequest, verifyResponse } from './hmac.ts';

export type InferenceOp =
  | 'hello' | 'health' | 'translate' | 'segment' | 'cancel' | 'shutdown'
  // プレートの読み取り(詳細設計 §16.4.2)。
  | 'plateDetect' | 'readTextVlm' | 'readTextOcr'
  // メッシュ化(詳細設計 §17.3.4)。
  | 'meshOpen' | 'meshPart' | 'meshClose' | 'jobProgress' | 'meshResult' | 'panoDepth' | 'meshCompare'
  // 部材の当てはめの書き出し(詳細設計 §18.3.4。入力の口は meshOpen などの op を使う)。
  | 'bimExport';

/** 時間切れ(§15.2.4・§16.4.2・§17.3.4)。 */
export const OP_TIMEOUT_MS: Readonly<Record<InferenceOp, number>> = {
  hello: 5_000,
  health: 5_000,
  translate: 60_000,
  segment: 300_000,
  plateDetect: 300_000,
  readTextVlm: 60_000,
  readTextOcr: 30_000,
  cancel: 5_000,
  shutdown: 5_000,
  meshOpen: 5_000,
  meshPart: 60_000,
  meshClose: 30_000,
  jobProgress: 5_000,
  meshResult: 60_000,
  panoDepth: 120_000,
  meshCompare: 300_000,
  bimExport: 300_000,
};

/** 大きな応答を返す要求(結果の塊・深度推定の格子・プレートのマスク。§16.4.2)。 */
const LARGE_RESPONSE: ReadonlySet<InferenceOp> = new Set(['segment', 'plateDetect', 'meshResult', 'panoDepth', 'bimExport']);

/** 応答の本文の上限(§15.2.4・§15.12)。 */
export const SEGMENT_RESPONSE_MAX = 64 * 1024 * 1024;
export const OTHER_RESPONSE_MAX = 1024 * 1024;

const HOST = '127.0.0.1';

/** 起動ごとの相手。offsetMs は hello の serverTime から求めた時刻の差(推論の部品の時刻 − main の時刻)。 */
export interface InferenceConnection {
  readonly port: number;
  readonly key: Uint8Array;
  readonly offsetMs: number;
}

/**
 * 失敗の種別。fatal は推論の部品を異常にして止める印(400・409・署名と形の不正。§15.2.2)。
 * response は署名が無い・合わない・本文の上限超え・JSON や形の不正(理由 inferenceResponse)。
 */
export type ClientErrorKind = 'response' | 'timeout' | 'network' | 'aborted' | 'badRequest' | 'busy' | 'loading' | 'gpuMemory' | 'cancelled' | 'modelFailed' | 'memory' | 'disk' | 'ocrStart' | 'tooLarge';

export interface ClientError {
  readonly kind: ClientErrorKind;
  readonly fatal: boolean;
}

export type ClientResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ClientError };

const FATAL: ReadonlySet<ClientErrorKind> = new Set(['response', 'badRequest', 'busy']);
const fail = (kind: ClientErrorKind): { ok: false; error: ClientError } => ({ ok: false, error: { kind, fatal: FATAL.has(kind) } });

export interface ClientOptions {
  /** main の時刻(ミリ秒)。既定は Date.now。 */
  readonly now?: () => number;
  /** 試験で差し替える要求の関数。既定は node:http の request。 */
  readonly request?: typeof httpRequest;
  readonly signal?: AbortSignal;
}

// ---- 値の形 ----

export type InferenceForm = 'native' | 'wsl';

export interface HelloValue {
  readonly apiVersion: number;
  readonly port: number;
  readonly pid: number;
  readonly form: InferenceForm;
  readonly challenge: string;
  readonly serverTime: number;
  /** serverTime − 応答を受けた時の main の時刻。以後の X-SV-Time に足す。 */
  readonly offsetMs: number;
}

export type HealthState = 'loading' | 'idle' | 'busy' | 'failed';
export type ModelPlace = 'gpu' | 'cpu' | 'none';

export interface HealthValue {
  readonly state: HealthState;
  readonly tier: number | null;
  readonly precision: string | null;
  readonly form: InferenceForm;
  readonly models: readonly { readonly id: string; readonly revision: string; readonly place: ModelPlace }[];
  readonly gpuMemoryUsedMiB: number | null;
}

export interface SegmentRequestBody {
  readonly requestId: number;
  readonly method: 'word' | 'sentence';
  readonly text: string;
  readonly threshold: number;
  readonly faceSize: number;
  readonly faces: readonly { readonly face: number; readonly rgb: Uint8Array }[];
}

export type FaceStatusCode = 'ok' | 'badFormat' | 'timeout' | 'modelFailed';

export interface SegmentFace {
  readonly face: number;
  readonly status: FaceStatusCode;
  readonly objects: readonly { readonly score: number; readonly box?: readonly [number, number, number, number]; readonly mask: Uint8Array }[];
  readonly boxesInvalid: number;
  readonly boxesOverLimit: number;
}

export interface SegmentValue {
  readonly requestId: number;
  readonly tier: number;
  readonly precision: string;
  readonly faces: readonly SegmentFace[];
}

/** POST /v1/plate-detect の要求(§16.4.2)。見出しは {requestId, faceSize, faces: {face, blob}[], groups, threshold}、塊は面の RGB。 */
export interface PlateDetectRequestBody {
  readonly requestId: number;
  readonly faceSize: number;
  readonly faces: readonly { readonly face: number; readonly rgb: Uint8Array }[];
  readonly groups: readonly { readonly id: string; readonly prompt: string; readonly samWord: string }[];
  readonly threshold: number;
}

export interface PlateDetectFace {
  readonly face: number;
  readonly status: FaceStatusCode;
  readonly plates: readonly { readonly box: readonly [number, number, number, number]; readonly groups: readonly { readonly id: string; readonly score: number }[]; readonly mask: Uint8Array }[];
  readonly boxesInvalid: number;
  readonly boxesOverLimit: number;
}

export interface PlateDetectResponse {
  readonly requestId: number;
  readonly tier: number;
  readonly precision: string;
  readonly models: readonly { readonly id: string; readonly revision: string }[];
  readonly faces: readonly PlateDetectFace[];
}

/** POST /v1/read-text の要求(§16.4.2)。見出しは {requestId, reader, width, height, script, vertical, items?, hint?, direction?}、塊は RGB の 1 つ。 */
export interface ReadTextRequestBody {
  readonly requestId: number;
  readonly reader: 'vlm' | 'ocr';
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
  readonly script: 'latin' | 'japanese' | 'mixed';
  readonly vertical: boolean;
  readonly items?: readonly { readonly key: string; readonly name: string }[];
  readonly hint?: string;
  readonly direction?: 'none' | 'flow' | 'arrow';
}

export type ArrowKindCode = 'none' | 'one' | 'both' | 'unknown';

/** read-text の JSON の応答(§16.4.2)。vlm・ocr は status が ok のとき要求の読み手の側だけを持つ。 */
export interface ReadTextResponse {
  readonly requestId: number;
  readonly status: FaceStatusCode;
  /** 読んだモデル(vlm は Qwen3-VL の ID と revision、ocr は PP-OCRv5 と 3 つのモデルの revision の連なり)。 */
  readonly model: { readonly id: string; readonly revision: string };
  readonly vlm?: {
    readonly readable: boolean;
    readonly lines: readonly string[];
    readonly items: Readonly<Record<string, string>>;
    readonly arrow: { readonly kind: ArrowKindCode; readonly angleDeg?: number };
  };
  readonly ocr?: { readonly lines: readonly { readonly text: string; readonly score: number; readonly poly: readonly (readonly [number, number])[]; readonly vertical: boolean }[] };
}

/** 応答の行と文字の上限(§16.4.4・§16.9.1。超えれば形の不正)。 */
export const READ_TEXT_LINES_MAX = 64;
export const READ_TEXT_LINE_MAX = 500;
export const OCR_LINES_MAX = 256;
/** 1 面のプレートの上限(§16.4.2。§15.2.1 と同じ)。 */
export const PLATES_PER_FACE = 64;

// ---- 形の確かめ ----

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasOnlyKeys = (o: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean =>
  required.every((k) => Object.hasOwn(o, k)) && Object.keys(o).every((k) => required.includes(k) || optional.includes(k));
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const isCount = (v: unknown): v is number => isInt(v) && v >= 0;
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isForm = (v: unknown): v is InferenceForm => v === 'native' || v === 'wsl';

function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    return undefined;
  }
}

function readHello(v: unknown): Omit<HelloValue, 'offsetMs'> | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['apiVersion', 'port', 'pid', 'form', 'challenge', 'serverTime'])) return null;
  const { apiVersion, port, pid, form, challenge, serverTime } = v;
  if (!isInt(apiVersion) || !isInt(port) || !isInt(pid) || !isForm(form) || typeof challenge !== 'string' || !isCount(serverTime)) return null;
  return { apiVersion, port, pid, form, challenge, serverTime };
}

const HEALTH_STATES: readonly unknown[] = ['loading', 'idle', 'busy', 'failed'];
const PLACES: readonly unknown[] = ['gpu', 'cpu', 'none'];

function readHealth(v: unknown): HealthValue | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['state', 'tier', 'precision', 'form', 'models', 'gpuMemoryUsedMiB'])) return null;
  const { state, tier, precision, form, models, gpuMemoryUsedMiB } = v;
  if (!HEALTH_STATES.includes(state) || !(tier === null || isInt(tier)) || !(precision === null || typeof precision === 'string') || !isForm(form)) return null;
  if (!(gpuMemoryUsedMiB === null || (isFiniteNumber(gpuMemoryUsedMiB) && gpuMemoryUsedMiB >= 0)) || !Array.isArray(models)) return null;
  const list: { id: string; revision: string; place: ModelPlace }[] = [];
  for (const m of models) {
    if (!isRecord(m) || !hasOnlyKeys(m, ['id', 'revision', 'place']) || typeof m['id'] !== 'string' || typeof m['revision'] !== 'string' || !PLACES.includes(m['place'])) return null;
    list.push({ id: m['id'], revision: m['revision'], place: m['place'] as ModelPlace });
  }
  return { state: state as HealthState, tier, precision, form, models: list, gpuMemoryUsedMiB };
}

const FACE_STATUSES: readonly unknown[] = ['ok', 'badFormat', 'timeout', 'modelFailed'];

function readBox(v: unknown): readonly [number, number, number, number] | null {
  if (!Array.isArray(v) || v.length !== 4 || !v.every(isFiniteNumber)) return null;
  const [a, b, c, d] = v as [number, number, number, number];
  return [a, b, c, d];
}

/** 切り出しの応答の見出しと塊。塊の長さ(127,008 バイト)と面の数は AiService が確かめる(responseShape。タスク §4.2 の 1)。 */
function readSegment(body: Buffer, requestId: number): SegmentValue | null {
  const frames = readFrames(body);
  if (!frames.ok) return null;
  const h = frames.header;
  if (!hasOnlyKeys(h, ['requestId', 'tier', 'precision', 'faces', 'blobs'])) return null;
  if (h['requestId'] !== requestId || !isInt(h['tier']) || typeof h['precision'] !== 'string' || !Array.isArray(h['faces'])) return null;
  const faces: SegmentFace[] = [];
  for (const f of h['faces'] as unknown[]) {
    if (!isRecord(f) || !hasOnlyKeys(f, ['face', 'status', 'objects', 'boxesInvalid', 'boxesOverLimit'])) return null;
    if (!isCount(f['face']) || !FACE_STATUSES.includes(f['status']) || !Array.isArray(f['objects']) || !isCount(f['boxesInvalid']) || !isCount(f['boxesOverLimit'])) return null;
    const objects: { score: number; box?: readonly [number, number, number, number]; mask: Uint8Array }[] = [];
    for (const o of f['objects'] as unknown[]) {
      if (!isRecord(o) || !hasOnlyKeys(o, ['score', 'mask'], ['box']) || !isFiniteNumber(o['score']) || !isCount(o['mask'])) return null;
      const mask = frames.blobs[o['mask']];
      if (mask === undefined) return null;
      if (o['box'] === undefined) objects.push({ score: o['score'], mask });
      else {
        const box = readBox(o['box']);
        if (box === null) return null;
        objects.push({ score: o['score'], box, mask });
      }
    }
    faces.push({ face: f['face'], status: f['status'] as FaceStatusCode, objects, boxesInvalid: f['boxesInvalid'], boxesOverLimit: f['boxesOverLimit'] });
  }
  return { requestId, tier: h['tier'], precision: h['precision'], faces };
}

/** プレートを探す応答の見出しと塊。面の数・マスクの長さは PlateService が確かめる(responseShape)。 */
function readPlateDetect(body: Buffer, requestId: number): PlateDetectResponse | null {
  const frames = readFrames(body);
  if (!frames.ok) return null;
  const h = frames.header;
  if (!hasOnlyKeys(h, ['requestId', 'tier', 'precision', 'models', 'faces', 'blobs'])) return null;
  if (h['requestId'] !== requestId || !isInt(h['tier']) || typeof h['precision'] !== 'string' || !Array.isArray(h['models']) || !Array.isArray(h['faces'])) return null;
  const models: { id: string; revision: string }[] = [];
  for (const m of h['models'] as unknown[]) {
    if (!isRecord(m) || !hasOnlyKeys(m, ['id', 'revision']) || typeof m['id'] !== 'string' || typeof m['revision'] !== 'string') return null;
    models.push({ id: m['id'], revision: m['revision'] });
  }
  const faces: PlateDetectFace[] = [];
  for (const f of h['faces'] as unknown[]) {
    if (!isRecord(f) || !hasOnlyKeys(f, ['face', 'status', 'plates', 'boxesInvalid', 'boxesOverLimit'])) return null;
    if (!isCount(f['face']) || !FACE_STATUSES.includes(f['status']) || !Array.isArray(f['plates']) || !isCount(f['boxesInvalid']) || !isCount(f['boxesOverLimit'])) return null;
    if (f['plates'].length > PLATES_PER_FACE) return null;
    const plates: PlateDetectFace['plates'][number][] = [];
    for (const p of f['plates'] as unknown[]) {
      if (!isRecord(p) || !hasOnlyKeys(p, ['box', 'groups', 'mask']) || !isCount(p['mask']) || !Array.isArray(p['groups'])) return null;
      const box = readBox(p['box']);
      const mask = frames.blobs[p['mask']];
      if (box === null || mask === undefined) return null;
      const groups: { id: string; score: number }[] = [];
      for (const g of p['groups'] as unknown[]) {
        if (!isRecord(g) || !hasOnlyKeys(g, ['id', 'score']) || typeof g['id'] !== 'string' || !isFiniteNumber(g['score'])) return null;
        groups.push({ id: g['id'], score: g['score'] });
      }
      plates.push({ box, groups, mask });
    }
    faces.push({ face: f['face'], status: f['status'] as FaceStatusCode, plates, boxesInvalid: f['boxesInvalid'], boxesOverLimit: f['boxesOverLimit'] });
  }
  return { requestId, tier: h['tier'], precision: h['precision'], models, faces };
}

const ARROW_KINDS: readonly unknown[] = ['none', 'one', 'both', 'unknown'];
const isLine = (v: unknown): v is string => typeof v === 'string' && [...v].length <= READ_TEXT_LINE_MAX;
const isPoint = (v: unknown): v is readonly [number, number] => Array.isArray(v) && v.length === 2 && v.every(isFiniteNumber);

function readVlm(v: unknown): ReadTextResponse['vlm'] | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['readable', 'lines', 'items', 'arrow'])) return null;
  const { readable, lines, items, arrow } = v;
  if (typeof readable !== 'boolean' || !Array.isArray(lines) || lines.length > READ_TEXT_LINES_MAX || !lines.every(isLine) || !isRecord(items) || !isRecord(arrow)) return null;
  if (!Object.values(items).every(isLine)) return null;
  if (!hasOnlyKeys(arrow, ['kind'], ['angleDeg']) || !ARROW_KINDS.includes(arrow['kind'])) return null;
  const angle = arrow['angleDeg'];
  if (angle !== undefined && !(arrow['kind'] === 'one' && isFiniteNumber(angle) && angle >= 0 && angle < 360)) return null;
  return { readable, lines: [...(lines as string[])], items: { ...(items as Record<string, string>) }, arrow: angle === undefined ? { kind: arrow['kind'] as ArrowKindCode } : { kind: 'one', angleDeg: angle as number } };
}

function readOcr(v: unknown): ReadTextResponse['ocr'] | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['lines']) || !Array.isArray(v['lines']) || v['lines'].length > OCR_LINES_MAX) return null;
  const lines: NonNullable<ReadTextResponse['ocr']>['lines'][number][] = [];
  for (const l of v['lines'] as unknown[]) {
    if (!isRecord(l) || !hasOnlyKeys(l, ['text', 'score', 'poly', 'vertical'])) return null;
    const { text, score, poly, vertical } = l;
    if (!isLine(text) || !isFiniteNumber(score) || score < 0 || score > 1 || typeof vertical !== 'boolean' || !Array.isArray(poly) || poly.length !== 4 || !poly.every(isPoint)) return null;
    lines.push({ text, score, poly: (poly as [number, number][]).map(([x, y]) => [x, y] as const), vertical });
  }
  return { lines };
}

/** 文字を読む応答。status が ok なら要求の読み手の側(vlm か ocr)を持ち、もう一方を持たない。 */
function readReadText(v: unknown, requestId: number, reader: 'vlm' | 'ocr'): ReadTextResponse | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['requestId', 'status', 'model'], ['vlm', 'ocr'])) return null;
  const m = v['model'];
  if (v['requestId'] !== requestId || !FACE_STATUSES.includes(v['status']) || !isRecord(m) || !hasOnlyKeys(m, ['id', 'revision']) || typeof m['id'] !== 'string' || typeof m['revision'] !== 'string') return null;
  const status = v['status'] as FaceStatusCode;
  const model = { id: m['id'], revision: m['revision'] };
  const other = reader === 'vlm' ? 'ocr' : 'vlm';
  if (v[other] !== undefined) return null;
  if (v[reader] === undefined) return status === 'ok' ? null : { requestId, status, model };
  if (reader === 'vlm') {
    const vlm = readVlm(v['vlm']);
    return vlm === null ? null : { requestId, status, model, vlm };
  }
  const ocr = readOcr(v['ocr']);
  return ocr === null ? null : { requestId, status, model, ocr };
}

/** 認証の通った失敗の本文(§15.2.2)。状態と種別の組が表に無ければ null。 */
function readErrorBody(status: number, body: Buffer): ClientErrorKind | null {
  const v = parseJson(body);
  if (!isRecord(v) || !hasOnlyKeys(v, ['error'])) return null;
  const e = v['error'];
  if (status === 400 && e === 'badRequest') return 'badRequest';
  if (status === 409 && e === 'busy') return 'busy';
  // ocrStart は OCR の子が続けて 2 回起動に失敗した(§16.4.2)。推論の部品は異常にしない。
  if (status === 503 && (e === 'loading' || e === 'gpuMemory' || e === 'cancelled' || e === 'modelFailed' || e === 'memory' || e === 'disk' || e === 'ocrStart')) return e;
  return null;
}

// ---- 送り ----

interface Raw {
  readonly status: number;
  readonly body: Buffer;
}

interface SendSpec {
  readonly op: InferenceOp;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly body: Uint8Array | null;
  readonly contentType?: string;
}

/** 1 要求を送り、署名を確かめた応答を返す。署名の無い応答・合わない応答・上限超えは response。 */
function send(conn: InferenceConnection, spec: SendSpec, options: ClientOptions): Promise<ClientResult<Raw>> {
  const now = options.now ?? Date.now;
  const request = options.request ?? httpRequest;
  const limit = LARGE_RESPONSE.has(spec.op) ? SEGMENT_RESPONSE_MAX : OTHER_RESPONSE_MAX;
  const host = `${HOST}:${conn.port}`;
  // hello だけは補正しない(§15.2.3)。
  const time = String(Math.round(spec.op === 'hello' ? now() : now() + conn.offsetMs));
  const nonce = randomNonce();
  const signature = signRequest(conn.key, { method: spec.method, path: spec.path, host, time, nonce, body: spec.body });
  const headers: Record<string, string> = {
    Host: host,
    'X-SV-Time': time,
    'X-SV-Nonce': nonce,
    'X-SV-Signature': signature,
    // 本文の無い要求にも必ず付ける(タスク §4.2 の 2)。
    'Content-Length': String(spec.body?.byteLength ?? 0),
  };
  if (spec.contentType !== undefined) headers['Content-Type'] = spec.contentType;

  const signal = options.signal;
  if (signal?.aborted) return Promise.resolve(fail('aborted'));
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (r: ClientResult<Raw>): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(r);
    };
    const req = request({ host: HOST, port: conn.port, method: spec.method, path: spec.path, headers, agent: false });
    req.on('error', () => finish(fail('network')));
    const cut = (kind: ClientErrorKind): void => {
      finish(fail(kind));
      req.destroy();
    };
    function onAbort(): void {
      cut('aborted');
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => cut('timeout'), OP_TIMEOUT_MS[spec.op]);
    req.on('response', (res: IncomingMessage) => {
      // 書き出しの応答の上限超えは推論の部品の異常にせず tooLarge(§18.3.4)。
      const over: ClientErrorKind = spec.op === 'bimExport' ? 'tooLarge' : 'response';
      const declared = Number(res.headers['content-length']);
      if (Number.isFinite(declared) && declared > limit) {
        cut(over);
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        if (settled) return;
        total += chunk.byteLength;
        if (total > limit) {
          cut(over);
          return;
        }
        chunks.push(chunk);
      });
      res.on('error', () => finish(fail('network')));
      res.on('aborted', () => finish(fail('network')));
      res.on('end', () => {
        if (settled) return;
        if (!res.complete) {
          finish(fail('network'));
          return;
        }
        const body = Buffer.concat(chunks, total);
        const status = res.statusCode ?? 0;
        // 状態のコードに関わらず、署名が無い・合わない応答は異常とする(§15.2.2)。
        if (!verifyResponse(conn.key, { nonce, status, body }, res.headers['x-sv-signature'])) {
          finish(fail('response'));
          return;
        }
        finish({ ok: true, value: { status, body } });
      });
    });
    req.end(spec.body === null ? undefined : spec.body);
  });
}

/** 署名を確かめた応答を種別に読み分ける。200 は readOk で形を確かめる。 */
function interpret<T>(raw: ClientResult<Raw>, readOk: (body: Buffer) => T | null): ClientResult<T> {
  if (!raw.ok) return raw;
  const { status, body } = raw.value;
  if (status === 200) {
    const value = readOk(body);
    return value === null ? fail('response') : { ok: true, value };
  }
  const kind = readErrorBody(status, body);
  return kind === null ? fail('response') : fail(kind);
}

const jsonBody = (v: unknown): Uint8Array => Buffer.from(JSON.stringify(v), 'utf8');
const JSON_TYPE = 'application/json';

/** 時刻の差(推論の部品の時刻 − main の時刻)。 */
export const clockOffset = (serverTime: number, mainTime: number): number => serverTime - mainTime;

/** 相手の確かめ。challenge は 16 バイトの乱数の 16 進。応答の port・pid・challenge・form の照合は呼び手(InferenceProcess)が行う。 */
export async function hello(conn: InferenceConnection, challenge: string, options: ClientOptions = {}): Promise<ClientResult<HelloValue>> {
  const now = options.now ?? Date.now;
  const raw = await send(conn, { op: 'hello', method: 'POST', path: '/v1/hello', body: jsonBody({ challenge }), contentType: JSON_TYPE }, options);
  return interpret(raw, (body) => {
    const v = readHello(parseJson(body));
    return v === null ? null : { ...v, offsetMs: clockOffset(v.serverTime, now()) };
  });
}

export async function health(conn: InferenceConnection, options: ClientOptions = {}): Promise<ClientResult<HealthValue>> {
  const raw = await send(conn, { op: 'health', method: 'GET', path: '/v1/health', body: null }, options);
  return interpret(raw, (body) => readHealth(parseJson(body)));
}

export async function translate(conn: InferenceConnection, text: string, options: ClientOptions = {}): Promise<ClientResult<{ readonly phrase: string }>> {
  const raw = await send(conn, { op: 'translate', method: 'POST', path: '/v1/translate', body: jsonBody({ text }), contentType: JSON_TYPE }, options);
  return interpret(raw, (body) => {
    const v = parseJson(body);
    return isRecord(v) && hasOnlyKeys(v, ['phrase']) && typeof v['phrase'] === 'string' ? { phrase: v['phrase'] } : null;
  });
}

export async function segment(conn: InferenceConnection, req: SegmentRequestBody, options: ClientOptions = {}): Promise<ClientResult<SegmentValue>> {
  const header = {
    requestId: req.requestId,
    method: req.method,
    text: req.text,
    threshold: req.threshold,
    faceSize: req.faceSize,
    faces: req.faces.map((f, blob) => ({ face: f.face, blob })),
  };
  const body = buildFrames(header, req.faces.map((f) => f.rgb));
  const raw = await send(conn, { op: 'segment', method: 'POST', path: '/v1/segment', body, contentType: FRAMES_CONTENT_TYPE }, options);
  return interpret(raw, (b) => readSegment(b, req.requestId));
}

/** プレートを探す(§16.4.2)。5 分で時間切れ。 */
export async function plateDetect(conn: InferenceConnection, req: PlateDetectRequestBody, options: ClientOptions = {}): Promise<ClientResult<PlateDetectResponse>> {
  const header = {
    requestId: req.requestId,
    faceSize: req.faceSize,
    faces: req.faces.map((f, blob) => ({ face: f.face, blob })),
    groups: req.groups.map((g) => ({ id: g.id, prompt: g.prompt, samWord: g.samWord })),
    threshold: req.threshold,
  };
  const body = buildFrames(header, req.faces.map((f) => f.rgb));
  const raw = await send(conn, { op: 'plateDetect', method: 'POST', path: '/v1/plate-detect', body, contentType: FRAMES_CONTENT_TYPE }, options);
  return interpret(raw, (b) => readPlateDetect(b, req.requestId));
}

/** 文字を読む(§16.4.2)。要求は枠の形、応答は JSON。時間切れは vlm 60 秒・ocr 30 秒。 */
export async function readText(conn: InferenceConnection, req: ReadTextRequestBody, options: ClientOptions = {}): Promise<ClientResult<ReadTextResponse>> {
  const header = {
    requestId: req.requestId,
    reader: req.reader,
    width: req.width,
    height: req.height,
    script: req.script,
    vertical: req.vertical,
    ...(req.items === undefined ? {} : { items: req.items.map((i) => ({ key: i.key, name: i.name })) }),
    ...(req.hint === undefined ? {} : { hint: req.hint }),
    ...(req.direction === undefined ? {} : { direction: req.direction }),
  };
  const body = buildFrames(header, [req.rgb]);
  const op: InferenceOp = req.reader === 'vlm' ? 'readTextVlm' : 'readTextOcr';
  const raw = await send(conn, { op, method: 'POST', path: '/v1/read-text', body, contentType: FRAMES_CONTENT_TYPE }, options);
  return interpret(raw, (b) => readReadText(parseJson(b), req.requestId, req.reader));
}

export async function cancel(conn: InferenceConnection, requestId: number, options: ClientOptions = {}): Promise<ClientResult<{ readonly found: boolean }>> {
  const raw = await send(conn, { op: 'cancel', method: 'POST', path: '/v1/cancel', body: jsonBody({ requestId }), contentType: JSON_TYPE }, options);
  return interpret(raw, (body) => {
    const v = parseJson(body);
    return isRecord(v) && hasOnlyKeys(v, ['found']) && typeof v['found'] === 'boolean' ? { found: v['found'] } : null;
  });
}

export async function shutdown(conn: InferenceConnection, options: ClientOptions = {}): Promise<ClientResult<Record<string, never>>> {
  const raw = await send(conn, { op: 'shutdown', method: 'POST', path: '/v1/shutdown', body: null }, options);
  return interpret(raw, (body) => {
    const v = parseJson(body);
    return isRecord(v) && Object.keys(v).length === 0 ? {} : null;
  });
}

// ---- メッシュ化の口(詳細設計 §17.3.4)。requestId は LocalProvider が振る正の安全な整数 ----

/** 入力を分けて送る種類。meshLod は /v1/mesh-lod-*、bimFit は /v1/bim-* へ送る(詳細設計 §19.3.3・§18.3.4。本文の形と時間の上限は対の口と同じ)。 */
export type MeshInputKind = 'meshBuild' | 'meshLod' | 'bimFit' | 'bimObjects';

const MESH_PREFIX: Readonly<Record<MeshInputKind, string>> = { meshBuild: 'mesh', meshLod: 'mesh-lod', bimFit: 'bim', bimObjects: 'bim-objects' };
const meshPath = (kind: MeshInputKind, op: 'open' | 'part' | 'close' | 'result'): string => `/v1/${MESH_PREFIX[kind]}-${op}`;

export interface MeshOpenBody {
  readonly requestId: number;
  readonly kind: MeshInputKind;
  readonly header: Readonly<Record<string, unknown>>;
  readonly totalBytes: number;
}

export interface MeshCloseBody {
  readonly requestId: number;
  readonly parts: number;
  readonly totalBytes: number;
  readonly sha256: string;
}

export type JobProgressState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/** /v1/job-progress の答え。state を持たない答え(進みだけ)も受ける。 */
export interface JobProgressValue {
  readonly state?: JobProgressState;
  readonly stage?: string;
  readonly ratio?: number;
  readonly detail?: number;
  readonly result?: { readonly parts: number; readonly totalBytes: number; readonly sha256: string };
  readonly failure?: { readonly kind: 'resource' | 'modelFailed' | 'timeout'; readonly reason?: string };
}

export interface PanoDepthBody {
  readonly requestId: number;
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
}

export interface PanoDepthClientValue {
  readonly requestId: number;
  readonly status: FaceStatusCode;
  readonly model: string;
  readonly precision: string;
  /** status が ok のときだけ(float32 × width × height)。 */
  readonly depth: Float32Array | null;
}

export interface MeshCompareBody {
  readonly requestId: number;
  readonly faceSize: number;
  readonly faces: readonly { readonly face: number; readonly photo: Uint8Array; readonly render: Uint8Array }[];
}

export interface MeshCompareClientValue {
  readonly requestId: number;
  readonly faces: readonly { readonly face: number; readonly status: FaceStatusCode; readonly items: readonly { readonly box: readonly number[]; readonly text: string }[]; readonly dropped: number }[];
  readonly model: string;
  readonly tier: number;
}

const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const PROGRESS_STATES: readonly unknown[] = ['queued', 'running', 'done', 'failed', 'cancelled'];
const FAILURE_KINDS_HTTP: readonly unknown[] = ['resource', 'modelFailed', 'timeout'];

/** 進みの答えを読む。state が未知・done で result が無い・failed で failure が無いものは形の不正(null)。 */
export function readJobProgress(v: unknown): JobProgressValue | null {
  if (!isRecord(v) || !hasOnlyKeys(v, [], ['requestId', 'state', 'stage', 'ratio', 'detail', 'result', 'failure'])) return null;
  const { state, stage, ratio, detail, result, failure } = v;
  if (state !== undefined && !PROGRESS_STATES.includes(state)) return null;
  if (stage !== undefined && !(typeof stage === 'string' && stage.length <= 64)) return null; // 待ち・始めたばかり・表に無い要求 ID は空(§17.3.4)
  if (ratio !== undefined && !(isFiniteNumber(ratio) && ratio >= 0 && ratio <= 1)) return null;
  if (detail !== undefined && !isCount(detail)) return null;
  const out: { -readonly [K in keyof JobProgressValue]: JobProgressValue[K] } = {};
  if (state !== undefined) out.state = state as JobProgressState;
  if (stage !== undefined) out.stage = stage as string;
  if (ratio !== undefined) out.ratio = ratio as number;
  if (detail !== undefined) out.detail = detail as number;
  if (state === 'done') {
    if (!isRecord(result) || !hasOnlyKeys(result, ['parts', 'totalBytes', 'sha256']) || !isCount(result['parts']) || result['parts'] < 1 || !isCount(result['totalBytes']) || !isHex64(result['sha256'])) return null;
    out.result = { parts: result['parts'], totalBytes: result['totalBytes'], sha256: result['sha256'] };
  }
  if (state === 'failed') {
    if (!isRecord(failure) || !hasOnlyKeys(failure, ['kind'], ['reason']) || !FAILURE_KINDS_HTTP.includes(failure['kind'])) return null;
    const reason = failure['reason'];
    if (reason !== undefined && !(typeof reason === 'string' && reason.length <= 64)) return null;
    out.failure = { kind: failure['kind'] as 'resource' | 'modelFailed' | 'timeout', ...(reason === undefined ? {} : { reason: reason as string }) };
  }
  return out;
}

export async function meshOpen(conn: InferenceConnection, body: MeshOpenBody, options: ClientOptions = {}): Promise<ClientResult<{ readonly requestId: number }>> {
  const raw = await send(conn, { op: 'meshOpen', method: 'POST', path: meshPath(body.kind, 'open'), body: jsonBody(body), contentType: JSON_TYPE }, options);
  return interpret(raw, (b) => {
    const v = parseJson(b);
    return isRecord(v) && hasOnlyKeys(v, ['requestId']) && v['requestId'] === body.requestId ? { requestId: body.requestId } : null;
  });
}

export async function meshPart(conn: InferenceConnection, requestId: number, seq: number, bytes: Uint8Array, options: ClientOptions = {}, kind: MeshInputKind = 'meshBuild'): Promise<ClientResult<{ readonly received: number }>> {
  const body = buildFrames({ requestId, seq }, [bytes]);
  const raw = await send(conn, { op: 'meshPart', method: 'POST', path: meshPath(kind, 'part'), body, contentType: FRAMES_CONTENT_TYPE }, options);
  return interpret(raw, (b) => {
    const v = parseJson(b);
    return isRecord(v) && hasOnlyKeys(v, ['received']) && isCount(v['received']) ? { received: v['received'] } : null;
  });
}

export async function meshClose(conn: InferenceConnection, body: MeshCloseBody, options: ClientOptions = {}, kind: MeshInputKind = 'meshBuild'): Promise<ClientResult<{ readonly started: true }>> {
  const raw = await send(conn, { op: 'meshClose', method: 'POST', path: meshPath(kind, 'close'), body: jsonBody(body), contentType: JSON_TYPE }, options);
  return interpret(raw, (b) => {
    const v = parseJson(b);
    return isRecord(v) && hasOnlyKeys(v, ['started']) && v['started'] === true ? { started: true as const } : null;
  });
}

export async function jobProgress(conn: InferenceConnection, requestId: number, options: ClientOptions = {}): Promise<ClientResult<JobProgressValue>> {
  const raw = await send(conn, { op: 'jobProgress', method: 'POST', path: '/v1/job-progress', body: jsonBody({ requestId }), contentType: JSON_TYPE }, options);
  return interpret(raw, (b) => readJobProgress(parseJson(b)));
}

export async function meshResult(conn: InferenceConnection, requestId: number, seq: number, options: ClientOptions = {}, kind: MeshInputKind = 'meshBuild'): Promise<ClientResult<Uint8Array>> {
  const raw = await send(conn, { op: 'meshResult', method: 'GET', path: `${meshPath(kind, 'result')}/${requestId}/${seq}`, body: null }, options);
  return interpret(raw, (b) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
}

export async function panoDepth(conn: InferenceConnection, req: PanoDepthBody, options: ClientOptions = {}): Promise<ClientResult<PanoDepthClientValue>> {
  const body = buildFrames({ requestId: req.requestId, width: req.width, height: req.height }, [req.rgb]);
  const raw = await send(conn, { op: 'panoDepth', method: 'POST', path: '/v1/pano-depth', body, contentType: FRAMES_CONTENT_TYPE }, options);
  return interpret(raw, (b) => {
    const frames = readFrames(b);
    if (!frames.ok) return null;
    const h = frames.header;
    if (!hasOnlyKeys(h, ['requestId', 'status', 'model', 'precision', 'blobs']) || h['requestId'] !== req.requestId || !FACE_STATUSES.includes(h['status'])) return null;
    if (typeof h['model'] !== 'string' || typeof h['precision'] !== 'string') return null;
    const status = h['status'] as FaceStatusCode;
    if (status !== 'ok') return { requestId: req.requestId, status, model: h['model'], precision: h['precision'], depth: null };
    const blob = frames.blobs[0];
    if (frames.blobs.length !== 1 || blob === undefined || blob.byteLength !== req.width * req.height * 4) return null;
    // 塊は本文の部分の見方なので、4 バイトの境に合わせて写す。
    const depth = new Float32Array(blob.slice().buffer);
    return { requestId: req.requestId, status, model: h['model'], precision: h['precision'], depth };
  });
}

export async function meshCompare(conn: InferenceConnection, req: MeshCompareBody, options: ClientOptions = {}): Promise<ClientResult<MeshCompareClientValue>> {
  const blobs: Uint8Array[] = [];
  const faces = req.faces.map((f) => {
    blobs.push(f.photo, f.render);
    return { face: f.face, photo: blobs.length - 2, render: blobs.length - 1 };
  });
  const body = buildFrames({ requestId: req.requestId, faceSize: req.faceSize, faces }, blobs);
  const raw = await send(conn, { op: 'meshCompare', method: 'POST', path: '/v1/mesh-compare', body, contentType: FRAMES_CONTENT_TYPE }, options);
  return interpret(raw, (b) => {
    const v = parseJson(b);
    if (!isRecord(v) || !hasOnlyKeys(v, ['requestId', 'faces', 'model', 'tier']) || v['requestId'] !== req.requestId || typeof v['model'] !== 'string' || !isInt(v['tier']) || !Array.isArray(v['faces'])) return null;
    const out: MeshCompareClientValue['faces'][number][] = [];
    for (const f of v['faces'] as unknown[]) {
      if (!isRecord(f) || !hasOnlyKeys(f, ['face', 'status', 'items', 'dropped']) || !isCount(f['face']) || !FACE_STATUSES.includes(f['status']) || !Array.isArray(f['items']) || !isCount(f['dropped'])) return null;
      const items: { box: readonly number[]; text: string }[] = [];
      for (const it of f['items'] as unknown[]) {
        // 箱の範囲と整数・文の長さは MeshService が確かめて切り詰める(ここでは形だけ)。
        if (!isRecord(it) || !hasOnlyKeys(it, ['box', 'text']) || !Array.isArray(it['box']) || !(it['box'] as unknown[]).every(isFiniteNumber) || typeof it['text'] !== 'string') return null;
        items.push({ box: [...(it['box'] as number[])], text: it['text'] });
      }
      out.push({ face: f['face'], status: f['status'] as FaceStatusCode, items, dropped: f['dropped'] });
    }
    return { requestId: req.requestId, faces: out, model: v['model'], tier: v['tier'] };
  });
}

// ---- 部材の当てはめの書き出し(詳細設計 §18.3.4) ----

export type BimExportKind = 'ifcExport' | 'glbExport';

export interface BimExportBody {
  readonly requestId: number;
  readonly kind: BimExportKind;
  /** 書き出しの要求の payload(JSON の値)。 */
  readonly payload: unknown;
}

/**
 * 書き出しの応答(枠の見出しは結果の bytes を除いたもの、塊はファイルのバイト列 1 つ)。ifcExport の schemaInvalid は塊を持たない(あっても捨てる)。
 */
export type BimExportClientValue =
  | { readonly kind: 'ifcExport'; readonly status: 'ok' | 'schemaInvalid'; readonly bytes: Uint8Array | null; readonly invalid: readonly string[]; readonly counts: Readonly<Record<string, number>> }
  | { readonly kind: 'glbExport'; readonly bytes: Uint8Array; readonly count: number };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function readBimExport(kind: BimExportKind, header: Readonly<Record<string, unknown>>, blob: Uint8Array | undefined): BimExportClientValue | null {
  if (kind === 'glbExport') {
    if (!hasOnlyKeys(header, ['count']) || !isCount(header['count']) || blob === undefined) return null;
    return { kind, bytes: new Uint8Array(blob), count: header['count'] };
  }
  if (!hasOnlyKeys(header, ['status', 'invalid', 'counts'])) return null;
  const { status, invalid, counts } = header;
  if ((status !== 'ok' && status !== 'schemaInvalid') || !Array.isArray(invalid) || invalid.length > 10_000 || !invalid.every((x) => typeof x === 'string' && UUID_RE.test(x))) return null;
  if (!isRecord(counts) || Object.keys(counts).length > 64 || !Object.values(counts).every(isCount)) return null;
  if (status === 'ok' && blob === undefined) return null;
  return { kind, status, bytes: status === 'ok' ? new Uint8Array(blob!) : null, invalid: [...(invalid as string[])], counts: { ...(counts as Record<string, number>) } };
}

const exportPath = (kind: BimExportKind): string => (kind === 'ifcExport' ? '/v1/ifc-export' : '/v1/glb-export');

/** 書き出し(JSON の {requestId, payload} を送り、枠の応答を受ける)。5 分で時間切れ、64 MiB を超える応答は tooLarge、409 busy は異常にしない。 */
export async function bimExport(conn: InferenceConnection, body: BimExportBody, options: ClientOptions = {}): Promise<ClientResult<BimExportClientValue>> {
  const raw = await send(conn, { op: 'bimExport', method: 'POST', path: exportPath(body.kind), body: jsonBody({ requestId: body.requestId, payload: body.payload }), contentType: JSON_TYPE }, options);
  const r = interpret(raw, (b) => {
    const frames = readFrames(b);
    if (!frames.ok || frames.blobs.length > 1) return null;
    // blobs は枠の塊の表(readFrames が読む)。見出しの値は残りのキー。
    const { requestId, blobs: _blobs, ...header } = frames.header;
    if (requestId !== undefined && requestId !== body.requestId) return null;
    return readBimExport(body.kind, header, frames.blobs[0]);
  });
  // 書き出しは受けた時に cpu の席を取り、空いていなければ 409 busy(推論の部品の異常ではない)。
  if (!r.ok && r.error.kind === 'busy') return { ok: false, error: { kind: 'busy', fatal: false } };
  return r;
}

/** InferenceProcess が受ける HTTP の相手(試験で差し替える)。 */
export interface InferenceClient {
  hello: typeof hello;
  health: typeof health;
  translate: typeof translate;
  segment: typeof segment;
  plateDetect: typeof plateDetect;
  readText: typeof readText;
  cancel: typeof cancel;
  shutdown: typeof shutdown;
  meshOpen: typeof meshOpen;
  meshPart: typeof meshPart;
  meshClose: typeof meshClose;
  jobProgress: typeof jobProgress;
  meshResult: typeof meshResult;
  panoDepth: typeof panoDepth;
  meshCompare: typeof meshCompare;
  bimExport: typeof bimExport;
}

export const inferenceClient: InferenceClient = { hello, health, translate, segment, plateDetect, readText, cancel, shutdown, meshOpen, meshPart, meshClose, jobProgress, meshResult, panoDepth, meshCompare, bimExport };
