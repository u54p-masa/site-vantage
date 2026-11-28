// shared/model3d-api.ts の検証と、IPC の層(registerModel3dIpc)での上限(詳細設計 §14.4.2)。
// IPC を通すケースは実物の Backend と Model3dBackend と見張りの包みの保存先で起こす(test-unit/model3d-ipc.yml の共通の注記)。
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MODEL3D_CHANNELS as C,
  isHandle,
  isIdString,
  isOffset,
  isOperationId,
  isReadSize,
  isTotalBytes,
  normalizeCategoryName,
  parseArea,
  parseFileRef,
  parseLibraryItemInput,
  parsePlacementInput,
  parseWriteCondition,
} from '../../src/shared/model3d-api.ts';
import { StorageError } from '../../src/main/model3d/storage-provider.ts';
import { useTmp } from '../main/helpers.ts';
import { MIB, OP, OP2, RECORD_ID, itemInput, model3dHarness, operationsCalled, placementInput } from '../main/model3d/backend-harness.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const INVALID = { ok: false, error: { kind: 'invalidArgument' } };

describe('UT-1300 記録の ID は 1〜200 字で制御文字を含まない文字列だけを IPC で受け、形は保存先に問う', () => {
  it('検証関数の境界', () => {
    expect(isIdString('a')).toBe(true);
    expect(isIdString('a'.repeat(200))).toBe(true);
    for (const v of ['', 'a'.repeat(201), 'a\u0000b', 1, null]) expect(isIdString(v), JSON.stringify(v)).toBe(false);
  });

  it('IPC: 形の違反は保存先を呼ばず、abc は isRecordId に問うて invalidArgument', async () => {
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    const bad = ['', 'a'.repeat(201), 'a\u0000b', 1, null];
    for (const id of bad) {
      expect(await h.call(C.placementGet, handle, id), JSON.stringify(id)).toEqual(INVALID);
      expect(await h.call(C.libraryRemove, id, 'v'), JSON.stringify(id)).toEqual(INVALID);
    }
    expect(h.spies.isRecordId).not.toHaveBeenCalled();
    expect(operationsCalled(h.spies)).toEqual([]);
    // 1 字・200 字・abc は IPC の検証を通り、保存先の isRecordId が拒む。
    for (const id of ['a', 'a'.repeat(200), 'abc']) {
      expect(await h.call(C.placementGet, handle, id)).toEqual(INVALID);
      expect(await h.call(C.libraryRemove, id, 'v')).toEqual(INVALID);
      expect(h.spies.isRecordId).toHaveBeenCalledWith(id);
    }
    expect(operationsCalled(h.spies)).toEqual([]);
    // 保存先の形の ID は操作まで届く。
    expect(await h.call(C.placementGet, handle, RECORD_ID)).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(h.spies.getPlacement).toHaveBeenCalledOnce();
  });
});

describe('UT-1301 操作 ID は小文字の UUID だけで、写しの操作 ID は未完了の写しと重なれば拒む', () => {
  it('検証関数', () => {
    expect(isOperationId(OP)).toBe(true);
    for (const v of [OP.toUpperCase(), OP.replaceAll('-', ''), '', null, 1]) expect(isOperationId(v), String(v)).toBe(false);
  });

  it('写しの途中の重なりは invalidArgument で、終わった後は受ける', async () => {
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    let release!: () => void;
    h.spies.prepareCopy.mockImplementation(() => new Promise<void>((r) => (release = r)));
    const from = { area: 'placementModel', handle, id: RECORD_ID, name: 'a.glb' };
    for (const op of [OP.toUpperCase(), OP.replaceAll('-', ''), '']) expect(await h.call(C.prepareCopy, op, from, 'model', 'a.glb')).toEqual(INVALID);
    const first = h.call(C.prepareCopy, OP, from, 'model', 'a.glb');
    await vi.waitFor(() => expect(h.spies.prepareCopy).toHaveBeenCalledOnce());
    expect(await h.call(C.prepareCopy, OP, from, 'model', 'a.glb')).toEqual(INVALID);
    expect(h.spies.prepareCopy).toHaveBeenCalledOnce();
    // 別の操作 ID は重ならない。
    h.spies.prepareCopy.mockResolvedValueOnce(undefined);
    expect(await h.call(C.prepareCopy, OP2, from, 'model', 'a.glb')).toEqual({ ok: true, value: undefined });
    release();
    expect(await first).toEqual({ ok: true, value: undefined });
    h.spies.prepareCopy.mockResolvedValueOnce(undefined);
    expect(await h.call(C.prepareCopy, OP, from, 'model', 'a.glb')).toEqual({ ok: true, value: undefined });
  });
});

