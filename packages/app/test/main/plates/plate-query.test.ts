// plate-query.ts と plate-db-core.ts の query(詳細設計 §16.8.5)。記録の属性は試験の中で SQL で書き、期待は同じ属性の表から JS で数える。
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { ALL_FILTER, buildExportQuery, buildRecordQuery, buildSearch, buildWhere, escapeLike, foldSearch } from '../../../src/main/plates/plate-query.ts';
import type { Confidence, Place, PlateFilter, PlateQueried, PlateSort, ReviewState } from '../../../src/shared/plate-api.ts';
import { Core, commitInput, dbFile, groupDef, simpleCluster, useTmp } from './plate-fixture.ts';

const tmp = useTmp();
const ROOM = groupDef('room-sign');
const FLOOR = groupDef('floor-sign', { color: 5 });
const OLD = groupDef('old-group', { color: 9 });

interface Attr {
  id: string;
  group: string;
  confidence: Confidence;
  review: ReviewState;
  place: Place;
  conflict: number;
  state: 'normal' | 'excluded';
  normalized: string;
  updated: string;
}

const CONF: readonly Confidence[] = ['high', 'mid', 'review', 'unreadable'];
const REV: readonly ReviewState[] = ['unconfirmed', 'confirmed', 'edited'];
const PLACES: readonly Place[] = ['wall', 'equipment', 'floor', 'ceiling', 'pipe'];

/** 30 件の記録を保存し、属性を SQL で書く。 */
function thirty(): { core: Core; attrs: Attr[] } {
  const d = tmp();
  const core = new Core();
  core.open(d);
  const parts = Array.from({ length: 30 }, (_, i) => simpleCluster(i % 3 === 0 ? 'floor-sign' : 'room-sign', [i * 5 + 0.5, 0.5, 1.5], [`T${i}`], `c${i}`, { imageBase: i * 10 }));
  core.ok('commit', commitInput(parts.map((p) => p.cluster), Object.assign({}, ...parts.map((p) => p.crops)), [ROOM, FLOOR]));
  // 削除したグループの写し(記録の無いグループ)も一覧の groups に出る。
  core.ok('commit', commitInput([], {}, [OLD]));
  const db = new DatabaseSync(dbFile(d));
  const rows = db.prepare('SELECT id, group_id FROM record ORDER BY cx').all() as { id: string; group_id: string }[];
  const attrs = rows.map((r, i): Attr => ({
    id: r.id,
    group: r.group_id,
    confidence: CONF[i % 4]!,
    review: REV[(i * 7) % 3]!,
    place: PLACES[(i * 3) % 5]!,
    conflict: i % 4 === 1 ? 1 : 0,
    state: i % 6 === 5 ? 'excluded' : 'normal',
    // 文字列の順と更新の順を記録の並びとずらす。
    normalized: `N${String((i * 11) % 30).padStart(2, '0')}`,
    updated: new Date(Date.UTC(2026, 0, 1, 0, 0, (i * 13) % 30)).toISOString(),
  }));
  const set = db.prepare('UPDATE record SET confidence = ?, review = ?, place = ?, conflict = ?, state = ?, normalized = ?, updated_at = ? WHERE id = ?');
  for (const a of attrs) set.run(a.confidence, a.review, a.place, a.conflict, a.state, a.normalized, a.updated, a.id);
  db.close();
  return { core, attrs };
}

const filterOf = (over: Partial<PlateFilter>): PlateFilter => ({ ...ALL_FILTER, ...over });

function expected(attrs: readonly Attr[], f: PlateFilter, sort: PlateSort): string[] {
  const rank = (c: Confidence): number => CONF.indexOf(c);
  const cmpId = (a: Attr, b: Attr): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const byUpdated = (a: Attr, b: Attr): number => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0) || cmpId(a, b);
  return attrs
    .filter((a) => f.groupId === null || a.group === f.groupId)
    .filter((a) => f.includeExcluded || a.state === 'normal')
    .filter((a) => f.confidence.length === 0 || f.confidence.includes(a.confidence))
    .filter((a) => f.review.length === 0 || f.review.includes(a.review))
    .filter((a) => f.place.length === 0 || f.place.includes(a.place))
    .filter((a) => !f.conflictOnly || a.conflict === 1)
    .sort(sort === 'updated' ? byUpdated : sort === 'text' ? (a, b) => (a.normalized < b.normalized ? -1 : a.normalized > b.normalized ? 1 : 0) || cmpId(a, b) : (a, b) => rank(a.confidence) - rank(b.confidence) || byUpdated(a, b))
    .map((a) => a.id);
}

