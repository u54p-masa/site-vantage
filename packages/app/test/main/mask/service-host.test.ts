// main/mask/service-host.ts MaskServiceHost(詳細設計 §73.12.3。単体試験仕様 test-unit/mask-4.yml の UT-9506〜UT-9515)。
// bundle-editor の mask-service-host.test.ts(UT-660〜UT-664・UT-667・UT-W185・UT-1066)を、main の口(4 つの頼み・onState・onCounted・locate)に合わせて移したもの。
// child_process の spawn は偽物にする(子ごとに pid を振り、標準入力に書かれた行を記録し、標準出力へ塊を流し、close を外から起こす)。子が返す行は mask-service の形を試験が手で作る。
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KeyStatus } from '../../../src/main/mask/hit-ledger.ts';
import type { ChildLike, MaskToolsLocation, SpawnOptionsLike } from '../../../src/main/mask/mask-tools.ts';
import { MASK_SERVICE_READY_TIMEOUT_MS, MASK_SERVICE_STOP_MS, MASK_SERVICE_URGENT_TIMEOUT_MS, MaskServiceHost, type MaskHostCall, type MaskHostPano, type MaskHostState } from '../../../src/main/mask/service-host.ts';
import type { Volume } from '../../../src/shared/be-core.ts';
import { maskShapeKey } from '../../../src/shared/mask-keys.ts';

afterEach(() => {
  vi.useRealTimers();
});

class FakeStream extends EventEmitter {
  setEncoding(): this {
    return this;
  }
}

class FakeChild extends EventEmitter implements ChildLike {
  static nextPid = 5000;
  readonly pid = FakeChild.nextPid++;
  readonly written: Record<string, unknown>[] = [];
  ends = 0;
  readonly kills: (string | undefined)[] = [];
  readonly stdin = {
    write: (chunk: string): boolean => {
      for (const line of chunk.split('\n').filter((l) => l !== '')) this.written.push(JSON.parse(line) as Record<string, unknown>);
      return true;
    },
    end: () => {
      this.ends++;
    },
    on: () => this.stdin,
  };
  readonly stdout = new FakeStream();
  readonly stderr = new FakeStream();
  kill(signal?: NodeJS.Signals): boolean {
    this.kills.push(signal);
    return true;
  }
  /** 標準出力へ 1 行流す。 */
  send(value: unknown): void {
    this.stdout.emit('data', `${JSON.stringify(value)}\n`);
  }
  ready(): void {
    this.send({ t: 'ready' });
  }
  /** 異常終了(止める指示をしていない close)。 */
  crash(code = 1): void {
    this.emit('close', code, null);
  }
  reqs(op?: string): Record<string, unknown>[] {
    return this.written.filter((m) => m['t'] === 'req' && (op === undefined || m['op'] === op));
  }
  cancels(): Record<string, unknown>[] {
    return this.written.filter((m) => m['t'] === 'cancel');
  }
}

const OK: MaskToolsLocation = { ok: true, node: '/n/node', cliEntry: '/c/main.js' };
const BUNDLE = '/d/site.bundle';

/** 地点 P・Q・R(ds-a の 0・1・2。正距円筒)と K(ds-b の 0。キューブ)。数える順の試験のため x を 0・5・10・20 にする。 */
const P = 1_000_000;
const Q = 1_000_001;
const R = 1_000_002;
const K = 2_000_000;
const PANOS: MaskHostPano[] = [
  { imageId: P, dataset: 'ds-a', index: 0, format: 'equirect', position: [0, 0, 1.5] },
  { imageId: Q, dataset: 'ds-a', index: 1, format: 'equirect', position: [5, 0, 1.5] },
  { imageId: R, dataset: 'ds-a', index: 2, format: 'equirect', position: [10, 0, 1.5] },
  { imageId: K, dataset: 'ds-b', index: 0, format: 'cubemap', position: [20, 0, 1.5] },
];
const servicePano = (imageId: number) => {
  const p = PANOS.find((x) => x.imageId === imageId)!;
  return { dataset: p.dataset, index: p.index };
};

const volume = (id: string, x: number): Volume => ({
  id,
  name: id,
  shape: { type: 'rect', center: [x, 0], width: 1, depth: 1, rotationDeg: 0 },
  zBottom: 0,
  zTop: 2,
  pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
  panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
});
const A = volume('a', 2);
const B = volume('b', 4);
const C = volume('c', 6);
const keyOf = (v: Volume): string => maskShapeKey(v, {});

type Counted = { request: number; statuses: readonly { readonly key: string; readonly status: KeyStatus; readonly hit: number | null; readonly unreadable: boolean }[] };

interface World {
  readonly host: MaskServiceHost;
  readonly children: FakeChild[];
  readonly spawns: { command: string; args: readonly string[]; options: SpawnOptionsLike }[];
  readonly states: MaskHostState[];
  readonly counted: Counted[];
  locates: number;
  child(): FakeChild;
}

