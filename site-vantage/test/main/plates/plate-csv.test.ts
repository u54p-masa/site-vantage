// plate-csv.ts(詳細設計 §16.10)と plate-db-core.ts の exportRows。行の元は実際の SQLite から exportRows で読む。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { CSV_COLUMNS, CsvFileWriter, csvHeader, csvLine, csvNumber, csvString, formatCsv, type CsvFileSystem, type PlateCsvRow } from '../../../src/main/plates/plate-csv.ts';
import type { PlateFilter } from '../../../src/shared/plate-api.ts';
import { ALL_FILTER } from '../../../src/main/plates/plate-query.ts';
import { Core, commitInput, cylinder, dbFile, groupDef, simpleCluster, useTmp } from './plate-fixture.ts';

const tmp = useTmp();

function row(over: Partial<PlateCsvRow> = {}): PlateCsvRow {
  return {
    id: 'id-1',
    groupId: 'room-sign',
    groupName: { ja: '室名札', en: 'Room sign' },
    text: 'ABC',
    normalized: 'ABC',
    columns: { model: 'M-1', product: null, maker: null, location: null, symbol: null, guidance: null },
    items: { model: 'M-1' },
    center: [1.23456, -0.5, 2],
    normal: [0.123456, -1, 0],
    width: 0.2,
    height: 0.1,
    floorHeight: null,
    place: 'wall',
    directionKind: 'none',
    direction: null,
    directionClass: 'absent',
    confidence: 'high',
    review: 'unconfirmed',
    representativeImageId: 12,
    equipmentKey: null,
    poiId: null,
    updatedAt: '2026-11-03T00:00:00.000Z',
    ...over,
  };
}

/** CSV の 1 行を値に分ける(引用の中のカンマ・改行・"" を扱う)。 */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

const col = (name: (typeof CSV_COLUMNS)[number]): number => CSV_COLUMNS.indexOf(name);

describe('UT-1909 CSV は BOM・CRLF・文字列の引用で書き、数値と null の形を決める', () => {
  it('引用符・カンマ・改行・日本語と数値', () => {
    const csv = formatCsv([row({ text: '室 "A", 1\n2 階' })], 'ja')!;
    const bytes = Buffer.from(csv, 'utf8');
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(csv.endsWith('\r\n')).toBe(true);
    const line = csv.slice(csvHeader().length, -2);
    expect(line).toContain('"室 ""A"", 1\n2 階"');
    expect(line.split(',').slice(0, 3)).toEqual(['"id-1"', '"room-sign"', '"室名札"']);
    const v = parseCsvLine(line);
    expect(v).toHaveLength(33);
    expect(v[col('text')]).toBe('室 "A", 1\n2 階');
    expect(v[col('center_x')]).toBe('1.235');
    expect(v[col('center_y')]).toBe('-0.500');
    expect(v[col('normal_x')]).toBe('0.1235');
    expect(v[col('floor_height_m')]).toBe('');
    expect(v[col('representative_image_id')]).toBe('12');
    // 数値と null は囲まない。
    expect(line).toContain(',1.235,-0.500,2.000,0.1235,-1.0000,0.0000,0.200,0.100,,"wall",');
    expect(formatCsv([row()], 'en')).toContain('"Room sign"');
  });
});

describe('UT-1910 式と見なされる先頭の字で始まる文字列の値だけに \' を付け、数値の列には付けない', () => {
  it.each([
    ['=1+1', `"'=1+1"`],
    ['+A', `"'+A"`],
    ['-10℃', `"'-10℃"`],
    ['@SUM(A1)', `"'@SUM(A1)"`],
    ['\tTAB', `"'\tTAB"`],
    ['\rCR', `"'\rCR"`],
    ['A=1', '"A=1"'],
  ])('%j', (text, cell) => {
    const line = csvLine(row({ text, center: [-1.5, 0, 0] }), 'ja')!;
    expect(line).toContain(`,${cell},`);
    expect(parseCsvLine(line.slice(0, -2))[col('center_x')]).toBe('-1.500');
  });
});

