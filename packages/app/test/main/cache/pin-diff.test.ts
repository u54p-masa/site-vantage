// pin-diff.ts(詳細設計 §8.6.3)。
import { describe, expect, it } from 'vitest';
import { type ApiDiffItem, type CloudDiffItem, type FileDiffItem, type PanoDiffItem, diffApi, diffCloud, diffFiles, diffPano, estimateAfter, hasDiff, sumDiffs } from '../../../src/main/cache/pin-diff.ts';

const ds = (datasetId: number, version: string, hierarchyDigest: string, bytes: number, complete = true): CloudDiffItem => ({ datasetId, version, hierarchyDigest, bytes, complete });
const nvr = (path: string, etag: string | null, size: number, complete = true): PanoDiffItem => ({ storage_file_path: path, etag, size, complete });
const file = (id: string, etag: string | null, size: number, complete = true): FileDiffItem => ({ id, etag, size, complete });
const api = (id: string, sha: string, size: number): ApiDiffItem => ({ id, sha256: sha, size, complete: true });

const SNAP = [ds(1, '1', 'x', 100), ds(2, '1', 'y', 200), ds(3, '1', 'z', 300), ds(4, '1', 'w', 400)];
// D(4)は表示できないので現況に無い。E(5)は新しい。
const NOW = [ds(1, '1', 'x', 100), ds(2, '2', 'y', 250), ds(3, '1', 'z2', 350), ds(5, '1', 'v', 500)];

describe('UT-460 点群の差分はデータセット単位で追加・変更・削除を分ける', () => {
  it('added 1 件 500、changed 2 件 600、removed 1 件 400、refetch 1,100', () => {
    const cloud = diffCloud(SNAP, NOW);
    const pano = diffPano([], []);
    expect(cloud.added).toEqual({ count: 1, bytes: 500 });
    expect(cloud.changed).toEqual({ count: 2, bytes: 600, oldBytes: 500 });
    expect(cloud.removed).toEqual({ count: 1, bytes: 400 });
    expect(cloud.changedIds).toEqual([2, 3]);
    expect(cloud.changedIds).not.toContain(1);
    expect(cloud.removedIds).toEqual([4]);
    expect(cloud.refetchBytes).toBe(1100);
    expect(pano.refetchBytes).toBe(0);
  });
});

describe('UT-461 .nvr の差分は両側に ETag があれば ETag、無ければ大きさで比べる', () => {
  it('changed が p2・p4、removed が p5、added が p6', () => {
    const before = [nvr('p1', '"a"', 10), nvr('p2', '"a"', 10), nvr('p3', null, 10), nvr('p4', null, 10), nvr('p5', '"a"', 50)];
    const after = [nvr('p1', '"a"', 11), nvr('p2', '"b"', 10), nvr('p3', '"c"', 10), nvr('p4', null, 12), nvr('p6', '"a"', 60)];
    const d = diffPano(before, after);
    expect(d.changedIds).toEqual(['p2', 'p4']);
    expect(d.removedIds).toEqual(['p5']);
    expect(d.added).toEqual({ count: 1, bytes: 60 });
    expect(d.changed).toEqual({ count: 2, bytes: 22, oldBytes: 20 });
    expect(d.removed).toEqual({ count: 1, bytes: 50 });
  });
});

describe('UT-583 2D マップの画像・API の応答・アイコンの差分と、側の振り分け', () => {
  it('追加・変更・削除を分け、点群の側に出す', () => {
    // a. マップ: A(1)が現れ、B(2)が消え、C(3)の画像の ETag が違う。
    const maps = diffFiles([file('2', '"b"', 20), file('3', '"c"', 30)], [file('1', '"a"', 10), file('3', '"c2"', 31)]);
    // b. site_model の SHA-256 が違い、affine_ref_sys は同じ、控えに poi_types が無い。
    const apis = diffApi([api('site_model|-', 's1', 5), api('affine_ref_sys|1', 't', 6)], [api('site_model|-', 's2', 7), api('affine_ref_sys|1', 't', 6), api('poi_types|-', 'p', 8)]);
    // c. アイコン i1 の大きさが違い(両側 ETag 無し)、i2 が消えた。
    const icons = diffFiles([file('i1', null, 3), file('i2', null, 4)], [file('i1', null, 5)]);
    const cloud = sumDiffs([diffCloud([ds(9, '1', 'x', 1)], [ds(9, '1', 'x', 1)]), apis, maps, icons]);
    const pano = diffPano([nvr('p', '"e"', 1)], [nvr('p', '"e"', 1)]);
    expect(maps.added.count + apis.added.count).toBe(2);
    expect([...maps.changedIds, ...apis.changedIds, ...icons.changedIds]).toEqual(['3', 'site_model|-', 'i1']);
    expect([...maps.removedIds, ...icons.removedIds]).toEqual(['2', 'i2']);
    expect(apis.changedIds).not.toContain('affine_ref_sys|1');
    expect(cloud.added).toEqual({ count: 2, bytes: 18 });
    expect(cloud.changed).toEqual({ count: 3, bytes: 31 + 7 + 5, oldBytes: 30 + 5 + 3 });
    expect(cloud.removed).toEqual({ count: 2, bytes: 24 });
    expect(hasDiff(pano)).toBe(false);
    expect(pano.refetchBytes + pano.removeBytes).toBe(0);
  });
});