function world(options: { locate?: () => Promise<MaskToolsLocation>; panos?: MaskHostPano[] } = {}): World {
  const children: FakeChild[] = [];
  const spawns: World['spawns'] = [];
  const states: MaskHostState[] = [];
  const counted: Counted[] = [];
  const w: World = {
    host: undefined as unknown as MaskServiceHost,
    children,
    spawns,
    states,
    counted,
    locates: 0,
    child: () => children.at(-1)!,
  };
  const host = new MaskServiceHost({
    locate: () => {
      w.locates++;
      return options.locate === undefined ? Promise.resolve(OK) : options.locate();
    },
    spawn: (command, args, opts) => {
      spawns.push({ command, args, options: opts });
      const child = new FakeChild();
      children.push(child);
      return child;
    },
    bundlePath: BUNDLE,
    panos: options.panos ?? PANOS,
    onState: (state) => states.push(state),
    onCounted: (request, statuses) => counted.push({ request, statuses }),
  });
  (w as { host: MaskServiceHost }).host = host;
  return w;
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
/** 誤りの符号(成功なら null)。 */
const codeOf = async (call: MaskHostCall<unknown>): Promise<string | null> => {
  try {
    await call.promise;
    return null;
  } catch (error) {
    return (error as { code: string }).code;
  }
};
/** 起こして ready にする。 */
const started = async (w: World): Promise<void> => {
  await settle();
  w.child().ready();
  await settle();
};

const overlayArgs = (pano: number = P) => ({ pano, volumes: [A], occlusion: {}, level: 2, coarse: false });
const overlayValue = { format: 'equirect', width: 1, height: 1, volumes: [], invalid: [] };
const previewArgs = (pano: number = P) => ({ pano, volumes: [A], masks2d: [], export: {} });

describe('UT-9506 ヘルパーは最初の頼みで locate() の Node で CLI の mask-service を起こし、locate() が ok: false なら unavailable にして断り、次の頼みで確かめ直す', () => {
  it('UT-9506 a. idle のうちは起こさず、最初の頼みで起こす。起こし方と状態', async () => {
    const w = world();
    await settle();
    expect([w.host.state, w.spawns.length, w.locates, w.states]).toEqual(['idle', 0, 0, []]);
    const call = w.host.overlay(overlayArgs());
    await settle();
    expect(w.locates).toBe(1);
    expect(w.spawns).toHaveLength(1);
    expect(w.spawns[0]!.command).toBe('/n/node');
    expect(w.spawns[0]!.args).toEqual(['/c/main.js', 'mask-service', BUNDLE]);
    expect(w.spawns[0]!.options).toEqual({ windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
    expect([w.host.state, w.host.pid]).toEqual(['starting', w.child().pid]);
    w.child().ready();
    await settle();
    expect(w.states).toEqual(['starting', 'ready']);
    call.cancel();
    await codeOf(call);
  });

  it('UT-9506 b. ok: false なら unavailable で、頼みは MASK_SERVICE_UNAVAILABLE。次の頼みで locate() をもう一度試し、通れば起こす', async () => {
    let location: MaskToolsLocation = { ok: false, reason: 'nodeNotFound' };
    const w = world({ locate: async () => location });
    const first = w.host.overlay(overlayArgs());
    const second = w.host.count({ volumes: [A], occlusion: {} });
    expect(await codeOf(first)).toBe('MASK_SERVICE_UNAVAILABLE');
    expect(await codeOf(second)).toBe('MASK_SERVICE_UNAVAILABLE');
    expect([w.host.state, w.spawns.length, w.locates]).toEqual(['unavailable', 0, 1]);
    location = OK;
    const third = w.host.overlay(overlayArgs());
    await settle();
    expect([w.locates, w.spawns.length, w.host.state]).toEqual([2, 1, 'starting']);
    expect(w.states).toEqual(['starting', 'unavailable', 'starting']);
    third.cancel();
    await codeOf(third);
  });
});

describe('UT-9507 ready の前の頼みは溜めて ready で順に送り、区画に maskShapeKey の鍵を付け、地点を { dataset, index } に直す', () => {
  it('UT-9507 a・b', async () => {
    const w = world();
    const overlay = w.host.overlay(overlayArgs());
    const preview = w.host.preview({ pano: Q, volumes: [A, B], masks2d: [{ x: 1 }], export: { occlusion: { marginPx: 3 } } });
    await settle();
    expect(w.child().reqs()).toEqual([]);
    w.child().ready();
    await settle();
    expect(w.child().reqs().map((r) => r['op'])).toEqual(['overlay', 'preview']);
    expect(w.child().reqs()[0]!['args']).toEqual({ pano: servicePano(P), volumes: [{ id: 'a', key: keyOf(A), volume: A }], occlusion: {}, level: 2, coarse: false });
    expect(w.child().reqs()[1]!['args']).toEqual({
      pano: servicePano(Q),
      volumes: [
        { id: 'a', key: maskShapeKey(A, { marginPx: 3 }), volume: A },
        { id: 'b', key: maskShapeKey(B, { marginPx: 3 }), volume: B },
      ],
      masks2d: [{ x: 1 }],
      export: { occlusion: { marginPx: 3 } },
    });
    // b: ready の後の頼みはすぐ送る。
    const later = w.host.cloudPreview({ volumes: [{ id: 'k1', volume: A }] });
    expect(w.child().reqs('cloudPreview')).toHaveLength(1);
    for (const call of [overlay, preview, later]) call.cancel();
    await Promise.all([overlay, preview, later].map(codeOf));
  });
});

describe('UT-9508 落ちるたびに落ちた数を 1 足し、res か counted を受けると 0 に戻し(ready では戻さない)、2 で stopped にして待っている頼みと以後の頼みを MASK_SERVICE_UNAVAILABLE にする', () => {
  /** 今の子が最後の req に応える。 */
  const answer = (w: World, ok: boolean): void => {
    const id = w.child().reqs().at(-1)!['id'];
    w.child().send(ok ? { t: 'res', id, ok: true, value: overlayValue } : { t: 'res', id, ok: false, error: { code: 'NVR_FORMAT', params: {} } });
  };

  it('UT-9508 a. ready をはさんで 2 回落ちると stopped。待っている頼みと以後の頼みは MASK_SERVICE_UNAVAILABLE で、起こさない', async () => {
    const w = world();
    const pending = codeOf(w.host.overlay(overlayArgs()));
    await started(w);
    w.child().crash();
    await settle();
    w.child().ready();
    await settle();
    w.child().crash();
    await settle();
    expect(w.states).toEqual(['starting', 'ready', 'starting', 'ready', 'stopped']);
    expect(await pending).toBe('MASK_SERVICE_UNAVAILABLE');
    expect(await codeOf(w.host.overlay(overlayArgs()))).toBe('MASK_SERVICE_UNAVAILABLE');
    expect(await codeOf(w.host.count({ volumes: [A], occlusion: {} }))).toBe('MASK_SERVICE_UNAVAILABLE');
    expect(w.spawns).toHaveLength(2);
  });

  it('UT-9508 b. 誤りの res の後は 0 に戻る(続けて 2 回落ちると止まる)。成功の res の後の 1 回では止まらない', async () => {
    const b = world();
    const call = b.host.overlay(overlayArgs());
    await started(b);
    b.child().crash();
    await settle();
    b.child().ready();
    await settle();
    answer(b, false);
    expect(await codeOf(call)).toBe('NVR_FORMAT');
    b.child().crash();
    await settle();
    expect(b.host.state).toBe('starting');
    b.child().crash();
    await settle();
    expect([b.host.state, b.spawns.length]).toEqual(['stopped', 3]);

    const d = world();
    const ok = d.host.overlay(overlayArgs());
    await started(d);
    d.child().crash();
    await settle();
    d.child().ready();
    await settle();
    answer(d, true);
    expect(await codeOf(ok)).toBeNull();
    d.child().crash();
    await settle();
    expect([d.host.state, d.spawns.length]).toEqual(['starting', 3]);
  });

  it('UT-9508 c. ready の前に 2 回落ちても stopped', async () => {
    const w = world();
    const call = codeOf(w.host.overlay(overlayArgs()));
    await settle();
    w.child().crash();
    await settle();
    w.child().crash();
    await settle();
    expect([w.host.state, w.spawns.length]).toEqual(['stopped', 2]);
    expect(await call).toBe('MASK_SERVICE_UNAVAILABLE');
  });

  it('UT-9508 d. counted の行だけを受けた後に落ちても、落ちた数は 0 に戻っている(2 回目で止まらない)', async () => {
    const w = world();
    const count = w.host.count({ volumes: [A], occlusion: {} });
    await started(w);
    w.child().crash();
    await settle();
    w.child().ready();
    await settle();
    const cid = w.child().reqs('count')[0]!['id'];
    w.child().send({ t: 'counted', id: cid, pano: servicePano(P), hits: [], examinedTiles: 1 });
    await settle();
    w.child().crash();
    await settle();
    expect([w.host.state, w.spawns.length]).toEqual(['starting', 3]);
    count.cancel();
    await codeOf(count);
  });
});

describe('UT-9509 retry() は stopped のとき(unavailable も。UT-10002)落ちた数を 0 に戻して idle にし、次の頼みでもう一度起こす', () => {
  it('UT-9509 a・b', async () => {
    const w = world();
    w.host.retry();
    expect(w.states).toEqual([]);
    const call = codeOf(w.host.overlay(overlayArgs()));
    await settle();
    w.child().crash();
    await settle();
    w.child().crash();
    await settle();
    expect(await call).toBe('MASK_SERVICE_UNAVAILABLE');
    expect(w.host.state).toBe('stopped');
    w.host.retry();
    expect([w.host.state, w.states.at(-1), w.spawns.length]).toEqual(['idle', 'idle', 2]);
    const again = w.host.overlay(overlayArgs());
    await started(w);
    expect([w.host.state, w.spawns.length, w.child().reqs('overlay').length]).toEqual(['ready', 3, 1]);
    // b: 起こし直した後は 1 回落ちても止まらない(落ちた数は 0 から)。
    w.child().crash();
    await settle();
    expect(w.host.state).toBe('starting');
    again.cancel();
    await codeOf(again);
  });
});

describe('UT-9510 落ちたら起こし直し、待っている overlay・preview を新しい子へ送り直し、count は台帳に無い分だけで組み直す', () => {
  it('UT-9510 a. overlay と preview を送り直し、応えは元の頼みに届く', async () => {
    const w = world();
    const overlay = w.host.overlay(overlayArgs());
    const preview = w.host.preview(previewArgs());
    await started(w);
    const first = w.child();
    first.crash();
    await settle();
    w.child().ready();
    await settle();
    expect(w.child().reqs().map((r) => [r['op'], r['args']])).toEqual(first.reqs().map((r) => [r['op'], r['args']]));
    w.child().send({ t: 'res', id: w.child().reqs()[0]!['id'], ok: true, value: { ...overlayValue, width: 2 } });
    expect(await overlay.promise).toEqual({ ...overlayValue, width: 2 });
    preview.cancel();
    await codeOf(preview);
  });

  it('UT-9510 b. count は数え終えた P を除いて組み直す', async () => {
    const w = world();
    const count = w.host.count({ volumes: [A, B], occlusion: {} });
    await started(w);
    const id = w.child().reqs('count')[0]!['id'];
    w.child().send({ t: 'counted', id, pano: servicePano(P), hits: [keyOf(A)], examinedTiles: 3 });
    await settle();
    w.child().crash();
    await settle();
    w.child().ready();
    await settle();
    const items = (w.child().reqs('count')[0]!['args'] as { items: { pano: { dataset: string; index: number }; keys: string[] }[] }).items;
    expect(items.map((i) => i.pano)).toEqual([servicePano(Q), servicePano(R), servicePano(K)]);
    for (const item of items) expect(item.keys).toEqual([keyOf(A), keyOf(B)]);
    count.cancel();
    await codeOf(count);
  });
  it('UT-9510 c. 落ちる前に全部の地点を数え終えていれば、送り直さずに null で応える', async () => {
    const w = world();
    const count = w.host.count({ volumes: [A], occlusion: {} });
    await started(w);
    const id = w.child().reqs('count')[0]!['id'];
    for (const p of PANOS) w.child().send({ t: 'counted', id, pano: servicePano(p.imageId), hits: [], examinedTiles: 1 });
    await settle();
    w.child().crash();
    await settle();
    w.child().ready();
    await settle();
    expect(await count.promise).toBeNull();
    expect(w.child().reqs()).toEqual([]);
  });
});

describe('UT-9511 子への id はホストが振り、応えは id で頼みに返す。cancel は送る前なら送らず、送った後は cancel の行を送り、どちらも ABORTED', () => {
  it('UT-9511 a. 後の頼みから応えても、それぞれの頼みに届く。ヘルパーの誤りの符号はそのまま', async () => {
    const w = world();
    const r5 = w.host.overlay(overlayArgs());
    const r6 = w.host.overlay(overlayArgs());
    expect(r6.id).not.toBe(r5.id);
    await started(w);
    const [c5, c6] = w.child().reqs().map((r) => r['id']);
    expect(c6).not.toBe(c5);
    w.child().send({ t: 'res', id: c6, ok: true, value: overlayValue });
    w.child().send({ t: 'res', id: c5, ok: false, error: { code: 'ABORTED', params: {} } });
    expect(await codeOf(r6)).toBeNull();
    expect(await codeOf(r5)).toBe('ABORTED');
  });

  it('UT-9511 b. 送る前の cancel は送らずに ABORTED、送った後の cancel は子へ振った id の cancel を 1 行送って ABORTED', async () => {
    const w = world();
    const before = w.host.overlay(overlayArgs());
    before.cancel();
    expect(await codeOf(before)).toBe('ABORTED');
    await started(w);
    expect(w.child().reqs()).toEqual([]);
    const after = w.host.preview(previewArgs());
    const cid = w.child().reqs('preview')[0]!['id'];
    after.cancel();
    expect(await codeOf(after)).toBe('ABORTED');
    expect(w.child().cancels()).toEqual([{ t: 'cancel', id: cid }]);
    // 取り消した後に届いた応えは捨てる(2 度目の cancel も何もしない)。
    w.child().send({ t: 'res', id: cid, ok: true, value: { tiles: [] } });
    after.cancel();
    await settle();
    expect(w.child().cancels()).toHaveLength(1);
  });

  it('UT-9511 c. 数え上げを取り消した後に届いた counted は台帳に入り、onCounted は呼ばない', async () => {
    const w = world();
    const count = w.host.count({ volumes: [A], occlusion: {} });
    await started(w);
    const cid = w.child().reqs('count')[0]!['id'];
    count.cancel();
    expect(await codeOf(count)).toBe('ABORTED');
    expect(w.child().cancels()).toEqual([{ t: 'cancel', id: cid }]);
    w.child().send({ t: 'counted', id: cid, pano: servicePano(Q), hits: [keyOf(A)], examinedTiles: 1 });
    await settle();
    expect(w.host.ledger.status(keyOf(A))).toEqual({ done: 1, total: 4, found: [Q], unreadable: 0 });
    expect(w.counted).toEqual([]);
  });
});

describe('UT-9512 JSON でない行を捨て、かけらに分かれた数十 MB の 1 行を 1 つの応えにし、プレビューの tiles[].index を区画の番号 region に直す', () => {
  it('UT-9512 a. 3 つのかけらに割れた 30 MB の重ね表示の応え', async () => {
    const w = world();
    const call = w.host.overlay(overlayArgs());
    await started(w);
    const cid = w.child().reqs()[0]!['id'];
    const classes = 'A'.repeat(30 * 1024 * 1024);
    const value = { format: 'equirect', width: 2048, height: 2560, volumes: [{ id: 'a', rects: [{ face: 0, x: 0, y: 0, width: 2048, height: 2560, classes }] }], invalid: [] };
    const line = `${JSON.stringify({ t: 'res', id: cid, ok: true, value })}\n`;
    w.child().stdout.emit('data', 'not json\n');
    const third = Math.floor(line.length / 3);
    for (const part of [line.slice(0, third), line.slice(third, 2 * third), line.slice(2 * third)]) w.child().stdout.emit('data', part);
    const got = await call.promise;
    expect(got.volumes[0]!.rects[0]!.classes.length).toBe(classes.length);
    expect(got).toEqual(value);
  });

  it('UT-9512 b. 正距円筒は 32、キューブは 48 で割った余りを region にし、data をバイト列に戻す', async () => {
    const w = world();
    const warm = w.host.overlay(overlayArgs());
    await started(w);
    warm.cancel();
    await codeOf(warm);
    const tile = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
    const equirect = w.host.preview(previewArgs(P));
    w.child().send({ t: 'res', id: w.child().reqs('preview')[0]!['id'], ok: true, value: { tiles: [{ index: 96 + 5, mime: 'image/jpeg', data: tile.toString('base64') }] } });
    expect(await equirect.promise).toEqual([{ region: 5, mime: 'image/jpeg', bytes: new Uint8Array(tile) }]);
    const cube = w.host.preview(previewArgs(K));
    w.child().send({ t: 'res', id: w.child().reqs('preview')[1]!['id'], ok: true, value: { tiles: [{ index: 144 + 47, mime: 'image/webp', data: '' }] } });
    const got = await cube.promise;
    expect(got).toEqual([{ region: 47, mime: 'image/webp', bytes: new Uint8Array(0) }]);
    expect(got[0]!.bytes).toBeInstanceOf(Uint8Array);
  });
});

describe('UT-9513 shutdown は待っている頼みを ABORTED にして標準入力を閉じ、2 秒で止まらなければ SIGKILL する。止めた後の close は落ちたと数えず、以後は起こさない', () => {
  const run = async (closeAfter: number | null) => {
    const w = world();
    const pending = w.host.overlay(overlayArgs());
    await started(w);
    const child = w.child();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const done = w.host.shutdown();
    expect(child.ends).toBe(1);
    expect(await codeOf(pending)).toBe('ABORTED');
    if (closeAfter !== null) {
      await vi.advanceTimersByTimeAsync(closeAfter);
      child.emit('close', 0, null);
    } else {
      await vi.advanceTimersByTimeAsync(MASK_SERVICE_STOP_MS - 1);
      expect(child.kills).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(child.kills).toEqual(['SIGKILL']);
      child.emit('close', null, 'SIGKILL');
    }
    await done;
    vi.useRealTimers();
    return { w, child };
  };

  it('UT-9513 a. 2 秒の内に止まれば kill しない', async () => {
    const { w, child } = await run(1500);
    expect(child.kills).toEqual([]);
    expect([w.spawns.length, w.states.includes('stopped'), w.host.pid]).toEqual([1, false, null]);
  });

  it('UT-9513 b. 止まらなければ SIGKILL。止めた後の頼みは ABORTED で、起こさない', async () => {
    const { w } = await run(null);
    expect([w.spawns.length, w.states.includes('stopped')]).toEqual([1, false]);
    expect(await codeOf(w.host.overlay(overlayArgs()))).toBe('ABORTED');
    await settle();
    expect([w.spawns.length, w.locates]).toEqual([1, 1]);
  });

  it('UT-9513 c. locate() を待つ間の shutdown の後は起こさない。起こす前の shutdown はすぐ終わる', async () => {
    let resolveLocate!: (value: MaskToolsLocation) => void;
    const w = world({ locate: () => new Promise((resolve) => (resolveLocate = resolve)) });
    const call = w.host.overlay(overlayArgs());
    await w.host.shutdown();
    expect(await codeOf(call)).toBe('ABORTED');
    resolveLocate(OK);
    await settle();
    expect(w.spawns).toHaveLength(0);
  });
});

describe('UT-9514 count は区画を鍵で 1 つにまとめ、counted を台帳に記して onCounted で地点ごとの状態を知らせ、読めない地点も数えた数に入れ、res で null を返す', () => {
  it('UT-9514 a〜d', async () => {
    const w = world();
    const k1 = keyOf(A);
    const k2 = keyOf(B);
    // 同じ形の区画(id 違い)は 1 つにまとめる。
    const first = w.host.count({ volumes: [A, B, { ...A, id: 'a2' }], occlusion: {} });
    await started(w);
    const req = w.child().reqs('count')[0]!;
    const args = req['args'] as { volumes: unknown[]; occlusion: unknown; items: { pano: unknown; keys: string[] }[] };
    expect(args.volumes).toEqual([
      { key: k1, volume: A },
      { key: k2, volume: B },
    ]);
    expect(args.occlusion).toEqual({});
    // 中心 (2, 0)・(4, 0) に近い順: Q(x 5)・P(x 0)・R(x 10)・K(x 20)。
    expect(args.items).toEqual([Q, P, R, K].map((p) => ({ pano: servicePano(p), keys: [k1, k2] })));
    const cid = req['id'];
    w.child().send({ t: 'counted', id: cid, pano: servicePano(P), hits: [k1], examinedTiles: 5 });
    w.child().send({ t: 'counted', id: cid, pano: servicePano(Q), error: { code: 'NVR_FORMAT', params: { entry: 'x' } } });
    w.child().send({ t: 'counted', id: cid, pano: { dataset: 'ds-z', index: 9 }, hits: [k1], examinedTiles: 1 });
    w.child().send({ t: 'counted', id: cid, pano: servicePano(R), hits: [], examinedTiles: 2 });
    w.child().send({ t: 'counted', id: cid, pano: servicePano(K), hits: [k2], examinedTiles: 2 });
    await settle();
    expect(w.counted.map((c) => c.request)).toEqual([first.id, first.id, first.id, first.id]);
    expect(w.counted[0]!.statuses).toEqual([
      { key: k1, status: { done: 1, total: 4, found: [P], unreadable: 0 }, hit: P, unreadable: false },
      { key: k2, status: { done: 1, total: 4, found: [], unreadable: 0 }, hit: null, unreadable: false },
    ]);
    // 読めない地点は数えた数に入り、当たらない。その地点は unreadable が真で、鍵ごとの読めない数に入る。
    expect(w.counted[1]!.statuses.map((s) => [s.status.done, s.hit, s.unreadable, s.status.unreadable])).toEqual([
      [2, null, true, 1],
      [2, null, true, 1],
    ]);
    expect(w.counted[3]!.statuses).toEqual([
      { key: k1, status: { done: 4, total: 4, found: [P], unreadable: 1 }, hit: null, unreadable: false },
      { key: k2, status: { done: 4, total: 4, found: [K], unreadable: 1 }, hit: K, unreadable: false },
    ]);
    w.child().send({ t: 'res', id: cid, ok: true, value: null });
    expect(await first.promise).toBeNull();

    // d: 数え終えた区画の頼みは子へ書かずに null で応える。
    const again = w.host.count({ volumes: [A, B], occlusion: {} });
    expect(await again.promise).toBeNull();
    expect(w.child().reqs('count')).toHaveLength(1);
  });

  it('UT-9514 e. 数えている途中の新しい頼み: 前のものは子の ABORTED で断られ、新しい頼みの items は k1 の残りだけ', async () => {
    const w = world();
    const k1 = keyOf(A);
    const old = w.host.count({ volumes: [A, B], occlusion: {} });
    await started(w);
    const cid = w.child().reqs('count')[0]!['id'];
    w.child().send({ t: 'counted', id: cid, pano: servicePano(P), hits: [k1], examinedTiles: 5 });
    await settle();
    const next = w.host.count({ volumes: [A], occlusion: {} });
    w.child().send({ t: 'res', id: cid, ok: false, error: { code: 'ABORTED', params: {} } });
    expect(await codeOf(old)).toBe('ABORTED');
    const items = (w.child().reqs('count')[1]!['args'] as { items: { pano: { index: number }; keys: string[] }[] }).items;
    expect(items.map((i) => i.pano)).toEqual([servicePano(Q), servicePano(R), servicePano(K)]);
    for (const item of items) expect(item.keys).toEqual([k1]);
    next.cancel();
    await codeOf(next);
  });

  it('UT-9514 f. 起こす前でも、数え終えた区画だけの頼みは起こさずに null で応える', async () => {
    const w = world();
    for (const p of PANOS) w.host.ledger.record(p.imageId, keyOf(C), 'miss');
    expect(await w.host.count({ volumes: [C], occlusion: {} }).promise).toBeNull();
    expect([w.spawns.length, w.locates]).toEqual([0, 0]);
  });
});

describe('UT-9515 MaskServiceHost の残りの枝: 標準エラーの行・fatal の後の終了・頼みの無いときの落ち・知らない地点・点群のプレビューの中継・kill', () => {
  it('UT-9515 a〜c. 標準エラーの行は読まない。fatal の後の close と頼みの無いときの落ちも 1 足して起こし直す', async () => {
    const w = world();
    const call = w.host.overlay(overlayArgs());
    await started(w);
    const cid = w.child().reqs()[0]!['id'];
    w.child().stderr.emit('data', `${JSON.stringify({ t: 'res', id: cid, ok: true, value: overlayValue })}\nnot json\n`);
    await settle();
    call.cancel();
    expect(await codeOf(call)).toBe('ABORTED');
    w.child().send({ t: 'fatal', code: 'INPUT_NOT_FOUND', params: {} });
    w.child().crash(2);
    await settle();
    expect([w.host.state, w.spawns.length]).toEqual(['starting', 2]);
    w.child().ready();
    await settle();
    w.child().crash();
    await settle();
    expect(w.host.state).toBe('stopped');
  });

  it('UT-9515 d. 知らない地点の overlay・preview は起こさずに INTERNAL', async () => {
    const w = world();
    expect(await codeOf(w.host.overlay(overlayArgs(9)))).toBe('INTERNAL');
    expect(await codeOf(w.host.preview(previewArgs(9)))).toBe('INTERNAL');
    await settle();
    expect(w.spawns).toHaveLength(0);
  });

  it('UT-9515 e. cloudPreview は id とボリュームをそのまま渡し、値をそのまま返す', async () => {
    const w = world();
    const blur = { ...A, pointCloud: { method: 'blur' as const, strengthCm: 30 } };
    const call = w.host.cloudPreview({ volumes: [{ id: 'k1', volume: blur }] });
    await started(w);
    const req = w.child().reqs('cloudPreview')[0]!;
    expect(req['args']).toEqual({ volumes: [{ id: 'k1', volume: blur }] });
    const value = { paints: [{ id: 'k1', kind: 'color', rgb: [1, 2, 3] }], invalid: ['z'] };
    w.child().send({ t: 'res', id: req['id'], ok: true, value });
    expect(await call.promise).toEqual(value);
  });

  it('UT-9515 f. kill は SIGKILL を送り、その close は落ちたと数える。子がいなければ偽', async () => {
    const w = world();
    expect(w.host.kill()).toBe(false);
    expect(w.host.pid).toBeNull();
    const call = w.host.overlay(overlayArgs());
    await started(w);
    const child = w.child();
    expect(w.host.kill()).toBe(true);
    expect(child.kills).toEqual(['SIGKILL']);
    child.emit('close', null, 'SIGKILL');
    await settle();
    expect([w.host.state, w.spawns.length]).toEqual(['starting', 2]);
    call.cancel();
    await codeOf(call);
  });

  it('UT-9515 g. 子の error の後に close が来ても 1 回だけ落ちたと数え、spawn が投げても落ちたと数える。locate() が reject すれば unavailable', async () => {
    const w = world();
    const call = codeOf(w.host.overlay(overlayArgs()));
    await started(w);
    const first = w.child();
    first.emit('error', new Error('EPIPE'));
    first.crash();
    await settle();
    expect([w.host.state, w.spawns.length]).toEqual(['starting', 2]);
    w.child().crash();
    await settle();
    expect(await call).toBe('MASK_SERVICE_UNAVAILABLE');

    let throws = 0;
    const t = new MaskServiceHost({
      locate: async () => OK,
      spawn: () => {
        throws++;
        throw new Error('EACCES');
      },
      bundlePath: BUNDLE,
      panos: PANOS,
      onState: () => undefined,
      onCounted: () => undefined,
    });
    expect(await codeOf(t.overlay(overlayArgs()))).toBe('MASK_SERVICE_UNAVAILABLE');
    expect([t.state, throws]).toEqual(['stopped', 2]);

    const u = world({ locate: () => Promise.reject(new Error('x')) });
    expect(await codeOf(u.host.overlay(overlayArgs()))).toBe('MASK_SERVICE_UNAVAILABLE');
    expect(u.host.state).toBe('unavailable');
  });
});

describe('UT-9516 onState・onCounted が投げても、子の聞き手の外へ出さずにホストは続ける', () => {
  it('UT-9516 投げる聞き手のまま起こし・数え・応えまで進む', async () => {
    const children: FakeChild[] = [];
    let states = 0;
    let counts = 0;
    const host = new MaskServiceHost({
      locate: async () => OK,
      spawn: () => {
        const child = new FakeChild();
        children.push(child);
        return child;
      },
      bundlePath: BUNDLE,
      panos: PANOS,
      onState: () => {
        states++;
        throw new Error('onState');
      },
      onCounted: () => {
        counts++;
        throw new Error('onCounted');
      },
    });
    const call = host.count({ volumes: [A], occlusion: {} });
    await settle();
    // ready の行は子の data の聞き手の中で onState を呼ぶ。投げても外へ出ない。
    expect(() => children[0]!.ready()).not.toThrow();
    await settle();
    expect(host.state).toBe('ready');
    const cid = children[0]!.reqs('count')[0]!['id'];
    expect(() => children[0]!.send({ t: 'counted', id: cid, pano: servicePano(P), hits: [keyOf(A)], examinedTiles: 1 })).not.toThrow();
    children[0]!.send({ t: 'res', id: cid, ok: true, value: null });
    expect(await call.promise).toBeNull();
    expect([states, counts]).toEqual([2, 1]);
    expect(host.ledger.status(keyOf(A)).found).toEqual([P]);
  });
});

describe('UT-9517 今の子でなくなった子の標準出力の行は読まない', () => {
  it('UT-9517 error で落ちたと数えた古い子の ready・res は状態も頼みも替えない', async () => {
    const w = world();
    const call = w.host.overlay(overlayArgs());
    await started(w);
    const old = w.child();
    const oldId = old.reqs('overlay')[0]!['id'];
    old.emit('error', new Error('EPIPE'));
    await settle();
    expect([w.host.state, w.spawns.length]).toEqual(['starting', 2]);
    // 古い子の ready と、古い頼みの応え。
    old.ready();
    old.send({ t: 'res', id: oldId, ok: true, value: overlayValue });
    await settle();
    expect(w.host.state).toBe('starting');
    expect(w.child().reqs('overlay')).toHaveLength(0);
    w.child().ready();
    await settle();
    const newId = w.child().reqs('overlay')[0]!['id'];
    w.child().send({ t: 'res', id: newId, ok: true, value: overlayValue });
    expect(await call.promise).toEqual(overlayValue);
  });
});

describe('UT-9623 形の合わない子の行は捨てて投げない。頼みの id を持つ失敗の res は誤りの形が読めなくても INTERNAL で断り、overlay・cloudPreview の値がオブジェクトでなければ INTERNAL', () => {
  it('UT-9623 a. pano の無い counted・hits も error も無い counted・文字列でない hits は台帳にも onCounted にも届かない', async () => {
    const w = world();
    const count = w.host.count({ volumes: [A], occlusion: {} });
    await started(w);
    const cid = w.child().reqs('count')[0]!['id'];
    for (const line of [
      { t: 'counted', id: cid, hits: [keyOf(A)], examinedTiles: 1 },
      { t: 'counted', id: cid, pano: null, hits: [keyOf(A)] },
      { t: 'counted', id: cid, pano: { dataset: 1, index: 0 }, hits: [keyOf(A)] },
      { t: 'counted', id: cid, pano: servicePano(P) },
      { t: 'counted', id: cid, pano: servicePano(P), hits: [1] },
      { t: 'counted', id: 'x', pano: servicePano(P), hits: [keyOf(A)] },
    ]) {
      expect(() => w.child().send(line), JSON.stringify(line)).not.toThrow();
    }
    await settle();
    expect(w.host.ledger.status(keyOf(A)).done).toBe(0);
    expect(w.counted).toEqual([]);
    // 形の合う行はその後も読む。
    w.child().send({ t: 'counted', id: cid, pano: servicePano(P), hits: [keyOf(A)], examinedTiles: 1 });
    await settle();
    expect(w.counted).toHaveLength(1);
    count.cancel();
    await codeOf(count);
  });

  it('UT-9623 b. 失敗の res の error が無い・code が文字列でないときは INTERNAL。id の無い res・JSON の素の値は捨てる(ok の無い res は UT-10000)', async () => {
    const w = world();
    const noError = w.host.overlay(overlayArgs());
    const badCode = w.host.preview(previewArgs());
    const waiting = w.host.overlay(overlayArgs());
    await started(w);
    const [c1, c2, c3] = w.child().reqs().map((r) => r['id']);
    for (const text of ['5', 'null', '[]', '"res"', JSON.stringify({ t: 'res', ok: false }), JSON.stringify({ t: 'res', id: 0, ok: true, value: overlayValue }), JSON.stringify({ t: 'res', id: 'x', ok: true, value: overlayValue })]) {
      expect(() => w.child().stdout.emit('data', `${text}\n`), text).not.toThrow();
    }
    w.child().send({ t: 'res', id: c1, ok: false });
    w.child().send({ t: 'res', id: c2, ok: false, error: { code: 5 } });
    expect(await codeOf(noError)).toBe('INTERNAL');
    expect(await codeOf(badCode)).toBe('INTERNAL');
    // 捨てた行では c3 は解けない(待ったまま)。形の合う応えで解ける。
    let settled = false;
    void waiting.promise.then(() => (settled = true), () => (settled = true));
    await settle();
    expect(settled).toBe(false);
    w.child().send({ t: 'res', id: c3, ok: true, value: overlayValue });
    expect(await waiting.promise).toEqual(overlayValue);
  });

  it('UT-9623 c. overlay の値が文字列・null・配列の欠けたもの、cloudPreview の値が配列なら INTERNAL', async () => {
    const w = world();
    const calls = [w.host.overlay(overlayArgs()), w.host.overlay(overlayArgs()), w.host.overlay(overlayArgs()), w.host.cloudPreview({ volumes: [{ id: 'k', volume: A }] })];
    await started(w);
    const ids = w.child().reqs().map((r) => r['id']);
    const values: unknown[] = ['x', null, { format: 'equirect', width: 1, height: 1, volumes: 'no', invalid: [] }, []];
    ids.forEach((id, i) => expect(() => w.child().send({ t: 'res', id, ok: true, value: values[i] })).not.toThrow());
    for (const call of calls) expect(await codeOf(call)).toBe('INTERNAL');
    expect(w.host.state).toBe('ready');
  });
});

describe('UT-10000 ok の無い・真偽でない res でも、頼みの id があればその頼みを INTERNAL で断る(待たせたままにしない)', () => {
  it('UT-10000 ok の欠けた res と ok が文字列の res', async () => {
    const w = world();
    const missing = w.host.overlay(overlayArgs());
    const wrong = w.host.preview(previewArgs());
    await started(w);
    const [c1, c2] = w.child().reqs().map((r) => r['id']);
    w.child().send({ t: 'res', id: c1, value: overlayValue });
    w.child().send({ t: 'res', id: c2, ok: 'yes', value: { tiles: [] } });
    expect(await codeOf(missing)).toBe('INTERNAL');
    expect(await codeOf(wrong)).toBe('INTERNAL');
    expect(w.host.state).toBe('ready');
  });
});

describe('UT-10001 起こしてから ready までと、急ぐ頼み(overlay・preview・cloudPreview)の応えの無い間に時間切れを置き、過ぎたら子を SIGKILL して落ちたと数える', () => {
  it('UT-10001 a. ready が MASK_SERVICE_READY_TIMEOUT_MS の内に来なければ SIGKILL。ready が来れば kill しない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const w = world();
    const call = w.host.overlay(overlayArgs());
    await settle();
    const child = w.child();
    await vi.advanceTimersByTimeAsync(MASK_SERVICE_READY_TIMEOUT_MS - 1);
    expect(child.kills).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(child.kills).toEqual(['SIGKILL']);
    child.crash();
    await settle();
    // 起こし直した子が ready を書けば、時間が過ぎても kill しない。
    const next = w.child();
    expect(next).not.toBe(child);
    next.ready();
    await settle();
    expect(next.reqs('overlay')).toHaveLength(1);
    next.send({ t: 'res', id: next.reqs('overlay')[0]!['id'], ok: true, value: overlayValue });
    expect(await codeOf(call)).toBeNull();
    await vi.advanceTimersByTimeAsync(MASK_SERVICE_READY_TIMEOUT_MS * 2);
    expect(next.kills).toEqual([]);
  });

  it('UT-10001 b. 急ぐ頼みに応えの行が MASK_SERVICE_URGENT_TIMEOUT_MS 来なければ SIGKILL し、起こし直して送り直す。応えが来れば測り直す', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const w = world();
    const first = w.host.overlay(overlayArgs());
    await started(w);
    const child = w.child();
    await vi.advanceTimersByTimeAsync(MASK_SERVICE_URGENT_TIMEOUT_MS - 10);
    const second = w.host.cloudPreview({ volumes: [{ id: 'k', volume: A }] });
    // 最初の頼みに応える: 時計は応えの時から測り直す。
    child.send({ t: 'res', id: child.reqs('overlay')[0]!['id'], ok: true, value: overlayValue });
    expect(await codeOf(first)).toBeNull();
    await vi.advanceTimersByTimeAsync(MASK_SERVICE_URGENT_TIMEOUT_MS - 1);
    expect(child.kills).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(child.kills).toEqual(['SIGKILL']);
    child.crash();
    await settle();
    w.child().ready();
    await settle();
    expect(w.child().reqs('cloudPreview')).toHaveLength(1);
    second.cancel();
    await codeOf(second);
  });

  it('UT-10001 c. 数え上げだけを待つ間と、急ぐ頼みを取り消した後は時間切れにしない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const w = world();
    const count = w.host.count({ volumes: [A], occlusion: {} });
    const overlay = w.host.overlay(overlayArgs());
    await started(w);
    overlay.cancel();
    expect(await codeOf(overlay)).toBe('ABORTED');
    await vi.advanceTimersByTimeAsync(MASK_SERVICE_URGENT_TIMEOUT_MS * 3);
    expect(w.child().kills).toEqual([]);
    count.cancel();
    await codeOf(count);
  });
});

describe('UT-10002 retry() は unavailable のときも idle に戻し、次の頼みで locate() を確かめ直す', () => {
  it('UT-10002 unavailable → retry → idle', async () => {
    let location: MaskToolsLocation = { ok: false, reason: 'nodeNotFound' };
    const w = world({ locate: async () => location });
    expect(await codeOf(w.host.overlay(overlayArgs()))).toBe('MASK_SERVICE_UNAVAILABLE');
    expect(w.host.state).toBe('unavailable');
    w.host.retry();
    expect([w.host.state, w.states.at(-1)]).toEqual(['idle', 'idle']);
    location = OK;
    const again = w.host.overlay(overlayArgs());
    await started(w);
    expect([w.host.state, w.locates, w.child().reqs('overlay').length]).toEqual(['ready', 2, 1]);
    again.cancel();
    await codeOf(again);
  });
});
