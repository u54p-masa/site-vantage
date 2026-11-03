// plate-db-core.ts と plate-schema.ts(詳細設計 §16.8.2〜§16.8.4)。一時のフォルダの実際の SQLite に handleDbMessage を直接呼び、表の中身は別の接続の SQL で確かめる。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { CommitInput, WriteStep } from '../../../src/main/plates/plate-db-core.ts';
import { handleDbMessage, reasonOfError } from '../../../src/main/plates/plate-db-core.ts';
import { ALL_FILTER } from '../../../src/main/plates/plate-query.ts';
import { PLATE_TABLES, SCHEMA_V1 } from '../../../src/main/plates/plate-schema.ts';
import type { RecordDetail } from '../../../src/shared/plate-api.ts';
import { Core, INSTANCE_URL, commitInput, dbFile, groupDef, plane, reading, cluster, crop, simpleCluster, sql, useTmp } from './plate-fixture.ts';

const tmp = useTmp();
const ROOM = groupDef('room-sign');
const FLOOR = groupDef('floor-sign', { color: 5 });

const hash = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');
const count = (file: string, table: string): number => Number(sql<{ n: number }>(file, `SELECT COUNT(*) AS n FROM ${table}`)[0]!.n);
const recordIds = (file: string): string[] => sql<{ id: string }>(file, 'SELECT id FROM record ORDER BY cx').map((r) => r.id);
const dump = (file: string): Record<string, unknown[]> => Object.fromEntries(PLATE_TABLES.map((t) => [t, sql(file, `SELECT * FROM ${t} ORDER BY 1, 2`)]));

/** 記録を 1 件ずつ x を 5 m ずつずらして保存する(合わない位置)。 */
function seed(core: Core, texts: readonly string[], def = ROOM): CommitInput {
  const parts = texts.map((t, i) => simpleCluster(def.id, [i * 5 + 0.5, 0.5, 1.5], [t], `s${i}`, { imageBase: 10 * i }));
  const input = commitInput(parts.map((p) => p.cluster), Object.assign({}, ...parts.map((p) => p.crops)), [def]);
  core.ok('commit', input);
  return input;
}

function opened(options: ConstructorParameters<typeof Core>[0] = {}): { core: Core; d: string; file: string } {
  const d = tmp();
  const core = new Core(options);
  core.open(d);
  return { core, d, file: dbFile(d) };
}

const detail = (core: Core, id: string): RecordDetail => core.ok<RecordDetail>('get', { id });

describe('UT-1891 最初の書き込みで形の版 1 の表と索引を作り、WAL と外部キーで開く', () => {
  it('表・索引・版・WAL・外部キー・meta', () => {
    const { core, file } = opened();
    seed(core, ['A']);
    const names = sql<{ type: string; name: string }>(file, `SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`);
    expect(names.filter((n) => n.type === 'table').map((n) => n.name).sort()).toEqual([...PLATE_TABLES].sort());
    expect(names.filter((n) => n.type === 'index').map((n) => n.name).sort()).toEqual(['edit_log_record', 'reading_record', 'record_cell', 'record_group_updated', 'record_updated']);
    expect(sql(file, 'PRAGMA user_version')[0]).toMatchObject({ user_version: 1 });
    expect(sql(file, 'PRAGMA journal_mode')[0]).toMatchObject({ journal_mode: 'wal' });
    expect(core.state.db!.prepare('PRAGMA foreign_keys').get()).toMatchObject({ foreign_keys: 1 });
    const meta = Object.fromEntries(sql<{ key: string; value: string }>(file, 'SELECT key, value FROM meta').map((m) => [m.key, m.value]));
    expect(meta).toMatchObject({ instanceUrl: INSTANCE_URL, siteId: '42' });
    expect(Date.parse(meta['createdAt']!)).not.toBeNaN();
  });
});

