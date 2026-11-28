// 保存先の口のサイトの文書(詳細設計 §18.2.3)。メモリとローカル(mkdtemp)の両方で同じ試験を流す。
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import type { PlacementScope, SiteDocName, StorageProvider, Version } from '../../../src/main/model3d/storage-provider.ts';
import { encodeBimRecord, emptyBimRecord } from '../../../src/shared/bim-api.ts';
import { objectMember } from '../bim/bim-record-fixtures.ts';
import { makeStorage, tree, useTmp } from './local-helpers.ts';

const tmp = useTmp();
const SCOPE: PlacementScope = { instanceUrl: 'https://ivion.example', siteId: 7 };
const DOC = encodeBimRecord(emptyBimRecord());
const DOC2 = encodeBimRecord({ ...emptyBimRecord(), nextSeq: { wall: 2, floor: 1, ceiling: 1, column: 1, pipe: 1, object: 1 } });

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return (e as { kind?: string }).kind ?? (e as Error).name;
  }
}

const impls: [string, () => Promise<StorageProvider>][] = [
  ['memory', async () => new MemoryStorageProvider({ guarantee: 'A' })],
  ['local', async () => makeStorage(join(tmp(), 'model3d'))],
];

describe('UT-2248 保存先の口のサイトの文書は版の条件で書き、名前は SITE_DOCS の値だけを受ける', () => {
  for (const [name, create] of impls) {
    describe(name, () => {
      it('a 無い文書の get は notFound', async () => {
        const s = await create();
        expect(await kindOf(s.getSiteDoc(SCOPE, 'bim'))).toBe('notFound');
      });
      it('b absent で put した後の同じ absent の put は conflict', async () => {
        const s = await create();
        const v = await s.putSiteDoc(SCOPE, 'bim', DOC, { kind: 'absent' }, null);
        expect(await s.getSiteDoc(SCOPE, 'bim')).toEqual({ version: v, bytes: DOC });
        expect(await kindOf(s.putSiteDoc(SCOPE, 'bim', DOC2, { kind: 'absent' }, null))).toBe('conflict');
        expect((await s.getSiteDoc(SCOPE, 'bim')).bytes).toEqual(DOC);
      });
      it('c 読んだ版の put は通り、古い版の put は conflict', async () => {
        const s = await create();
        const v1 = await s.putSiteDoc(SCOPE, 'bim', DOC, { kind: 'absent' }, null);
        const v2 = await s.putSiteDoc(SCOPE, 'bim', DOC2, { kind: 'match', version: v1 }, null);
        expect(v2).not.toBe(v1);
        expect(await kindOf(s.putSiteDoc(SCOPE, 'bim', DOC, { kind: 'match', version: v1 }, null))).toBe('conflict');
        expect(await s.getSiteDoc(SCOPE, 'bim')).toEqual({ version: v2, bytes: DOC2 });
      });
      it('d ファイルを参照しない文書の remove は filesLeft 偽で、後の get は notFound', async () => {
        const s = await create();
        const v = await s.putSiteDoc(SCOPE, 'bim', DOC, { kind: 'absent' }, null);
        expect(await kindOf(s.removeSiteDoc(SCOPE, 'bim', 'stale' as Version))).toBe('conflict');
        expect(await s.removeSiteDoc(SCOPE, 'bim', v)).toEqual({ filesLeft: false });
        expect(await kindOf(s.getSiteDoc(SCOPE, 'bim'))).toBe('notFound');
      });
      it('e 名前が ../bim・bim/../x・空は書かずに拒む', async () => {
        const s = await create();
        for (const bad of ['../bim', 'bim/../x', '']) {
          const n = bad as SiteDocName;
          expect(await kindOf(s.putSiteDoc(SCOPE, n, DOC, { kind: 'absent' }, null))).toBe('InvalidArgumentError');
          expect(await kindOf(s.getSiteDoc(SCOPE, n))).toBe('InvalidArgumentError');
          expect(await kindOf(s.removeSiteDoc(SCOPE, n, 'x' as Version))).toBe('InvalidArgumentError');
        }
        expect(await kindOf(s.getSiteDoc(SCOPE, 'bim'))).toBe('notFound');
      });
    });
  }
});