describe('UT-1303 offset・size・totalBytes の境界', () => {
  it('検証関数', () => {
    for (const v of [1, 16 * MIB]) expect(isReadSize(v), String(v)).toBe(true);
    for (const v of [0, 16 * MIB + 1]) expect(isReadSize(v), String(v)).toBe(false);
    expect(isOffset(0)).toBe(true);
    for (const v of [-1, 1.5, 2 ** 53]) expect(isOffset(v), String(v)).toBe(false);
    for (const v of [1, 1024 * MIB]) expect(isTotalBytes(v), String(v)).toBe(true);
    for (const v of [1024 * MIB + 1, Number.NaN, '1', 0]) expect(isTotalBytes(v), String(v)).toBe(false);
  });

  it('IPC: file-read と prepare-begin', async () => {
    const h = await model3dHarness(tmp());
    const ref = { area: 'library', itemId: RECORD_ID, name: 'a.glb' };
    for (const size of [1, 16 * MIB]) expect((await h.call(C.fileRead, ref, 0, size, 'v')).error?.kind, String(size)).toBe('notFound');
    for (const size of [0, 16 * MIB + 1]) expect(await h.call(C.fileRead, ref, 0, size, 'v'), String(size)).toEqual(INVALID);
    for (const offset of [-1, 1.5, 2 ** 53]) expect(await h.call(C.fileRead, ref, offset, 1, 'v'), String(offset)).toEqual(INVALID);
    expect(h.spies.readFile).toHaveBeenCalledTimes(2);
    for (const total of [1024 * MIB + 1, Number.NaN, '1']) expect(await h.call(C.prepareBegin, OP, { kind: 'library' }, 'model', 'a.glb', total), String(total)).toEqual(INVALID);
    expect(h.spies.prepare).not.toHaveBeenCalled();
    for (const total of [1, 1024 * MIB]) expect((await h.call(C.prepareBegin, OP, { kind: 'library' }, 'model', 'a.glb', total)).ok, String(total)).toBe(true);
    expect(h.spies.prepare).toHaveBeenCalledTimes(2);
  });
});