describe('UT-1911 CSV の列は決めた見出しの順で、除外した記録を含めず、画面の並びで書く', () => {
  const five = (): Core => {
    const d = tmp();
    const core = new Core();
    core.open(d);
    const texts = ['DELTA', 'ALPHA', 'CHARLIE', 'BRAVO', 'ECHO'];
    const parts = texts.map((t, i) => simpleCluster('room-sign', [i * 5 + 0.5, 0.5, 1.5], [t], `e${i}`, { imageBase: i * 10 }));
    core.ok('commit', commitInput(parts.map((p) => p.cluster), Object.assign({}, ...parts.map((p) => p.crops)), [groupDef('room-sign')]));
    const db = new DatabaseSync(dbFile(d));
    db.exec(`UPDATE record SET state = 'excluded' WHERE text = 'CHARLIE'`);
    db.exec(`UPDATE record SET confidence = 'review' WHERE text IN ('BRAVO', 'ECHO')`);
    db.close();
    return core;
  };
  const exportOf = (core: Core, target: 'all' | PlateFilter, sort: 'updated' | 'text'): PlateCsvRow[] => {
    const r = core.raw('exportRows', { target, sort });
    expect(r.reply).toMatchObject({ ok: true });
    return r.chunks.flat();
  };

  it('見出しは id から updated_at までの 33 列', () => {
    expect(CSV_COLUMNS).toHaveLength(33);
    expect(CSV_COLUMNS[0]).toBe('id');
    expect(CSV_COLUMNS[32]).toBe('updated_at');
    expect(csvHeader()).toBe(`﻿${CSV_COLUMNS.join(',')}\r\n`);
  });

  it('a all は除外でない 4 行', () => {
    const rows = exportOf(five(), 'all', 'text');
    expect(rows.map((r) => r.text)).toEqual(['ALPHA', 'BRAVO', 'DELTA', 'ECHO']);
    const v = parseCsvLine(csvLine(rows[0]!, 'ja')!.slice(0, -2));
    expect(v[col('equipment_key')]).toBe('');
    expect(v[col('poi_id')]).toBe('');
    expect(v[col('representative_image_id')]).toBe('10');
    expect(v[col('group_name')]).toBe('名前-room-sign');
  });

  it('b high の条件で「除外したものを出す」を真にしても除外を含めない', () => {
    const rows = exportOf(five(), { ...ALL_FILTER, confidence: ['high'], includeExcluded: true }, 'text');
    expect(rows.map((r) => r.text)).toEqual(['ALPHA', 'DELTA']);
  });

  it('c 並び text は normalized の順、updated は更新の新しい順', () => {
    const core = five();
    expect(exportOf(core, 'all', 'text').map((r) => r.normalized)).toEqual(['ALPHA', 'BRAVO', 'DELTA', 'ECHO']);
    expect(exportOf(core, 'all', 'updated')).toHaveLength(4);
  });

  it('exportRows は 1,000 行ずつの塊で返す', () => {
    const d = tmp();
    const core = new Core();
    core.open(d);
    const parts = Array.from({ length: 1001 }, (_, i) => simpleCluster('room-sign', [i * 3 + 0.5, 0.5, 1.5], [`T${i}`], `k${i}`, { imageBase: i }));
    core.ok('commit', commitInput(parts.map((p) => p.cluster), Object.assign({}, ...parts.map((p) => p.crops)), [groupDef('room-sign')]));
    const r = core.raw('exportRows', { target: 'all', sort: 'updated' });
    expect(r.chunks.map((c) => c.length)).toEqual([1000, 1]);
    expect(r.reply).toMatchObject({ ok: true, value: { rows: 1001 } });
  });
});