describe('UT-1892 新しい版は dbNewer、別のサイトのファイルと壊れたファイルは dbCorrupt で、どれも書かない', () => {
  const tryBoth = (core: Core, d: string, file: string): unknown[] => {
    const before = hash(file);
    const replies = [core.open(d).reply, core.raw('query', { filter: ALL_FILTER, sort: 'updated', offset: 0, limit: 10 }).reply, core.raw('commit', seedInput()).reply];
    core.ok('close');
    expect(hash(file)).toBe(before);
    for (const r of replies) {
      const text = JSON.stringify(r);
      expect(text).not.toContain(file);
      expect(text).not.toMatch(/sqlite|database|SQL/i);
    }
    return replies;
  };
  const seedInput = (): CommitInput => {
    const p = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['A'], 'x');
    return commitInput([p.cluster], p.crops, [ROOM]);
  };

  it('a 新しい版', () => {
    const { core, d, file } = opened();
    seed(core, ['A']);
    core.ok('close');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA user_version = 2');
    db.close();
    const replies = tryBoth(core, d, file);
    for (const r of replies) expect(r).toMatchObject({ ok: false, kind: 'storage', reason: 'dbNewer' });
  });

  it('b 別のサイトのファイル', () => {
    const { core, d, file } = opened();
    seed(core, ['A']);
    core.ok('close');
    const db = new DatabaseSync(file);
    db.exec(`UPDATE meta SET value = '43' WHERE key = 'siteId'`);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
    for (const r of tryBoth(core, d, file)) expect(r).toMatchObject({ ok: false, kind: 'storage', reason: 'dbCorrupt' });
  });

  it('c 先頭 100 バイトを乱数にしたファイル', () => {
    const { core, d, file } = opened();
    seed(core, ['A']);
    core.ok('close');
    const bytes = readFileSync(file);
    for (let i = 0; i < 100; i++) bytes[i] = (i * 73 + 41) & 0xff;
    writeFileSync(file, bytes);
    for (const r of tryBoth(core, d, file)) expect(r).toMatchObject({ ok: false, kind: 'storage', reason: 'dbCorrupt' });
  });

  it('表があるのに版が 0 のファイルは dbCorrupt', () => {
    const { core, d, file } = opened();
    seed(core, ['A']);
    core.ok('close');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA user_version = 0');
    db.close();
    expect(core.open(d).reply).toMatchObject({ ok: false, reason: 'dbCorrupt' });
    expect(core.ok('stats')).toBeNull();
  });
});

describe('UT-1893 古い版は写しを残してから 1 つのトランザクションで移し、途中の失敗は巻き戻す', () => {
  const v2 = (statements: string[]) => ({ schema: { version: 2, ddl: SCHEMA_V1, migrations: [{ from: 1, statements }] } });

  const v1File = (): { d: string; file: string; id: string } => {
    const { core, d, file } = opened();
    seed(core, ['A']);
    const id = recordIds(file)[0]!;
    core.ok('close');
    return { d, file, id };
  };

  it('a 版 1 のファイルを開くと、写しが在り、版 2 で列が在り、元の記録が残る', () => {
    const { d, file, id } = v1File();
    const core = new Core(v2(['ALTER TABLE record ADD COLUMN extra TEXT']));
    expect(core.open(d).reply).toMatchObject({ ok: true, value: { exists: true } });
    expect(existsSync(`${file}.v1.bak`)).toBe(true);
    expect(sql(`${file}.v1.bak`, 'PRAGMA user_version')[0]).toMatchObject({ user_version: 1 });
    expect(sql(file, 'PRAGMA user_version')[0]).toMatchObject({ user_version: 2 });
    expect(sql<{ name: string }>(file, 'PRAGMA table_info(record)').map((c) => c.name)).toContain('extra');
    expect(recordIds(file)).toEqual([id]);
    // 空の置き場は版 1 の DDL の後に段を流して版 2 で作る。
    const fresh = new Core(v2(['ALTER TABLE record ADD COLUMN extra TEXT']));
    const d2 = tmp();
    fresh.open(d2);
    seed(fresh, ['B']);
    expect(sql(dbFile(d2), 'PRAGMA user_version')[0]).toMatchObject({ user_version: 2 });
  });

  it('b 段の 2 文目で失敗すると dbWrite で、版 1 のまま列が無く、写しが残る', () => {
    const { d, file } = v1File();
    const core = new Core(v2(['ALTER TABLE record ADD COLUMN extra TEXT', 'ALTER TABLE nope ADD COLUMN x TEXT']));
    expect(core.open(d).reply).toMatchObject({ ok: false, kind: 'storage', reason: 'dbWrite' });
    expect(sql(file, 'PRAGMA user_version')[0]).toMatchObject({ user_version: 1 });
    expect(sql<{ name: string }>(file, 'PRAGMA table_info(record)').map((c) => c.name)).not.toContain('extra');
    expect(existsSync(`${file}.v1.bak`)).toBe(true);
  });

  it('段が欠けていれば dbWrite', () => {
    const { d } = v1File();
    const core = new Core({ schema: { version: 3, ddl: SCHEMA_V1, migrations: [{ from: 1, statements: ['ALTER TABLE record ADD COLUMN extra TEXT'] }] } });
    expect(core.open(d).reply).toMatchObject({ ok: false, reason: 'dbWrite' });
  });
});

