// 計測の書き出しの中身(詳細設計 §13.14.1〜§13.14.3、様式の正は機能設計 §12.14)。期待は手計算で持つ。
import { describe, expect, it } from 'vitest';
import type { MeasureDigits, MeasureKind, MeasurePoint, Measurement } from '../../../src/shared/measure.ts';
import {
  CSV_HEADER,
  aciRgb,
  csvAttrs,
  csvField,
  dxfLabel,
  dxfLayer,
  dxfText,
  exportFileName,
  exportTargets,
  measureCsv,
  measureDxf,
  measurePdfRows,
  measurePdfSwatches,
  nearestAci,
  valueText,
} from '../../../src/renderer/view/measure-export.ts';

const D: MeasureDigits = { length: 3, area: 2, angle: 1 };
const t = (key: string, params?: Readonly<Record<string, unknown>>): string => (params === undefined ? key : `${key}${JSON.stringify(params)}`);

let n = 0;
const m = (kind: MeasureKind, points: MeasurePoint[], over: Partial<Measurement> = {}): Measurement => ({
  id: `m${++n}`,
  kind,
  name: `${kind} 1`,
  visible: true,
  points,
  createdAt: 0,
  ...(kind === 'section' ? { width: 0.5 } : {}),
  ...over,
});

const point = m('point', [[1.5, -2.25, 3]], { name: '=cmd' });
const distance = m('polyline', [[0, 0, 0], [3, 4, 0], [3, 4, 12]], { name: 'a,"b"' });
const height = m('orthogonal', [[0, 0, 0], [3, 4, -12]]);
const area = m('areaFree', [[0, 0, 0], [4, 0, 0], [4, 2, 0], [0, 2, 0]]);
const circle = m('circle', [[1, 0, 0], [0, 1, 0], [-1, 0, 0]]);
const angle = m('angle', [[0, 0, 0], [0, 0, 0], [1, 0, 0]]);
const azimuth = m('azimuth', [[0, 0, 0], [1, 1, 0]]);
const section = m('section', [[0, 0, 0], [10, 0, 0]]);
const hidden = m('polyline', [[0, 0, 0], [1, 0, 0]], { visible: false });

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe('UT-8712 書き出す計測は表示を入れているもの、既定のファイル名は現地時刻', () => {
  it('対象と名前', () => {
    expect(exportTargets([point, hidden, distance]).map((x) => x.id)).toEqual([point.id, distance.id]);
    expect(exportTargets([hidden])).toEqual([]);
    expect(exportFileName(new Date(2026, 0, 2, 3, 4, 5), 'csv')).toBe('measurements_20260102-030405.csv');
    expect(exportFileName(new Date(2026, 10, 22, 23, 59, 9), 'pdf')).toBe('measurements_20261122-235909.pdf');
  });
});

