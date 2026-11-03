// inference-client.ts(詳細設計 §15.2)。偽の相手は試験の中で 127.0.0.1:0 に立てる http.createServer で、応答の署名は hmac.ts で作る
// (hmac.ts 自体は hmac.test.ts が試験ベクトルで確かめる)。要求の署名の期待は node:crypto の createHmac で作る。
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signResponse } from '../../../src/main/ai/hmac.ts';
import { buildFrames } from '../../../src/main/ai/frames.ts';
import {
  type ClientResult, type InferenceConnection, OTHER_RESPONSE_MAX, SEGMENT_RESPONSE_MAX, cancel, health, hello, plateDetect, readText, segment, shutdown, translate,
} from '../../../src/main/ai/inference-client.ts';
import { readFrames } from '../../../src/main/ai/frames.ts';

const KEY = Buffer.from('SV-SECRET-KEY-MARKER-0123456789!', 'latin1');
expect(KEY.byteLength).toBe(32);

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage['headers'];
  readonly body: Buffer;
  readonly remotePort: number;
}

type Handler = (req: IncomingMessage, body: Buffer, res: ServerResponse) => void;

interface Fake {
  readonly port: number;
  readonly seen: Seen[];
  readonly sockets: Set<Socket>;
  handler: Handler;
  close(): Promise<void>;
}

const servers: Fake[] = [];

async function fakeServer(handler: Handler): Promise<Fake> {
  const seen: Seen[] = [];
  const sockets = new Set<Socket>();
  const fake = { seen, sockets, handler } as Fake & { server: Server };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body, remotePort: req.socket.remotePort ?? 0 });
      fake.handler(req, body, res);
    });
  });
  server.on('connection', (s: Socket) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  Object.assign(fake, {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise<void>((r) => {
      for (const s of sockets) s.destroy();
      server.close(() => r());
    }),
  });
  servers.push(fake);
  return fake;
}

/** 署名を付けて返す(nonce は要求のもの)。 */
function reply(req: IncomingMessage, res: ServerResponse, status: number, body: Buffer | string, opts: { sign?: 'ok' | 'none' | 'flip' | { nonce?: string; status?: number }; type?: string } = {}): void {
  const b = typeof body === 'string' ? Buffer.from(body) : body;
  const nonce = String(req.headers['x-sv-nonce']);
  const headers: Record<string, string> = { 'Content-Type': opts.type ?? 'application/json', 'Content-Length': String(b.byteLength) };
  const sign = opts.sign ?? 'ok';
  if (sign === 'ok') headers['X-SV-Signature'] = signResponse(KEY, { nonce, status, body: b });
  else if (sign === 'flip') {
    const s = signResponse(KEY, { nonce, status, body: b });
    headers['X-SV-Signature'] = (s[0] === '0' ? '1' : '0') + s.slice(1);
  } else if (sign !== 'none') headers['X-SV-Signature'] = signResponse(KEY, { nonce: sign.nonce ?? nonce, status: sign.status ?? status, body: b });
  res.writeHead(status, headers);
  res.end(b);
}

const conn = (port: number, offsetMs = 0): InferenceConnection => ({ port, key: KEY, offsetMs });
const HEALTH = { state: 'idle', tier: 2, precision: 'bf16', form: 'native', models: [{ id: 'sam3.1', revision: 'abc', place: 'gpu' }], gpuMemoryUsedMiB: 1200 };
/** 偽の時計の下でも実の入出力を回して待つ(vi.waitFor は偽の時計を進めてしまう)。 */
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 2000 && !cond(); i++) await new Promise((r) => setImmediate(r));
  expect(cond()).toBe(true);
}
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const s of servers.splice(0)) await s.close();
});

/** 切り出しの応答の本文(面 1 つ・物 1 つ)。 */
function segmentBody(requestId: number): Buffer {
  const mask = new Uint8Array(127_008).fill(0x80);
  return Buffer.from(buildFrames({ requestId, tier: 2, precision: 'bf16', faces: [{ face: 0, status: 'ok', objects: [{ score: 0.9, box: [1, 2, 3, 4], mask: 0 }], boxesInvalid: 0, boxesOverLimit: 0 }] }, [mask]));
}

