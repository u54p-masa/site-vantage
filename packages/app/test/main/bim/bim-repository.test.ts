// bim-repository.ts(詳細設計 §18.4.3、機能設計 §17.10.2・§17.10.4)。メモリの保存先(段 A)に失敗と競合の差し込みを足して試す。
import { describe, expect, it } from 'vitest';
import { mergeRun } from '../../../src/main/bim/bim-merge.ts';
import { BimRepository, applyChanges, clearedRecord, loadedOf, removeMembers, type BimStorage } from '../../../src/main/bim/bim-repository.ts';
import { FaultyStorage } from '../../../src/main/model3d/faulty-storage.ts';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import { StorageError, type PlacementScope, type SiteDocName, type Version, type WriteCondition } from '../../../src/main/model3d/storage-provider.ts';
import { encodeBimRecord, parseBimRecord, type BimMember, type BimRecord } from '../../../src/shared/bim-api.ts';
import { BEFORE, NOW, RANGE, columnAt, fittedOf, member, objectMember, pipeAt, record, run, runRecord, slabAt, wallAt } from './bim-record-fixtures.ts';

const SCOPE: PlacementScope = { instanceUrl: 'https://ivion.example.com', siteId: 3 };
const MIB16 = 16 * 1024 * 1024;

/** 呼び出しを数え、前に差し込みを置ける保存先(実物の口の型から導く)。 */
class Spy implements BimStorage {
  readonly inner: BimStorage;
  gets = 0;
  readonly puts: { condition: WriteCondition; op: string | null }[] = [];
  readonly removes: { scope: PlacementScope; name: SiteDocName; expected: Version }[] = [];
  onGet: ((n: number) => Promise<void>) | null = null;
  onPut: ((n: number) => Promise<void>) | null = null;
  removeResult: { filesLeft: boolean } | null = null;
  constructor(inner: BimStorage) {
    this.inner = inner;
  }
  async getSiteDoc(scope: PlacementScope, name: SiteDocName): Promise<{ readonly version: Version; readonly bytes: Uint8Array }> {
    this.gets += 1;
    await this.onGet?.(this.gets);
    return this.inner.getSiteDoc(scope, name);
  }
  async putSiteDoc(scope: PlacementScope, name: SiteDocName, bytes: Uint8Array, condition: WriteCondition, op: string | null): Promise<Version> {
    this.puts.push({ condition, op });
    await this.onPut?.(this.puts.length);
    return this.inner.putSiteDoc(scope, name, bytes, condition, op);
  }
  async removeSiteDoc(scope: PlacementScope, name: SiteDocName, expected: Version): Promise<{ readonly filesLeft: boolean }> {
    this.removes.push({ scope, name, expected });
    const r = await this.inner.removeSiteDoc(scope, name, expected);
    return this.removeResult ?? r;
  }
  prepare: BimStorage['prepare'] = (op, area, role, name, total) => this.inner.prepare(op, area, role, name, total);
  statFile: BimStorage['statFile'] = (ref) => this.inner.statFile(ref);
  readFile: BimStorage['readFile'] = (ref, offset, size, expected) => this.inner.readFile(ref, offset, size, expected);
  queryOperation: BimStorage['queryOperation'] = (op) => this.inner.queryOperation(op);
  abortOperation: BimStorage['abortOperation'] = (op) => this.inner.abortOperation(op);
}

