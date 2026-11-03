// main/plates/plate-groups.ts(詳細設計 §16.3)。groups.json の読み書き・保存と rev・削除・戻し・実行中の拒否・書き出し・読み込みの 2 回。
// userData は os.tmpdir() の下の mkdtemp。OS のダイアログはパスを返す偽の関数。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GROUPS } from '../../../src/main/plates/default-groups.ts';
import { IMPORT_TTL_MS, PlateGroups, nextFreeId } from '../../../src/main/plates/plate-groups.ts';
import type { GroupDef } from '../../../src/shared/plate-group.ts';

let dir: string;
let now: number;
let uuidN: number;

const groupsPath = (): string => join(dir, 'plates', 'groups.json');
const brokenPath = (): string => join(dir, 'plates', 'groups.json.broken');

const make = (opts: { writeJson?: (p: string, v: unknown) => void } = {}): PlateGroups =>
  new PlateGroups({
    userData: dir,
    now: () => now,
    randomUUID: () => `00000000-0000-4000-8000-${String(++uuidN).padStart(12, '0')}`,
    ...opts,
  });

/** 利用者のグループ(rev と builtin を除いた形も作れる)。 */
const userGroup = (id: string, over: Partial<GroupDef> = {}): GroupDef => ({
  id,
  rev: 1,
  builtin: false,
  enabled: true,
  name: `グループ ${id}`,
  color: 6,
  detect: { prompt: `Find ${id}.`, samWord: 'label' },
  place: [{ facing: 'any', toleranceDeg: 90, floorHeight: null, ceilingMax: null, cylinder: 'any', radius: null, wall: 'any', size: null }],
  items: [{ key: 'text', name: '文', column: null }],
  hint: { text: '', script: 'mixed', vertical: false },
  direction: 'none',
  ...over,
});

const strip = (g: GroupDef): Omit<GroupDef, 'rev' | 'builtin'> => {
  const { rev: _r, builtin: _b, ...rest } = g;
  return rest;
};

const writeFile = (groups: unknown[], version = 1): void => {
  mkdirSync(join(dir, 'plates'), { recursive: true });
  writeFileSync(groupsPath(), JSON.stringify({ version, groups }));
};

const fileGroups = (): GroupDef[] => (JSON.parse(readFileSync(groupsPath(), 'utf8')) as { groups: GroupDef[] }).groups;

/** 読み込みのファイルを書いて、そのパスを返す偽のダイアログ。 */
const importFile = (body: unknown, name = 'in.json'): (() => Promise<string>) => {
  const p = join(dir, name);
  writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body));
  return () => Promise.resolve(p);
};

