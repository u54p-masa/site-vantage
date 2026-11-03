// local-catalog.ts と local-storage.ts の記録・目録(詳細設計 §14.3.3、機能設計 §13.5.2・§13.5.3)。
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GROUP_MANIFEST, parseCatalog } from '../../../src/main/model3d/local-catalog.ts';
import { instanceKey } from '../../../src/main/model3d/local-paths.ts';
import type { RecordId, Version } from '../../../src/main/model3d/storage-provider.ts';
import { SCOPE, itemInput, makeStorage, placementInput, useTmp, uuid, watchedFs } from './local-helpers.ts';

const tmp = useTmp();
const recordsDir = (root: string): string => join(root, 'placements', instanceKey(SCOPE.instanceUrl), 'records', '7');
const catalogPath = (root: string): string => join(root, 'library', 'catalog.json');
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function recordJson(id: string, over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    formatVersion: 1,
    id,
    siteId: 7,
    title: 'T',
    description: '',
    position: { x: 0, y: 0, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    hasIcon: false,
    attributes: [],
    held: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  });
}
const rawItem = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  itemId: id,
  categoryName: 'C',
  title: 'I',
  fileName: 'm.glb',
  thumbnailFileName: null,
  boundingBoxOriginCorrectionType: 'none',
  ...over,
});
function writeCatalog(root: string, doc: unknown): void {
  mkdirSync(join(root, 'library'), { recursive: true });
  writeFileSync(catalogPath(root), typeof doc === 'string' ? doc : JSON.stringify(doc));
}

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return (e as { kind?: string }).kind ?? (e as Error).name;
  }
}