function setup(initial?: BimRecord | Uint8Array) {
  const memory = new MemoryStorageProvider({ guarantee: 'A' });
  const faulty = new FaultyStorage(memory);
  const spy = new Spy(faulty);
  const repo = new BimRepository(() => spy);
  const seed = async (): Promise<void> => {
    if (initial === undefined) return;
    await memory.putSiteDoc(SCOPE, 'bim', initial instanceof Uint8Array ? initial : encodeBimRecord(initial), { kind: 'absent' }, null);
  };
  const current = async (): Promise<BimRecord | null> => {
    try {
      const doc = await memory.getSiteDoc(SCOPE, 'bim');
      const p = parseBimRecord(doc.bytes);
      return p.ok ? p.record : null;
    } catch {
      return null;
    }
  };
  /** 他の書き手: 今の記録を読み、変えて書く。 */
  const other = async (change: (r: BimRecord) => BimRecord | Uint8Array | null): Promise<void> => {
    const doc = await memory.getSiteDoc(SCOPE, 'bim');
    const p = parseBimRecord(doc.bytes);
    const next = change(p.ok ? p.record : record());
    if (next === null) await memory.removeSiteDoc(SCOPE, 'bim', doc.version);
    else await memory.putSiteDoc(SCOPE, 'bim', next instanceof Uint8Array ? next : encodeBimRecord(next), { kind: 'match', version: doc.version }, null);
  };
  return { memory, faulty, spy, repo, seed, current, other };
}

const A = member('wall', wallAt(1, 1), { id: 'aaaaaaaa-0000-4000-8000-000000000001' });
const B = member('column', columnAt(5, 5), { id: 'aaaaaaaa-0000-4000-8000-000000000002' });
const C = member('pipe', pipeAt(1, 5), { id: 'aaaaaaaa-0000-4000-8000-000000000003' });
const BASE = record([A, B, C], { nextSeq: { wall: 2, floor: 1, ceiling: 1, column: 2, pipe: 2, object: 1 }, runs: [runRecord(), runRecord(), runRecord()] });
const base = (): BimRecord => structuredClone(BASE);
const approveAB = (r: BimRecord) => applyChanges(r, [{ id: A.id, op: 'approve', basis: BEFORE }, { id: B.id, op: 'approve', basis: BEFORE }], NOW);
const commitFn = (r: BimRecord) => {
  const m = mergeRun(r, run(), RANGE, [fittedOf('floor', slabAt(1, 1))], () => crypto.randomUUID(), NOW);
  return { ok: true as const, value: { record: m.record, value: m.counts } };
};

describe('UT-2264 記録の読みは notFound を空の記録(版 null)にし、読めない記録の種類を返す', () => {
  it('a notFound は empty', async () => {
    const { repo } = setup();
    const r = await repo.read(SCOPE);
    expect(r.ok && loadedOf(r.value)).toEqual({ state: 'empty' });
  });
  it('b 正しい記録は ok と版・書ける・部材・実行の記録', async () => {
    const t = setup(base());
    await t.seed();
    const version = (await t.memory.getSiteDoc(SCOPE, 'bim')).version;
    const r = await t.repo.read(SCOPE);
    expect(r.ok && loadedOf(r.value)).toEqual({ state: 'ok', version, writable: true, members: base().members, runs: base().runs, files: {}, unreadable: {} });
  });
  it('c JSON でないバイト列は unreadable の corrupt で版を添える', async () => {
    const t = setup(new TextEncoder().encode('not json'));
    await t.seed();
    const version = (await t.memory.getSiteDoc(SCOPE, 'bim')).version;
    const r = await t.repo.read(SCOPE);
    expect(r.ok && loadedOf(r.value)).toEqual({ state: 'unreadable', reason: 'corrupt', version });
  });
  it('d version 2 の記録は unreadable の newerFormat で版を添える', async () => {
    const t = setup(new TextEncoder().encode(JSON.stringify({ ...base(), version: 2 })));
    await t.seed();
    const version = (await t.memory.getSiteDoc(SCOPE, 'bim')).version;
    const r = await t.repo.read(SCOPE);
    expect(r.ok && loadedOf(r.value)).toEqual({ state: 'unreadable', reason: 'newerFormat', version });
  });
});

