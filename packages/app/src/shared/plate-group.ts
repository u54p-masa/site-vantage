// プレートのグループの定義の型・上限・検証(詳細設計 §16.3・§16.5.2、機能設計 §15.3)。
// main の保存と renderer の編集の欄の確かめが同じものを使う。
import type { PlaceResult, UnknownName } from './plate-api.ts';

export type Facing = 'vertical' | 'up' | 'down' | 'any';
export type CylinderRule = 'required' | 'forbidden' | 'any';
export type WallRule = 'on' | 'off' | 'any';
export type ItemColumn = 'model' | 'product' | 'maker' | 'location' | 'symbol' | 'guidance';
export type Script = 'latin' | 'japanese' | 'mixed';
export type DirectionKind = 'none' | 'flow' | 'arrow';

export const ITEM_COLUMNS: readonly ItemColumn[] = ['model', 'product', 'maker', 'location', 'symbol', 'guidance'];

/** 置かれる場所の規則 1 つ(§16.3.1 の place[])。範囲は [min, max] で min ≦ max。 */
export interface PlaceRule {
  readonly facing: Facing;
  /** 度。0〜90。 */
  readonly toleranceDeg: number;
  /** m。−1〜30。 */
  readonly floorHeight: readonly [number, number] | null;
  /** m。0〜10。 */
  readonly ceilingMax: number | null;
  readonly cylinder: CylinderRule;
  /** cm。0.5〜200。 */
  readonly radius: readonly [number, number] | null;
  readonly wall: WallRule;
  /** cm。0.5〜500。 */
  readonly size: readonly [number, number] | null;
}

export interface GroupItem {
  readonly key: string;
  readonly name: string;
  readonly column: ItemColumn | null;
}

export type GroupName = string | { readonly ja: string; readonly en: string };

/** グループの定義(§16.3.1)。id と rev で写しを決める。 */
export interface GroupDef {
  readonly id: string;
  readonly rev: number;
  readonly builtin: boolean;
  readonly enabled: boolean;
  readonly name: GroupName;
  /** 0〜11(§15.10.3 の 12 色)。 */
  readonly color: number;
  readonly detect: { readonly prompt: string; readonly samWord: string };
  readonly place: readonly PlaceRule[];
  readonly items: readonly GroupItem[];
  readonly hint: { readonly text: string; readonly script: Script; readonly vertical: boolean };
  readonly direction: DirectionKind;
}

export const GROUP_LIMITS = {
  groupsMax: 64,
  idMaxChars: 32,
  nameMax: 64,
  promptMax: 500,
  samWordMax: 64,
  placeMin: 1,
  placeMax: 4,
  itemsMin: 1,
  itemsMax: 16,
  itemNameMax: 64,
  hintMax: 500,
  colorMax: 11,
  /** 1 回の実行で選べるグループの数(§15.3.1)。 */
  selectMax: 8,
  importBytesMax: 256 * 1024,
  importGroupsMax: 32,
} as const;

export const GROUP_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
export const SAM_WORD_RE = /^[A-Za-z][A-Za-z0-9 -]{0,63}$/;
export const ITEM_KEY_RE = /^[a-z][a-z0-9_]{0,31}$/;

/** 初めの 5 つのグループの ID(builtin はファイルの値を信じずこの ID で決める)。 */
export const BUILTIN_GROUP_IDS = ['equipment-nameplate', 'room-sign', 'floor-sign', 'ceiling-sign', 'pipe-marker'] as const;

export const isBuiltinGroupId = (id: string): boolean => (BUILTIN_GROUP_IDS as readonly string[]).includes(id);

/** 表示の名前(初めのグループの {ja, en} は言語で選ぶ)。 */
export const groupDisplayName = (name: GroupName, lang: 'ja' | 'en'): string => (typeof name === 'string' ? name : name[lang]);

// ---- 検証(§16.3.1) ----

export type { PlaceResult };

/** 拒む理由。key は崩れた欄の名前(`place[1].toleranceDeg` のような道)。 */
export type GroupIssueReason = 'missing' | 'extra' | 'type' | 'length' | 'range' | 'order' | 'pattern' | 'control' | 'duplicate' | 'flowRule';