describe('UT-1304 PlacementInput の文字列と数の境界', () => {
  const len = (q: number) => ({ x: 0, y: 0, z: 0, w: q });
  it.each([
    ['タイトル 1 字', { title: 'a' }, true],
    ['タイトル 200 字', { title: 'a'.repeat(200) }, true],
    ['タイトル 0 字', { title: '' }, false],
    ['タイトル 201 字', { title: 'a'.repeat(201) }, false],
    ['説明 2,000 字', { description: 'a'.repeat(2000) }, true],
    ['説明 2,001 字', { description: 'a'.repeat(2001) }, false],
    ['位置 10^8', { position: { x: 1e8, y: 0, z: 0 } }, true],
    ['位置 −10^8', { position: { x: 0, y: -1e8, z: 0 } }, true],
    ['位置 10^8 + 1', { position: { x: 0, y: 0, z: 1e8 + 1 } }, false],
    ['位置 NaN', { position: { x: Number.NaN, y: 0, z: 0 } }, false],
    ['位置 Infinity', { position: { x: Number.POSITIVE_INFINITY, y: 0, z: 0 } }, false],
    ['長さ 0.999', { quaternion: len(0.999) }, true],
    ['長さ 1.001', { quaternion: len(1.001) }, true],
    ['長さ 0.9989', { quaternion: len(0.9989) }, false],
    ['長さ 1.0011', { quaternion: len(1.0011) }, false],
    ['長さ NaN を含む', { quaternion: { x: Number.NaN, y: 0, z: 0, w: 1 } }, false],
  ] as const)('%s', async (_label, over, accepted) => {
    expect(parsePlacementInput(placementInput(over)) !== null).toBe(accepted);
  });

  it('IPC: 違反は invalidArgument で保存先を呼ばない', async () => {
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    expect(await h.call(C.placementPut, handle, null, placementInput({ title: '' }), null, null)).toEqual(INVALID);
    expect(h.spies.putPlacement).not.toHaveBeenCalled();
    expect((await h.call(C.placementPut, handle, null, placementInput(), null, null)).ok).toBe(true);
  });
});

describe('UT-1305 PlacementInput の属性・預かりの欄・全体の上限と、クォータニオンの正規化', () => {
  const attrs = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `a${i}`, value: '' }));
  /** JSON にしたときちょうど bytes バイトになる預かりの欄。 */
  const heldOf = (bytes: number) => ({ k: 'x'.repeat(bytes - '{"k":""}'.length) });
  /** 全体がちょうど bytes バイトになる中身(説明と預かりの欄で埋める)。 */
  const totalOf = (bytes: number) => {
    const base = placementInput({ held: heldOf(256 * 1024) });
    const rest = bytes - JSON.stringify(base).length;
    const attributes = [];
    let left = rest;
    for (let i = 0; left > 0; i++) {
      const overhead = JSON.stringify({ name: `n${i}`, value: '' }).length + (i > 0 ? 1 : 0);
      const value = Math.min(65536, left - overhead);
      attributes.push({ name: `n${i}`, value: 'v'.repeat(value) });
      left -= overhead + value;
    }
    return placementInput({ held: heldOf(256 * 1024), attributes });
  };

  it.each([
    ['属性 512 個', placementInput({ attributes: attrs(512) }), true],
    ['属性 513 個', placementInput({ attributes: attrs(513) }), false],
    ['名前 0 字', placementInput({ attributes: [{ name: '', value: '' }] }), false],
    ['名前 1 字', placementInput({ attributes: [{ name: 'a', value: '' }] }), true],
    ['名前 100 字', placementInput({ attributes: [{ name: 'a'.repeat(100), value: '' }] }), true],
    ['名前 101 字', placementInput({ attributes: [{ name: 'a'.repeat(101), value: '' }] }), false],
    ['名前の重複', placementInput({ attributes: [{ name: 'a', value: '' }, { name: 'a', value: 'x' }] }), false],
    ['値 65,536 字', placementInput({ attributes: [{ name: 'a', value: 'v'.repeat(65536) }] }), true],
    ['値 65,537 字', placementInput({ attributes: [{ name: 'a', value: 'v'.repeat(65537) }] }), false],
    ['預かりの欄 256 KiB', placementInput({ held: heldOf(256 * 1024) }), true],
    ['預かりの欄 256 KiB + 1 バイト', placementInput({ held: heldOf(256 * 1024 + 1) }), false],
    ['全体 1 MiB', totalOf(MIB), true],
    ['全体 1 MiB + 1 バイト', totalOf(MIB + 1), false],
  ] as const)('%s', (_label, input, accepted) => {
    if (_label.startsWith('全体')) expect(JSON.stringify(input).length).toBe(_label.endsWith('1 バイト') ? MIB + 1 : MIB);
    expect(parsePlacementInput(input) !== null).toBe(accepted);
  });

  it('長さ 1.0005 のクォータニオンは長さ 1 にして保存先へ渡る', async () => {
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    const q = { x: 0.1, y: 0.2, z: 0.3, w: 0 };
    q.w = Math.sqrt(1.0005 ** 2 - 0.01 - 0.04 - 0.09);
    expect((await h.call(C.placementPut, handle, null, placementInput({ quaternion: q }), null, null)).ok).toBe(true);
    const sent = h.spies.putPlacement.mock.calls[0]![2].quaternion;
    expect(Math.abs(Math.hypot(sent.x, sent.y, sent.z, sent.w) - 1)).toBeLessThanOrEqual(1e-12);
  });
});

