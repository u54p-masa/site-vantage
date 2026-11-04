// local-storage.ts(詳細設計 §14.3.1・§14.3.6、機能設計 §13.3.7・§13.5.1)。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { realFs, type LocalFs } from '../../../src/main/model3d/local-files.ts';
import { instanceKey } from '../../../src/main/model3d/local-paths.ts';
import { FREE_MARGIN_BYTES, MAX_FILE_BYTES, type Area, type RecordId, type StorageChange } from '../../../src/main/model3d/storage-provider.ts';
import { encodeBimRecord, emptyBimRecord } from '../../../src/shared/bim-api.ts';
import { isFileRole, parseLibraryItemInput, parsePlacementInput } from '../../../src/shared/model3d-api.ts';
import { itemFileNames, recordFileNames } from '../../../src/main/model3d/local-catalog.ts';
import { objectMember } from '../bim/bim-record-fixtures.ts';
import { LIBRARY, PLACEMENTS, SCOPE, errno, itemInput, makeStorage, placeWithFiles, placementInput, prepareBytes, statfsOf, tree, useTmp, uuid } from './local-helpers.ts';

const tmp = useTmp();

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return (e as { kind?: string }).kind ?? (e as Error).name;
  }
}

describe('local-storage', () => {
  it('UT-1242 起動時に .tmp/ を空にし、消せないものは残して起動を続ける', async () => {
    const root = join(tmp(), 'model3d');
    mkdirSync(join(root, '.tmp', `trash-${uuid()}`, 'inner'), { recursive: true });
    writeFileSync(join(root, '.tmp', 'busy'), 'b');
    writeFileSync(join(root, '.tmp', 'free'), 'f');
    const fs: LocalFs = {
      ...realFs,
      rm: async (p, o) => {
        if (String(p).endsWith('/.tmp/busy')) throw errno('EBUSY');
        return fsp.rm(p, o);
      },
    };
    const s = await makeStorage(root, { fs });
    expect((await s.status()).state).toBe('ready');
    expect(readdirSync(join(root, '.tmp'))).toEqual(['busy']);
  });

  it('UT-1270 状態は書けるかを試し書きで確かめ、空きを statfs から求める', async () => {
    const statfs = async () => ({ bavail: 1000, bsize: 4096 });
    // a. 普通の状態
    {
      const s = await makeStorage(join(tmp(), 'model3d'), { statfs });
      expect(await s.status()).toEqual({
        type: 'local',
        state: 'ready',
        placementsWritable: true,
        libraryWritable: true,
        maxFileBytes: MAX_FILE_BYTES,
        freeBytes: 4_096_000,
        cachesLocally: false,
        guarantee: 'A',
      });
      expect(MAX_FILE_BYTES).toBe(1024 ** 3);
    }
    // b. .tmp/ への書き込みを EACCES にする
    {
      let deny = false;
      const fs: LocalFs = {
        ...realFs,
        open: (async (p: string, f?: string, m?: number) => {
          if (deny && String(p).includes('/.tmp/')) throw errno('EACCES');
          return fsp.open(p, f, m);
        }) as LocalFs['open'],
      };
      const s = await makeStorage(join(tmp(), 'model3d'), { statfs, fs });
      deny = true;
      expect(await s.status()).toMatchObject({ state: 'ready', placementsWritable: false, libraryWritable: false });
    }
    // c. 目録を壊す
    {
      const root = join(tmp(), 'model3d');
      mkdirSync(join(root, 'library'), { recursive: true });
      writeFileSync(join(root, 'library', 'catalog.json'), 'nope');
      const s = await makeStorage(root, { statfs });
      expect(await s.status()).toMatchObject({ state: 'ready', placementsWritable: true, libraryWritable: false });
    }
    // statfs が失敗したら空きは分からない(null)
    {
      const s = await makeStorage(join(tmp(), 'model3d'), { statfs: async () => Promise.reject(errno('ENOSYS')) });
      expect((await s.status()).freeBytes).toBeNull();
    }
  });

  it('UT-1271 準備の開始で空き − 全体が 64 MiB 未満なら noSpace、途中の ENOSPC も noSpace で準備を消す', async () => {
    const total = 10;
    {
      const s = await makeStorage(join(tmp(), 'model3d'), { statfs: statfsOf(total + FREE_MARGIN_BYTES) });
      const w = await s.prepare(uuid(), PLACEMENTS, 'model', 'a.glb', total);
      await w.abort();
    }
    {
      const s = await makeStorage(join(tmp(), 'model3d'), { statfs: statfsOf(total + FREE_MARGIN_BYTES - 1) });
      expect(await kindOf(s.prepare(uuid(), PLACEMENTS, 'model', 'a.glb', total))).toBe('noSpace');
    }
    // 1 ファイルの上限を超える
    {
      const s = await makeStorage(join(tmp(), 'model3d'));
      expect(await kindOf(s.prepare(uuid(), PLACEMENTS, 'model', 'a.glb', MAX_FILE_BYTES + 1))).toBe('noSpace');
      expect(await kindOf(s.prepare(uuid(), PLACEMENTS, 'model', 'a.glb', 0))).toBe('InvalidArgumentError');
    }
    // 2 塊目の write を ENOSPC にする
    {
      const root = join(tmp(), 'model3d');
      let writes = 0;
      const fs: LocalFs = {
        ...realFs,
        open: (async (p: string, f?: string, m?: number) => {
          const h = await fsp.open(p, f, m);
          if (!String(p).endsWith('.part')) return h;
          return new Proxy(h, {
            get(target, prop, receiver) {
              const v = Reflect.get(target, prop, receiver) as unknown;
              if (prop === 'write') {
                return async (...args: unknown[]) => {
                  writes += 1;
                  if (writes === 2) throw errno('ENOSPC');
                  return (v as (...a: unknown[]) => unknown).apply(target, args);
                };
              }
              return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
            },
          });
        }) as LocalFs['open'],
      };
      const s = await makeStorage(root, { fs });
      const op = uuid();
      const w = await s.prepare(op, PLACEMENTS, 'model', 'a.glb', 6);
      await w.write(0, new TextEncoder().encode('abc'));
      expect(await kindOf(w.write(3, new TextEncoder().encode('def')))).toBe('noSpace');
      expect(existsSync(join(root, '.staging', op))).toBe(false);
    }
  });

  it('UT-1272 公開の後の置き場の並びが機能設計のとおり', async () => {
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root);
    const placed = await placeWithFiles(s, SCOPE, 'a.step');
    const conv = await s.writeConverted({ area: 'placementModel', scope: SCOPE, id: placed.id, name: 'a.json' }, 2, { kind: 'absent' });
    await conv.write(0, new TextEncoder().encode('{}'));
    await conv.finish();
    const op = uuid();
    await prepareBytes(s, op, LIBRARY, 'model', 'm.glb', 'm');
    await prepareBytes(s, op, LIBRARY, 'thumbnail', 't.png', 't');
    const item = await s.putItem(null, itemInput({ thumbnailFileName: 't.png' }), null, 'C', op);
    const key = instanceKey(SCOPE.instanceUrl);
    const staging = tree(root).filter((p) => p.startsWith('.staging/'));
    expect(tree(root).filter((p) => !p.startsWith('.staging/'))).toEqual(
      [
        '.staging',
        '.tmp',
        'library',
        'library/catalog.json',
        'library/cadlib',
        `library/cadlib/${item.id}`,
        `library/cadlib/${item.id}/m.glb`,
        `library/cadlib/${item.id}/t.png`,
        'placements',
        `placements/${key}`,
        `placements/${key}/icons`,
        `placements/${key}/icons/7`,
        `placements/${key}/icons/7/${placed.id}.png`,
        `placements/${key}/instance.json`,
        `placements/${key}/models`,
        `placements/${key}/models/7`,
        `placements/${key}/models/7/${placed.id}`,
        `placements/${key}/models/7/${placed.id}/a.json`,
        `placements/${key}/models/7/${placed.id}/a.step`,
        `placements/${key}/records`,
        `placements/${key}/records/7`,
        `placements/${key}/records/7/${placed.id}.json`,
      ].sort(),
    );
    // .staging/ に残るのは done の控えだけ
    expect(staging.sort()).toEqual([`.staging/${placed.op}`, `.staging/${placed.op}/op.json`, `.staging/${op}`, `.staging/${op}/op.json`].sort());
    expect(readdirSync(join(root, '.tmp'))).toEqual([]);
  });

  it('isRecordId・認証・状態の知らせ・読みの範囲', async () => {
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root);
    expect(s.isRecordId(uuid())).toBe(true);
    expect(s.isRecordId('x')).toBe(false);
    await s.startAuth();
    s.onStatusChanged(() => undefined)();
    const placed = await placeWithFiles(s);
    const ref = { area: 'placementModel' as const, scope: SCOPE, id: placed.id, name: 'a.glb' };
    const st = await s.statFile(ref);
    expect(st.size).toBe('model-bytes'.length);
    expect(new TextDecoder().decode(await s.readFile(ref, 6, 5, st.version))).toBe('bytes');
    expect(new TextDecoder().decode(await s.readFile(ref, 6, 100, st.version))).toBe('bytes');
    expect(await kindOf(s.readFile(ref, 0, 1, 'other' as never))).toBe('conflict');
    expect(await kindOf(s.readFile(ref, 0, 0, st.version))).toBe('InvalidArgumentError');
    expect(await kindOf(s.statFile({ ...ref, name: 'missing.glb' }))).toBe('notFound');
    const icon = await s.statFile({ area: 'placementIcon', scope: SCOPE, id: placed.id });
    expect(icon.size).toBe(3);
    // 変換結果の条件
    const conv = { area: 'placementModel' as const, scope: SCOPE, id: placed.id, name: 'a.json' };
    expect(await kindOf(s.writeConverted({ ...conv, name: 'a.glb' }, 1, { kind: 'absent' }))).toBe('InvalidArgumentError');
    const w1 = await s.writeConverted(conv, 2, { kind: 'absent' });
    await w1.write(0, new TextEncoder().encode('{}'));
    const v1 = await w1.finish();
    const w2 = await s.writeConverted(conv, 2, { kind: 'absent' });
    await w2.write(0, new TextEncoder().encode('[]'));
    expect(await kindOf(w2.finish())).toBe('conflict');
    const w3 = await s.writeConverted(conv, 2, { kind: 'match', version: v1! });
    await w3.write(0, new TextEncoder().encode('[]'));
    expect(await w3.finish()).not.toBe(v1);
    expect(await kindOf(s.writeConverted({ area: 'placementModel', scope: SCOPE, id: uuid() as never, name: 'a.json' }, 2, { kind: 'absent' }))).toBe('notFound');
    // 写し
    const op = uuid();
    const progress: number[] = [];
    await s.prepareCopy(op, ref, 'model', 'a.glb', (d) => progress.push(d), new AbortController().signal);
    expect(progress.at(-1)).toBe('model-bytes'.length);
    const ac = new AbortController();
    ac.abort();
    expect(await kindOf(s.prepareCopy(uuid(), ref, 'model', 'a.glb', () => undefined, ac.signal))).toBe('aborted');
    const copied = await s.putPlacement(SCOPE, null, placementInput(), null, op);
    expect((await s.statFile({ ...ref, id: copied.id })).size).toBe('model-bytes'.length);
    // 削除はファイルの置き場とアイコンも消す
    expect(await s.removePlacement(SCOPE, copied.id, copied.version as never)).toEqual({ filesLeft: false });
    expect(await kindOf(s.statFile({ ...ref, id: copied.id }))).toBe('notFound');
    expect(await kindOf(s.removePlacement(SCOPE, copied.id, copied.version as never))).toBe('notFound');
    await s.dispose();
  });
  it('UT-2077 保存先の口に配置とは別の結果の置き場と main 専用の役割 marks を足し、3D モデルのタブの一覧と監視の知らせに出さない', async () => {
    let now = 1_000_000;
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root, { now: () => now, ttlMs: 1000 });
    const RESULTS: Area = { kind: 'results', scope: SCOPE };
    const changes: unknown[] = [];
    const stop = s.watch(SCOPE, (c) => changes.push(c));
    // a. 準備・公開・一覧・読み
    const op = uuid();
    await prepareBytes(s, op, RESULTS, 'model', 'mesh.glb', 'glb-bytes');
    await prepareBytes(s, op, RESULTS, 'marks', 'marks.bin', 'marks-bytes');
    const content = { format: 'sv-mesh', name: '部屋A', nested: { n: [1, 2.5, null], t: true } };
    const put = await s.putResult(SCOPE, null, content, ['mesh.glb', 'marks.bin'], null, op);
    // 同じ操作 ID の公開は冪等。
    expect(await s.putResult(SCOPE, null, content, ['mesh.glb', 'marks.bin'], null, op)).toEqual(put);
    const key = instanceKey(SCOPE.instanceUrl);
    expect(tree(root).filter((p) => p.startsWith('results'))).toEqual(
      [
        'results',
        `results/${key}`,
        `results/${key}/files`,
        `results/${key}/files/7`,
        `results/${key}/files/7/${put.id}`,
        `results/${key}/files/7/${put.id}/marks.bin`,
        `results/${key}/files/7/${put.id}/mesh.glb`,
        `results/${key}/records`,
        `results/${key}/records/7`,
        `results/${key}/records/7/${put.id}.json`,
      ].sort(),
    );
    const listed = await s.listResults(SCOPE);
    expect(listed.unreadable).toEqual([]);
    expect(listed.records).toEqual([{ id: put.id, version: put.version, content: { content, files: ['mesh.glb', 'marks.bin'] }, writable: true }]);
    expect(await s.getResult(SCOPE, put.id)).toEqual(listed.records[0]);
    const ref = { area: 'result', scope: SCOPE, id: put.id, name: 'marks.bin' } as const;
    const st = await s.statFile(ref);
    expect(new TextDecoder().decode(await s.readFile(ref, 0, st.size, st.version))).toBe('marks-bytes');
    // 版は配置の記録と同じく、更新で読んだ版を添える(違えば conflict、新規の重なりも conflict)。
    expect(await kindOf(s.putResult(SCOPE, put.id, { v: 2 }, ['mesh.glb'], 'stale' as never, null))).toBe('conflict');
    const op2 = uuid();
    await prepareBytes(s, op2, RESULTS, 'model', 'mesh.glb', 'glb-2');
    const upd = await s.putResult(SCOPE, put.id, { v: 2 }, ['mesh.glb'], put.version, op2);
    expect(upd.version).not.toBe(put.version);
    expect((await s.getResult(SCOPE, put.id)).content).toEqual({ content: { v: 2 }, files: ['mesh.glb'] });
    // 参照されなくなった marks.bin は更新の公開で消える。
    expect(tree(root).filter((p) => p.startsWith(`results/${key}/files/7/${put.id}/`))).toEqual([`results/${key}/files/7/${put.id}/mesh.glb`]);
    // 結果の置き場の役割の確かめ: 印は結果の置き場だけ、結果の置き場にアイコンは置かない。
    expect(await kindOf(s.prepare(uuid(), PLACEMENTS, 'marks', 'marks.bin', 1))).toBe('InvalidArgumentError');
    expect(await kindOf(s.prepare(uuid(), RESULTS, 'icon', 'i.png', 1))).toBe('InvalidArgumentError');
    expect(await kindOf(s.writeConverted({ ...ref, name: 'x.json' }, 1, { kind: 'absent' }))).toBe('InvalidArgumentError');
    // b. 配置の記録の一覧に結果は出ず、結果の一覧に配置は出ない。
    await placeWithFiles(s);
    expect((await s.listPlacements(SCOPE)).records).toHaveLength(1);
    expect((await s.listResults(SCOPE)).records.map((r) => r.id)).toEqual([put.id]);
    // c. IPC の isFileRole は marks を受けない。
    expect(isFileRole('marks')).toBe(false);
    // d. 結果の公開の後の監視の知らせが出ない(配置の公開は自分の書き込みなので知らせない)。
    await new Promise((r) => setTimeout(r, 300));
    expect(changes).toEqual([]);
    stop();
    // 削除と回収: 記録を消すとファイルも消え、記録の無い古い置き場は回収が消す。
    expect(await s.removeResult(SCOPE, put.id, upd.version)).toEqual({ filesLeft: false });
    expect(await kindOf(s.getResult(SCOPE, put.id))).toBe('notFound');
    const orphan = join(root, 'results', key, 'files', '7', uuid());
    mkdirSync(orphan, { recursive: true });
    writeFileSync(join(orphan, 'mesh.glb'), 'x');
    const refOp = uuid();
    await prepareBytes(s, refOp, RESULTS, 'model', 'mesh.glb', 'g');
    const kept = await s.putResult(SCOPE, null, { k: 1 }, ['mesh.glb'], null, refOp);
    writeFileSync(join(root, 'results', key, 'files', '7', kept.id, 'stray.bin'), 's');
    now += 10_000;
    await fsp.utimes(orphan, new Date(0), new Date(0));
    await fsp.utimes(join(orphan, 'mesh.glb'), new Date(0), new Date(0));
    await fsp.utimes(join(root, 'results', key, 'files', '7', kept.id, 'stray.bin'), new Date(0), new Date(0));
    await s.recover();
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(join(root, 'results', key, 'files', '7', kept.id, 'mesh.glb'))).toBe(true);
    expect(existsSync(join(root, 'results', key, 'files', '7', kept.id, 'stray.bin'))).toBe(false);
    // 読めない記録は unreadable で、版の無い削除(null)で消せる。読める記録は null では消せない。
    writeFileSync(join(root, 'results', key, 'records', '7', `${orphan.slice(-36)}.json`), 'nope');
    expect((await s.listResults(SCOPE)).unreadable).toEqual([{ id: orphan.slice(-36), kind: 'corrupt' }]);
    expect(await kindOf(s.getResult(SCOPE, orphan.slice(-36) as RecordId))).toBe('corrupt');
    expect(await kindOf(s.removeResult(SCOPE, kept.id, null))).toBe('conflict');
    expect(await s.removeResult(SCOPE, orphan.slice(-36) as RecordId, null)).toEqual({ filesLeft: false });
    await s.dispose();
  });

  // タイル化メッシュの files と pinned(詳細設計 §19.3.4)。
  const TILE_GLBS = ['A1-g1-l0.glb', 'A1-g1-l1.glb', 'A1-g1-l2.glb', 'B1-g1-l0.glb', 'B1-g1-l1.glb', 'B1-g1-l2.glb'];
  const ageAll = async (root: string): Promise<void> => {
    for (const p of tree(root)) await fsp.utimes(join(root, p), new Date(0), new Date(0)).catch(() => undefined);
  };
  const exists = async (s: Awaited<ReturnType<typeof makeStorage>>, ref: Parameters<Awaited<ReturnType<typeof makeStorage>>['statFile']>[0]): Promise<boolean> => (await kindOf(s.statFile(ref))) === 'ok';

  it('UT-2504 保存先の回収・削除・写しはアイテムと配置の記録と結果の記録の files を参照に数え、タイルの GLB を消さない', async () => {
    let now = 1_000_000;
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root, { now: () => now, ttlMs: 1000 });
    // a. files に 6 つの GLB を持つ .svtiles のアイテムを置いて recover。
    const op = uuid();
    await prepareBytes(s, op, LIBRARY, 'model', 'F.svtiles', '{}');
    for (const n of TILE_GLBS) await prepareBytes(s, op, LIBRARY, 'model', n, `glb-${n}`);
    const item = await s.putItem(null, itemInput({ fileName: 'F.svtiles', files: TILE_GLBS }), null, 'C', op);
    expect(itemFileNames(itemInput({ fileName: 'F.svtiles', files: TILE_GLBS }))).toEqual(['F.svtiles', ...TILE_GLBS]);
    expect((await s.listLibrary()).items.find((i) => i.id === item.id)?.content.files).toEqual(TILE_GLBS);
    now += 10_000;
    await ageAll(root);
    await s.recover();
    for (const n of ['F.svtiles', ...TILE_GLBS]) expect(await exists(s, { area: 'library', itemId: item.id, name: n }), n).toBe(true);
    // d. ライブラリから配置へ prepareCopy する(fileName と files の全部)。
    const placeOp = uuid();
    for (const n of ['F.svtiles', ...TILE_GLBS]) await s.prepareCopy(placeOp, { area: 'library', itemId: item.id, name: n }, 'model', n, () => undefined, new AbortController().signal);
    const input = placementInput({ attributes: [{ name: 'RvcPoiModel', value: 'F.svtiles' }], files: TILE_GLBS, pinned: true });
    expect(recordFileNames(input)).toEqual(expect.arrayContaining(['F.svtiles', ...TILE_GLBS]));
    const placed = await s.putPlacement(SCOPE, null, input, null, placeOp);
    for (const n of ['F.svtiles', ...TILE_GLBS]) expect(await exists(s, { area: 'placementModel', scope: SCOPE, id: placed.id, name: n }), n).toBe(true);
    // b. 配置の記録を残してアイテムを削除して recover。
    const listed = (await s.listLibrary()).items.find((i) => i.id === item.id)!;
    await s.removeItem(item.id, listed.version as never);
    now += 10_000;
    await ageAll(root);
    await s.recover();
    for (const n of ['F.svtiles', ...TILE_GLBS]) expect(await exists(s, { area: 'placementModel', scope: SCOPE, id: placed.id, name: n }), n).toBe(true);
    // c. 結果の記録を保存し直して古い世代を参照しなくしてから recover。
    const RESULTS: Area = { kind: 'results', scope: SCOPE };
    const r1 = uuid();
    for (const n of ['tiles.json', 'A1-g1-l0.glb', 'A1-g1-marks.bin']) await prepareBytes(s, r1, RESULTS, n.endsWith('.bin') ? 'marks' : 'model', n, n);
    const put = await s.putResult(SCOPE, null, { format: 'sv-mesh-tiled' }, ['tiles.json', 'A1-g1-l0.glb', 'A1-g1-marks.bin'], null, r1);
    const r2 = uuid();
    for (const n of ['tiles.json', 'A1-g2-l0.glb', 'A1-g2-marks.bin']) await prepareBytes(s, r2, RESULTS, n.endsWith('.bin') ? 'marks' : 'model', n, n);
    await s.putResult(SCOPE, put.id, { format: 'sv-mesh-tiled' }, ['tiles.json', 'A1-g2-l0.glb', 'A1-g2-marks.bin'], put.version, r2);
    now += 10_000;
    await ageAll(root);
    await s.recover();
    const res = (name: string) => ({ area: 'result', scope: SCOPE, id: put.id, name }) as const;
    expect(await exists(s, res('A1-g1-l0.glb'))).toBe(false);
    expect(await exists(s, res('A1-g1-marks.bin'))).toBe(false);
    for (const n of ['tiles.json', 'A1-g2-l0.glb', 'A1-g2-marks.bin']) expect(await exists(s, res(n)), n).toBe(true);
    await s.dispose();
  });

  it('UT-2505 ライブラリから置いた .svtiles の配置の記録は属性 RvcPoiModel が .svtiles を指し、PlacementInput の files と pinned を持ち、位置と姿勢が目録の center と yaw', async () => {
    const s = await makeStorage(join(tmp(), 'model3d'));
    const yaw = 0.5;
    // a. 目録の center (100, 50, 3)・yaw 0.5、files 6 つ、pinned 真。
    const op = uuid();
    for (const n of ['F.svtiles', ...TILE_GLBS]) await prepareBytes(s, op, PLACEMENTS, 'model', n, n);
    const input = placementInput({
      position: { x: 100, y: 50, z: 3 },
      quaternion: { x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) },
      attributes: [{ name: 'RvcPoiModel', value: 'F.svtiles' }],
      files: TILE_GLBS,
      pinned: true,
    });
    const put = await s.putPlacement(SCOPE, null, input, null, op);
    const got = (await s.getPlacement(SCOPE, put.id)).content;
    expect(got).not.toHaveProperty('fileName');
    expect(got.attributes).toEqual([{ name: 'RvcPoiModel', value: 'F.svtiles' }]);
    expect(got.files).toEqual(TILE_GLBS);
    expect(got.pinned).toBe(true);
    expect(got.position).toEqual({ x: 100, y: 50, z: 3 });
    expect(2 * Math.atan2(got.quaternion.z, got.quaternion.w)).toBeCloseTo(yaw, 12);
    // IPC の検証: files はファイル名の規則、pinned は真偽値。
    expect(parsePlacementInput({ ...input, files: ['../x.glb'] })).toBeNull();
    expect(parsePlacementInput({ ...input, files: ['a.glb', 'a.glb'] })).toBeNull();
    expect(parsePlacementInput({ ...input, pinned: 'yes' })).toBeNull();
    expect(parsePlacementInput(input)).toEqual(input);
    expect(parseLibraryItemInput(itemInput({ files: ['a/b.glb'] }))).toBeNull();
    // b. files の無い今までの PlacementInput。
    const plain = await placeWithFiles(s);
    const old = (await s.getPlacement(SCOPE, plain.id)).content;
    expect(old).not.toHaveProperty('files');
    expect(old).not.toHaveProperty('pinned');
    await s.dispose();
  });
});