const segReq = (requestId = 5) => ({ requestId, method: 'word' as const, text: 'chair', threshold: 0.5, faceSize: 1008, faces: [{ face: 0, rgb: new Uint8Array(12).fill(7) }] });

describe('inference-client.ts', () => {
  it('UT-1619 署名の付いた要求を 127.0.0.1 へ直接送る', async () => {
    const fake = await fakeServer((req, body, res) => {
      if (req.url === '/v1/health') reply(req, res, 200, JSON.stringify(HEALTH));
      else if (req.url === '/v1/translate') reply(req, res, 200, JSON.stringify({ phrase: 'fire extinguisher' }));
      else {
        const id = 5;
        reply(req, res, 200, segmentBody(id), { type: 'application/x-sv-frames' });
      }
    });
    const c = conn(fake.port);
    expect((await health(c)).ok).toBe(true);
    expect(await translate(c, '消火器')).toEqual({ ok: true, value: { phrase: 'fire extinguisher' } });
    const seg = await segment(c, segReq());
    expect(seg.ok).toBe(true);
    if (seg.ok) {
      expect(seg.value.faces[0]?.objects[0]?.mask.byteLength).toBe(127_008);
      expect(seg.value.faces[0]?.objects[0]?.box).toEqual([1, 2, 3, 4]);
    }
    expect(fake.seen).toHaveLength(3);
    const nonces = new Set<string>();
    for (const s of fake.seen) {
      expect(s.headers.host).toBe(`127.0.0.1:${fake.port}`);
      const nonce = String(s.headers['x-sv-nonce']);
      expect(nonce).toMatch(/^[0-9a-f]{32}$/);
      nonces.add(nonce);
      const canonical = ['SV1-REQ', s.method, s.url, String(s.headers.host), String(s.headers['x-sv-time']), nonce, sha(s.body)].join('\n');
      expect(s.headers['x-sv-signature']).toBe(createHmac('sha256', KEY).update(canonical).digest('hex'));
      expect(s.url.includes('?')).toBe(false);
      expect(s.headers['content-length']).toBe(String(s.body.byteLength));
    }
    expect(nonces.size).toBe(3);
    // 要求ごとに別の接続(agent: false)。
    expect(new Set(fake.seen.map((s) => s.remotePort)).size).toBe(3);
    // 本文の無い health にも Content-Length: 0 を付ける。
    expect(fake.seen[0]?.headers['content-length']).toBe('0');
  });

  it('UT-1620 hello の serverTime から時刻の差を求め、以後の X-SV-Time を補正する', async () => {
    const T = 1_700_000_000_000;
    const now = (): number => T;
    for (const [delta, expected] of [[45_000, '1700000045000'], [-45_000, '1699999955000'], [0, '1700000000000']] as const) {
      const fake = await fakeServer((req, body, res) => {
        if (req.url === '/v1/hello') {
          const { challenge } = JSON.parse(body.toString()) as { challenge: string };
          reply(req, res, 200, JSON.stringify({ apiVersion: 1, port: fake.port, pid: 42, form: 'native', challenge, serverTime: T + delta }));
        } else reply(req, res, 200, JSON.stringify(HEALTH));
      });
      const h = await hello(conn(fake.port), 'ab'.repeat(16), { now });
      expect(h.ok).toBe(true);
      if (!h.ok) return;
      expect(h.value.offsetMs).toBe(delta);
      expect(h.value.challenge).toBe('ab'.repeat(16));
      expect((await health(conn(fake.port, h.value.offsetMs), { now })).ok).toBe(true);
      expect(fake.seen[0]?.headers['x-sv-time']).toBe('1700000000000');
      expect(fake.seen[1]?.headers['x-sv-time']).toBe(expected);
    }
  });

  it('UT-1621 応答の署名が無い・合わない・使い回しなら inferenceResponse', async () => {
    let mode: string = 'a';
    let lastNonce = '';
    const fake = await fakeServer((req, body, res) => {
      const b = JSON.stringify(HEALTH);
      const nonce = String(req.headers['x-sv-nonce']);
      if (mode === 'a') reply(req, res, 200, b);
      else if (mode === 'b') reply(req, res, 200, b, { sign: 'none' });
      else if (mode === 'c') reply(req, res, 200, b, { sign: 'flip' });
      else if (mode === 'd') reply(req, res, 200, b, { sign: { nonce: lastNonce } });
      else if (mode === 'e') reply(req, res, 503, JSON.stringify({ error: 'loading' }), { sign: { status: 200 } });
      else reply(req, res, Number(mode), '', { sign: 'none' });
      lastNonce = nonce;
    });
    const results: Record<string, ClientResult<unknown>> = {};
    for (const m of ['a', 'b', 'c', 'd', 'e', '401', '403', '413', '421', '429']) {
      mode = m;
      results[m] = await health(conn(fake.port));
    }
    expect(results['a']?.ok).toBe(true);
    for (const m of ['b', 'c', 'd', 'e', '401', '403', '413', '421', '429']) expect(results[m], m).toEqual({ ok: false, error: { kind: 'response', fatal: true } });
  });

  it('UT-1622 応答の本文の上限は切り出し 64 MiB・他は 1 MiB で、超えたら読みを切る', async () => {
    // 送り続ける量。ループバックのソケットのバッファより十分大きくし、残りを読まないことを送れた量で確かめる。
    const EXTRA = 64 * 1024 * 1024;
    const zeros = (n: number): Buffer => Buffer.alloc(n);
    const written = { bytes: 0, closed: false };
    let mode = 'a';
    const fake = await fakeServer((req, body, res) => {
      const nonce = String(req.headers['x-sv-nonce']);
      if (mode === 'a') {
        // 64 MiB ちょうどの枠(塊で埋める。見出しの数字の桁で長さが変わるので合わせ直す)。
        const header = { requestId: 5, tier: 2, precision: 'bf16', faces: [] };
        let pad = SEGMENT_RESPONSE_MAX - 200;
        for (let i = 0; i < 4; i++) pad += SEGMENT_RESPONSE_MAX - buildFrames(header, [new Uint8Array(pad)]).byteLength;
        const body64 = Buffer.from(buildFrames(header, [new Uint8Array(pad)]));
        expect(body64.byteLength).toBe(SEGMENT_RESPONSE_MAX);
        reply(req, res, 200, body64, { type: 'application/x-sv-frames' });
      } else if (mode === 'c') {
        // 1 MiB ちょうどの health(JSON の後ろを空白で埋める)。
        const j = JSON.stringify(HEALTH);
        reply(req, res, 200, Buffer.from(j + ' '.repeat(OTHER_RESPONSE_MAX - j.length)));
      } else {
        // 上限 + 1 を超えて送り続ける(長さを宣言しない)。
        const limit = mode === 'b' ? SEGMENT_RESPONSE_MAX : OTHER_RESPONSE_MAX;
        const total = limit + EXTRA;
        // 上限を超えた時点で切るので、署名は検めない(形だけ整える)。
        res.writeHead(200, { 'X-SV-Signature': signResponse(KEY, { nonce, status: 200, body: null }) });
        written.bytes = 0;
        written.closed = false;
        res.on('close', () => (written.closed = true));
        const chunk = zeros(64 * 1024);
        const pump = (): void => {
          while (written.bytes < total && !written.closed) {
            written.bytes += chunk.byteLength;
            if (!res.write(chunk)) {
              res.once('drain', pump);
              return;
            }
          }
          if (!written.closed) res.end();
        };
        pump();
      }
    });
    mode = 'a';
    expect((await segment(conn(fake.port), segReq())).ok).toBe(true);
    mode = 'c';
    expect((await health(conn(fake.port))).ok).toBe(true);
    for (const m of ['b', 'd']) {
      mode = m;
      const r = m === 'b' ? await segment(conn(fake.port), segReq()) : await health(conn(fake.port));
      expect(r, m).toEqual({ ok: false, error: { kind: 'response', fatal: true } });
      await vi.waitFor(() => expect(written.closed).toBe(true));
      const limit = m === 'b' ? SEGMENT_RESPONSE_MAX : OTHER_RESPONSE_MAX;
      expect(written.bytes).toBeLessThan(limit + EXTRA);
    }
  });

  it('UT-1623 要求の種類ごとの時間切れ', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fake = await fakeServer(() => undefined); // 応答を返さない
    const c = conn(fake.port);
    const ops: [string, number, () => Promise<ClientResult<unknown>>][] = [
      ['hello', 5_000, () => hello(c, 'ab'.repeat(16))],
      ['health', 5_000, () => health(c)],
      ['translate', 60_000, () => translate(c, 'x')],
      ['segment', 300_000, () => segment(c, segReq())],
      ['cancel', 5_000, () => cancel(c, 5)],
      ['shutdown', 5_000, () => shutdown(c)],
    ];
    for (const [name, limit, run] of ops) {
      let result: ClientResult<unknown> | undefined;
      void run().then((r) => (result = r));
      await until(() => fake.sockets.size === 1);
      await vi.advanceTimersByTimeAsync(limit - 1);
      expect(result, name).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(result, name).toEqual({ ok: false, error: { kind: 'timeout', fatal: false } });
      // 接続を切る。
      await until(() => fake.sockets.size === 0);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('UT-1624 状態のコードの読み分け', async () => {
    let status = 400;
    let error = 'badRequest';
    const fake = await fakeServer((req, body, res) => reply(req, res, status, JSON.stringify({ error })));
    const cases: [number, string, string, boolean][] = [
      [400, 'badRequest', 'badRequest', true],
      [409, 'busy', 'busy', true],
      [503, 'loading', 'loading', false],
      [503, 'gpuMemory', 'gpuMemory', false],
      [503, 'cancelled', 'cancelled', false],
      [503, 'modelFailed', 'modelFailed', false],
      // 状態と種別の組が表に無ければ形の不正。
      [503, 'busy', 'response', true],
      [500, 'loading', 'response', true],
    ];
    for (const [s, e, kind, fatal] of cases) {
      status = s;
      error = e;
      expect(await segment(conn(fake.port), segReq()), `${s} ${e}`).toEqual({ ok: false, error: { kind, fatal } });
    }
  });

  it('UT-1625 Electron の net と通信専用セッションを使わない', () => {
    const src = readFileSync(join(process.cwd(), 'src/main/ai/inference-client.ts'), 'utf8');
    expect(src).toMatch(/from 'node:http'/);
    expect(src).toMatch(/agent: false/);
    expect(src).not.toMatch(/from 'electron'/);
    expect(src).not.toMatch(/net\.request/);
    expect(src).not.toMatch(/fromPartition/);
    expect(src).toMatch(/'127\.0\.0\.1'/);
    expect(src).not.toMatch(/localhost/);
  });

  it('UT-1626 失敗と例外に鍵が出ない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const logs: unknown[] = [];
    for (const m of ['log', 'warn', 'error', 'info', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a));
    const collected: unknown[] = [];
    // 接続の拒否(閉じたポート)。
    const closed = await fakeServer(() => undefined);
    const closedPort = closed.port;
    await closed.close();
    servers.splice(servers.indexOf(closed), 1);
    collected.push(await health(conn(closedPort)));
    // 時間切れ。
    const silent = await fakeServer(() => undefined);
    const p = health(conn(silent.port));
    await until(() => silent.sockets.size === 1);
    await vi.advanceTimersByTimeAsync(5_000);
    collected.push(await p);
    // 署名の誤り・本文の上限超え・JSON の誤り。
    let mode = 'sig';
    const fake = await fakeServer((req, body, res) => {
      if (mode === 'sig') reply(req, res, 200, JSON.stringify(HEALTH), { sign: 'flip' });
      else if (mode === 'big') reply(req, res, 200, Buffer.alloc(OTHER_RESPONSE_MAX + 1));
      else reply(req, res, 200, '{not json');
    });
    for (const m of ['sig', 'big', 'json']) {
      mode = m;
      collected.push(await health(conn(fake.port)));
    }
    let thrown: unknown[] = [];
    try {
      await health({ port: -1, key: KEY, offsetMs: 0 });
    } catch (e) {
      thrown = [String(e), (e as Error).stack];
    }
    const text = JSON.stringify([collected, logs, thrown]);
    for (const form of [KEY.toString('latin1'), KEY.toString('hex'), KEY.toString('base64')]) expect(text.includes(form)).toBe(false);
    expect(collected.every((r) => (r as ClientResult<unknown>).ok === false)).toBe(true);
  });

  it('UT-W904 通信の失敗の分岐(例外が外へ出ず、ソケットとタイマが残らない)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let mode = 'cut';
    const fake = await fakeServer((req, body, res) => {
      if (mode === 'cut') {
        res.writeHead(200, { 'Content-Length': '100' });
        res.write('{"state"');
        setImmediate(() => req.socket.destroy());
      } else if (mode === 'short') {
        res.writeHead(200, { 'Content-Length': '1000', 'X-SV-Signature': '0'.repeat(64) });
        res.write('{}');
        setImmediate(() => res.socket?.end());
      } else if (mode === 'json') reply(req, res, 200, '{"state":');
      else if (mode === 'unknownKey') reply(req, res, 200, JSON.stringify({ ...HEALTH, extra: 1 }));
      // abort は応答しない
    });
    // 接続の拒否。
    const gone = await fakeServer(() => undefined);
    const gonePort = gone.port;
    await gone.close();
    servers.splice(servers.indexOf(gone), 1);
    expect(await health(conn(gonePort))).toEqual({ ok: false, error: { kind: 'network', fatal: false } });
    expect(vi.getTimerCount()).toBe(0);
    for (const [m, kind] of [['cut', 'network'], ['short', 'network'], ['json', 'response'], ['unknownKey', 'response']] as const) {
      mode = m;
      const r = await health(conn(fake.port));
      expect(r, m).toEqual({ ok: false, error: { kind, fatal: kind === 'response' } });
      expect(vi.getTimerCount(), m).toBe(0);
      await until(() => fake.sockets.size === 0);
    }
    // signal の取り消し(送る前と送った後)。
    mode = 'abort';
    const pre = new AbortController();
    pre.abort();
    expect(await health(conn(fake.port), { signal: pre.signal })).toEqual({ ok: false, error: { kind: 'aborted', fatal: false } });
    const ac = new AbortController();
    const p = health(conn(fake.port), { signal: ac.signal });
    await until(() => fake.sockets.size === 1);
    ac.abort();
    expect(await p).toEqual({ ok: false, error: { kind: 'aborted', fatal: false } });
    expect(vi.getTimerCount()).toBe(0);
    await until(() => fake.sockets.size === 0);
    // 宣言した長さが上限を超えれば読まずに切る。
    mode = 'big';
    fake.handler = (req, body, res) => {
      res.writeHead(200, { 'Content-Length': String(OTHER_RESPONSE_MAX + 1) });
      res.write('x');
    };
    expect(await health(conn(fake.port))).toEqual({ ok: false, error: { kind: 'response', fatal: true } });
    await until(() => fake.sockets.size === 0);
    // 切り出しの応答の見出しの形の誤り(requestId の違い・塊の番号の外)。
    for (const header of [
      { requestId: 6, tier: 2, precision: 'bf16', faces: [] },
      { requestId: 5, tier: 2, precision: 'bf16', faces: [{ face: 0, status: 'ok', objects: [{ score: 1, mask: 3 }], boxesInvalid: 0, boxesOverLimit: 0 }] },
      { requestId: 5, tier: 2, precision: 'bf16', faces: [{ face: 0, status: 'odd', objects: [], boxesInvalid: 0, boxesOverLimit: 0 }] },
      { requestId: 5, tier: 2, precision: 'bf16', faces: [{ face: 0, status: 'ok', objects: [{ score: 1, mask: 0, box: [1, 2] }], boxesInvalid: 0, boxesOverLimit: 0 }] },
    ]) {
      fake.handler = (req, body, res) => reply(req, res, 200, Buffer.from(buildFrames(header, [new Uint8Array(4)])));
      expect(await segment(conn(fake.port), segReq(5))).toEqual({ ok: false, error: { kind: 'response', fatal: true } });
    }
    // 箱の無い物は box を持たない。
    fake.handler = (req, body, res) =>
      reply(req, res, 200, Buffer.from(buildFrames({ requestId: 5, tier: 2, precision: 'bf16', faces: [{ face: 1, status: 'ok', objects: [{ score: 1, mask: 0 }], boxesInvalid: 0, boxesOverLimit: 0 }] }, [new Uint8Array(4)])));
    const seg = await segment(conn(fake.port), segReq(5));
    expect(seg.ok && seg.value.faces[0]?.objects[0] && !('box' in seg.value.faces[0].objects[0])).toBe(true);
    // cancel・shutdown の 200 の形。
    fake.handler = (req, body, res) => reply(req, res, 200, req.url === '/v1/cancel' ? '{"found":true}' : '{}');
    expect(await cancel(conn(fake.port), 5)).toEqual({ ok: true, value: { found: true } });
    expect(await shutdown(conn(fake.port))).toEqual({ ok: true, value: {} });
    fake.handler = (req, body, res) => reply(req, res, 200, '{"found":1}');
    expect((await cancel(conn(fake.port), 5)).ok).toBe(false);
    expect((await shutdown(conn(fake.port))).ok).toBe(false);
    expect((await translate(conn(fake.port), 'x')).ok).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  describe('プレートの読み取りの口(詳細設計 §16.4.2)', () => {
    const pdReq = (requestId = 7) => ({ requestId, faceSize: 4, faces: [{ face: 0, rgb: new Uint8Array(48).fill(1) }, { face: 3, rgb: new Uint8Array(48).fill(2) }], groups: [{ id: 'room-sign', prompt: 'room sign', samWord: 'sign' }], threshold: 0.4 });
    const rtReq = (reader: 'vlm' | 'ocr', requestId = 8) => ({
      requestId, reader, width: 2, height: 1, rgb: new Uint8Array(6).fill(9), script: 'mixed' as const, vertical: true,
      ...(reader === 'vlm' ? { items: [{ key: 'model', name: '型番' }], hint: 'h', direction: 'arrow' as const } : {}),
    });
    const pdHeader = (requestId: number, over: Record<string, unknown> = {}) => ({
      requestId, tier: 2, precision: 'bf16', models: [{ id: 'qwen3-vl-4b', revision: 'r' }],
      faces: [{ face: 0, status: 'ok', plates: [{ box: [1, 2, 3, 4], groups: [{ id: 'room-sign', score: 0.8 }], mask: 0 }], boxesInvalid: 1, boxesOverLimit: 0 }, { face: 3, status: 'modelFailed', plates: [], boxesInvalid: 0, boxesOverLimit: 0 }],
      ...over,
    });
    const vlm = { readable: true, lines: ['101 会議室'], items: { model: 'X' }, arrow: { kind: 'one', angleDeg: 90 } };
    const ocrLine = { text: '101', score: 0.9, poly: [[0, 0], [1, 0], [1, 1], [0, 1]], vertical: false };

    it('plate-detect は枠の形で送り、面とプレートとマスクを読む。read-text は枠の形で送り JSON を読む', async () => {
      let respond: (req: IncomingMessage, body: Buffer, res: ServerResponse) => void = () => undefined;
      const fake = await fakeServer((req, body, res) => respond(req, body, res));
      const c = conn(fake.port);
      respond = (req, _b, res) => reply(req, res, 200, Buffer.from(buildFrames(pdHeader(7), [new Uint8Array(2).fill(0xff)])), { type: 'application/x-sv-frames' });
      const pd = await plateDetect(c, pdReq());
      expect(pd).toEqual({
        ok: true,
        value: {
          requestId: 7, tier: 2, precision: 'bf16', models: [{ id: 'qwen3-vl-4b', revision: 'r' }],
          faces: [
            { face: 0, status: 'ok', plates: [{ box: [1, 2, 3, 4], groups: [{ id: 'room-sign', score: 0.8 }], mask: Buffer.from([0xff, 0xff]) }], boxesInvalid: 1, boxesOverLimit: 0 },
            { face: 3, status: 'modelFailed', plates: [], boxesInvalid: 0, boxesOverLimit: 0 },
          ],
        },
      });
      const sent = readFrames(fake.seen[0]!.body);
      expect(fake.seen[0]?.url).toBe('/v1/plate-detect');
      expect(fake.seen[0]?.headers['content-type']).toBe('application/x-sv-frames');
      expect(sent.ok && sent.header).toMatchObject({ requestId: 7, faceSize: 4, faces: [{ face: 0, blob: 0 }, { face: 3, blob: 1 }], groups: [{ id: 'room-sign', prompt: 'room sign', samWord: 'sign' }], threshold: 0.4 });
      expect(sent.ok && sent.blobs.map((b) => b.byteLength)).toEqual([48, 48]);
      // read-text の vlm と ocr。
      respond = (req, body, res) => {
        const f = readFrames(body);
        const h = f.ok ? (f.header as { requestId: number; reader: string }) : { requestId: 0, reader: '' };
        reply(req, res, 200, JSON.stringify(h.reader === 'vlm' ? { requestId: h.requestId, status: 'ok', model: { id: 'q', revision: 'r' }, vlm } : { requestId: h.requestId, status: 'ok', model: { id: 'o', revision: 'r' }, ocr: { lines: [ocrLine] } }));
      };
      expect(await readText(c, rtReq('vlm'))).toEqual({ ok: true, value: { requestId: 8, status: 'ok', model: { id: 'q', revision: 'r' }, vlm } });
      expect(await readText(c, rtReq('ocr', 9))).toEqual({ ok: true, value: { requestId: 9, status: 'ok', model: { id: 'o', revision: 'r' }, ocr: { lines: [ocrLine] } } });
      const v = readFrames(fake.seen[1]!.body);
      expect(v.ok && v.header).toEqual({ requestId: 8, reader: 'vlm', width: 2, height: 1, script: 'mixed', vertical: true, items: [{ key: 'model', name: '型番' }], hint: 'h', direction: 'arrow', blobs: [{ offset: 0, length: 6 }] });
      const o = readFrames(fake.seen[2]!.body);
      expect(o.ok && Object.keys(o.header).sort()).toEqual(['blobs', 'height', 'reader', 'requestId', 'script', 'vertical', 'width']);
      // 503 ocrStart は推論の部品を異常にしない失敗。
      respond = (req, _b, res) => reply(req, res, 503, JSON.stringify({ error: 'ocrStart' }));
      expect(await readText(c, rtReq('ocr'))).toEqual({ ok: false, error: { kind: 'ocrStart', fatal: false } });
    });

    it('応答の形の不正は inferenceResponse(response)', async () => {
      let body: Buffer = Buffer.alloc(0);
      const fake = await fakeServer((req, _b, res) => reply(req, res, 200, body));
      const c = conn(fake.port);
      const frames = (h: Record<string, unknown>, blobs: Uint8Array[] = [new Uint8Array(2)]) => Buffer.from(buildFrames(h, blobs));
      const face0 = pdHeader(7).faces[0] as Record<string, unknown>;
      const plate0 = (face0['plates'] as Record<string, unknown>[])[0]!;
      const badDetect = [
        Buffer.from('not frames'),
        frames(pdHeader(8)),
        frames(pdHeader(7, { extra: 1 })),
        frames(pdHeader(7, { models: [{ id: 'q' }] })),
        frames(pdHeader(7, { models: 'x' })),
        frames(pdHeader(7, { faces: [{ ...face0, status: 'odd' }] })),
        frames(pdHeader(7, { faces: [{ ...face0, extra: 1 }] })),
        frames(pdHeader(7, { faces: [{ ...face0, plates: Array.from({ length: 65 }, () => plate0) }] })),
        frames(pdHeader(7, { faces: [{ ...face0, plates: [{ ...plate0, mask: 5 }] }] })),
        frames(pdHeader(7, { faces: [{ ...face0, plates: [{ ...plate0, box: [1, 2, 3] }] }] })),
        frames(pdHeader(7, { faces: [{ ...face0, plates: [{ ...plate0, groups: [{ id: 'a' }] }] }] })),
        frames(pdHeader(7, { faces: [{ ...face0, plates: [{ ...plate0, groups: 'a' }] }] })),
      ];
      for (const b of badDetect) {
        body = b;
        expect(await plateDetect(c, pdReq()), b.byteLength.toString()).toEqual({ ok: false, error: { kind: 'response', fatal: true } });
      }
      const ok8 = { requestId: 8, status: 'ok', model: { id: 'q', revision: 'r' } };
      const badRead: [unknown, 'vlm' | 'ocr'][] = [
        [{ ...ok8, requestId: 9, vlm }, 'vlm'],
        [{ ...ok8, extra: 1, vlm }, 'vlm'],
        [{ ...ok8 }, 'vlm'],
        [{ ...ok8, vlm, ocr: { lines: [] } }, 'vlm'],
        [{ ...ok8, ocr: { lines: [] } }, 'vlm'],
        [{ ...ok8, vlm: { ...vlm, lines: Array(65).fill('a') } }, 'vlm'],
        [{ ...ok8, vlm: { ...vlm, lines: ['a'.repeat(501)] } }, 'vlm'],
        [{ ...ok8, vlm: { ...vlm, items: { model: 1 } } }, 'vlm'],
        [{ ...ok8, vlm: { ...vlm, arrow: { kind: 'left' } } }, 'vlm'],
        [{ ...ok8, vlm: { ...vlm, arrow: { kind: 'both', angleDeg: 10 } } }, 'vlm'],
        [{ ...ok8, vlm: { ...vlm, arrow: { kind: 'one', angleDeg: 360 } } }, 'vlm'],
        [{ ...ok8, vlm: { ...vlm, readable: 'yes' } }, 'vlm'],
        [{ ...ok8, ocr: { lines: [{ ...ocrLine, score: 1.5 }] } }, 'ocr'],
        [{ ...ok8, ocr: { lines: [{ ...ocrLine, poly: [[0, 0]] }] } }, 'ocr'],
        [{ ...ok8, ocr: { lines: [{ ...ocrLine, extra: 1 }] } }, 'ocr'],
        [{ ...ok8, ocr: { lines: 'x' } }, 'ocr'],
        [{ ...ok8, status: 'odd' }, 'ocr'],
        ['not json', 'ocr'],
      ];
      for (const [v, reader] of badRead) {
        body = Buffer.from(typeof v === 'string' ? v : JSON.stringify(v));
        expect(await readText(c, rtReq(reader)), JSON.stringify(v)).toEqual({ ok: false, error: { kind: 'response', fatal: true } });
      }
      // status が ok でなければ読み手の側が無くてよい。
      body = Buffer.from(JSON.stringify({ ...ok8, status: 'timeout' }));
      expect(await readText(c, rtReq('ocr'))).toEqual({ ok: true, value: { ...ok8, status: 'timeout' } });
      body = Buffer.from(JSON.stringify({ ...ok8, vlm: { ...vlm, arrow: { kind: 'none' } } }));
      expect(await readText(c, rtReq('vlm'))).toEqual({ ok: true, value: { ...ok8, vlm: { ...vlm, arrow: { kind: 'none' } } } });
    });

    it('時間切れは plate-detect 5 分・read-text の vlm 60 秒・ocr 30 秒', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const fake = await fakeServer(() => undefined);
      const c = conn(fake.port);
      const ops: [string, number, () => Promise<ClientResult<unknown>>][] = [
        ['plateDetect', 300_000, () => plateDetect(c, pdReq())],
        ['vlm', 60_000, () => readText(c, rtReq('vlm'))],
        ['ocr', 30_000, () => readText(c, rtReq('ocr'))],
      ];
      for (const [name, limit, run] of ops) {
        let result: ClientResult<unknown> | undefined;
        void run().then((r) => (result = r));
        await until(() => fake.sockets.size === 1);
        await vi.advanceTimersByTimeAsync(limit - 1);
        expect(result, name).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);
        expect(result, name).toEqual({ ok: false, error: { kind: 'timeout', fatal: false } });
        await until(() => fake.sockets.size === 0);
      }
    });
  });
});
