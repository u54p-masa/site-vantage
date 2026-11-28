// 間引き点群 pointcloud-pcs.ply(詳細設計 §2.5・§4.6)。binary_little_endian 1.0 だけを読む。
// 頂点の位置(float x・y・z)と色(uchar red・green・blue)は必須、それ以外の性質は記録のバイト列のまま動かす。
import { BundleEditorError, ERROR_CODES } from '../errors.ts';

/** 性質の型(別名を含む)と大きさ。 */
export const PLY_TYPE_SIZE = {
  char: 1,
  uchar: 1,
  short: 2,
  ushort: 2,
  int: 4,
  uint: 4,
  float: 4,
  double: 8,
  int8: 1,
  uint8: 1,
  int16: 2,
  uint16: 2,
  int32: 4,
  uint32: 4,
  float32: 4,
  float64: 8,
} as const;

export type PlyType = keyof typeof PLY_TYPE_SIZE;

export interface PlyProperty {
  readonly name: string;
  readonly type: PlyType;
  /** 記録の中のバイト位置。 */
  readonly offset: number;
  readonly size: number;
}

export interface PlyElement {
  readonly name: string;
  readonly count: number;
  readonly properties: readonly PlyProperty[];
  readonly recordSize: number;
}

/** ヘッダ(ply から end_header の行末の \n まで)。 */
export interface PlyHeader {
  /** ヘッダの文字列(ASCII。end_header の \n を含む)。 */
  readonly text: string;
  /** ヘッダのバイト数。 */
  readonly byteLength: number;
  readonly elements: readonly PlyElement[];
  /** vertex の要素(無ければ PLY_FORMAT になるので常に在る)。 */
  readonly vertex: PlyElement;
}

export interface PlyContext {
  /** エラーの params に入れるエントリ名。 */
  readonly entry?: string;
}

/** 位置と色の性質の名前と許す型。 */
const REQUIRED_VERTEX_PROPERTIES: readonly (readonly [string, readonly PlyType[]])[] = [
  ['x', ['float', 'float32']],
  ['y', ['float', 'float32']],
  ['z', ['float', 'float32']],
  ['red', ['uchar', 'uint8']],
  ['green', ['uchar', 'uint8']],
  ['blue', ['uchar', 'uint8']],
];

function plyError(context: PlyContext | undefined, reason: string): BundleEditorError {
  return new BundleEditorError(ERROR_CODES.PLY_FORMAT, { entry: context?.entry ?? '', reason });
}

function isPlyType(type: string): type is PlyType {
  return Object.hasOwn(PLY_TYPE_SIZE, type);
}

/** 解析の中で使う、ヘッダの公開しない情報。 */
interface ParsedHeader extends PlyHeader {
  /** vertex の要素の elements の中の位置。 */
  readonly vertexIndex: number;
  /** ヘッダの文字列の中の element vertex の行(0 始まり)と、元の件数の文字列。 */
  readonly vertexLine: number;
  readonly vertexCountText: string;
}