describe('UT-W1047 plate-csv.ts の分岐', () => {
  it('空の文字列・NaN と無限・向きの無い記録・円筒の記録・items が空', () => {
    expect(csvString('')).toBe('""');
    expect(csvString(null)).toBe('');
    expect(csvNumber(Number.NaN, 3)).toBeNull();
    expect(csvNumber(Number.POSITIVE_INFINITY, 3)).toBeNull();
    expect(csvNumber(3, null)).toBe('3');
    expect(csvLine(row({ width: Number.NaN }), 'ja')).toBeNull();
    expect(formatCsv([row({ center: [Number.POSITIVE_INFINITY, 0, 0] })], 'ja')).toBeNull();
    const dir = parseCsvLine(csvLine(row({ directionKind: 'arrow', direction: [0.5, -0.25, 1], directionClass: 'one' }), 'ja')!.slice(0, -2));
    expect(dir.slice(col('direction_x'), col('direction_z') + 1)).toEqual(['0.5000', '-0.2500', '1.0000']);
    const none = parseCsvLine(csvLine(row({ items: {}, text: '', groupName: 'じぶんの名前' }), 'en')!.slice(0, -2));
    expect(none[col('direction_x')]).toBe('');
    expect(none[col('items_json')]).toBe('{}');
    expect(none[col('group_name')]).toBe('じぶんの名前');
  });

  it('円筒の記録の幅と高さ', () => {
    const d = tmp();
    const core = new Core();
    core.open(d);
    const p = simpleCluster('pipe-marker', [0.5, 0.5, 1.5], ['P'], 'p', { shape: cylinder([0.5, 0.5, 1.5]) });
    core.ok('commit', commitInput([p.cluster], p.crops, [groupDef('pipe-marker')]));
    const rows = core.raw('exportRows', { target: 'all', sort: 'updated' }).chunks.flat();
    const v = parseCsvLine(csvLine(rows[0]!, 'ja')!.slice(0, -2));
    expect(v[col('width_m')]).toBe('0.200');
    expect(v[col('height_m')]).toBe('0.050');
  });
});

describe('CsvFileWriter: 一時ファイルに書いて rename する(§16.10)', () => {
  it('書き終わるまで決めたパスに無く、finish で現れる', async () => {
    const d = tmp();
    const target = join(d, 'plates-42-20261103.csv');
    const w = await CsvFileWriter.open(target, 'ja');
    expect(w.ok).toBe(true);
    if (!w.ok) return;
    w.value.write([row({ id: 'a' })]);
    w.value.write([row({ id: 'b' }), row({ id: 'c' })]);
    expect(existsSync(target)).toBe(false);
    expect(await w.value.finish()).toEqual({ ok: true, value: { written: 3 } });
    const text = readFileSync(target, 'utf8');
    expect(text.split('\r\n').filter((l) => l.length > 0)).toHaveLength(4);
    expect(readdirSync(d)).toEqual(['plates-42-20261103.csv']);
  });

  it('有限でない数値の行は書かずに dbWrite で、一時ファイルを消す', async () => {
    const d = tmp();
    const target = join(d, 'x.csv');
    const w = await CsvFileWriter.open(target, 'ja');
    if (!w.ok) throw new Error('open');
    w.value.write([row({ height: Number.NaN })]);
    w.value.write([row()]);
    expect(await w.value.finish()).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
    expect(readdirSync(d)).toEqual([]);
  });

  it('書き込み・rename・open の失敗', async () => {
    const d = tmp();
    const calls: string[] = [];
    let failWrite = 0;
    let failRename = false;
    const fs: CsvFileSystem = {
      open: async (path) => {
        calls.push(`open ${path.endsWith('.tmp')}`);
        if (path.includes('bad')) throw new Error('EACCES');
        return {
          write: (async () => {
            if (--failWrite === 0) throw new Error('ENOSPC');
            return { bytesWritten: 0, buffer: '' };
          }) as never,
          close: async () => undefined,
        };
      },
      rename: async () => {
        if (failRename) throw new Error('EXDEV');
      },
      rm: async () => {
        calls.push('rm');
      },
    };
    expect(await CsvFileWriter.open(join(d, 'bad.csv'), 'ja', fs)).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
    expect(calls).toEqual(['open true', 'rm']);

    failWrite = 3;
    const w = await CsvFileWriter.open(join(d, 'a.csv'), 'ja', fs);
    if (!w.ok) throw new Error('open');
    w.value.write([row()]);
    w.value.write([row()]);
    w.value.write([row()]);
    expect(await w.value.finish()).toMatchObject({ ok: false });

    failWrite = 0;
    failRename = true;
    const w2 = await CsvFileWriter.open(join(d, 'b.csv'), 'ja', fs);
    if (!w2.ok) throw new Error('open');
    expect(w2.value.tempPath.endsWith('.tmp')).toBe(true);
    expect(await w2.value.finish()).toMatchObject({ ok: false });
    await w2.value.abort();
  });
});