const exportDoc = (groups: unknown[], over: Record<string, unknown> = {}): Record<string, unknown> => ({ format: 'sv-plate-groups', version: 1, exportedAt: '2026-11-03T00:00:00.000Z', groups, ...over });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sv-plate-groups-'));
  now = Date.UTC(2026, 10, 3, 0, 0, 0);
  uuidN = 0;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('UT-1804 groups.json の読み', () => {
  it('a. ファイルが無ければ初めの 5 つで loadFailed 偽', () => {
    const { groups, loadFailed } = make().list();
    expect(groups).toEqual(DEFAULT_GROUPS);
    expect(loadFailed).toBe(false);
    expect(existsSync(groupsPath())).toBe(false);
  });
  it('b. JSON として読めないファイルは退避して初めの 5 つ、loadFailed 真', () => {
    mkdirSync(join(dir, 'plates'), { recursive: true });
    writeFileSync(groupsPath(), '{broken');
    const { groups, loadFailed } = make().list();
    expect(groups).toEqual(DEFAULT_GROUPS);
    expect(loadFailed).toBe(true);
    expect(readFileSync(brokenPath(), 'utf8')).toBe('{broken');
    expect(existsSync(groupsPath())).toBe(false);
  });
  it('c. version 2 のファイルも退避する(前の退避は 1 世代で上書き)', () => {
    writeFile([userGroup('g1')], 2);
    writeFileSync(brokenPath(), 'old');
    const { groups, loadFailed } = make().list();
    expect(groups).toEqual(DEFAULT_GROUPS);
    expect(loadFailed).toBe(true);
    expect(JSON.parse(readFileSync(brokenPath(), 'utf8'))).toMatchObject({ version: 2 });
  });
  it('d. room-sign が無ければ初めの定義で足し、利用者のグループを残す', () => {
    const others = DEFAULT_GROUPS.filter((g) => g.id !== 'room-sign');
    writeFile([...others, userGroup('g1')]);
    const { groups, loadFailed } = make().list();
    expect(loadFailed).toBe(false);
    expect(groups.map((g) => g.id).sort()).toEqual([...DEFAULT_GROUPS.map((g) => g.id), 'g1'].sort());
    expect(groups.find((g) => g.id === 'room-sign')).toEqual(DEFAULT_GROUPS.find((g) => g.id === 'room-sign'));
    expect(groups.find((g) => g.id === 'g1')).toEqual(userGroup('g1'));
  });
  it('e. builtin はファイルの値を信じず ID で決まる', () => {
    writeFile([{ ...userGroup('g1'), builtin: true }, ...DEFAULT_GROUPS.map((g) => ({ ...g, builtin: false }))]);
    const { groups } = make().list();
    expect(groups.find((g) => g.id === 'g1')!.builtin).toBe(false);
    for (const id of ['equipment-nameplate', 'room-sign', 'floor-sign', 'ceiling-sign', 'pipe-marker']) expect(groups.find((g) => g.id === id)!.builtin).toBe(true);
  });
});

describe('UT-1805 save', () => {
  it('a. rev 3 の既存を rev 99・builtin 真の引数で保存すると rev 4・builtin 偽', () => {
    writeFile([...DEFAULT_GROUPS, userGroup('g1', { rev: 3 })]);
    const pg = make();
    expect(pg.save({ ...userGroup('g1', { name: '新しい名前' }), rev: 99, builtin: true })).toEqual({ ok: true, value: { rev: 4 } });
    expect(pg.get('g1')).toMatchObject({ rev: 4, builtin: false, name: '新しい名前' });
  });
  it('b. 新しい ID は rev 1', () => {
    const pg = make();
    expect(pg.save(userGroup('g2', { rev: 7 }))).toEqual({ ok: true, value: { rev: 1 } });
  });
  it('c. 64 個のときの新しい ID は tooMany で何も変えない', () => {
    writeFile([...DEFAULT_GROUPS, ...Array.from({ length: 59 }, (_, i) => userGroup(`u${i}`))]);
    const pg = make();
    expect(pg.list().groups).toHaveLength(64);
    const before = readFileSync(groupsPath(), 'utf8');
    expect(pg.save(userGroup('g-new'))).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'tooMany' } });
    expect(pg.list().groups).toHaveLength(64);
    expect(readFileSync(groupsPath(), 'utf8')).toBe(before);
    // 既存の ID の保存は 64 個でも通る。
    expect(pg.save(userGroup('u0')).ok).toBe(true);
  });
  it('d. 保存の後にファイルを読み直すと保存した値と一致する', () => {
    const pg = make();
    pg.save(userGroup('g3', { color: 9 }));
    const again = make().list().groups;
    expect(again).toEqual(pg.list().groups);
    expect(again.find((g) => g.id === 'g3')).toEqual({ ...userGroup('g3', { color: 9 }), rev: 1 });
  });
  it('parseGroup を通らない定義は invalidArgument と欄の名前', () => {
    expect(make().save({ ...userGroup('g4'), color: 12 })).toEqual({ ok: false, error: { kind: 'invalidArgument', key: 'color' } });
  });
});