describe('local-catalog', () => {
  it('UT-1259 記録の一覧は <UUID>.json だけを読み、読めない記録と新しい形式の記録に触れない', async () => {
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root);
    const dir = recordsDir(root);
    mkdirSync(dir, { recursive: true });
    const [good, broken, shape, v2] = [uuid(), uuid(), uuid(), uuid()];
    const files: Record<string, string> = {
      [`${good}.json`]: recordJson(good),
      [`${broken}.json`]: '{"formatVersion":1,',
      [`${shape}.json`]: JSON.stringify({ formatVersion: 1, title: 3 }),
      [`${v2}.json`]: recordJson(v2, { formatVersion: 2, extra: { future: true } }),
      'README.txt': 'hello',
      [`${uuid().toUpperCase()}.json`]: recordJson('x'),
      [`${uuid()}.json.bak`]: recordJson('y'),
    };
    for (const [n, t] of Object.entries(files)) writeFileSync(join(dir, n), t);
    const snapshot = () => readdirSync(dir).map((n) => [n, readFileSync(join(dir, n), 'utf8'), statSync(join(dir, n)).mtimeMs]);
    const before = snapshot();
    const list = await s.listPlacements(SCOPE);
    expect(list.records.map((r) => [r.id, r.writable]).sort()).toEqual([
      [good, true],
      [v2, false],
    ].sort());
    expect(list.unreadable.sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [
        { id: broken, kind: 'corrupt' },
        { id: shape, kind: 'corrupt' },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect(snapshot()).toEqual(before);
    const v2Record = list.records.find((r) => r.id === v2)!;
    expect(await kindOf(s.putPlacement(SCOPE, v2 as RecordId, placementInput(), v2Record.version, null))).toBe('readOnly');
    expect(snapshot()).toEqual(before);
  });

  it('UT-1260 記録の保存はメインが ID と時刻を決め、更新では預かりの欄を今の値で置き換える', async () => {
    const root = join(tmp(), 'model3d');
    const clock = { now: Date.parse('2026-05-01T00:00:00.000Z') };
    const s = await makeStorage(root, { now: () => clock.now });
    // a. 新規で ID・サイト ID・時刻をレンダラの値として紛れ込ませる(口の形には無いので中身に混ぜて送る)
    const sent = { ...placementInput({ held: { poiType: 1, visibleGroup: 'g' }, attributes: [{ name: 'unusedByApp', value: 'keep' }] }) };
    const created = await s.putPlacement(SCOPE, null, sent, null, null);
    const rec1 = (await s.getPlacement(SCOPE, created.id)).content;
    expect(rec1.id).toBe(created.id);
    expect(rec1.siteId).toBe(7);
    expect(rec1.createdAt).toBe('2026-05-01T00:00:00.000Z');
    expect(rec1.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(rec1.held).toEqual({ poiType: 1, visibleGroup: 'g' });
    expect(rec1.attributes).toEqual([{ name: 'unusedByApp', value: 'keep' }]);
    // 形の外の値(ID・時刻)を混ぜた中身は受けない(IPC と同じ規則)。
    expect(await kindOf(s.putPlacement(SCOPE, null, { ...sent, id: uuid(), createdAt: 'x' } as never, null, null))).toBe('InvalidArgumentError');
    // b. 預かりの欄を書き換え、属性を 1 つ減らして更新する
    clock.now += 60_000;
    const updated = await s.putPlacement(SCOPE, created.id, placementInput({ held: { poiType: 99 }, attributes: [] }), created.version, null);
    const rec2 = (await s.getPlacement(SCOPE, created.id)).content;
    expect(updated.id).toBe(created.id);
    expect(rec2.held).toEqual({ poiType: 1, visibleGroup: 'g' });
    expect(rec2.attributes).toEqual([]);
    expect(rec2.createdAt).toBe(rec1.createdAt);
    expect(rec2.updatedAt).toBe('2026-05-01T00:01:00.000Z');
  });

  it('UT-1261 目録は対象のアイテムだけを入れ替え、他のアイテムと形の合わないアイテムを原文のまま残す', async () => {
    const root = join(tmp(), 'model3d');
    const [p, x, q] = [uuid(), uuid(), uuid()];
    const P = rawItem(p, { title: 'P', unknownField: { deep: [1, 2] }, z_last: 'z' });
    const X = { itemId: x, categoryName: 7, title: 'X' };
    const Q = rawItem(q, { title: 'Q' });
    writeCatalog(root, { version: 1, categories: ['C'], items: [P, X, Q], topExtra: 'kept' });
    const s = await makeStorage(root);
    const listing = await s.listLibrary();
    const qv = listing.items.find((i) => i.id === q)!.version as Version;
    await s.putItem(q as RecordId, itemInput({ title: 'Q2' }), qv, null, null);
    const written = JSON.parse(readFileSync(catalogPath(root), 'utf8')) as { items: Record<string, unknown>[]; topExtra: string };
    expect(written.items.map((i) => i['itemId'])).toEqual([p, x, q]);
    expect(written.items[0]).toEqual(P);
    expect(JSON.stringify(written.items[0])).toBe(JSON.stringify(P));
    expect(written.items[1]).toEqual(X);
    expect(written.items[2]!['title']).toBe('Q2');
    expect(written.topExtra).toBe('kept');
    expect((await s.listLibrary()).unreadable).toEqual([{ id: x, kind: 'corrupt' }]);
  });

  it('UT-1262 目録の外の書き手と競ったら読み直して 3 回まで当て直し、超えたら conflict', async () => {
    for (const interruptions of [1, 3, 4]) {
      const root = join(tmp(), 'model3d');
      const other = uuid();
      writeCatalog(root, { version: 1, categories: ['C'], items: [rawItem(other, { title: 'O0' })] });
      let left = 0;
      let n = 0;
      const w = watchedFs({
        before: (e) => {
          // 目録の一時ファイルを開いた(読みと rename の間)ときに外の書き手が別のアイテムを書き換える。
          if (left > 0 && e.op === 'open' && e.path.includes('/.tmp/') && !e.path.includes('probe-')) {
            left -= 1;
            n += 1;
            writeCatalog(root, { version: 1, categories: ['C'], items: [rawItem(other, { title: `O${n}` })] });
          }
        },
      });
      const s = await makeStorage(root, { fs: w.fs });
      left = interruptions;
      const result = await kindOf(s.putItem(null, itemInput({ title: 'mine' }), null, null, null));
      const doc = JSON.parse(readFileSync(catalogPath(root), 'utf8')) as { items: { title: string }[] };
      if (interruptions <= 3) {
        expect(result, String(interruptions)).toBe('ok');
        expect(doc.items.map((i) => i.title)).toEqual([`O${interruptions}`, 'mine']);
      } else {
        expect(result).toBe('conflict');
        expect(doc.items.map((i) => i.title)).toEqual([`O${interruptions}`]);
      }
      expect(readdirSync(join(root, '.tmp'))).toEqual([]);
    }
  });

  it('UT-1263 目録が読めないときはライブラリを書けない扱いにし、目録が無いときは空で始める', async () => {
    {
      const root = join(tmp(), 'model3d');
      writeCatalog(root, '{broken');
      const s = await makeStorage(root);
      const status = await s.status();
      expect(status.libraryWritable).toBe(false);
      expect(status.placementsWritable).toBe(true);
      const listing = await s.listLibrary();
      expect(listing.items).toEqual([]);
      expect(listing.categories).toEqual([]);
      expect(listing.unreadable.map((u) => u.kind)).toEqual(['corrupt']);
      expect(await kindOf(s.putItem(null, itemInput(), null, 'C', null))).toBe('readOnly');
      expect(await kindOf(s.addCategory('D'))).toBe('readOnly');
      expect(readFileSync(catalogPath(root), 'utf8')).toBe('{broken');
    }
    {
      const root = join(tmp(), 'model3d');
      const s = await makeStorage(root);
      expect(await s.listLibrary()).toEqual({ categories: [], items: [], unreadable: [], hiddenCount: 0, catalogVersion: null });
      expect((await s.status()).libraryWritable).toBe(true);
      const r = await s.putItem(null, itemInput(), null, 'C', null);
      const doc = JSON.parse(readFileSync(catalogPath(root), 'utf8')) as { version: number; categories: string[]; items: unknown[] };
      expect(doc.version).toBe(1);
      expect(doc.categories).toEqual(['C']);
      expect(doc.items).toEqual([{ itemId: r.id, ...itemInput() }]);
    }
  });

  it('UT-1264 グループのアイテムは一覧の items に入れず hiddenCount に数える', async () => {
    const root = join(tmp(), 'model3d');
    const [g1, g2, n] = [uuid(), uuid(), uuid()];
    writeCatalog(root, { version: 1, categories: ['C'], items: [rawItem(g1, { fileName: GROUP_MANIFEST }), rawItem(n), rawItem(g2, { fileName: GROUP_MANIFEST })] });
    const s = await makeStorage(root);
    const listing = await s.listLibrary();
    expect(listing.items.map((i) => i.id)).toEqual([n]);
    expect(listing.hiddenCount).toBe(2);
    await s.putItem(n as RecordId, itemInput({ title: 'changed' }), listing.items[0]!.version as Version, null, null);
    const doc = JSON.parse(readFileSync(catalogPath(root), 'utf8')) as { items: { itemId: string }[] };
    expect(doc.items.map((i) => i.itemId)).toEqual([g1, n, g2]);
    expect((await s.listLibrary()).hiddenCount).toBe(2);
  });

  it('UT-1265 カテゴリ名の変更とカテゴリを作る登録は目録の 1 回の書き込み', async () => {
    const root = join(tmp(), 'model3d');
    writeCatalog(root, { version: 1, categories: ['A', 'B'], items: [rawItem(uuid(), { categoryName: 'A' }), rawItem(uuid(), { categoryName: 'A' }), rawItem(uuid(), { categoryName: 'A' }), rawItem(uuid(), { categoryName: 'B' })] });
    const w = watchedFs();
    const s = await makeStorage(root, { fs: w.fs });
    const catalogRenames = (from: number) => w.events.slice(from).filter((e) => e.op === 'rename' && e.to === catalogPath(root));
    let from = w.events.length;
    await s.renameCategory('A', 'A2');
    expect(catalogRenames(from)).toHaveLength(1);
    const doc = JSON.parse(readFileSync(catalogPath(root), 'utf8')) as { categories: string[]; items: { categoryName: string }[] };
    expect(doc.categories).toEqual(['A2', 'B']);
    expect(doc.items.map((i) => i.categoryName)).toEqual(['A2', 'A2', 'A2', 'B']);
    from = w.events.length;
    const r = await s.putItem(null, itemInput({ categoryName: 'New' }), null, 'New', null);
    expect(r.categoryCreated).toBe(true);
    expect(catalogRenames(from)).toHaveLength(1);
    expect((await s.listLibrary()).categories).toEqual(['A2', 'B', 'New']);
    // アイテムを含むカテゴリの削除は conflict、空のカテゴリは消せる
    expect(await kindOf(s.removeCategory('B'))).toBe('conflict');
    await s.addCategory('Empty');
    await s.removeCategory('Empty');
    expect(await kindOf(s.addCategory('B'))).toBe('conflict');
    expect(await kindOf(s.renameCategory('nope', 'x'))).toBe('notFound');
  });

  it('UT-W821 local-catalog の目録の有無と形の分岐', async () => {
    expect(parseCatalog(null)).toEqual({ kind: 'absent' });
    for (const text of ['', '[]', '{"version":1,"categories":[],"items":{}}', '{"version":1,"categories":"C","items":[]}', '{"version":1,"categories":[1],"items":[]}', '{"version":2,"categories":[],"items":[]}', '{"categories":[],"items":[]}']) {
      expect(parseCatalog(enc(text)).kind, text).toBe('corrupt');
    }
    const id = uuid();
    const typeErrors: Record<string, unknown>[] = [
      { categoryName: 1 },
      { title: null },
      { fileName: 'a/b' },
      { thumbnailFileName: 3 },
      { yUpToZUp: 'yes' },
      { boundingBoxOriginCorrectionType: 'top' },
      { itemId: 'not-uuid' },
    ];
    for (const over of typeErrors) {
      const parsed = parseCatalog(enc(JSON.stringify({ version: 1, categories: ['C'], items: [rawItem(id, over), rawItem(uuid())] })));
      expect(parsed.kind).toBe('ok');
      if (parsed.kind !== 'ok') continue;
      expect(parsed.catalog.entries[0]!.item, JSON.stringify(over)).toBeNull();
      expect(parsed.catalog.entries[1]!.item).not.toBeNull();
    }
    // 目録の形が違うものはライブラリを書けない
    const root = join(tmp(), 'model3d');
    writeCatalog(root, { version: 1, categories: [], items: {} });
    const s = await makeStorage(root);
    expect((await s.status()).libraryWritable).toBe(false);
  });
});
