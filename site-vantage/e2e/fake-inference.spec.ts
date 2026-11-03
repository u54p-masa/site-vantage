// 偽の推論の部品自身の確かめ(Electron なし。詳細設計 §15.11)。偽の推論の部品は製品のコードを読み込まないので、
// HMAC は試験ベクトル inference/tests/vectors/hmac.json と、本文の形・応答の形・待ち受けは製品の純関数と口(inference-client.ts・frames.ts・
// listen-check.ts・ai-judge.ts)と突き合わせる(製品のコードを読むのはこの確かめだけ)。
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdir, readlink, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { parseProbeOutput } from '../src/main/ai/ai-judge.ts';
import { buildFrames as productBuildFrames, readFrames as productReadFrames } from '../src/main/ai/frames.ts';
import { type InferenceConnection, cancel, health, hello, plateDetect, readText, segment, shutdown, translate } from '../src/main/ai/inference-client.ts';
import { ocrInstallState, readInstallRecord } from '../src/main/ai/inference-record.ts';
import { ocrModels, readManifest } from '../src/main/ai/manifest.ts';
import { parseProbeOcr } from '../src/main/ai/provider/local-provider.ts';
import { DECODER_WASM_SOURCES, createTileDecoder } from '../src/main/ai/image-decode.ts';
import { checkLinuxListen } from '../src/main/ai/listen-check.ts';
import { deepestLevel, parseNvr, readNvrLevel } from '../src/main/ai/nvr.ts';
import { equirectPosition, rotateByQuat } from '../src/shared/pano-geometry.ts';
import { AI_CAMERA, AI_COLORS, AI_OBJECT, AI_POSE, AI_SHIFT, aiPanoNvr } from './fake-ivion/ai-pano.ts';
import { PLATE_BOARDS, PLATE_BOARD_POINTS, PLATE_GROUP_COLORS, PLATE_POSE, PLATE_SCENE_COLORS, boardCenter, platePanoNvr } from './fake-ivion/plate-pano.ts';
import { FAKE_INFERENCE_MAIN, FAKE_INFERENCE_VERSION, FAKE_OCR_ENV_VERSION, writeFakeInstall } from './fake-inference/install.ts';
import { centerMean } from './fake-inference/serve.ts';
import type { Scenario } from './fake-inference/scenario.ts';
import { findObjects } from './fake-inference/segment.ts';
import { buildFrames, packMask, readFrames, requestCanonical, responseCanonical, sha256Hex, sign, signatureMatches } from './fake-inference/wire.ts';
import { APP_ROOT } from './support/app.ts';

interface RequestVector {
  readonly key: string;
  readonly method: string;
  readonly path: string;
  readonly host: string;
  readonly time: string;
  readonly nonce: string;
  readonly bodyBase64: string;
  readonly bodySha256: string;
  readonly canonical: string;
  readonly signature: string;
}

interface ResponseVector {
  readonly key: string;
  readonly nonce: string;
  readonly status: number;
  readonly bodyBase64: string;
  readonly bodySha256: string;
  readonly canonical: string;
  readonly signature: string;
}

const vectors = JSON.parse(readFileSync(join(APP_ROOT, 'inference/tests/vectors/hmac.json'), 'utf8')) as { requests: RequestVector[]; responses: ResponseVector[] };

const FACE = 1008;
const GREEN = [40, 190, 70] as const;

/** 灰の面に、緑の四角を (x0, y0)〜(x1, y1)(含まない)に塗る。 */
function face(rects: readonly (readonly [number, number, number, number])[]): Uint8Array {
  const rgb = new Uint8Array(FACE * FACE * 3).fill(128);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgb.set(GREEN, (y * FACE + x) * 3);
  return rgb;
}

const bitAt = (mask: Uint8Array, i: number): number => ((mask[i >> 3] ?? 0) >> (7 - (i & 7))) & 1;