describe('UT-2249 ローカルのサイトの文書は site-bim.json に置き、配置の一覧に出ず、変更は siteDoc として知らせる', () => {
  it('site-bim.json に置き、一覧は配置の 1 件だけで、外の書き換えは siteDoc と配置の知らせに分かれる', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const root = join(tmp(), 'model3d');
      const s = await makeStorage(root);
      const rec = await s.putPlacement(SCOPE, null, placementInput(), null, null);
      await s.putSiteDoc(SCOPE, 'bim', encodeBimRecord(emptyBimRecord()), { kind: 'absent' }, null);
      const dir = join(root, 'placements', instanceKey(SCOPE.instanceUrl), 'records', String(SCOPE.siteId));
      expect(readdirSync(dir).sort()).toEqual([`${rec.id}.json`, 'site-bim.json'].sort());
      const listing = await s.listPlacements(SCOPE);
      expect(listing.records.map((r) => r.id)).toEqual([rec.id]);
      expect(listing.unreadable).toEqual([]);
      const changes: StorageChange[] = [];
      s.watch(SCOPE, (c) => void changes.push(c));
      await s.watcher.settled();
      // 置き場の外から書き換える。
      const doc = join(dir, 'site-bim.json');
      writeFileSync(doc, readFileSync(doc, 'utf8').replace('"runs":[]', '"runs":[] '));
      const recPath = join(dir, `${rec.id}.json`);
      writeFileSync(recPath, readFileSync(recPath, 'utf8').replace('"T"', '"outside"'));
      await vi.advanceTimersByTimeAsync(5000);
      await s.watcher.settled();
      expect(changes).toContainEqual({ area: 'siteDoc', scope: SCOPE, name: 'bim' });
      expect(changes).toContainEqual({ area: 'placements', scope: SCOPE, ids: [rec.id] });
      expect(changes.every((c) => c.area !== 'placements' || c.ids?.every((id) => id === rec.id))).toBe(true);
      await s.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('UT-2671 ローカルの記録に属するファイルは site-bim/ に置き、回収は 24 時間より古く参照の無いものだけを消す', () => {
  const OA = 'aaaaaaaa-2222-4222-8222-000000000001';
  const F1 = `${OA}-${'1'.repeat(16)}.glb`;
  const F2 = `${OA}-${'2'.repeat(16)}.svm`;
  const ref = (file: string) => ({ file, size: 3, sha256: 'd'.repeat(64) });
  const DOC = encodeBimRecord({ ...emptyBimRecord(), members: [objectMember({ id: OA, mesh: ref(F1), marks: ref(F2) })] });
  const HOUR = 3600_000;
  const NOW_MS = 10_000 * HOUR;
  const dirOf = (root: string, site: number) => join(root, 'placements', instanceKey(SCOPE.instanceUrl), 'models', String(site), 'site-bim');
  const put = (dir: string, name: string, ageMs: number): Promise<void> => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), 'x');
    const at = new Date(NOW_MS - ageMs);
    return fsp.utimes(join(dir, name), at, at);
  };

  it('a 成立した文書のファイルの場所・b 参照の無い 24 時間 + 1 秒だけ消える・c 文書の無い置き場は古いものを全部・d corrupt の文書なら何も消さない', async () => {
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root, { now: () => NOW_MS });
    const op = uuid();
    const area: Area = { kind: 'siteDoc', scope: SCOPE, name: 'bim' };
    await prepareBytes(s, op, area, 'docFile', F1, 'abc');
    await prepareBytes(s, op, area, 'docFile', F2, 'abc');
    await s.putSiteDoc(SCOPE, 'bim', DOC, { kind: 'absent' }, op);
    // a
    const dir = dirOf(root, SCOPE.siteId);
    expect(tree(root)).toEqual(expect.arrayContaining([`placements/${instanceKey(SCOPE.instanceUrl)}/models/${SCOPE.siteId}/site-bim/${F1}`, `placements/${instanceKey(SCOPE.instanceUrl)}/models/${SCOPE.siteId}/site-bim/${F2}`]));
    // b(参照のあるファイルは古くても残す)
    await put(dir, F1, 48 * HOUR);
    await put(dir, 'old.glb', 24 * HOUR + 1000);
    await put(dir, 'young.glb', 23 * HOUR + 59 * 60_000);
    // c(サイト 8 は文書が無い)
    const dir8 = dirOf(root, 8);
    await put(dir8, 'a.glb', 25 * HOUR);
    await put(dir8, 'b.svm', 25 * HOUR);
    // d(サイト 9 は文書が corrupt)
    const dir9 = dirOf(root, 9);
    await put(dir9, 'c.glb', 25 * HOUR);
    const records9 = join(root, 'placements', instanceKey(SCOPE.instanceUrl), 'records', '9');
    mkdirSync(records9, { recursive: true });
    writeFileSync(join(records9, 'site-bim.json'), '{broken');
    await s.recover();
    expect(readdirSync(dir).sort()).toEqual([F1, F2, 'young.glb'].sort());
    expect(existsSync(dir8) ? readdirSync(dir8) : []).toEqual([]);
    expect(readdirSync(dir9)).toEqual(['c.glb']);
    await s.dispose();
  });
});