function parseHeaderInternal(bytes: Uint8Array, context: PlyContext | undefined): ParsedHeader {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lines: string[] = [];
  const elements: { name: string; count: number; countText: string; line: number; properties: PlyProperty[]; recordSize: number }[] = [];
  let format: string | null = null;
  let pos = 0;
  let byteLength = -1;
  while (byteLength < 0) {
    const nl = buf.indexOf(0x0a, pos);
    if (nl < 0) throw plyError(context, 'header');
    const line = buf.toString('latin1', pos, nl);
    lines.push(line);
    pos = nl + 1;
    const words = line.split(' ').filter((w) => w !== '');
    const keyword = words[0];
    if (lines.length === 1) {
      if (line !== 'ply') throw plyError(context, 'header');
      continue;
    }
    switch (keyword) {
      case 'format':
        if (format !== null || words.length !== 3) throw plyError(context, 'format');
        format = `${words[1]} ${words[2]}`;
        if (format !== 'binary_little_endian 1.0') throw plyError(context, 'format');
        break;
      case 'comment':
      case 'obj_info':
        break;
      case 'element': {
        const name = words[1];
        const countText = words[2];
        if (words.length !== 3 || name === undefined || countText === undefined || !/^\d+$/.test(countText)) {
          throw plyError(context, 'header');
        }
        if (elements.some((e) => e.name === name)) throw plyError(context, 'header');
        elements.push({ name, count: Number(countText), countText, line: lines.length - 1, properties: [], recordSize: 0 });
        break;
      }
      case 'property': {
        const element = elements.at(-1);
        if (element === undefined) throw plyError(context, 'header');
        // リストの性質は記録の大きさが決まらない(NavVis の PLY は持たない)。
        if (words[1] === 'list') throw plyError(context, 'list');
        const type = words[1];
        const name = words[2];
        if (words.length !== 3 || type === undefined || name === undefined || !isPlyType(type)) {
          throw plyError(context, 'property');
        }
        const size = PLY_TYPE_SIZE[type];
        element.properties.push({ name, type, offset: element.recordSize, size });
        element.recordSize += size;
        break;
      }
      case 'end_header':
        if (words.length !== 1) throw plyError(context, 'header');
        byteLength = pos;
        break;
      default:
        throw plyError(context, 'header');
    }
  }
  if (format === null) throw plyError(context, 'format');

  const vertexIndex = elements.findIndex((e) => e.name === 'vertex');
  const vertex = elements[vertexIndex];
  if (vertex === undefined) throw plyError(context, 'property');
  for (const [name, types] of REQUIRED_VERTEX_PROPERTIES) {
    const property = vertex.properties.find((p) => p.name === name);
    if (property === undefined || !types.includes(property.type)) throw plyError(context, 'property');
  }
  const frozen: PlyElement[] = elements.map((e) => ({ name: e.name, count: e.count, properties: e.properties, recordSize: e.recordSize }));
  return {
    text: buf.toString('latin1', 0, byteLength),
    byteLength,
    elements: frozen,
    vertex: frozen[vertexIndex] as PlyElement,
    vertexIndex,
    vertexLine: vertex.line,
    vertexCountText: vertex.countText,
  };
}

/**
 * ヘッダだけを解析する(Bundle の頂点数を読む口と PlyCloud.parse が使う)。
 * end_header の行末が無い・形式が binary_little_endian 1.0 でない・リストの性質がある・必須の性質が無い・型が違うときは PLY_FORMAT。
 */
export function parsePlyHeader(bytes: Uint8Array, context?: PlyContext): PlyHeader {
  const { vertexIndex: _index, vertexLine: _line, vertexCountText: _countText, ...header } = parseHeaderInternal(bytes, context);
  return header;
}

function propertyOffset(element: PlyElement, name: string): number {
  // 必須の性質は parseHeaderInternal で在ることを確かめてある。
  return (element.properties.find((p) => p.name === name) as PlyProperty).offset;
}

export class PlyCloud {
  readonly header: PlyHeader;
  /** ヘッダの行(element vertex の行の数字だけを書き直すため)。 */
  #headerLines: readonly string[] = [];
  #vertexLine = -1;
  /** 元の件数の文字列の桁数(ゼロ詰めの桁を保つ)。 */
  #countDigits = 1;
  /** 頂点より前と後ろの要素のバイト列(元の view のまま写す)。 */
  #before: Buffer = Buffer.alloc(0);
  #after: Buffer = Buffer.alloc(0);
  readonly #recordSize: number;
  /** 位置と色の記録内の位置(性質の並びから求める)。 */
  readonly #offsets: { readonly x: number; readonly y: number; readonly z: number; readonly red: number; readonly green: number; readonly blue: number };
  #records: Buffer = Buffer.alloc(0);
  #count: number;
  /**
   * #records が自分のものか。parse の直後は入力の view で、最初に書く時に写す(読むだけなら写さず、入力の Buffer も書き換えない)。
   * replaceVertices で渡された Buffer は自分のものとして扱う(以後の書く口はその Buffer を書き換える)。
   */
  #ownsRecords = false;