describe('UT-1806 remove・reset', () => {
  it('a. floor-sign の削除は invalidArgument で何も変えない', () => {
    const pg = make();
    expect(pg.remove('floor-sign')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(pg.get('floor-sign')).not.toBeNull();
    expect(existsSync(groupsPath())).toBe(false);
  });
  it('b. 利用者のグループは消える', () => {
    const pg = make();
    pg.save(userGroup('g1'));
    expect(pg.remove('g1')).toEqual({ ok: true, value: null });
    expect(pg.get('g1')).toBeNull();
    expect(fileGroups().some((g) => g.id === 'g1')).toBe(false);
  });
  it('c. 名前と条件を変えて無効にした rev 5 の pipe-marker を戻すと初めの定義・rev 6・有効', () => {
    const def = DEFAULT_GROUPS.find((g) => g.id === 'pipe-marker')!;
    writeFile([...DEFAULT_GROUPS.filter((g) => g.id !== 'pipe-marker'), { ...def, rev: 5, enabled: false, name: '配管', place: [{ ...def.place[0]!, radius: [2, 10] }] }]);
    const pg = make();
    expect(pg.reset('pipe-marker')).toEqual({ ok: true, value: { rev: 6 } });
    expect(pg.get('pipe-marker')).toEqual({ ...def, rev: 6, enabled: true });
  });
  it('d. 利用者のグループの戻しは invalidArgument で何も変えない', () => {
    const pg = make();
    pg.save(userGroup('g1'));
    const before = readFileSync(groupsPath(), 'utf8');
    expect(pg.reset('g1')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(groupsPath(), 'utf8')).toBe(before);
  });
  it('在らない ID の削除と、ID の形でない値', () => {
    const pg = make();
    expect(pg.remove('nope')).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(pg.remove('Bad')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(pg.remove(3)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(pg.reset(3)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  });
});

describe('UT-1807 実行の間の保存・削除・戻しの拒否', () => {
  it('写しに含まれるグループは busy、写しに無い g2 は通り、外した後は通る', () => {
    const pg = make();
    pg.save(userGroup('g1'));
    // plates:prepare で room-sign と g1 の写しを取った。
    pg.lock(['room-sign', 'g1']);
    expect(pg.save(DEFAULT_GROUPS.find((g) => g.id === 'room-sign'))).toEqual({ ok: false, error: { kind: 'busy' } });
    expect(pg.remove('g1')).toEqual({ ok: false, error: { kind: 'busy' } });
    expect(pg.reset('room-sign')).toEqual({ ok: false, error: { kind: 'busy' } });
    expect(pg.save(userGroup('g2')).ok).toBe(true);
    // 実行の取り消し。
    pg.unlock();
    expect(pg.save(DEFAULT_GROUPS.find((g) => g.id === 'room-sign'))).toEqual({ ok: true, value: { rev: 2 } });
  });
});

describe('UT-1808 書き出し', () => {
  const pick = (name: string): ((d: string) => Promise<string>) => () => Promise.resolve(join(dir, name));
  it('a. ID の列は形の版と日時と rev・builtin を除いた 2 つの定義を BOM なしで書く', async () => {
    const pg = make();
    pg.save(userGroup('g1'));
    expect(await pg.exportTo(['room-sign', 'g1'], pick('out.json'))).toEqual({ ok: true, value: { written: 2 } });
    const raw = readFileSync(join(dir, 'out.json'));
    expect(raw[0]).toBe(0x7b);
    const doc = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    expect(doc).toEqual({
      format: 'sv-plate-groups',
      version: 1,
      exportedAt: '2026-11-03T00:00:00.000Z',
      groups: [strip(DEFAULT_GROUPS.find((g) => g.id === 'room-sign')!), strip(userGroup('g1'))],
    });
    for (const g of doc['groups'] as Record<string, unknown>[]) {
      expect('rev' in g).toBe(false);
      expect('builtin' in g).toBe(false);
    }
  });
  it('b. null は全部', async () => {
    const pg = make();
    pg.save(userGroup('g1'));
    expect(await pg.exportTo(null, pick('all.json'))).toEqual({ ok: true, value: { written: 6 } });
    expect((JSON.parse(readFileSync(join(dir, 'all.json'), 'utf8')) as { groups: unknown[] }).groups).toHaveLength(6);
  });
  it('c. 在らない ID を含む列は invalidArgument', async () => {
    let asked = false;
    const r = await make().exportTo(['room-sign', 'nope'], () => {
      asked = true;
      return Promise.resolve(join(dir, 'x.json'));
    });
    expect(r).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(asked).toBe(false);
  });
  it('d. ダイアログを取りやめると aborted でファイルを書かない', async () => {
    expect(await make().exportTo(null, () => Promise.resolve(null))).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(existsSync(join(dir, 'plates'))).toBe(false);
  });
  it('ID の列の形(空・重なり・配列でない)と書き込みの失敗', async () => {
    const pg = make();
    expect(await pg.exportTo([], pick('x.json'))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await pg.exportTo(['room-sign', 'room-sign'], pick('x.json'))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await pg.exportTo('room-sign', pick('x.json'))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await pg.exportTo(null, () => Promise.resolve(join(dir, 'no-such-dir', 'x.json')))).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
  });
});

describe('UT-1809 読み込みの 1 回目の確かめ', () => {
  /** 大きさを n バイトにそろえた書き出しのファイル(hint.text の空白で埋める)。 */
  const sized = (n: number): string => {
    const doc = exportDoc([strip(userGroup('g1', { hint: { text: '', script: 'mixed', vertical: false } }))]);
    const base = JSON.stringify(doc);
    return `${base}${' '.repeat(n - Buffer.byteLength(base))}`;
  };
  const expectUnchanged = async (pick: () => Promise<string>, error: Record<string, unknown>): Promise<void> => {
    const pg = make();
    pg.save(userGroup('keep'));
    const before = readFileSync(groupsPath(), 'utf8');
    expect(await pg.importBegin(pick)).toEqual({ ok: false, error });
    expect(readFileSync(groupsPath(), 'utf8')).toBe(before);
    expect(pg.importFinish('00000000-0000-4000-8000-000000000001', {})).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'importExpired' } });
  };
  it('a. 256 KiB は通り、+1 バイトは中身を読まずに importTooLarge', async () => {
    expect((await make().importBegin(importFile(sized(256 * 1024)))).ok).toBe(true);
    // 中身は JSON として読めないが、大きさで先に拒むので importFormat にならない。
    await expectUnchanged(importFile(`{${' '.repeat(256 * 1024)}`), { kind: 'invalidArgument', reason: 'importTooLarge' });
  });
  it('b. format が違えば importFormat', async () => {
    await expectUnchanged(importFile(exportDoc([], { format: 'other' })), { kind: 'invalidArgument', reason: 'importFormat' });
  });
  it('c. version 2 は importVersion', async () => {
    await expectUnchanged(importFile(exportDoc([], { version: 2 })), { kind: 'invalidArgument', reason: 'importVersion' });
  });
  it('d. 32 個は通り、33 個は importTooMany', async () => {
    const list = (n: number): unknown[] => Array.from({ length: n }, (_, i) => strip(userGroup(`i${i}`)));
    expect((await make().importBegin(importFile(exportDoc(list(32))))).ok).toBe(true);
    await expectUnchanged(importFile(exportDoc(list(33))), { kind: 'invalidArgument', reason: 'importTooMany' });
  });
  it('e. 3 番目の定義の color が 12 なら importInvalid と 3 番目とキーの名前', async () => {
    const list = [strip(userGroup('i1')), strip(userGroup('i2')), { ...strip(userGroup('i3')), color: 12 }];
    await expectUnchanged(importFile(exportDoc(list)), { kind: 'invalidArgument', reason: 'importInvalid', index: 3, key: 'color' });
  });
  it('f. ファイルの中で ID が重なれば importDuplicateId', async () => {
    await expectUnchanged(importFile(exportDoc([strip(userGroup('i1')), strip(userGroup('i1'))])), { kind: 'invalidArgument', reason: 'importDuplicateId', index: 2, key: 'id' });
  });
  it('g. JSON として読めなければ importFormat', async () => {
    await expectUnchanged(importFile('{not json'), { kind: 'invalidArgument', reason: 'importFormat' });
  });
  it('取りやめは aborted、groups が配列でない・ファイルが無いは importFormat', async () => {
    const pg = make();
    expect(await pg.importBegin(() => Promise.resolve(null))).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await pg.importBegin(importFile(exportDoc([], { groups: {} })))).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'importFormat' } });
    expect(await pg.importBegin(() => Promise.resolve(join(dir, 'missing.json')))).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'importFormat' } });
    expect(await pg.importBegin(importFile('[1]'))).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'importFormat' } });
  });
});

