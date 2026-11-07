// place-dialog.ts の試し読みのモデルの受け渡しと、属性編集のプレビューの変換結果の読み(詳細設計 §67.6・§67.8.2・§67.13)。
// 部品は TestBed なしでは起こさないので、ダイアログが使う口(trialLoadModel・TrialModelHolder・chooseLoadedModel・readEditSource)を
// 偽の ModelLoader(呼ばれた回数を数える)・偽のカタログ・偽の置き場で試し、部品がその口を使うことを原文で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Group, type Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { TrialModelHolder, chooseLoadedModel, readEditSource, trialLoadModel } from '../../../../src/renderer/app/model3d/place-dialog.ts';
import type { Model3dStorageService } from '../../../../src/renderer/services/model3d-storage.service.ts';
import type { ModelLoader, ModelLoadResult } from '../../../../src/renderer/view/model3d/model-loader.ts';
import { serializeOcctResult } from '../../../../src/renderer/view/model3d/occt-result-json.ts';
import type { CadConvertRecord } from '../../../../src/shared/cad-api.ts';
import type { FileRefDto } from '../../../../src/shared/model3d-api.ts';
import type { OcctReadResult } from '../../../../src/shared/occt-result.ts';
import { err, ok } from '../../../../src/shared/result.ts';
import { catalogHarness, openWith, placementInput } from '../../services/model3d-fakes.ts';

const SRC = readFileSync(join(process.cwd(), 'src', 'renderer', 'app', 'model3d', 'place-dialog.ts'), 'utf8');
/** クラスの中のメソッドの本文(次の同じ字下げのメンバーの手前まで)。 */
const methodOf = (head: string): string => {
  const at = SRC.indexOf(head);
  expect(at, head).toBeGreaterThan(0);
  const next = SRC.slice(at + head.length).search(/\n {2}(?:async |protected |readonly |private )?#?\w+\(|\n {2}(?:protected |readonly )/);
  return SRC.slice(at, at + head.length + (next < 0 ? SRC.length : next));
};

const OCCT: OcctReadResult = { success: true, meshes: [{ name: 'BOX', attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 2] } }] };
const NATIVE: CadConvertRecord = { method: 'native', ms: 1200, fallback: null };
const BYTES = new Uint8Array([1, 2, 3]);

/** 偽の ModelLoader(load だけ。呼ばれた回数を数える)。 */
function fakeLoader(result: () => Promise<ModelLoadResult> = async () => ({ root: new Group(), occtResult: OCCT, convert: NATIVE })) {
  const load = vi.fn<ModelLoader['load']>(result);
  const loader: Pick<ModelLoader, 'load'> = { load };
  return { loader, load };
}

function holder() {
  const discard = vi.fn<(root: Object3D) => void>();
  return { trial: new TrialModelHolder<Object3D>(discard), discard };
}

describe('UT-7177 自動プレビューが OFF の「読込」は試し読みで組み立てたモデルと変換の結果・記録を置く処理へ渡し、置いた後に show へ落ちない', () => {
  it('試し読み 1 回 → place に object と converted → adopt(show は呼ばない)', async () => {
    const { loader, load } = fakeLoader();
    const { trial, discard } = holder();
    const signal = new AbortController().signal;
    expect(await trialLoadModel(loader, 'part.step', BYTES, signal, trial, () => true)).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('step', expect.any(ArrayBuffer), signal, { transfer: true, label: 'part.step' });
    const root = load.mock.results[0]!.value as Promise<ModelLoadResult>;
    // プレビューは読んでいない(中身なし)。
    const chosen = chooseLoadedModel({ object: null, occtResult: null, convert: null }, trial);
    expect(chosen).toEqual({ object: (await root).root, converted: { occtResult: OCCT, convert: NATIVE } });
    expect(trial.held).toBe(false);
    const h = catalogHarness();
    await openWith(h, []);
    const placed = await h.catalog.place({ content: placementInput({ title: 'part' }), source: { type: 'local', name: 'part.step', bytes: BYTES }, icon: null, object: chosen!.object, converted: chosen!.converted });
    expect(placed.ok).toBe(true);
    expect(h.loader.adopt).toHaveBeenCalledExactlyOnceWith(placed.ok ? placed.value : '', chosen!.object, expect.objectContaining({ area: 'placementModel', name: 'part.step' }), { occtResult: OCCT, convert: NATIVE });
    expect(h.loader.show).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
    expect(discard).not.toHaveBeenCalled();
  });

  it('プレビューの中身があればプレビューを優先し、試し読みのモデルは捨てる', () => {
    const { trial, discard } = holder();
    const old = new Group();
    trial.hold({ root: old, occtResult: OCCT, convert: NATIVE });
    const shown = new Group();
    const wasm: CadConvertRecord = { method: 'wasm', ms: 5, fallback: null };
    expect(chooseLoadedModel({ object: shown, occtResult: null, convert: wasm }, trial)).toEqual({ object: shown, converted: { occtResult: null, convert: wasm } });
    expect(discard).toHaveBeenCalledExactlyOnceWith(old);
    // どちらも無ければ null(置いた後の表示の読み込みに任せる)。
    expect(chooseLoadedModel(null, trial)).toBeNull();
  });

  it('部品は試し読みに trialLoadModel と #trialModel を使い、置くときに chooseLoadedModel で渡す', () => {
    const trialLoad = methodOf('async #trialLoad(');
    expect(trialLoad).toContain('trialLoadModel(this.#loader, this.fileName(), bytes, abort.signal, this.#trialModel,');
    expect(trialLoad).not.toContain('discardModelObject');
    const submit = methodOf('async #submitPlace(');
    expect(submit).toContain('chooseLoadedModel(shown, this.#trialModel)');
    expect(submit).toContain('preview.takeContent()');
    expect(submit).toContain("this.#catalog.place({ content, source, icon, ...(object === undefined ? {} : { object }), ...(converted === undefined ? {} : { converted }) })");
  });
});

