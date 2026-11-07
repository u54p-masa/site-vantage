// 試験の中で組む小さな GLB(詳細設計 §67.13)。glb-to-occt.ts と導入のジョブ・変換の実行の試験が使う。
export interface PrimSpec {
  readonly positions: readonly number[];
  readonly normals?: readonly number[];
  readonly indices?: readonly number[];
  readonly indexType?: 5121 | 5123 | 5125;
  readonly material?: number;
  readonly mode?: number;
}

export interface MeshSpec {
  readonly name?: string;
  readonly primitives: readonly PrimSpec[];
}

export interface GlbSpec {
  readonly nodes: readonly Record<string, unknown>[];
  readonly meshes: readonly MeshSpec[];
  readonly scene?: { readonly name?: string; readonly nodes: readonly number[] } | null;
  readonly materials?: readonly Record<string, unknown>[];
  /** JSON に足す・上書きする項目。 */
  readonly extra?: Record<string, unknown>;
}

/** JSON と BIN から GLB のバイト列を組む(BIN が null なら JSON のチャンクだけ)。 */
export function glbFromParts(json: unknown, bin: Uint8Array | null): Uint8Array {
  const pad = (n: number): number => (4 - (n % 4)) % 4;
  let text = JSON.stringify(json);
  text += ' '.repeat(pad(Buffer.byteLength(text)));
  const jsonBytes = Buffer.from(text, 'utf8');
  const binBytes = bin === null ? null : Buffer.concat([Buffer.from(bin), Buffer.alloc(pad(bin.length))]);
  const total = 12 + 8 + jsonBytes.length + (binBytes === null ? 0 : 8 + binBytes.length);
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonBytes.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonBytes.copy(out, 20);
  if (binBytes !== null) {
    const at = 20 + jsonBytes.length;
    out.writeUInt32LE(binBytes.length, at);
    out.writeUInt32LE(0x004e4942, at + 4);
    binBytes.copy(out, at + 8);
  }
  return new Uint8Array(out);
}

/** メッシュとノードの記述から GLB を組む(accessor は 1 つごとに bufferView を 1 つ持つ)。 */
export function buildGlb(spec: GlbSpec): Uint8Array {
  const chunks: Buffer[] = [];
  let length = 0;
  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const push = (data: Buffer, accessor: Record<string, unknown>): number => {
    const padding = (4 - (length % 4)) % 4;
    if (padding > 0) {
      chunks.push(Buffer.alloc(padding));
      length += padding;
    }
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: data.length });
    chunks.push(data);
    length += data.length;
    accessors.push({ bufferView: bufferViews.length - 1, ...accessor });
    return accessors.length - 1;
  };
  const floats = (values: readonly number[]): Buffer => Buffer.from(new Float32Array(values).buffer);
  const meshes = spec.meshes.map((m) => ({
    ...(m.name === undefined ? {} : { name: m.name }),
    primitives: m.primitives.map((p) => {
      const attributes: Record<string, number> = { POSITION: push(floats(p.positions), { componentType: 5126, count: p.positions.length / 3, type: 'VEC3' }) };
      if (p.normals !== undefined) attributes['NORMAL'] = push(floats(p.normals), { componentType: 5126, count: p.normals.length / 3, type: 'VEC3' });
      const prim: Record<string, unknown> = { attributes, ...(p.mode === undefined ? {} : { mode: p.mode }), ...(p.material === undefined ? {} : { material: p.material }) };
      if (p.indices !== undefined) {
        const type = p.indexType ?? 5123;
        const data = type === 5121 ? Buffer.from(new Uint8Array(p.indices)) : type === 5123 ? Buffer.from(new Uint16Array(p.indices).buffer) : Buffer.from(new Uint32Array(p.indices).buffer);
        prim['indices'] = push(data, { componentType: type, count: p.indices.length, type: 'SCALAR' });
      }
      return prim;
    }),
  }));
  const bin = Buffer.concat(chunks);
  const json: Record<string, unknown> = {
    asset: { version: '2.0' },
    ...(spec.scene === null ? {} : { scene: 0, scenes: [spec.scene ?? { nodes: spec.nodes.map((_, i) => i) }] }),
    nodes: spec.nodes,
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
    ...(spec.materials === undefined ? {} : { materials: spec.materials }),
    ...spec.extra,
  };
  return glbFromParts(json, bin.length === 0 ? null : bin);
}

/** 三角形 2 枚の四角(頂点 4。z = 0 と z = 1 にまたがる)。 */
export const QUAD: PrimSpec = {
  positions: [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1],
  normals: [0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0],
  indices: [0, 1, 2, 0, 2, 3],
};

/** 1 つのノード・1 つのメッシュの GLB(導入の確かめと変換の偽の子が書く)。 */
export const quadGlb = (): Uint8Array => buildGlb({ scene: { name: 'S', nodes: [0] }, nodes: [{ name: 'N', mesh: 0 }], meshes: [{ name: 'M', primitives: [QUAD] }] });