export interface GroupIssue {
  readonly key: string;
  readonly reason: GroupIssueReason;
}

export type GroupParse = { readonly ok: true; readonly value: GroupDef } | { readonly ok: false; readonly issue: GroupIssue };

/** 定義の最上位の欄(rev と builtin は省略でき、builtin は値を信じない)。 */
export const GROUP_FIELDS = ['id', 'enabled', 'name', 'color', 'detect', 'place', 'items', 'hint', 'direction'] as const;
export type GroupField = (typeof GROUP_FIELDS)[number];
const OPTIONAL_FIELDS = ['rev', 'builtin'] as const;

/** 床からの高さ・天井・半径・大きさの範囲(§16.3.1)。 */
export const PLACE_RANGES = {
  toleranceDeg: [0, 90],
  floorHeight: [-1, 30],
  ceilingMax: [0, 10],
  radius: [0.5, 200],
  size: [0.5, 500],
} as const;

const FACINGS: readonly Facing[] = ['vertical', 'up', 'down', 'any'];
const CYLINDER_RULES: readonly CylinderRule[] = ['required', 'forbidden', 'any'];
const WALL_RULES: readonly WallRule[] = ['on', 'off', 'any'];
const SCRIPTS: readonly Script[] = ['latin', 'japanese', 'mixed'];
const DIRECTIONS: readonly DirectionKind[] = ['none', 'flow', 'arrow'];
const PLACE_KEYS = ['facing', 'toleranceDeg', 'floorHeight', 'ceilingMax', 'cylinder', 'radius', 'wall', 'size'] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const charCount = (s: string): number => [...s].length;
/** 改行(CR・LF)を除く制御文字。 */
const CONTROL_NO_NEWLINE_RE = /[^\P{Cc}\n\r]/u;
const CONTROL_RE = /\p{Cc}/u;

type Check<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly issue: GroupIssue };
const pass = <T>(value: T): Check<T> => ({ ok: true, value });
const fail = (key: string, reason: GroupIssueReason): Check<never> => ({ ok: false, issue: { key, reason } });

/** 余分なキーと欠けたキー(keys は全部が要る)。 */
function exactKeys(o: Record<string, unknown>, keys: readonly string[], path: string): GroupIssue | null {
  for (const k of keys) if (!(k in o)) return { key: `${path}${k}`, reason: 'missing' };
  for (const k of Object.keys(o)) if (!keys.includes(k)) return { key: `${path}${k}`, reason: 'extra' };
  return null;
}

/** 前後の空白を除いて min〜max 字(コードポイント)。改行は multiline のときだけ許し、他の制御文字は拒む。 */
function text(v: unknown, key: string, min: number, max: number, multiline = false): Check<string> {
  if (typeof v !== 'string') return fail(key, 'type');
  const s = v.trim();
  if ((multiline ? CONTROL_NO_NEWLINE_RE : CONTROL_RE).test(s)) return fail(key, 'control');
  const n = charCount(s);
  return n < min || n > max ? fail(key, 'length') : pass(s);
}

function oneOf<T extends string>(v: unknown, key: string, values: readonly T[]): Check<T> {
  if (typeof v !== 'string') return fail(key, 'type');
  return (values as readonly string[]).includes(v) ? pass(v as T) : fail(key, 'range');
}

function num(v: unknown, key: string, range: readonly [number, number]): Check<number> {
  if (!isFiniteNum(v)) return fail(key, 'type');
  return v < range[0] || v > range[1] ? fail(key, 'range') : pass(v);
}

function span(v: unknown, key: string, range: readonly [number, number]): Check<readonly [number, number] | null> {
  if (v === null) return pass(null);
  if (!Array.isArray(v) || v.length !== 2) return fail(key, 'type');
  const lo = num(v[0], key, range);
  if (!lo.ok) return lo;
  const hi = num(v[1], key, range);
  if (!hi.ok) return hi;
  return lo.value > hi.value ? fail(key, 'order') : pass([lo.value, hi.value] as const);
}

