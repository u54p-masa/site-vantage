// 部材の詳細の数値の欄(詳細設計 §18.5.7、機能設計 §17.9.4)。欄の表し方と読み(m・mm・度の変換と桁)と、欄の値から params を組む純関数。
// 長さと座標は m で小数 3 桁、厚み・径・寸法は mm で整数、向きは度で小数 1 桁。受け付けない値は checkParams の理由のコードで返す。
// 欄の鍵は params の中の場所(start.0・openings.2.width・outline.3.1 など)。変えた欄だけを params に当て、他の欄は表示の丸めを通さない。
import { type BimMember, type BimParamReason, type BimParams, type OpeningKind, OPENING_KINDS, checkParams } from '../../shared/bim-api.ts';

export type FieldUnit = 'm' | 'mm' | 'deg';

export interface BimField {
  /** params の中の場所。 */
  readonly key: string;
  readonly unit: FieldUnit;
  /** 表示の値(単位と桁にそろえた文字列)。 */
  readonly value: string;
  /** 当てはめた時の値(同じ場所が fitted に無ければ null)。 */
  readonly fitted: string | null;
  /** 既定値の印(既定の厚みを使った厚みの欄)。 */
  readonly defaultMark: boolean;
}

/** 開口の種類の欄(選択)。 */
export interface BimOpeningKindField {
  readonly key: string;
  readonly value: OpeningKind;
}

export interface BimFields {
  readonly numbers: readonly BimField[];
  readonly openingKinds: readonly BimOpeningKindField[];
}

/** 欄の変更。set は数値の欄、kind は開口の種類、他は頂点と開口の足し・消し。 */
export type BimFieldEdit =
  | { readonly op: 'set'; readonly key: string; readonly value: string }
  | { readonly op: 'kind'; readonly index: number; readonly value: OpeningKind }
  | { readonly op: 'addVertex' }
  | { readonly op: 'removeVertex'; readonly index: number }
  | { readonly op: 'addOpening'; readonly kind: OpeningKind }
  | { readonly op: 'removeOpening'; readonly index: number };

export type BimFieldsResult = { readonly ok: true; readonly params: BimParams } | { readonly ok: false; readonly reason: BimParamReason | 'number' | 'field' };

const DIGITS: Readonly<Record<FieldUnit, number>> = { m: 3, mm: 0, deg: 1 };
const toDisplay = (v: number, unit: FieldUnit): number => (unit === 'mm' ? v * 1000 : unit === 'deg' ? (v * 180) / Math.PI : v);
const fromDisplay = (v: number, unit: FieldUnit): number => (unit === 'mm' ? v / 1000 : unit === 'deg' ? (v * Math.PI) / 180 : v);
/** 表示の文字列(−0 は 0)。 */
export const formatField = (v: number, unit: FieldUnit): string => {
  const s = toDisplay(v, unit).toFixed(DIGITS[unit]);
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
};

/** 場所の鍵と単位の列(種類ごとの全部の項目)。 */
function layout(params: BimParams, kind: BimMember['kind']): { key: string; unit: FieldUnit }[] {
  const out: { key: string; unit: FieldUnit }[] = [];
  const add = (key: string, unit: FieldUnit): void => void out.push({ key, unit });
  switch (kind) {
    case 'wall': {
      const p = params as Extract<BimMember, { kind: 'wall' }>['params'];
      add('start.0', 'm');
      add('start.1', 'm');
      add('end.0', 'm');
      add('end.1', 'm');
      add('thickness', 'mm');
      add('bottom', 'm');
      add('top', 'm');
      p.openings.forEach((_, i) => ['u', 'v', 'width', 'height'].forEach((k) => add(`openings.${i}.${k}`, 'm')));
      break;
    }
    case 'floor':
    case 'ceiling': {
      const p = params as Extract<BimMember, { kind: 'floor' }>['params'];
      p.outline.forEach((_, i) => {
        add(`outline.${i}.0`, 'm');
        add(`outline.${i}.1`, 'm');
      });
      add('height', 'm');
      add('thickness', 'mm');
      break;
    }
    case 'column': {
      const p = params as Extract<BimMember, { kind: 'column' }>['params'];
      add('position.0', 'm');
      add('position.1', 'm');
      if (p.section.shape === 'rect') {
        add('section.width', 'mm');
        add('section.depth', 'mm');
        add('section.angle', 'deg');
      } else add('section.diameter', 'mm');
      add('bottom', 'm');
      add('top', 'm');
      break;
    }
    case 'pipe': {
      const p = params as Extract<BimMember, { kind: 'pipe' }>['params'];
      p.axis.forEach((_, i) => [0, 1, 2].forEach((k) => add(`axis.${i}.${k}`, 'm')));
      p.diameters.forEach((_, i) => add(`diameters.${i}`, 'mm'));
      break;
    }
  }
  return out;
}

/** 場所の値(無ければ undefined)。 */
function getAt(root: unknown, key: string): unknown {
  let v: unknown = root;
  for (const part of key.split('.')) {
    if (v === null || typeof v !== 'object') return undefined;
    v = (v as Record<string, unknown>)[part];
  }
  return v;
}

/** 欄の列(値・単位・桁・当てはめた時の値・既定値の印)。 */
export function fieldsOf(member: BimMember): BimFields {
  const numbers = layout(member.params, member.kind).map(({ key, unit }): BimField => {
    const fitted = getAt(member.fitted, key);
    return {
      key,
      unit,
      value: formatField(getAt(member.params, key) as number, unit),
      fitted: typeof fitted === 'number' ? formatField(fitted, unit) : null,
      defaultMark: key === 'thickness' && member.defaultThickness,
    };
  });
  const openingKinds = member.kind === 'wall' ? member.params.openings.map((o, i) => ({ key: `openings.${i}.kind`, value: o.kind })) : [];
  return { numbers, openingKinds };
}

