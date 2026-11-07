// model-preview.ts のプレビューの読み込み(詳細設計 §67.8.2・§67.13)。部品は TestBed なしでは起こさないので、
// 読み込みの口 loadPreviewContent を偽の ModelLoader(呼ばれた回数を数える)で試し、部品がその口を使うことを原文で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Group, Mesh } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { loadPreviewContent } from '../../../../src/renderer/app/model3d/model-preview.ts';
import type { ModelLoader, ModelLoadResult } from '../../../../src/renderer/view/model3d/model-loader.ts';
import type { CadConvertRecord } from '../../../../src/shared/cad-api.ts';
import type { OcctReadResult } from '../../../../src/shared/occt-result.ts';

const OCCT: OcctReadResult = { success: true, meshes: [{ name: 'BOX_RED', attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 2] } }] };
const NATIVE: CadConvertRecord = { method: 'native', ms: 1200, fallback: null };
const BYTES = new Uint8Array([1, 2, 3]);

function fakeLoader() {
  const root = new Group();
  const load = vi.fn<ModelLoader['load']>(async (): Promise<ModelLoadResult> => ({ root, occtResult: OCCT, convert: NATIVE }));
  const loader: Pick<ModelLoader, 'load'> = { load };
  return { loader, load, root };
}

describe('UT-7180 プレビューは変換結果 converted があれば buildOcctGroup で組み立てて ModelLoader.load を呼ばず、無ければ load で読む', () => {
  it('converted あり(STEP)', async () => {
    const f = fakeLoader();
    const got = await loadPreviewContent(f.loader, { fileName: 'part.STEP', bytes: BYTES, converted: OCCT }, new AbortController().signal);
    expect(f.load).not.toHaveBeenCalled();
    expect(got.convert).toBeNull();
    expect(got.occtResult).toBeNull();
    expect(got.root.name).toBe('step-model');
    expect(got.root.children).toHaveLength(1);
    expect(got.root.children[0]).toBeInstanceOf(Mesh);
  });

  it('converted なし', async () => {
    const f = fakeLoader();
    const signal = new AbortController().signal;
    const got = await loadPreviewContent(f.loader, { fileName: 'part.igs', bytes: BYTES }, signal);
    expect(f.load).toHaveBeenCalledExactlyOnceWith('igs', expect.any(ArrayBuffer), signal, { transfer: true, label: 'part.igs' });
    // 呼び手のバイト列は写しを渡す(詳細設計 §14.5.1)。
    expect(f.load.mock.calls[0]![1]).not.toBe(BYTES.buffer);
    expect(got).toEqual({ root: f.root, convert: NATIVE, occtResult: OCCT });
  });

  it('STEP 系でないファイルは converted があっても load で読む', async () => {
    const f = fakeLoader();
    await loadPreviewContent(f.loader, { fileName: 'part.glb', bytes: BYTES, converted: OCCT }, new AbortController().signal);
    expect(f.load).toHaveBeenCalledTimes(1);
  });

  it('部品の load は loadPreviewContent を通す', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'app', 'model3d', 'model-preview.ts'), 'utf8');
    const load = src.slice(src.indexOf('  async load(): Promise<void> {'), src.indexOf('  /** 今の表示を'));
    expect(load).toContain('await loadPreviewContent(this.#loader, src, abort.signal)');
    expect(load).not.toContain('this.#loader.load(');
  });
});