describe('UT-1894 実行の保存は 1 つのトランザクションで全部を書き、途中の失敗ではデータベースが実行の前のまま', () => {
  it('新しい 2 つと合わせる 1 つ、続けて画像の 2 枚目で失敗', () => {
    let images = 0;
    let failAt = -1;
    const { core, file } = opened({
      beforeWrite: (s: WriteStep) => {
        if (s !== 'image') return;
        images++;
        if (images === failAt) throw Object.assign(new Error('disk I/O error at /secret/path'), { errcode: 10 });
      },
    });
    seed(core, ['A', 'B', 'C']);
    const target = recordIds(file)[1]!;
    const before = { snapshots: count(file, 'group_snapshot'), runs: count(file, 'run'), records: count(file, 'record'), readings: count(file, 'reading'), images: count(file, 'reading_image') };

    const build = (): CommitInput => {
      const merged = simpleCluster('room-sign', [5.52, 0.5, 1.5], ['B'], 'm', { imageBase: 500 });
      const n1 = simpleCluster('room-sign', [30.5, 0.5, 1.5], ['N1'], 'n1', { imageBase: 600 });
      const n2 = simpleCluster('floor-sign', [40.5, 0.5, 1.5], ['N2'], 'n2', { imageBase: 700 });
      return commitInput([merged.cluster, n1.cluster, n2.cluster], { ...merged.crops, ...n1.crops, ...n2.crops }, [ROOM, FLOOR]);
    };
    const first = build();
    expect(core.ok('commit', first)).toEqual({ newRecords: 2, mergedRecords: 1, excludedHits: 0, sizeWarning: false });
    expect(count(file, 'group_snapshot')).toBe(before.snapshots + 1);
    expect(count(file, 'run')).toBe(before.runs + 1);
    expect(count(file, 'record')).toBe(before.records + 2);
    expect(count(file, 'reading')).toBe(before.readings + 3);
    expect(count(file, 'reading_image')).toBe(before.images + 6);
    expect(sql(file, 'SELECT new_records, merged_records FROM run WHERE id = ?', first.run.runId)[0]).toMatchObject({ new_records: 2, merged_records: 1 });
    expect(sql<{ n: number }>(file, 'SELECT COUNT(*) AS n FROM reading WHERE record_id = ?', target)[0]!.n).toBe(2);

    const snapshot = dump(file);
    images = 0;
    failAt = 2;
    const r = core.raw('commit', build()).reply;
    expect(r).toEqual({ id: expect.any(Number), ok: false, kind: 'storage', reason: 'dbWrite' });
    expect(dump(file)).toEqual(snapshot);
  });
});

describe('UT-1895 保存は保存の時点の記録の状態を読んで合わせ、先に書かれた人の直しを上書きしない', () => {
  it('人が直した記録に当たるまとめ', () => {
    const { core, file } = opened();
    seed(core, ['ROOM-101']);
    const id = recordIds(file)[0]!;
    const d0 = detail(core, id);
    core.ok('update', { id, expectedUpdatedAt: d0.updatedAt, change: { op: 'edit', text: '機械室 101', items: { room: '機械室' } } });
    const hit = simpleCluster('room-sign', [0.52, 0.5, 1.5], ['ROOM-102'], 'h', { imageBase: 900 });
    expect(core.ok('commit', commitInput([hit.cluster], hit.crops, [ROOM]))).toMatchObject({ newRecords: 0, mergedRecords: 1 });
    const d1 = detail(core, id);
    expect(d1.text).toBe('機械室 101');
    expect(d1.items).toEqual({ room: '機械室' });
    expect(d1.review).toBe('edited');
    expect(d1.readings).toHaveLength(2);
    expect(d1.conflict).toBe(true);
    expect(sql(file, 'SELECT conflict FROM record WHERE id = ?', id)[0]).toMatchObject({ conflict: 1 });
  });
});

