// マスクのヘルパーの持ち方(詳細設計 §4.28・§3.13・§3.15)。読み取りプロセスの中でマスクのヘルパー(CLI の mask-service)を 1 つまで持ち、
// 重ね表示・プレビュー・数え上げ・出力先の検査の要求を中継する。差し替えはヘルパーが判定し、ここは取り消しと応答を中継するだけ。
// 状態: 使えない(init の maskService が null)・起動中・動作中・止めた。続けて止まった回数は異常終了のたびに 1 足し、ヘルパーが要求に応答する
// (成功・失敗を問わない)たびに 0 に戻す(ready では戻さない)。2 で止める。異常終了では maskOverlay・maskPreview を新しいヘルパーへ送り直し、
// maskCount は HitLedger の残りで組み直し、maskCheckOutput は送り直さず MASK_SERVICE_EXITED で応える(書き出しを始めない)。
import { spawn, type StdioOptions } from 'node:child_process';
import type { CloudPreviewValue, Mask2d, ProjectExport, ServiceResponse, Volume } from '@bundle-editor/core/geometry';
import { volumeShapeKey } from '../shared/edit-keys.ts';
import { LineSplitter } from '../shared/export-lines.ts';
import {
  APP_ERROR_CODES,
  APP_WARNING_CODES,
  type FromReader,
  type MaskCloudPreviewValue,
  type MaskOverlayValue,
  type MaskServiceLaunch,
  type MaskServiceState,
  type OpTypes,
  type PanoTile,
} from '../shared/protocol.ts';
import { AppError } from './errors.ts';
import { countItems, volumeCenter } from './hit-counter.ts';
import { HitLedger } from './hit-ledger.ts';

/** 止めるときに標準入力を閉じてから待つ時間(過ぎたら kill)。 */
export const MASK_SERVICE_STOP_MS = 2000;
/** 続けて止まった回数がこれに達したら起こし直しをやめる。 */
export const MASK_SERVICE_MAX_CRASHES = 2;
/** 区画の数(段の中の位置の数)。 */
const REGIONS_PER_LEVEL = { equirect: 32, cubemap: 48 } as const;

/** 起こした子の使う口(child_process の ChildProcess が満たす形。試験は偽物)。 */
export interface MaskChild {
  readonly pid?: number | undefined;
  readonly stdin: { write(chunk: string): boolean; end(): unknown; on(event: 'error', listener: (error: Error) => void): unknown } | null;
  readonly stdout: { setEncoding(encoding: BufferEncoding): unknown; on(event: 'data', listener: (chunk: string) => void): unknown } | null;
  readonly stderr: { setEncoding(encoding: BufferEncoding): unknown; on(event: 'data', listener: (chunk: string) => void): unknown } | null;
  on(event: 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}
export type MaskSpawn = (
  command: string,
  args: readonly string[],
  options: { readonly windowsHide: boolean; readonly shell: false; readonly stdio: readonly 'pipe'[]; readonly env: NodeJS.ProcessEnv },
) => MaskChild;

/** child_process の spawn を MaskSpawn の形で呼ぶ(戻りの ChildProcess が MaskChild を満たすことを型で確かめる)。 */
export const spawnMaskChild: MaskSpawn = (command, args, options) => spawn(command, [...args], { ...options, stdio: [...options.stdio] as StdioOptions });

/** 数える・送る地点(nvr を持つ地点だけを渡す)。 */
export interface MaskPano {
  readonly key: string;
  /** データセットのフォルダ名と番号(ヘルパーの地点の形)。 */
  readonly dataset: string;
  readonly index: number;
  readonly format: string;
  /** サイト座標の位置。 */
  readonly position: readonly [number, number, number];
}

export interface MaskServiceHostDeps {
  /** Node と CLI の入口(null は Node が使えない)。 */
  readonly launch: MaskServiceLaunch | null;
  /** 開いた bundle の絶対パス。 */
  readonly bundlePath: string;
  readonly panos: readonly MaskPano[];
  /** レンダラへ送る(countProgress・maskService・warning)。 */
  send(message: FromReader): void;
  readonly spawn: MaskSpawn;
  readonly env?: NodeJS.ProcessEnv;
}

type MaskOp = 'maskOverlay' | 'maskPreview' | 'maskCount' | 'maskCheckOutput' | 'maskCloudPreview';
const CHILD_OP = { maskOverlay: 'overlay', maskPreview: 'preview', maskCount: 'count', maskCheckOutput: 'checkOutput', maskCloudPreview: 'cloudPreview' } as const;

interface Pending {
  readonly rid: number;
  readonly op: MaskOp;
  readonly args: unknown;
  /** 送った子の id(控えているときは null)。 */
  childId: number | null;
  /** 数え上げ: 数える鍵とボリューム、送った item の地点 → 鍵。 */
  readonly count?: { readonly volumes: ReadonlyMap<string, Volume>; readonly occlusion: ProjectExport['occlusion']; items: Map<string, readonly string[]> };
  /** レンダラが取り消した(数え上げは counted を HitLedger に記すため子の id の対を残す)。 */
  cancelled: boolean;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: unknown) => void;
}