describe('サイトの文書の操作 ID の形(§18.2.3。詳しい振る舞いは UT-2668・UT-2669)', () => {
  for (const [name, create] of impls) {
    it(`${name}: 準備の docFile を文書のファイルの置き場へ移し、同じ操作 ID の 2 回目は前の版を返す`, async () => {
      const s = await create();
      const op = randomUUID();
      const bytes = new TextEncoder().encode('object-mesh');
      const w = await s.prepare(op, { kind: 'siteDoc', scope: SCOPE, name: 'bim' }, 'docFile', 'a.glb', bytes.length);
      await w.write(0, bytes);
      await w.finish();
      expect(await kindOf(s.prepare(randomUUID(), { kind: 'siteDoc', scope: SCOPE, name: 'bim' }, 'model', 'b.glb', 1))).toBe('InvalidArgumentError');
      expect(await kindOf(s.prepare(randomUUID(), { kind: 'placements', scope: SCOPE }, 'docFile', 'b.glb', 1))).toBe('InvalidArgumentError');
      const v = await s.putSiteDoc(SCOPE, 'bim', DOC, { kind: 'absent' }, op);
      expect(await s.putSiteDoc(SCOPE, 'bim', DOC, { kind: 'absent' }, op)).toBe(v);
      const ref = { area: 'siteDocFile', scope: SCOPE, name: 'bim', file: 'a.glb' } as const;
      const st = await s.statFile(ref);
      expect(st.size).toBe(bytes.length);
      expect(await s.readFile(ref, 0, bytes.length, st.version)).toEqual(bytes);
      expect(await s.removeSiteDoc(SCOPE, 'bim', v)).toEqual({ filesLeft: false });
      expect(await kindOf(s.statFile(ref))).toBe('notFound');
    });
  }
});

// ---- 記録に属するファイル(詳細設計 §20.4.4・§18.2.3) ----

const OA = 'aaaaaaaa-1111-4111-8111-000000000001';
const OB = 'aaaaaaaa-1111-4111-8111-000000000002';
const F1 = `${OA}-${'1'.repeat(16)}.glb`;
const F2 = `${OA}-${'2'.repeat(16)}.svm`;
const F3 = `${OB}-${'3'.repeat(16)}.glb`;
const BYTES: Record<string, Uint8Array> = { [F1]: new TextEncoder().encode('mesh-1'), [F2]: new TextEncoder().encode('marks-2'), [F3]: new TextEncoder().encode('mesh-3') };
const ref = (file: string) => ({ file, size: BYTES[file]!.length, sha256: 'c'.repeat(64) });
/** mesh と marks のファイルを参照するオブジェクト 1 つの記録。 */
const docOf = (id: string, mesh: string, marks: string): Uint8Array =>
  encodeBimRecord({ ...emptyBimRecord(), members: [objectMember({ id, mesh: ref(mesh), marks: ref(marks) })] });
const DOC_A = docOf(OA, F1, F2);
const DOC_B = docOf(OB, F3, F2);
/** DOC_A と同じ参照で中身の違う文書(ローカルの版は中身の SHA-256 なので、版を進めるのに使う)。 */
const DOC_A2 = encodeBimRecord({ ...emptyBimRecord(), members: [objectMember({ id: OA, seq: 2, mesh: ref(F1), marks: ref(F2) })] });
const fileRef = (file: string) => ({ area: 'siteDocFile', scope: SCOPE, name: 'bim', file }) as const;

async function prepareFiles(s: StorageProvider, files: readonly string[]): Promise<string> {
  const op = randomUUID();
  for (const f of files) {
    const w = await s.prepare(op, { kind: 'siteDoc', scope: SCOPE, name: 'bim' }, 'docFile', f, BYTES[f]!.length);
    await w.write(0, BYTES[f]!);
    await w.finish();
  }
  return op;
}

async function readDocFile(s: StorageProvider, file: string): Promise<Uint8Array | string> {
  try {
    const st = await s.statFile(fileRef(file));
    return await s.readFile(fileRef(file), 0, st.size, st.version);
  } catch (e) {
    return (e as { kind?: string }).kind ?? (e as Error).name;
  }
}

