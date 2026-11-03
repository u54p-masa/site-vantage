// 3D モデルのローダと層の試験の偽と検体(詳細設計 §14.11.1)。web-ifc・occt の worker は実物の型から導出した偽で、wasm を読まない。
import { DOMParser as XmlDomParser } from '@xmldom/xmldom';
import { strToU8, zipSync } from 'fflate';
import { vi } from 'vitest';
import type { FlatMesh, IfcGeometry, PlacedGeometry } from 'web-ifc';
import type { IfcApiPort } from '../../../../src/renderer/view/model3d/ifc-loader.ts';
import type { OcctWorker } from '../../../../src/renderer/view/model3d/occt-loader.ts';
import type { OcctReadResult, OcctWorkerRequest, OcctWorkerResponse } from '../../../../src/renderer/view/model3d/occt.worker.ts';

/** 偽の IfcAPI(三角形 1 つのジオメトリを 1 つ流す)。呼ばれた回数を見る。 */
export function fakeIfcApi() {
  let nextModel = 1;
  const geometry: Pick<IfcGeometry, 'GetVertexData' | 'GetVertexDataSize' | 'GetIndexData' | 'GetIndexDataSize' | 'delete'> = {
    GetVertexData: () => 0,
    GetVertexDataSize: () => 18,
    GetIndexData: () => 0,
    GetIndexDataSize: () => 3,
    delete: () => undefined,
  };
  const placed: PlacedGeometry = { color: { x: 1, y: 0, z: 0, w: 1 }, geometryExpressID: 7, flatTransformation: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };
  const flatMesh = { expressID: 3, geometries: { size: () => 1, get: () => placed }, delete: () => undefined } as unknown as FlatMesh;
  const api = {
    SetWasmPath: vi.fn<IfcApiPort['SetWasmPath']>(),
    Init: vi.fn<IfcApiPort['Init']>(async () => undefined),
    OpenModel: vi.fn<IfcApiPort['OpenModel']>(() => nextModel++),
    CloseModel: vi.fn<IfcApiPort['CloseModel']>(),
    StreamAllMeshes: vi.fn<IfcApiPort['StreamAllMeshes']>((_id, cb) => cb(flatMesh, 0, 1)),
    StreamAllMeshesWithTypes: vi.fn<IfcApiPort['StreamAllMeshesWithTypes']>(),
    GetTypeCodeFromName: vi.fn<IfcApiPort['GetTypeCodeFromName']>(() => 3124254112),
    GetGeometry: vi.fn<IfcApiPort['GetGeometry']>(() => geometry as IfcGeometry),
    GetVertexArray: vi.fn<IfcApiPort['GetVertexArray']>(() => new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1])),
    GetIndexArray: vi.fn<IfcApiPort['GetIndexArray']>(() => new Uint32Array([0, 1, 2])),
  } satisfies IfcApiPort;
  return api;
}

/** 偽の occt の worker。作った数・terminate・postMessage の transfer を数え、応答を 1 つずつ返す。 */
export function fakeOcctWorkers() {
  const workers: {
    worker: OcctWorker;
    posted: { message: OcctWorkerRequest; transfer: Transferable[] | undefined }[];
    terminated: () => number;
    reply: (response: OcctWorkerResponse) => void;
    crash: (message?: string) => void;
  }[] = [];
  const create = (): OcctWorker => {
    const listeners = new Map<string, ((e: unknown) => void)[]>();
    const posted: { message: OcctWorkerRequest; transfer: Transferable[] | undefined }[] = [];
    const terminate = vi.fn();
    const worker: OcctWorker = {
      postMessage: ((message: OcctWorkerRequest, transfer?: Transferable[]) => posted.push({ message, transfer })) as OcctWorker['postMessage'],
      addEventListener: ((type: string, l: (e: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), l])) as OcctWorker['addEventListener'],
      terminate,
    };
    workers.push({
      worker,
      posted,
      terminated: () => terminate.mock.calls.length,
      reply: (response) => listeners.get('message')?.forEach((l) => l({ data: response })),
      crash: (message = '') => listeners.get('error')?.forEach((l) => l({ message })),
    });
    return worker;
  };
  /** terminate されていない worker の数。 */
  const alive = () => workers.filter((w) => w.terminated() === 0).length;
  return { create, workers, alive };
}

/** 三角形 1 つの occt の結果。 */
export function occtResult(name = 'part'): OcctReadResult {
  return {
    success: true,
    root: { name: 'root', meshes: [0], children: [] },
    meshes: [{ name, attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 2] }, color: [0.5, 0.5, 0.5] }],
  };
}

/** 1 文字 = 1 バイトでバイト列にする。 */
export function bytesOf(text: string): ArrayBuffer {
  return strToU8(text).buffer as ArrayBuffer;
}

export const OBJ_TEXT = 'mtllib a.mtl\nusemtl m\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';

export const PLY_TEXT = 'ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n';

export const STL_TEXT = 'solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid a\n';

