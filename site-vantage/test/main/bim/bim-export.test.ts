// 書き出し(詳細設計 §18.4.4・§18.2.5)。偽の推論の口・本物の錠・偽の保存のダイアログ・mkdtemp の書き出し先で試す(bim-service-harness.ts)。
// UUIDv5 の期待値は本体を通さず、試験の中で node:crypto の SHA-1(名前空間の 16 バイト + 名前の UTF-8)から版 5 と変種のビットを立てて作る。
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { JobRequest } from '../../../src/main/ai/provider/inference-provider.ts';
import { instanceKey } from '../../../src/main/model3d/local-paths.ts';
import { SV_IFC_NAMESPACE, exportGuids, exportStoreys, storeyOf, type ExportFs } from '../../../src/main/bim/bim-export.ts';
import { BIM_COLORS, type BimMember, type BimRecord, emptyBimRecord } from '../../../src/shared/bim-api.ts';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import { err } from '../../../src/shared/result.ts';
import { HANDLE, SCOPE, StorageError, harness, member, type Harness } from './bim-service-harness.ts';

const REQ = '55555555-5555-4555-8555-555555555555';
const KIND_NAMES = { wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管', object: 'オブジェクト' } as const;
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const reasonOf = (r: { ok: boolean; error?: { kind: string; reason?: string } }): unknown => (r.ok ? 'ok' : (r.error!.reason ?? r.error!.kind));
const floor = (name: string, z: number, building: string | null = 'A'): FloorView => ({ name, building, floor: z, top: null, id: name, region: null });
const doExport = (h: Harness, format: 'ifc' | 'glb' = 'ifc') => h.svc.export({ handle: HANDLE, format, requestId: REQ, kindNames: KIND_NAMES });
const tmpFiles = (dir: string): string[] => readdirSync(dir).filter((n) => n.endsWith('.tmp'));

/** 試験の中の UUIDv5。 */
function v5(ns: string, name: string): string {
  const h = createHash('sha1').update(Buffer.from(ns.replace(/-/g, ''), 'hex')).update(Buffer.from(name, 'utf8')).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const columnAt = (n: number, bottom: number): BimMember => member({ id: id(n), kind: 'column', params: { position: [0, 0], section: { shape: 'circle', diameter: 0.3 }, bottom, top: bottom + 2 }, fitted: { position: [0, 0], section: { shape: 'circle', diameter: 0.3 }, bottom, top: bottom + 2 } } as never);

async function withRecord(h: Harness, members: BimMember[]): Promise<void> {
  const record: BimRecord = { ...emptyBimRecord(), members };
  await h.put(record);
}

describe('UT-2270 書き出しは錠 → 出す部材 → ダイアログの順に確かめ、取りやめは aborted で錠を取らない', () => {
  it('a. 錠を ai が持つと busy でダイアログを出さない', async () => {
    const h = harness();
    await withRecord(h, [member({ id: id(1) })]);
    h.lock.acquire('label');
    const r = await doExport(h);
    expect(r.ok ? null : r.error).toMatchObject({ reason: 'busy', owner: 'label' });
    expect(h.dialogNames).toEqual([]);
  });
  it('b. candidate と rejected だけは nothingToExport でダイアログを出さない', async () => {
    const h = harness();
    await withRecord(h, [member({ id: id(1), state: 'candidate' }), member({ id: id(2), state: 'rejected', seq: 2 })]);
    expect(reasonOf(await doExport(h))).toBe('nothingToExport');
    expect(h.dialogNames).toEqual([]);
  });
  it('c. ダイアログの取りやめは aborted で錠を取らない', async () => {
    const h = harness();
    await withRecord(h, [member({ id: id(1) })]);
    h.dialog = async () => null;
    const spy = vi.spyOn(h.lock, 'acquire');
    expect(reasonOf(await doExport(h))).toBe('aborted');
    expect(spy).not.toHaveBeenCalled();
  });
  it.each(['ifc', 'glb'] as const)('d. approved 1・edited 1・candidate 1 の %s', async (format) => {
    const h = harness();
    await withRecord(h, [member({ id: id(1) }), member({ id: id(2), state: 'edited', seq: 2 }), member({ id: id(3), state: 'candidate', seq: 3 })]);
    const r = await doExport(h, format);
    expect(h.dialogNames).toEqual([`東棟_20261103-0905.${format}`]);
    const req = h.provider.submitted[0]!;
    expect(req.kind === 'ifcExport' || req.kind === 'glbExport' ? req.payload.members.length : -1).toBe(2);
    expect(h.lock.owner()).toBeNull();
    expect(r.ok && r.value).toEqual({ count: 2 });
  });
});

describe('UT-2271 階は site model の階の列から組み、階の無いサイトは出す部材の下端の最小を高さとする 階 1', () => {
  it('a. 建物 A の 1F・2F と建物の無い B1', () => {
    const s = exportStoreys([floor('1F', 0), floor('2F', 3.5), floor('B1', -3.0, null)], []);
    expect(s.map(({ building, name, elevation }) => ({ building, name, elevation }))).toEqual([
      { building: 'A', name: '1F', elevation: 0 },
      { building: 'A', name: '2F', elevation: 3.5 },
      { building: '', name: 'B1', elevation: -3.0 },
    ]);
    expect(new Set(s.map((x) => x.key)).size).toBe(3);
  });
  it('b. 階の無いサイトは 階 1 で elevation が下端の最小', () => {
    const s = exportStoreys([], [columnAt(1, 0.2), columnAt(2, -0.1), columnAt(3, 1.0)]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ name: '階 1', elevation: -0.1 });
  });
});

describe('UT-2272 storeyOf は下端 + 0.05 以下に床がある階のうち床の最も高い階、無ければ最も低い階', () => {
  const storeys = exportStoreys([floor('1F', 0), floor('2F', 3.5)], []);
  const name = (m: Pick<BimMember, 'kind' | 'params'>): string => storeyOf(m, storeys).name;
  const wall = (bottom: number) => ({ kind: 'wall' as const, params: { start: [0, 0] as const, end: [1, 0] as const, thickness: 0.2, bottom, top: bottom + 2, openings: [] } });
  it('境と種類ごとの下端', () => {
    expect(name(wall(3.45))).toBe('2F');
    expect(name(wall(3.4499))).toBe('1F');
    expect(name({ kind: 'floor', params: { outline: [[0, 0], [1, 0], [1, 1]], height: 3.45, thickness: 0.2 } })).toBe('2F');
    expect(name(columnAt(1, 3.5))).toBe('2F');
    expect(name({ kind: 'pipe', params: { axis: [[0, 0, 3.5], [1, 0, 3.46]], diameters: [0.1] } })).toBe('2F');
    expect(name(columnAt(2, -1.0))).toBe('1F');
  });
});

/** 書き出し先のフォルダと既存の out.ifc(中身 old)。 */
function target(h: Harness): string {
  const dir = mkdtempSync(join(tmpdir(), 'sv-bim-out-'));
  const path = join(dir, 'out.ifc');
  writeFileSync(path, 'old');
  h.dialog = async () => path;
  return path;
}

describe('UT-2273 書き出しは同じフォルダの一時のファイルに書いて fsync し rename で置き換え、失敗では一時のファイルを消す', () => {
  const order: string[] = [];
  const fsWith = (fail: { write?: boolean; rename?: boolean }): ExportFs => ({
    open: (async (p: string, flags: string) => {
      const fh = await open(p, flags);
      return {
        writeFile: async (b: Uint8Array) => {
          if (fail.write) throw new Error('EIO');
          return fh.writeFile(b);
        },
        sync: async () => {
          order.push('fsync');
          return fh.sync();
        },
        close: () => fh.close(),
      };
    }) as unknown as ExportFs['open'],
    rename: (async (a: string, b: string) => {
      order.push('rename');
      if (fail.rename) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return rename(a, b);
    }) as ExportFs['rename'],
    rm,
  });
  it('a. 成功は out.ifc が新しいバイト列で、一時のファイルが残らず、fsync が rename の前', async () => {
    order.length = 0;
    const h = harness({ exportFs: fsWith({}) });
    await withRecord(h, [member({ id: id(1) })]);
    const path = target(h);
    expect((await doExport(h)).ok).toBe(true);
    expect([...readFileSync(path)]).toEqual([1, 2, 3]);
    expect(tmpFiles(join(path, '..'))).toEqual([]);
    expect(order).toEqual(['fsync', 'rename']);
    expect(h.lock.owner()).toBeNull();
  });
  it.each([
    ['b 書き込みの途中の失敗', { write: true }, 'writeFailed'],
    ['d rename の EBUSY', { rename: true }, 'writeFailed'],
  ] as const)('%s', async (_, fail, want) => {
    const h = harness({ exportFs: fsWith(fail) });
    await withRecord(h, [member({ id: id(1) })]);
    const path = target(h);
    expect(reasonOf(await doExport(h))).toBe(want);
    expect(readFileSync(path, 'utf8')).toBe('old');
    expect(tmpFiles(join(path, '..'))).toEqual([]);
    expect(h.lock.owner()).toBeNull();
  });
  it('c. 推論の口の途中の取り消し', async () => {
    const h = harness();
    await withRecord(h, [member({ id: id(1) })]);
    const path = target(h);
    h.provider.exportResult = () => 'hold';
    const p = doExport(h);
    await vi.waitFor(() => expect(h.provider.submitted).toHaveLength(1));
    await h.svc.cancel(REQ);
    expect(reasonOf(await p)).toBe('aborted');
    expect(h.provider.cancelled).toEqual(['job-1']);
    expect(readFileSync(path, 'utf8')).toBe('old');
    expect(tmpFiles(join(path, '..'))).toEqual([]);
    expect(h.lock.owner()).toBeNull();
  });
});

describe('UT-2274 schemaInvalid は書かずに部材の ID を添え、応答の上限を超える書き出しは tooLarge', () => {
  it('a. schemaInvalid と invalid 2 件', async () => {
    const h = harness();
    await withRecord(h, [member({ id: id(1) }), member({ id: id(2), seq: 2 })]);
    const dir = mkdtempSync(join(tmpdir(), 'sv-bim-out-'));
    h.dialog = async () => join(dir, 'x.ifc');
    h.provider.exportResult = () => ({ ok: true, kind: 'ifcExport', value: { status: 'schemaInvalid', bytes: null, invalid: [id(1), id(2)], counts: {} } });
    const r = await doExport(h);
    expect(r.ok ? null : r.error).toMatchObject({ kind: 'bim', reason: 'schemaInvalid', ids: [id(1), id(2)] });
    expect(readdirSync(dir)).toEqual([]);
    expect(h.lock.owner()).toBeNull();
  });
  it('b. 偽の口の tooLarge の失敗は tooLarge', async () => {
    const h = harness();
    await withRecord(h, [member({ id: id(1) })]);
    h.provider.exportResult = () => ({ ok: false, failure: 'badResponse', reason: 'tooLarge' });
    expect(reasonOf(await doExport(h))).toBe('tooLarge');
    expect(h.lock.owner()).toBeNull();
  });
});

describe('UT-2275 ifcExport の payload は部材のサイト座標・状態・確度・外部のキー・階の鍵・表示名と guids を持つ', () => {
  const O1 = id(901);
  const O2 = id(902);
  const wall3 = member({
    id: id(1),
    seq: 3,
    params: { start: [100, 200], end: [108, 200], thickness: 0.2, bottom: 0, top: 3, openings: [
      { id: O1, kind: 'door', u: 1, v: 0, width: 1, height: 2 },
      { id: O2, kind: 'window', u: 4, v: 1, width: 1, height: 1 },
    ] },
  } as never);
  const pipe1 = member({ id: id(2), kind: 'pipe', seq: 1, state: 'edited', params: { axis: [[0, 0, 2.5], [4, 0, 2.5], [4, 3, 2.5]], diameters: [0.1, 0.1] }, fitted: { axis: [[0, 0, 2.5], [4, 0, 2.5]], diameters: [0.1] } } as never);
  it('ifc と glb の payload', async () => {
    const h = harness();
    h.floors = [floor('1F', 0)];
    await withRecord(h, [wall3, pipe1]);
    await doExport(h, 'ifc');
    await doExport(h, 'glb');
    const [ifc, glb] = h.provider.submitted as [Extract<JobRequest, { kind: 'ifcExport' }>, Extract<JobRequest, { kind: 'glbExport' }>];
    expect(ifc.kind).toBe('ifcExport');
    expect(ifc.payload.members).toHaveLength(2);
    expect(ifc.payload.members.every((m) => typeof m.storeyKey === 'string')).toBe(true);
    expect(ifc.payload.members[0]).toMatchObject({ id: id(1), state: 'approved', confidence: 0.8, external: { plateRecordId: null, equipmentKey: null, poiId: null } });
    expect((ifc.payload.members[0]!.params as { start: number[] }).start).toEqual([100, 200]);
    expect(ifc.payload.names).toEqual({ [id(1)]: '壁 3', [id(2)]: '配管 1' });
    expect(Object.keys(ifc.payload.guids).sort()).toEqual(
      ['project', 'site', 'building:A', `storey:${ifc.payload.storeys[0]!.key}`, id(1), id(2), `${id(1)}/opening:${O1}`, `${id(1)}/opening:${O2}`, `${id(1)}/fill:${O1}`, `${id(1)}/fill:${O2}`, `${id(2)}/segment:0`, `${id(2)}/segment:1`].sort(),
    );
    expect(glb.kind).toBe('glbExport');
    expect(glb.payload.members).toHaveLength(2);
    expect(glb.payload.colors).toEqual(BIM_COLORS);
    expect(Object.keys(glb.payload.colors)).toHaveLength(5);
    const text = JSON.stringify([ifc.payload, glb.payload]);
    expect(text).not.toContain(instanceKey(SCOPE.instanceUrl));
    expect(text).not.toContain('ivion.example.com');
    expect(text).not.toContain(`"siteId"`);
  });
});

describe('UT-2276 GlobalId の UUID は §18.2.5 の名前空間と名前の UUIDv5 で、試験の中で作った値と一致する', () => {
  it('名前空間と名前の文字列', () => {
    const key = instanceKey(SCOPE.instanceUrl);
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    const OPEN = id(77);
    const wall = member({ id: id(1), params: { start: [0, 0], end: [4, 0], thickness: 0.2, bottom: 0, top: 3, openings: [{ id: OPEN, kind: 'door', u: 1, v: 0, width: 1, height: 2 }] } } as never);
    const pipe = member({ id: id(2), kind: 'pipe', params: { axis: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], diameters: [0.1, 0.1] }, fitted: { axis: [[0, 0, 0], [1, 0, 0]], diameters: [0.1] } } as never);
    const storeys = exportStoreys([floor('1F', 3.4996), floor('B1', -3.0, null)], []);
    const g = exportGuids(SCOPE, storeys, [wall, pipe]);
    const ns = v5(SV_IFC_NAMESPACE, `${key}/${SCOPE.siteId}`);
    expect(g['project']).toBe(v5(ns, 'project'));
    expect(g['site']).toBe(v5(ns, 'site'));
    expect(g['building:A']).toBe(v5(ns, 'building:A'));
    expect(g['building:']).toBe(v5(ns, 'building:'));
    expect(g[`storey:${storeys[0]!.key}`]).toBe(v5(ns, 'storey:A\u00001F\u00003500'));
    expect(g[`storey:${storeys[1]!.key}`]).toBe(v5(ns, 'storey:\u0000B1\u0000-3000'));
    expect(g[`${id(1)}/opening:${OPEN}`]).toBe(v5(id(1), `opening:${OPEN}`));
    expect(g[`${id(1)}/fill:${OPEN}`]).toBe(v5(id(1), `fill:${OPEN}`));
    expect(g[`${id(2)}/segment:0`]).toBe(v5(id(2), 'segment:0'));
    expect(g[`${id(2)}/segment:1`]).toBe(v5(id(2), 'segment:1'));
  });
});

