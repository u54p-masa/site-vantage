// 保存先の口のサイトの文書(詳細設計 §18.2.3)。メモリとローカル(mkdtemp)の両方で同じ試験を流す。
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import type { PlacementScope, SiteDocName, StorageProvider, Version } from '../../../src/main/model3d/storage-provider.ts';
import { encodeBimRecord, emptyBimRecord } from '../../../src/shared/bim-api.ts';
import { makeStorage, useTmp } from './local-helpers.ts';

const tmp = useTmp();
const SCOPE: PlacementScope = { instanceUrl: 'https://ivion.example', siteId: 7 };
const DOC = encodeBimRecord(emptyBimRecord());
const DOC2 = encodeBimRecord({ ...emptyBimRecord(), nextSeq: { wall: 2, floor: 1, ceiling: 1, column: 1, pipe: 1 } });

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
