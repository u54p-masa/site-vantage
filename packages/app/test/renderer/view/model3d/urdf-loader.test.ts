// urdf-loader.ts と urdf-extract.ts(詳細設計 §14.5.1、機能設計 §13.17.1)。ZIP はメモリで展開し、メッシュは名前の末尾で引く。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Mesh } from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { strToU8, zipSync } from 'fflate';
import { ModelLoader } from '../../../../src/renderer/view/model3d/model-loader.ts';
import { IfcLoader } from '../../../../src/renderer/view/model3d/ifc-loader.ts';
import { OcctLoader } from '../../../../src/renderer/view/model3d/occt-loader.ts';
import { OcctConvertSwitch } from '../../../../src/renderer/view/model3d/occt-convert-switch.ts';
import { UrdfLoader } from '../../../../src/renderer/view/model3d/urdf-loader.ts';
import { extractUrdfAttributes } from '../../../../src/renderer/view/model3d/urdf-extract.ts';
import { fakeIfcApi, fakeOcctWorkers, installDomParser, urdfZipBytes } from './model3d-fakes.ts';

afterEach(() => vi.restoreAllMocks());

describe('urdf-loader', () => {
  it('UT-1435 URDF の ZIP はメモリで展開し、メッシュを名前の末尾で引き、無いメッシュを飛ばす', async () => {
    const restore = installDomParser();
    try {
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const stlParse = vi.spyOn(STLLoader.prototype, 'parse');
      const loader = new ModelLoader({ ifc: new IfcLoader(fakeIfcApi()), occt: new OcctConvertSwitch({ native: null, wasm: new OcctLoader({ createWorker: fakeOcctWorkers().create, wasmBaseUrl: () => '' }) }), urdf: new UrdfLoader() });
      const { root } = await loader.load('zip', urdfZipBytes().buffer as ArrayBuffer, new AbortController().signal);
      // a.stl は同じ表の parse(STLLoader)で読まれる
      expect(stlParse).toHaveBeenCalledTimes(1);
      const meshes: Mesh[] = [];
      root.traverse((n) => {
        if ((n as Mesh).isMesh) meshes.push(n as Mesh);
      });
      expect(meshes).toHaveLength(1);
      expect(meshes[0]!.geometry.getAttribute('position').count).toBe(3);
      // b.obj は飛ばされ、root は返る(関節も持つ)
      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(String(consoleError.mock.calls[0]![1])).toContain('b.obj');
      expect((root as unknown as { joints: Record<string, unknown> }).joints).toHaveProperty('j');
      expect(fetchSpy).not.toHaveBeenCalled();
      // .urdf の無い ZIP は失敗
      const noUrdf = zipSync({ 'a.stl': strToU8('solid a\nendsolid a\n') });
      await expect(new UrdfLoader().load(noUrdf, {} as never)).rejects.toThrow('.urdf');
      // 補助属性の抜き出しも同じ ZIP から(urdf/ の下の最初の .urdf)
      const extracted = extractUrdfAttributes(urdfZipBytes());
      expect(extracted).toEqual({ kind: 'attributes', attributes: { JN_j: '0.0', mmviewMovable: 'True' } });
    } finally {
      restore();
      vi.unstubAllGlobals();
    }
  });
});
