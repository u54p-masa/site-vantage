// local-staging.ts(詳細設計 §14.3.5、機能設計 §13.3.5・§13.3.8・§13.20.4)。
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { instanceKey } from '../../../src/main/model3d/local-paths.ts';
import type { LocalStorageProvider } from '../../../src/main/model3d/local-storage.ts';
import { OPERATION_TTL_MS, type RecordId, type Version } from '../../../src/main/model3d/storage-provider.ts';
import { LIBRARY, PLACEMENTS, SCOPE, errno, itemInput, makeStorage, placementInput, prepareBytes, useTmp, uuid, watchedFs, type FsEvent } from './local-helpers.ts';

const tmp = useTmp();
afterEach(() => vi.restoreAllMocks());

const KEY = instanceKey(SCOPE.instanceUrl);
const HOUR = 60 * 60 * 1000;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** rename の先が op.json のときの控えの状態(rename の手前で一時ファイルの中身を読んで覚える)。 */
const controlStates = new WeakMap<FsEvent, string>();
function readControlState(e: FsEvent): string | null {
  if (e.op !== 'rename' || !e.to?.endsWith('op.json')) return null;
  const state = (JSON.parse(readFileSync(e.path, 'utf8')) as { state: string }).state;
  controlStates.set(e, state);
  return state;
}
const controlStateOf = (e: FsEvent): string | null => controlStates.get(e) ?? null;
const readControl = (root: string, op: string): { state: string; [k: string]: unknown } => JSON.parse(readFileSync(join(root, '.staging', op, 'op.json'), 'utf8')) as { state: string };
const modelsDir = (root: string, id: string): string => join(root, 'placements', KEY, 'models', '7', id);
const attrs = (name: string) => [{ name: 'mmviewFileName', value: name }];

interface Rig {
  readonly root: string;
  readonly s: LocalStorageProvider;
  readonly events: FsEvent[];
  readonly clock: { now: number };
  /** 次の rename の手前で投げる条件(当たったら外す)。 */
  failWhen(pred: (e: FsEvent, controlState: string | null) => boolean): void;
}

async function rig(): Promise<Rig> {
  const root = join(tmp(), 'model3d');
  const clock = { now: Date.now() };
  let fail: ((e: FsEvent, c: string | null) => boolean) | null = null;
  const w = watchedFs({
    before: (e) => {
      const c = readControlState(e);
      if (fail !== null && fail(e, c)) {
        fail = null;
        throw errno('EIO');
      }
    },
  });
  const s = await makeStorage(root, { fs: w.fs, now: () => clock.now });
  return {
    root,
    s,
    events: w.events,
    clock,
    failWhen: (pred) => {
      fail = pred;
    },
  };
}

/** moving を書いた直後の rename で止める。 */
function stopAfterMoving(r: Rig): void {
  let seen = false;
  r.failWhen((e, c) => {
    if (c === 'moving') {
      seen = true;
      return false;
    }
    return seen && e.op === 'rename';
  });
}

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return (e as { kind?: string }).kind ?? (e as Error).name;
  }
}

/** a.step(と変換結果 a.json)を持つ記録を作る。 */
async function recordWithStep(r: Rig): Promise<{ id: RecordId; version: Version }> {
  const op = uuid();
  await prepareBytes(r.s, op, PLACEMENTS, 'model', 'a.step', 'step');
  const placed = await r.s.putPlacement(SCOPE, null, placementInput({ attributes: attrs('a.step') }), null, op);
  const w = await r.s.writeConverted({ area: 'placementModel', scope: SCOPE, id: placed.id, name: 'a.json' }, 2, { kind: 'absent' });
  await w.write(0, enc('{}'));
  await w.finish();
  return placed;
}