describe('UT-1900 一覧の問い合わせはグループ・状態・確度・確認・場所・食い違いで絞り、3 つの並びと範囲と総数を返す', () => {
  const filters: [string, Partial<PlateFilter>][] = [
    ['条件なし', {}],
    ['グループ', { groupId: 'floor-sign' }],
    ['除外したものを出す', { includeExcluded: true }],
    ['確度', { confidence: ['high', 'review'] }],
    ['確認', { review: ['edited'] }],
    ['場所', { place: ['wall', 'pipe'] }],
    ['食い違い', { conflictOnly: true }],
    ['グループと確度', { groupId: 'room-sign', confidence: ['mid'] }],
    ['除外と場所', { includeExcluded: true, place: ['floor'] }],
    ['確認と食い違い', { review: ['unconfirmed', 'confirmed'], conflictOnly: true }],
  ];

  it.each(filters)('%s', (_name, over) => {
    const { core, attrs } = thirty();
    const f = filterOf(over);
    for (const sort of ['updated', 'text', 'confidence'] as const) {
      const all = expected(attrs, f, sort);
      for (const offset of [0, 10, 29, 30]) {
        const q = core.ok<PlateQueried>('query', { filter: f, sort, offset, limit: 10 });
        expect(q.rows.map((r) => r.id), `${sort} ${offset}`).toEqual(all.slice(offset, offset + 10));
        expect(q.total).toBe(all.length);
        if (offset === 0) expect(q.groups?.map((g) => g.groupId)).toEqual(['floor-sign', 'old-group', 'room-sign']);
        else expect(q.groups).toBeUndefined();
      }
    }
  });

  it('既定は除外を含まず、除外したものを出すで両方', () => {
    const { core } = thirty();
    const q = core.ok<PlateQueried>('query', { filter: ALL_FILTER, sort: 'updated', offset: 0, limit: 500 });
    expect(q.rows.every((r) => r.state === 'normal')).toBe(true);
    const all = core.ok<PlateQueried>('query', { filter: filterOf({ includeExcluded: true }), sort: 'updated', offset: 0, limit: 500 });
    expect(all.total).toBe(30);
    expect(all.rows.some((r) => r.state === 'excluded')).toBe(true);
    expect(all.rows[0]).toMatchObject({ snapshotRev: 1, color: expect.any(Number), mainItem: null });
  });
});

describe('UT-1901 検索の語は全角半角と大文字小文字を問わず部分で探し、% と _ とバックスラッシュを字として扱う', () => {
  it('語ごとの当たり', () => {
    const d = tmp();
    const core = new Core();
    core.open(d);
    const texts: [string, Record<string, string>][] = [
      ['ABC-100', { model: 'ABC-100' }],
      ['機械室', {}],
      ['50%', {}],
      ['A_B', {}],
      ['C:\\D', {}],
      ['PLAIN', { rating: 'XYZ' }],
    ];
    const parts = texts.map(([t, items], i) => simpleCluster('room-sign', [i * 5 + 0.5, 0.5, 1.5], [t], `w${i}`, { items, imageBase: i * 10 }));
    core.ok('commit', commitInput(parts.map((p) => p.cluster), Object.assign({}, ...parts.map((p) => p.crops)), [ROOM]));
    const hit = (word: string): string[] => core.ok<PlateQueried>('query', { filter: filterOf({ word }), sort: 'text', offset: 0, limit: 500 }).rows.map((r) => r.text);
    expect(hit('ａｂｃ')).toEqual(['ABC-100']);
    expect(hit('abc-1')).toEqual(['ABC-100']);
    expect(hit('ｷｶｲ')).toEqual([]);
    expect(hit('機械')).toEqual(['機械室']);
    expect(hit('%')).toEqual(['50%']);
    expect(hit('_')).toEqual(['A_B']);
    expect(hit('\\')).toEqual(['C:\\D']);
    expect(hit('xyz')).toEqual(['PLAIN']);
    expect(hit("' OR 1=1 --")).toEqual([]);
    expect(hit('ABC-1OO')).toEqual([]);
    expect(hit('  ')).toHaveLength(6);
  });
});