const unavailable = (): AppError => new AppError(APP_ERROR_CODES.MASK_SERVICE_UNAVAILABLE);

export class MaskServiceHost {
  readonly #deps: MaskServiceHostDeps;
  readonly #ledger: HitLedger;
  readonly #panos: ReadonlyMap<string, MaskPano>;
  readonly #panoKeyOf = new Map<string, string>();
  #state: MaskServiceState;
  #child: MaskChild | null = null;
  #childPid: number | null = null;
  #crashes = 0;
  #stopping = false;
  #nextChildId = 1;
  /** 応答を待つ要求(レンダラの id → 要求。挿入の順 = 受けた順)。 */
  readonly #pending = new Map<number, Pending>();
  readonly #byChild = new Map<number, Pending>();
  readonly #warnedUnreadable = new Set<string>();
  #closed: Promise<void> = Promise.resolve();

  constructor(deps: MaskServiceHostDeps) {
    this.#deps = deps;
    this.#panos = new Map(deps.panos.map((p) => [p.key, p]));
    for (const p of deps.panos) this.#panoKeyOf.set(`${p.dataset}/${p.index}`, p.key);
    this.#ledger = new HitLedger(deps.panos.map((p) => p.key));
    this.#state = deps.launch === null ? 'unavailable' : 'starting';
  }

  get state(): MaskServiceState {
    return this.#state;
  }

  /** ヘルパーの pid(試験用の口。動いていなければ null)。 */
  get pid(): number | null {
    return this.#child === null ? null : this.#childPid;
  }

  /** ヘルパーを kill する(試験用の口。異常終了として扱う)。 */
  kill(): boolean {
    return this.#child?.kill('SIGKILL') ?? false;
  }

  /** open が成功した直後に呼ぶ。Node が使えなければ unavailable を知らせるだけ。 */
  start(): void {
    this.#sendState();
    if (this.#deps.launch !== null) this.#spawn();
  }

  #sendState(): void {
    this.#deps.send({ t: 'maskService', state: this.#state });
  }

