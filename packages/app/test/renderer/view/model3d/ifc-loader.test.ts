// ifc-loader.ts(詳細設計 §14.5.1・§14.5.3)。IfcAPI は実物の型から導出した偽で、wasm を読まない。
import { describe, expect, it } from 'vitest';
import { Mesh } from 'three';
import { IFC_WASM_PATH, IfcLoader } from '../../../../src/renderer/view/model3d/ifc-loader.ts';
import { fakeIfcApi } from './model3d-fakes.ts';

describe('ifc-loader', () => {
  it('UT-1441 web-ifc は app:// の wasm の場所と単一スレッドで初期化し、変換の直後に CloseModel する', async () => {
    const api = fakeIfcApi();
    const loader = new IfcLoader(api);
    const signal = new AbortController().signal;
    const a = await loader.load(new Uint8Array([1, 2, 3]), signal);
    const b = await loader.load(new Uint8Array([4]), signal);
    expect(IFC_WASM_PATH).toBe('app://site-vantage/wasm/web-ifc/');
    expect(api.SetWasmPath).toHaveBeenCalledTimes(1);
    expect(api.SetWasmPath).toHaveBeenCalledWith('app://site-vantage/wasm/web-ifc/', true);
    expect(api.Init).toHaveBeenCalledTimes(1);
    expect(api.Init).toHaveBeenCalledWith(undefined, true);
    expect(api.OpenModel.mock.calls.map((c) => Array.from(c[0]))).toEqual([[1, 2, 3], [4]]);
    // 読み込みごとに、変換(StreamAllMeshesWithTypes が最後)の後で開いたモデルを閉じる(wasm のメモリを残さない)
    expect(api.CloseModel).toHaveBeenCalledTimes(2);
    expect(api.CloseModel.mock.calls.map((c) => c[0])).toEqual(api.OpenModel.mock.results.map((r) => r.value));
    for (let i = 0; i < 2; i++) {
      expect(api.CloseModel.mock.invocationCallOrder[i]).toBeGreaterThan(api.StreamAllMeshesWithTypes.mock.invocationCallOrder[i]!);
    }
    // 中身: 三角形のメッシュ(行列は web-ifc の配置、色ごとの両面の材質)。閉じた後も頂点を持つ
    expect(b.children.length).toBe(1);
    const mesh = a.children[0] as Mesh;
    expect(mesh.name).toBe('ifc-3');
    expect(mesh.matrixAutoUpdate).toBe(false);
    expect(mesh.geometry.getAttribute('position').count).toBe(3);
  });

  it('開けない・変換に失敗したモデルは閉じて失敗にする', async () => {
    const api = fakeIfcApi();
    const loader = new IfcLoader(api);
    api.OpenModel.mockReturnValueOnce(-1);
    await expect(loader.load(new Uint8Array(1), new AbortController().signal)).rejects.toThrow('could not open');
    api.StreamAllMeshes.mockImplementationOnce(() => {
      throw new Error('stream');
    });
    await expect(loader.load(new Uint8Array(1), new AbortController().signal)).rejects.toThrow('stream');
    expect(api.CloseModel).toHaveBeenCalledTimes(1);
  });
});
