// reader/mask-service-host.ts MaskServiceHost(詳細設計 §4.28・§3.13・§3.15。test-unit/app-edit-helper.yml の UT-660〜UT-664・UT-667・UT-W185)。
// 点群のプレビューの中継(詳細設計 §4.51。test-unit/app-cloud-process-preview.yml の UT-1066)。
// child_process の spawn は偽物にする(子ごとに pid を振り、標準入力に書かれた行を記録し、標準出力へ塊を流し、close を外から起こす)。
// レンダラ側は Node の MessageChannel でつないだ読み取りプロセスの口(connectReader)で、子が返す行は mask-service の形を試験が手で作る。
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bundle } from '@bundle-editor/core';
import type { Volume } from '@bundle-editor/core/geometry';
import { makeTempDir, type TempDir } from '../../../core/test/synth/util.ts';
import type { MaskChild, MaskSpawn } from '../../src/reader/mask-service-host.ts';
import { MASK_SERVICE_STOP_MS } from '../../src/reader/mask-service-host.ts';
import { WorkDir } from '../../src/reader/work-dir.ts';
import { volumeShapeKey } from '../../src/shared/edit-keys.ts';
import type { FromReader, MaskServiceLaunch } from '../../src/shared/protocol.ts';
import { connectReader, makeViewerBundle, type ConnectedReader } from '../synth/viewer.ts';
import { timeout } from '../../../core/test/timeout.ts';

vi.setConfig({ testTimeout: timeout(30_000) });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

class FakeStream extends EventEmitter {
  setEncoding(): this {
    return this;
  }
}

class FakeChild extends EventEmitter implements MaskChild {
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
}

const LAUNCH: MaskServiceLaunch = { node: '/n/node', cliEntry: '/c/main.js' };

/** 時間で打ち切って条件を待つ。 */
async function until(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`待ち切れない: ${label}`);
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** 地点 P・Q・R(ds-a の 00000・00001・00002。nvr を持つ)の bundle。 */
const PANOS = { P: '0/00000', Q: '0/00001', R: '0/00002' } as const;
const servicePano = (key: string): { dataset: string; index: number } => ({ dataset: 'ds-a', index: Number(key.split('/')[1]) });

const volume = (id: string, x: number): Volume =>
  ({ id, name: id, shape: { type: 'rect', center: [x, 0], width: 1, depth: 1, rotationDeg: 0 }, zBottom: 0, zTop: 2, pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' }, panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' } }) as Volume;
const A = volume('a', 2);
const B = volume('b', 4);
const C = volume('c', 6);
const keyOf = (v: Volume): string => volumeShapeKey(v, {});

interface World {
  readonly tmp: TempDir;
  readonly path: string;
  readonly reader: ConnectedReader;
  readonly children: FakeChild[];
  readonly spawns: { command: string; args: readonly string[]; options: Parameters<MaskSpawn>[2] }[];
  child(): FakeChild;
  states(): string[];
  dispose(): Promise<void>;
}

async function world(options: { launch?: MaskServiceLaunch | null; badPath?: boolean } = {}): Promise<World> {
  const tmp = await makeTempDir('be-app-mask-host-');
  const bytes = makeViewerBundle({
    datasets: [
      {
        folder: 'ds-a',
        panoramas: [
          { name: '00000', camHead: [0, 0, 1.5] },
          { name: '00001', camHead: [5, 0, 1.5] },
          { name: '00002', camHead: [10, 0, 1.5] },
        ],
      },
    ],
  }).bytes;
  const path = await tmp.write('site.bundle', bytes);
  const children: FakeChild[] = [];
  const spawns: World['spawns'] = [];
  const spawn: MaskSpawn = (command, args, opts) => {
    spawns.push({ command, args, options: opts });
    const child = new FakeChild();
    children.push(child);
    return child;
  };
  const reader = connectReader({ maskService: options.launch === undefined ? LAUNCH : options.launch, spawn });
  await reader.request('open', { path: options.badPath === true ? join(tmp.path, 'none.bundle') : path }).response;
  await settle();
  return {
    tmp,
    path,
    reader,
    children,
    spawns,
    child: () => children.at(-1)!,
    states: () => reader.received.filter((m): m is Extract<FromReader, { t: 'maskService' }> => m.t === 'maskService').map((m) => m.state),
    async dispose() {
      await reader.service.shutdown().catch(() => undefined);
      reader.close();
      await tmp.dispose();
    },
  };
}