describe('UT-2277 GlobalId の UUID は書き出しを繰り返しても同じで、階の名前か床の高さを変えると階のものだけ変わる', () => {
  const wall = member({ id: id(1) });
  const guids = (f: FloorView, m: BimMember = wall) => exportGuids(SCOPE, exportStoreys([f], []), [m]);
  const diff = (a: Record<string, string>, b: Record<string, string>): string[] => Object.keys(a).filter((k) => a[k] !== b[k]);
  it('a〜d', () => {
    const base = guids(floor('1F', 0));
    expect(guids(floor('1F', 0))).toEqual(base);
    expect(diff(base, guids(floor('1階', 0)))).toEqual(['storey:s0']);
    expect(diff(base, guids(floor('1F', 0.0004)))).toEqual([]);
    expect(diff(base, guids(floor('1F', 0.0006)))).toEqual(['storey:s0']);
    const moved = member({ id: id(1), params: { start: [5, 5], end: [9, 5], thickness: 0.3, bottom: 1, top: 3, openings: [] } } as never);
    expect(guids(floor('1F', 0), moved)).toEqual(base);
    expect(base[id(1)]).toBe(id(1));
  });
});

describe('UT-W1222 書き出しの各段の失敗で錠と一時のファイルを残さない分岐', () => {
  it('記録の読みの失敗', async () => {
    const h = harness();
    h.storage.getFailure = new StorageError('network');
    expect(reasonOf(await doExport(h))).toBe('network');
    expect(h.lock.owner()).toBeNull();
  });
  it('ダイアログの例外', async () => {
    const h = harness();
    await withRecord(h, [member({ id: id(1) })]);
    h.dialog = async () => {
      throw new Error('dialog');
    };
    expect(reasonOf(await doExport(h))).toBe('writeFailed');
    expect(h.lock.owner()).toBeNull();
  });
  it('錠を取る前の取り消し', async () => {
    const h = harness();
    await withRecord(h, [member({ id: id(1) })]);
    let answer: (p: string | null) => void = () => undefined;
    h.dialog = () => new Promise((r) => (answer = r));
    const spy = vi.spyOn(h.lock, 'acquire');
    const p = doExport(h);
    await vi.waitFor(() => expect(h.dialogNames).toHaveLength(1));
    await h.svc.cancel(REQ);
    answer('/nowhere/out.ifc');
    expect(reasonOf(await p)).toBe('aborted');
    expect(spy).not.toHaveBeenCalled();
    expect(h.lock.owner()).toBeNull();
  });
  it('投入の失敗(inferenceDown)', async () => {
    const h = harness();
    await withRecord(h, [member({ id: id(1) })]);
    const path = target(h);
    h.provider.exportResult = () => ({ ok: false, failure: 'unavailable', reason: 'inferenceDown' });
    expect(reasonOf(await doExport(h))).toBe('inferenceDown');
    expect(tmpFiles(join(path, '..'))).toEqual([]);
    expect(h.lock.owner()).toBeNull();
  });
  it('fsync の失敗', async () => {
    const fs: ExportFs = {
      open: (async (p: string, flags: string) => {
        const fh = await open(p, flags);
        return { writeFile: (b: Uint8Array) => fh.writeFile(b), sync: async () => { throw new Error('EIO'); }, close: () => fh.close() };
      }) as unknown as ExportFs['open'],
      rename,
      rm,
    };
    const h = harness({ exportFs: fs });
    await withRecord(h, [member({ id: id(1) })]);
    const path = target(h);
    expect(reasonOf(await doExport(h))).toBe('writeFailed');
    expect(tmpFiles(join(path, '..'))).toEqual([]);
    expect(existsSync(path) && readFileSync(path, 'utf8')).toBe('old');
    expect(h.lock.owner()).toBeNull();
  });
});

void err;