describe('UT-1896 人の直しは updated_at が同じときだけ書き、直しの記録を足し、updated_at を必ず増やす', () => {
  it('a 正しい expectedUpdatedAt で text と model を直す', () => {
    const { core, file } = opened();
    seed(core, ['ABC-100']);
    const id = recordIds(file)[0]!;
    const d0 = detail(core, id);
    const d1 = core.ok<RecordDetail>('update', { id, expectedUpdatedAt: d0.updatedAt, change: { op: 'edit', text: 'ＸＹＺ-200', items: { model: 'XYZ-200' } } });
    const row = sql(file, 'SELECT text, model, normalized, match_key, search, machine_text, review FROM record WHERE id = ?', id)[0];
    expect(row).toEqual({ text: 'ＸＹＺ-200', model: 'XYZ-200', normalized: 'XYZ-200', match_key: 'XY2-200', search: 'xyz-200\u001fxyz-200', machine_text: 'ABC-100', review: 'edited' });
    const logs = sql<{ field: string; before: string | null; after: string | null }>(file, 'SELECT field, before, after FROM edit_log WHERE record_id = ? ORDER BY field', id);
    expect(logs).toEqual([
      { field: 'items.model', before: null, after: '"XYZ-200"' },
      { field: 'text', before: '"ABC-100"', after: '"ＸＹＺ-200"' },
    ]);
    expect(d1.edits).toHaveLength(2);
    expect(d1.updatedAt > d0.updatedAt).toBe(true);
  });

  it('b 古い expectedUpdatedAt は conflict で何も書かない', () => {
    const { core, file } = opened();
    seed(core, ['ABC-100']);
    const id = recordIds(file)[0]!;
    const before = dump(file);
    expect(core.fail('update', { id, expectedUpdatedAt: '2000-01-01T00:00:00.000Z', change: { op: 'edit', text: 'X' } })).toEqual({ kind: 'conflict' });
    expect(dump(file)).toEqual(before);
  });

  it('c 時計を止めたまま 2 回続けて直すと 2 回目は 1 ms 大きい', () => {
    const { core, file } = opened({ now: () => Date.parse('2026-11-03T10:00:00.000Z') });
    seed(core, ['ABC-100']);
    const id = recordIds(file)[0]!;
    const d0 = detail(core, id);
    const d1 = core.ok<RecordDetail>('update', { id, expectedUpdatedAt: d0.updatedAt, change: { op: 'edit', text: 'X' } });
    const d2 = core.ok<RecordDetail>('update', { id, expectedUpdatedAt: d1.updatedAt, change: { op: 'edit', text: 'Y' } });
    expect(Date.parse(d2.updatedAt) - Date.parse(d1.updatedAt)).toBe(1);
    expect(Date.parse(d1.updatedAt) - Date.parse(d0.updatedAt)).toBe(1);
  });
});

describe('UT-1897 代表を替えると記録の文字列・項目・向きが替えた読みのものになる', () => {
  it('a 2 つ目の読みを代表にする b 別の記録の読みは invalidArgument', () => {
    const { core, file } = opened();
    const def = groupDef('floor-sign', { direction: 'arrow' });
    const shape = plane([0.5, 0.5, 0]);
    const rs = [
      reading('r0', 'EXIT', { items: { model: 'E1' }, direction: { directionClass: 'one', direction3d: [1, 0, 0] } }),
      reading('r1', 'EXIT 2', { items: { model: 'E2', rating: '10A' }, direction: { directionClass: 'one', direction3d: [0, 0, 1] } }),
      reading('r2', 'EXIT 3', { direction: { directionClass: 'both', direction3d: null } }),
    ];
    const c = cluster('floor-sign', [0.5, 0.5, 0], rs, { shape, direction: { kind: 'arrow', class: 'one', vector: [1, 0, 0], confidence: 'review' } });
    const other = simpleCluster('floor-sign', [20.5, 0.5, 0], ['OTHER'], 'o', { imageBase: 50 });
    core.ok('commit', commitInput([c, other.cluster], { r0: crop(1, 0.9, shape), r1: crop(2, 0.8, shape), r2: crop(3, 0.7, shape), ...other.crops }, [def]));
    const [id, otherId] = recordIds(file) as [string, string];
    const d0 = detail(core, id);
    expect(d0.text).toBe('EXIT');
    const second = d0.readings.find((r) => r.adopted === 'EXIT 2')!;
    const d1 = core.ok<RecordDetail>('update', { id, expectedUpdatedAt: d0.updatedAt, change: { op: 'representative', readingId: second.id } });
    expect(d1).toMatchObject({ representativeId: second.id, text: 'EXIT 2', machineText: 'EXIT', review: 'edited', items: { model: 'E2', rating: '10A' } });
    expect(d1.columns.model).toBe('E2');
    expect(d1.direction).toEqual({ kind: 'arrow', class: 'one', vector: [0, 0, 1] });
    expect(d1.edits[0]).toMatchObject({ field: 'representative', before: JSON.stringify(d0.representativeId), after: JSON.stringify(second.id) });

    const foreign = detail(core, otherId).readings[0]!.id;
    const before = dump(file);
    expect(core.fail('update', { id, expectedUpdatedAt: d1.updatedAt, change: { op: 'representative', readingId: foreign } })).toEqual({ kind: 'invalidArgument' });
    expect(dump(file)).toEqual(before);
  });
});