/** UTF-8 でちょうど target バイトになる記録(外部のキーに全角の文字を入れ、最後に 1・2 バイトの文字へ替えて合わせる)。 */
function recordOfBytes(target: number): BimRecord {
  const ext = () => ({ plateRecordId: 'あ'.repeat(256), equipmentKey: 'あ'.repeat(256), poiId: 'あ'.repeat(256) });
  const one = member('wall', wallAt(1, 1), { external: ext() });
  const per = encodeBimRecord(record([one])).byteLength - encodeBimRecord(record()).byteLength;
  const k = Math.ceil((target - encodeBimRecord(record()).byteLength + 1) / (per + 1));
  const members: BimMember[] = Array.from({ length: k }, () => member('wall', wallAt(1, 1), { external: ext() }));
  let excess = encodeBimRecord(record(members)).byteLength - target;
  for (let i = members.length - 1; i >= 0 && excess > 0; i--) {
    const e = { ...members[i]!.external } as Record<string, string>;
    for (const key of ['plateRecordId', 'equipmentKey', 'poiId']) {
      const chars = [...e[key]!];
      for (let c = 0; c < chars.length && excess > 0; c++) {
        chars[c] = excess >= 2 ? 'a' : 'é';
        excess -= excess >= 2 ? 2 : 1;
      }
      e[key] = chars.join('');
    }
    members[i] = { ...members[i]!, external: e as unknown as BimMember['external'] };
  }
  return record(members);
}

describe('UT-2265 書く前に UTF-8 の長さで 16 MiB を確かめ、超えれば書かずに tooLarge', () => {
  it('a 16,777,216 バイトは書く', async () => {
    const big = recordOfBytes(MIB16);
    expect(encodeBimRecord(big).byteLength).toBe(MIB16);
    const t = setup();
    const r = await t.repo.update(SCOPE, () => ({ ok: true, value: { record: big, value: null } }), 0);
    expect(r.ok).toBe(true);
    expect(t.spy.puts).toHaveLength(1);
  });
  it('b 16,777,217 バイトは putSiteDoc を呼ばず tooLarge(文字列の長さは 16 MiB 未満)', async () => {
    const big = recordOfBytes(MIB16 + 1);
    expect(encodeBimRecord(big).byteLength).toBe(MIB16 + 1);
    expect(JSON.stringify(big).length).toBeLessThan(MIB16);
    const t = setup();
    const r = await t.repo.update(SCOPE, () => ({ ok: true, value: { record: big, value: null } }), 0);
    expect(r).toEqual({ ok: false, error: { kind: 'bim', reason: 'tooLarge' } });
    expect(t.spy.puts).toHaveLength(0);
  });
  it('c 部材 10,001 件になる commit は tooLarge', async () => {
    const t = setup();
    const many = Array.from({ length: 10_001 }, (_, i) => fittedOf('wall', wallAt(i * 10 + 100, 1)));
    const r = await t.repo.update(SCOPE, (rec) => {
      const m = mergeRun(rec, run(), RANGE, many, () => crypto.randomUUID(), NOW);
      return { ok: true, value: { record: m.record, value: m.counts } };
    }, 3);
    expect(r).toEqual({ ok: false, error: { kind: 'bim', reason: 'tooLarge' } });
    expect(t.spy.puts).toHaveLength(0);
  });
});

describe('UT-2266 競合のときは読み直して当て直し、update・delete は 1 回、commit は 3 回まで', () => {
  const ops = {
    update: { retries: 1, fn: approveAB },
    delete: { retries: 1, fn: (r: BimRecord) => ({ ok: true as const, value: { record: removeMembers(r, [A.id]), value: null } }) },
    commit: { retries: 3, fn: commitFn },
  } as const;
  for (const [name, n, ok] of [
    ['update', 1, true],
    ['update', 2, false],
    ['delete', 1, true],
    ['delete', 2, false],
    ['commit', 3, true],
    ['commit', 4, false],
  ] as const) {
    it(`${name} の n = ${n} は${ok ? '書ける' : ' conflict'}`, async () => {
      const t = setup(base());
      await t.seed();
      t.faulty.setRule({ op: 'putSiteDoc', kind: 'conflict', times: n });
      const op = ops[name];
      const r = await t.repo.update(SCOPE, op.fn as (r: BimRecord) => ReturnType<typeof commitFn>, op.retries);
      if (ok) {
        expect(r.ok).toBe(true);
        expect(t.spy.gets).toBe(n + 1);
        expect(await t.current()).not.toEqual(base());
      } else {
        expect(r).toEqual({ ok: false, error: { kind: 'conflict' } });
        expect(await t.current()).toEqual(base());
      }
      expect(t.spy.puts.every((p) => p.op === null)).toBe(true);
    });
  }
});