const overlayArgs = (pano: string = PANOS.P) => ({ pano, volumes: [A], occlusion: {}, level: 2, coarse: false });
type Res = Extract<FromReader, { t: 'res' }>;
const errorCodeOf = async (response: Promise<Res>): Promise<string | null> => {
  const r = await response;
  return r.ok ? null : r.error.code;
};

describe('UT-660 ヘルパーは open の成功の直後に Node で CLI の mask-service を起こし、ready までの要求は控えて ready で送る。maskService が null なら起こさず unavailable', () => {
  it('UT-660 a. 起こし方と状態', async () => {
    const w = await world();
    try {
      expect(w.spawns).toHaveLength(1);
      expect(w.spawns[0]!.command).toBe('/n/node');
      expect(w.spawns[0]!.args).toEqual(['/c/main.js', 'mask-service', w.path]);
      expect(w.spawns[0]!.options).toMatchObject({ windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      expect(w.spawns[0]!.options.env).toBe(process.env);
      expect(w.states()).toEqual(['starting']);
      w.child().ready();
      await until(() => w.states().length === 2, 'ready');
      expect(w.states()).toEqual(['starting', 'ready']);
    } finally {
      await w.dispose();
    }
  });

  it('UT-660 b. open が失敗すれば起こさない', async () => {
    const w = await world({ badPath: true });
    try {
      expect(w.spawns).toHaveLength(0);
    } finally {
      await w.dispose();
    }
  });

  it('UT-660 c. maskService が null なら unavailable で、要求は MASK_SERVICE_UNAVAILABLE', async () => {
    const w = await world({ launch: null });
    try {
      expect(w.states()).toEqual(['unavailable']);
      expect(await errorCodeOf(w.reader.request('maskOverlay', overlayArgs()).response)).toBe('MASK_SERVICE_UNAVAILABLE');
      expect(await errorCodeOf(w.reader.request('maskCount', { volumes: [A], occlusion: {} }).response)).toBe('MASK_SERVICE_UNAVAILABLE');
      expect(w.spawns).toHaveLength(0);
    } finally {
      await w.dispose();
    }
  });

  it('UT-660 d. ready の前の要求は控えて、ready で順に送る', async () => {
    const w = await world();
    try {
      w.reader.request('maskOverlay', overlayArgs());
      w.reader.request('maskPreview', { pano: PANOS.P, volumes: [A], masks2d: [], export: {} });
      await settle();
      expect(w.child().reqs()).toEqual([]);
      w.child().ready();
      await until(() => w.child().reqs().length === 2, '2 行');
      expect(w.child().reqs().map((r) => r['op'])).toEqual(['overlay', 'preview']);
      expect(w.child().reqs()[0]!['args']).toEqual({ pano: servicePano(PANOS.P), volumes: [{ id: 'a', key: keyOf(A), volume: A }], occlusion: {}, level: 2, coarse: false });
    } finally {
      await w.dispose();
    }
  });
});

describe('UT-661 異常終了ごとに続けて止まった回数を 1 足し、要求への応答(成功・失敗とも)で 0 に戻し ready では戻さず、2 で止めて以後の要求を MASK_SERVICE_UNAVAILABLE にする', () => {
  /** 今の子が要求に応える(届いている最後の req に)。 */
  const answer = async (w: World, ok: boolean) => {
    await until(() => w.child().reqs().length > 0, 'req');
    const id = w.child().reqs().at(-1)!['id'];
    w.child().send(ok ? { t: 'res', id, ok: true, value: { format: 'equirect', width: 1, height: 1, volumes: [], invalid: [] } } : { t: 'res', id, ok: false, error: { code: 'NVR_FORMAT', params: {} } });
  };
  const run = async (label: string, steps: (w: World) => Promise<void>) => {
    const w = await world();
    try {
      w.child().ready();
      await until(() => w.states().includes('ready'), 'ready');
      await steps(w);
      await settle();
      return { label, stopped: w.states().includes('stopped'), spawns: w.spawns.length, states: w.states(), w };
    } catch (error) {
      await w.dispose();
      throw error;
    }
  };

  it('UT-661 a〜e', async () => {
    let pendingInA: Promise<Res> | null = null;
    const a = await run('a', async (w) => {
      pendingInA = w.reader.request('maskOverlay', overlayArgs()).response;
      await settle();
      w.child().crash();
      w.child().ready();
      await settle();
      w.child().crash();
    });
    const b = await run('b', async (w) => {
      w.reader.request('maskOverlay', overlayArgs());
      await settle();
      w.child().crash();
      w.child().ready();
      await answer(w, false);
      await settle();
      w.child().crash();
      w.child().crash();
    });
    const c = await run('c', async (w) => {
      w.child().crash();
      w.child().crash();
    });
    const d = await run('d', async (w) => {
      w.reader.request('maskOverlay', overlayArgs());
      await settle();
      w.child().crash();
      w.child().ready();
      await answer(w, true);
      await settle();
      w.child().crash();
    });
    try {
      expect([a, b, c, d].filter((r) => r.stopped).map((r) => r.label)).toEqual(['a', 'b', 'c']);
      expect(d.states.at(-1)).toBe('starting');
      expect([a, b, c, d].map((r) => r.spawns)).toEqual([2, 3, 2, 3]);
      expect(a.states).toEqual(['starting', 'ready', 'starting', 'ready', 'stopped']);
      // e: a の後の要求と控えていた要求は MASK_SERVICE_UNAVAILABLE、spawn は増えない。
      expect(await errorCodeOf(pendingInA!)).toBe('MASK_SERVICE_UNAVAILABLE');
      for (const [op, args] of [
        ['maskOverlay', overlayArgs()],
        ['maskCount', { volumes: [A], occlusion: {} }],
        ['maskCheckOutput', { bundle: a.w.path, project: '/p', output: '/o' }],
      ] as const) {
        expect(await errorCodeOf(a.w.reader.request(op, args as never).response)).toBe('MASK_SERVICE_UNAVAILABLE');
      }
      expect(a.w.spawns).toHaveLength(2);
    } finally {
      for (const r of [a, b, c, d]) await r.w.dispose();
    }
  });
});

describe('UT-662 異常終了のとき maskOverlay・maskPreview は新しい子へ送り直し、maskCount は HitLedger の残りで組み直し、maskCheckOutput は送り直さず MASK_SERVICE_EXITED', () => {
  it('UT-662 a. overlay と preview を送り直し、応答は元の id で届く', async () => {
    const w = await world();
    try {
      w.child().ready();
      const overlay = w.reader.request('maskOverlay', overlayArgs());
      w.reader.request('maskPreview', { pano: PANOS.P, volumes: [A], masks2d: [], export: {} });
      await until(() => w.child().reqs().length === 2, '2 行');
      const first = w.child();
      first.crash();
      w.child().ready();
      await until(() => w.child().reqs().length === 2, '送り直し');
      expect(w.child().reqs().map((r) => [r['op'], r['args']])).toEqual(first.reqs().map((r) => [r['op'], r['args']]));
      const id = w.child().reqs()[0]!['id'];
      w.child().send({ t: 'res', id, ok: true, value: { format: 'equirect', width: 2, height: 1, volumes: [], invalid: [] } });
      const res = await overlay.response;
      expect(res.id).toBe(overlay.id);
      expect(res.ok).toBe(true);
    } finally {
      await w.dispose();
    }
  });

  it('UT-662 b. count は数え終えた P を除いて組み直す', async () => {
    const w = await world();
    try {
      w.child().ready();
      w.reader.request('maskCount', { volumes: [A, B], occlusion: {} });
      await until(() => w.child().reqs('count').length === 1, 'count');
      const id = w.child().reqs('count')[0]!['id'];
      w.child().send({ t: 'counted', id, pano: servicePano(PANOS.P), hits: [keyOf(A)], examinedTiles: 3 });
      await settle();
      w.child().crash();
      w.child().ready();
      await until(() => w.child().reqs('count').length === 1, '組み直した count');
      const items = (w.child().reqs('count')[0]!['args'] as { items: { pano: { index: number }; keys: string[] }[] }).items;
      expect(items.map((i) => i.pano.index).sort()).toEqual([1, 2]);
      for (const item of items) expect(new Set(item.keys)).toEqual(new Set([keyOf(A), keyOf(B)]));
    } finally {
      await w.dispose();
    }
  });

  it('UT-662 c. checkOutput は MASK_SERVICE_EXITED で、新しい子へ書かない', async () => {
    const w = await world();
    try {
      w.child().ready();
      const check = w.reader.request('maskCheckOutput', { bundle: w.path, project: '/p', output: '/o/out.bundle' });
      await until(() => w.child().reqs('checkOutput').length === 1, 'checkOutput');
      w.child().crash();
      expect(await errorCodeOf(check.response)).toBe('MASK_SERVICE_EXITED');
      w.child().ready();
      await settle();
      expect(w.child().reqs('checkOutput')).toEqual([]);
    } finally {
      await w.dispose();
    }
  });
});

describe('UT-663 要求の id は読み取りプロセスが振り直してレンダラの id と対にし、取り消しは cancel の行で中継し、割れた行・長い行を読み、base64 をバイト列に戻す', () => {
  it('UT-663 a〜d', async () => {
    const w = await world();
    try {
      w.child().ready();
      // a: 2 つの要求に、後のものから応える。
      const r5 = w.reader.request('maskOverlay', overlayArgs());
      const r6 = w.reader.request('maskOverlay', overlayArgs());
      await until(() => w.child().reqs().length === 2, '2 行');
      const [c5, c6] = w.child().reqs().map((r) => r['id']);
      w.child().send({ t: 'res', id: c6, ok: true, value: { format: 'equirect', width: 1, height: 1, volumes: [], invalid: [] } });
      w.child().send({ t: 'res', id: c5, ok: false, error: { code: 'ABORTED', params: {} } });
      await Promise.all([r5.response, r6.response]);
      const order = w.reader.received.filter((m): m is Res => m.t === 'res' && (m.id === r5.id || m.id === r6.id));
      expect(order.map((m) => m.id)).toEqual([r6.id, r5.id]);
      expect(order[1]!.ok ? null : order[1]!.error.code).toBe('ABORTED');

      // b: 取り消しは子へ振った id の cancel を 1 行。
      const r7 = w.reader.request('maskOverlay', overlayArgs());
      await until(() => w.child().reqs().length === 3, '3 行');
      const c7 = w.child().reqs()[2]!['id'];
      w.reader.cancel(r7.id);
      await until(() => w.child().written.some((m) => m['t'] === 'cancel'), 'cancel');
      expect(w.child().written.filter((m) => m['t'] === 'cancel')).toEqual([{ t: 'cancel', id: c7 }]);

      // c・d: JSON でない行と、3 つの塊に割れた 5 MB の区分の res。
      const classes = new Uint8Array(5 * 1024 * 1024).map((_, i) => i % 3);
      const r8 = w.reader.request('maskOverlay', overlayArgs());
      await until(() => w.child().reqs().length === 4, '4 行');
      const c8 = w.child().reqs()[3]!['id'];
      const line = `${JSON.stringify({ t: 'res', id: c8, ok: true, value: { format: 'equirect', width: 2048, height: 2560, volumes: [{ id: 'a', rects: [{ face: 0, x: 0, y: 0, width: 2048, height: 2560, classes: Buffer.from(classes).toString('base64') }] }], invalid: [] } })}\n`;
      w.child().stdout.emit('data', 'not json\n');
      const third = Math.floor(line.length / 3);
      for (const part of [line.slice(0, third), line.slice(third, 2 * third), line.slice(2 * third)]) w.child().stdout.emit('data', part);
      const res = await r8.response;
      expect(res.ok).toBe(true);
      const rect = (res as Extract<Res, { ok: true }>).value as { volumes: { rects: { classes: Uint8Array }[] }[] };
      expect(rect.volumes[0]!.rects[0]!.classes).toEqual(classes);

      const tile = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
      const r9 = w.reader.request('maskPreview', { pano: PANOS.P, volumes: [A], masks2d: [], export: {} });
      await until(() => w.child().reqs('preview').length === 1, 'preview');
      w.child().send({ t: 'res', id: w.child().reqs('preview')[0]!['id'], ok: true, value: { tiles: [{ index: 96 + 5, mime: 'image/jpeg', data: tile.toString('base64') }] } });
      const preview = await r9.response;
      expect((preview as Extract<Res, { ok: true }>).value).toEqual([{ region: 5, mime: 'image/jpeg', bytes: new Uint8Array(tile) }]);
    } finally {
      await w.dispose();
    }
  });
});

describe('UT-664 shutdown はヘルパーの標準入力を閉じて 2 秒待ち、終わらなければ kill してから作業領域を消して bundle を閉じる', () => {
  const run = async (closeAfter: number | null) => {
    const w = await world();
    w.child().ready();
    await settle();
    const order: string[] = [];
    const child = w.child();
    child.on('close', () => order.push('childClose'));
    vi.spyOn(WorkDir.prototype, 'dispose').mockImplementation(async () => void order.push('workDir'));
    vi.spyOn(Bundle.prototype, 'close').mockImplementation(async () => void order.push('bundleClose'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const done = w.reader.service.shutdown();
    expect(child.ends).toBe(1);
    if (closeAfter !== null) {
      await vi.advanceTimersByTimeAsync(closeAfter);
      child.emit('close', 0, null);
    } else {
      await vi.advanceTimersByTimeAsync(MASK_SERVICE_STOP_MS - 1);
      expect(child.kills).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(child.kills).toHaveLength(1);
      expect(order).toEqual([]);
      child.emit('close', null, 'SIGKILL');
    }
    await done;
    vi.useRealTimers();
    return { w, child, order };
  };

  it('UT-664 a・b', async () => {
    const a = await run(1500);
    const b = await run(null);
    try {
      expect(a.child.kills).toEqual([]);
      for (const r of [a, b]) {
        expect(r.order[0]).toBe('childClose');
        // 作業領域を消してから bundle を閉じる(UT-W128 と同じ順)。
        expect(r.order.slice(1)).toEqual(['workDir', 'bundleClose']);
        // 止めた後の close は異常終了として数えない。
        expect(r.w.spawns).toHaveLength(1);
        expect(r.w.states()).not.toContain('stopped');
      }
    } finally {
      vi.restoreAllMocks();
      for (const r of [a, b]) {
        r.w.reader.close();
        await r.w.tmp.dispose();
      }
    }
  });
});

describe('UT-667 maskCount は counted を HitLedger に記して countProgress(最初は全部・以後は差分)で送り、読めない地点は 1 地点 1 回 MASK_PANO_UNREADABLE を出して数えた数に入れる', () => {
  type Progress = Extract<FromReader, { t: 'countProgress' }>;
  const progressOf = (w: World, id: number): Progress[] => w.reader.received.filter((m): m is Progress => m.t === 'countProgress' && m.id === id);
  const warnings = (w: World) => w.reader.received.filter((m) => m.t === 'warning' && m.code === 'MASK_PANO_UNREADABLE');

  it('UT-667 a〜e', async () => {
    const w = await world();
    try {
      w.child().ready();
      const k1 = keyOf(A);
      const k2 = keyOf(B);
      const first = w.reader.request('maskCount', { volumes: [A, B], occlusion: {} });
      await until(() => w.child().reqs('count').length === 1, 'count');
      expect(progressOf(w, first.id)[0]!.volumes).toEqual([
        { key: k1, done: 0, total: 3, found: [] },
        { key: k2, done: 0, total: 3, found: [] },
      ]);
      const cid = w.child().reqs('count')[0]!['id'];
      w.child().send({ t: 'counted', id: cid, pano: servicePano(PANOS.P), hits: [k1], examinedTiles: 5 });
      w.child().send({ t: 'counted', id: cid, pano: servicePano(PANOS.Q), error: { code: 'NVR_FORMAT', params: { entry: 'x' } } });
      w.child().send({ t: 'counted', id: cid, pano: servicePano(PANOS.R), hits: [], examinedTiles: 2 });
      await until(() => progressOf(w, first.id).length === 4, '差分 3 通');
      expect(w.reader.responsesFor(first.id)).toBe(0);
      w.child().send({ t: 'res', id: cid, ok: true, value: null });
      expect((await first.response).ok).toBe(true);
      const diffs = progressOf(w, first.id).slice(1);
      expect(diffs[0]!.volumes.find((v) => v.key === k1)).toEqual({ key: k1, done: 1, total: 3, found: [PANOS.P] });
      expect(diffs.map((d) => d.volumes.find((v) => v.key === k1)!.done)).toEqual([1, 2, 3]);
      expect(diffs.at(-1)!.volumes).toEqual([
        { key: k1, done: 3, total: 3, found: [] },
        { key: k2, done: 3, total: 3, found: [] },
      ]);
      expect(warnings(w)).toEqual([{ t: 'warning', code: 'MASK_PANO_UNREADABLE', params: { pano: PANOS.Q, code: 'NVR_FORMAT' } }]);
      expect(w.reader.responsesFor(first.id)).toBe(1);

      // d: 同じ要求は子へ書かずに、done 3 の状態で応える。
      const again = w.reader.request('maskCount', { volumes: [A, B], occlusion: {} });
      expect((await again.response).ok).toBe(true);
      expect(w.child().reqs('count')).toHaveLength(1);
      expect(progressOf(w, again.id)[0]!.volumes).toEqual([
        { key: k1, done: 3, total: 3, found: [PANOS.P] },
        { key: k2, done: 3, total: 3, found: [] },
      ]);

      // e: 別の鍵で Q がまた読めなくても警告を増やさない。
      const third = w.reader.request('maskCount', { volumes: [C], occlusion: {} });
      await until(() => w.child().reqs('count').length === 2, 'count 2');
      const cid3 = w.child().reqs('count')[1]!['id'];
      for (const key of [PANOS.P, PANOS.R]) w.child().send({ t: 'counted', id: cid3, pano: servicePano(key), hits: [], examinedTiles: 1 });
      w.child().send({ t: 'counted', id: cid3, pano: servicePano(PANOS.Q), error: { code: 'NVR_FORMAT', params: {} } });
      w.child().send({ t: 'res', id: cid3, ok: true, value: null });
      await third.response;
      expect(warnings(w)).toHaveLength(1);
    } finally {
      await w.dispose();
    }
  });

  it('UT-667 f. 数えている途中の新しい要求: 前のものは子の ABORTED で応え、新しい要求の items は k1 の残りだけ', async () => {
    const w = await world();
    try {
      w.child().ready();
      const k1 = keyOf(A);
      const old = w.reader.request('maskCount', { volumes: [A, B], occlusion: {} });
      await until(() => w.child().reqs('count').length === 1, 'count');
      const cid = w.child().reqs('count')[0]!['id'];
      w.child().send({ t: 'counted', id: cid, pano: servicePano(PANOS.P), hits: [k1], examinedTiles: 5 });
      await until(() => progressOf(w, old.id).length === 2, 'P の差分');
      w.reader.request('maskCount', { volumes: [A], occlusion: {} });
      await until(() => w.child().reqs('count').length === 2, '新しい count');
      w.child().send({ t: 'res', id: cid, ok: false, error: { code: 'ABORTED', params: {} } });
      expect(await errorCodeOf(old.response)).toBe('ABORTED');
      const items = (w.child().reqs('count')[1]!['args'] as { items: { pano: { index: number }; keys: string[] }[] }).items;
      expect(items.map((i) => i.pano.index).sort()).toEqual([1, 2]);
      for (const item of items) expect(item.keys).toEqual([k1]);
    } finally {
      await w.dispose();
    }
  });
});

describe('UT-W185 MaskServiceHost の残りの枝: 標準エラーの行・fatal の後の終了・要求の無いときの異常終了・止めた後の読み取りプロセスの開き直し', () => {
  it('UT-W185 a〜d', async () => {
    const w = await world();
    try {
      w.child().ready();
      await until(() => w.states().includes('ready'), 'ready');
      // a: 標準エラーの行はレンダラへ何も送らない。
      const before = w.reader.received.length;
      w.child().stderr.emit('data', `${JSON.stringify({ t: 'res', id: 1, ok: true, value: null })}\nnot json\n`);
      await settle();
      expect(w.reader.received.length).toBe(before);
      // b: fatal の後に 2 で close は異常終了(1 足して起こし直す)。
      w.child().send({ t: 'fatal', code: 'INPUT_NOT_FOUND', params: {} });
      w.child().crash(2);
      await settle();
      expect(w.states().at(-1)).toBe('starting');
      expect(w.spawns).toHaveLength(2);
    } finally {
      await w.dispose();
    }
    // c: 要求の無いときの異常終了も 1 足して起こし直す(続けて 2 回目で止まる)。
    const c = await world();
    try {
      c.child().ready();
      await until(() => c.states().includes('ready'), 'ready');
      c.child().crash();
      await settle();
      expect(c.states().at(-1)).toBe('starting');
      expect(c.spawns).toHaveLength(2);
      c.child().crash();
      await settle();
      expect(c.states().at(-1)).toBe('stopped');
    } finally {
      await c.dispose();
    }
    // d: 新しい読み取りプロセス(新しい MaskServiceHost)は starting から始め、子を起こす。
    const next = await world();
    try {
      expect(next.states()).toEqual(['starting']);
      expect(next.spawns).toHaveLength(1);
    } finally {
      await next.dispose();
    }
  });
});

describe('UT-1066 maskCloudPreview は子へ cloudPreview として id とボリュームを渡し、応答の表の base64 を新しい ArrayBuffer の配列へ戻してレンダラへ返す', () => {
  const keysB64 = (values: number[]): string => Buffer.from(new Float64Array(values).buffer).toString('base64');
  const colorsB64 = (values: number[]): string => Buffer.from(new Uint32Array(values).buffer).toString('base64');
  const grid = { size: 0.3, bx: 1, by: 2, bz: 3, nx: 4, ny: 5, nz: 6 };

  it('UT-1066 1. 子への行と、応答の変換', async () => {
    const w = await world();
    try {
      w.child().ready();
      const blur = { ...A, pointCloud: { method: 'blur' as const, strengthCm: 30 } };
      const response = w.reader.request('maskCloudPreview', { volumes: [blur] }).response;
      await until(() => w.child().reqs('cloudPreview').length === 1, 'req');
      const req = w.child().reqs('cloudPreview')[0]!;
      expect(req['args']).toEqual({ volumes: [{ id: 'a', volume: blur }] });
      w.child().send({
        t: 'res',
        id: req['id'],
        ok: true,
        value: {
          paints: [
            { id: 'a', kind: 'voxel', grid, capacity: 2, keys: keysB64([7, -1]), colors: colorsB64([0x0a0b0c, 0]) },
            { id: 'f', kind: 'color', rgb: [1, 2, 3] },
          ],
          invalid: ['z'],
        },
      });
      const r = await response;
      expect(r.ok).toBe(true);
      const value = (r as Extract<Res, { ok: true }>).value as { paints: { id: string; paint: { kind: string; table?: { keys: Float64Array; colors: Uint32Array } } }[]; invalid: string[] };
      expect(value.invalid).toEqual(['z']);
      expect(value.paints.map((p) => p.id)).toEqual(['a', 'f']);
      const table = value.paints[0]!.paint.table!;
      expect([Array.from(table.keys), Array.from(table.colors)]).toEqual([
        [7, -1],
        [0x0a0b0c, 0],
      ]);
      expect([table.keys instanceof Float64Array, table.colors instanceof Uint32Array]).toEqual([true, true]);
      expect(value.paints[0]!.paint).toMatchObject({ kind: 'voxel', grid });
      expect(value.paints[1]!.paint).toEqual({ kind: 'color', rgb: [1, 2, 3] });
    } finally {
      await w.dispose();
    }
  });

  it('UT-1066 2. 表の長さが capacity と違えば INTERNAL', async () => {
    const { cloudPreviewValue } = await import('../../src/reader/mask-service-host.ts');
    expect(() => cloudPreviewValue({ paints: [{ id: 'a', kind: 'voxel', grid, capacity: 3, keys: keysB64([1, 2]), colors: colorsB64([1, 2]) }], invalid: [] })).toThrow(
      expect.objectContaining({ code: 'INTERNAL' }),
    );
    expect(cloudPreviewValue({ paints: [], invalid: [] })).toEqual({ paints: [], invalid: [] });
  });
});