/** 三角形 1 つのメッシュと、外の画像 `tex.png` を相対の名前で指す材質を持つ DAE。 */
export const DAE_TEXT = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset><unit name="meter" meter="1"/><up_axis>Y_UP</up_axis></asset>
  <library_images><image id="img"><init_from>tex.png</init_from></image></library_images>
  <library_effects><effect id="fx"><profile_COMMON>
    <newparam sid="surf"><surface type="2D"><init_from>img</init_from></surface></newparam>
    <newparam sid="samp"><sampler2D><source>surf</source></sampler2D></newparam>
    <technique sid="common"><phong><diffuse><texture texture="samp" texcoord="UV"/></diffuse></phong></technique>
  </profile_COMMON></effect></library_effects>
  <library_materials><material id="mat" name="mat"><instance_effect url="#fx"/></material></library_materials>
  <library_geometries><geometry id="geo"><mesh>
    <source id="pos"><float_array id="pos-a" count="9">0 0 0 1 0 0 0 1 0</float_array>
      <technique_common><accessor source="#pos-a" count="3" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
    <vertices id="vtx"><input semantic="POSITION" source="#pos"/></vertices>
    <triangles material="m" count="1"><input semantic="VERTEX" source="#vtx" offset="0"/><p>0 1 2</p></triangles>
  </mesh></geometry></library_geometries>
  <library_visual_scenes><visual_scene id="Scene" name="Scene"><node id="n1" name="n1">
    <instance_geometry url="#geo"><bind_material><technique_common><instance_material symbol="m" target="#mat"/></technique_common></bind_material></instance_geometry>
  </node></visual_scene></library_visual_scenes>
  <scene><instance_visual_scene url="#Scene"/></scene>
</COLLADA>`;

/** 三角形 1 つの GLB(画像を持たない)。 */
export function glbBytes(): ArrayBuffer {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'tri' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: positions.byteLength }],
    buffers: [{ byteLength: positions.byteLength }],
  };
  let jsonText = JSON.stringify(json);
  while (jsonText.length % 4 !== 0) jsonText += ' ';
  const jsonBytes = strToU8(jsonText);
  const bin = new Uint8Array(positions.buffer);
  const total = 12 + 8 + jsonBytes.length + 8 + bin.length;
  const out = new ArrayBuffer(total);
  const view = new DataView(out);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out, 20, jsonBytes.length).set(jsonBytes);
  const binAt = 20 + jsonBytes.length;
  view.setUint32(binAt, bin.length, true);
  view.setUint32(binAt + 4, 0x004e4942, true);
  new Uint8Array(out, binAt + 8, bin.length).set(bin);
  return out;
}

/** package://robot/meshes/a.stl と b.obj を指す URDF に、meshes/a.stl だけを入れた ZIP。 */
export function urdfZipBytes(): Uint8Array {
  const urdf = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"><visual><geometry><mesh filename="package://robot/meshes/a.stl"/></geometry></visual></link>
  <link name="arm"><visual><geometry><mesh filename="package://robot/meshes/b.obj"/></geometry></visual></link>
  <joint name="j" type="revolute"><parent link="base"/><child link="arm"/><axis xyz="0 0 1"/><limit lower="0" upper="1"/></joint>
</robot>`;
  return zipSync({ 'urdf/robot.urdf': strToU8(urdf), 'meshes/a.stl': strToU8(STL_TEXT) });
}

/**
 * Node に無い DOMParser を @xmldom/xmldom で置く(ColladaLoader と urdf-loader が使う)。xmldom に無い `children` と、
 * `[属性="値"]`・`タグ[属性="値"]` の形だけの `querySelector` を足す。戻り値で元に戻す。
 */
export function installDomParser(): () => void {
  const previous = (globalThis as { DOMParser?: unknown }).DOMParser;
  const sample = new XmlDomParser().parseFromString('<a><b/></a>', 'text/xml');
  const protos = [Object.getPrototypeOf(sample.documentElement) as object, Object.getPrototypeOf(sample) as object];
  const childrenOf = (node: Node): Element[] => Array.from(node.childNodes).filter((n): n is Element => n.nodeType === 1);
  const querySelector = function (this: Node, selector: string): Element | null {
    const m = /^([\w:-]*)\[([\w:-]+)="([^"]*)"\]$/.exec(selector);
    if (m === null) throw new Error(`unsupported selector: ${selector}`);
    const [, tag, attr, value] = m;
    const stack = [...childrenOf(this)];
    while (stack.length > 0) {
      const el = stack.shift()!;
      if ((tag === '' || el.nodeName === tag) && el.getAttribute(attr!) === value) return el;
      stack.unshift(...childrenOf(el));
    }
    return null;
  };
  for (const proto of protos) {
    if (!Object.getOwnPropertyDescriptor(proto, 'children')) {
      Object.defineProperty(proto, 'children', { configurable: true, get(this: Node) { return childrenOf(this); } });
    }
    if (!('querySelector' in proto)) Object.defineProperty(proto, 'querySelector', { configurable: true, value: querySelector });
  }
  class DomParser {
    parseFromString(text: string, type: string): Document {
      return new XmlDomParser({ onError: () => undefined } as never).parseFromString(text, type) as unknown as Document;
    }
  }
  const g = globalThis as { DOMParser?: unknown; Document?: unknown; Element?: unknown };
  const previousDocument = g.Document;
  const previousElement = g.Element;
  // urdf-loader は文字列か Document・Element かを instanceof で見分ける
  g.Document ??= (protos[1] as { constructor: unknown }).constructor;
  g.Element ??= (protos[0] as { constructor: unknown }).constructor;
  g.DOMParser = DomParser;
  return () => {
    g.DOMParser = previous;
    g.Document = previousDocument;
    g.Element = previousElement;
  };
}

/** Node に無い document の代わり(three の ImageLoader が img を作る口だけ)。画像の URL を記録する。 */
export function installImageDocument(): { srcs: string[]; restore: () => void } {
  const srcs: string[] = [];
  const previous = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    createElementNS: () => ({
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      set src(value: string) {
        srcs.push(value);
      },
    }),
  };
  return {
    srcs,
    restore: () => {
      (globalThis as { document?: unknown }).document = previous;
    },
  };
}
