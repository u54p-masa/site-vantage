// 偽の推論の部品の `serve`(詳細設計 §15.2・§15.3.2・§15.11)。本物(inference/src/sv_inference/server.py・protocol.py)と同じ口・拒否の順・応答の形で、
// 切り出しだけを色で決める(segment.ts)。プレートの読み取りの plate-detect・read-text(詳細設計 §16.4.2・§16.13)も同じ形で受け、
// GPU と CPU の 2 つの通り道(lanes.py)を持つ。準備の行を書いたこのプロセス自身が 127.0.0.1 で待ち受ける(Linux の待ち受けの確かめが pid と inode を突き合わせるため)。
// 鍵は標準入力の 1 行目から読み、標準入力の終わりで止まる。アクセスログ・画像・鍵を出さない。
import { appendFileSync, readFileSync } from 'node:fs';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { type Fault, FaultCounter, type Rgb, type Scenario, promptColor, readTextEntry } from './scenario.ts';
import { OBJECTS_MAX, findObjects } from './segment.ts';
import { FRAMES_CONTENT_TYPE, JSON_TYPE, buildFrames, packMask, readFrames, requestCanonical, responseCanonical, sha256Hex, sign, signatureMatches } from './wire.ts';

export const API_VERSION = 1;
const BODY_MAX = 64 * 1024 * 1024;
const FACE_SIZE = 1008;
const FACE_BYTES = FACE_SIZE * FACE_SIZE * 3;
const WORD_MAX = 64;
const SENTENCE_MAX = 500;
// 詳細設計 §15.12 の HMAC の定数(auth.py と同じ値)。
const SKEW_MS = 30_000;
const NONCE_TTL_MS = 60_000;
const FAIL_WINDOW_MS = 10_000;
const FAIL_LIMIT = 5;
const LOCK_MS = 60_000;
const TIME_RE = /^(0|[1-9][0-9]{0,15})$/;
const NONCE_RE = /^[0-9a-f]{32}$/;
const DIGITS_RE = /^[0-9]{1,20}$/;
const CHALLENGE_RE = /^[0-9a-f]{32}$/;
const SEGMENT_KEYS = ['requestId', 'method', 'text', 'threshold', 'faceSize', 'faces', 'blobs'];
// プレートの読み取り(protocol.py と同じ値)。
const PLATE_KEYS = ['requestId', 'faceSize', 'faces', 'groups', 'threshold', 'blobs'];
const READ_KEYS = ['requestId', 'reader', 'width', 'height', 'script', 'vertical', 'blobs'];
const READ_VLM_OPTIONAL = ['items', 'hint', 'direction'];
const PLATE_FACES_MAX = 24;
const PLATE_GROUPS_MAX = 8;
const READ_LONG_SIDE_MAX = 1600;
const READ_BODY_MAX = 8 * 1024 * 1024;
const GROUP_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const SAM_WORD_RE = /^[A-Za-z][A-Za-z0-9 -]{0,63}$/;
const ITEM_KEY_RE = /^[a-z][a-z0-9_]{0,31}$/;
const SCRIPTS = ['latin', 'japanese', 'mixed'];
const DIRECTIONS = ['none', 'flow', 'arrow'];
/** 偽の OCR のモデル(準備の枠の models に当たる)。read-text の ocr の model は server.py の ocr_model と同じ組み立て。 */
export const FAKE_OCR_MODEL = { id: 'pp-ocrv5', revision: ['c', 'd', 'e'].map((c) => c.repeat(12)).join('+') } as const;

type Op = 'hello' | 'health' | 'translate' | 'segment' | 'plateDetect' | 'readText' | 'cancel' | 'shutdown';
export type Lane = 'gpu' | 'cpu';

interface Reply {
  readonly status: number;
  readonly body: Buffer;
  readonly contentType: string;
  /** 控え(scenario.log)に足す項目(通り道の使用中の数など。画像・文字列は入れない)。 */
  readonly note?: Readonly<Record<string, unknown>>;
}

class BadRequest extends Error {}

const json = (status: number, value: unknown): Reply => ({ status, body: Buffer.from(JSON.stringify(value), 'utf8'), contentType: JSON_TYPE });
const errorReply = (status: number, code: string): Reply => json(status, { error: code });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isRequestId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;

/** JSON の本文を読み、キーがちょうど keys であることを確かめる。 */
function parseJson(body: Buffer, keys: readonly string[]): Record<string, unknown> {
  let v: unknown;
  try {
    v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    throw new BadRequest();
  }
  if (!isRecord(v) || Object.keys(v).length !== keys.length || !keys.every((k) => Object.hasOwn(v, k))) throw new BadRequest();
  return v;
}

const mediaType = (ct: string | undefined): string => (ct ?? '').split(';', 1)[0]!.trim().toLowerCase();