describe('UT-1306 LibraryItemInput とカテゴリ名の検証', () => {
  it.each([
    ['禁止の名前の fileName', { fileName: 'CON.txt' }, false],
    ['null のサムネイル', { thumbnailFileName: null }, true],
    ['禁止の名前のサムネイル', { thumbnailFileName: 'a/b.png' }, false],
    ['yUpToZUp true', { yUpToZUp: true }, true],
    ['yUpToZUp false', { yUpToZUp: false }, true],
    ['yUpToZUp 無し', {}, true],
    ['yUpToZUp 文字列 true', { yUpToZUp: 'true' }, false],
    ...(['none', 'center', 'min', 'bottom-center'] as const).map((c) => [`原点補正 ${c}`, { boundingBoxOriginCorrectionType: c }, true] as const),
    ['原点補正 top', { boundingBoxOriginCorrectionType: 'top' }, false],
  ] as const)('%s', (_label, over, accepted) => {
    expect(parseLibraryItemInput(itemInput(over)) !== null).toBe(accepted);
  });

  it('カテゴリ名', () => {
    expect(normalizeCategoryName(` ${'a'.repeat(200)} `)).toBe('a'.repeat(200));
    for (const v of ['   ', 'a'.repeat(201), 'a\u0007b']) expect(normalizeCategoryName(v), JSON.stringify(v)).toBeNull();
  });

  it('IPC: 違反は invalidArgument で保存先を呼ばず、前後の空白を除いて渡す', async () => {
    const h = await model3dHarness(tmp());
    for (const name of ['   ', 'a'.repeat(201), 'a\u0007b']) {
      expect(await h.call(C.categoryAdd, name)).toEqual(INVALID);
      expect(await h.call(C.libraryPut, null, itemInput(), null, name, null)).toEqual(INVALID);
    }
    expect(await h.call(C.libraryPut, null, itemInput({ yUpToZUp: 'true' }), null, null, null)).toEqual(INVALID);
    expect(operationsCalled(h.spies)).toEqual([]);
    expect((await h.call(C.categoryAdd, ` ${'a'.repeat(200)} `)).ok).toBe(true);
    expect(h.spies.addCategory).toHaveBeenCalledWith('a'.repeat(200));
  });
});

describe('UT-1307 ファイルの指し方と置き場の区分は 3 つと 2 つの形だけを受け、知らないキーを拒む', () => {
  const model = { area: 'placementModel', handle: 1, id: 'x', name: 'a.glb' };
  const icon = { area: 'placementIcon', handle: 1, id: 'x' };
  const lib = { area: 'library', itemId: 'x', name: 'a.glb' };
  it('FileRefDto', () => {
    for (const v of [model, icon, lib]) expect(parseFileRef(v), v.area).toEqual(v);
    for (const v of [{ ...icon, name: 'a.glb' }, { ...lib, handle: 1 }, { ...lib, area: 'other' }, { area: 'placementModel', handle: 1, id: 'x' }, { area: 'library', name: 'a' }]) {
      expect(parseFileRef(v), JSON.stringify(v)).toBeNull();
    }
  });
  it('AreaDto と役割', async () => {
    expect(parseArea({ kind: 'placements', handle: 1 })).toEqual({ kind: 'placements', handle: 1 });
    expect(parseArea({ kind: 'library' })).toEqual({ kind: 'library' });
    expect(parseArea({ kind: 'library', handle: 1 })).toBeNull();
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    for (const [role, area] of [['model', { kind: 'library' }], ['icon', { kind: 'placements', handle }], ['thumbnail', { kind: 'library' }]] as const) {
      expect((await h.call(C.prepareBegin, randomUUID(), area, role, `${role}.png`, 1)).ok, role).toBe(true);
    }
    expect(await h.call(C.prepareBegin, OP, { kind: 'library' }, 'other', 'a.png', 1)).toEqual(INVALID);
    expect(await h.call(C.prepareBegin, OP, { kind: 'library', handle: 1 }, 'model', 'a.png', 1)).toEqual(INVALID);
    expect(await h.call(C.fileStat, { ...icon, name: 'a.glb' })).toEqual(INVALID);
    expect(h.spies.prepare).toHaveBeenCalledTimes(3);
    expect(h.spies.statFile).not.toHaveBeenCalled();
  });
});