/** JSON の値の写しの場所 key に v を置く。 */
function setAt(root: Record<string, unknown>, key: string, v: unknown): boolean {
  const parts = key.split('.');
  let o: unknown = root;
  for (const part of parts.slice(0, -1)) {
    if (o === null || typeof o !== 'object') return false;
    o = (o as Record<string, unknown>)[part];
  }
  const last = parts[parts.length - 1]!;
  if (o === null || typeof o !== 'object' || typeof (o as Record<string, unknown>)[last] !== 'number') return false;
  (o as Record<string, unknown>)[last] = v;
  return true;
}

/** 数として読む(前後の空白を除いた有限の 10 進)。 */
const readNumber = (s: string): number | null => {
  const t = s.trim();
  if (t === '' || !/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

type Json = Record<string, unknown>;

function addVertex(kind: BimMember['kind'], p: Json): boolean {
  if (kind === 'floor' || kind === 'ceiling') {
    const outline = p['outline'] as [number, number][];
    const a = outline[outline.length - 1]!;
    const b = outline[0]!;
    // 最後の辺の中点を足す。
    outline.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    return true;
  }
  if (kind === 'pipe') {
    const axis = p['axis'] as [number, number, number][];
    const diameters = p['diameters'] as number[];
    const a = axis[axis.length - 1]!;
    const b = axis.length > 1 ? axis[axis.length - 2]! : a;
    // 最後の区間を延ばした先に足す(延ばす向きが無ければ x へ 1 m)。
    const d = axis.length > 1 ? [a[0] - b[0], a[1] - b[1], a[2] - b[2]] : [1, 0, 0];
    axis.push([a[0] + d[0]!, a[1] + d[1]!, a[2] + d[2]!]);
    diameters.push(diameters[diameters.length - 1] ?? 0.1);
    return true;
  }
  return false;
}

function removeVertex(kind: BimMember['kind'], p: Json, index: number): boolean {
  if (kind === 'floor' || kind === 'ceiling') {
    const outline = p['outline'] as unknown[];
    if (!Number.isInteger(index) || index < 0 || index >= outline.length) return false;
    outline.splice(index, 1);
    return true;
  }
  if (kind === 'pipe') {
    const axis = p['axis'] as unknown[];
    const diameters = p['diameters'] as unknown[];
    if (!Number.isInteger(index) || index < 0 || index >= axis.length) return false;
    axis.splice(index, 1);
    // 頂点 i を消すと区間 i(最後の頂点なら区間 i − 1)が消える。
    if (diameters.length > 0) diameters.splice(Math.min(index, diameters.length - 1), 1);
    return true;
  }
  return false;
}

/** 新しい開口(壁の中央の床から、幅 0.9 m・高さ 2.0 m を壁の大きさで切り詰めたもの)。 */
function newOpening(p: Json, kind: OpeningKind): Json {
  const s = p['start'] as [number, number];
  const e = p['end'] as [number, number];
  const length = Math.hypot(e[0] - s[0], e[1] - s[1]);
  const height = (p['top'] as number) - (p['bottom'] as number);
  const width = Math.min(0.9, length);
  return { id: crypto.randomUUID(), kind, u: (length - width) / 2, v: 0, width, height: Math.min(2.0, height) };
}

/** 欄の変更を当てた新しい params か、受け付けない理由(数でない値は number、知らない欄・操作は field)。入力を変えない。 */
export function paramsFromFields(member: BimMember, edits: readonly BimFieldEdit[]): BimFieldsResult {
  const p = JSON.parse(JSON.stringify(member.params)) as Json;
  for (const edit of edits) {
    switch (edit.op) {
      case 'set': {
        const unit = layout(p as unknown as BimParams, member.kind).find((f) => f.key === edit.key)?.unit;
        if (unit === undefined) return { ok: false, reason: 'field' };
        const n = readNumber(edit.value);
        if (n === null) return { ok: false, reason: 'number' };
        if (!setAt(p, edit.key, fromDisplay(n, unit))) return { ok: false, reason: 'field' };
        break;
      }
      case 'kind': {
        const openings = p['openings'] as Json[] | undefined;
        if (member.kind !== 'wall' || openings?.[edit.index] === undefined || !(OPENING_KINDS as readonly string[]).includes(edit.value)) return { ok: false, reason: 'field' };
        openings[edit.index]!['kind'] = edit.value;
        break;
      }
      case 'addVertex':
        if (!addVertex(member.kind, p)) return { ok: false, reason: 'field' };
        break;
      case 'removeVertex':
        if (!removeVertex(member.kind, p, edit.index)) return { ok: false, reason: 'field' };
        break;
      case 'addOpening':
        if (member.kind !== 'wall') return { ok: false, reason: 'field' };
        (p['openings'] as Json[]).push(newOpening(p, edit.kind));
        break;
      case 'removeOpening': {
        const openings = p['openings'] as Json[] | undefined;
        if (member.kind !== 'wall' || openings?.[edit.index] === undefined) return { ok: false, reason: 'field' };
        openings.splice(edit.index, 1);
        break;
      }
    }
  }
  const reason = checkParams(member.kind, p);
  return reason === null ? { ok: true, params: p as unknown as BimParams } : { ok: false, reason };
}
