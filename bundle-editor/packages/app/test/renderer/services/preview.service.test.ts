// renderer/services/preview.service.ts・overlay.service.ts の捨てる時(詳細設計 §5.24・§2.12・§2.19。test-unit/app-edit.yml の UT-619・UT-W166・UT-670、app-edit-branches.yml の UT-W178、app-blur-settings.yml の UT-919)。
import { describe, expect, it } from 'vitest';
import type { Mask2d } from '@bundle-editor/core/geometry';
import type { Mask2dPanoramaPatch, ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import type { MaskPreviewValue } from '../../../src/renderer/services/edit-ports.ts';
import { OverlayService } from '../../../src/renderer/services/overlay.service.ts';
import { PreviewService, type PreviewTileSink } from '../../../src/renderer/services/preview.service.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { A, B, M, v0 } from '../edit/fixtures.ts';
import { fakeRequests } from './edit-fakes.ts';
import { EditStore } from '../../../src/renderer/services/edit-store.service.ts';
import { ProjectStore } from '../../../src/renderer/services/project-store.service.ts';
import { fakeProjectDeps } from './fakes.ts';

const pano = (index: number) => ({ key: `0/${String(index).padStart(5, '0')}`, dataset: 0, index, name: String(index).padStart(5, '0') });
const SUMMARY = { datasets: [{ position: 0, folder: 'ds-a', displayName: 'DS A' }], panoramas: [pano(0), pano(1)] } as unknown as BundleSummary;
const P = '0/00000';
const Q = '0/00001';
const N: Mask2d = { id: 'N', target: { dataset: 'ds-a', index: 1 }, shape: M.shape, panorama: M.panorama };
const tiles = (...indices: number[]): MaskPreviewValue => ({ tiles: indices.map((index) => ({ index, mime: 'image/jpeg', data: new Uint8Array([index]) })) });
const tick = () => new Promise((r) => setTimeout(r, 0));

/** 区画の差し替えを記録する偽の PanoView(区画 9 は元のタイルを持たない)。 */
function sink() {
  const log: string[] = [];
  const s: PreviewTileSink = {
    replace: (index) => log.push(`replace ${index}`),
    restore: (index) => log.push(`restore ${index}`),
    hasOriginal: (index) => index !== 9,
    remove: (index) => log.push(`remove ${index}`),
  };
  return { s, log };
}

function world() {
  const value: ProjectValue = { ...v0(), volumes: [A, { ...B, panorama: { method: 'none', strengthDeg: 1, fillColor: '#808080' } }], masks2d: [M, N] };
  const f = fakeRequests();
  const view = sink();
  const preview = new PreviewService({ requests: f.requests, value: () => value, summary: () => SUMMARY, decode: async (t) => t.index, sink: () => view.s });
  const overlay = new OverlayService({ requests: f.requests, value: () => value });
  overlay.setServiceState('ready');
  preview.setServiceState('ready');
  return { f, view, preview, overlay, value };
}

describe('UT-619 プレビューは ON の間、契機ごとに今の地点のパノラマへの処理が「無し」以外のボリュームとその地点の 2D マスクで送り、届いたタイルを差し替え、OFF で元へ戻す', () => {
  it('UT-619 1〜4', async () => {
    const w = world();
    w.preview.setPano(P);
    w.preview.setEnabled(true);
    const first = w.f.preview[0]!;
    expect(first.args.volumes.map((v) => v.id)).toEqual(['A']);
    expect(first.args.masks2d.map((m) => m.id)).toEqual(['M']);
    expect(first.args.export).toBe(w.value.export);
    first.resolve(tiles(3, 7));
    await tick();
    expect(w.view.log.splice(0)).toEqual(['replace 3', 'replace 7']);
    w.preview.refresh();
    w.f.preview[1]!.resolve(tiles(7, 9));
    await tick();
    expect(w.view.log.splice(0)).toEqual(['restore 3', 'replace 7', 'replace 9']);

    w.preview.setDragging(true);
    w.preview.refresh();
    expect(w.f.preview).toHaveLength(2);
    w.preview.setDragging(false);

    w.preview.refresh();
    w.preview.refresh();
    w.f.preview[3]!.resolve(tiles(7, 9));
    await tick();
    w.f.preview[2]!.resolve(tiles(1));
    await tick();
    expect(w.view.log.splice(0)).toEqual(['replace 7', 'replace 9']);

    w.preview.refresh();
    const pending = w.f.preview[4]!;
    w.preview.setEnabled(false);
    expect(pending.signal.aborted).toBe(true);
    expect(w.view.log.splice(0)).toEqual(['restore 7', 'remove 9']);
  });
});

describe('UT-W166 OverlayService・PreviewService は地点の移動と bundle を閉じる時に要求を取り消して持ち物を捨てる', () => {
  async function holding() {
    const w = world();
    w.overlay.panoShown(P);
    w.f.overlay[0]!.resolve({ format: 'equirect', width: 1, height: 1, volumes: [{ id: 'A', rects: [] }], invalid: [] });
    w.preview.setPano(P);
    w.preview.setEnabled(true);
    w.f.preview[0]!.resolve(tiles(3));
    await tick();
    w.overlay.valueChanged();
    w.overlay.panoShown(P);
    w.preview.refresh();
    w.view.log.length = 0;
    return w;
  }

  it('UT-W166 1. 地点の移動と bundle を閉じる時は両方の要求を取り消し、区分を捨て、差し替えを戻す', async () => {
    const a = await holding();
    a.overlay.leave();
    a.preview.setPano(Q);
    expect(a.f.overlay[a.f.overlay.length - 1]!.signal.aborted).toBe(true);
    expect(a.f.preview[1]!.signal.aborted).toBe(true);
    expect(a.overlay.layer()).toBeNull();
    expect(a.view.log).toEqual(['restore 3']);
    const before = a.f.overlay.length;
    a.overlay.panoShown(Q);
    expect(a.f.overlay).toHaveLength(before + 1);
    expect([a.f.overlay[before]!.args.pano, a.f.overlay[before]!.args.coarse]).toEqual([Q, false]);

    const b = await holding();
    b.overlay.leave();
    b.preview.reset();
    expect(b.f.overlay[b.f.overlay.length - 1]!.signal.aborted).toBe(true);
    expect(b.f.preview[1]!.signal.aborted).toBe(true);
    expect(b.overlay.layer()).toBeNull();
    expect(b.view.log).toEqual(['restore 3']);
  });

  it('UT-W166 2. 点群表示へ切り替えた後は重ね表示の要求を送らない', async () => {
    const c = await holding();
    c.overlay.leave();
    const n = c.f.overlay.length;
    c.overlay.valueChanged();
    c.overlay.dragMove([A], false);
    expect(c.f.overlay).toHaveLength(n);
  });
});

describe('UT-W178 プレビューの残りの枝: 同じ地点・地点なし、画像にする間の取り消し、失敗の種類と古い失敗、差し替え口が無いとき', () => {
  it('UT-W178 1. 同じ地点を渡しても送り直さず、地点なし(null)は送らない', async () => {
    const w = world();
    w.preview.setPano(P);
    w.preview.setEnabled(true);
    expect(w.f.preview).toHaveLength(1);
    w.preview.setPano(P);
    expect([w.f.preview.length, w.f.preview[0]!.signal.aborted]).toEqual([1, false]);
    w.preview.setPano(null);
    expect([w.f.preview.length, w.f.preview[0]!.signal.aborted]).toEqual([1, true]);
  });

  it('UT-W178 2. 画像にする間に OFF にすると、届いたタイルを差し替えない', async () => {
    const value: ProjectValue = { ...v0(), volumes: [A], masks2d: [] };
    const f = fakeRequests();
    const view = sink();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const preview = new PreviewService({ requests: f.requests, value: () => value, summary: () => SUMMARY, decode: async (t) => (await gate, t.index), sink: () => view.s });
    preview.setServiceState('ready');
    preview.setPano(P);
    preview.setEnabled(true);
    f.preview[0]!.resolve(tiles(3));
    await tick();
    preview.setEnabled(false);
    release();
    await tick();
    expect(view.log).toEqual([]);
    expect(preview.busy()).toBe(false);
  });

  it('UT-W178 3. ABORTED・MASK_SERVICE_UNAVAILABLE は理由を出さず前の差し替えを残し、ほかの失敗は理由を出す。古い要求の失敗は何もしない', async () => {
    for (const [error, reason] of [
      [{ code: 'ABORTED', params: {} }, null],
      [{ code: 'MASK_SERVICE_UNAVAILABLE', params: {} }, null],
      [{ code: 'NVR_FORMAT', params: { entry: 'e' } }, { code: 'NVR_FORMAT', params: { entry: 'e' } }],
    ] as const) {
      const w = world();
      w.preview.setPano(P);
      w.preview.setEnabled(true);
      w.f.preview[0]!.resolve(tiles(3));
      await tick();
      w.view.log.length = 0;
      w.preview.refresh();
      w.f.preview[1]!.reject(error);
      await tick();
      expect([w.preview.error(), w.preview.busy(), w.view.log]).toEqual([reason, false, []]);
    }
    const w = world();
    w.preview.setPano(P);
    w.preview.setEnabled(true);
    w.preview.refresh();
    w.f.preview[0]!.reject({ code: 'NVR_FORMAT', params: {} });
    await tick();
    expect([w.preview.error(), w.preview.busy()]).toEqual([null, true]);
  });

  it('UT-W178 4. 差し替え口が無い(パノラマ表示でない)ときは届いたタイルを捨てる', async () => {
    const f = fakeRequests();
    const preview = new PreviewService({ requests: f.requests, value: () => v0(), summary: () => SUMMARY, decode: async (t) => t.index, sink: () => null });
    preview.setServiceState('ready');
    preview.setPano(P);
    preview.setEnabled(true);
    f.preview[0]!.resolve(tiles(3));
    await tick();
    expect([preview.busy(), preview.error()]).toEqual([false, null]);
    preview.setEnabled(false);
    expect(f.preview).toHaveLength(1);
  });
});

describe('UT-670 プレビューのエラーは地点の移動・OFF・bundle を閉じる時に消え、同じ地点で作り直すだけでは次の応答まで残る', () => {
  const fail = async (w: ReturnType<typeof world>): Promise<void> => {
    w.f.preview[w.f.preview.length - 1]!.reject({ code: 'NVR_FORMAT', params: { entry: 'e' } });
    await tick();
    expect(w.preview.error()?.code).toBe('NVR_FORMAT');
  };
  it('UT-670 1〜4', async () => {
    const w = world();
    w.preview.setPano(P);
    w.preview.setEnabled(true);
    await fail(w);
    // 1. 同じ地点を渡す・作り直すだけでは消さない。
    w.preview.setPano(P);
    w.preview.refresh();
    expect(w.preview.error()?.code).toBe('NVR_FORMAT');
    await fail(w);
    // 2. 地点の移動で消す。
    w.preview.setPano(Q);
    expect(w.preview.error()).toBeNull();
    await fail(w);
    // 3. OFF で消す。
    w.preview.setEnabled(false);
    expect(w.preview.error()).toBeNull();
    w.preview.setEnabled(true);
    await fail(w);
    // 4. bundle を閉じる時に消す。
    w.preview.reset();
    expect(w.preview.error()).toBeNull();
  });
});

describe('UT-919 2D マスクの処理を書くとプレビューが ON の間だけ作り直し、そのマスクの値を送り、取り消すと元の値を送る', () => {
  it('UT-919 1〜4', async () => {
    const project = new ProjectStore(fakeProjectDeps().deps);
    const base = v0();
    project.applyProbe({ kind: 'opened', defaultPath: '/d/s.mask.json', path: '/d/s.mask.json', value: base, migration: null }, '/d/s.bundle', base.source as never);
    const edit = new EditStore({ project, volumeLabel: () => 'ボリューム', mask2dLabel: () => 'Panoマスク' });
    const f = fakeRequests();
    const view = sink();
    const preview = new PreviewService({ requests: f.requests, value: () => project.value() as ProjectValue, summary: () => SUMMARY, decode: async (t) => t.index, sink: () => view.s });
    preview.setServiceState('ready');
    preview.setPano(P);
    preview.setEnabled(true);
    f.preview[0]!.resolve(tiles());
    await tick();
    const sent = f.preview.length;
    // 書き込みは値の変化の契機(AppShell の effect)と同じく refresh を呼ぶ。
    const write = (patch: Mask2dPanoramaPatch): void => {
      edit.setMask2dPanorama('M', patch);
      preview.refresh();
    };
    const sentMask = (): unknown => f.preview.at(-1)!.args.masks2d.find((m) => m.id === 'M')?.panorama;
    write({ method: 'fill' });
    expect(f.preview.length - sent).toBe(1);
    expect(sentMask()).toMatchObject({ method: 'fill' });
    // 処理の変更は履歴に入り、取り消すと値が戻る(取り消しでも AppShell の effect が refresh を呼ぶ)。
    expect(edit.undo()).toBe(true);
    preview.refresh();
    expect(f.preview.length - sent).toBe(2);
    expect(sentMask()).toEqual(v0().masks2d[0]?.panorama);
    // OFF の間は送らない。
    preview.setEnabled(false);
    write({ strengthDeg: 2 });
    expect(f.preview.length - sent).toBe(2);
  });
});

describe('全周へのプレビュー(詳細設計 §4.70)', () => {
  function setup() {
    const requested: string[] = [];
    const value = v0();
    const main = sink();
    const log: string[] = [];
    const service = new PreviewService({
      requests: {
        preview: async (args) => {
          requested.push(args.pano);
          return tiles(1, 2);
        },
      },
      value: () => value,
      summary: () => SUMMARY,
      decode: async (t) => `main${t.index}`,
      sink: () => main.s,
    });
    service.setThumbSink({
      decode: async (t) => ({ thumb: t.index }),
      apply: (pano, images) => log.push(`apply ${pano} ${images.map((i) => (i.image as { thumb: number }).thumb).join(',')}`),
      clear: () => log.push('clear'),
    });
    service.setServiceState('ready');
    return { service, requested, main, log };
  }

  it('UT-1789 点群表示の間は今の地点について求めて全周だけへ渡し、ビューの差し替えには触らない', async () => {
    const { service, requested, main, log } = setup();
    service.setEnabled(true);
    log.length = 0;
    service.setSelected(P);
    await tick();
    await tick();
    expect(requested).toEqual([P]);
    expect(log).toEqual(['clear', `apply ${P} 1,2`]);
    expect(main.log).toEqual([]);
  });

  it('UT-1790 パノラマ表示の間は 1 回の要求をビューと全周の両方へ渡し、OFF で全周も外す', async () => {
    const { service, requested, main, log } = setup();
    service.setEnabled(true);
    service.setPano(P);
    service.setSelected(P);
    await tick();
    await tick();
    expect(requested).toEqual([P]);
    expect(main.log.length).toBeGreaterThan(0);
    expect(log[log.length - 1]).toBe(`apply ${P} 1,2`);
    service.setEnabled(false);
    expect(log[log.length - 1]).toBe('clear');
  });

  it('UT-1792 パノラマ表示から点群表示へ移ると同じ地点を求め直して全周へ渡し、ビューの差し替えは元へ戻す', async () => {
    const { service, requested, main, log } = setup();
    service.setEnabled(true);
    service.setPano(P);
    service.setSelected(P);
    await tick();
    await tick();
    main.log.length = 0;
    service.setPano(null);
    await tick();
    await tick();
    expect(requested).toEqual([P, P]);
    expect(main.log.filter((l) => l.startsWith('replace'))).toEqual([]);
    expect(main.log.length).toBeGreaterThan(0);
    expect(log[log.length - 1]).toBe(`apply ${P} 1,2`);
  });

  // 呼び順は app-shell.ts の effect と同じ(setPano → setSelected)。作り直しには数十秒かかるので、同じ地点の間は前の結果を出し続ける。
  it('UT-1965 同じ地点のまま表示を行き来する間は全周の差し替えを外さず、地点が替わる・OFF・閉じる時に外す', async () => {
    const { service, requested, log } = setup();
    const settle = async () => {
      await tick();
      await tick();
    };
    service.setEnabled(true);
    service.setPano(P);
    service.setSelected(P);
    await settle();
    log.length = 0;

    // パノラマ → 点群。求め直している間も外さず、届いたら入れ替える。
    service.setPano(null);
    expect(log).toEqual([]);
    await settle();
    expect(log).toEqual([`apply ${P} 1,2`]);
    log.length = 0;

    // 点群 → パノラマ(同じ地点)。移動中(null)を挟んでも外さない。
    service.setSelected(null);
    service.setPano(P);
    service.setSelected(P);
    expect(log).toEqual([]);
    await settle();
    expect(log).toEqual([`apply ${P} 1,2`]);
    log.length = 0;

    // 別の地点へ移る。移動中は前の地点を出している枠のままで、着いた時に外す。
    service.setPano(null);
    service.setSelected(null);
    expect(log).toEqual([]);
    service.setPano(Q);
    expect(log).toEqual(['clear']);
    service.setSelected(Q);
    await settle();
    expect(requested[requested.length - 1]).toBe(Q);
    expect(log).toEqual(['clear', `apply ${Q} 1,2`]);
    log.length = 0;

    // 点群表示のまま別の地点へ移る。
    service.setPano(null);
    await settle();
    log.length = 0;
    service.setSelected(P);
    expect(log).toEqual(['clear']);
    await settle();
    log.length = 0;

    service.reset();
    expect(log).toEqual(['clear']);
  });
});