describe('UT-1810 読み込みの token と控えの寿命', () => {
  const fileOf = (): (() => Promise<string>) => importFile(exportDoc([strip(DEFAULT_GROUPS.find((g) => g.id === 'room-sign')!), strip(userGroup('g9'))]));
  it('1 回目は UUID の token・2 つの {id, name}・duplicates [room-sign]、すぐの 2 回目は通る', async () => {
    const pg = make();
    const r = await pg.importBegin(fileOf());
    expect(r).toEqual({
      ok: true,
      value: {
        token: '00000000-0000-4000-8000-000000000001',
        groups: [{ id: 'room-sign', name: DEFAULT_GROUPS.find((g) => g.id === 'room-sign')!.name }, { id: 'g9', name: 'グループ g9' }],
        duplicates: ['room-sign'],
      },
    });
    expect(pg.importFinish('00000000-0000-4000-8000-000000000001', { 'room-sign': 'add' })).toEqual({ ok: true, value: { added: 2, replaced: 0 } });
  });
  it('b. 9 分 59 秒は通り、10 分は importExpired で何も変えない', async () => {
    const pg = make();
    const start = now;
    const t1 = await pg.importBegin(fileOf());
    now = start + IMPORT_TTL_MS - 1000;
    expect(pg.importFinish(t1.ok ? t1.value.token : '', { 'room-sign': 'replace' }).ok).toBe(true);
    pg.remove('g9');
    now = start;
    const t2 = await pg.importBegin(fileOf());
    now = start + IMPORT_TTL_MS;
    const before = pg.list().groups;
    expect(pg.importFinish(t2.ok ? t2.value.token : '', { 'room-sign': 'replace' })).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'importExpired' } });
    expect(pg.list().groups).toEqual(before);
    // 期限切れの控えは捨てたので、同じ token でもう一度送っても通らない。
    now = start;
    expect(pg.importFinish(t2.ok ? t2.value.token : '', { 'room-sign': 'replace' })).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'importExpired' } });
  });
  it('c. 1 回目をもう一度行うと前の token は importExpired', async () => {
    const pg = make();
    const t1 = await pg.importBegin(fileOf());
    const t2 = await pg.importBegin(fileOf());
    expect(t1.ok && t2.ok && t1.value.token !== t2.value.token).toBe(true);
    expect(pg.importFinish(t1.ok ? t1.value.token : '', { 'room-sign': 'add' })).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'importExpired' } });
    expect(pg.get('g9')).toBeNull();
    expect(pg.importFinish(t2.ok ? t2.value.token : '', { 'room-sign': 'add' }).ok).toBe(true);
  });
  it('token が文字列でない・通った後の 2 回目', async () => {
    const pg = make();
    const t = await pg.importBegin(fileOf());
    expect(pg.importFinish(1, {})).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'importExpired' } });
    expect(pg.importFinish(t.ok ? t.value.token : '', { 'room-sign': 'add' }).ok).toBe(true);
    expect(pg.importFinish(t.ok ? t.value.token : '', { 'room-sign': 'add' })).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'importExpired' } });
  });
});

