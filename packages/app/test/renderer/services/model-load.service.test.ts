// model-load.service.ts(詳細設計 §14.8.1、機能設計 §13.18.3・§13.23)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CadConvertRecord } from '../../../src/shared/cad-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import type { FileRefDto } from '../../../src/shared/model3d-api.ts';
import { convertedName, ModelLoadService, sibling, type ModelBuilder, type ModelLayerPort } from '../../../src/renderer/services/model-load.service.ts';
import { rowFromRecord } from '../../../src/renderer/services/model3d-scene.service.ts';
import { deferred, flush, record, storageHarness } from './model3d-fakes.ts';

interface Obj {
  readonly from: string;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function harness() {
  const h = storageHarness();
  const builder = {
    build: vi.fn<ModelBuilder<Obj>['build']>(async (name) => ({ root: { from: `built:${name}` }, occtResult: /\.(step|stp)$/i.test(name) ? { mesh: 1 } : null })),
    parseConverted: vi.fn<ModelBuilder<Obj>['parseConverted']>((bytes) => {
      const text = dec.decode(bytes);
      if (!text.startsWith('{')) return null;
      const json = JSON.parse(text) as { sourceVersion: string };
      return { sourceVersion: json.sourceVersion, build: () => ({ from: 'converted' }) };
    }),
    serializeConverted: vi.fn<ModelBuilder<Obj>['serializeConverted']>((_r, v) => enc.encode(JSON.stringify({ sourceVersion: v }))),
    buildTiled: vi.fn<ModelBuilder<Obj>['buildTiled']>(async () => ({ from: 'tiled' })),
  } satisfies ModelBuilder<Obj>;
  const layer = { add: vi.fn<ModelLayerPort<Obj>['add']>(), remove: vi.fn<ModelLayerPort<Obj>['remove']>() } satisfies ModelLayerPort<Obj>;
  const loader = new ModelLoadService<Obj>({ storage: h.storage, scene: h.scene, busy: h.busy, builder, layer });
  loader.setSite(7);
  return { ...h, builder, layer, loader };
}

/** 置き場ごとのファイル(鍵 → 中身と版)。無い鍵は notFound。 */
function files(h: ReturnType<typeof harness>, table: Record<string, { bytes: Uint8Array; version: string } | 'network'>) {
  const key = (ref: FileRefDto) => (ref.area === 'placementModel' ? `p:${ref.id}/${ref.name}` : ref.area === 'library' ? `l:${ref.itemId}/${ref.name}` : 'icon');
  h.bridge.fileStat.mockImplementation(async (ref) => {
    const f = table[key(ref)];
    if (f === undefined) return err('notFound');
    if (f === 'network') return err('network');
    return ok({ size: f.bytes.length, version: f.version });
  });
  h.bridge.fileRead.mockImplementation(async (ref, offset, size) => {
    const f = table[key(ref)];
    return f === undefined || f === 'network' ? err('notFound') : ok(f.bytes.slice(offset, offset + size));
  });
}

const file = (text: string, version: string) => ({ bytes: enc.encode(text), version });

function addRow(h: ReturnType<typeof harness>, id: string, name = 'a.glb', itemId?: string) {
  const attributes = [{ name: 'mmviewCadFilename', value: name }, ...(itemId === undefined ? [] : [{ name: 'mmviewSourceLibraryId', value: itemId }])];
  h.scene.upsertRow(rowFromRecord(record(id, 'v1', { attributes })));
}

describe('model-load.service', () => {
  it('UT-1377 表示の読み込みは重ねず、読む元の順と世代を守る', async () => {
    // a. 同じモデルを 2 回同時に頼む。
    const a = harness();
    addRow(a, 'm');
    files(a, { 'p:m/a.glb': file('glb', 'f1') });
    const [r1, r2] = await Promise.all([a.loader.show('m'), a.loader.show('m')]);
    expect(r1).toBe(r2);
    expect(a.bridge.fileRead).toHaveBeenCalledTimes(1);
    expect(a.layer.add).toHaveBeenCalledTimes(1);
    expect(a.scene.row('m')!.load).toBe('ready');
    // b. 配置のモデルが notFound → 元のアイテムのファイルを読む。
    const b = harness();
    addRow(b, 'm', 'a.glb', 'item-1');
    files(b, { 'l:item-1/a.glb': file('lib', 'f2') });
    await b.loader.show('m');
    expect(b.bridge.fileRead.mock.calls[0]![0]).toEqual({ area: 'library', itemId: 'item-1', name: 'a.glb' });
    expect(b.loader.sourceOf('m')).toEqual({ area: 'library', itemId: 'item-1', name: 'a.glb' });
    // c. 読み込み中にサイトを替える → 結果を捨てる。
    const c = harness();
    addRow(c, 'm');
    files(c, { 'p:m/a.glb': file('glb', 'f1') });
    const hold = deferred<{ root: Obj; occtResult: unknown }>();
    c.builder.build.mockImplementationOnce(() => hold.promise);
    const pc = c.loader.show('m');
    await flush();
    c.loader.setSite(8);
    hold.resolve({ root: { from: 'late' }, occtResult: null });
    expect(await pc).toEqual(err('aborted'));
    expect(c.layer.add).not.toHaveBeenCalled();
    expect(c.busy.loadCard()).toBeNull();
    // d. 2 つのうち 1 つが失敗。
    const d = harness();
    addRow(d, 'ok');
    addRow(d, 'bad', 'b.glb');
    files(d, { 'p:ok/a.glb': file('glb', 'f1') });
    await Promise.all([d.loader.show('ok'), d.loader.show('bad')]);
    expect(d.scene.row('ok')!.load).toBe('ready');
    expect(d.scene.row('bad')).toMatchObject({ load: 'failed', loadError: 'notFound' });
    expect(d.layer.add.mock.calls.map((x) => x[0])).toEqual(['ok']);
  });

  it('UT-1378 STEP の変換結果は元の版が一致するときだけ使い、違えば変換して条件付きで置き直す', async () => {
    const run = async (json: { bytes: Uint8Array; version: string } | undefined | 'network', stepEntry: { bytes: Uint8Array; version: string } | 'network' = file('step', 'V')) => {
      const h = harness();
      addRow(h, 'm', 'a.step');
      const table: Record<string, { bytes: Uint8Array; version: string } | 'network'> = { 'p:m/a.step': stepEntry };
      if (json !== undefined) table['p:m/a.json'] = json;
      files(h, table);
      if (stepEntry === 'network') {
        // 1 回目の file-stat だけ network(読み込みの中の file-stat は通る)。
        h.bridge.fileStat.mockImplementationOnce(async () => err('network'));
        table['p:m/a.step'] = file('step', 'V');
      }
      const put = deferred<Result<string>>();
      h.bridge.convertedBegin.mockImplementation(() => put.promise);
      const shown = await h.loader.show('m');
      return { h, shown, put };
    };
    const json = (v: string) => file(JSON.stringify({ sourceVersion: v }), 'J1');
    // a. 元の版 V → 変換しない。
    const a = await run(json('V'));
    expect(a.h.builder.build).not.toHaveBeenCalled();
    expect(a.h.layer.add.mock.calls[0]![1]).toEqual({ from: 'converted' });
    expect(a.h.loader.reused).toBe(1);
    expect(a.h.bridge.convertedBegin).not.toHaveBeenCalled();
    // b. 元の版 W・c. 0 バイト・d. 解析できない → 変換して match(読んだ a.json の版)。
    for (const j of [json('W'), file('', 'J1'), file('garbage', 'J1')]) {
      const x = await run(j);
      expect(x.h.builder.build).toHaveBeenCalledTimes(1);
      expect(x.shown.ok).toBe(true);
      await flush();
      expect(x.h.bridge.convertedBegin.mock.calls[0]!.slice(0, 1)).toEqual([{ area: 'placementModel', handle: 7, id: 'm', name: 'a.json' }]);
      expect(x.h.bridge.convertedBegin.mock.calls[0]![2]).toEqual({ kind: 'match', version: 'J1' });
    }
    // e. 無い → absent。
    const e = await run(undefined);
    await flush();
    expect(e.h.bridge.convertedBegin.mock.calls[0]![2]).toEqual({ kind: 'absent' });
    // 置く中身に元の版を添える。
    expect(e.h.builder.serializeConverted.mock.calls[0]![1]).toBe('V');
    // f. a.step の file-stat が network → a.json を読みも書きもせず変換する。
    const f = await run(json('V'), 'network');
    await flush();
    expect(f.h.builder.build).toHaveBeenCalledTimes(1);
    expect(f.h.bridge.fileRead.mock.calls.some((c) => c[0].area === 'placementModel' && c[0].name === 'a.json')).toBe(false);
    expect(f.h.bridge.convertedBegin).not.toHaveBeenCalled();
    // g. 置き直しの converted-begin が conflict → 知らせず表示を続ける。どれも置く処理を待たずに表示する。
    const g = await run(json('W'));
    expect(g.h.layer.add).toHaveBeenCalledTimes(1);
    g.put.resolve(err('conflict'));
    await flush();
    expect(g.h.notices.notices()).toEqual([]);
    expect(g.h.scene.row('m')!.load).toBe('ready');
    expect(convertedName('a.b.step')).toBe('a.b.json');
  });

  it('release は読み込み中を切り、シーンの分を外す。adopt は読み直さない', async () => {
    const h = harness();
    addRow(h, 'm');
    files(h, { 'p:m/a.glb': file('glb', 'f1') });
    h.loader.adopt('m', { from: 'dialog' }, null);
    await h.loader.show('m');
    expect(h.bridge.fileRead).not.toHaveBeenCalled();
    h.loader.release('m');
    expect(h.layer.remove).toHaveBeenCalledWith('m');
    expect(await h.loader.reload('m')).toEqual(ok(undefined));
    expect(h.bridge.fileRead).toHaveBeenCalledTimes(1);
  });
});

/** 変換の記録を返す組み立て(STEP は native・1200 ms)と、時計を持つ読み込みのサービス。 */
function convertHarness(convert: CadConvertRecord | null = { method: 'native', ms: 1200, fallback: null }) {
  const h = harness();
  const badge = { badgeStart: vi.fn(), badgeDone: vi.fn() };
  h.builder.build.mockImplementation(async (name) => {
    // 実物は ModelLoader → OcctConvertSwitch が札を立てる(詳細設計 §67.8.1)。
    badge.badgeStart(name);
    badge.badgeDone();
    return { root: { from: `built:${name}` }, occtResult: /\.(step|stp)$/i.test(name) ? { mesh: 1 } : null, convert: /\.(step|stp)$/i.test(name) ? convert : null };
  });
  let t = 0;
  const loader = new ModelLoadService<Obj>({ storage: h.storage, scene: h.scene, busy: h.busy, builder: h.builder, layer: h.layer, now: () => (t += 40) });
  loader.setSite(7);
  return { ...h, loader, badge };
}

describe('UT-7160 記録は ModelLoadResult.convert に載り、ModelLoadService が ID ごとに覚え、再利用では reused', () => {
  it('a・b・c', async () => {
    const a = convertHarness();
    addRow(a, 'm', 'part.step');
    files(a, { 'p:m/part.step': file('step', 'V') });
    await a.loader.show('m');
    expect(a.loader.convertOf('m')).toEqual({ method: 'native', ms: 1200, fallback: null });
    expect(a.builder.build.mock.calls[0]![3]).toBe(a.scene.row('m')!.working.title || 'part.step');
    await flush();
    expect(a.builder.serializeConverted).toHaveBeenCalledTimes(1);
    const b = convertHarness();
    addRow(b, 'm', 'part.step');
    files(b, { 'p:m/part.step': file('step', 'V'), 'p:m/part.json': file(JSON.stringify({ sourceVersion: 'V' }), 'J') });
    await b.loader.show('m');
    expect(b.loader.convertOf('m')).toEqual({ method: 'reused', ms: 40, fallback: null });
    const c = convertHarness();
    addRow(c, 'm', 'part.glb');
    files(c, { 'p:m/part.glb': file('glb', 'V') });
    await c.loader.show('m');
    expect(c.loader.convertOf('m')).toBeNull();
    expect(c.loader.convertOf('unknown')).toBeNull();
  });
});

describe('UT-7175 変換結果を読んだときは札を出さない', () => {
  it('OcctConvertSwitch を通らず、convertOf が reused で、属性編集の行が「変換: 変換結果」', async () => {
    const h = convertHarness();
    addRow(h, 'm', 'part.step');
    files(h, { 'p:m/part.step': file('step', 'V'), 'p:m/part.json': file(JSON.stringify({ sourceVersion: 'V' }), 'J') });
    await h.loader.show('m');
    expect(h.builder.build).not.toHaveBeenCalled();
    expect(h.badge.badgeStart).not.toHaveBeenCalled();
    expect(h.badge.badgeDone).not.toHaveBeenCalled();
    const c = h.loader.convertOf('m')!;
    expect(c).toMatchObject({ method: 'reused', fallback: null });
    const ja = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/ja.json'), 'utf8')) as { cadConvert: { attr: string; method: Record<string, string> } };
    expect(ja.cadConvert.attr.replace('{method}', ja.cadConvert.method[c.method]!)).toMatch(/^変換: 変換結果/);
  });
});

describe('UT-W3034 記録の受け渡しの分岐', () => {
  it('読み込みの失敗・取り消しで convert が来ない・同じ ID を読み直す・release と setSite で消す', async () => {
    const h = convertHarness();
    addRow(h, 'm', 'part.step');
    files(h, { 'p:m/part.step': file('step', 'V') });
    h.builder.build.mockRejectedValueOnce(new Error('occt'));
    expect((await h.loader.show('m')).ok).toBe(false);
    expect(h.loader.convertOf('m')).toBeNull();
    const hold = deferred<{ root: Obj; occtResult: unknown; convert: CadConvertRecord }>();
    h.builder.build.mockImplementationOnce(() => hold.promise);
    const pending = h.loader.show('m');
    await flush();
    h.loader.release('m');
    hold.resolve({ root: { from: 'late' }, occtResult: { mesh: 1 }, convert: { method: 'native', ms: 1, fallback: null } });
    await pending;
    expect(h.loader.convertOf('m')).toBeNull();
    await h.loader.show('m');
    expect(h.loader.convertOf('m')?.method).toBe('native');
    h.builder.build.mockImplementationOnce(async () => ({ root: { from: 'x' }, occtResult: { mesh: 1 }, convert: { method: 'wasmFallback', ms: 5, fallback: 'readFailed' } }));
    await h.loader.reload('m');
    expect(h.loader.convertOf('m')).toEqual({ method: 'wasmFallback', ms: 5, fallback: 'readFailed' });
    h.loader.setSite(8);
    expect(h.loader.convertOf('m')).toBeNull();
    // 組み立てが convert を返さない(古い口)ときは null。既定の時計。
    const plain = harness();
    addRow(plain, 'm', 'part.step');
    files(plain, { 'p:m/part.step': file('step', 'V') });
    await plain.loader.show('m');
    expect(plain.loader.convertOf('m')).toBeNull();
    const reusedDefault = harness();
    addRow(reusedDefault, 'm', 'part.step');
    files(reusedDefault, { 'p:m/part.step': file('step', 'V'), 'p:m/part.json': file(JSON.stringify({ sourceVersion: 'V' }), 'J') });
    await reusedDefault.loader.show('m');
    expect(reusedDefault.loader.convertOf('m')!.ms).toBeGreaterThanOrEqual(0);
  });
});

describe('UT-W3034 記録の受け渡しの分岐(読む元・タイル・変換結果の失敗の枝)', () => {
  it('読む元が無い・名前が無い・サイトが無い・タイルの失敗・元の stat が notFound・変換結果の読みの network・元の読みの失敗', async () => {
    expect(convertedName('noext')).toBe('noext.json');
    expect(sibling({ area: 'library', itemId: 'i', name: 'a.step' }, 'a.json')).toEqual({ area: 'library', itemId: 'i', name: 'a.json' });
    expect(() => sibling({ area: 'icon', itemId: 'i' } as unknown as FileRefDto, 'x')).toThrow();
    const h = convertHarness();
    expect(h.loader.sourceOf('none')).toBeNull();
    // 行が無い・ファイル名の属性が無い → notFound で convert は来ない。
    expect(await h.loader.show('none')).toEqual(err('notFound'));
    h.scene.upsertRow(rowFromRecord(record('noname', 'v1', { attributes: [] })));
    expect(await h.loader.show('noname')).toEqual(err('notFound'));
    expect(h.loader.convertOf('noname')).toBeNull();
    // サイトが無い。
    const none = convertHarness();
    addRow(none, 'm', 'part.step');
    none.loader.setSite(null);
    expect(await none.loader.show('m')).toEqual(err('notFound'));
    // タイル化したモデル: 目録が無い・タイルが読めない(corrupt)・取り消し(aborted)。
    const tiled = convertHarness();
    addRow(tiled, 't', 'm.svtiles');
    files(tiled, {});
    expect((await tiled.loader.show('t')).ok).toBe(false);
    files(tiled, { 'p:t/m.svtiles': file('{}', 'V') });
    tiled.builder.buildTiled.mockImplementationOnce(async (_m, readFile, signal) => {
      await readFile('missing.glb', signal);
      return { from: 'never' };
    });
    expect(await tiled.loader.show('t')).toEqual(err('corrupt'));
    tiled.builder.buildTiled.mockImplementationOnce(async () => ({ from: 'tiled' }));
    expect((await tiled.loader.show('t')).ok).toBe(true);
    expect(tiled.loader.convertOf('t')).toBeNull();
    // STEP の元の stat が notFound → 読み込みは notFound。
    const gone = convertHarness();
    addRow(gone, 'm', 'part.step');
    files(gone, {});
    expect(await gone.loader.show('m')).toEqual(err('notFound'));
    // 変換結果の読みが network → 変換するが置かない。元の読みが失敗 → その失敗。
    const net = convertHarness();
    addRow(net, 'm', 'part.step');
    files(net, { 'p:m/part.step': file('step', 'V'), 'p:m/part.json': 'network' });
    expect((await net.loader.show('m')).ok).toBe(true);
    await flush();
    expect(net.bridge.convertedBegin).not.toHaveBeenCalled();
    expect(net.loader.convertOf('m')?.method).toBe('native');
    const readFail = convertHarness();
    addRow(readFail, 'm', 'part.step');
    files(readFail, { 'p:m/part.step': file('step', 'V') });
    readFail.bridge.fileRead.mockImplementation(async () => err('network'));
    expect((await readFail.loader.show('m')).ok).toBe(false);
    expect(readFail.loader.convertOf('m')).toBeNull();
  });

  it('札の名前は行のタイトル、空なら元のファイル名', async () => {
    const h = convertHarness();
    h.scene.upsertRow(rowFromRecord(record('m', 'v1', { title: '', attributes: [{ name: 'mmviewCadFilename', value: 'part.step' }] })));
    files(h, { 'p:m/part.step': file('step', 'V') });
    await h.loader.show('m');
    expect(h.builder.build.mock.calls[0]![3]).toBe('part.step');
  });
});

describe('UT-7160 置いた直後(adopt)の変換の記録と変換結果の書き', () => {
  it('配置ダイアログの変換の記録を convertOf に入れ、元の版を添えて変換結果を無いときだけ置く', async () => {
    const h = convertHarness();
    addRow(h, 'm', 'part.step');
    files(h, { 'p:m/part.step': file('step', 'V9') });
    const source: FileRefDto = { area: 'placementModel', handle: 7, id: 'm', name: 'part.step' };
    h.loader.adopt('m', { from: 'dialog' }, source, { occtResult: { mesh: 1 }, convert: { method: 'native', ms: 800, fallback: null } });
    expect(h.loader.convertOf('m')).toEqual({ method: 'native', ms: 800, fallback: null });
    await flush();
    expect(h.builder.serializeConverted).toHaveBeenCalledWith({ mesh: 1 }, 'V9');
    expect(h.bridge.convertedBegin.mock.calls[0]![0]).toEqual({ area: 'placementModel', handle: 7, id: 'm', name: 'part.json' });
    expect(h.bridge.convertedBegin.mock.calls[0]![2]).toEqual({ kind: 'absent' });
    // wasm で置いたときも同じ。
    const w = convertHarness();
    addRow(w, 'm', 'part.step');
    files(w, { 'p:m/part.step': file('step', 'V1') });
    w.loader.adopt('m', { from: 'dialog' }, source, { occtResult: { mesh: 2 }, convert: { method: 'wasm', ms: 5, fallback: null } });
    await flush();
    expect(w.loader.convertOf('m')?.method).toBe('wasm');
    expect(w.builder.serializeConverted).toHaveBeenCalledWith({ mesh: 2 }, 'V1');
    // 変換しない形式・変換の結果が無い・元の stat の失敗・源が無いときは置かない。
    const glb = convertHarness();
    files(glb, { 'p:m/a.glb': file('glb', 'V') });
    glb.loader.adopt('m', { from: 'dialog' }, { ...source, name: 'a.glb' }, { occtResult: null, convert: null });
    glb.loader.adopt('n', { from: 'dialog' }, source);
    glb.loader.adopt('o', { from: 'dialog' }, null, { occtResult: { mesh: 1 }, convert: null });
    await flush();
    expect(glb.loader.convertOf('m')).toBeNull();
    expect(glb.bridge.convertedBegin).not.toHaveBeenCalled();
    const gone = convertHarness();
    files(gone, {});
    gone.loader.adopt('m', { from: 'dialog' }, source, { occtResult: { mesh: 1 }, convert: null });
    await flush();
    expect(gone.bridge.convertedBegin).not.toHaveBeenCalled();
  });
});