describe('UT-1898 確認済み・除外・除外を戻すは状態だけを書き、食い違いの印を確認と直しで消す', () => {
  it('confirm・exclude・unexclude', () => {
    const { core, file } = opened();
    seed(core, ['A', 'B']);
    const [a, b] = recordIds(file) as [string, string];
    const db = new DatabaseSync(file);
    db.prepare('UPDATE record SET conflict = 1 WHERE id = ?').run(a);
    db.close();
    const da = core.ok<RecordDetail>('update', { id: a, expectedUpdatedAt: detail(core, a).updatedAt, change: { op: 'confirm' } });
    expect(da).toMatchObject({ review: 'confirmed', conflict: false, text: 'A' });
    const db1 = core.ok<RecordDetail>('update', { id: b, expectedUpdatedAt: detail(core, b).updatedAt, change: { op: 'exclude' } });
    expect(db1.state).toBe('excluded');
    expect(db1.readings).toHaveLength(1);
    const db2 = core.ok<RecordDetail>('update', { id: b, expectedUpdatedAt: db1.updatedAt, change: { op: 'unexclude' } });
    expect(db2.state).toBe('normal');
    expect(sql(file, 'SELECT field, before, after FROM edit_log WHERE record_id = ?', a)).toEqual([{ field: 'review', before: '"unconfirmed"', after: '"confirmed"' }]);
    expect(sql(file, 'SELECT field, after FROM edit_log WHERE record_id = ? ORDER BY id', b)).toEqual([
      { field: 'state', after: '"excluded"' },
      { field: 'state', after: '"normal"' },
    ]);
  });
});

describe('UT-1899 グループごとと全部の消すは、記録と読みと画像と直しの記録を消す', () => {
  it('a room-sign を消す b all を消す', () => {
    const { core, file } = opened();
    seed(core, ['R1', 'R2']);
    seed(core, ['F1', 'F2'], FLOOR);
    const rooms = sql<{ id: string }>(file, `SELECT id FROM record WHERE group_id = 'room-sign'`).map((r) => r.id);
    core.ok('update', { id: rooms[0]!, expectedUpdatedAt: detail(core, rooms[0]!).updatedAt, change: { op: 'exclude' } });
    const floor = sql<{ id: string }>(file, `SELECT id FROM record WHERE group_id = 'floor-sign'`)[0]!.id;
    core.ok('update', { id: floor, expectedUpdatedAt: detail(core, floor).updatedAt, change: { op: 'confirm' } });

    expect(core.ok('delete', { groupId: 'room-sign' })).toEqual({ deleted: 2 });
    expect(sql(file, 'SELECT DISTINCT group_id FROM record')).toEqual([{ group_id: 'floor-sign' }]);
    expect(count(file, 'reading')).toBe(2);
    expect(count(file, 'reading_image')).toBe(4);
    expect(count(file, 'edit_log')).toBe(1);

    expect(core.ok('delete', 'all')).toEqual({ deleted: 2 });
    for (const t of ['record', 'reading', 'reading_image', 'edit_log']) expect(count(file, t), t).toBe(0);
    expect(count(file, 'run')).toBe(2);
    expect(count(file, 'group_snapshot')).toBe(2);
    expect(core.fail('delete', { groupId: 1 })).toEqual({ kind: 'invalidArgument' });
  });
});

describe('UT-1903 search の列は文字列・共通の列・items の値を NFKC と小文字でつないで作り、直しで作り直す', () => {
  it('保存と直し', () => {
    const { core, file } = opened();
    const p = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['ＡＢＣ'], 'x', { items: { maker: 'Ｘ社', rating: '200V' } });
    core.ok('commit', commitInput([p.cluster], p.crops, [ROOM]));
    const id = recordIds(file)[0]!;
    expect(sql(file, 'SELECT search FROM record')[0]).toEqual({ search: ['abc', 'x社', '200v'].join('\u001f') });
    core.ok('update', { id, expectedUpdatedAt: detail(core, id).updatedAt, change: { op: 'edit', text: 'def' } });
    expect(sql(file, 'SELECT search FROM record')[0]).toEqual({ search: ['def', 'x社', '200v'].join('\u001f') });
  });
});