const checkId = (v: unknown): Check<string> => {
  if (typeof v !== 'string') return fail('id', 'type');
  return GROUP_ID_RE.test(v) ? pass(v) : fail('id', 'pattern');
};

const checkEnabled = (v: unknown): Check<boolean> => (typeof v === 'boolean' ? pass(v) : fail('enabled', 'type'));

function checkName(v: unknown): Check<GroupName> {
  if (typeof v === 'string') return text(v, 'name', 1, GROUP_LIMITS.nameMax);
  if (!isRecord(v)) return fail('name', 'type');
  const keys = exactKeys(v, ['ja', 'en'], 'name.');
  if (keys) return { ok: false, issue: keys };
  const ja = text(v['ja'], 'name.ja', 1, GROUP_LIMITS.nameMax);
  if (!ja.ok) return ja;
  const en = text(v['en'], 'name.en', 1, GROUP_LIMITS.nameMax);
  return en.ok ? pass({ ja: ja.value, en: en.value }) : en;
}

function checkColor(v: unknown): Check<number> {
  if (!isFiniteNum(v) || !Number.isInteger(v)) return fail('color', 'type');
  return v < 0 || v > GROUP_LIMITS.colorMax ? fail('color', 'range') : pass(v);
}

function checkDetect(v: unknown): Check<GroupDef['detect']> {
  if (!isRecord(v)) return fail('detect', 'type');
  const keys = exactKeys(v, ['prompt', 'samWord'], 'detect.');
  if (keys) return { ok: false, issue: keys };
  const prompt = text(v['prompt'], 'detect.prompt', 1, GROUP_LIMITS.promptMax, true);
  if (!prompt.ok) return prompt;
  if (typeof v['samWord'] !== 'string') return fail('detect.samWord', 'type');
  const samWord = v['samWord'].trim();
  return SAM_WORD_RE.test(samWord) ? pass({ prompt: prompt.value, samWord }) : fail('detect.samWord', 'pattern');
}

function checkRule(v: unknown, path: string): Check<PlaceRule> {
  if (!isRecord(v)) return fail(path, 'type');
  const keys = exactKeys(v, PLACE_KEYS, `${path}.`);
  if (keys) return { ok: false, issue: keys };
  const facing = oneOf(v['facing'], `${path}.facing`, FACINGS);
  if (!facing.ok) return facing;
  const toleranceDeg = num(v['toleranceDeg'], `${path}.toleranceDeg`, PLACE_RANGES.toleranceDeg);
  if (!toleranceDeg.ok) return toleranceDeg;
  const floorHeight = span(v['floorHeight'], `${path}.floorHeight`, PLACE_RANGES.floorHeight);
  if (!floorHeight.ok) return floorHeight;
  const ceilingMax = v['ceilingMax'] === null ? pass(null) : num(v['ceilingMax'], `${path}.ceilingMax`, PLACE_RANGES.ceilingMax);
  if (!ceilingMax.ok) return ceilingMax;
  const cylinder = oneOf(v['cylinder'], `${path}.cylinder`, CYLINDER_RULES);
  if (!cylinder.ok) return cylinder;
  const radius = span(v['radius'], `${path}.radius`, PLACE_RANGES.radius);
  if (!radius.ok) return radius;
  const wall = oneOf(v['wall'], `${path}.wall`, WALL_RULES);
  if (!wall.ok) return wall;
  const size = span(v['size'], `${path}.size`, PLACE_RANGES.size);
  if (!size.ok) return size;
  return pass({
    facing: facing.value, toleranceDeg: toleranceDeg.value, floorHeight: floorHeight.value, ceilingMax: ceilingMax.value,
    cylinder: cylinder.value, radius: radius.value, wall: wall.value, size: size.value,
  });
}

