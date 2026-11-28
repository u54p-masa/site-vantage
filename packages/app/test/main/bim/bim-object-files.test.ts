// 記録に属するファイル(詳細設計 §20.4.4・§20.2.3)。bim:commit の準備への書き込みと操作 ID、bim:load の照合、inspectGlb。
// BimService はメモリの保存先(差し込みの前段つき)で組む(bim-service-harness.ts)。GLB と印は試験の中で組む(bim-object-bytes.ts)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BIM_FILE_CHUNK, inspectGlb } from '../../../src/main/bim/bim-object-files.ts';
import { bimRecordFiles, parseBimRecord, type BimRecord } from '../../../src/shared/bim-api.ts';
import type { BimObject } from '../../../src/shared/bim-object-api.ts';
import { makeGlb, makeMarks } from './bim-object-bytes.ts';
import {
  HANDLE,
  SCOPE,
  StorageError,
  harness,
  objEntry,
  objectsBody,
  putFile,
  putObjects,
  readyObjects,
  record,
  storedObject,
  wallIn,
  type Harness,
} from './bim-service-harness.ts';

const REQ = '22222222-2222-4222-8222-222222222222';
const OP_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{16}\.(glb|svm)$/;
const reasonOf = (r: { ok: boolean; error?: { kind: string; reason?: string } }): unknown => (r.ok ? 'ok' : (r.error!.reason ?? r.error!.kind));
const ID = (n: number): string => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`;
const GLB = makeGlb();
const MARKS = makeMarks([0]);

/** GLB の JSON の塊と BIN の塊を取り出す。 */
function splitGlb(glb: Uint8Array): { json: Record<string, unknown>; bin: Uint8Array } {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))) as Record<string, unknown>;
  const binLen = dv.getUint32(20 + jsonLen, true);
  return { json, bin: glb.slice(28 + jsonLen, 28 + jsonLen + binLen) };
}

/** JSON の塊を(空白で padTo バイトへ詰めて)組み直す。 */
function buildGlb(json: unknown, bin: Uint8Array, opts: { padTo?: number; magic?: number; version?: number; jsonType?: number } = {}): Uint8Array {
  let text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = Math.max(opts.padTo ?? 0, (text.byteLength + 3) & ~3);
  const total = 20 + jsonLen + 8 + bin.byteLength;
  const out = new Uint8Array(total);
  const o = new DataView(out.buffer);
  o.setUint32(0, opts.magic ?? 0x46546c67, true);
  o.setUint32(4, opts.version ?? 2, true);
  o.setUint32(8, total, true);
  o.setUint32(12, jsonLen, true);
  o.setUint32(16, opts.jsonType ?? 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jsonLen);
  out.set(text, 20);
  text = new Uint8Array(0);
  o.setUint32(20 + jsonLen, bin.byteLength, true);
  o.setUint32(24 + jsonLen, 0x004e4942, true);
  out.set(bin, 28 + jsonLen);
  return out;
}

/** GLB の JSON を書き換えて組み直す。 */
function mutate(glb: Uint8Array, fn: (json: Record<string, any>) => void): Uint8Array {
  const { json, bin } = splitGlb(glb);
  fn(json);
  return buildGlb(json, bin);
}

/** 記録を読む。 */
async function recordOf(h: Harness): Promise<BimRecord> {
  const r = parseBimRecord((await h.memory.getSiteDoc(SCOPE, 'bim')).bytes);
  if (!r.ok) throw new Error('record');
  return r.record;
}

const objectsIn = (r: BimRecord): BimObject[] => r.members.filter((m): m is BimObject => m.kind === 'object');

/** 読めるか(statFile が通る)。 */
async function exists(h: Harness, file: string): Promise<boolean> {
  try {
    await h.memory.statFile({ area: 'siteDocFile', scope: SCOPE, name: 'bim', file });
    return true;
  } catch (e) {
    if (e instanceof StorageError && e.kind === 'notFound') return false;
    throw e;
  }
}

/** オブジェクト化を準備から結果まで進めた実行の ID。 */
async function fitted(h: Harness, entries: Record<string, unknown>[], blobs: Uint8Array[]): Promise<string> {
  const runId = await readyObjects(h);
  h.provider.fit = () => ({ kind: 'result', body: objectsBody(entries, blobs) });
  const r = await h.svc.objectify({ runId, requestId: REQ });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return runId;
}

describe('UT-2660 bim:commit の初回に操作 ID を 1 つ発番し、全オブジェクトのファイルをその準備へ書いて putSiteDoc に渡す', () => {
  it('3 件(1 つは 20 MiB の GLB)の 6 ファイルを docFile で書き、20 MiB は 16 MiB ずつ', async () => {
    const h = harness();
    const { json, bin } = splitGlb(GLB);
    const big = buildGlb(json, bin, { padTo: 20 * 1024 * 1024 - 100 });
    expect(inspectGlb(big)).toEqual({ faces: 1, vertices: 3 });
    const runId = await fitted(h, [objEntry({ glb: 0 }), objEntry({ glb: 2, box: { center: [2, 0, 0], size: [1, 1, 1], yaw: 0 } }), objEntry({ glb: 0, box: { center: [-2, 0, 0], size: [1, 1, 1], yaw: 0 } })], [GLB, MARKS, big]);
    const r = await h.svc.commit(runId);
    expect(r.ok && 'added' in r.value && r.value.added).toBe(3);
    const prepared = h.storage.prepared;
    expect(prepared).toHaveLength(6);
    const op = prepared[0]!.op;
    expect(op).toMatch(OP_RE);
    for (const p of prepared) {
      expect(p.op).toBe(op);
      expect(p.area).toEqual({ kind: 'siteDoc', scope: SCOPE, name: 'bim' });
      expect(p.role).toBe('docFile');
      expect(p.name).toMatch(NAME_RE);
    }
    const bigWrite = prepared.find((p) => p.total === big.byteLength)!;
    expect(bigWrite.writes).toEqual([BIM_FILE_CHUNK, big.byteLength - BIM_FILE_CHUNK]);
    expect(h.storage.putOps).toEqual([op]);
    const files = bimRecordFiles((await h.memory.getSiteDoc(SCOPE, 'bim')).bytes)!;
    expect(files).toHaveLength(6);
    for (const f of files) expect(await exists(h, f)).toBe(true);
  });
});

describe('UT-2661 保存し直す(saveFailed の後の commit)は同じ操作 ID で、準備を書き直さない', () => {
  it('conflict を 4 回続けて saveFailed にし、次の commit を成功させる', async () => {
    const h = harness();
    const runId = await fitted(h, [objEntry()], [GLB, MARKS]);
    h.storage.putFailures = [1, 2, 3, 4].map(() => new StorageError('conflict'));
    const r1 = await h.svc.commit(runId);
    expect(reasonOf(r1)).toBe('conflict');
    expect(h.svc.state()).toBe('saveFailed');
    const prepared = h.storage.prepared.length;
    expect(prepared).toBe(2);
    const r2 = await h.svc.commit(runId);
    expect(r2.ok).toBe(true);
    expect(h.storage.prepared).toHaveLength(prepared);
    const ops = new Set(h.storage.putOps);
    expect(ops.size).toBe(1);
    const o = objectsIn(await recordOf(h))[0]!;
    const read = await h.memory.readFile({ area: 'siteDocFile', scope: SCOPE, name: 'bim', file: o.mesh.file }, 0, o.mesh.size, (await h.memory.statFile({ area: 'siteDocFile', scope: SCOPE, name: 'bim', file: o.mesh.file })).version);
    expect(read).toEqual(GLB);
  });
});

describe('UT-2662 競合の当て直しは同じ操作 ID で書き、作らなくなったオブジェクトのファイルは参照されずに残る', () => {
  it('X・Y のうち、他の書き手が Y と同じ物の approved を書くと X だけが足される', async () => {
    const h = harness();
    const yBox = { center: [3, 0.25, 0], size: [1, 0.6, 0.8], yaw: 0.1 };
    const runId = await fitted(h, [objEntry(), objEntry({ box: yBox })], [GLB, MARKS]);
    const origin = [1000.25, 2000.5, 50];
    const other = storedObject(ID(1), { state: 'approved', box: { center: [origin[0]! + 3, origin[1]! + 0.25, origin[2]!], size: [1, 0.6, 0.8], yaw: 0.1 } });
    h.storage.beforePut = async () => {
      for (const [f, b] of other.files) await putFile(h, f, b);
      await h.memory.external().writeSiteDoc(SCOPE, 'bim', new TextEncoder().encode(JSON.stringify(record([wallIn(), other.object]))));
    };
    const r = await h.svc.commit(runId);
    expect(r.ok && 'added' in r.value && r.value).toMatchObject({ added: 1, skipped: 1 });
    expect(h.storage.putOps).toHaveLength(2);
    expect(h.storage.putOps[0]).toBe(h.storage.putOps[1]);
    const rec = await recordOf(h);
    const objs = objectsIn(rec);
    expect(objs.map((o) => o.state).sort()).toEqual(['approved', 'candidate']);
    const files = bimRecordFiles((await h.memory.getSiteDoc(SCOPE, 'bim')).bytes)!;
    expect(files).toHaveLength(4);
    // 準備に書いた Y のファイルは記録の参照に無い。
    const preparedNames = h.storage.prepared.map((p) => p.name);
    expect(preparedNames.filter((n) => !files.includes(n))).toHaveLength(2);
  });
});

describe('UT-2663 bim:discard は準備を abortOperation で取りやめ、outcomeUnknown は queryOperation で成立を確かめる', () => {
  it('a saveFailed で discard は abortOperation をその操作 ID で 1 回呼び、記録が実行の前のまま', async () => {
    const h = harness();
    const runId = await fitted(h, [objEntry()], [GLB, MARKS]);
    const before = (await h.memory.getSiteDoc(SCOPE, 'bim')).version;
    h.storage.putFailures = [1, 2, 3, 4].map(() => new StorageError('conflict'));
    await h.svc.commit(runId);
    const op = h.storage.putOps[0]!;
    expect((await h.svc.discard(runId)).ok).toBe(true);
    expect(h.storage.aborted).toEqual([op]);
    expect((await h.memory.getSiteDoc(SCOPE, 'bim')).version).toBe(before);
    expect(h.lock.owner()).toBeNull();
  });
  it('b outcomeUnknown の後に queryOperation が成立を返せば成功で件数を返す。c 不成立なら saveFailed', async () => {
    for (const [answer, want] of [[{ state: 'done' as const, id: 'bim', version: 'v-done' }, 'ok'], [{ state: 'none' as const }, 'outcomeUnknown']] as const) {
      const h = harness();
      const runId = await fitted(h, [objEntry()], [GLB, MARKS]);
      h.storage.putFailures = [new StorageError('outcomeUnknown')];
      h.storage.queryAnswer = answer;
      const r = await h.svc.commit(runId);
      expect(reasonOf(r)).toBe(want);
      expect(h.storage.queried).toEqual([h.storage.putOps[0]]);
      if (want === 'ok') expect(r.ok && r.value).toEqual({ version: 'v-done', added: 1, replaced: 0, skipped: 0 });
      else expect(h.svc.state()).toBe('saveFailed');
    }
  });
});

describe('UT-2664 削除・名前の直し・承認と却下は操作 ID を null で書き、消えたオブジェクトのファイルは成立の後に消える', () => {
  it('a rename・b approve・c ids の削除・d all の削除', async () => {
    const h = harness();
    const a = storedObject(ID(11));
    const b = storedObject(ID(12), {}, makeGlb({ index: 32 }), makeMarks([2]));
    await putObjects(h, [a, b]);
    const files = (x: typeof a) => x.files.map(([f]) => f);
    const opId = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
    let version = (await h.memory.getSiteDoc(SCOPE, 'bim')).version as string;
    const u1 = await h.svc.update({ handle: HANDLE, changes: [{ id: ID(11), op: 'rename', name: '棚', basis: a.object.changedAt }], version, opId: opId(1) });
    expect(u1.ok).toBe(true);
    version = u1.ok ? u1.value.version : '';
    const u2 = await h.svc.update({ handle: HANDLE, changes: [{ id: ID(12), op: 'approve', basis: b.object.changedAt }], version, opId: opId(2) });
    expect(u2.ok).toBe(true);
    for (const f of [...files(a), ...files(b)]) expect(await exists(h, f)).toBe(true);
    const renamed = objectsIn(await recordOf(h)).find((o) => o.id === ID(11))!;
    expect(renamed).toMatchObject({ name: '棚', state: 'edited', changedBy: 'rename' });
    version = u2.ok ? u2.value.version : '';
    const d1 = await h.svc.delete({ handle: HANDLE, ids: [ID(11)], version });
    expect(d1.ok).toBe(true);
    for (const f of files(a)) expect(await exists(h, f)).toBe(false);
    for (const f of files(b)) expect(await exists(h, f)).toBe(true);
    const d2 = await h.svc.delete({ handle: HANDLE, all: true, version: d1.ok ? d1.value.version : null });
    expect(d2.ok).toBe(true);
    for (const f of files(b)) expect(await exists(h, f)).toBe(false);
    expect(h.storage.putOps).toEqual([null, null, null, null]);
  });
});

describe('UT-2665 bim:load は known に無い参照のファイルを照合して返し、合わないオブジェクトを unreadable に入れる', () => {
  it('a 正しい・b known・c GLB 無し・d 大きさ違い・e SHA-256 違い・f 印の面の数が GLB と違う', async () => {
    const h = harness();
    const a = storedObject(ID(21));
    const b = storedObject(ID(22));
    const c = storedObject(ID(23));
    const d = storedObject(ID(24));
    const e = storedObject(ID(25));
    const f = storedObject(ID(26), {}, GLB, makeMarks([0, 0]));
    const glbOf = (x: typeof a) => x.files.find(([n]) => n.endsWith('.glb'))!;
    const tampered = (x: typeof a, bytes: Uint8Array) => ({ ...x, files: x.files.map(([n, v]) => [n, n.endsWith('.glb') ? bytes : v] as [string, Uint8Array]) });
    const diff = GLB.slice();
    diff[diff.length - 1] = (diff[diff.length - 1]! + 1) % 256;
    await putObjects(h, [a, b, { ...c, files: c.files.filter(([n]) => n.endsWith('.svm')) }, tampered(d, GLB.slice(0, GLB.length - 4)), tampered(e, diff), f]);
    const r = await h.svc.load({ handle: HANDLE, known: b.files.map(([n]) => n) });
    if (!r.ok || r.value.state !== 'ok') throw new Error('load');
    expect(Object.keys(r.value.files).sort()).toEqual(a.files.map(([n]) => n).sort());
    expect(r.value.files[glbOf(a)[0]]).toEqual(GLB);
    expect(r.value.unreadable).toEqual({ [ID(23)]: 'fileMissing', [ID(24)]: 'fileMismatch', [ID(25)]: 'fileMismatch', [ID(26)]: 'meshInvalid' });
    expect(r.value.members).toHaveLength(6);
  });
});

describe('UT-2666 inspectGlb は §20.2.3 の構成・属性の型・面と頂点の上限を確かめて面の数を返す', () => {
  const tri3000 = (): Uint8Array => makeGlb({ indices: Array.from({ length: 9000 }, (_, i) => i % 3) });
  it('a 面 1 と 3,000 は面の数を返す', () => {
    expect(inspectGlb(GLB)).toEqual({ faces: 1, vertices: 3 });
    expect(inspectGlb(tri3000())).toEqual({ faces: 3000, vertices: 3 });
  });
  it('b〜i は読めない', () => {
    const bad: [string, Uint8Array][] = [
      ['b 面 0', makeGlb({ indices: [] })],
      ['b 面 3,001', makeGlb({ indices: Array.from({ length: 9003 }, (_, i) => i % 3) })],
      ['c メッシュ 2', mutate(GLB, (j) => j['meshes'].push(j['meshes'][0]))],
      ['d テクスチャ', mutate(GLB, (j) => ((j['textures'] = [{ source: 0 }]), (j['images'] = [{ uri: 'x.png' }])))],
      ['e POSITION が float16 相当(5122)', mutate(GLB, (j) => (j['accessors'][0].componentType = 5122))],
      ['f COLOR_0 が float32', mutate(GLB, (j) => (j['accessors'][1].componentType = 5126))],
      ['g 添字が 8 ビット', mutate(GLB, (j) => (j['accessors'][2].componentType = 5121))],
      ['h 頂点が面の 3 倍 + 1', makeGlb({ positions: Array.from({ length: 12 }, (_, i) => i), indices: [0, 1, 2] })],
      ['i mode が線', mutate(GLB, (j) => (j['meshes'][0].primitives[0].mode = 1))],
    ];
    for (const [name, bytes] of bad) expect(inspectGlb(bytes), name).toBeNull();
  });
  it('three を読み込まない(本体の原文に three の import が無い)', () => {
    const src = readFileSync(join(process.cwd(), 'src/main/bim/bim-object-files.ts'), 'utf8');
    expect(src).not.toMatch(/from ['"]three/);
  });
});

describe('UT-2667 bim-object-files.json の全部の GLB で inspectGlb の読めるかと面の数が期待と一致する(TS の側)', () => {
  it('ベクトルの全件', () => {
    const path = join(process.cwd(), 'inference/tests/vectors/bim-object-files.json');
    // ベクトルは推論の部品の側が書く。無ければ skip せずに失敗する。
    expect(existsSync(path)).toBe(true);
    const v = JSON.parse(readFileSync(path, 'utf8')) as { glb: { name: string; base64: string; ok: boolean; faces: number | null; index?: number; colorComponents?: number }[] };
    expect(v.glb.some((g) => g.ok)).toBe(true);
    expect(v.glb.some((g) => !g.ok)).toBe(true);
    expect(new Set(v.glb.filter((g) => g.ok).map((g) => g.index))).toEqual(new Set([16, 32]));
    expect(new Set(v.glb.filter((g) => g.ok).map((g) => g.colorComponents))).toEqual(new Set([3, 4]));
    for (const g of v.glb) {
      const r = inspectGlb(new Uint8Array(Buffer.from(g.base64, 'base64')));
      expect(r !== null, g.name).toBe(g.ok);
      if (g.ok) expect(r!.faces, g.name).toBe(g.faces);
    }
  });
});

describe('UT-W1420 bim:load の照合の段ごとの分岐(大きさ・SHA-256・GLB・印・面の数)', () => {
  it('a 印のファイルだけ無い・b GLB が inspectGlb を通らない・c 印が parseMarks を通らない、d オブジェクトの無い記録', async () => {
    const badGlb = mutate(GLB, (j) => (j['meshes'][0].primitives[0].mode = 1));
    const badMarks = makeMarks([0], [0], 2);
    for (const [name, make, want] of [
      ['a', (x: ReturnType<typeof storedObject>) => ({ ...x, files: x.files.filter(([n]) => n.endsWith('.glb')) }), 'fileMissing'],
      ['b', () => storedObject(ID(31), {}, badGlb), 'meshInvalid'],
      ['c', () => storedObject(ID(31), {}, GLB, badMarks), 'meshInvalid'],
    ] as const) {
      const h = harness();
      const first = make(storedObject(ID(31)));
      const second = storedObject(ID(32));
      await putObjects(h, [first, second]);
      const r = await h.svc.load({ handle: HANDLE, known: [] });
      if (!r.ok || r.value.state !== 'ok') throw new Error(name);
      expect(r.value.unreadable, name).toEqual({ [ID(31)]: want });
      expect(Object.keys(r.value.files).sort(), name).toEqual(second.files.map(([n]) => n).sort());
    }
    const h = harness();
    await h.put(record([wallIn()]));
    const r = await h.svc.load({ handle: HANDLE, known: [] });
    expect(r.ok && r.value.state === 'ok' && [r.value.files, r.value.unreadable]).toEqual([{}, {}]);
  });
});

describe('UT-W1421 inspectGlb の見出しと塊の分岐', () => {
  it('a〜f はどれも例外を投げずに null', () => {
    const { json, bin } = splitGlb(GLB);
    const long = GLB.slice();
    new DataView(long.buffer).setUint32(12, GLB.byteLength, true);
    const badJson = GLB.slice();
    badJson[20] = 0x7b; // '{'
    badJson[21] = 0x7b;
    const cases: [string, Uint8Array][] = [
      ['a 先頭が glTF でない', buildGlb(json, bin, { magic: 0x12345678 })],
      ['b 版 1', buildGlb(json, bin, { version: 1 })],
      ['c JSON の塊が無い', buildGlb(json, bin, { jsonType: 0x004e4942 })],
      ['d 塊の長さがバイト列を超える', long],
      ['e JSON が読めない', badJson],
      ['f accessor の count が bufferView を超える', mutate(GLB, (j) => (j['accessors'][0].count = 4))],
    ];
    for (const [name, bytes] of cases) expect(() => inspectGlb(bytes), name).not.toThrow();
    for (const [name, bytes] of cases) expect(inspectGlb(bytes), name).toBeNull();
  });
});