  protected constructor(header: PlyHeader) {
    this.header = header;
    this.#recordSize = header.vertex.recordSize;
    this.#offsets = {
      x: propertyOffset(header.vertex, 'x'),
      y: propertyOffset(header.vertex, 'y'),
      z: propertyOffset(header.vertex, 'z'),
      red: propertyOffset(header.vertex, 'red'),
      green: propertyOffset(header.vertex, 'green'),
      blue: propertyOffset(header.vertex, 'blue'),
    };
    this.#count = header.vertex.count;
  }

  /** 解析する。ファイル長がヘッダ + Σ(要素の件数 × 記録の大きさ)と一致しなければ PLY_FORMAT。 */
  static parse(bytes: Buffer, context?: PlyContext): PlyCloud {
    const { vertexIndex, vertexLine, vertexCountText, ...header } = parseHeaderInternal(bytes, context);
    let expected = header.byteLength;
    let vertexStart = 0;
    header.elements.forEach((e, i) => {
      if (i === vertexIndex) vertexStart = expected;
      expected += e.count * e.recordSize;
    });
    if (expected !== bytes.length) throw plyError(context, 'length');
    const vertexEnd = vertexStart + header.vertex.count * header.vertex.recordSize;

    const cloud = new PlyCloud(header);
    cloud.#headerLines = header.text.split('\n');
    cloud.#vertexLine = vertexLine;
    cloud.#countDigits = vertexCountText.length;
    cloud.#before = bytes.subarray(header.byteLength, vertexStart);
    cloud.#after = bytes.subarray(vertexEnd);
    cloud.#records = bytes.subarray(vertexStart, vertexEnd);
    return cloud;
  }

  /** 頂点数。 */
  get vertexCount(): number {
    return this.#count;
  }

  /** 頂点の 1 記録の大きさ。 */
  get vertexRecordSize(): number {
    return this.#recordSize;
  }

  /** 頂点の記録の連続した Buffer(頂点数 × 記録の大きさ)。 */
  get vertexRecords(): Buffer {
    return this.#records;
  }

  /** 頂点 i の記録(vertexRecords の部分の view)。 */
  vertexRecord(i: number): Buffer {
    const at = this.#at(i);
    return this.#records.subarray(at, at + this.#recordSize);
  }

  getPosition(i: number): [number, number, number] {
    const at = this.#at(i);
    const o = this.#offsets;
    const r = this.#records;
    return [r.readFloatLE(at + o.x), r.readFloatLE(at + o.y), r.readFloatLE(at + o.z)];
  }

  setPosition(i: number, x: number, y: number, z: number): void {
    const at = this.#at(i);
    const o = this.#offsets;
    const r = this.#writable();
    r.writeFloatLE(x, at + o.x);
    r.writeFloatLE(y, at + o.y);
    r.writeFloatLE(z, at + o.z);
  }

  getColor(i: number): [number, number, number] {
    const at = this.#at(i);
    const o = this.#offsets;
    const r = this.#records;
    return [r.readUInt8(at + o.red), r.readUInt8(at + o.green), r.readUInt8(at + o.blue)];
  }

  setColor(i: number, r: number, g: number, b: number): void {
    const at = this.#at(i);
    const o = this.#offsets;
    const w = this.#writable();
    w.writeUInt8(r, at + o.red);
    w.writeUInt8(g, at + o.green);
    w.writeUInt8(b, at + o.blue);
  }

  /**
   * 頂点の記録を差し替える(02 のマスクの適用で使う。records の長さは count × 記録の大きさ)。
   * serialize はヘッダの element vertex の数字を、元の桁数に満たなければ左をゼロで詰めて書き直す。
   */
  replaceVertices(records: Buffer, count: number): void {
    if (!Number.isSafeInteger(count) || count < 0 || records.length !== count * this.#recordSize) {
      throw new RangeError(`replaceVertices: records の長さ ${records.length} が count ${count} × 記録の大きさ ${this.#recordSize} と合わない`);
    }
    this.#records = records;
    this.#count = count;
    this.#ownsRecords = true;
  }

  /** 書き戻す。頂点より前と後ろの要素のバイト列は元のまま写す。 */
  serialize(): Buffer {
    const lines = [...this.#headerLines];
    // 数字だけを置き換える(行の他の文字は元のまま)。
    const count = String(this.#count).padStart(this.#countDigits, '0');
    lines[this.#vertexLine] = (lines[this.#vertexLine] ?? '').replace(/\d+(?=\s*$)/, count);
    const header = Buffer.from(lines.join('\n'), 'latin1');
    return Buffer.concat([header, this.#before, this.#records, this.#after]);
  }

  /** 頂点 i の記録の始まり。範囲外は RangeError(呼び手の誤り)。 */
  #at(i: number): number {
    if (!Number.isInteger(i) || i < 0 || i >= this.#count) {
      throw new RangeError(`頂点の番号 ${i} が範囲外(頂点数 ${this.#count})`);
    }
    return i * this.#recordSize;
  }

  #writable(): Buffer {
    if (!this.#ownsRecords) {
      this.#records = Buffer.from(this.#records);
      this.#ownsRecords = true;
    }
    return this.#records;
  }
}