test.describe('HMAC と本文の形', () => {
  test('要求の正規の文字列と署名が試験ベクトルと一致する', () => {
    for (const v of vectors.requests) {
      const body = Buffer.from(v.bodyBase64, 'base64');
      expect(sha256Hex(body)).toBe(v.bodySha256);
      const canonical = requestCanonical(v.method, v.path, v.host, v.time, v.nonce, sha256Hex(body));
      expect(canonical.toString('utf8')).toBe(v.canonical);
      const key = Buffer.from(v.key, 'hex');
      expect(sign(key, canonical)).toBe(v.signature);
      expect(signatureMatches(key, canonical, v.signature)).toBe(true);
      expect(signatureMatches(key, canonical, v.signature.toUpperCase())).toBe(false);
      expect(signatureMatches(key, canonical, v.signature.slice(1))).toBe(false);
    }
  });

  test('応答の正規の文字列と署名が試験ベクトルと一致する', () => {
    for (const v of vectors.responses) {
      const body = Buffer.from(v.bodyBase64, 'base64');
      const canonical = responseCanonical(v.nonce, v.status, sha256Hex(body));
      expect(canonical.toString('utf8')).toBe(v.canonical);
      expect(sign(Buffer.from(v.key, 'hex'), canonical)).toBe(v.signature);
    }
  });

  test('枠の形 SVF1 を製品の読み書きと互いに読める', () => {
    const blobs = [new Uint8Array([1, 2, 3]), new Uint8Array(0), new Uint8Array([9])];
    const mine = buildFrames({ requestId: 7, faces: [] }, blobs);
    const read = productReadFrames(mine);
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.header['requestId']).toBe(7);
      expect(read.blobs.map((b) => [...b])).toEqual(blobs.map((b) => [...b]));
    }
    const theirs = readFrames(Buffer.from(productBuildFrames({ requestId: 8 }, blobs)));
    expect(theirs.ok).toBe(true);
    if (theirs.ok) expect(theirs.blobs.map((b) => [...b])).toEqual(blobs.map((b) => [...b]));
    // 隙間・余りのある枠は読まない。
    expect(readFrames(Buffer.concat([mine, Buffer.from([0])])).ok).toBe(false);
    expect(readFrames(Buffer.from('SVF2xxxx')).ok).toBe(false);
  });

  test('マスクの 1 ビットの格子は行優先・上位ビットが先', () => {
    const mask = new Uint8Array(16);
    mask[0] = 1;
    mask[9] = 1;
    expect([...packMask(mask)]).toEqual([0x80, 0x40]);
  });

  test('色の連結成分を物にし、外接矩形を 0〜1000 の箱にする', () => {
    const rgb = face([[100, 200, 300, 260], [600, 600, 610, 605]]);
    const color = { rgb: GREEN, tolerance: 10, minPixels: 64 };
    const found = findObjects(rgb, FACE, color, 0.5);
    // 10 × 5 = 50 画素の成分は下限の 64 より小さいので物にしない。
    expect(found.objects).toHaveLength(1);
    const o = found.objects[0]!;
    expect(o.pixels).toBe(200 * 60);
    expect(o.box.map((v) => Math.round(v * 10) / 10)).toEqual([99.2, 198.4, 297.6, 257.9]);
    expect(findObjects(rgb, FACE, { ...color, score: 0.4 }, 0.5).objects).toHaveLength(0);
    expect(findObjects(rgb, FACE, null, 0.5).objects).toHaveLength(0);
  });
});

// ---- 子プロセス ----

let dir = '';
let child: ChildProcessWithoutNullStreams | null = null;

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sv-fake-inference-'));
});

test.afterEach(() => {
  child?.kill('SIGKILL');
  child = null;
  rmSync(dir, { recursive: true, force: true });
});

function command(scenario: Scenario, ...args: string[]): { cmd: string; argv: string[] } {
  const path = join(dir, 'scenario.json');
  writeFileSync(path, JSON.stringify(scenario));
  return { cmd: process.execPath, argv: [FAKE_INFERENCE_MAIN, '--scenario', path, ...args] };
}

/** serve を起こし、鍵を書いて準備の行を読む。 */
async function startServe(scenario: Scenario): Promise<{ conn: InferenceConnection; pid: number }> {
  const { cmd, argv } = command(scenario, 'serve', '--tier', '1');
  const key = randomBytes(32);
  const c = spawn(cmd, argv, { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env['PATH'] ?? '', HF_HOME: join(dir, 'models') } });
  child = c;
  c.stdin.write(`${key.toString('hex')}\n`);
  const line = await new Promise<string>((resolve, reject) => {
    let buf = '';
    c.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl >= 0) resolve(buf.slice(0, nl));
    });
    c.once('exit', () => reject(new Error('serve が準備の行の前に終わった')));
  });
  const ready = JSON.parse(line) as Record<string, unknown>;
  expect(Object.keys(ready).sort()).toEqual(['api', 'pid', 'port', 'sv']);
  expect(ready['sv']).toBe('ready');
  expect(ready['api']).toBe(1);
  expect(ready['pid']).toBe(c.pid);
  return { conn: { port: ready['port'] as number, key, offsetMs: 0 }, pid: ready['pid'] as number };
}