  #spawn(): void {
    const launch = this.#deps.launch as MaskServiceLaunch;
    const child = this.#deps.spawn(launch.node, [launch.cliEntry, 'mask-service', this.#deps.bundlePath], {
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: this.#deps.env ?? process.env,
    });
    this.#child = child;
    this.#childPid = child.pid ?? null;
    const lines = new LineSplitter();
    let ended = false;
    let closeResolve!: () => void;
    this.#closed = new Promise((resolve) => (closeResolve = resolve));
    const onEnd = (): void => {
      if (ended) return;
      ended = true;
      closeResolve();
      this.#onExit(child);
    };
    child.stdin?.on('error', () => undefined);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      for (const line of lines.push(chunk)) this.#line(line);
    });
    // 標準エラーには何も約束されない(読み捨てる。読まないとパイプが詰まる)。
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', () => undefined);
    child.on('error', onEnd);
    child.on('close', () => {
      for (const line of lines.end()) this.#line(line);
      onEnd();
    });
  }

  #write(line: unknown): void {
    try {
      this.#child?.stdin?.write(`${JSON.stringify(line)}\n`);
    } catch {
      // 子が先に終えた(close で異常終了として扱う)。
    }
  }

  #line(text: string): void {
    let message: ServiceResponse;
    try {
      message = JSON.parse(text) as ServiceResponse;
    } catch {
      return;
    }
    if (typeof message !== 'object' || message === null) return;
    switch (message.t) {
      case 'ready':
        if (this.#state !== 'starting') return;
        this.#state = 'ready';
        this.#sendState();
        for (const p of this.#pending.values()) if (p.childId === null) this.#send(p);
        return;
      case 'res':
        this.#onResponse(message);
        return;
      case 'counted':
        this.#onCounted(message);
        return;
      default:
        // fatal はこの後の close で異常終了として扱う。
        return;
    }
  }

  #onResponse(message: Extract<ServiceResponse, { t: 'res' }>): void {
    this.#crashes = 0;
    const p = this.#byChild.get(message.id);
    if (p === undefined) return;
    this.#byChild.delete(message.id);
    if (p.cancelled || this.#pending.get(p.rid) !== p) return;
    this.#pending.delete(p.rid);
    if (!message.ok) {
      p.reject(new AppError(message.error.code, message.error.params));
      return;
    }
    try {
      p.resolve(this.#convert(p, message.value));
    } catch (error) {
      p.reject(error);
    }
  }

  #onCounted(message: Extract<ServiceResponse, { t: 'counted' }>): void {
    const p = this.#byChild.get(message.id);
    const pano = this.#panoKeyOf.get(`${message.pano.dataset}/${message.pano.index}`);
    if (p?.count === undefined || pano === undefined) return;
    const keys = p.count.items.get(pano) ?? [];
    if ('error' in message) {
      for (const key of keys) this.#ledger.record(pano, key, 'unreadable');
      if (!this.#warnedUnreadable.has(pano)) {
        this.#warnedUnreadable.add(pano);
        this.#deps.send({ t: 'warning', code: APP_WARNING_CODES.MASK_PANO_UNREADABLE, params: { pano, code: message.error.code } });
      }
    } else {
      const hits = new Set(message.hits);
      for (const key of keys) this.#ledger.record(pano, key, hits.has(key) ? 'hit' : 'miss');
    }
    if (p.cancelled || this.#pending.get(p.rid) !== p) return;
    const hit = 'hits' in message ? new Set(message.hits) : new Set<string>();
    this.#deps.send({
      t: 'countProgress',
      id: p.rid,
      volumes: keys.map((key) => {
        const s = this.#ledger.status(key);
        return { key, done: s.done, total: s.total, found: hit.has(key) ? [pano] : [] };
      }),
    });
  }

  /** 異常終了(止める指示をしていない close)。 */
  #onExit(child: MaskChild): void {
    if (this.#child !== child) return;
    this.#child = null;
    this.#byChild.clear();
    if (this.#stopping) return;
    this.#crashes++;
    if (this.#crashes >= MASK_SERVICE_MAX_CRASHES) {
      this.#state = 'stopped';
      this.#sendState();
      for (const p of [...this.#pending.values()]) this.#settleReject(p, unavailable());
      return;
    }
    this.#state = 'starting';
    this.#sendState();
    for (const p of [...this.#pending.values()]) {
      p.childId = null;
      if (p.op === 'maskCheckOutput') this.#settleReject(p, new AppError(APP_ERROR_CODES.MASK_SERVICE_EXITED));
    }
    this.#spawn();
  }

  #settleReject(p: Pending, error: unknown): void {
    this.#pending.delete(p.rid);
    p.reject(error);
  }

  /** 要求を受ける(応答はレンダラの id で返す)。 */
  request(rid: number, op: MaskOp, args: unknown): Promise<unknown> {
    if (this.#state === 'unavailable' || this.#state === 'stopped') return Promise.reject(unavailable());
    return new Promise((resolve, reject) => {
      let count: Pending['count'];
      if (op === 'maskCount') {
        const a = args as OpTypes['maskCount']['args'];
        const volumes = new Map<string, Volume>();
        for (const v of a.volumes) {
          const key = volumeShapeKey(v, a.occlusion);
          if (!volumes.has(key)) volumes.set(key, v);
        }
        count = { volumes, occlusion: a.occlusion, items: new Map() };
      }
      const p: Pending = { rid, op, args, childId: null, cancelled: false, resolve, reject, ...(count === undefined ? {} : { count }) };
      if (count !== undefined) {
        // 最初の 1 通は HitLedger にある分を含む今の状態の全部。
        this.#deps.send({ t: 'countProgress', id: rid, volumes: [...count.volumes.keys()].map((key) => ({ key, ...this.#ledger.status(key) })) });
      }
      this.#pending.set(rid, p);
      if (this.#state === 'ready') this.#send(p);
    });
  }

  /** レンダラの取り消し(応答は読み取りプロセスが ABORTED で返し済み)。子へ送った要求なら cancel の行を書く。 */
  cancel(rid: number): void {
    const p = this.#pending.get(rid);
    if (p === undefined) return;
    this.#pending.delete(rid);
    p.cancelled = true;
    if (p.childId !== null && this.#child !== null) this.#write({ t: 'cancel', id: p.childId });
    if (p.childId !== null && p.count === undefined) this.#byChild.delete(p.childId);
  }

  /** 子へ送る(数え上げは HitLedger の残りで item を組み直す。残りが無ければ送らずに応える)。 */
  #send(p: Pending): void {
    let childArgs: unknown;
    try {
      childArgs = this.#childArgs(p);
    } catch (error) {
      this.#settleReject(p, error);
      return;
    }
    if (childArgs === null) {
      this.#pending.delete(p.rid);
      p.resolve(undefined);
      return;
    }
    const id = this.#nextChildId++;
    p.childId = id;
    this.#byChild.set(id, p);
    this.#write({ t: 'req', id, op: CHILD_OP[p.op], args: childArgs });
  }

  #pano(key: string): MaskPano {
    const pano = this.#panos.get(key);
    if (pano === undefined) throw new AppError('INTERNAL', { message: `知らない地点: ${key}` });
    return pano;
  }

  #servicePano(key: string): { readonly dataset: string; readonly index: number } {
    const pano = this.#pano(key);
    return { dataset: pano.dataset, index: pano.index };
  }

  #childArgs(p: Pending): unknown {
    switch (p.op) {
      case 'maskOverlay': {
        const a = p.args as OpTypes['maskOverlay']['args'];
        return {
          pano: this.#servicePano(a.pano),
          volumes: a.volumes.map((volume) => ({ id: volume.id, key: volumeShapeKey(volume, a.occlusion), volume })),
          occlusion: a.occlusion,
          level: a.level,
          coarse: a.coarse,
        };
      }
      case 'maskPreview': {
        const a = p.args as OpTypes['maskPreview']['args'];
        return {
          pano: this.#servicePano(a.pano),
          volumes: a.volumes.map((volume) => ({ id: volume.id, key: volumeShapeKey(volume, a.export.occlusion), volume })),
          masks2d: a.masks2d as readonly Mask2d[],
          export: a.export,
        };
      }
      case 'maskCheckOutput': {
        const a = p.args as OpTypes['maskCheckOutput']['args'];
        return { input: a.bundle, project: a.project, output: a.output };
      }
      case 'maskCloudPreview': {
        const a = p.args as OpTypes['maskCloudPreview']['args'];
        return { volumes: a.volumes.map((volume) => ({ id: volume.id, volume })) };
      }
      case 'maskCount': {
        const count = p.count as NonNullable<Pending['count']>;
        const items = countItems(
          this.#deps.panos.map((pano) => ({ key: pano.key, position: pano.position })),
          [...count.volumes].map(([key, volume]) => ({ key, center: volumeCenter(volume) })),
          this.#ledger,
        );
        if (items.length === 0) return null;
        count.items = new Map(items.map((item) => [item.pano, item.keys]));
        return {
          volumes: [...count.volumes].map(([key, volume]) => ({ key, volume })),
          occlusion: count.occlusion,
          items: items.map((item) => ({ pano: this.#servicePano(item.pano), keys: item.keys })),
        };
      }
    }
  }

  /** ヘルパーの値をレンダラの形にする(base64 をバイト列に戻す)。 */
  #convert(p: Pending, value: unknown): unknown {
    switch (p.op) {
      case 'maskOverlay': {
        const v = value as Omit<MaskOverlayValue, 'volumes'> & { volumes: { id: string; rects: { face: number; x: number; y: number; width: number; height: number; classes: string }[] }[] };
        return {
          ...v,
          volumes: v.volumes.map((volume) => ({ id: volume.id, rects: volume.rects.map((r) => ({ ...r, classes: fromBase64(r.classes) })) })),
        } satisfies MaskOverlayValue;
      }
      case 'maskPreview': {
        const a = p.args as OpTypes['maskPreview']['args'];
        const pano = this.#pano(a.pano);
        const perLevel = pano.format === 'cubemap' ? REGIONS_PER_LEVEL.cubemap : REGIONS_PER_LEVEL.equirect;
        const tiles = (value as { tiles: { index: number; mime: PanoTile['mime']; data: string }[] }).tiles;
        return tiles.map((tile): PanoTile => ({ region: tile.index % perLevel, mime: tile.mime, bytes: fromBase64(tile.data) }));
      }
      case 'maskCount':
        return undefined;
      case 'maskCheckOutput':
        return value;
      case 'maskCloudPreview':
        return cloudPreviewValue(value as CloudPreviewValue);
    }
  }

  /** 止める: 標準入力を閉じて 2 秒待ち、終わらなければ kill して close を待つ。止めた後の close は異常終了として数えない。 */
  async shutdown(): Promise<void> {
    this.#stopping = true;
    const child = this.#child;
    if (child === null) return;
    const closed = this.#closed;
    try {
      child.stdin?.end();
    } catch {
      // 既に閉じている。
    }
    if (await timedOut(closed, MASK_SERVICE_STOP_MS)) {
      child.kill('SIGKILL');
      await timedOut(closed, MASK_SERVICE_STOP_MS);
    }
  }
}

/** base64 をバイト列に戻す(Buffer の共有の領域を構造化複製で丸ごと写さないよう、ちょうどの大きさに写す)。 */
const fromBase64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));

/**
 * 点群のプレビューの塗り方をレンダラの形にする(詳細設計 §4.51): ボクセルの色の表の base64 を、新しい ArrayBuffer の Float64Array・Uint32Array
 * (先頭から並ぶので型の境界に揃う)へ戻す。表の長さが capacity と合わなければ INTERNAL。
 */
export function cloudPreviewValue(value: CloudPreviewValue): MaskCloudPreviewValue {
  return {
    invalid: [...value.invalid],
    paints: value.paints.map((line) => {
      if (line.kind === 'color') return { id: line.id, paint: { kind: 'color', rgb: [line.rgb[0], line.rgb[1], line.rgb[2]] } };
      const keys = new Float64Array(fromBase64(line.keys).buffer);
      const colors = new Uint32Array(fromBase64(line.colors).buffer);
      if (keys.length !== line.capacity || colors.length !== line.capacity) {
        throw new AppError('INTERNAL', { message: `点群のプレビューの表の長さが違う: ${line.id}` });
      }
      return { id: line.id, paint: { kind: 'voxel', grid: line.grid, table: { capacity: line.capacity, keys, colors } } };
    }),
  };
}

/** done が先に済めば false、ms が先に過ぎれば true(どちらでもタイマーは解く)。 */
function timedOut(done: Promise<void>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(true), ms);
    void done.then(() => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}
