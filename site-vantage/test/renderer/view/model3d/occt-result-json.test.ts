// occt-result-json.ts(詳細設計 §14.5.2、機能設計 §13.23)。変換結果の JSON の形は mmview2 と同じで、元の版の欄に保存先の版を入れる。
import { describe, expect, it } from 'vitest';
import { Mesh } from 'three';
import {
  OCCT_SOURCE_VERSION_FIELD,
  buildOcctGroup,
  judgeOcctResultJson,
  occtResultJsonName,
  serializeOcctResult,
  usableOcctResult,
} from '../../../../src/renderer/view/model3d/occt-result-json.ts';
import type { OcctReadResult } from '../../../../src/renderer/view/model3d/occt.worker.ts';
import { occtResult } from './model3d-fakes.ts';

const enc = (text: string) => new TextEncoder().encode(text);

/** 型付き配列と面ごとの色を持つ結果(worker の直後の形)。 */
function typedResult(): OcctReadResult {
  return {
    success: true,
    root: { name: 'root', meshes: [0, 1], children: [] },
    meshes: [
      {
        name: 'a',
        attributes: { position: { array: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]) }, normal: { array: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]) } },
        index: { array: new Uint32Array([0, 1, 2, 1, 3, 2]) },
        color: [1, 0, 0],
        brep_faces: [{ first: 1, last: 1, color: [0, 1, 0] }],
      },
      { attributes: { position: { array: [0, 0, 0, 0, 0, 1, 0, 1, 0] } }, index: { array: [0, 1, 2] } },
    ],
  };
}

describe('occt-result-json', () => {
  it('UT-1440 変換結果の JSON は移植元と同じ形で元の版を持ち、壊れたものを読まない', () => {
    const V = '1730000000000:4096';
    const original = typedResult();
    const text = serializeOcctResult(original, V);
    const parsed = JSON.parse(text) as Record<string, unknown>;
    // 1. キーは occt-import-js の結果そのもの + 元の版の欄(mmview2 と同じ名前)
    expect(Object.keys(parsed)).toEqual(['success', 'root', 'meshes', 'mmviewSourceVersion']);
    expect(OCCT_SOURCE_VERSION_FIELD).toBe('mmviewSourceVersion');
    expect(parsed[OCCT_SOURCE_VERSION_FIELD]).toBe(V);
    const judged = judgeOcctResultJson(enc(text));
    expect(judged.kind).toBe('usable');
    expect(usableOcctResult(enc(text), V)).not.toBeNull();
    expect(usableOcctResult(enc(text), 'other')).toBeNull();
    // 2. 読み戻した Group のメッシュの数と頂点が元と同じ
    const fromOriginal = buildOcctGroup(original, 'step');
    const fromJson = buildOcctGroup(usableOcctResult(enc(text), V)!, 'step');
    expect(fromJson.children).toHaveLength(2);
    for (let i = 0; i < 2; i++) {
      const a = fromOriginal.children[i] as Mesh;
      const b = fromJson.children[i] as Mesh;
      expect(Array.from(b.geometry.getAttribute('position').array)).toEqual(Array.from(a.geometry.getAttribute('position').array));
      expect(Array.from(b.geometry.index!.array)).toEqual(Array.from(a.geometry.index!.array));
      expect(b.name).toBe(a.name);
    }
    expect(fromJson.name).toBe('step-model');
    expect((fromJson.children[1] as Mesh).name).toBe('step-mesh');
    // 面ごとの色は材質のグループになる
    expect(Array.isArray((fromJson.children[0] as Mesh).material)).toBe(true);
    expect((fromJson.children[0] as Mesh).geometry.groups).toEqual([
      { start: 0, count: 3, materialIndex: 0 },
      { start: 3, count: 3, materialIndex: 1 },
    ]);
    // 3. 0 バイト・JSON でない・形の違う JSON は corrupt で、例外を外へ出さない
    expect(judgeOcctResultJson(new Uint8Array(0))).toEqual({ kind: 'corrupt' });
    expect(judgeOcctResultJson(enc('not json'))).toEqual({ kind: 'corrupt' });
    expect(judgeOcctResultJson(enc('{"meshes":[{"attributes":{}}]}'))).toEqual({ kind: 'corrupt' });
    expect(judgeOcctResultJson(enc('[1]'))).toEqual({ kind: 'corrupt' });
    expect(judgeOcctResultJson(enc('{"success":false,"meshes":[]}'))).toEqual({ kind: 'corrupt' });
    expect(judgeOcctResultJson(enc('{"name":"x"}'))).toEqual({ kind: 'foreign' });
    expect(usableOcctResult(new Uint8Array(0), V)).toBeNull();
    // 名前は元のファイルの名前から拡張子を除いて .json
    expect(occtResultJsonName('A.STEP')).toBe('A.json');
    expect(occtResultJsonName('a.b.stp')).toBe('a.b.json');
    expect(occtResultJsonName('noext')).toBe('noext.json');
    // 位置や添字の範囲外は corrupt
    const bad = occtResult();
    bad.meshes[0]!.index.array = [0, 1, 9];
    expect(judgeOcctResultJson(enc(JSON.stringify(bad))).kind).toBe('corrupt');
  });
});