describe('UT-1811 読み込みの 2 回目の置き換えと別に加える', () => {
  const longId = 'a'.repeat(32);
  it('room-sign は置き換え、g1 は g1-3、32 字の ID は 30 字 + -2、g5 はそのまま', async () => {
    const roomSign = DEFAULT_GROUPS.find((g) => g.id === 'room-sign')!;
    writeFile([...DEFAULT_GROUPS.filter((g) => g.id !== 'room-sign'), { ...roomSign, rev: 3 }, userGroup('g1'), userGroup('g1-2'), userGroup(longId)]);
    const pg = make();
    const newRoom = { ...strip(roomSign), name: '部屋の札', color: 8 };
    const t = await pg.importBegin(importFile(exportDoc([newRoom, strip(userGroup('g1', { color: 1 })), strip(userGroup(longId, { color: 2 })), strip(userGroup('g5'))])));
    expect(t.ok && t.value.duplicates).toEqual(['room-sign', 'g1', longId]);
    const r = pg.importFinish(t.ok ? t.value.token : '', { 'room-sign': 'replace', g1: 'add', [longId]: 'add' });
    expect(r).toEqual({ ok: true, value: { added: 3, replaced: 1 } });
    expect(pg.get('room-sign')).toEqual({ ...newRoom, rev: 4, builtin: true });
    expect(pg.get('g1-3')).toEqual({ ...userGroup('g1', { color: 1 }), id: 'g1-3' });
    expect(pg.get(`${'a'.repeat(30)}-2`)).toEqual({ ...userGroup(longId, { color: 2 }), id: `${'a'.repeat(30)}-2` });
    expect(pg.get('g5')).toEqual(userGroup('g5'));
    // 元の g1 と a…a は残る。
    expect(pg.get('g1')).toEqual(userGroup('g1'));
    expect(pg.get(longId)).toEqual(userGroup(longId));
    expect(make().list().groups).toEqual(pg.list().groups);
  });
  it('合わせて 65 個になるなら tooMany で何も変えない', async () => {
    writeFile([...DEFAULT_GROUPS, ...Array.from({ length: 33 }, (_, i) => userGroup(`u${i}`))]);
    const pg = make();
    const t = await pg.importBegin(importFile(exportDoc(Array.from({ length: 27 }, (_, i) => strip(userGroup(`n${i}`))))));
    const before = readFileSync(groupsPath(), 'utf8');
    expect(pg.importFinish(t.ok ? t.value.token : '', {})).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'tooMany' } });
    expect(readFileSync(groupsPath(), 'utf8')).toBe(before);
    expect(pg.list().groups).toHaveLength(38);
  });
});