describe('UT-2267 bim:update の当て直しは changedAt が basis と一致する部材だけで、1 つでも違えば全部を書かない', () => {
  it('a 他の書き手が C だけを変えたら、読み直して A・B を当てて書く', async () => {
    const t = setup(base());
    await t.seed();
    t.spy.onPut = async (n) => {
      if (n === 1) await t.other((r) => ({ ...r, members: r.members.map((m) => (m.id === C.id ? { ...m, state: 'rejected', changedAt: NOW, changedBy: 'reject' } : m)) }));
    };
    const r = await t.repo.update(SCOPE, approveAB, 1);
    expect(r.ok && r.value.value.map((m) => [m.id, m.state])).toEqual([
      [A.id, 'approved'],
      [B.id, 'approved'],
    ]);
    const now = await t.current();
    expect(now?.members.map((m) => m.state)).toEqual(['approved', 'approved', 'rejected']);
  });
  for (const [label, change] of [
    ['b A を変える', (r: BimRecord) => ({ ...r, members: r.members.map((m) => (m.id === A.id ? { ...m, state: 'rejected', changedAt: NOW, changedBy: 'reject' } : m)) as BimMember[] })],
    ['c A を消す', (r: BimRecord) => removeMembers(r, [A.id])],
  ] as const) {
    it(`${label} と conflict で何も書かない`, async () => {
      const t = setup(base());
      await t.seed();
      t.spy.onPut = async (n) => {
        if (n === 1) await t.other(change);
      };
      let after: BimRecord | null = null;
      const r = await t.repo.update(SCOPE, approveAB, 1);
      after = await t.current();
      expect(r).toEqual({ ok: false, error: { kind: 'conflict' } });
      expect(t.spy.puts).toHaveLength(1);
      // 他の書き手の値のまま(B も承認されていない)。
      expect(after?.members.find((m) => m.id === B.id)?.state).toBe('candidate');
    });
  }
});

describe('UT-2268 全部材の削除は読める記録の部材と通し番号を空にして実行の記録を残し、壊れた記録は消し、新しい版は拒む', () => {
  it('a 部材 5(オブジェクト 1 を含む)・runs 3 の記録は members 空・nextSeq 全部 1(object を含む)・runs 3 で書く', async () => {
    const five = record([A, B, C, member('floor', slabAt(1, 1)), objectMember()], { nextSeq: { wall: 4, floor: 3, ceiling: 2, column: 9, pipe: 2, object: 6 }, runs: [runRecord(), runRecord(), runRecord()] });
    const t = setup(five);
    await t.seed();
    const r = await t.repo.clear(SCOPE, 1);
    const now = await t.current();
    expect(r.ok && r.value.version).toBe((await t.memory.getSiteDoc(SCOPE, 'bim')).version);
    expect(now?.members).toEqual([]);
    expect(now?.nextSeq).toEqual({ wall: 1, floor: 1, ceiling: 1, column: 1, pipe: 1, object: 1 });
    expect(now?.runs).toEqual(five.runs);
    expect(t.spy.puts.map((p) => p.op)).toEqual([null]);
  });
  it('b corrupt の記録は removeSiteDoc を範囲・bim・読んだ版で呼び、filesLeft にかかわらず version null', async () => {
    const t = setup(new TextEncoder().encode('{broken'));
    await t.seed();
    const version = (await t.memory.getSiteDoc(SCOPE, 'bim')).version;
    t.spy.removeResult = { filesLeft: true };
    const r = await t.repo.clear(SCOPE, 1);
    expect(r).toEqual({ ok: true, value: { version: null } });
    expect(t.spy.removes).toEqual([{ scope: SCOPE, name: 'bim', expected: version }]);
  });
  it('c newerFormat の記録は readOnly で変えない', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ ...base(), version: 2 }));
    const t = setup(bytes);
    await t.seed();
    const r = await t.repo.clear(SCOPE, 1);
    expect(r).toEqual({ ok: false, error: { kind: 'readOnly' } });
    expect((await t.memory.getSiteDoc(SCOPE, 'bim')).bytes).toEqual(bytes);
    expect(t.spy.puts).toHaveLength(0);
    expect(t.spy.removes).toHaveLength(0);
  });
  it('d ids で 2 件を消すと 2 件だけ消して nextSeq を変えない', async () => {
    const t = setup(base());
    await t.seed();
    const r = await t.repo.update(SCOPE, (rec) => ({ ok: true, value: { record: removeMembers(rec, [A.id, C.id]), value: null } }), 1);
    expect(r.ok).toBe(true);
    const now = await t.current();
    expect(now?.members.map((m) => m.id)).toEqual([B.id]);
    expect(now?.nextSeq).toEqual(base().nextSeq);
  });
});