describe('UT-2668 putSiteDoc に操作 ID を渡すと準備のファイルを移してから条件付きで書き、前の文書だけが参照したファイルを消す', () => {
  for (const [name, create] of impls) {
    it(`${name}: F1・F2 の文書の後に F2・F3 の文書を置くと F1 だけが消える`, async () => {
      const s = await create();
      const v1 = await s.putSiteDoc(SCOPE, 'bim', DOC_A, { kind: 'absent' }, await prepareFiles(s, [F1, F2]));
      const v2 = await s.putSiteDoc(SCOPE, 'bim', DOC_B, { kind: 'match', version: v1 }, await prepareFiles(s, [F3]));
      expect(v2).not.toBe(v1);
      expect(await readDocFile(s, F2)).toEqual(BYTES[F2]);
      expect(await readDocFile(s, F3)).toEqual(BYTES[F3]);
      expect(await readDocFile(s, F1)).toBe('notFound');
    });
  }
});

describe('UT-2669 操作 ID の put が conflict でも前の文書の参照を壊さず、同じ操作 ID で書き直せ、成立した操作 ID の 2 回目は前の結果', () => {
  for (const [name, create] of impls) {
    it(`${name}: a conflict・b 今の版で成立・c 同じ呼びは同じ版`, async () => {
      const s = await create();
      const v1 = await s.putSiteDoc(SCOPE, 'bim', DOC_A, { kind: 'absent' }, await prepareFiles(s, [F1, F2]));
      const v2 = await s.putSiteDoc(SCOPE, 'bim', DOC_A2, { kind: 'match', version: v1 }, null);
      const op = await prepareFiles(s, [F3]);
      // a
      expect(await kindOf(s.putSiteDoc(SCOPE, 'bim', DOC_B, { kind: 'match', version: v1 }, op))).toBe('conflict');
      expect(await readDocFile(s, F1)).toEqual(BYTES[F1]);
      expect(await readDocFile(s, F2)).toEqual(BYTES[F2]);
      expect((await s.getSiteDoc(SCOPE, 'bim')).version).toBe(v2);
      // b
      const v3 = await s.putSiteDoc(SCOPE, 'bim', DOC_B, { kind: 'match', version: v2 }, op);
      expect(await readDocFile(s, F3)).toEqual(BYTES[F3]);
      // c
      expect(await s.putSiteDoc(SCOPE, 'bim', DOC_B, { kind: 'match', version: v2 }, op)).toBe(v3);
      expect((await s.getSiteDoc(SCOPE, 'bim')).version).toBe(v3);
    });
  }
});

describe('UT-2670 removeSiteDoc はファイルの置き場ごと消して {filesLeft} を返す', () => {
  for (const [name, create] of impls) {
    it(`${name}: a 2 ファイルを参照する文書を消す・c 古い版は conflict`, async () => {
      const s = await create();
      const v1 = await s.putSiteDoc(SCOPE, 'bim', DOC_A, { kind: 'absent' }, await prepareFiles(s, [F1, F2]));
      const v2 = await s.putSiteDoc(SCOPE, 'bim', DOC_A2, { kind: 'match', version: v1 }, null);
      // c
      expect(await kindOf(s.removeSiteDoc(SCOPE, 'bim', v1))).toBe('conflict');
      expect(await readDocFile(s, F1)).toEqual(BYTES[F1]);
      // a
      expect(await s.removeSiteDoc(SCOPE, 'bim', v2)).toEqual({ filesLeft: false });
      expect(await kindOf(s.getSiteDoc(SCOPE, 'bim'))).toBe('notFound');
      expect(await readDocFile(s, F1)).toBe('notFound');
      expect(await readDocFile(s, F2)).toBe('notFound');
    });
  }
  it('b ローカルで消去に EBUSY を差し込むと filesLeft 真で文書は無い', async () => {
    const { watchedFs, errno } = await import('./local-helpers.ts');
    let fail = false;
    const w = watchedFs({
      before: (e) => {
        if (fail && e.op === 'rm') throw errno('EBUSY');
      },
    });
    const s = await makeStorage(join(tmp(), 'model3d'), { fs: w.fs });
    const v = await s.putSiteDoc(SCOPE, 'bim', DOC_A, { kind: 'absent' }, await prepareFiles(s, [F1, F2]));
    fail = true;
    expect(await s.removeSiteDoc(SCOPE, 'bim', v)).toEqual({ filesLeft: true });
    fail = false;
    expect(await kindOf(s.getSiteDoc(SCOPE, 'bim'))).toBe('notFound');
  });
});