describe('local-staging', () => {
  it('UT-1253 準備は .staging/<op>/<役割>-<名前>.part へ書き、終えると .part を外し、控えが preparing', async () => {
    const r = await rig();
    const op = uuid();
    const dir = join(r.root, '.staging', op);
    const w = await r.s.prepare(op, PLACEMENTS, 'model', 'a.glb', 6);
    await w.write(0, enc('abc'));
    expect(readdirSync(dir).sort()).toEqual(['model-a.glb.part', 'op.json']);
    await w.write(3, enc('def'));
    await w.finish();
    expect(readdirSync(dir).sort()).toEqual(['model-a.glb', 'op.json']);
    const c = readControl(r.root, op);
    expect(c).toMatchObject({ state: 'preparing', area: { kind: 'placements', instanceUrl: SCOPE.instanceUrl, siteId: 7 }, files: [{ role: 'model', name: 'a.glb' }] });
    await prepareBytes(r.s, op, PLACEMENTS, 'model', 'a.glb', 'again');
    expect(readdirSync(dir).sort()).toEqual(['model-a.glb', 'op.json']);
    expect(readFileSync(join(dir, 'model-a.glb'), 'utf8')).toBe('again');
    expect(readControl(r.root, op)['files']).toEqual([{ role: 'model', name: 'a.glb' }]);
    await prepareBytes(r.s, op, PLACEMENTS, 'icon', 'icon.png', 'png');
    expect(readControl(r.root, op)['files']).toEqual([
      { role: 'model', name: 'a.glb' },
      { role: 'icon', name: 'icon.png' },
    ]);
  });

  it('UT-1254 新規の公開は publishing → ファイルの移し → 記録 → done の順で、記録の前に止まれば記録が無い', async () => {
    // 配置
    {
      const r = await rig();
      const op = uuid();
      await prepareBytes(r.s, op, PLACEMENTS, 'model', 'a.glb', 'm');
      await prepareBytes(r.s, op, PLACEMENTS, 'icon', 'i.png', 'i');
      const from = r.events.length;
      const placed = await r.s.putPlacement(SCOPE, null, placementInput(), null, op);
      const steps = r.events
        .slice(from)
        .filter((e) => e.op === 'rename' && !e.to!.endsWith('instance.json'))
        .map((e) => {
          const c = controlStateOf(e);
          if (c !== null) return `op:${c}`;
          if (e.to!.includes(`/models/7/${placed.id}/`)) return 'model';
          if (e.to!.endsWith(`/icons/7/${placed.id}.png`)) return 'icon';
          if (e.to!.endsWith(`/records/7/${placed.id}.json`)) return 'record';
          return 'other';
        });
      expect(steps).toEqual(['op:publishing', 'model', 'icon', 'record', 'op:done']);
      expect(readControl(r.root, op)).toMatchObject({ state: 'done', id: placed.id, result: { id: placed.id, version: placed.version } });
    }
    // アイテム
    {
      const r = await rig();
      const op = uuid();
      await prepareBytes(r.s, op, LIBRARY, 'model', 'm.glb', 'm');
      await prepareBytes(r.s, op, LIBRARY, 'thumbnail', 't.png', 't');
      const from = r.events.length;
      const item = await r.s.putItem(null, itemInput({ thumbnailFileName: 't.png' }), null, 'C', op);
      const steps = r.events
        .slice(from)
        .filter((e) => e.op === 'rename')
        .map((e) => controlStateOf(e) ?? (e.to!.includes(`/cadlib/${item.id}/`) ? 'file' : e.to!.endsWith('catalog.json') ? 'catalog' : 'other'));
      expect(steps).toEqual(['publishing', 'file', 'file', 'catalog', 'done']);
    }
    // a. 移しの後・記録の前で止める
    {
      const r = await rig();
      const op = uuid();
      await prepareBytes(r.s, op, PLACEMENTS, 'model', 'a.glb', 'm');
      r.failWhen((e) => e.op === 'rename' && e.to!.includes('/records/'));
      expect(await kindOf(r.s.putPlacement(SCOPE, null, placementInput(), null, op))).not.toBe('ok');
      expect((await r.s.listPlacements(SCOPE)).records).toEqual([]);
      expect(await r.s.queryOperation(op)).toEqual({ state: 'prepared' });
    }
    // b. 記録の後・done の前で止める
    {
      const r = await rig();
      const op = uuid();
      await prepareBytes(r.s, op, PLACEMENTS, 'model', 'a.glb', 'm');
      r.failWhen((_e, c) => c === 'done');
      expect(await kindOf(r.s.putPlacement(SCOPE, null, placementInput(), null, op))).not.toBe('ok');
      expect((await r.s.listPlacements(SCOPE)).records).toHaveLength(1);
      expect(await r.s.queryOperation(op)).toEqual({ state: 'prepared' });
      // 同じ操作 ID の公開の 2 回目は 2 件目を作らない。
      const again = await r.s.putPlacement(SCOPE, null, placementInput(), null, op);
      const list = await r.s.listPlacements(SCOPE);
      expect(list.records.map((x) => x.id)).toEqual([again.id]);
      expect(await r.s.queryOperation(op)).toEqual({ state: 'done', ...again });
    }
  });

  it('UT-1255 更新の公開は publishing → 記録 → moving → 移しと旧ファイルの消去 → done の順', async () => {
    {
      const r = await rig();
      const placed = await recordWithStep(r);
      const op = uuid();
      await prepareBytes(r.s, op, PLACEMENTS, 'model', 'b.glb', 'glb');
      const from = r.events.length;
      await r.s.putPlacement(SCOPE, placed.id, placementInput({ attributes: attrs('b.glb') }), placed.version, op);
      const renames = r.events.slice(from).filter((e) => e.op === 'rename');
      const recordAt = renames.findIndex((e) => e.to!.endsWith(`/records/7/${placed.id}.json`));
      const modelAt = renames.findIndex((e) => e.to!.endsWith(`/${placed.id}/b.glb`));
      expect(recordAt).toBeGreaterThanOrEqual(0);
      expect(recordAt).toBeLessThan(modelAt);
      expect(renames.map(controlStateOf).filter((c) => c !== null)).toEqual(['publishing', 'moving', 'done']);
      expect(readdirSync(modelsDir(r.root, placed.id))).toEqual(['b.glb']);
    }
    // moving を書いた直後で止め、recover が前へ進める。
    {
      const r = await rig();
      const placed = await recordWithStep(r);
      const op = uuid();
      await prepareBytes(r.s, op, PLACEMENTS, 'model', 'b.glb', 'glb');
      stopAfterMoving(r);
      expect(await kindOf(r.s.putPlacement(SCOPE, placed.id, placementInput({ attributes: attrs('b.glb') }), placed.version, op))).not.toBe('ok');
      expect(readControl(r.root, op).state).toBe('moving');
      expect(existsSync(join(modelsDir(r.root, placed.id), 'b.glb'))).toBe(false);
      const result = await r.s.recover();
      expect(result.completed).toBe(1);
      expect(readControl(r.root, op).state).toBe('done');
      expect(readdirSync(modelsDir(r.root, placed.id))).toEqual(['b.glb']);
    }
  });

  it('UT-1256 照会と取りやめは控えの状態で振る舞いを変える', async () => {
    const r = await rig();
    const preparing = uuid();
    await prepareBytes(r.s, preparing, PLACEMENTS, 'model', 'a.glb', 'm');
    const publishing = uuid();
    await prepareBytes(r.s, publishing, PLACEMENTS, 'model', 'a.glb', 'm');
    r.failWhen((e) => e.op === 'rename' && e.to!.includes('/records/'));
    await kindOf(r.s.putPlacement(SCOPE, null, placementInput(), null, publishing));
    expect(readControl(r.root, publishing).state).toBe('publishing');
    const done = uuid();
    await prepareBytes(r.s, done, PLACEMENTS, 'model', 'a.glb', 'm');
    const placed = await r.s.putPlacement(SCOPE, null, placementInput(), null, done);
    const moving = uuid();
    const base = await recordWithStep(r);
    await prepareBytes(r.s, moving, PLACEMENTS, 'model', 'b.glb', 'b');
    stopAfterMoving(r);
    await kindOf(r.s.putPlacement(SCOPE, base.id, placementInput({ attributes: attrs('b.glb') }), base.version, moving));
    expect(readControl(r.root, moving).state).toBe('moving');

    expect(await r.s.queryOperation(preparing)).toEqual({ state: 'prepared' });
    expect(await r.s.queryOperation(publishing)).toEqual({ state: 'prepared' });
    expect(await r.s.queryOperation(done)).toEqual({ state: 'done', id: placed.id, version: placed.version });
    expect(await r.s.queryOperation(moving)).toMatchObject({ state: 'done', id: base.id });
    expect(await r.s.queryOperation(uuid())).toEqual({ state: 'none' });

    for (const op of [preparing, publishing, done, moving, uuid()]) await r.s.abortOperation(op);
    expect(existsSync(join(r.root, '.staging', preparing))).toBe(false);
    expect(existsSync(join(r.root, '.staging', publishing))).toBe(false);
    expect(readControl(r.root, done).state).toBe('done');
    expect(readControl(r.root, moving).state).toBe('moving');
  });

  it('UT-1257 回収は控えの状態と 24 時間の境界で準備と控えを片付ける', async () => {
    const r = await rig();
    const t0 = r.clock.now;
    const now = t0 + OPERATION_TTL_MS + 1;
    // a. moving
    const a = uuid();
    const base = await recordWithStep(r);
    await prepareBytes(r.s, a, PLACEMENTS, 'model', 'b.glb', 'b');
    stopAfterMoving(r);
    await kindOf(r.s.putPlacement(SCOPE, base.id, placementInput({ attributes: attrs('b.glb') }), base.version, a));
    // c. 24 時間 + 1 ms の preparing
    const c = uuid();
    await prepareBytes(r.s, c, PLACEMENTS, 'model', 'c.glb', 'c');
    // d. 古い publishing で記録の版が控えの版と一致
    const d = uuid();
    await prepareBytes(r.s, d, PLACEMENTS, 'model', 'd.glb', 'd');
    r.failWhen((_e, st) => st === 'done');
    await kindOf(r.s.putPlacement(SCOPE, null, placementInput(), null, d));
    // e. 同じく古い publishing で一致しない(記録が書かれていない)
    const e = uuid();
    await prepareBytes(r.s, e, PLACEMENTS, 'model', 'e.glb', 'e');
    r.failWhen((ev) => ev.op === 'rename' && ev.to!.includes('/records/'));
    await kindOf(r.s.putPlacement(SCOPE, null, placementInput(), null, e));
    // f. 24 時間 + 1 ms の done
    const f = uuid();
    await prepareBytes(r.s, f, PLACEMENTS, 'model', 'f.glb', 'f');
    await r.s.putPlacement(SCOPE, null, placementInput(), null, f);
    // b. 24 時間ちょうどの preparing
    r.clock.now = t0 + 1;
    const b = uuid();
    await prepareBytes(r.s, b, PLACEMENTS, 'model', 'b.glb', 'b');
    // g. 1 時間前の done
    r.clock.now = now - HOUR;
    const g = uuid();
    await prepareBytes(r.s, g, PLACEMENTS, 'model', 'g.glb', 'g');
    await r.s.putPlacement(SCOPE, null, placementInput(), null, g);
    expect([a, c, d, e, f, b, g].map((op) => readControl(r.root, op).state)).toEqual(['moving', 'preparing', 'publishing', 'publishing', 'done', 'preparing', 'done']);

    r.clock.now = now;
    const result = await r.s.recover();
    expect(readControl(r.root, a).state).toBe('done');
    expect(readControl(r.root, b).state).toBe('preparing');
    expect(readControl(r.root, g).state).toBe('done');
    expect(existsSync(join(r.root, '.staging', c))).toBe(false);
    expect(existsSync(join(r.root, '.staging', e))).toBe(false);
    expect(readControl(r.root, d).state).toBe('done');
    expect(existsSync(join(r.root, '.staging', f))).toBe(false);
    expect(result.completed).toBe(2);
  });

  it('UT-1258 回収は 24 時間より古く参照されない置き場とファイルだけを消す', async () => {
    const r = await rig();
    const realNow = Date.now();
    const old = new Date(realNow - 25 * HOUR);
    const young = new Date(realNow - HOUR);
    // 配置: a.step を参照する記録
    const placed = await r.s.putPlacement(SCOPE, null, placementInput({ attributes: attrs('a.step') }), null, null);
    const pdir = modelsDir(r.root, placed.id);
    mkdirSync(pdir, { recursive: true });
    for (const n of ['a.step', 'a.json', 'x.bin', 'y.bin']) writeFileSync(join(pdir, n), n);
    const orphanOld = modelsDir(r.root, uuid());
    const orphanYoung = modelsDir(r.root, uuid());
    for (const d of [orphanOld, orphanYoung]) {
      mkdirSync(d);
      writeFileSync(join(d, 'z.glb'), 'z');
    }
    // ライブラリ: m.glb と t.png を参照するアイテム
    const item = await r.s.putItem(null, itemInput({ fileName: 'm.glb', thumbnailFileName: 't.png' }), null, 'C', null);
    const idir = join(r.root, 'library', 'cadlib', item.id);
    mkdirSync(idir, { recursive: true });
    for (const n of ['m.glb', 't.png', 'm.json', 'q.bin', 'r.bin']) writeFileSync(join(idir, n), n);
    const libOld = join(r.root, 'library', 'cadlib', uuid());
    const libYoung = join(r.root, 'library', 'cadlib', uuid());
    for (const d of [libOld, libYoung]) {
      mkdirSync(d);
      writeFileSync(join(d, 'w.glb'), 'w');
    }
    const touch = (p: string, t: Date): void => utimesSync(p, t, t);
    for (const n of ['a.step', 'a.json', 'x.bin']) touch(join(pdir, n), old);
    touch(join(pdir, 'y.bin'), young);
    for (const n of ['m.glb', 't.png', 'm.json', 'q.bin']) touch(join(idir, n), old);
    touch(join(idir, 'r.bin'), young);
    touch(join(orphanOld, 'z.glb'), old);
    touch(orphanOld, old);
    touch(join(orphanYoung, 'z.glb'), young);
    touch(orphanYoung, young);
    touch(join(libOld, 'w.glb'), old);
    touch(libOld, old);
    touch(join(libYoung, 'w.glb'), young);
    touch(libYoung, young);
    touch(pdir, old);
    touch(idir, old);

    const result = await r.s.recover();
    expect(readdirSync(pdir).sort()).toEqual(['a.json', 'a.step', 'y.bin']);
    expect(readdirSync(idir).sort()).toEqual(['m.glb', 'm.json', 'r.bin', 't.png']);
    expect(existsSync(orphanOld)).toBe(false);
    expect(existsSync(orphanYoung)).toBe(true);
    expect(existsSync(libOld)).toBe(false);
    expect(existsSync(libYoung)).toBe(true);
    expect(result.removed).toBe(4);
  });

  it('UT-W811 local-staging の控えの状態の移りの分岐', async () => {
    const r = await rig();
    // 壊れた・知らない控え
    const broken = uuid();
    const unknown = uuid();
    mkdirSync(join(r.root, '.staging', broken));
    writeFileSync(join(r.root, '.staging', broken, 'op.json'), '{not json');
    mkdirSync(join(r.root, '.staging', unknown));
    writeFileSync(join(r.root, '.staging', unknown, 'op.json'), JSON.stringify({ state: 'weird', at: 0 }));
    expect(await r.s.queryOperation(broken)).toEqual({ state: 'none' });
    expect(await r.s.queryOperation(unknown)).toEqual({ state: 'none' });
    expect(await kindOf(r.s.putPlacement(SCOPE, null, placementInput(), null, broken))).toBe('corrupt');
    expect(await kindOf(r.s.prepare(broken, PLACEMENTS, 'model', 'a.glb', 1))).toBe('conflict');
    await r.s.abortOperation(broken);
    expect(existsSync(join(r.root, '.staging', broken))).toBe(false);
    // 新規と更新の公開の各段の後で止めた控え
    const stages: { op: string; expected: string; after: 'done' | 'removed' }[] = [];
    const prepOnly = uuid();
    await prepareBytes(r.s, prepOnly, PLACEMENTS, 'model', 'p.glb', 'p');
    stages.push({ op: prepOnly, expected: 'preparing', after: 'removed' });
    const beforeRecord = uuid();
    await prepareBytes(r.s, beforeRecord, PLACEMENTS, 'model', 'p.glb', 'p');
    r.failWhen((e) => e.op === 'rename' && e.to!.includes('/records/'));
    await kindOf(r.s.putPlacement(SCOPE, null, placementInput(), null, beforeRecord));
    stages.push({ op: beforeRecord, expected: 'publishing', after: 'removed' });
    const afterRecord = uuid();
    await prepareBytes(r.s, afterRecord, PLACEMENTS, 'model', 'p.glb', 'p');
    r.failWhen((_e, c) => c === 'done');
    await kindOf(r.s.putPlacement(SCOPE, null, placementInput(), null, afterRecord));
    stages.push({ op: afterRecord, expected: 'publishing', after: 'done' });
    const base = await recordWithStep(r);
    const updBefore = uuid();
    await prepareBytes(r.s, updBefore, PLACEMENTS, 'model', 'u.glb', 'u');
    r.failWhen((e) => e.op === 'rename' && e.to!.endsWith(`/records/7/${base.id}.json`));
    await kindOf(r.s.putPlacement(SCOPE, base.id, placementInput({ attributes: attrs('u.glb') }), base.version, updBefore));
    stages.push({ op: updBefore, expected: 'publishing', after: 'removed' });
    // 同じ中身・同じ時刻の記録は同じ版になるので、時計を進めて別の版にする。
    r.clock.now += 1;
    const updMoving = uuid();
    await prepareBytes(r.s, updMoving, PLACEMENTS, 'model', 'u.glb', 'u');
    stopAfterMoving(r);
    await kindOf(r.s.putPlacement(SCOPE, base.id, placementInput({ attributes: attrs('u.glb') }), base.version, updMoving));
    stages.push({ op: updMoving, expected: 'moving', after: 'done' });
    for (const st of stages) expect(readControl(r.root, st.op).state, st.op).toBe(st.expected);
    r.clock.now += OPERATION_TTL_MS + 1;
    const oldTime = new Date(Date.now() - OPERATION_TTL_MS - HOUR);
    utimesSync(join(r.root, '.staging', unknown), oldTime, oldTime);
    await expect(r.s.recover()).resolves.toBeDefined();
    for (const st of stages) {
      if (st.after === 'removed') expect(existsSync(join(r.root, '.staging', st.op)), st.op).toBe(false);
      else expect(readControl(r.root, st.op).state, st.op).toBe('done');
    }
    expect(existsSync(join(r.root, '.staging', unknown))).toBe(false);
  });

  it('UT-W812 回収の走査は 1,000 項目ごとに setImmediate で譲る', { timeout: 60_000 }, async () => {
    const r = await rig();
    const cadlib = join(r.root, 'library', 'cadlib');
    mkdirSync(cadlib, { recursive: true });
    const old = new Date(Date.now() - 25 * HOUR);
    for (let i = 0; i < 2500; i += 1) {
      const d = join(cadlib, uuid());
      mkdirSync(d);
      utimesSync(d, old, old);
    }
    const spy = vi.spyOn(globalThis, 'setImmediate');
    const result = await r.s.recover();
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(readdirSync(cadlib)).toEqual([]);
    expect(result.removed).toBe(2500);
  });
});
