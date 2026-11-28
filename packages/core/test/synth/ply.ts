// 合成の PLY(詳細設計 §2.5・§5.7)。既定は頂点 5 件(float x, y, z・uchar red, green, blue・float nx, ny, nz・float curvature。
// 1 記録 31 バイト)、件数はゼロ詰め 10 桁、後ろに camera 要素 1 件。

const TYPE_SIZE: Readonly<Record<string, number>> = {
  char: 1, uchar: 1, short: 2, ushort: 2, int: 4, uint: 4, float: 4, double: 8,
  int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, float32: 4, float64: 8,
};

export interface SynthPlyProperty {
  readonly name: string;
  readonly type: string;
  /** リストの性質(property list <countType> <itemType> <name>)。 */
  readonly list?: { readonly countType: string; readonly itemType: string };
}

export interface SynthPlyElement {
  readonly name: string;
  readonly properties: readonly SynthPlyProperty[];
  /** 記録ごとの値(性質の順。リストの性質は配列)。 */
  readonly records: readonly (readonly (number | readonly number[])[])[];
  /** ヘッダに書く件数の文字列(既定は件数の 10 進)。 */
  readonly countText?: string;
}

export interface BuildPlyOptions {
  /** 既定 'binary_little_endian 1.0'。 */
  readonly format?: string;
  readonly comments?: readonly string[];
  readonly elements: readonly SynthPlyElement[];
  /** end_header の行を書かない変種。 */
  readonly omitEndHeader?: boolean;
  /** ファイル長の変種(負なら末尾を削り、正なら 0 を足す)。 */
  readonly lengthDelta?: number;
}

export interface SynthPlyLayout {
  readonly bytes: Buffer;
  /** ヘッダのバイト数(end_header の \n まで)。 */
  readonly headerLength: number;
  /** 要素ごとのデータの始まりと 1 記録の大きさ。 */
  readonly elements: readonly { readonly name: string; readonly offset: number; readonly recordSize: number; readonly count: number }[];
}

function writeValue(buf: Buffer, at: number, type: string, v: number): number {
  switch (type) {
    case 'char': case 'int8': buf.writeInt8(v, at); return 1;
    case 'uchar': case 'uint8': buf.writeUInt8(v, at); return 1;
    case 'short': case 'int16': buf.writeInt16LE(v, at); return 2;
    case 'ushort': case 'uint16': buf.writeUInt16LE(v, at); return 2;
    case 'int': case 'int32': buf.writeInt32LE(v, at); return 4;
    case 'uint': case 'uint32': buf.writeUInt32LE(v, at); return 4;
    case 'float': case 'float32': buf.writeFloatLE(v, at); return 4;
    case 'double': case 'float64': buf.writeDoubleLE(v, at); return 8;
    default: throw new Error(`buildPly: 知らない型 ${type}`);
  }
}

/** 要素と性質を自由に組んだ PLY を作る。 */
export function buildPly(options: BuildPlyOptions): SynthPlyLayout {
  const lines = ['ply', `format ${options.format ?? 'binary_little_endian 1.0'}`];
  for (const c of options.comments ?? []) lines.push(`comment ${c}`);
  for (const e of options.elements) {
    lines.push(`element ${e.name} ${e.countText ?? String(e.records.length)}`);
    for (const p of e.properties) {
      lines.push(p.list ? `property list ${p.list.countType} ${p.list.itemType} ${p.name}` : `property ${p.type} ${p.name}`);
    }
  }
  if (!options.omitEndHeader) lines.push('end_header');
  const header = Buffer.from(lines.join('\n') + '\n', 'ascii');

  const parts: Buffer[] = [header];
  const layout: { name: string; offset: number; recordSize: number; count: number }[] = [];
  let pos = header.length;
  for (const e of options.elements) {
    const fixed = e.properties.every((p) => !p.list);
    const recordSize = fixed ? e.properties.reduce((s, p) => s + (TYPE_SIZE[p.type] ?? 0), 0) : -1;
    layout.push({ name: e.name, offset: pos, recordSize, count: e.records.length });
    for (const r of e.records) {
      const chunks: Buffer[] = [];
      e.properties.forEach((p, i) => {
        const v = r[i] ?? 0;
        if (p.list) {
          const items = Array.isArray(v) ? (v as readonly number[]) : [v as number];
          const b = Buffer.alloc((TYPE_SIZE[p.list.countType] ?? 0) + items.length * (TYPE_SIZE[p.list.itemType] ?? 0));
          let at = writeValue(b, 0, p.list.countType, items.length);
          for (const it of items) at += writeValue(b, at, p.list.itemType, it);
          chunks.push(b);
        } else {
          const b = Buffer.alloc(TYPE_SIZE[p.type] ?? 0);
          writeValue(b, 0, p.type, v as number);
          chunks.push(b);
        }
      });
      const rec = Buffer.concat(chunks);
      parts.push(rec);
      pos += rec.length;
    }
  }
  let bytes = Buffer.concat(parts);
  const delta = options.lengthDelta ?? 0;
  if (delta < 0) bytes = bytes.subarray(0, bytes.length + delta);
  else if (delta > 0) bytes = Buffer.concat([bytes, Buffer.alloc(delta)]);
  return { bytes, headerLength: header.length, elements: layout };
}