describe('UT-2269 保存先の失敗は保存先の種別のまま返し、conflict 以外は当て直さない', () => {
  for (const kind of ['readOnly', 'noSpace'] as const) {
    for (const [name, fn, retries] of [
      ['update', approveAB, 1],
      ['commit', commitFn, 3],
    ] as const) {
      it(`${name} に ${kind} を 1 回差し込むと ${kind} で putSiteDoc は 1 回`, async () => {
        const t = setup(base());
        await t.seed();
        t.faulty.setRule({ op: 'putSiteDoc', kind, times: 1 });
        const r = await t.repo.update(SCOPE, fn as typeof commitFn, retries);
        expect(r).toEqual({ ok: false, error: { kind } });
        expect(t.spy.puts).toHaveLength(1);
      });
    }
  }
});

describe('UT-W1221 bim-repository の当て直しの途中の読みの失敗と、記録が読めなくなった分岐', () => {
  it('a 読み直しの getSiteDoc が保存先の種別の失敗なら、その種別で失敗', async () => {
    const t = setup(base());
    await t.seed();
    t.faulty.setRule({ op: 'putSiteDoc', kind: 'conflict', times: 1 });
    t.spy.onGet = async (n) => {
      if (n === 2) throw new StorageError('network');
    };
    const r = await t.repo.update(SCOPE, approveAB, 1);
    expect(r).toEqual({ ok: false, error: { kind: 'network' } });
  });
  it('b 他の書き手が壊した記録は corrupt で書かない', async () => {
    const t = setup(base());
    await t.seed();
    t.spy.onPut = async (n) => {
      if (n === 1) await t.other(() => new TextEncoder().encode('garbage'));
    };
    const r = await t.repo.update(SCOPE, approveAB, 1);
    expect(r).toEqual({ ok: false, error: { kind: 'corrupt' } });
    expect(t.spy.puts).toHaveLength(1);
  });
  it('c 他の書き手が消したら、update は conflict、commit は空の記録へ当てて absent の条件で書く', async () => {
    const t = setup(base());
    await t.seed();
    t.spy.onPut = async (n) => {
      if (n === 1) await t.other(() => null);
    };
    expect(await t.repo.update(SCOPE, approveAB, 1)).toEqual({ ok: false, error: { kind: 'conflict' } });

    const u = setup(base());
    await u.seed();
    u.spy.onPut = async (n) => {
      if (n === 1) await u.other(() => null);
    };
    const r = await u.repo.update(SCOPE, commitFn, 3);
    expect(r.ok).toBe(true);
    expect(u.spy.puts.map((p) => p.condition.kind)).toEqual(['match', 'absent']);
    expect((await u.current())?.members.map((m) => m.kind)).toEqual(['floor']);
  });
});