describe('UT-7178 試し読みのモデルを捨てるのは判定が passed でない・置かずに閉じた・ファイルを替えたときで、discardModelObject は一度だけ', () => {
  it('判定が passed でない', async () => {
    const { loader } = fakeLoader();
    const { trial, discard } = holder();
    expect(await trialLoadModel(loader, 'part.step', BYTES, new AbortController().signal, trial, () => false)).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
    expect(trial.held).toBe(false);
    trial.drop();
    expect(discard).toHaveBeenCalledTimes(1);
  });

  it('置かずに閉じた・ファイルを替えた(持ち直し)', () => {
    const { trial, discard } = holder();
    const a = new Group();
    const b = new Group();
    trial.hold({ root: a, occtResult: null, convert: null });
    trial.hold({ root: b, occtResult: null, convert: null });
    expect(discard.mock.calls).toEqual([[a]]);
    trial.drop();
    trial.drop();
    expect(discard.mock.calls).toEqual([[a], [b]]);
  });

  it('部品は閉じたとき(DestroyRef)と読み直し(#open)で捨てる', () => {
    const ctor = methodOf('  constructor() {');
    expect(ctor).toMatch(/inject\(DestroyRef\)\.onDestroy\(\(\) => \{[^}]*this\.#trialModel\.drop\(\);/);
    const open = methodOf('async #open(');
    expect(open.indexOf('this.#trialModel.drop();')).toBeGreaterThan(0);
    expect(open.indexOf('this.#trialModel.drop();')).toBeLessThan(open.indexOf("if (r.type === 'local')"));
  });
});

/** 偽の置き場。files は参照のキー(area:名前)→ 中身と版、または失敗の種別。 */
function fakeStorage(files: Record<string, { bytes: Uint8Array; version: string } | 'notFound' | 'forbidden'>) {
  const key = (ref: FileRefDto): string => `${ref.area}:${'name' in ref ? ref.name : ''}`;
  const readFile = vi.fn<Model3dStorageService['readFile']>(async (ref) => {
    const f = files[key(ref)];
    if (f === undefined || f === 'notFound') return err('notFound');
    if (f === 'forbidden') return err('forbidden');
    return ok(f);
  });
  const storage: Pick<Model3dStorageService, 'readFile'> = { readFile };
  return { storage, readFile, reads: () => readFile.mock.calls.map(([ref]) => key(ref)) };
}

const json = (version: string): Uint8Array => new TextEncoder().encode(serializeOcctResult(OCCT, version));
const MODEL: FileRefDto = { area: 'placementModel', handle: 7, id: 'p1', name: 'part.step' };
const LIBRARY: FileRefDto = { area: 'library', itemId: 'i1', name: 'part.step' };

describe('UT-7179 属性編集の読み込みは兄弟の <名前>.json を読み、元の版と合えば変換結果を載せ、無い・版違いなら載せない', () => {
  it('版が合う・無い・版違い', async () => {
    const hit = fakeStorage({ 'placementModel:part.step': { bytes: BYTES, version: 'v1' }, 'placementModel:part.json': { bytes: json('v1'), version: 'j1' } });
    const got = await readEditSource(hit.storage, [MODEL], 'part.step');
    expect(got?.bytes).toBe(BYTES);
    expect(got?.converted?.meshes).toEqual(OCCT.meshes);
    expect(hit.reads()).toEqual(['placementModel:part.step', 'placementModel:part.json']);
    const none = fakeStorage({ 'placementModel:part.step': { bytes: BYTES, version: 'v1' } });
    expect(await readEditSource(none.storage, [MODEL], 'part.step')).toEqual({ bytes: BYTES, converted: null });
    const stale = fakeStorage({ 'placementModel:part.step': { bytes: BYTES, version: 'v2' }, 'placementModel:part.json': { bytes: json('v1'), version: 'j1' } });
    expect(await readEditSource(stale.storage, [MODEL], 'part.step')).toEqual({ bytes: BYTES, converted: null });
  });

  it('部品は readEditSource の converted を previewSource に載せる', () => {
    const open = methodOf('async #open(');
    expect(open).toContain('readEditSource(this.#storage,');
    expect(open).toContain('this.#editConverted.set(source.converted);');
    const preview = SRC.slice(SRC.indexOf('previewSource = computed<PreviewSource | null>'), SRC.indexOf('protected readonly corrections'));
    expect(preview).toContain('const converted = this.#editConverted();');
    expect(preview).toContain('{ fileName: this.fileName(), bytes: b, converted }');
  });
});

describe('UT-W3038 試し読みのモデルは、捨てた後に閉じる・置いた後に閉じる・読み直しの取り消しか失敗・試し読みの前に閉じる、のどれでも捨てると置くが合わせて 1 回以下', () => {
  it('4 つの流れ', async () => {
    const signal = new AbortController().signal;
    // 捨てた後に閉じる。
    const a = holder();
    await trialLoadModel(fakeLoader().loader, 'a.step', BYTES, signal, a.trial, () => false);
    a.trial.drop();
    expect(a.discard).toHaveBeenCalledTimes(1);
    // 置いた後に閉じる。
    const b = holder();
    await trialLoadModel(fakeLoader().loader, 'b.step', BYTES, signal, b.trial, () => true);
    const placed = chooseLoadedModel(null, b.trial);
    b.trial.drop();
    expect(placed).not.toBeNull();
    expect(b.discard).not.toHaveBeenCalled();
    // 読み直しが取り消し・失敗(前のモデルは読み直しの前に捨てた)。
    for (const failure of [new Error('aborted'), new Error('read failed')]) {
      const c = holder();
      c.trial.hold({ root: new Group(), occtResult: null, convert: null });
      c.trial.drop();
      await expect(trialLoadModel(fakeLoader(() => Promise.reject(failure)).loader, 'c.step', BYTES, signal, c.trial, () => true)).rejects.toBe(failure);
      expect(c.trial.held).toBe(false);
      expect(chooseLoadedModel(null, c.trial)).toBeNull();
      c.trial.drop();
      expect(c.discard).toHaveBeenCalledTimes(1);
    }
    // 試し読みの前に閉じる。
    const d = holder();
    d.trial.drop();
    expect(d.discard).not.toHaveBeenCalled();
  });
});

describe('UT-W3039 属性編集の json が読めない・形が違う・STEP 系でない・元のファイルを読めない、のどれでも変換結果を載せない', () => {
  it('各分岐', async () => {
    const original = { bytes: BYTES, version: 'v1' };
    // json が読めない(notFound 以外の失敗)。
    const denied = fakeStorage({ 'placementModel:part.step': original, 'placementModel:part.json': 'forbidden' });
    expect(await readEditSource(denied.storage, [MODEL], 'part.step')).toEqual({ bytes: BYTES, converted: null });
    // 形が違う(別の用途の JSON・壊れた JSON・0 バイト)。
    for (const bad of ['{"name":"x"}', '{', '']) {
      const s = fakeStorage({ 'placementModel:part.step': original, 'placementModel:part.json': { bytes: new TextEncoder().encode(bad), version: 'j1' } });
      expect(await readEditSource(s.storage, [MODEL], 'part.step'), bad).toEqual({ bytes: BYTES, converted: null });
    }
    // STEP 系でない(GLB)は json を読まない。
    const glb = fakeStorage({ 'placementModel:part.glb': original, 'placementModel:part.json': { bytes: json('v1'), version: 'j1' } });
    expect(await readEditSource(glb.storage, [{ ...MODEL, name: 'part.glb' }], 'part.glb')).toEqual({ bytes: BYTES, converted: null });
    expect(glb.reads()).toEqual(['placementModel:part.glb']);
    // 配置の置き場を読めなければ元のアイテムを読み、その兄弟の json を見る。
    const lib = fakeStorage({ 'library:part.step': original, 'library:part.json': { bytes: json('v1'), version: 'j1' }, 'placementModel:part.json': { bytes: json('v1'), version: 'j1' } });
    expect((await readEditSource(lib.storage, [MODEL, LIBRARY], 'part.step'))?.converted).not.toBeNull();
    expect(lib.reads()).toEqual(['placementModel:part.step', 'library:part.step', 'library:part.json']);
    // どこも読めない。
    const nothing = fakeStorage({ 'placementModel:part.json': { bytes: json('v1'), version: 'j1' } });
    expect(await readEditSource(nothing.storage, [MODEL, LIBRARY], 'part.step')).toBeNull();
    expect(nothing.reads()).toEqual(['placementModel:part.step', 'library:part.step']);
  });
});