export interface SynthPlyVertex {
  readonly position: readonly [number, number, number];
  readonly color: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
  readonly curvature: number;
}

/** 既定の頂点 5 件(test-unit/ply.yml の UT-100 の値を含む)。 */
export const DEFAULT_PLY_VERTICES: readonly SynthPlyVertex[] = [
  { position: [1.5, -2.25, 3], color: [255, 0, 128], normal: [0, 0, 1], curvature: 0.125 },
  { position: [10, 20, 30], color: [1, 2, 3], normal: [1, 0, 0], curvature: 0.25 },
  { position: [-4, 5.5, -6], color: [10, 20, 30], normal: [0, 1, 0], curvature: 0.5 },
  { position: [0.1, 0.2, 0.3], color: [100, 150, 200], normal: [0.6, 0.8, 0], curvature: 0.75 },
  { position: [-1e6, 0, 1e-3], color: [0, 255, 1], normal: [0, -1, 0], curvature: 1 },
];

/** 既定の頂点の性質の並び。 */
export const DEFAULT_PLY_VERTEX_PROPERTIES: readonly SynthPlyProperty[] = [
  { name: 'x', type: 'float' },
  { name: 'y', type: 'float' },
  { name: 'z', type: 'float' },
  { name: 'red', type: 'uchar' },
  { name: 'green', type: 'uchar' },
  { name: 'blue', type: 'uchar' },
  { name: 'nx', type: 'float' },
  { name: 'ny', type: 'float' },
  { name: 'nz', type: 'float' },
  { name: 'curvature', type: 'float' },
];

/** camera 要素(1 件・float の 3 性質)。 */
export const CAMERA_ELEMENT: SynthPlyElement = {
  name: 'camera',
  properties: [
    { name: 'view_px', type: 'float' },
    { name: 'view_py', type: 'float' },
    { name: 'view_pz', type: 'float' },
  ],
  records: [[0.5, 1.5, 2.5]],
};

export interface MakePlyOptions {
  readonly vertices?: readonly SynthPlyVertex[];
  /** ヘッダの頂点数のゼロ詰めの桁数(既定 10。1 なら詰めない)。 */
  readonly countDigits?: number;
  /** 頂点の性質の並び(既定は DEFAULT_PLY_VERTEX_PROPERTIES)。 */
  readonly vertexProperties?: readonly SynthPlyProperty[];
  /** camera 要素を後ろに置く(既定 true)。 */
  readonly camera?: boolean;
  /** 頂点より前に置く要素。 */
  readonly before?: readonly SynthPlyElement[];
  /** リストの性質を持つ face 要素を後ろに足す変種。 */
  readonly listElement?: boolean;
  readonly format?: string;
  readonly comments?: readonly string[];
  readonly omitEndHeader?: boolean;
  readonly lengthDelta?: number;
}

export interface SynthPly extends SynthPlyLayout {
  readonly vertices: readonly SynthPlyVertex[];
  /** 頂点の記録の始まり。 */
  readonly vertexOffset: number;
  readonly vertexRecordSize: number;
}

function vertexValue(v: SynthPlyVertex, name: string): number {
  switch (name) {
    case 'x': return v.position[0];
    case 'y': return v.position[1];
    case 'z': return v.position[2];
    case 'red': return v.color[0];
    case 'green': return v.color[1];
    case 'blue': return v.color[2];
    case 'nx': return v.normal[0];
    case 'ny': return v.normal[1];
    case 'nz': return v.normal[2];
    case 'curvature': return v.curvature;
    default: return 0;
  }
}

export function makePly(options: MakePlyOptions = {}): SynthPly {
  const vertices = options.vertices ?? DEFAULT_PLY_VERTICES;
  const props = options.vertexProperties ?? DEFAULT_PLY_VERTEX_PROPERTIES;
  const digits = options.countDigits ?? 10;
  const vertexElement: SynthPlyElement = {
    name: 'vertex',
    properties: props,
    records: vertices.map((v) => props.map((p) => vertexValue(v, p.name))),
    countText: String(vertices.length).padStart(digits, '0'),
  };
  const elements: SynthPlyElement[] = [...(options.before ?? []), vertexElement];
  if (options.listElement) {
    elements.push({
      name: 'face',
      properties: [{ name: 'vertex_indices', type: 'int', list: { countType: 'uchar', itemType: 'int' } }],
      records: [[[0, 1, 2]]],
    });
  }
  if (options.camera ?? true) elements.push(CAMERA_ELEMENT);
  const layout = buildPly({
    elements,
    ...(options.format !== undefined ? { format: options.format } : {}),
    ...(options.comments !== undefined ? { comments: options.comments } : {}),
    ...(options.omitEndHeader !== undefined ? { omitEndHeader: options.omitEndHeader } : {}),
    ...(options.lengthDelta !== undefined ? { lengthDelta: options.lengthDelta } : {}),
  });
  const v = layout.elements.find((e) => e.name === 'vertex');
  return { ...layout, vertices, vertexOffset: v?.offset ?? -1, vertexRecordSize: v?.recordSize ?? -1 };
}