/** 認証(auth.py の Authenticator と同じ決めごと)。 */
class Auth {
  readonly #key: Buffer;
  readonly #nonces = new Map<string, number>();
  #failures: number[] = [];
  #lockedUntil: number | null = null;

  constructor(key: Buffer) {
    this.#key = key;
  }

  admit(now: number): boolean {
    if (this.#lockedUntil === null) return true;
    if (now < this.#lockedUntil) return false;
    this.#lockedUntil = null;
    return true;
  }

  precheck(time: string | undefined, nonce: string | undefined, hello: boolean, now: number): string | null {
    if (time === undefined || !TIME_RE.test(time) || nonce === undefined || !NONCE_RE.test(nonce)) return 'header';
    if (!hello && Math.abs(Number(time) - now) > SKEW_MS) return 'time';
    this.#prune(now);
    return this.#nonces.has(nonce) ? 'replay' : null;
  }

  verify(canonical: Buffer, signature: unknown, nonce: string, now: number): boolean {
    if (!signatureMatches(this.#key, canonical, signature)) return false;
    this.#prune(now);
    if (this.#nonces.has(nonce)) return false;
    this.#nonces.set(nonce, now);
    return true;
  }

  fail(now: number): void {
    this.#failures = this.#failures.filter((t) => now - t < FAIL_WINDOW_MS);
    this.#failures.push(now);
    if (this.#failures.length > FAIL_LIMIT) {
      this.#lockedUntil = now + LOCK_MS;
      this.#failures = [];
    }
  }

  signResponse(nonce: string, status: number, body: Buffer): string {
    return sign(this.#key, responseCanonical(nonce, status, sha256Hex(body)));
  }

  #prune(now: number): void {
    for (const [n, at] of this.#nonces) if (now - at >= NONCE_TTL_MS) this.#nonces.delete(n);
  }
}

/** HF_HOME(<導入先>/models)の隣の install.json の記録のモデル(健康確認の models と probe に使う)。読めなければ空。 */
export function installedModels(env: NodeJS.ProcessEnv): { id: string; revision: string }[] {
  const home = env['HF_HOME'];
  if (home === undefined || home === '') return [];
  try {
    const record = JSON.parse(readFileSync(join(dirname(home), 'install.json'), 'utf8')) as { models?: Record<string, { revision?: unknown }> };
    return Object.entries(record.models ?? {}).flatMap(([id, m]) => (typeof m.revision === 'string' ? [{ id, revision: m.revision }] : []));
  } catch {
    return [];
  }
}

/** HF_HOME の隣の install.json に ocr(§16.4.6)が在るか。読めなければ偽。 */
export function installedOcr(env: NodeJS.ProcessEnv): boolean {
  const home = env['HF_HOME'];
  if (home === undefined || home === '') return false;
  try {
    const record = JSON.parse(readFileSync(join(dirname(home), 'install.json'), 'utf8')) as { ocr?: unknown };
    return typeof record.ocr === 'object' && record.ocr !== null;
  } catch {
    return false;
  }
}

interface SegmentRequest {
  readonly requestId: number;
  readonly method: 'word' | 'sentence';
  readonly text: string;
  readonly threshold: number;
  readonly faces: readonly { readonly face: number; readonly rgb: Buffer }[];
}

/** 切り出しの要求の見出しと塊を確かめる(protocol.py の parse_segment と同じ規則)。 */
function parseSegment(header: Record<string, unknown>, blobs: readonly Buffer[]): SegmentRequest {
  if (Object.keys(header).length !== SEGMENT_KEYS.length || !SEGMENT_KEYS.every((k) => Object.hasOwn(header, k))) throw new BadRequest();
  const { requestId, method, text, threshold, faceSize, faces } = header;
  if (!isRequestId(requestId) || (method !== 'word' && method !== 'sentence')) throw new BadRequest();
  if (typeof text !== 'string' || text.trim() === '' || text.length > (method === 'word' ? WORD_MAX : SENTENCE_MAX)) throw new BadRequest();
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1 || faceSize !== FACE_SIZE) throw new BadRequest();
  if (!Array.isArray(faces) || faces.length < 1 || faces.length > 6 || faces.length !== blobs.length) throw new BadRequest();
  const seenFaces = new Set<number>();
  const seenBlobs = new Set<number>();
  const out: { face: number; rgb: Buffer }[] = [];
  for (const f of faces as unknown[]) {
    if (!isRecord(f) || Object.keys(f).length !== 2) throw new BadRequest();
    const { face, blob } = f;
    if (typeof face !== 'number' || !Number.isInteger(face) || face < 0 || face > 5 || seenFaces.has(face)) throw new BadRequest();
    if (typeof blob !== 'number' || !Number.isInteger(blob) || blob < 0 || blob >= blobs.length || seenBlobs.has(blob)) throw new BadRequest();
    const rgb = blobs[blob]!;
    if (rgb.byteLength !== FACE_BYTES) throw new BadRequest();
    seenFaces.add(face);
    seenBlobs.add(blob);
    out.push({ face, rgb });
  }
  return { requestId, method, text, threshold, faces: out };
}

export interface ServeOptions {
  readonly scenario: Scenario;
  readonly tier: number;
  readonly env: NodeJS.ProcessEnv;
  readonly now?: () => number;
}

/** 推論の部品の受け手。start() が待ち受けを開いてポートを返す。 */
export class FakeInferenceServer {
  readonly #o: ServeOptions;
  readonly #auth: Auth;
  readonly #faults: FaultCounter;
  readonly #now: () => number;
  readonly #startedAt: number;
  readonly #server = createServer();
  #port = 0;
  /** 通り道ごとの今の要求(lanes.py。同じ通り道が使用中なら 409 busy)。 */
  readonly #lanes: Record<Lane, { requestId: number; cancelled: boolean } | null> = { gpu: null, cpu: null };
  /** OCR の子の起動の数え(ocr_proc.py と同じ。続けて 2 回の失敗でその後は起動しない)。 */
  #ocr = { started: false, attempts: 0, failures: 0, disabled: false };
  /** 拒否の種別 → 回数(機能設計 §14.3.4。種別と回数だけを残す)。 */
  readonly rejects = new Map<string, number>();
  /** 通り道ごとの同時の受け付けの最大と、2 つの通り道が同時に使用中だった回数の最大(詳細設計 §16.13)。 */
  readonly laneStats = { gpu: 0, cpu: 0, both: 0 };
  onStop: () => void = () => undefined;

  constructor(key: Buffer, options: ServeOptions) {
    this.#o = options;
    this.#auth = new Auth(key);
    this.#faults = new FaultCounter(options.scenario.faults);
    this.#now = options.now ?? Date.now;
    this.#startedAt = this.#now();
    // 100 Continue で本文を促さない(拒否の確かめを先に行う)。
    this.#server.on('checkContinue', (req, res) => void this.#handle(req, res));
    this.#server.on('request', (req, res) => void this.#handle(req, res));
    this.#server.on('clientError', (_e, socket) => socket.destroy());
  }

  /** 127.0.0.1:0 で待ち受け、OS が決めたポートを返す。 */
  start(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.#server.once('error', reject);
      this.#server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
        this.#port = (this.#server.address() as AddressInfo).port;
        resolve(this.#port);
      });
    });
  }

  stop(): void {
    this.#server.close();
    this.#server.closeAllConnections();
    this.onStop();
  }

  get state(): 'loading' | 'idle' | 'busy' {
    if (this.#now() - this.#startedAt < (this.#o.scenario.loadingMs ?? 300)) return 'loading';
    return this.#lanes.gpu !== null || this.#lanes.cpu !== null ? 'busy' : 'idle';
  }

  /** 通り道を取る。使用中なら null。 */
  #acquire(lane: Lane, requestId: number): { requestId: number; cancelled: boolean } | null {
    if (this.#lanes[lane] !== null) return null;
    const token = { requestId, cancelled: false };
    this.#lanes[lane] = token;
    this.laneStats[lane] = Math.max(this.laneStats[lane], 1);
    if (this.#lanes.gpu !== null && this.#lanes.cpu !== null) this.laneStats.both = Math.max(this.laneStats.both, 2);
    return token;
  }

  #release(lane: Lane): void {
    this.#lanes[lane] = null;
  }

  /** 控えに書く通り道の様子(受け付けた時点の使用中と、ここまでの最大)。 */
  #laneNote(lane: Lane): Record<string, unknown> {
    return { lane, busy: { gpu: this.#lanes.gpu === null ? 0 : 1, cpu: this.#lanes.cpu === null ? 0 : 1 }, laneStats: { ...this.laneStats } };
  }

  #log(entry: Readonly<Record<string, unknown>>): void {
    const file = this.#o.scenario.log;
    if (file === undefined) return;
    try {
      appendFileSync(file, `${JSON.stringify({ at: this.#now(), ...entry })}\n`);
    } catch {
      // 控えは試験の補助なので書けなくても続ける。
    }
  }

  #plain(res: ServerResponse, status: number): void {
    res.writeHead(status, { 'Content-Length': '0', Connection: 'close' });
    res.end();
  }

  #reject(req: IncomingMessage, res: ServerResponse, kind: string, status: number): void {
    this.rejects.set(kind, (this.rejects.get(kind) ?? 0) + 1);
    this.#log({ method: req.method, path: req.url, status, reject: kind });
    req.resume();
    this.#plain(res, status);
  }

  /** 拒否の確かめは機能設計 §14.3.4 の表の順(server.py の Handler._handle と同じ)。 */
  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const raw = req.rawHeaders;
    const values = (name: string): string[] => {
      const out: string[] = [];
      for (let i = 0; i + 1 < raw.length; i += 2) if (raw[i]!.toLowerCase() === name) out.push(raw[i + 1]!);
      return out;
    };
    const lengths = values('content-length');
    if (values('transfer-encoding').length > 0 || lengths.length !== 1 || !DIGITS_RE.test(lengths[0]!) || Number(lengths[0]) > (req.url === '/v1/read-text' ? READ_BODY_MAX : BODY_MAX)) return this.#reject(req, res, 'bodyLimit', 413);
    const hosts = values('host');
    if (hosts.length !== 1 || hosts[0] !== `127.0.0.1:${this.#port}`) return this.#reject(req, res, 'host', 421);
    if (values('origin').length > 0) return this.#reject(req, res, 'origin', 403);
    const now = this.#now();
    if (!this.#auth.admit(now)) return this.#reject(req, res, 'rateLimit', 429);
    const nonce = values('x-sv-nonce')[0];
    const time = values('x-sv-time')[0];
    const method = req.method ?? '';
    const path = req.url ?? '';
    const kind = this.#auth.precheck(time, nonce, method === 'POST' && path === '/v1/hello', now);
    if (kind !== null) {
      this.#auth.fail(now);
      return this.#reject(req, res, kind, 401);
    }
    const length = Number(lengths[0]);
    const body = await readBody(req, length);
    const canonical = requestCanonical(method, path, hosts[0]!, time!, nonce!, sha256Hex(body));
    if (body.byteLength !== length || !this.#auth.verify(canonical, values('x-sv-signature')[0], nonce!, this.#now())) {
      this.#auth.fail(this.#now());
      return this.#reject(req, res, 'signature', 401);
    }
    let reply: Reply;
    let faults: Fault[] = [];
    try {
      const routed = this.#route(method, path);
      const counted = routed === 'readText' ? peekReader(req.headers['content-type'], body) : routed;
      faults = counted === null ? [] : this.#faults.next(counted);
      if (faults.some((f) => f.action === 'exit')) {
        this.#log({ method, path, fault: 'exit' });
        process.exit(3);
      }
      for (const f of faults) if (f.action === 'delay') await sleep(f.ms ?? 1_000);
      reply = routed === null ? errorReply(400, 'badRequest') : await this.#dispatch(routed, req.headers['content-type'], body, faults);
    } catch (error) {
      reply = error instanceof BadRequest ? errorReply(400, 'badRequest') : errorReply(503, 'modelFailed');
    }
    let signature = this.#auth.signResponse(nonce!, reply.status, reply.body);
    if (faults.some((f) => f.action === 'badSignature')) signature = signature.replace(/^./, (c) => (c === '0' ? '1' : '0'));
    this.#log({ method, path, status: reply.status, ...reply.note });
    res.writeHead(reply.status, { 'Content-Type': reply.contentType, 'Content-Length': String(reply.body.byteLength), 'X-SV-Signature': signature, Connection: 'close' });
    res.end(reply.body);
  }

  #route(method: string, path: string): Op | null {
    const routes: Record<string, Op> = {
      'POST /v1/hello': 'hello',
      'GET /v1/health': 'health',
      'POST /v1/translate': 'translate',
      'POST /v1/segment': 'segment',
      'POST /v1/plate-detect': 'plateDetect',
      'POST /v1/read-text': 'readText',
      'POST /v1/cancel': 'cancel',
      'POST /v1/shutdown': 'shutdown',
    };
    return routes[`${method} ${path}`] ?? null;
  }