const procFs = { readFile: (p: string) => Promise.resolve(readFileSync(p, 'utf8')), readdir: promisify(readdir), readlink: promisify(readlink) };

function exitOf(c: ChildProcessWithoutNullStreams): Promise<number | null> {
  return c.exitCode !== null ? Promise.resolve(c.exitCode) : new Promise((r) => c.once('exit', (code) => r(code)));
}

/** 署名の無い生の要求(拒否の確かめ)。 */
function rawRequest(port: number, headers: Record<string, string>): Promise<{ status: number; signature: string | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method: 'GET', path: '/v1/health', headers, agent: false }, (res) => {
      let body = '';
      res.on('data', (d: Buffer) => (body += d.toString('utf8')));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, signature: res.headers['x-sv-signature'] as string | undefined, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test.describe('serve', () => {
  test('準備の行・待ち受けの確かめ・相手の確かめ・健康確認・切り出し・取り消し・停止が製品の口と合う', async () => {
    const { conn, pid } = await startServe({ prompts: { box: { rgb: GREEN, tolerance: 10 } }, loadingMs: 500, translate: { 消火器: 'fire extinguisher' } });
    expect(await checkLinuxListen(conn.port, pid, procFs)).toBe(true);

    const challenge = randomBytes(16).toString('hex');
    const h = await hello(conn, challenge);
    expect(h.ok).toBe(true);
    if (!h.ok) return;
    expect({ port: h.value.port, pid: h.value.pid, form: h.value.form, challenge: h.value.challenge, apiVersion: h.value.apiVersion }).toEqual({ port: conn.port, pid, form: 'native', challenge, apiVersion: 1 });
    const c2 = { ...conn, offsetMs: h.value.offsetMs };

    const first = await health(c2);
    expect(first.ok && first.value.state).toBe('loading');
    await expect.poll(async () => {
      const r = await health(c2);
      return r.ok ? r.value.state : 'error';
    }).toBe('idle');

    const word = await segment(c2, { requestId: 3, method: 'word', text: 'box', threshold: 0.5, faceSize: FACE, faces: [{ face: 0, rgb: face([[10, 20, 110, 70]]) }, { face: 4, rgb: face([]) }] });
    expect(word.ok).toBe(true);
    if (word.ok) {
      expect(word.value.requestId).toBe(3);
      expect(word.value.tier).toBe(1);
      expect(word.value.faces.map((f) => [f.face, f.status, f.objects.length])).toEqual([[0, 'ok', 1], [4, 'ok', 0]]);
      const o = word.value.faces[0]!.objects[0]!;
      expect(o.box).toBeUndefined();
      expect(o.mask.byteLength).toBe((FACE * FACE) / 8);
      expect(bitAt(o.mask, 20 * FACE + 10)).toBe(1);
      expect(bitAt(o.mask, 20 * FACE + 9)).toBe(0);
    }
    const sentence = await segment(c2, { requestId: 4, method: 'sentence', text: 'box', threshold: 0.5, faceSize: FACE, faces: [{ face: 1, rgb: face([[0, 0, 504, 1008]]) }] });
    expect(sentence.ok && sentence.value.faces[0]!.objects[0]!.box).toEqual([0, 0, 500, 1000]);

    const tr = await translate(c2, '消火器');
    expect(tr.ok && tr.value.phrase).toBe('fire extinguisher');
    const cn = await cancel(c2, 99);
    expect(cn.ok && cn.value.found).toBe(false);

    // 署名の無い要求は 401・空の本文・署名なし。Host の違いは 421。
    const unsigned = await rawRequest(conn.port, { Host: `127.0.0.1:${conn.port}`, 'Content-Length': '0' });
    expect(unsigned).toEqual({ status: 401, signature: undefined, body: '' });
    const badHost = await rawRequest(conn.port, { Host: `localhost:${conn.port}`, 'Content-Length': '0' });
    expect(badHost.status).toBe(421);
    // 鍵の違う相手の応答は製品の側で署名の不正(response)になる。
    const wrong = await health({ ...c2, key: randomBytes(32) });
    expect(!wrong.ok && wrong.error.kind).toBe('response');

    const down = await shutdown(c2);
    expect(down.ok).toBe(true);
    expect(await exitOf(child!)).toBe(0);
  });

  test('筋書きの失敗: 面の badFormat・gpuMemory・署名の誤り・N 要求目の終わり', async () => {
    const { conn } = await startServe({
      prompts: {},
      loadingMs: 0,
      faults: [
        { on: 'segment', nth: 1, action: 'badFormat' },
        { on: 'segment', nth: 2, action: 'gpuMemory' },
        { on: 'segment', nth: 3, action: 'badSignature' },
        { on: 'segment', nth: 4, action: 'exit' },
      ],
    });
    const h = await hello(conn, randomBytes(16).toString('hex'));
    const c2 = { ...conn, offsetMs: h.ok ? h.value.offsetMs : 0 };
    const req = (requestId: number) => segment(c2, { requestId, method: 'word', text: 'x', threshold: 0.5, faceSize: FACE, faces: [{ face: 2, rgb: face([]) }] });
    const r1 = await req(1);
    expect(r1.ok && r1.value.faces[0]!.status).toBe('badFormat');
    const r2 = await req(2);
    expect(!r2.ok && r2.error.kind).toBe('gpuMemory');
    const r3 = await req(3);
    expect(!r3.ok && r3.error.kind).toBe('response');
    const r4 = await req(4);
    expect(!r4.ok && r4.error.kind).toBe('network');
    expect(await exitOf(child!)).toBe(3);
  });

  test('標準入力の終わりで止まる', async () => {
    await startServe({ prompts: {} });
    child!.stdin.end();
    expect(await exitOf(child!)).toBe(0);
  });
});

/** 幅 w・高さ h の RGB を色 c で塗る(縁の 1/3 を枠の色 edge にする)。 */
function crop(w: number, h: number, c: readonly number[], edge: readonly number[] = [128, 128, 128]): Uint8Array {
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgb.set(x >= w / 3 && x < (2 * w) / 3 && y >= h / 3 && y < (2 * h) / 3 ? c : edge, (y * w + x) * 3);
  return rgb;
}

const RED = [220, 60, 40] as const;
const BLUE = [40, 90, 220] as const;

/** 灰の面に、色ごとの四角を塗る。 */
function colorFace(rects: readonly { readonly rgb: readonly number[]; readonly r: readonly [number, number, number, number] }[]): Uint8Array {
  const rgb = new Uint8Array(FACE * FACE * 3).fill(128);
  for (const { rgb: c, r: [x0, y0, x1, y1] } of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgb.set(c, (y * FACE + x) * 3);
  return rgb;
}

test.describe('serve のプレートの読み取り(§16.13)', () => {
  const groups = [
    { id: 'room-sign', prompt: 'Room signs.', samWord: 'room sign' },
    { id: 'equipment-nameplate', prompt: 'Nameplates.', samWord: 'nameplate' },
  ];
  const scenario = (extra: Partial<Scenario> = {}): Scenario => ({
    prompts: {},
    loadingMs: 0,
    plates: { 'room-sign': { rgb: RED, tolerance: 30, score: 0.8 }, 'equipment-nameplate': { rgb: BLUE, tolerance: 30, score: 0.7 } },
    readText: [
      { rgb: RED, vlm: { lines: ['MEETING ROOM A', '201'], items: { location: 'MEETING ROOM A', number: '201', other: 'x' } }, ocr: [{ text: 'MEETING ROOM A', score: 0.97 }, { text: '201' }] },
      { rgb: BLUE, vlm: { lines: ['ACME'], arrow: { kind: 'one', angleDeg: 90 } } },
    ],
    log: join(dir, 'requests.log'),
    ...extra,
  });
  const open = async (s: Scenario): Promise<InferenceConnection> => {
    const { conn } = await startServe(s);
    const h = await hello(conn, randomBytes(16).toString('hex'));
    return { ...conn, offsetMs: h.ok ? h.value.offsetMs : 0 };
  };
  const readReq = (requestId: number, reader: 'vlm' | 'ocr', rgb: Uint8Array, w = 90, h = 60) =>
    reader === 'vlm'
      ? { requestId, reader, width: w, height: h, rgb, script: 'mixed' as const, vertical: false, items: [{ key: 'location', name: '場所名' }, { key: 'number', name: '番号' }], hint: '', direction: 'none' as const }
      : { requestId, reader, width: w, height: h, rgb, script: 'mixed' as const, vertical: false };
  const logLines = (): Record<string, unknown>[] => readFileSync(join(dir, 'requests.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);

  test('plate-detect はグループの色の連結成分をプレート・外接矩形を箱・連結成分をマスクにし、24 面の番号を受ける', async () => {
    const c = await open(scenario());
    const r = await plateDetect(c, {
      requestId: 5,
      faceSize: FACE,
      threshold: 0.5,
      groups,
      faces: [
        { face: 0, rgb: colorFace([{ rgb: RED, r: [100, 200, 300, 260] }, { rgb: BLUE, r: [500, 500, 600, 550] }]) },
        { face: 17, rgb: colorFace([]) },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.models.map((m) => m.id)).toEqual(['sam3.1', 'qwen3-vl-4b']);
    expect(r.value.faces.map((f) => [f.face, f.status, f.plates.length])).toEqual([[0, 'ok', 2], [17, 'ok', 0]]);
    const [first, second] = r.value.faces[0]!.plates;
    expect(first!.groups).toEqual([{ id: 'room-sign', score: 0.8 }]);
    expect(first!.box.map((v) => Math.round(v * 10) / 10)).toEqual([99.2, 198.4, 297.6, 257.9]);
    expect(bitAt(first!.mask, 200 * FACE + 100)).toBe(1);
    expect(bitAt(first!.mask, 200 * FACE + 99)).toBe(0);
    expect(second!.groups).toEqual([{ id: 'equipment-nameplate', score: 0.7 }]);
    // しきい値より確からしさが低いグループは見つからない。選ばなかったグループも見つからない。
    const high = await plateDetect(c, { requestId: 6, faceSize: FACE, threshold: 0.75, groups: [groups[1]!], faces: [{ face: 0, rgb: colorFace([{ rgb: RED, r: [100, 200, 300, 260] }, { rgb: BLUE, r: [500, 500, 600, 550] }]) }] });
    expect(high.ok && high.value.faces[0]!.plates.length).toBe(0);
    expect(logLines().filter((l) => l['path'] === '/v1/plate-detect').map((l) => [l['status'], l['lane']])).toEqual([[200, 'gpu'], [200, 'gpu']]);
  });

  test('read-text は中央の 1/3 の平均の色で表を引き、vlm と ocr を別の通り道で同時に受ける。表に無い色は readable 偽と空の行', async () => {
    const c = await open(scenario({ laneDelayMs: { gpu: 400, cpu: 400 } }));
    const [vlm, ocr] = await Promise.all([readText(c, readReq(11, 'vlm', crop(90, 60, RED))), readText(c, readReq(12, 'ocr', crop(90, 60, RED)))]);
    expect(vlm.ok && vlm.value.vlm).toEqual({ readable: true, lines: ['MEETING ROOM A', '201'], items: { location: 'MEETING ROOM A', number: '201' }, arrow: { kind: 'none' } });
    expect(vlm.ok && vlm.value.model.id).toBe('qwen3-vl-4b');
    expect(ocr.ok && ocr.value.ocr?.lines).toEqual([
      { text: 'MEETING ROOM A', score: 0.97, poly: [[0, 0], [90, 0], [90, 60], [0, 60]], vertical: false },
      { text: '201', score: 0.95, poly: [[0, 0], [90, 0], [90, 60], [0, 60]], vertical: false },
    ]);
    expect(ocr.ok && ocr.value.model.id).toBe('pp-ocrv5');
    // 同じ通り道の 2 つ目は 409 busy。
    const [a, b] = await Promise.all([readText(c, readReq(13, 'vlm', crop(30, 30, BLUE), 30, 30)), readText(c, readReq(14, 'vlm', crop(30, 30, BLUE), 30, 30))]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    const rejected = [a, b].find((x) => !x.ok)!;
    expect(!rejected.ok && rejected.error.kind).toBe('busy');
    // 向きは要求の direction が none なら none。表に無い色は readable 偽。
    const blue = [a, b].find((x) => x.ok)!;
    expect(blue.ok && blue.value.vlm).toEqual({ readable: true, lines: ['ACME'], items: {}, arrow: { kind: 'none' } });
    const unknown = await readText(c, readReq(17, 'vlm', crop(30, 30, [0, 255, 0]), 30, 30));
    expect(unknown.ok && unknown.value.vlm).toEqual({ readable: false, lines: [], items: {}, arrow: { kind: 'none' } });
    const arrow = await readText(c, { ...readReq(15, 'vlm', crop(30, 30, BLUE), 30, 30), items: [{ key: 'maker', name: 'メーカー' }], direction: 'arrow' });
    expect(arrow.ok && arrow.value.vlm).toEqual({ readable: true, lines: ['ACME'], items: {}, arrow: { kind: 'one', angleDeg: 90 } });
    const none = await readText(c, readReq(16, 'ocr', crop(30, 30, [0, 255, 0]), 30, 30));
    expect(none.ok && none.value.ocr?.lines).toEqual([]);
    // 控え: vlm と ocr が同時に使用中だった(cpu と gpu が並んだ)。
    const reads = logLines().filter((l) => l['path'] === '/v1/read-text');
    expect(reads.some((l) => (l['busy'] as { gpu: number; cpu: number }).gpu === 1 && (l['busy'] as { gpu: number; cpu: number }).cpu === 1)).toBe(true);
    expect(reads.at(-1)!['laneStats']).toEqual({ gpu: 1, cpu: 1, both: 2 });
  });

  test('中央の 1/3 の平均の色は枠の色を含まない', () => {
    expect(centerMean(crop(90, 60, RED), 90, 60)).toEqual([...RED]);
    expect(centerMean(crop(90, 60, BLUE, RED), 90, 60)).toEqual([...BLUE]);
  });

  test('筋書きの失敗: 読み手ごとの N 回目の badFormat・timeout・modelFailed、OCR の起動の失敗(1 回目は modelFailed、続けて 2 回で 503 ocrStart)', async () => {
    const c = await open(
      scenario({
        ocrStartFailures: 2,
        faults: [
          { on: 'readTextVlm', nth: 1, action: 'badFormat' },
          { on: 'readTextVlm', nth: 2, action: 'timeout' },
          { on: 'plateDetect', nth: 1, action: 'modelFailed' },
        ],
      }),
    );
    const v1 = await readText(c, readReq(21, 'vlm', crop(30, 30, RED), 30, 30));
    expect(v1.ok && [v1.value.status, v1.value.vlm]).toEqual(['badFormat', undefined]);
    const v2 = await readText(c, readReq(22, 'vlm', crop(30, 30, RED), 30, 30));
    expect(v2.ok && v2.value.status).toBe('timeout');
    const v3 = await readText(c, readReq(23, 'vlm', crop(30, 30, RED), 30, 30));
    expect(v3.ok && v3.value.status).toBe('ok');
    const o1 = await readText(c, readReq(24, 'ocr', crop(30, 30, RED), 30, 30));
    expect(o1.ok && o1.value.status).toBe('modelFailed');
    const o2 = await readText(c, readReq(25, 'ocr', crop(30, 30, RED), 30, 30));
    expect(!o2.ok && o2.error.kind).toBe('ocrStart');
    const o3 = await readText(c, readReq(26, 'ocr', crop(30, 30, RED), 30, 30));
    expect(!o3.ok && o3.error.kind).toBe('ocrStart');
    const p1 = await plateDetect(c, { requestId: 27, faceSize: FACE, threshold: 0.5, groups, faces: [{ face: 3, rgb: colorFace([{ rgb: RED, r: [0, 0, 100, 100] }]) }] });
    expect(p1.ok && p1.value.faces.map((f) => [f.status, f.plates.length])).toEqual([['modelFailed', 0]]);
  });

  test('OCR の起動の失敗が 1 回なら次の要求で起動して読む', async () => {
    const c = await open(scenario({ ocrStartFailures: 1 }));
    const o1 = await readText(c, readReq(31, 'ocr', crop(30, 30, RED), 30, 30));
    expect(o1.ok && o1.value.status).toBe('modelFailed');
    const o2 = await readText(c, readReq(32, 'ocr', crop(30, 30, RED), 30, 30));
    expect(o2.ok && o2.value.ocr?.lines.map((l) => l.text)).toEqual(['MEETING ROOM A', '201']);
  });
});

/** 下位のコマンドを流して標準出力を読む。 */
async function runSub(scenario: Scenario, args: readonly string[], env: NodeJS.ProcessEnv = {}, stdin = ''): Promise<{ code: number | null; stdout: string }> {
  const { cmd, argv } = command(scenario, ...args);
  const c = spawn(cmd, argv, { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env['PATH'] ?? '', ...env } });
  let stdout = '';
  c.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
  c.stdin.end(stdin);
  const code = await exitOf(c);
  return { code, stdout };
}

test.describe('probe・verify・fetch', () => {
  test('probe は GPU のある体の結果を返し、製品の読みで読める。モデルは導入の記録の revision', async () => {
    writeFileSync(join(dir, 'install.json'), JSON.stringify({ models: { 'sam3.1': { revision: 'a'.repeat(40) } } }));
    const r = await runSub({ prompts: {} }, ['probe'], { HF_HOME: join(dir, 'models') });
    expect(r.code).toBe(0);
    const p = parseProbeOutput(r.stdout);
    expect(p).not.toBeNull();
    expect(p!.cudaAvailable).toBe(true);
    expect(p!.devices[0]!.freeMiB).toBeGreaterThan(0);
    expect(p!.models).toEqual({ 'sam3.1': { revision: 'a'.repeat(40), complete: true } });
  });

  test('導入の置き場は OCR を導入済みとして製品に読め、probe は ocr の ok と版を答える(§16.4.6)', async () => {
    const install = writeFakeInstall(dir, { prompts: {} });
    const record = readInstallRecord(install.root);
    expect(record.state).toBe('ok');
    expect(ocrInstallState(record)).toEqual({ installed: true, version: FAKE_INFERENCE_VERSION });
    const m = readManifest(join(install.root, 'versions', FAKE_INFERENCE_VERSION, 'manifest.json'));
    expect(m.ok && ocrModels(m.manifest).map((x) => x.id)).toEqual(['PP-OCRv5_mobile_det', 'PP-OCRv5_server_rec', 'PP-LCNet_x1_0_textline_ori']);
    const r = await runSub({ prompts: {} }, ['probe'], { HF_HOME: join(install.root, 'models') });
    expect(parseProbeOcr(r.stdout)).toEqual({ ok: true, version: FAKE_OCR_ENV_VERSION });
    // OCR なしの置き場は導入済みでなく、probe は ocr を答えない。
    const bare = writeFakeInstall(join(dir, 'bare'), { prompts: {} }, { ocr: false });
    expect(ocrInstallState(readInstallRecord(bare.root)).installed).toBe(false);
    expect(parseProbeOcr((await runSub({ prompts: {} }, ['probe'], { HF_HOME: join(bare.root, 'models') })).stdout)).toBeNull();
  });

  test('verify は env と sample の結果を返し、筋書きで verifyEnv を通さない', async () => {
    const lines = (s: string): Record<string, unknown>[] => s.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    const env = await runSub({ prompts: {} }, ['verify', '--env']);
    expect(env.code).toBe(0);
    const sample = await runSub({ prompts: {} }, ['verify', 'sample', '--tier', '1']);
    expect(lines(sample.stdout).at(-1)).toMatchObject({ event: 'result', precision: 'bf16' });
    const failed = await runSub({ prompts: {}, verifyEnv: 'fail' }, ['verify', 'env']);
    expect(failed.code).toBe(1);
    expect(lines(failed.stdout).at(-1)).toEqual({ event: 'error', kind: 'cuda' });
  });

  test('fetch は token を標準入力で受け、筋書きで 403(gated)を返す', async () => {
    const ok = await runSub({ prompts: {} }, ['fetch', '--repo', 'a/b', '--revision', 'c'.repeat(40)], {}, 'hf_token\n');
    expect(ok.code).toBe(0);
    expect(ok.stdout).not.toContain('hf_token');
    const gated = await runSub({ prompts: {}, fetch: 'gated' }, ['fetch', '--repo', 'a/b', '--revision', 'c'.repeat(40)], {}, 'hf_token\n');
    expect(gated.code).toBe(1);
    expect(gated.stdout.trim().split('\n').at(-1)).toBe('{"event":"error","kind":"gated"}');
  });
});

test.describe('見本のパノラマ(偽 IVION)', () => {
  test('製品の .nvr の読みで 4,096 × 2,048 の正距円筒になり、物の方向に物の色、壁の方向に壁の色がある', async () => {
    const wasm = (path: string): WebAssembly.Module => new WebAssembly.Module(readFileSync(join(APP_ROOT, path)));
    const decoder = await createTileDecoder({ jpeg: wasm(DECODER_WASM_SOURCES.jpeg), webp: wasm(DECODER_WASM_SOURCES.webp) });
    const level = await readNvrLevel(await aiPanoNvr(), decoder);
    expect(level?.format).toBe('equirect');
    if (level?.format !== 'equirect') return;
    expect([level.width, level.height]).toEqual([4096, 2048]);
    const q = [AI_POSE.orientation.w, AI_POSE.orientation.x, AI_POSE.orientation.y, AI_POSE.orientation.z] as const;
    const inverse = [q[0], -q[1], -q[2], -q[3]] as const;
    /** サイト座標の点の方向の正距円筒の画素の色。 */
    const colorAt = (site: readonly [number, number, number]): number[] => {
      const p = [AI_POSE.location.x, AI_POSE.location.y, AI_POSE.location.z];
      const local = rotateByQuat(inverse, [site[0] - p[0]!, site[1] - p[1]!, site[2] - p[2]!]);
      const [x, y] = equirectPosition(4096, 2048, local);
      const i = (Math.floor(y) * 4096 + Math.floor(x)) * 3;
      return [...level.rgb.subarray(i, i + 3)];
    };
    const near = (a: readonly number[], b: readonly number[]): boolean => a.every((v, k) => Math.abs(v - b[k]!) <= 12);
    const wallX = 8 + AI_SHIFT[0];
    const objectCenter = [wallX, (AI_OBJECT.y[0] + AI_OBJECT.y[1]) / 2 + AI_SHIFT[1], (AI_OBJECT.z[0] + AI_OBJECT.z[1]) / 2 + AI_SHIFT[2]] as const;
    expect(near(colorAt(objectCenter), AI_COLORS.object)).toBe(true);
    expect(near(colorAt([wallX, 3.5 + AI_SHIFT[1], 2 + AI_SHIFT[2]]), AI_COLORS.wall)).toBe(true);
    expect(near(colorAt([AI_CAMERA[0] - 3 + AI_SHIFT[0], AI_CAMERA[1] + AI_SHIFT[1], AI_CAMERA[2] + AI_SHIFT[2]]), AI_COLORS.background)).toBe(true);
  });
});

test.describe('プレートの見本のパノラマ(偽 IVION。§16.13)', () => {
  test('4 つの段の見出しが読めて最も深い段が 4,096 の正距円筒になり、板の方向に板の色、板はグループの色の許す差の内', async () => {
    const bytes = await platePanoNvr();
    const archive = parseNvr(bytes);
    expect(archive?.format).toBe('equirect');
    expect(deepestLevel(archive!)).toMatchObject({ equirectWidth: 4096 });
    const wasm = (path: string): WebAssembly.Module => new WebAssembly.Module(readFileSync(join(APP_ROOT, path)));
    const decoder = await createTileDecoder({ jpeg: wasm(DECODER_WASM_SOURCES.jpeg), webp: wasm(DECODER_WASM_SOURCES.webp) });
    const level = await readNvrLevel(bytes, decoder);
    if (level?.format !== 'equirect') throw new Error('equirect でない');
    const q = [PLATE_POSE.orientation.w, PLATE_POSE.orientation.x, PLATE_POSE.orientation.y, PLATE_POSE.orientation.z] as const;
    const inverse = [q[0], -q[1], -q[2], -q[3]] as const;
    const colorAt = (site: readonly [number, number, number]): number[] => {
      const p = [PLATE_POSE.location.x, PLATE_POSE.location.y, PLATE_POSE.location.z];
      const local = rotateByQuat(inverse, [site[0] - p[0]!, site[1] - p[1]!, site[2] - p[2]!]);
      const [x, y] = equirectPosition(4096, 2048, local);
      const i = (Math.floor(y) * 4096 + Math.floor(x)) * 3;
      return [...level.rgb.subarray(i, i + 3)];
    };
    const diff = (a: readonly number[], b: readonly number[]): number => Math.max(...a.map((v, k) => Math.abs(v - b[k]!)));
    for (const b of PLATE_BOARDS) {
      expect(diff(colorAt(boardCenter(b)), b.rgb), b.key).toBeLessThanOrEqual(12);
      expect(diff(b.rgb, PLATE_GROUP_COLORS[b.groupId]), b.key).toBeLessThanOrEqual(30);
      expect(diff(PLATE_SCENE_COLORS.wall, PLATE_GROUP_COLORS[b.groupId])).toBeGreaterThan(60);
      expect(PLATE_BOARD_POINTS[b.key], b.key).toBeGreaterThan(2_000);
    }
    // 同じグループの札どうしは、read-text の表の許す差(24)で分かれる。
    expect(diff(PLATE_BOARDS[0]!.rgb, PLATE_BOARDS[1]!.rgb)).toBeGreaterThan(48);
  });
});
