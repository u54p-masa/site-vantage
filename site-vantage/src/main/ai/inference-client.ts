// 推論の部品への HTTP の 1 要求(詳細設計 §15.2・§16.4.2)。署名・時刻のずれの補正・応答の署名と形の確かめ・本文の上限・時間切れを持ち、状態は持たない。
// Node の http.request で 127.0.0.1 へ直接、要求ごとの接続(agent: false)で送る。Electron の net と通信専用セッションは通さない(§15.2.4)。
// 失敗は種別だけを返し、鍵・本文・例外の原文を載せない(機能設計 §14.3.5)。
import { type IncomingMessage, request as httpRequest } from 'node:http';
import { FRAMES_CONTENT_TYPE, buildFrames, readFrames } from './frames.ts';
import { randomNonce, signRequest, verifyResponse } from './hmac.ts';

export type InferenceOp = 'hello' | 'health' | 'translate' | 'segment' | 'plateDetect' | 'readTextVlm' | 'readTextOcr' | 'cancel' | 'shutdown';

/** 時間切れ(§15.2.4・§16.4.2)。 */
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
};

/** 応答の本文の上限(§15.2.4・§15.12)。plate-detect も同じ(§16.4.2)。 */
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
export type ClientErrorKind = 'response' | 'timeout' | 'network' | 'aborted' | 'badRequest' | 'busy' | 'loading' | 'gpuMemory' | 'cancelled' | 'modelFailed' | 'ocrStart';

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
  if (status === 503 && (e === 'loading' || e === 'gpuMemory' || e === 'cancelled' || e === 'modelFailed' || e === 'ocrStart')) return e;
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
  const limit = spec.op === 'segment' || spec.op === 'plateDetect' ? SEGMENT_RESPONSE_MAX : OTHER_RESPONSE_MAX;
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
      const declared = Number(res.headers['content-length']);
      if (Number.isFinite(declared) && declared > limit) {
        cut('response');
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        if (settled) return;
        total += chunk.byteLength;
        if (total > limit) {
          cut('response');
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
}

export const inferenceClient: InferenceClient = { hello, health, translate, segment, plateDetect, readText, cancel, shutdown };