describe('UT-1904 保存の後にファイルが 1 GiB を超えれば sizeWarning を立てる', () => {
  it.each([
    [1024 ** 3, false],
    [1024 ** 3 + 1, true],
  ])('%d バイト', (bytes, warn) => {
    const { core } = opened({ fileBytes: () => bytes });
    const p = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['A'], 'x');
    expect(core.ok('commit', commitInput([p.cluster], p.crops, [ROOM]))).toMatchObject({ sizeWarning: warn });
  });
});

describe('UT-1905 SQLite の失敗は理由のコードだけに写し、文言とパスを返さない', () => {
  it.each([
    ['SQLITE_FULL', { errcode: 13 }, 'dbFull'],
    ['SQLITE_IOERR', { errcode: 778 }, 'dbWrite'],
    ['SQLITE_CORRUPT', { errcode: 11 }, 'dbCorrupt'],
    ['その他', {}, 'dbWrite'],
  ] as const)('%s', (_name, extra, reason) => {
    const { core, file } = opened({
      beforeWrite: (s) => {
        if (s === 'record') throw Object.assign(new Error(`database or disk is full: ${file}`), { code: 'ERR_SQLITE_ERROR', errstr: 'secret', ...extra });
      },
    });
    const p = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['A'], 'x');
    const r = core.raw('commit', commitInput([p.cluster], p.crops, [ROOM])).reply;
    expect(r).toEqual({ id: expect.any(Number), ok: false, kind: 'storage', reason });
    expect(JSON.stringify(r)).not.toContain(file);
    expect(JSON.stringify(r)).not.toMatch(/full|secret|ERR_/);
  });

  it('reasonOfError は errcode の下位 8 ビットで見る', () => {
    expect(reasonOfError({ errcode: 26 })).toBe('dbCorrupt');
    expect(reasonOfError({ errcode: 13 | (1 << 8) })).toBe('dbFull');
    expect(reasonOfError(null)).toBe('dbWrite');
    expect(reasonOfError('x')).toBe('dbWrite');
  });
});