function checkPlace(v: unknown): Check<readonly PlaceRule[]> {
  if (!Array.isArray(v)) return fail('place', 'type');
  if (v.length < GROUP_LIMITS.placeMin || v.length > GROUP_LIMITS.placeMax) return fail('place', 'length');
  const rules: PlaceRule[] = [];
  for (let i = 0; i < v.length; i++) {
    const r = checkRule(v[i], `place[${i}]`);
    if (!r.ok) return r;
    rules.push(r.value);
  }
  return pass(rules);
}

function checkItems(v: unknown): Check<readonly GroupItem[]> {
  if (!Array.isArray(v)) return fail('items', 'type');
  if (v.length < GROUP_LIMITS.itemsMin || v.length > GROUP_LIMITS.itemsMax) return fail('items', 'length');
  const items: GroupItem[] = [];
  for (let i = 0; i < v.length; i++) {
    const path = `items[${i}]`;
    const it: unknown = v[i];
    if (!isRecord(it)) return fail(path, 'type');
    const keys = exactKeys(it, ['key', 'name', 'column'], `${path}.`);
    if (keys) return { ok: false, issue: keys };
    if (typeof it['key'] !== 'string') return fail(`${path}.key`, 'type');
    if (!ITEM_KEY_RE.test(it['key'])) return fail(`${path}.key`, 'pattern');
    if (items.some((x) => x.key === it['key'])) return fail(`${path}.key`, 'duplicate');
    const name = text(it['name'], `${path}.name`, 1, GROUP_LIMITS.itemNameMax);
    if (!name.ok) return name;
    const column = it['column'] === null ? pass(null) : oneOf(it['column'], `${path}.column`, ITEM_COLUMNS);
    if (!column.ok) return column;
    // null の重なりは許す。
    if (column.value !== null && items.some((x) => x.column === column.value)) return fail(`${path}.column`, 'duplicate');
    items.push({ key: it['key'], name: name.value, column: column.value });
  }
  return pass(items);
}

function checkHint(v: unknown): Check<GroupDef['hint']> {
  if (!isRecord(v)) return fail('hint', 'type');
  const keys = exactKeys(v, ['text', 'script', 'vertical'], 'hint.');
  if (keys) return { ok: false, issue: keys };
  const t = text(v['text'], 'hint.text', 0, GROUP_LIMITS.hintMax, true);
  if (!t.ok) return t;
  const script = oneOf(v['script'], 'hint.script', SCRIPTS);
  if (!script.ok) return script;
  return typeof v['vertical'] === 'boolean' ? pass({ text: t.value, script: script.value, vertical: v['vertical'] }) : fail('hint.vertical', 'type');
}

const checkDirection = (v: unknown): Check<DirectionKind> => oneOf(v, 'direction', DIRECTIONS);

const FIELD_CHECKS: { readonly [K in GroupField]: (v: unknown) => Check<unknown> } = {
  id: checkId,
  enabled: checkEnabled,
  name: checkName,
  color: checkColor,
  detect: checkDetect,
  place: checkPlace,
  items: checkItems,
  hint: checkHint,
  direction: checkDirection,
};

/** 欄ごとの確かめ(renderer の編集の欄の下に理由を出す)。direction の flow と place の組は parseGroup が見る。 */
export function checkGroupField(field: GroupField, value: unknown): GroupIssue | null {
  const r = FIELD_CHECKS[field](value);
  return r.ok ? null : r.issue;
}

/**
 * グループの定義の検証(§16.3.1)。文字列は前後の空白を除いた値で返す。rev は省略できて省略は 1、builtin は値を信じず ID で決める。
 * 1 つ目の崩れの理由と欄の名前を返し、例外を投げない。
 */