  async #dispatch(op: Op, contentType: string | undefined, body: Buffer, faults: readonly Fault[]): Promise<Reply> {
    const status503 = faults.find((f) => f.action === 'gpuMemory' || f.action === 'loading' || f.action === 'modelFailedStatus' || f.action === 'ocrStart');
    switch (op) {
      case 'hello': {
        if (mediaType(contentType) !== JSON_TYPE) throw new BadRequest();
        const { challenge } = parseJson(body, ['challenge']);
        if (typeof challenge !== 'string' || !CHALLENGE_RE.test(challenge)) throw new BadRequest();
        return json(200, { apiVersion: API_VERSION, port: this.#port, pid: process.pid, form: 'native', challenge, serverTime: this.#now() });
      }
      case 'health': {
        if (body.byteLength > 0) throw new BadRequest();
        const models = installedModels(this.#o.env).map((m) => ({ ...m, place: 'gpu' }));
        return json(200, { state: this.state, tier: this.#o.tier, precision: this.#precision(), form: 'native', models, gpuMemoryUsedMiB: 1024 });
      }
      case 'shutdown': {
        if (body.byteLength > 0) throw new BadRequest();
        setTimeout(() => this.stop(), 50);
        return json(200, {});
      }
      case 'cancel': {
        if (mediaType(contentType) !== JSON_TYPE) throw new BadRequest();
        const { requestId } = parseJson(body, ['requestId']);
        if (!isRequestId(requestId)) throw new BadRequest();
        // 要求 ID で通り道を引く(gpu は取り消しの印、cpu は OCR の子の停止に当たる)。
        const token = [this.#lanes.gpu, this.#lanes.cpu].find((t) => t !== null && t.requestId === requestId);
        if (token !== undefined) token!.cancelled = true;
        return json(200, { found: token !== undefined });
      }
      case 'translate': {
        if (mediaType(contentType) !== JSON_TYPE) throw new BadRequest();
        const { text } = parseJson(body, ['text']);
        if (typeof text !== 'string' || text.trim() === '' || text.length > WORD_MAX) throw new BadRequest();
        if (this.state === 'loading') return errorReply(503, 'loading');
        if (status503 !== undefined) return errorReply(503, code503(status503));
        if (this.#lanes.gpu !== null) return errorReply(409, 'busy');
        return json(200, { phrase: this.#o.scenario.translate?.[text] ?? text.trim().toLowerCase() });
      }
      case 'segment':
        return this.#segment(contentType, body, faults, status503);
      case 'plateDetect':
        return this.#plateDetect(contentType, body, faults, status503);
      case 'readText':
        return this.#readText(contentType, body, faults, status503);
    }
  }

  #precision(): string {
    return this.#o.scenario.precision ?? 'bf16';
  }

  async #segment(contentType: string | undefined, body: Buffer, faults: readonly Fault[], status503: Fault | undefined): Promise<Reply> {
    if (mediaType(contentType) !== FRAMES_CONTENT_TYPE) throw new BadRequest();
    const frames = readFrames(body);
    if (!frames.ok) throw new BadRequest();
    const request = parseSegment(frames.header, frames.blobs);
    if (this.state === 'loading') return errorReply(503, 'loading');
    if (status503 !== undefined) return errorReply(503, code503(status503));
    const token = this.#acquire('gpu', request.requestId);
    if (token === null) return errorReply(409, 'busy');
    try {
      const delay = this.#o.scenario.segmentDelayMs ?? 0;
      // 遅れの間も取り消しを見る(面の間で取り消しを見る本物に合わせる)。
      for (let waited = 0; waited < delay; waited += 50) {
        if (token.cancelled) return errorReply(503, 'cancelled');
        await sleep(Math.min(50, delay - waited));
      }
      const forced = faults.find((f) => f.action === 'badFormat' || f.action === 'modelFailed' || f.action === 'timeout');
      const color = promptColor(this.#o.scenario, request.text);
      const blobs: Buffer[] = [];
      const faces: Record<string, unknown>[] = [];
      for (const f of request.faces) {
        if (token.cancelled) return errorReply(503, 'cancelled');
        if (forced !== undefined) {
          faces.push({ face: f.face, status: forced.action, objects: [], boxesInvalid: 0, boxesOverLimit: 0 });
          continue;
        }
        const found = findObjects(f.rgb, FACE_SIZE, color, request.threshold);
        const objects = found.objects.slice(0, OBJECTS_MAX).map((o) => {
          const item: Record<string, unknown> = { score: o.score };
          if (request.method === 'sentence') item['box'] = o.box;
          item['mask'] = blobs.length;
          blobs.push(packMask(o.mask));
          return item;
        });
        faces.push({ face: f.face, status: 'ok', objects, boxesInvalid: 0, boxesOverLimit: 0 });
      }
      return { status: 200, body: buildFrames({ requestId: request.requestId, tier: this.#o.tier, precision: this.#precision(), faces }, blobs), contentType: FRAMES_CONTENT_TYPE };
    } finally {
      this.#release('gpu');
    }
  }

  /** 遅れの間も 50 ms ごとに取り消しを見る。取り消されたら偽。 */
  async #wait(ms: number, token: { cancelled: boolean }): Promise<boolean> {
    for (let waited = 0; waited < ms; waited += 50) {
      if (token.cancelled) return false;
      await sleep(Math.min(50, ms - waited));
    }
    return !token.cancelled;
  }

  /** POST /v1/plate-detect(§16.4.2・§16.13): 面ごとに、選んだグループの色の連結成分をプレートにする。 */
  async #plateDetect(contentType: string | undefined, body: Buffer, faults: readonly Fault[], status503: Fault | undefined): Promise<Reply> {
    if (mediaType(contentType) !== FRAMES_CONTENT_TYPE) throw new BadRequest();
    const frames = readFrames(body);
    if (!frames.ok) throw new BadRequest();
    const request = parsePlateDetect(frames.header, frames.blobs);
    if (this.state === 'loading') return errorReply(503, 'loading');
    if (status503 !== undefined) return errorReply(503, code503(status503));
    const token = this.#acquire('gpu', request.requestId);
    if (token === null) return errorReply(409, 'busy');
    const note = this.#laneNote('gpu');
    try {
      if (!(await this.#wait(this.#o.scenario.laneDelayMs?.gpu ?? 0, token))) return errorReply(503, 'cancelled');
      const forced = faults.find((f) => f.action === 'badFormat' || f.action === 'modelFailed' || f.action === 'timeout');
      const blobs: Buffer[] = [];
      const faces: Record<string, unknown>[] = [];
      for (const f of request.faces) {
        if (token.cancelled) return errorReply(503, 'cancelled');
        if (forced !== undefined) {
          faces.push({ face: f.face, status: forced.action, plates: [], boxesInvalid: 0, boxesOverLimit: 0 });
          continue;
        }
        const found: { score: number; groupId: string; box: readonly number[]; mask: Uint8Array }[] = [];
        for (const g of request.groups) {
          const color = this.#o.scenario.plates?.[g] ?? null;
          for (const o of findObjects(f.rgb, FACE_SIZE, color, request.threshold).objects) found.push({ score: o.score, groupId: g, box: o.box, mask: o.mask });
        }
        found.sort((a, b) => b.score - a.score);
        const plates = found.slice(0, OBJECTS_MAX).map((o) => {
          const item = { box: o.box, groups: [{ id: o.groupId, score: o.score }], mask: blobs.length };
          blobs.push(packMask(o.mask));
          return item;
        });
        faces.push({ face: f.face, status: 'ok', plates, boxesInvalid: 0, boxesOverLimit: Math.max(0, found.length - OBJECTS_MAX) });
      }
      const models = [
        { id: 'sam3.1', revision: 'a'.repeat(40) },
        { id: 'qwen3-vl-4b', revision: 'b'.repeat(40) },
      ];
      const header = { requestId: request.requestId, tier: this.#o.tier, precision: this.#precision(), models, faces };
      return { status: 200, body: buildFrames(header, blobs), contentType: FRAMES_CONTENT_TYPE, note };
    } finally {
      this.#release('gpu');
    }
  }

  /** POST /v1/read-text(§16.4.2・§16.13): 切り出しの中央の 1/3 の平均の色で筋書きの表を引く。vlm は gpu、ocr は cpu の通り道。 */
  async #readText(contentType: string | undefined, body: Buffer, faults: readonly Fault[], status503: Fault | undefined): Promise<Reply> {
    if (mediaType(contentType) !== FRAMES_CONTENT_TYPE) throw new BadRequest();
    const frames = readFrames(body);
    if (!frames.ok) throw new BadRequest();
    const request = parseReadText(frames.header, frames.blobs);
    const lane: Lane = request.reader === 'vlm' ? 'gpu' : 'cpu';
    if (this.state === 'loading') return errorReply(503, 'loading');
    if (status503 !== undefined) return errorReply(503, code503(status503));
    if (request.reader === 'ocr' && this.#ocr.disabled) return errorReply(503, 'ocrStart');
    const token = this.#acquire(lane, request.requestId);
    if (token === null) return errorReply(409, 'busy');
    const note = { reader: request.reader, ...this.#laneNote(lane) };
    try {
      if (!(await this.#wait(this.#o.scenario.laneDelayMs?.[lane] ?? 0, token))) return errorReply(503, 'cancelled');
      const model = request.reader === 'vlm' ? { id: 'qwen3-vl-4b', revision: 'b'.repeat(40) } : FAKE_OCR_MODEL;
      if (request.reader === 'ocr' && !this.#ocr.started) {
        // 起動の試み(ocr_proc.py の _start と _start_failed)。
        if (this.#ocr.attempts < (this.#o.scenario.ocrStartFailures ?? 0)) {
          this.#ocr.attempts++;
          this.#ocr.failures++;
          if (this.#ocr.failures >= 2) {
            this.#ocr.disabled = true;
            return errorReply(503, 'ocrStart');
          }
          return { ...json(200, { requestId: request.requestId, status: 'modelFailed', model }), note };
        }
        this.#ocr.started = true;
        this.#ocr.failures = 0;
      }
      const forced = faults.find((f) => f.action === 'badFormat' || f.action === 'modelFailed' || f.action === 'timeout');
      if (forced !== undefined) return { ...json(200, { requestId: request.requestId, status: forced.action, model }), note };
      const entry = readTextEntry(this.#o.scenario, centerMean(request.rgb, request.width, request.height));
      const out: Record<string, unknown> = { requestId: request.requestId, status: 'ok', model };
      if (request.reader === 'vlm') {
        const v = entry?.vlm;
        const readable = v !== undefined && v.readable !== false;
        const items = Object.fromEntries(Object.entries(readable ? (v.items ?? {}) : {}).filter(([k]) => request.itemKeys.includes(k)));
        const arrow = request.direction === 'none' || v?.arrow === undefined ? { kind: 'none' } : v.arrow;
        out['vlm'] = { readable, lines: readable ? [...v.lines] : [], items, arrow };
      } else {
        const w = request.width;
        const h = request.height;
        out['ocr'] = { lines: (entry?.ocr ?? []).map((l) => ({ text: l.text, score: l.score ?? 0.95, poly: [[0, 0], [w, 0], [w, h], [0, h]], vertical: l.vertical ?? false })) };
      }
      return { ...json(200, out), note };
    } finally {
      this.#release(lane);
    }
  }
}

/** 切り出しの中央の 1/3(横と縦の [1/3, 2/3) の画素)の平均の色。 */
export function centerMean(rgb: Uint8Array, width: number, height: number): Rgb {
  const x0 = Math.floor(width / 3);
  const x1 = Math.max(x0 + 1, Math.ceil((2 * width) / 3));
  const y0 = Math.floor(height / 3);
  const y1 = Math.max(y0 + 1, Math.ceil((2 * height) / 3));
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = y0; y < y1 && y < height; y++) {
    for (let x = x0; x < x1 && x < width; x++) {
      const i = (y * width + x) * 3;
      sum[0]! += rgb[i]!;
      sum[1]! += rgb[i + 1]!;
      sum[2]! += rgb[i + 2]!;
      n++;
    }
  }
  return n === 0 ? [0, 0, 0] : [sum[0]! / n, sum[1]! / n, sum[2]! / n];
}

/** read-text の読み手を、数えの名前(Fault の on)にする。見出しが読めなければ null(数えない)。 */
function peekReader(contentType: string | undefined, body: Buffer): 'readTextVlm' | 'readTextOcr' | null {
  if (mediaType(contentType) !== FRAMES_CONTENT_TYPE) return null;
  const frames = readFrames(body);
  if (!frames.ok) return null;
  const reader = frames.header['reader'];
  return reader === 'vlm' ? 'readTextVlm' : reader === 'ocr' ? 'readTextOcr' : null;
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** 前後の空白を除いて 1〜limit 字。改行は newline のときだけ、他の制御文字は拒む(protocol.py の _text)。 */
function isText(v: unknown, limit: number, newline = false): v is string {
  if (typeof v !== 'string' || v.trim() === '' || [...v.trim()].length > limit) return false;
  // eslint-disable-next-line no-control-regex
  return !(newline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x08\x0a-\x1f\x7f]/).test(v);
}

const hasExactKeys = (v: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));

interface PlateDetectRequest {
  readonly requestId: number;
  readonly groups: readonly string[];
  readonly threshold: number;
  readonly faces: readonly { readonly face: number; readonly rgb: Buffer }[];
}

/** プレートを探す要求の見出しと塊を確かめる(protocol.py の parse_plate_detect と同じ規則)。 */
function parsePlateDetect(header: Record<string, unknown>, blobs: readonly Buffer[]): PlateDetectRequest {
  if (!hasExactKeys(header, PLATE_KEYS)) throw new BadRequest();
  const { requestId, faceSize, threshold, groups, faces } = header;
  if (!isRequestId(requestId) || faceSize !== FACE_SIZE) throw new BadRequest();
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new BadRequest();
  if (!Array.isArray(groups) || groups.length < 1 || groups.length > PLATE_GROUPS_MAX) throw new BadRequest();
  const ids: string[] = [];
  for (const g of groups as unknown[]) {
    if (!isRecord(g) || !hasExactKeys(g, ['id', 'prompt', 'samWord'])) throw new BadRequest();
    if (typeof g['id'] !== 'string' || !GROUP_ID_RE.test(g['id']) || !isText(g['prompt'], 500, true) || typeof g['samWord'] !== 'string' || !SAM_WORD_RE.test(g['samWord'])) throw new BadRequest();
    if (ids.includes(g['id'])) throw new BadRequest();
    ids.push(g['id']);
  }
  if (!Array.isArray(faces) || faces.length < 1 || faces.length > 6 || faces.length !== blobs.length) throw new BadRequest();
  const seenFaces = new Set<number>();
  const seenBlobs = new Set<number>();
  const out: { face: number; rgb: Buffer }[] = [];
  for (const f of faces as unknown[]) {
    if (!isRecord(f) || !hasExactKeys(f, ['face', 'blob'])) throw new BadRequest();
    const { face, blob } = f;
    if (!isInt(face) || face < 0 || face >= PLATE_FACES_MAX || seenFaces.has(face)) throw new BadRequest();
    if (!isInt(blob) || blob < 0 || blob >= blobs.length || seenBlobs.has(blob)) throw new BadRequest();
    const rgb = blobs[blob]!;
    if (rgb.byteLength !== FACE_BYTES) throw new BadRequest();
    seenFaces.add(face);
    seenBlobs.add(blob);
    out.push({ face, rgb });
  }
  return { requestId, groups: ids, threshold, faces: out };
}

interface ReadTextRequest {
  readonly requestId: number;
  readonly reader: 'vlm' | 'ocr';
  readonly width: number;
  readonly height: number;
  readonly rgb: Buffer;
  readonly itemKeys: readonly string[];
  readonly direction: string;
}

/** 文字を読む要求の見出しと塊を確かめる(protocol.py の parse_read_text と同じ規則。items・hint・direction は vlm だけ)。 */
function parseReadText(header: Record<string, unknown>, blobs: readonly Buffer[]): ReadTextRequest {
  const reader = header['reader'];
  if (reader !== 'vlm' && reader !== 'ocr') throw new BadRequest();
  const keys = Object.keys(header);
  const optional = keys.filter((k) => !READ_KEYS.includes(k));
  if (!READ_KEYS.every((k) => Object.hasOwn(header, k)) || (optional.length > 0 && (reader !== 'vlm' || !optional.every((k) => READ_VLM_OPTIONAL.includes(k))))) throw new BadRequest();
  const { requestId, width, height, script, vertical } = header;
  if (!isRequestId(requestId)) throw new BadRequest();
  if (!isInt(width) || !isInt(height) || width < 1 || height < 1 || width > READ_LONG_SIDE_MAX || height > READ_LONG_SIDE_MAX) throw new BadRequest();
  if (typeof script !== 'string' || !SCRIPTS.includes(script) || typeof vertical !== 'boolean') throw new BadRequest();
  if (blobs.length !== 1 || blobs[0]!.byteLength !== width * height * 3) throw new BadRequest();
  const itemKeys: string[] = [];
  if (header['items'] !== undefined) {
    const items = header['items'];
    if (!Array.isArray(items) || items.length < 1 || items.length > 16) throw new BadRequest();
    for (const it of items as unknown[]) {
      if (!isRecord(it) || !hasExactKeys(it, ['key', 'name']) || typeof it['key'] !== 'string' || !ITEM_KEY_RE.test(it['key']) || !isText(it['name'], 64)) throw new BadRequest();
      if (itemKeys.includes(it['key'])) throw new BadRequest();
      itemKeys.push(it['key']);
    }
  }
  const hint = header['hint'] ?? '';
  if (typeof hint !== 'string' || [...hint.trim()].length > 500 || (hint.trim() !== '' && !isText(hint, 500, true))) throw new BadRequest();
  const direction = header['direction'] ?? 'none';
  if (typeof direction !== 'string' || !DIRECTIONS.includes(direction)) throw new BadRequest();
  return { requestId, reader, width, height, rgb: blobs[0]!, itemKeys, direction };
}

function code503(f: Fault): string {
  return f.action === 'modelFailedStatus' ? 'modelFailed' : f.action;
}

/** 本文を length バイトまで読む(超えた分は読まない)。接続が切れたら読めた分を返す。 */
function readBody(req: IncomingMessage, length: number): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const done = (): void => resolve(Buffer.concat(chunks, Math.min(total, length)));
    if (length === 0) {
      req.resume();
      resolve(Buffer.alloc(0));
      return;
    }
    req.on('data', (c: Buffer) => {
      if (total < length) chunks.push(c.subarray(0, length - total));
      total += c.byteLength;
    });
    req.on('end', done);
    req.on('error', done);
    req.on('aborted', done);
  });
}

/** 標準入力の 1 行目(80 バイトまで)。改行の後の分は返さず、以後の読みは end を待つだけにする。 */
export function readKeyLine(stdin: NodeJS.ReadableStream): Promise<string | null> {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    let settled = false;
    const finish = (v: string | null): void => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    stdin.on('data', (chunk: Buffer) => {
      if (settled) return;
      buf = Buffer.concat([buf, chunk]);
      const nl = buf.indexOf(0x0a);
      if (nl >= 0) finish(buf.subarray(0, nl).toString('latin1').replace(/\r$/, ''));
      else if (buf.byteLength > 80) finish(null);
    });
    stdin.on('end', () => finish(null));
  });
}