describe('UT-462 complete でない控えは差分に数えず、欠けとして取り直しの対象にする', () => {
  it('件数は 0 で、A と p1 が missing に入る', () => {
    const cloud = diffCloud([ds(1, '1', 'x', 100, false)], [ds(1, '2', 'x', 100)]);
    const pano = diffPano([nvr('p1', '"a"', 10, false)], [nvr('p1', '"b"', 10)]);
    for (const d of [cloud, pano]) {
      expect([d.added.count, d.changed.count, d.removed.count]).toEqual([0, 0, 0]);
      expect(hasDiff(d)).toBe(false);
    }
    expect(cloud.missing).toEqual([1]);
    expect(pano.missing).toEqual(['p1']);
  });
});

describe('UT-463 取り直しの後の見積もりは側ごとに 今 − 削除 − 変更の古い分 + 追加 + 変更の新しい分', () => {
  it('点群 1,200、パノラマ写真 250', () => {
    expect(estimateAfter(1000, diffCloud(SNAP, NOW))).toBe(1200);
    const pano = diffPano([nvr('a', null, 100), nvr('b', null, 200)], [nvr('b', null, 200), nvr('c', null, 50)]);
    expect(estimateAfter(300, pano)).toBe(250);
  });
});

describe('UT-464 差分が無ければ件数と大きさがすべて 0', () => {
  it('点群・パノラマ写真・2D マップ・API の応答・アイコン', () => {
    const cloud = sumDiffs([
      diffCloud(SNAP, SNAP),
      diffFiles([file('1', '"m"', 3)], [file('1', '"m"', 3)]),
      diffApi([api('pois|-', 'p', 1), api('poi_types|-', 't', 2), api('poi_type_groups|-', 'g', 3)], [api('pois|-', 'p', 1), api('poi_types|-', 't', 2), api('poi_type_groups|-', 'g', 3)]),
      diffFiles([file('i', null, 4)], [file('i', null, 4)]),
    ]);
    const pano = diffPano([nvr('p', '"e"', 1)], [nvr('p', '"e"', 1)]);
    for (const d of [cloud, pano]) {
      expect([d.added, d.changed, d.removed]).toEqual([{ count: 0, bytes: 0 }, { count: 0, bytes: 0, oldBytes: 0 }, { count: 0, bytes: 0 }]);
      expect([d.refetchBytes, d.removeBytes]).toEqual([0, 0]);
    }
  });
});

describe('UT-W212 差分の ETag と complete の組の分岐', () => {
  it('a. ETag が現況だけで大きさ同じ、b. 両側 ETag 無しで大きさ同じは数えない', () => {
    expect(hasDiff(diffFiles([file('m', null, 5)], [file('m', '"x"', 5)]))).toBe(false);
    expect(hasDiff(diffFiles([file('m', null, 5)], [file('m', null, 5)]))).toBe(false);
  });
  it('c. 控えが complete でなく ETag が違えば差分に数えず取り直しの対象', () => {
    const d = diffFiles([file('m', '"a"', 5, false)], [file('m', '"b"', 5)]);
    expect(hasDiff(d)).toBe(false);
    expect(d.missing).toEqual(['m']);
  });
  it('d. API の応答で控えにも現況にも無い種類は数えない', () => {
    expect(hasDiff(diffApi([api('site|-', 's', 1)], [api('site|-', 's', 1)]))).toBe(false);
  });
});
