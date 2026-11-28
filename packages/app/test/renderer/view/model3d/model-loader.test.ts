// model-loader.ts と file-types.ts(詳細設計 §14.5.1、機能設計 §13.17)。three の解析は実物を WebGL の無い Node で動かし、
// web-ifc・occt の worker・URDF は偽か実物を差し替えて、wasm を読まない。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoxGeometry, DoubleSide, Group, LoadingManager, Mesh, MeshBasicMaterial, MeshPhongMaterial, type Object3D } from 'three';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { ACCEPTED_MODEL_EXTENSIONS, acceptedModelFileTypes, modelExtensionOf } from '../../../../src/renderer/view/model3d/file-types.ts';
import { isCadDaeNoSceneError } from '../../../../src/renderer/view/model3d/file-validation.ts';
import { IfcLoader } from '../../../../src/renderer/view/model3d/ifc-loader.ts';
import {
  EMPTY_DATA_URL,
  ModelLoader,
  type ModelLoaderDeps,
  UnsupportedModelFormatError,
  createModelLoadingManager,
  createPlyMaterial,
  isModelLoadAborted,
  rewriteResourceUrl,
} from '../../../../src/renderer/view/model3d/model-loader.ts';
import { OcctLoader } from '../../../../src/renderer/view/model3d/occt-loader.ts';
import { OcctConvertSwitch } from '../../../../src/renderer/view/model3d/occt-convert-switch.ts';
import { UrdfLoader } from '../../../../src/renderer/view/model3d/urdf-loader.ts';
import { DAE_TEXT, OBJ_TEXT, PLY_TEXT, bytesOf, fakeIfcApi, fakeOcctWorkers, glbBytes, installDomParser, installImageDocument, occtResult, urdfZipBytes } from './model3d-fakes.ts';

/** 形式別のローダの偽(実物の型の口だけ)。 */
function fakeDeps() {
  const ifc = { load: vi.fn<ModelLoaderDeps['ifc']['load']>(async () => new Group()) };
  const occt = { convert: vi.fn<ModelLoaderDeps['occt']['convert']>(async () => ({ result: occtResult(), record: { method: 'wasm', ms: 1, fallback: null } })) };
  const urdf = { load: vi.fn<ModelLoaderDeps['urdf']['load']>(async () => new Group() as never) };
  const deps: ModelLoaderDeps = { ifc, occt, urdf };
  return { deps, ifc, occt, urdf };
}

/** three の解析(prototype)を見張る。 */
function spyParsers() {
  return {
    obj: vi.spyOn(OBJLoader.prototype, 'parse').mockImplementation(() => new Group()),
    ply: vi.spyOn(PLYLoader.prototype, 'parse').mockImplementation(() => new BoxGeometry()),
    glb: vi.spyOn(GLTFLoader.prototype, 'parseAsync').mockImplementation(async () => ({ scene: new Group() }) as never),
    fbx: vi.spyOn(FBXLoader.prototype, 'parse').mockImplementation(() => new Group()),
    dae: vi.spyOn(ColladaLoader.prototype, 'parse').mockImplementation(() => ({ scene: new Group(), kinematics: { joints: {} } }) as never),
  };
}

const live = () => new AbortController().signal;

let restoreDom: () => void = () => undefined;
beforeEach(() => {
  restoreDom = installDomParser();
});
afterEach(() => {
  restoreDom();
  vi.restoreAllMocks();
});