describe('UT-1902 記録 1 万件で一覧の問い合わせが 1 秒以内に返る', () => {
  it('語あり・絞り込み 2 つ・並び text を 10 回', () => {
    const d = tmp();
    const core = new Core();
    core.open(d);
    const p = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['SEED'], 's');
    core.ok('commit', commitInput([p.cluster], p.crops, [ROOM]));
    // 保存した 1 件を型にして、1 万件を SQL で写す(語の当たりは 5%)。
    const db = new DatabaseSync(dbFile(d));
    db.exec('BEGIN');
    const seedRow = db.prepare(`SELECT * FROM record WHERE text = 'SEED'`).get() as Record<string, string | number | null>;
    const cols = Object.keys(seedRow);
    const copy = db.prepare(`INSERT INTO record (${cols.join(', ')}) VALUES (${cols.map((c) => `$${c}`).join(', ')})`);
    for (let i = 0; i < 10_000; i++) {
      const text = i % 20 === 0 ? `PUMP-${i}` : `ROOM ${i}`;
      copy.run({ ...seedRow, id: `id-${String(i).padStart(5, '0')}`, text, normalized: text, search: text.toLowerCase(), confidence: CONF[i % 4]!, review: REV[i % 3]!, updated_at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(), cx: i });
    }
    db.exec('COMMIT');
    db.close();
    const f = filterOf({ word: 'pump', confidence: ['high', 'mid'], review: ['unconfirmed', 'edited'] });
    for (let k = 0; k < 10; k++) {
      const t0 = performance.now();
      const q = core.ok<PlateQueried>('query', { filter: f, sort: 'text', offset: 0, limit: 500 });
      const ms = performance.now() - t0;
      expect(ms, `${k} 回目 ${ms.toFixed(1)} ms`).toBeLessThan(1000);
      expect(q.total).toBeGreaterThan(0);
    }
  });
});

describe('UT-W1046 plate-query.ts の分岐', () => {
  const marks = (sql: string): number => (sql.match(/\?/g) ?? []).length;

  it.each<[string, Partial<PlateFilter>]>([
    ['全部の条件が空', {}],
    ['各集合が 1 つ', { confidence: ['high'], review: ['edited'], place: ['wall'] }],
    ['各集合が全部', { confidence: [...CONF], review: [...REV], place: [...PLACES, 'unknown'] }],
    ['語が空白だけ', { word: ' \u3000 ' }],
    ['語とグループと食い違いと除外', { word: 'a%', groupId: 'g', conflictOnly: true, includeExcluded: true }],
  ])('%s', (_name, over) => {
    const f = filterOf(over);
    for (const sort of ['updated', 'text', 'confidence'] as const) {
      const q = buildRecordQuery(f, sort, 0, 10);
      expect(marks(q.rows.sql)).toBe(q.rows.params.length);
      expect(marks(q.count.sql)).toBe(q.count.params.length);
      const e = buildExportQuery(f, sort);
      expect(marks(e.sql)).toBe(e.params.length);
    }
  });

  it('WHERE の形', () => {
    expect(buildWhere(filterOf({ includeExcluded: true }))).toEqual({ sql: '', params: [] });
    expect(buildWhere(ALL_FILTER).sql).toBe(` WHERE r.state = 'normal'`);
    expect(buildWhere(filterOf({ word: ' Ａ%_\\ ' })).params).toEqual(['a\\%\\_\\\\']);
    expect(buildExportQuery('all', 'updated').sql).toContain(`r.state = 'normal'`);
    expect(buildExportQuery(filterOf({ includeExcluded: true }), 'updated').sql).toContain(`r.state = 'normal'`);
  });

  it('search の値と寄せ', () => {
    const def = { items: [{ key: 'model', name: 'm', column: 'model' as const }, { key: 'x', name: 'x', column: null }] };
    const cols = { model: 'M-1', product: null, maker: '', location: null, symbol: null, guidance: null };
    expect(buildSearch('', cols, { model: 'M-1', x: 'Ｙ' }, def)).toBe(['m-1', 'y'].join('\u001f'));
    expect(foldSearch('ＡＢＣ')).toBe('abc');
    expect(escapeLike('a%b')).toBe('a\\%b');
  });
});