describe('UT-W830 model3d-api の検証関数の分岐', () => {
  it('オブジェクトでない値・配列・null・余分なキーは偽', () => {
    const parsers = [parsePlacementInput, parseLibraryItemInput, parseFileRef, parseArea, parseWriteCondition];
    for (const parse of parsers) for (const v of [1, 'x', [], null, undefined]) expect(parse(v), `${parse.name} ${JSON.stringify(v)}`).toBeNull();
    expect(parsePlacementInput({ ...placementInput(), extra: 1 })).toBeNull();
    expect(parseLibraryItemInput({ ...itemInput(), extra: 1 })).toBeNull();
    expect(parseWriteCondition({ kind: 'absent', version: 'v' })).toBeNull();
    expect(parseWriteCondition({ kind: 'match' })).toBeNull();
    expect(parseWriteCondition({ kind: 'match', version: 'v', x: 1 })).toBeNull();
    expect(parseWriteCondition({ kind: 'other' })).toBeNull();
    expect(parseWriteCondition({ kind: 'absent' })).toEqual({ kind: 'absent' });
    expect(parseWriteCondition({ kind: 'match', version: 'v' })).toEqual({ kind: 'match', version: 'v' });
  });

  it('各項目だけが違反の値は偽で、全部を満たす値だけが真', () => {
    expect(parsePlacementInput(placementInput())).not.toBeNull();
    for (const over of [
      { title: 1 },
      { description: 1 },
      { position: { x: 0, y: 0 } },
      { position: { x: 0, y: 0, z: 0, w: 0 } },
      { quaternion: { x: 0, y: 0, z: 0 } },
      { attributes: {} },
      { attributes: [{ name: 'a' }] },
      { attributes: [{ name: 'a', value: 1 }] },
      { attributes: [1] },
      { held: [] },
      { held: { a: 1n } },
    ]) {
      expect(parsePlacementInput(placementInput(over)), JSON.stringify(over, (_k, v: unknown) => (typeof v === 'bigint' ? 'bigint' : v))).toBeNull();
    }
    expect(parseLibraryItemInput(itemInput())).not.toBeNull();
    for (const over of [{ categoryName: '' }, { title: '' }, { title: 'a'.repeat(201) }, { fileName: '' }, { thumbnailFileName: 1 }]) expect(parseLibraryItemInput(itemInput(over)), JSON.stringify(over)).toBeNull();
    expect(isHandle(1)).toBe(true);
    for (const v of [0, -1, 1.5, 2 ** 53, '1']) expect(isHandle(v), String(v)).toBe(false);
  });

  it('保存先の例外は Result に写り、invalidArgument は保存先を呼ばない', async () => {
    const h = await model3dHarness(tmp());
    h.spies.listLibrary.mockRejectedValueOnce(new StorageError('corrupt'));
    expect(await h.call(C.libraryList)).toEqual({ ok: false, error: { kind: 'corrupt' } });
  });
});