describe('UT-8713 CSV は BOM・CRLF・見出しの後に計測の点ごとに 1 行、数は小数 4 桁', () => {
  it('全種類の行', () => {
    const bytes = measureCsv([point, distance, height, area, circle, angle, azimuth, section]);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = decode(bytes.slice(3));
    expect(text.endsWith('\r\n')).toBe(true);
    const lines = text.split('\r\n').slice(0, -1);
    expect(lines[0]).toBe(CSV_HEADER.join(','));
    expect(lines.slice(1)).toEqual([
      `'=cmd,point,,,1,1.5000,-2.2500,3.0000,#f57c00,,`,
      `"a,""b""",polyline,17.0000,m,1,0.0000,0.0000,0.0000,#f57c00,,`,
      `"a,""b""",polyline,17.0000,m,2,3.0000,4.0000,0.0000,#f57c00,,`,
      `"a,""b""",polyline,17.0000,m,3,3.0000,4.0000,12.0000,#f57c00,,`,
      'orthogonal 1,orthogonal,13.0000,m,1,0.0000,0.0000,0.0000,#f57c00,,',
      'orthogonal 1,orthogonal,13.0000,m,2,3.0000,4.0000,-12.0000,#f57c00,,',
      'areaFree 1,areaFree,8.0000,m2,1,0.0000,0.0000,0.0000,#f57c00,,',
      'areaFree 1,areaFree,8.0000,m2,2,4.0000,0.0000,0.0000,#f57c00,,',
      'areaFree 1,areaFree,8.0000,m2,3,4.0000,2.0000,0.0000,#f57c00,,',
      'areaFree 1,areaFree,8.0000,m2,4,0.0000,2.0000,0.0000,#f57c00,,',
      'circle 1,circle,1.0000,m,1,1.0000,0.0000,0.0000,#f57c00,,',
      'circle 1,circle,1.0000,m,2,0.0000,1.0000,0.0000,#f57c00,,',
      'circle 1,circle,1.0000,m,3,-1.0000,0.0000,0.0000,#f57c00,,',
      'angle 1,angle,,,1,0.0000,0.0000,0.0000,#f57c00,,',
      'angle 1,angle,,,2,0.0000,0.0000,0.0000,#f57c00,,',
      'angle 1,angle,,,3,1.0000,0.0000,0.0000,#f57c00,,',
      'azimuth 1,azimuth,45.0000,deg,1,0.0000,0.0000,0.0000,#f57c00,,',
      'azimuth 1,azimuth,45.0000,deg,2,1.0000,1.0000,0.0000,#f57c00,,',
      'section 1,section,10.0000,m,1,0.0000,0.0000,0.0000,#f57c00,,',
      'section 1,section,10.0000,m,2,10.0000,0.0000,0.0000,#f57c00,,',
    ]);
  });
  it('欄の囲みと数式の印', () => {
    expect(csvField('plain', true)).toBe('plain');
    expect(csvField('-1', false)).toBe('-1');
    for (const s of ['=1', '+1', '-1', '@a', '\tx']) expect(csvField(s, true)).toBe(`'${s}`);
    expect(csvField('a\nb', true)).toBe('"a\nb"');
    expect(csvField('\rb', true)).toBe(`"'\rb"`);
    expect(decode(measureCsv([]).slice(3))).toBe(`${CSV_HEADER.join(',')}\r\n`);
  });
});