describe('UT-W1045 plate-db-core.ts の分岐', () => {
  it('知らない op・開いていないサイト・id の無い通知', () => {
    const core = new Core();
    expect(core.fail('nope')).toEqual({ kind: 'invalidArgument' });
    expect(core.fail('query', { filter: ALL_FILTER, sort: 'updated', offset: 0, limit: 10 })).toEqual({ kind: 'aborted' });
    expect(core.ok('stats')).toBeNull();
    expect(core.ok('close')).toBeNull();
    expect(core.ok('dropInstance', { instanceId: 'x' })).toEqual({ closed: false });
    expect(core.fail('dropInstance', null)).toEqual({ kind: 'invalidArgument' });
    const replies: unknown[] = [];
    for (const m of [null, 'x', { op: 'stats' }, { id: '1', op: 'stats' }]) handleDbMessage(core.state, m, (r) => replies.push(r));
    expect(replies).toEqual([]);
  });

  it('同じ (group_id, rev) の写しの 2 回目・空のまとめの列・知らない写し・読みの多すぎるまとめ', () => {
    const { core, file } = opened();
    expect(core.ok('commit', commitInput([], {}, [ROOM]))).toEqual({ newRecords: 0, mergedRecords: 0, excludedHits: 0, sizeWarning: false });
    expect(core.ok('commit', commitInput([], {}, [ROOM]))).toMatchObject({ newRecords: 0 });
    expect(count(file, 'group_snapshot')).toBe(1);
    expect(count(file, 'run')).toBe(2);
    const p = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['A'], 'x', { rev: 9 });
    expect(core.fail('commit', commitInput([p.cluster], p.crops, [ROOM]))).toEqual({ kind: 'invalidArgument' });
    const q = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['A', 'B', 'C', 'D', 'E'], 'y');
    expect(core.fail('commit', commitInput([q.cluster], q.crops, [ROOM]))).toEqual({ kind: 'invalidArgument' });
    expect(core.fail('commit', commitInput([q.cluster], {}, [ROOM]))).toEqual({ kind: 'invalidArgument' });
    expect(core.fail('commit', null)).toEqual({ kind: 'invalidArgument' });
    expect(core.ok('stats')).toMatchObject({ schema: 1, records: 0, readings: 0, images: 0, commits: 2 });
  });

  it('ROLLBACK の失敗(トランザクションが既に無い)でも理由だけを返す', () => {
    const holder: { core: Core | null } = { core: null };
    const { core } = opened({
      beforeWrite: (s) => {
        if (s !== 'run') return;
        holder.core!.state.db!.exec('ROLLBACK');
        throw new Error('x');
      },
    });
    holder.core = core;
    expect(core.fail('commit', commitInput([], {}, [ROOM]))).toEqual({ kind: 'storage', reason: 'dbWrite' });
  });

  it('failNextDbWrite は次の書き込みのトランザクションだけを失敗させる', () => {
    const { core } = opened();
    seed(core, ['A']);
    expect(core.fail('failNextDbWrite', { reason: 'x' })).toEqual({ kind: 'invalidArgument' });
    core.ok('failNextDbWrite', { reason: 'dbFull' });
    expect(core.fail('commit', commitInput([], {}, [ROOM]))).toEqual({ kind: 'storage', reason: 'dbFull' });
    expect(core.ok('commit', commitInput([], {}, [ROOM]))).toMatchObject({ newRecords: 0 });
    core.ok('failNextDbWrite', { reason: 'dbWrite' });
    expect(core.fail('delete', 'all')).toEqual({ kind: 'storage', reason: 'dbWrite' });
  });

  it('画像・get・update の分岐', () => {
    const { core, file } = opened();
    seed(core, ['A']);
    const id = recordIds(file)[0]!;
    const d0 = detail(core, id);
    const rid = d0.readings[0]!.id;
    const jpeg = core.ok<Uint8Array>('image', { readingId: rid, kind: 'context' });
    expect([...jpeg]).toEqual([0xff, 0xd8, 2, 0, 0xff, 0xd9]);
    expect(core.fail('image', { readingId: rid, kind: 'other' })).toEqual({ kind: 'invalidArgument' });
    expect(core.fail('image', { readingId: 'none', kind: 'crop' })).toEqual({ kind: 'notFound' });
    expect(core.fail('get', { id: 'none' })).toEqual({ kind: 'notFound' });
    expect(core.fail('get', {})).toEqual({ kind: 'invalidArgument' });
    expect(core.fail('query', { filter: null })).toEqual({ kind: 'invalidArgument' });
    expect(core.fail('exportRows', { target: 3 })).toEqual({ kind: 'invalidArgument' });
    expect(core.fail('update', { id })).toEqual({ kind: 'invalidArgument' });
    expect(core.fail('update', { id: 'none', expectedUpdatedAt: 'x', change: { op: 'confirm' } })).toEqual({ kind: 'notFound' });
    expect(core.fail('update', { id, expectedUpdatedAt: d0.updatedAt, change: { op: 'other' } })).toEqual({ kind: 'invalidArgument' });
    // グループの付け替えは写しのあるグループだけ。
    expect(core.fail('update', { id, expectedUpdatedAt: d0.updatedAt, change: { op: 'edit', groupId: 'pipe-marker' } })).toEqual({ kind: 'invalidArgument' });
    seed(core, ['F'], FLOOR);
    const d1 = core.ok<RecordDetail>('update', { id, expectedUpdatedAt: d0.updatedAt, change: { op: 'edit', groupId: 'floor-sign', direction: 'both' } });
    expect(d1).toMatchObject({ groupId: 'floor-sign', color: 5, snapshot: { groupId: 'floor-sign' }, direction: { class: 'both', vector: null }, text: 'A' });
    expect(d1.edits.map((e) => e.field).sort()).toEqual(['direction', 'groupId']);
    // 同じ値の直しは記録を足さない。
    const d2 = core.ok<RecordDetail>('update', { id, expectedUpdatedAt: d1.updatedAt, change: { op: 'edit', text: 'A', groupId: 'floor-sign', direction: 'both' } });
    expect(d2.edits).toHaveLength(2);
    const d3 = core.ok<RecordDetail>('update', { id, expectedUpdatedAt: d2.updatedAt, change: { op: 'edit', direction: 'one' } });
    expect(d3.direction.class).toBe('one');
  });

  it('読めない記録は近いパノラマを残し、円筒の大きさは軸の長さと弧の長さ', () => {
    const { core, file } = opened();
    const shape = { kind: 'cylinder' as const, center: [0.5, 0.5, 1.5] as [number, number, number], n: [0, -1, 0] as [number, number, number], axis: [0, 0, 1] as [number, number, number], axisPoint: [0.5, 0.55, 0] as [number, number, number], radius: 0.05, tRange: [1.4, 1.6] as [number, number], phiRange: [-0.5, 0.5] as [number, number], fitted: true };
    const c = cluster('room-sign', [0.5, 0.5, 1.5], [], { shape });
    core.ok('commit', commitInput([c], {}, [ROOM]));
    const id = recordIds(file)[0]!;
    const d = detail(core, id);
    expect(d).toMatchObject({ confidence: 'unreadable', nearPanos: [{ imageId: 7, distance: 2.5 }], representativeId: null, text: '', readings: [] });
    expect(d.width).toBeCloseTo(0.2);
    expect(d.height).toBeCloseTo(0.05);
  });

  it('開き直しと、別のサイトを開くと前の接続を閉じる', () => {
    const { core, d, file } = opened();
    seed(core, ['A']);
    expect(core.open(d).reply).toMatchObject({ ok: true, value: { exists: true } });
    expect(core.open(d, { siteId: 43 }).reply).toMatchObject({ ok: true, value: { exists: false } });
    expect(core.state.db).toBeNull();
    expect(count(file, 'record')).toBe(1);
  });

  it('読みを切ると外した読みと画像を消す(確認済みの 4 つに良さの高い 2 つ)', () => {
    const { core, file } = opened();
    const shape = plane([0.5, 0.5, 1.5]);
    const rs = ['A', 'A', 'A', 'A'].map((t, i) => reading(`q${i}`, t));
    const c0 = cluster('room-sign', [0.5, 0.5, 1.5], rs, { shape, representative: 'q3' });
    core.ok('commit', commitInput([c0], { q0: crop(1, 0.5, shape), q1: crop(2, 0.4, shape), q2: crop(3, 0.3, shape), q3: crop(4, 0.1, shape) }, [ROOM]));
    const id = recordIds(file)[0]!;
    core.ok('update', { id, expectedUpdatedAt: detail(core, id).updatedAt, change: { op: 'confirm' } });
    const hit = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['A', 'A'], 'h', { qualities: [0.9, 0.8], imageBase: 50 });
    expect(core.ok('commit', commitInput([hit.cluster], hit.crops, [ROOM]))).toMatchObject({ mergedRecords: 1 });
    expect(sql<{ quality: number }>(file, 'SELECT quality FROM reading WHERE record_id = ? ORDER BY quality DESC', id).map((r) => r.quality)).toEqual([0.9, 0.8, 0.5, 0.1]);
    expect(count(file, 'reading_image')).toBe(8);
    expect(detail(core, id).review).toBe('confirmed');
  });

  it('思わぬ失敗: 知らない並び・DDL の失敗・写しの失敗・開けないパス', () => {
    const { core, d, file } = opened();
    const seeded = opened();
    seed(seeded.core, ['A']);
    expect(seeded.core.fail('query', { filter: ALL_FILTER, sort: 'bad', offset: 0, limit: 10 })).toEqual({ kind: 'storage', reason: 'dbWrite' });
    expect(core.ok('stats')).toBeNull();
    const bad = new Core({ schema: { version: 1, ddl: ['CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT', 'NOT SQL'], migrations: [] } });
    bad.open(d);
    expect(bad.fail('commit', commitInput([], {}, [ROOM]))).toEqual({ kind: 'storage', reason: 'dbWrite' });
    expect(existsSync(file) && sql(file, `SELECT name FROM sqlite_master WHERE type = 'table'`)).toEqual([]);

    const d2 = tmp();
    const v1 = new Core();
    v1.open(d2);
    seed(v1, ['A']);
    v1.ok('close');
    mkdirSync(`${dbFile(d2)}.v1.bak`);
    const v2 = new Core({ schema: { version: 2, ddl: SCHEMA_V1, migrations: [{ from: 1, statements: ['ALTER TABLE record ADD COLUMN extra TEXT'] }] } });
    expect(v2.open(d2).reply).toMatchObject({ ok: false, reason: 'dbWrite' });

    const d3 = tmp();
    mkdirSync(dbFile(d3), { recursive: true });
    const dir = new Core();
    expect(dir.open(d3).reply).toMatchObject({ ok: false, kind: 'storage' });
  });
});

