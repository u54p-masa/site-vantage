// 偽の推論の部品の `serve`(詳細設計 §15.2・§15.3.2・§15.11)。本物(inference/src/sv_inference/server.py・protocol.py)と同じ口・拒否の順・応答の形で、
// 切り出しだけを色で決める(segment.ts)。準備の行を書いたこのプロセス自身が 127.0.0.1 で待ち受ける(Linux の待ち受けの確かめが pid と inode を突き合わせるため)。
// 鍵は標準入力の 1 行目から読み、標準入力の終わりで止まる。アクセスログ・画像・鍵を出さない。
import { appendFileSync, readFileSync } from 'node:fs';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { type Fault, FaultCounter, type Scenario, promptColor } from './scenario.ts';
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

type Op = 'hello' | 'health' | 'translate' | 'segment' | 'cancel' | 'shutdown';

interface Reply {
  readonly status: number;
  readonly body: Buffer;
  readonly contentType: string;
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
  #busy = false;
  #current: { requestId: number; cancelled: boolean } | null = null;
  /** 拒否の種別 → 回数(機能設計 §14.3.4。種別と回数だけを残す)。 */
  readonly rejects = new Map<string, number>();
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
    return this.#busy ? 'busy' : 'idle';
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
    if (values('transfer-encoding').length > 0 || lengths.length !== 1 || !DIGITS_RE.test(lengths[0]!) || Number(lengths[0]) > BODY_MAX) return this.#reject(req, res, 'bodyLimit', 413);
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
      faults = routed === null ? [] : this.#faults.next(routed);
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
    this.#log({ method, path, status: reply.status });
    res.writeHead(reply.status, { 'Content-Type': reply.contentType, 'Content-Length': String(reply.body.byteLength), 'X-SV-Signature': signature, Connection: 'close' });
    res.end(reply.body);
  }

  #route(method: string, path: string): Op | null {
    const routes: Record<string, Op> = {
      'POST /v1/hello': 'hello',
      'GET /v1/health': 'health',
      'POST /v1/translate': 'translate',
      'POST /v1/segment': 'segment',
      'POST /v1/cancel': 'cancel',
      'POST /v1/shutdown': 'shutdown',
    };
    return routes[`${method} ${path}`] ?? null;
  }

  async #dispatch(op: Op, contentType: string | undefined, body: Buffer, faults: readonly Fault[]): Promise<Reply> {
    const status503 = faults.find((f) => f.action === 'gpuMemory' || f.action === 'loading' || f.action === 'modelFailedStatus');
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
        const found = this.#current !== null && this.#current.requestId === requestId;
        if (found) this.#current!.cancelled = true;
        return json(200, { found });
      }
      case 'translate': {
        if (mediaType(contentType) !== JSON_TYPE) throw new BadRequest();
        const { text } = parseJson(body, ['text']);
        if (typeof text !== 'string' || text.trim() === '' || text.length > WORD_MAX) throw new BadRequest();
        if (this.state === 'loading') return errorReply(503, 'loading');
        if (status503 !== undefined) return errorReply(503, code503(status503));
        if (this.#busy) return errorReply(409, 'busy');
        return json(200, { phrase: this.#o.scenario.translate?.[text] ?? text.trim().toLowerCase() });
      }
      case 'segment':
        return this.#segment(contentType, body, faults, status503);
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
    if (this.#busy) return errorReply(409, 'busy');
    this.#busy = true;
    const token = { requestId: request.requestId, cancelled: false };
    this.#current = token;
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
      this.#busy = false;
      this.#current = null;
    }
  }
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