/** 組の列へ(コードと値)。 */
const pairs = (bytes: Uint8Array): [string, string][] => {
  const lines = decode(bytes).split('\r\n');
  const out: [string, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([lines[i]!.trim(), lines[i + 1]!]);
  return out;
};
const entities = (p: [string, string][]): string[] => {
  const start = p.findIndex(([c, v], i) => c === '2' && v === 'ENTITIES' && p[i - 1]![1] === 'SECTION');
  return p.slice(start + 1).filter(([c]) => c === '0').map(([, v]) => v);
};

describe('UT-8714 DXF は R12 の ASCII で、種類ごとの画層に図形と名前・値の文字を置く', () => {
  it('ヘッダ・画層・終わり', () => {
    const bytes = measureDxf([distance, area], (x) => x.name);
    for (const b of bytes) expect(b).toBeLessThan(0x80);
    const p = pairs(bytes);
    expect(p.slice(0, 5)).toEqual([['0', 'SECTION'], ['2', 'HEADER'], ['9', '$ACADVER'], ['1', 'AC1009'], ['0', 'ENDSEC']]);
    expect(p.at(-1)).toEqual(['0', 'EOF']);
    const layers = p.filter(([c, v], i) => c === '2' && p[i - 1]![1] === 'LAYER').map(([, v]) => v);
    expect(layers).toEqual(['SV_POLYLINE', 'SV_AREA_FREE']);
    expect(decode(bytes)).toContain('  0\r\nPOLYLINE\r\n');
  });
  it('種類ごとの図形', () => {
    const p = pairs(measureDxf([point, distance, height, area, circle, angle, azimuth, section], () => 'x'));
    const ents = entities(p);
    const v = (name: string) => ['POLYLINE', ...Array.from({ length: Number(name) }, () => 'VERTEX'), 'SEQEND'];
    expect(ents).toEqual([
      'POINT', 'TEXT',
      ...v('3'), 'TEXT',
      'LINE', 'TEXT',
      ...v('4'), 'TEXT',
      ...v('128'), 'POINT', 'TEXT',
      ...v('3'), 'TEXT',
      'LINE', 'TEXT',
      'LINE', 'TEXT',
      'ENDSEC', 'EOF',
    ]);
    // 開いた折れ線は 70=8、閉じた折れ線は 70=9。
    const flags = p.filter(([c], i) => c === '70' && p.slice(0, i).reverse().find(([cc]) => cc === '0')?.[1] === 'POLYLINE').map(([, x]) => x);
    expect(flags).toEqual(['8', '9', '9', '8']);
    // 点の座標は小数 6 桁。円の中心の点は (0, 0, 0)。
    const pointAt = p.findIndex(([c, x]) => c === '0' && x === 'POINT');
    expect(p.slice(pointAt + 1, pointAt + 5)).toEqual([['8', 'SV_POINT'], ['10', '1.500000'], ['20', '-2.250000'], ['30', '3.000000']]);
    const lineAt = p.findIndex(([c, x]) => c === '0' && x === 'LINE');
    expect(p.slice(lineAt + 1, lineAt + 8)).toEqual([['8', 'SV_ORTHOGONAL'], ['10', '0.000000'], ['20', '0.000000'], ['30', '0.000000'], ['11', '3.000000'], ['21', '4.000000'], ['31', '-12.000000']]);
    const textAt = p.findIndex(([c, x]) => c === '0' && x === 'TEXT');
    expect(p.slice(textAt + 1, textAt + 7)).toEqual([['8', 'SV_POINT'], ['10', '1.500000'], ['20', '-2.250000'], ['30', '3.000000'], ['40', '0.100'], ['1', 'x']]);
  });
  it('一直線の円は 3 点の折れ線', () => {
    const flat = m('circle', [[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
    expect(entities(pairs(measureDxf([flat], () => 'x')))).toEqual(['POLYLINE', 'VERTEX', 'VERTEX', 'VERTEX', 'SEQEND', 'TEXT', 'ENDSEC', 'EOF']);
  });
  it('文字の置き換えと画層の名前', () => {
    expect(dxfText('距離 1 10.000 m²')).toBe('\\U+8DDD\\U+96E2 1 10.000 m\\U+00B2');
    expect(dxfText('a\nb\u007f😀')).toBe('a b ?');
    expect(dxfLayer('azimuth')).toBe('SV_AZIMUTH');
  });
});

describe('UT-8715 PDF の表の行と、文字の主な値は表示の桁で丸め、求められなければ理由', () => {
  it('行・値・理由', () => {
    expect(valueText(distance, D, t)).toBe('17.000 m');
    expect(valueText(area, { ...D, area: 1 }, t)).toBe('8.0 m²');
    expect(valueText(angle, D, t)).toBe('measure.reason.overlap');
    expect(dxfLabel(azimuth, D, t)).toBe('azimuth 1 45.0°');
    expect(measurePdfRows([point, distance], D, t)).toEqual([
      ['=cmd', 'measure.kind.point', '1.500, -2.250, 3.000', '1: 1.500, -2.250, 3.000', '', ''],
      ['a,"b"', 'measure.kind.polyline', '17.000 m', '1: 0.000, 0.000, 0.000\n2: 3.000, 4.000, 0.000\n3: 3.000, 4.000, 12.000', '', ''],
    ]);
  });
});

/** 色・フォルダ・説明を持つ計測(機能設計 §12.14 の色・フォルダ・説明)。 */
const tagged = m('polyline', [[0, 0, 0], [3, 4, 0]], { name: 'L', color: '#e53935', folder: '=棟 A', note: '配管の高さ, "要確認"\n2 行目' });

describe('UT-9121 CSV は座標の後に色・フォルダ・説明の欄を持ち、色は見えている色、フォルダと説明は無ければ空で RFC 4180 と数式の印を当てる', () => {
  it('見出しと行', () => {
    expect(CSV_HEADER.slice(-3)).toEqual(['color', 'folder', 'note']);
    const lines = decode(measureCsv([tagged, height]).slice(3)).split('\r\n');
    expect(lines[0]).toBe('name,kind,value,unit,point,x,y,z,color,folder,note');
    expect(lines.slice(1)).toEqual([
      // 説明の改行(LF)は囲みの中に残り、行の区切り(CRLF)にならない。
      `L,polyline,5.0000,m,1,0.0000,0.0000,0.0000,#e53935,'=棟 A,"配管の高さ, ""要確認""\n2 行目"`,
      `L,polyline,5.0000,m,2,3.0000,4.0000,0.0000,#e53935,'=棟 A,"配管の高さ, ""要確認""\n2 行目"`,
      'orthogonal 1,orthogonal,13.0000,m,1,0.0000,0.0000,0.0000,#f57c00,,',
      'orthogonal 1,orthogonal,13.0000,m,2,3.0000,4.0000,-12.0000,#f57c00,,',
      '',
    ]);
    expect(csvAttrs(height)).toEqual(['#f57c00', '', '']);
    expect(csvAttrs(m('point', [[0, 0, 0]], { note: '@x' }))).toEqual(['#f57c00', '', `'@x`]);
  });
});

describe('UT-9122 AutoCAD の色番号の標準の RGB と、#rrggbb に最も近い色番号', () => {
  it('表の値', () => {
    expect(aciRgb(1)).toEqual([255, 0, 0]);
    expect(aciRgb(7)).toEqual([255, 255, 255]);
    expect(aciRgb(8)).toEqual([128, 128, 128]);
    expect(aciRgb(10)).toEqual([255, 0, 0]);
    expect(aciRgb(11)).toEqual([255, 127, 127]);
    expect(aciRgb(13)).toEqual([204, 102, 102]);
    expect(aciRgb(20)).toEqual([255, 63, 0]);
    expect(aciRgb(21)).toEqual([255, 159, 127]);
    expect(aciRgb(30)).toEqual([255, 127, 0]);
    expect(aciRgb(140)).toEqual([0, 191, 255]);
    expect(aciRgb(18)).toEqual([76, 0, 0]);
    expect(aciRgb(250)).toEqual([51, 51, 51]);
    expect(aciRgb(255)).toEqual([255, 255, 255]);
  });
  it('最も近い番号(同じ距離なら小さい番号)', () => {
    expect(nearestAci('#ff0000')).toBe(1);
    expect(nearestAci('#ffffff')).toBe(7);
    expect(nearestAci('#808080')).toBe(8);
    expect(nearestAci('#f57c00')).toBe(30);
    expect(nearestAci('#e53935')).toBe(22);
    expect(nearestAci('#43a047')).toBe(95);
    expect(nearestAci('#5e35b1')).toBe(185);
    expect(nearestAci('#000000')).toBe(18);
  });
});

describe('UT-9123 DXF は色を当てた計測の図形と文字に最も近い色番号(62)を足し、当てていない計測と画層の表は変えず、フォルダと説明は書かない', () => {
  it('色番号の位置', () => {
    const p = pairs(measureDxf([tagged, height], (x) => x.name));
    const start = p.findIndex(([c, v], i) => c === '2' && v === 'ENTITIES' && p[i - 1]![1] === 'SECTION');
    const ents = p.slice(start + 1);
    // 色を当てた折れ線: 画層(8)の直後に 62=22 を、POLYLINE・VERTEX 2 つ・SEQEND・TEXT の 5 つに置く。
    const tagEnd = ents.findIndex(([c, v]) => c === '0' && v === 'LINE');
    const colored = ents.slice(0, tagEnd);
    const after8 = colored.flatMap(([c], i) => (c === '8' ? [colored[i + 1]] : []));
    expect(after8).toEqual(Array.from({ length: 5 }, () => ['62', '22']));
    // 当てていない直交の LINE と TEXT には 62 が無い(画層の色)。
    expect(ents.slice(tagEnd).some(([c]) => c === '62')).toBe(false);
    // 画層の表の色は種類の組の色のまま。
    const layerColors = p.slice(0, start).filter(([c]) => c === '62').map(([, v]) => v);
    expect(layerColors).toEqual(['30', '3']);
    const text = decode(measureDxf([tagged], (x) => x.name));
    expect(text).not.toContain('\\U+68DF');
    expect(text).not.toContain('\\U+884C');
  });
});

describe('UT-9124 PDF の表の行は点の後にフォルダと説明(無ければ空)を持ち、色の見本は行ごとの見えている色', () => {
  it('行と見本', () => {
    expect(measurePdfRows([tagged, height], D, t)).toEqual([
      ['L', 'measure.kind.polyline', '5.000 m', '1: 0.000, 0.000, 0.000\n2: 3.000, 4.000, 0.000', '=棟 A', '配管の高さ, "要確認"\n2 行目'],
      ['orthogonal 1', 'measure.kind.orthogonal', '13.000 m', '1: 0.000, 0.000, 0.000\n2: 3.000, 4.000, -12.000', '', ''],
    ]);
    expect(measurePdfSwatches([tagged, height])).toEqual(['#e53935', '#f57c00']);
    expect(measurePdfSwatches([])).toEqual([]);
  });
});