describe('UT-W1001 plate-groups.ts の分岐', () => {
  it('書き込みの失敗は storage の dbWrite でメモリの定義を変えない', () => {
    const pg = make({
      writeJson: () => {
        throw new Error('disk');
      },
    });
    expect(pg.save(userGroup('g1'))).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
    expect(pg.get('g1')).toBeNull();
    expect(pg.reset('room-sign')).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
    expect(pg.get('room-sign')!.rev).toBe(1);
  });
  it('削除と読み込みの 2 回目の書き込みの失敗もメモリを変えない', async () => {
    let fail = false;
    const pg = make({
      writeJson: (p, v) => {
        if (fail) throw new Error('disk');
        writeFileSync(p, JSON.stringify(v));
      },
    });
    pg.save(userGroup('g1'));
    fail = true;
    expect(pg.remove('g1')).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
    expect(pg.get('g1')).not.toBeNull();
    const t = await pg.importBegin(importFile(exportDoc([strip(userGroup('g7'))])));
    expect(pg.importFinish(t.ok ? t.value.token : '', {})).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
    expect(pg.get('g7')).toBeNull();
    // 控えは残るので、書けるようになれば同じ token で通る。
    fail = false;
    expect(pg.importFinish(t.ok ? t.value.token : '', {})).toEqual({ ok: true, value: { added: 1, replaced: 0 } });
  });
  it('退避の rename が失敗しても初めの 5 つで loadFailed 真', () => {
    mkdirSync(join(dir, 'plates'), { recursive: true });
    writeFileSync(groupsPath(), '{broken');
    // 退避先をフォルダにして、消しも rename も通らないようにする。
    mkdirSync(join(brokenPath(), 'sub'), { recursive: true });
    const { groups, loadFailed } = make().list();
    expect(groups).toEqual(DEFAULT_GROUPS);
    expect(loadFailed).toBe(true);
  });
  it('形の違うファイル(groups が配列でない・定義が通らない・ID の重なり・65 個)は壊れとして退避する', () => {
    for (const body of [
      { version: 1, groups: {} },
      { version: 1, groups: [{ ...userGroup('g1'), color: 99 }] },
      { version: 1, groups: [userGroup('g1'), userGroup('g1')] },
      { version: 1, groups: Array.from({ length: 65 }, (_, i) => userGroup(`u${i}`)) },
      [1],
    ]) {
      mkdirSync(join(dir, 'plates'), { recursive: true });
      writeFileSync(groupsPath(), JSON.stringify(body));
      const r = make().list();
      expect(r.loadFailed).toBe(true);
      expect(existsSync(brokenPath())).toBe(true);
      expect(existsSync(groupsPath())).toBe(false);
    }
  });
  it('choices が duplicates と合わなければ invalidArgument', async () => {
    const pg = make();
    pg.save(userGroup('g1'));
    const t = await pg.importBegin(importFile(exportDoc([strip(userGroup('g1')), strip(userGroup('g2'))])));
    const token = t.ok ? t.value.token : '';
    expect(pg.importFinish(token, {})).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(pg.importFinish(token, { g1: 'add', g2: 'add' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(pg.importFinish(token, { g2: 'add' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(pg.importFinish(token, { g1: 'merge' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(pg.importFinish(token, null)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    // 実行の写しに含まれるグループの置き換えは busy、別に加えるは通る。
    pg.lock(['g1']);
    expect(pg.importFinish(token, { g1: 'replace' })).toEqual({ ok: false, error: { kind: 'busy' } });
    expect(pg.importFinish(token, { g1: 'add' })).toEqual({ ok: true, value: { added: 2, replaced: 0 } });
  });
  it('-2 から -9 まで埋まった ID は -10 を使う', () => {
    const used = new Set(['g1', ...Array.from({ length: 8 }, (_, i) => `g1-${i + 2}`)]);
    expect(nextFreeId('g1', used)).toBe('g1-10');
    const long = 'b'.repeat(32);
    const usedLong = new Set(Array.from({ length: 8 }, (_, i) => `${'b'.repeat(30)}-${i + 2}`));
    expect(nextFreeId(long, usedLong)).toBe(`${'b'.repeat(29)}-10`);
  });
  it('時計・UUID・書き込みの既定(Date.now・crypto.randomUUID・writeJsonAtomic)', async () => {
    const pg = new PlateGroups({ userData: dir });
    expect(pg.save(userGroup('g1')).ok).toBe(true);
    expect(fileGroups().some((g) => g.id === 'g1')).toBe(true);
    const r = await pg.importBegin(importFile(exportDoc([strip(userGroup('g2'))])));
    expect(r.ok && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(r.value.token)).toBe(true);
  });
  it('読み込みの BOM 付きのファイルも読める', async () => {
    const pg = make();
    const r = await pg.importBegin(importFile(`﻿${JSON.stringify(exportDoc([strip(userGroup('g8'))]))}`));
    expect(r.ok).toBe(true);
  });
});