describe('model-loader', () => {
  it('UT-1430 13 の拡張子を形式ごとの解析へ振り分け、json と gltf は解析の前に失敗にする', async () => {
    const { deps, ifc, occt, urdf } = fakeDeps();
    const parsers = spyParsers();
    const loader = new ModelLoader(deps);
    const calls = () => [parsers.obj, parsers.ply, parsers.glb, parsers.fbx, parsers.dae, ifc.load, occt.convert, urdf.load].map((s) => s.mock.calls.length);
    const expected: Record<string, number> = { obj: 0, ply: 1, glb: 2, fbx: 3, dae: 4, ifc: 5, step: 6, stp: 6, iges: 6, igs: 6, brep: 6, brp: 6, zip: 7 };
    // 3. 表はテナントの設定を読まず、常に 13
    expect(ACCEPTED_MODEL_EXTENSIONS).toHaveLength(13);
    expect(acceptedModelFileTypes().extensions).toEqual(ACCEPTED_MODEL_EXTENSIONS);
    expect(acceptedModelFileTypes().accept).toBe('.glb, .ifc, .step, .stp, .iges, .igs, .brep, .brp, .zip, .obj, .ply, .fbx, .dae');
    expect(Object.keys(expected).sort()).toEqual([...ACCEPTED_MODEL_EXTENSIONS].sort());
    // 1. 表の拡張子(大文字の形も)は対応する 1 つの解析だけ
    for (const ext of ACCEPTED_MODEL_EXTENSIONS) {
      for (const form of [ext, ext.toUpperCase()]) {
        const before = calls();
        await loader.load(form, bytesOf('x'), live());
        const after = calls();
        const changed = after.map((n, i) => n - before[i]!);
        expect(changed.filter((d) => d !== 0)).toEqual([1]);
        expect(changed[expected[ext]!]).toBe(1);
      }
    }
    // 2. json・gltf・表に無い拡張子はどの解析も呼ばずに失敗
    const before = calls();
    for (const ext of ['json', 'gltf', 'GLTF', 'stl', 'txt', '']) {
      await expect(loader.load(ext, bytesOf('{}'), live())).rejects.toBeInstanceOf(UnsupportedModelFormatError);
    }
    expect(calls()).toEqual(before);
    expect(modelExtensionOf('JSON')).toBeNull();
  });

  it('UT-1431 形式ごとにバイト列から解析し、取得を呼ばない', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const objectUrl = vi.spyOn(URL, 'createObjectURL');
    const workers = fakeOcctWorkers();
    const ifcApi = fakeIfcApi();
    const occt = new OcctLoader({ createWorker: workers.create, wasmBaseUrl: () => 'app://site-vantage/wasm/occt/' });
    const loader = new ModelLoader({ ifc: new IfcLoader(ifcApi), occt: new OcctConvertSwitch({ native: null, wasm: occt }), urdf: new UrdfLoader() });
    const objParse = vi.spyOn(OBJLoader.prototype, 'parse');
    const daeParse = vi.spyOn(ColladaLoader.prototype, 'parse');
    const plyParse = vi.spyOn(PLYLoader.prototype, 'parse');
    const fbxParse = vi.spyOn(FBXLoader.prototype, 'parse').mockImplementation(() => new Group());
    const glbParse = vi.spyOn(GLTFLoader.prototype, 'parseAsync');
    const image = installImageDocument();
    try {
      // 1. OBJ・DAE は文字列で parse(text, '')、PLY・FBX は ArrayBuffer で parse、GLB は parseAsync
      const obj = await loader.load('obj', bytesOf(OBJ_TEXT), live());
      expect(objParse.mock.calls[0]![0]).toBe(OBJ_TEXT);
      const dae = await loader.load('dae', bytesOf(DAE_TEXT), live());
      expect(daeParse.mock.calls[0]).toEqual([DAE_TEXT, '']);
      const ply = await loader.load('ply', bytesOf(PLY_TEXT), live());
      expect(plyParse.mock.calls[0]![0]).toBeInstanceOf(ArrayBuffer);
      await loader.load('fbx', bytesOf('; FBX 7.4.0 project file'), live());
      expect(fbxParse.mock.calls[0]![0]).toBeInstanceOf(ArrayBuffer);
      expect(fbxParse.mock.calls[0]![1]).toBe('');
      const glb = await loader.load('glb', glbBytes(), live());
      expect(glbParse.mock.calls[0]![0]).toBeInstanceOf(ArrayBuffer);
      expect(glbParse.mock.calls[0]![1]).toBe('');
      // 2. IFC は OpenModel にバイト列を渡し、IfcAPI は 2 回の読みで同じ 1 つ
      const ifcBytes = bytesOf('ISO-10303-21;');
      await loader.load('ifc', ifcBytes, live());
      await loader.load('IFC', ifcBytes, live());
      expect(ifcApi.OpenModel).toHaveBeenCalledTimes(2);
      expect(ifcApi.OpenModel.mock.calls[0]![0]).toEqual(new Uint8Array(ifcBytes));
      expect(ifcApi.Init).toHaveBeenCalledTimes(1);
      // STEP は worker で変換
      const step = loader.load('step', bytesOf('ISO-10303-21;'), live());
      await vi.waitFor(() => expect(workers.workers).toHaveLength(1));
      workers.workers[0]!.reply({ success: true, result: occtResult() });
      const stepResult = await step;
      const zip = await loader.load('zip', urdfZipBytes().buffer as ArrayBuffer, live());
      // 3. 取得と object URL の生成を呼ばない
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(objectUrl).not.toHaveBeenCalled();
      // 4. 戻りは root を持ち、occtResult は STEP だけ
      for (const r of [obj, dae, ply, glb, zip]) {
        expect(r.root).toBeDefined();
        expect(r.occtResult).toBeNull();
      }
      expect(stepResult.occtResult).toEqual(occtResult());
      expect(stepResult.root.children).toHaveLength(1);
    } finally {
      image.restore();
      vi.unstubAllGlobals();
    }
  });

  it('UT-1432 ローダとその入口の原文は fetch と createObjectURL を呼ばない', () => {
    for (const name of ['model-loader.ts', 'ifc-loader.ts', 'occt-loader.ts', 'urdf-loader.ts', 'urdf-extract.ts']) {
      const text = readFileSync(join(process.cwd(), 'src/renderer/view/model3d', name), 'utf8');
      expect(text, name).not.toMatch(/fetch\s*\(/);
      expect(text, name).not.toContain('createObjectURL');
    }
  });

  it('UT-1433 テクスチャの URL は blob: と data: だけを残し、他を空の data: に替える', async () => {
    // 1・2. 書き換えの関数
    expect(rewriteResourceUrl('blob:app://site-vantage/x')).toBe('blob:app://site-vantage/x');
    expect(rewriteResourceUrl('data:image/png;base64,AA')).toBe('data:image/png;base64,AA');
    for (const url of ['tex.png', '../tex.png', 'app://site-vantage/a.png', 'https://example.com/a.png', 'file:///c:/a.png', '//example.com/a.png', '']) {
      expect(rewriteResourceUrl(url), url).toBe(EMPTY_DATA_URL);
    }
    const manager = createModelLoadingManager();
    expect(manager.resolveURL('tex.png')).toBe(EMPTY_DATA_URL);
    expect(manager.resolveURL('blob:app://site-vantage/x')).toBe('blob:app://site-vantage/x');

    // 3. 外の画像を相対の名前で指す DAE を読むと、画像の要求は空の data: だけで、読み込みは失敗しない
    const { deps } = fakeDeps();
    const loader = new ModelLoader(deps);
    const image = installImageDocument();
    try {
      const dae = await loader.load('dae', bytesOf(DAE_TEXT), live());
      expect(image.srcs.length).toBeGreaterThan(0);
      expect(image.srcs.every((s) => s === EMPTY_DATA_URL)).toBe(true);
      let meshes = 0;
      dae.root.traverse((n) => {
        if ((n as Mesh).isMesh) meshes++;
      });
      expect(meshes).toBe(1);
    } finally {
      image.restore();
    }
    // OBJ は .mtl を読まず、材質に画像が載らない
    const obj = await loader.load('obj', bytesOf(OBJ_TEXT), live());
    obj.root.traverse((n) => {
      if ((n as Mesh).isMesh) expect(((n as Mesh).material as MeshPhongMaterial).map ?? null).toBeNull();
    });
    // FBX のローダは同じ書き換えの LoadingManager を持つ
    let fbxManager: LoadingManager | null = null;
    vi.spyOn(FBXLoader.prototype, 'parse').mockImplementation(function (this: FBXLoader) {
      fbxManager = this.manager;
      return new Group();
    });
    await loader.load('fbx', bytesOf('; FBX'), live());
    expect(fbxManager!.resolveURL('tex.png')).toBe(EMPTY_DATA_URL);
    expect(fbxManager!.resolveURL('data:image/png;base64,AA')).toBe('data:image/png;base64,AA');
  });

  it('UT-1434 FBX と DAE は Group で包み、材質と補正は移植元のまま', async () => {
    const { deps } = fakeDeps();
    const loader = new ModelLoader(deps);
    const fbxObject = new Group();
    fbxObject.rotation.x = -Math.PI / 2;
    fbxObject.animations = [];
    fbxObject.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    vi.spyOn(FBXLoader.prototype, 'parse').mockReturnValue(fbxObject);
    const fbx = await loader.load('fbx', bytesOf('; FBX'), live());
    expect(fbx.root).toBeInstanceOf(Group);
    expect(fbx.root.children).toEqual([fbxObject]);
    expect(fbx.root.rotation.x).toBe(0);
    expect(fbxObject.rotation.x).toBe(-Math.PI / 2);

    const image = installImageDocument();
    try {
      const dae = await loader.load('dae', bytesOf(DAE_TEXT), live());
      expect(dae.root).toBeInstanceOf(Group);
      expect(dae.root.children).toHaveLength(1);
      expect(dae.root.children[0]!.type).toBe('Group');
      expect(dae.root.rotation.x).toBe(0);
    } finally {
      image.restore();
    }
    // PLY は両面の Phong(基色 0xcccccc、頂点色の有無)
    const ply = await loader.load('ply', bytesOf(PLY_TEXT), live());
    const material = (ply.root as Mesh).material as MeshPhongMaterial;
    expect(material.side).toBe(DoubleSide);
    expect(material.color.getHex()).toBe(0xcccccc);
    expect(material.vertexColors).toBe(false);
    expect(createPlyMaterial(true).vertexColors).toBe(true);
    // DAE のシーンが無ければシーン無しのエラー
    vi.spyOn(ColladaLoader.prototype, 'parse').mockReturnValue(null as never);
    await expect(loader.load('dae', bytesOf('<x/>'), live())).rejects.toSatisfy(isCadDaeNoSceneError);
  });

  it('UT-W860 model-loader の形式の分岐と失敗の分岐', async () => {
    const { deps, ifc, urdf } = fakeDeps();
    const loader = new ModelLoader(deps);
    // 例外: ローダの例外をそのまま投げる
    vi.spyOn(OBJLoader.prototype, 'parse').mockImplementation(() => {
      throw new Error('broken obj');
    });
    await expect(loader.load('obj', bytesOf('x'), live())).rejects.toThrow('broken obj');
    // 空の結果: 失敗
    vi.spyOn(GLTFLoader.prototype, 'parseAsync').mockResolvedValue({ scene: undefined } as never);
    await expect(loader.load('glb', bytesOf('x'), live())).rejects.toThrow(/no model/);
    vi.spyOn(ColladaLoader.prototype, 'parse').mockReturnValue({ scene: undefined } as never);
    await expect(loader.load('dae', bytesOf('x'), live())).rejects.toSatisfy(isCadDaeNoSceneError);
    // 取り消し済みの signal: どの解析も呼ばずに aborted
    await expect(loader.load('ifc', bytesOf('x'), AbortSignal.abort())).rejects.toSatisfy(isModelLoadAborted);
    expect(ifc.load).not.toHaveBeenCalled();
    // 解析の途中で取り消された: 作ったオブジェクトを捨てて aborted
    const geometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const disposeGeometry = vi.spyOn(geometry, 'dispose');
    const disposeMaterial = vi.spyOn(material, 'dispose');
    const controller = new AbortController();
    urdf.load.mockImplementation(async () => {
      controller.abort();
      const robot = new Group();
      robot.add(new Mesh(geometry, material));
      return robot as never;
    });
    await expect(loader.load('zip', bytesOf('PK'), controller.signal)).rejects.toSatisfy(isModelLoadAborted);
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
    expect(disposeMaterial).toHaveBeenCalledTimes(1);
    // 途中で取り消された IFC は開いたモデルを閉じる
    const api = fakeIfcApi();
    const real = new ModelLoader({ ...deps, ifc: new IfcLoader(api) });
    const c2 = new AbortController();
    const loading = real.load('ifc', bytesOf('x'), c2.signal);
    c2.abort();
    await expect(loading).rejects.toSatisfy(isModelLoadAborted);
    expect(api.OpenModel).not.toHaveBeenCalled();
    const c3 = new AbortController();
    api.StreamAllMeshesWithTypes.mockImplementationOnce(() => c3.abort());
    await expect(real.load('ifc', bytesOf('x'), c3.signal)).rejects.toSatisfy(isModelLoadAborted);
    expect(api.CloseModel).toHaveBeenCalledTimes(1);
    // 拡張子はドット付きでもよい
    const ok: Object3D = (await real.load('.ifc', bytesOf('x'), live())).root;
    expect(ok.children.length).toBe(1);
  });
});