export function parseGroup(v: unknown): GroupParse {
  if (!isRecord(v)) return { ok: false, issue: { key: '', reason: 'type' } };
  for (const k of GROUP_FIELDS) if (!(k in v)) return { ok: false, issue: { key: k, reason: 'missing' } };
  for (const k of Object.keys(v)) {
    if (!(GROUP_FIELDS as readonly string[]).includes(k) && !(OPTIONAL_FIELDS as readonly string[]).includes(k)) return { ok: false, issue: { key: k, reason: 'extra' } };
  }
  let rev = 1;
  if ('rev' in v) {
    const r = v['rev'];
    if (!isFiniteNum(r) || !Number.isSafeInteger(r)) return { ok: false, issue: { key: 'rev', reason: 'type' } };
    if (r < 1) return { ok: false, issue: { key: 'rev', reason: 'range' } };
    rev = r;
  }
  if ('builtin' in v && typeof v['builtin'] !== 'boolean') return { ok: false, issue: { key: 'builtin', reason: 'type' } };
  const out: Record<string, unknown> = {};
  for (const k of GROUP_FIELDS) {
    const r = FIELD_CHECKS[k](v[k]);
    if (!r.ok) return r;
    out[k] = r.value;
  }
  const place = out['place'] as readonly PlaceRule[];
  if (out['direction'] === 'flow' && !place.every((p) => p.cylinder === 'required')) return { ok: false, issue: { key: 'direction', reason: 'flowRule' } };
  const id = out['id'] as string;
  return { ok: true, value: { ...(out as Omit<GroupDef, 'rev' | 'builtin'>), id, rev, builtin: isBuiltinGroupId(id) } as GroupDef };
}

// ---- 場所の規則の当て(§16.5.2) ----

export interface PlaceMatch {
  readonly match: boolean;
  /** 合った規則で、判定を求められず通した条件の名前。合わなければ空。 */
  readonly unknown: readonly UnknownName[];
}

/** 規則の範囲(cm)の端を含める誤差(m)。 */
const RANGE_EPS = 1e-9;
const within = (x: number, lo: number, hi: number): boolean => x >= lo - RANGE_EPS && x <= hi + RANGE_EPS;

function facingOk(facing: Facing, tol: number, theta: number): boolean {
  switch (facing) {
    case 'up':
      return theta <= tol + RANGE_EPS;
    case 'down':
      return 180 - theta <= tol + RANGE_EPS;
    case 'vertical':
      return Math.abs(theta - 90) <= tol + RANGE_EPS;
    case 'any':
      return true;
  }
}

/** 規則 1 つを当てる。合えば通した名前の列、合わなければ null。 */
function matchRule(rule: PlaceRule, r: PlaceResult): UnknownName[] | null {
  const unknown: UnknownName[] = [];
  // 円筒の上なら面の向きを any とみなす。
  if (rule.facing !== 'any' && r.onCylinder !== true) {
    if (r.facing === null) unknown.push('facing');
    else if (!facingOk(rule.facing, rule.toleranceDeg, r.facing)) return null;
  }
  if (rule.floorHeight !== null) {
    if (r.floorHeight === null) unknown.push('floorHeight');
    else if (!within(r.floorHeight, rule.floorHeight[0], rule.floorHeight[1])) return null;
  }
  if (rule.ceilingMax !== null) {
    if (r.ceilingDistance === null) unknown.push('ceilingDistance');
    else if (r.ceilingDistance > rule.ceilingMax + RANGE_EPS) return null;
  }
  if (rule.cylinder !== 'any') {
    if (r.onCylinder === null) unknown.push('cylinder');
    else if (r.onCylinder !== (rule.cylinder === 'required')) return null;
    else if (r.onCylinder && rule.radius !== null && r.cylinderRadius !== null && !within(r.cylinderRadius, rule.radius[0] / 100, rule.radius[1] / 100)) return null;
  }
  if (rule.wall !== 'any') {
    if (r.onWall === null) unknown.push('wall');
    else if (r.onWall !== (rule.wall === 'on')) return null;
  }
  if (rule.size !== null) {
    if (r.size === null) unknown.push('size');
    else if (!within(r.size, rule.size[0] / 100, rule.size[1] / 100)) return null;
  }
  return unknown;
}

/** 規則を順に当て、どれかが合えば合う(§16.5.2)。null の項目はその条件を通し、unknown に名前を残す。 */
export function matchPlace(rules: readonly PlaceRule[], result: PlaceResult): PlaceMatch {
  for (const rule of rules) {
    const unknown = matchRule(rule, result);
    if (unknown !== null) return { match: true, unknown };
  }
  return { match: false, unknown: [] };
}