describe('UT-2672 記録に属するファイルの名前と区分は保存先の規則を通るものだけを受ける', () => {
  for (const [name, create] of impls) {
    it(`${name}: a 正しい名前は書けて読め、b ../x.glb・a/b.glb・c 文書の名前 mesh は書かずに拒む`, async () => {
      const s = await create();
      const op = await prepareFiles(s, [F1]);
      await s.putSiteDoc(SCOPE, 'bim', docOf(OA, F1, F2), { kind: 'absent' }, op);
      expect(await readDocFile(s, F1)).toEqual(BYTES[F1]);
      for (const bad of ['../x.glb', 'a/b.glb']) {
        expect(await kindOf(s.prepare(randomUUID(), { kind: 'siteDoc', scope: SCOPE, name: 'bim' }, 'docFile', bad, 1))).toBe('InvalidArgumentError');
      }
      expect(await kindOf(s.prepare(randomUUID(), { kind: 'siteDoc', scope: SCOPE, name: 'mesh' as SiteDocName }, 'docFile', F3, 1))).toBe('InvalidArgumentError');
    });
  }
  it('local: 拒んだ後に置き場の外にファイルが増えない', async () => {
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root);
    const before = tree(root);
    for (const bad of ['../x.glb', 'a/b.glb']) await kindOf(s.prepare(randomUUID(), { kind: 'siteDoc', scope: SCOPE, name: 'bim' }, 'docFile', bad, 1));
    expect(tree(root).filter((p) => !p.startsWith('staging'))).toEqual(before.filter((p) => !p.startsWith('staging')));
    expect(tree(join(root, '..')).some((p) => p.endsWith('x.glb') || p.endsWith('b.glb'))).toBe(false);
  });
});

describe('UT-W1422 putSiteDoc の操作 ID の有無・前の文書の有無・前の文書が読めないときの分岐', () => {
  for (const [name, create] of impls) {
    it(`${name}: a absent で操作 ID・b 操作 ID null は前の参照のうち不要を消す・c 前の文書が corrupt なら前のファイルを消さない`, async () => {
      const s = await create();
      // a
      const v1 = await s.putSiteDoc(SCOPE, 'bim', DOC_A, { kind: 'absent' }, await prepareFiles(s, [F1, F2]));
      expect(await readDocFile(s, F1)).toEqual(BYTES[F1]);
      // b(F2 だけを参照する文書へ。F1 が消える)
      const docF2 = encodeBimRecord({ ...emptyBimRecord(), members: [objectMember({ id: OB, mesh: ref(F3), marks: ref(F2) })] });
      const v2 = await s.putSiteDoc(SCOPE, 'bim', docF2, { kind: 'match', version: v1 }, null);
      expect(await readDocFile(s, F1)).toBe('notFound');
      expect(await readDocFile(s, F2)).toEqual(BYTES[F2]);
      // c(読めない文書を置いた後に、F2 を参照しない文書を操作 ID で書く)
      const v3 = await s.putSiteDoc(SCOPE, 'bim', new TextEncoder().encode('{broken'), { kind: 'match', version: v2 }, null);
      const v4 = await s.putSiteDoc(SCOPE, 'bim', DOC_A, { kind: 'match', version: v3 }, await prepareFiles(s, [F1]));
      expect(v4).not.toBe(v3);
      expect(await readDocFile(s, F1)).toEqual(BYTES[F1]);
      expect(await readDocFile(s, F2)).toEqual(BYTES[F2]);
    });
  }
});
