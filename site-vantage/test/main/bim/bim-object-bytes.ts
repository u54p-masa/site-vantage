// オブジェクトの記録に属するファイル(GLB と印。詳細設計 §20.2.3)を試験の中で組む道具。本体の関数を通さない。
// makeGlb は §20.2.3 の構成(シーン 1・ノード 1・メッシュ 1・プリミティブ 1 の三角形、POSITION・COLOR_0・添字)の GLB、makeMarks は SVMK の印のファイル。

export interface GlbSpec {
  /** POSITION(glTF の座標の平らな列)。既定は三角形 1 つ。 */
  readonly positions?: readonly number[];
  /** COLOR_0 の 0〜255(colorComponents 成分ずつの平らな列)。既定は全部 200。 */
  readonly colors?: readonly number[];
  /** 添字の平らな列。既定は 0..頂点の数−1。 */
  readonly indices?: readonly number[];
  readonly index?: 16 | 32;
  readonly colorComponents?: 3 | 4;
}

const pad4 = (n: number): number => (n + 3) & ~3;

/** GLB を組む(JSON の塊は空白、BIN の塊は 0 で 4 の倍数へ詰める)。 */
export function makeGlb(spec: GlbSpec = {}): Uint8Array {
  const positions = spec.positions ?? [0, 0, 0, 1, 0, 0, 0, 1, 0];
  const n = positions.length / 3;
  const comps = spec.colorComponents ?? 3;
  const colors = spec.colors ?? new Array<number>(n * comps).fill(200);
  const indices = spec.indices ?? Array.from({ length: n }, (_, i) => i);
  const wide = (spec.index ?? 16) === 32;
  const posBytes = n * 12;
  const colBytes = pad4(n * comps);
  const idxBytes = pad4(indices.length * (wide ? 4 : 2));
  const bin = new Uint8Array(posBytes + colBytes + idxBytes);
  const dv = new DataView(bin.buffer);
  positions.forEach((v, i) => dv.setFloat32(i * 4, v, true));
  colors.forEach((v, i) => dv.setUint8(posBytes + i, v));
  indices.forEach((v, i) => (wide ? dv.setUint32(posBytes + colBytes + i * 4, v, true) : dv.setUint16(posBytes + colBytes + i * 2, v, true)));
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 }, indices: 2, mode: 4, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes },
      { buffer: 0, byteOffset: posBytes, byteLength: colBytes },
      { buffer: 0, byteOffset: posBytes + colBytes, byteLength: idxBytes },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min: [0, 0, 0], max: [0, 0, 0] },
      { bufferView: 1, componentType: 5121, normalized: true, count: n, type: comps === 3 ? 'VEC3' : 'VEC4' },
      { bufferView: 2, componentType: wide ? 5125 : 5123, count: indices.length, type: 'SCALAR' },
    ],
  };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = pad4(text.byteLength);
  const total = 12 + 8 + jsonLen + 8 + bin.byteLength;
  const out = new Uint8Array(total);
  const o = new DataView(out.buffer);
  o.setUint32(0, 0x46546c67, true);
  o.setUint32(4, 2, true);
  o.setUint32(8, total, true);
  o.setUint32(12, jsonLen, true);
  o.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jsonLen);
  out.set(text, 20);
  o.setUint32(20 + jsonLen, bin.byteLength, true);
  o.setUint32(24 + jsonLen, 0x004e4942, true);
  out.set(bin, 28 + jsonLen);
  return out;
}

/** 印のファイル(SVMK・版・面の数・印・4 バイトの詰め・距離)。 */
export function makeMarks(flags: readonly number[], distances: readonly number[] = flags.map(() => 0), version = 1): Uint8Array {
  const n = flags.length;
  const at = pad4(12 + n);
  const out = new Uint8Array(at + 4 * distances.length);
  const dv = new DataView(out.buffer);
  out.set([0x53, 0x56, 0x4d, 0x4b], 0);
  dv.setUint32(4, version, true);
  dv.setUint32(8, n, true);
  out.set(flags, 12);
  distances.forEach((d, i) => dv.setFloat32(at + 4 * i, d, true));
  return out;
}
