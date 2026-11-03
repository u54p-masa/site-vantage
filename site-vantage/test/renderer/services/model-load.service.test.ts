// model-load.service.ts(詳細設計 §14.8.1、機能設計 §13.18.3・§13.23)。
import { describe, expect, it, vi } from 'vitest';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import type { FileRefDto } from '../../../src/shared/model3d-api.ts';
import { convertedName, ModelLoadService, type ModelBuilder, type ModelLayerPort } from '../../../src/renderer/services/model-load.service.ts';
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
