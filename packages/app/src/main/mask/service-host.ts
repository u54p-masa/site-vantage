// マスクのヘルパーのホスト(詳細設計 §73.12.3。bundle-editor の reader/mask-service-host.ts を移したもの)。開いた bundle ごとに 1 つ作り、マスクのヘルパー
// (CLI の mask-service)を 1 つまで持って、重ね表示・パノラマのプレビュー・点群のプレビュー・数え上げの頼みを中継する。差し替えはヘルパーが決め、ここは取り消しと応えを中継するだけ。
// 状態: idle(起こしていない)・starting(道具を確かめている・起こして ready を待つ)・ready・stopped(続けて落ちてあきらめた)・unavailable(道具が無い)。
// 最初の頼みで起こす。Node と CLI の入口は locate()(MaskTools)で確かめ、ok: false なら unavailable にして、次の頼みで確かめ直す。
// 落ちた数は落ちるたびに 1 足し、ヘルパーの res か counted の行を受けるたびに 0 に戻す(ready では戻さない。長い数え上げの途中の 2 回で止めないため counted も数える)。
// 2 で stopped にし、retry() で 0 に戻して idle へ戻す(unavailable も retry() で idle へ戻す)。
// 応えないヘルパーから戻れるよう、起こしてから ready までと、急ぐ頼み(overlay・preview・cloudPreview)の応えの無い間に時間切れを置き、過ぎたら SIGKILL して落ちたと数える。落ちたら、待っている overlay・preview・cloudPreview を新しい子へ送り直し、count は台帳の残りで組み直す。
// 標準入力の終わりが止める合図(export-host.ts と同じ)。子の終わりは close で決める。
import type { CloudPreviewValue, Mask2d, OverlayValue, ProjectExport, Volume } from '../../shared/be-core.ts';
import { maskShapeKey } from '../../shared/mask-keys.ts';
import { LineSplitter } from './export-lines.ts';
import { countItems, volumeCenter } from './hit-counter.ts';
import { HitLedger, type KeyStatus } from './hit-ledger.ts';
import type { ChildLike, MaskToolsLocation, SpawnLike } from './mask-tools.ts';

/** 止めるときに標準入力を閉じてから待つ時間(過ぎたら SIGKILL)。 */
export const MASK_SERVICE_STOP_MS = 2000;
/** 起こしてから ready の行が来るまでの時間切れ(過ぎたら SIGKILL して落ちたと数える。詳細設計 §73.12.3)。 */
export const MASK_SERVICE_READY_TIMEOUT_MS = 60_000;
/** 急ぐ頼み(overlay・preview・cloudPreview)を待つ間に、res の行が 1 つも来ない時間の上限(過ぎたら SIGKILL して落ちたと数える。§73.12.3)。 */
export const MASK_SERVICE_URGENT_TIMEOUT_MS = 60_000;
/** 続けて落ちた回数がこれに達したら起こし直しをやめる。 */
export const MASK_SERVICE_MAX_CRASHES = 2;
/** 段の中の区画(タイル)の数。ヘルパーの tiles[].index を段の中の番号 region に直す。 */
const REGIONS_PER_LEVEL = { equirect: 32, cubemap: 48 } as const;

export type MaskHostState = 'idle' | 'starting' | 'ready' | 'stopped' | 'unavailable';

/** 数える・送る地点(.nvr を持つ地点だけを渡す)。dataset はデータセットのフォルダ名で、main の中だけで使う。 */
export interface MaskHostPano {
  readonly imageId: number;
  readonly dataset: string;
  readonly index: number;
  readonly format: 'equirect' | 'cubemap';
  /** サイト座標の位置。 */
  readonly position: readonly [number, number, number];
}

/** 数え上げの 1 地点ぶんの知らせの、鍵ごとの行。hit は当たったときだけその地点の imageId。unreadable はその地点をヘルパーが読めなかったとき真。 */
export interface MaskHostCounted {
  readonly key: string;
  readonly status: KeyStatus;
  readonly hit: number | null;
  readonly unreadable: boolean;
}

export interface MaskHostDeps {
  /** Node と CLI の入口の確かめ(MaskTools.locate)。 */
  locate(): Promise<MaskToolsLocation>;
  readonly spawn: SpawnLike;
  /** 開いた bundle の絶対パス。 */
  readonly bundlePath: string;
  readonly panos: readonly MaskHostPano[];
  /** 状態が変わったとき。投げても握りつぶす(子の data・close の聞き手の中で呼ぶので、main の捕まえない例外にしない)。 */
  onState(state: MaskHostState): void;
  /** 数え上げの 1 地点ぶん(request は count の頼みの id)。取り消した頼みには呼ばない。投げても握りつぶす(onState と同じ)。 */
  onCounted(request: number, statuses: readonly MaskHostCounted[]): void;
  readonly env?: NodeJS.ProcessEnv;
}

/** 頼みの誤り。ヘルパーの誤りの符号(core の ErrorCode)か、MASK_SERVICE_UNAVAILABLE・ABORTED。 */
export type MaskHostError = { readonly code: string };

/**
 * promise は誤りのとき MaskHostError で reject する。cancel は、まだ送っていなければ捨て、送っていれば cancel の行を送る。
 * cancel() と shutdown() は promise を ABORTED で reject するので、呼ぶ側は必ず拒否の聞き手を付ける。
 */
export interface MaskHostCall<T> {
  readonly id: number;
  readonly promise: Promise<T>;
  cancel(): void;
}

export type MaskPreviewTile = { readonly region: number; readonly mime: string; readonly bytes: Uint8Array };

type ChildOp = 'overlay' | 'preview' | 'cloudPreview' | 'count';

interface Pending {
  readonly id: number;
  readonly op: ChildOp;
  /** 子へ送る args を作る(送るたびに呼ぶ。数え上げは台帳の残りで組み直す)。null は送らずに null で応える。 */
  readonly build: () => unknown;
  /** ヘルパーの値を頼みの値にする。 */
  readonly convert: (value: unknown) => unknown;
  /** 数え上げ: 送った item の地点 → 鍵。 */
  readonly count?: { items: Map<number, readonly string[]> };
  /** 送った子の id(溜めているときは null)。 */
  childId: number | null;
  /** 取り消した(数え上げは counted を台帳に記すため、子の id の対を残す)。 */
  cancelled: boolean;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: MaskHostError) => void;
}

const error = (code: string): MaskHostError => ({ code });
const UNAVAILABLE = 'MASK_SERVICE_UNAVAILABLE';
const ABORTED = 'ABORTED';

export class MaskServiceHost {
  readonly #deps: MaskHostDeps;
  /** 数え上げの台帳(このホストの bundle のもの。起こし直しても残る)。 */
  readonly ledger: HitLedger;
  readonly #panos: ReadonlyMap<number, MaskHostPano>;
  /** ヘルパーの地点(`フォルダ名/番号`)→ imageId。 */
  readonly #imageIdOf = new Map<string, number>();
  #state: MaskHostState = 'idle';
  #location: Extract<MaskToolsLocation, { ok: true }> | null = null;
  #child: ChildLike | null = null;
  #childPid: number | null = null;
  #closed: Promise<void> = Promise.resolve();
  #crashes = 0;
  #stopping = false;
  #nextId = 1;
  #nextChildId = 1;
  /** 応えを待つ頼み(頼みの id → 頼み。挿入の順 = 受けた順)。 */
  readonly #pending = new Map<number, Pending>();
  readonly #byChild = new Map<number, Pending>();
  /** ready の時間切れ・急ぐ頼みの時間切れ(§73.12.3。動いていなければ null)。 */
  #readyTimer: ReturnType<typeof setTimeout> | null = null;
  #urgentTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: MaskHostDeps) {
    this.#deps = deps;
    this.#panos = new Map(deps.panos.map((p) => [p.imageId, p]));
    for (const p of deps.panos) this.#imageIdOf.set(`${p.dataset}/${p.index}`, p.imageId);
    this.ledger = new HitLedger(deps.panos.map((p) => p.imageId));
  }

  /** 今の状態。shutdown() の後は替わらない(止めた後の値を「使える」と読まない)。 */
  get state(): MaskHostState {
    return this.#state;
  }

  /** ヘルパーの pid(試験の口。動いていなければ null)。 */
  get pid(): number | null {
    return this.#child === null ? null : this.#childPid;
  }

  /** ヘルパーを SIGKILL する(試験の口。落ちたものとして数える)。 */
  kill(): boolean {
    return this.#child?.kill('SIGKILL') ?? false;
  }

  /** 止まっている(stopped)か道具が無かった(unavailable)ときに、落ちた数を 0 に戻して起こし直せるようにする(次の頼みで起こす・確かめ直す)。 */
  retry(): void {
    if ((this.#state !== 'stopped' && this.#state !== 'unavailable') || this.#stopping) return;
    this.#crashes = 0;
    this.#setState('idle');
  }

  overlay(args: { pano: number; volumes: readonly Volume[]; occlusion: ProjectExport['occlusion']; level: number; coarse: boolean }): MaskHostCall<OverlayValue> {
    const pano = this.#panos.get(args.pano);
    if (pano === undefined) return this.#rejected(error('INTERNAL'));
    return this.#call<OverlayValue>('overlay', {
      build: () => ({
        pano: servicePano(pano),
        volumes: args.volumes.map((volume) => ({ id: volume.id, key: maskShapeKey(volume, args.occlusion), volume })),
        occlusion: args.occlusion,
        level: args.level,
        coarse: args.coarse,
      }),
      // 大きさと矩形の中身は MaskServiceBackend.overlay が確かめる(§73.15.1)。ここは形の外枠だけを見る。
      convert: (value) => {
        if (!isObject(value) || !Array.isArray(value['volumes']) || !Array.isArray(value['invalid'])) throw new Error('overlay');
        return value as unknown as OverlayValue;
      },
    });
  }

  preview(args: { pano: number; volumes: readonly Volume[]; masks2d: readonly unknown[]; export: ProjectExport }): MaskHostCall<readonly MaskPreviewTile[]> {
    const pano = this.#panos.get(args.pano);
    if (pano === undefined) return this.#rejected(error('INTERNAL'));
    const perLevel = REGIONS_PER_LEVEL[pano.format];
    return this.#call<readonly MaskPreviewTile[]>('preview', {
      build: () => ({
        pano: servicePano(pano),
        volumes: args.volumes.map((volume) => ({ id: volume.id, key: maskShapeKey(volume, args.export.occlusion), volume })),
        masks2d: args.masks2d as readonly Mask2d[],
        export: args.export,
      }),
      // 返るのは一番細かい段のタイル。index は段をまたいだ通し番号なので、段の中の番号に直す。
      convert: (value) =>
        (value as { tiles: readonly { index: number; mime: string; data: string }[] }).tiles.map((tile) => ({ region: tile.index % perLevel, mime: tile.mime, bytes: fromBase64(tile.data) })),
    });
  }

  cloudPreview(args: { volumes: readonly { readonly id: string; readonly volume: Volume }[] }): MaskHostCall<CloudPreviewValue> {
    return this.#call<CloudPreviewValue>('cloudPreview', {
      build: () => ({ volumes: args.volumes.map((v) => ({ id: v.id, volume: v.volume })) }),
      // 塗り方の中身は MaskServiceBackend.cloudPreview が確かめる(§73.16.1)。ここは形の外枠だけを見る。
      convert: (value) => {
        if (!isObject(value) || !Array.isArray(value['paints']) || !Array.isArray(value['invalid'])) throw new Error('cloudPreview');
        return value as unknown as CloudPreviewValue;
      },
    });
  }

  /** 数え上げ(§73.12.2)。区画は鍵で 1 つにまとめ、台帳に無い (地点, 鍵) だけを近い地点から数える。数え終えていれば起こさずに null で応える。 */
  count(args: { volumes: readonly Volume[]; occlusion: ProjectExport['occlusion'] }): MaskHostCall<null> {
    const volumes = new Map<string, Volume>();
    for (const v of args.volumes) {
      const key = maskShapeKey(v, args.occlusion);
      if (!volumes.has(key)) volumes.set(key, v);
    }
    const centers = [...volumes].map(([key, volume]) => ({ key, center: volumeCenter(volume) }));
    const panos = this.#deps.panos.map((p) => ({ imageId: p.imageId, position: p.position }));
    const items = () => countItems(panos, centers, this.ledger);
    if (items().length === 0) return this.#resolved(null);
    const count = { items: new Map<number, readonly string[]>() };
    return this.#call<null>('count', {
      count,
      build: () => {
        const list = items();
        if (list.length === 0) return null;
        count.items = new Map(list.map((item) => [item.pano, item.keys]));
        return {
          volumes: [...volumes].map(([key, volume]) => ({ key, volume })),
          occlusion: args.occlusion,
          items: list.map((item) => ({ pano: servicePano(this.#panos.get(item.pano) as MaskHostPano), keys: item.keys })),
        };
      },
      convert: () => null,
    });
  }

  /** 止める: 待っている頼みを ABORTED にし、標準入力を閉じて 2 秒待ち、止まらなければ SIGKILL して close を待つ。以後は起こさない。 */
  async shutdown(): Promise<void> {
    this.#stopping = true;
    this.#clearTimers();
    for (const p of [...this.#pending.values()]) this.#settleReject(p, error(ABORTED));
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

  #setState(state: MaskHostState): void {
    if (this.#state === state) return;
    this.#state = state;
    try {
      this.#deps.onState(state);
    } catch {
      // 聞き手の誤りでホストを止めない(子の聞き手の中から呼ぶことがある)。
    }
  }

  #rejected<T>(reason: MaskHostError, id: number = this.#nextId++): MaskHostCall<T> {
    return { id, promise: Promise.reject(reason), cancel: () => undefined };
  }

  #resolved<T>(value: T): MaskHostCall<T> {
    return { id: this.#nextId++, promise: Promise.resolve(value), cancel: () => undefined };
  }

  /** 頼みを受ける。stopped・止めた後は断り、ready ならすぐ送り、起こしていなければ起こす。 */
  #call<T>(op: ChildOp, spec: Pick<Pending, 'build' | 'convert' | 'count'>): MaskHostCall<T> {
    const id = this.#nextId++;
    if (this.#stopping) return this.#rejected<T>(error(ABORTED), id);
    if (this.#state === 'stopped') return this.#rejected<T>(error(UNAVAILABLE), id);
    let pending!: Pending;
    const promise = new Promise<T>((resolve, reject) => {
      pending = { id, op, ...spec, childId: null, cancelled: false, resolve: resolve as (value: unknown) => void, reject };
    });
    this.#pending.set(id, pending);
    if (this.#state === 'ready') this.#send(pending);
    else if (this.#state === 'idle' || this.#state === 'unavailable') this.#start();
    return { id, promise, cancel: () => this.#cancel(pending) };
  }

  #cancel(p: Pending): void {
    if (this.#pending.get(p.id) !== p) return;
    this.#pending.delete(p.id);
    p.cancelled = true;
    if (p.childId !== null) {
      this.#write({ t: 'cancel', id: p.childId });
      if (p.count === undefined) this.#byChild.delete(p.childId);
      this.#armUrgent(false);
    }
    p.reject(error(ABORTED));
  }

  /** 送った急ぐ頼みが残っているか(取り消した頼みは #byChild から外してあるので数えない)。 */
  #urgentWaiting(): boolean {
    for (const p of this.#byChild.values()) if (p.op !== 'count' && !p.cancelled) return true;
    return false;
  }

  /**
   * 急ぐ頼みの時間切れを合わせる(§73.12.3)。restart が真なら測り直す(res を受けた・送った)。急ぐ頼みが無ければ外す。
   * 過ぎたら今の子を SIGKILL する(close で落ちたと数え、起こし直して送り直す)。
   */
  #armUrgent(restart: boolean): void {
    if (!this.#urgentWaiting() || this.#child === null) {
      this.#clearUrgent();
      return;
    }
    if (this.#urgentTimer !== null && !restart) return;
    this.#clearUrgent();
    const child = this.#child;
    this.#urgentTimer = unrefTimer(setTimeout(() => {
      this.#urgentTimer = null;
      if (this.#child === child && !this.#stopping) child.kill('SIGKILL');
    }, MASK_SERVICE_URGENT_TIMEOUT_MS));
  }

  #clearUrgent(): void {
    if (this.#urgentTimer !== null) clearTimeout(this.#urgentTimer);
    this.#urgentTimer = null;
  }

  #clearReady(): void {
    if (this.#readyTimer !== null) clearTimeout(this.#readyTimer);
    this.#readyTimer = null;
  }

  #clearTimers(): void {
    this.#clearReady();
    this.#clearUrgent();
  }

  #settleReject(p: Pending, reason: MaskHostError): void {
    this.#pending.delete(p.id);
    p.reject(reason);
  }

  /** 道具を確かめて起こす。道具が無ければ unavailable にし、待っている頼みを断る。 */
  #start(): void {
    this.#setState('starting');
    void this.#deps.locate().then(
      (location) => this.#located(location),
      () => this.#located({ ok: false, reason: 'nodeNotFound' }),
    );
  }

  #located(location: MaskToolsLocation): void {
    if (this.#stopping) return;
    if (!location.ok) {
      this.#setState('unavailable');
      for (const p of [...this.#pending.values()]) this.#settleReject(p, error(UNAVAILABLE));
      return;
    }
    this.#location = location;
    this.#spawn();
  }

  #spawn(): void {
    const { node, cliEntry } = this.#location as Extract<MaskToolsLocation, { ok: true }>;
    let child: ChildLike;
    try {
      child = this.#deps.spawn(node, [cliEntry, 'mask-service', this.#deps.bundlePath], {
        windowsHide: true,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: this.#deps.env ?? process.env,
      });
    } catch {
      this.#crashed();
      return;
    }
    this.#child = child;
    this.#childPid = child.pid ?? null;
    // ready が来なければ SIGKILL する(close で落ちたと数える。§73.12.3)。
    this.#clearReady();
    this.#readyTimer = unrefTimer(setTimeout(() => {
      this.#readyTimer = null;
      if (this.#child === child && this.#state === 'starting' && !this.#stopping) child.kill('SIGKILL');
    }, MASK_SERVICE_READY_TIMEOUT_MS));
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
    // 書き込み先の子が先に終えたとき(EPIPE)の error で落ちないようにする。
    child.stdin?.on('error', () => undefined);
    child.stdout?.setEncoding('utf8');
    // 今の子でなくなった子(落ちたと数えて起こし直した後の古い子)の行は読まない。古い ready で状態を替えないため。
    child.stdout?.on('data', (chunk) => {
      for (const line of lines.push(chunk)) if (this.#child === child) this.#line(line);
    });
    // 標準エラーには何も約束されない(読み捨てる。読まないとパイプが詰まる)。
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', () => undefined);
    child.on('error', onEnd);
    child.on('close', () => {
      for (const line of lines.end()) if (this.#child === child) this.#line(line);
      onEnd();
    });
  }

  #write(line: unknown): void {
    try {
      this.#child?.stdin?.write(`${JSON.stringify(line)}\n`);
    } catch {
      // 子が先に終えた(close で落ちたものとして扱う)。
    }
  }

  /**
   * 子の 1 行(§73.12.3)。JSON でない行と、形の合わない行(古い CLI の dist など)は捨てる。ただし頼みの id を持つ失敗の res は、誤りの形が
   * 読めなくても INTERNAL でその頼みを断る(呼ぶ側を待たせたままにしない)。子の data・close の聞き手の中で呼ぶので、何があっても投げない(§5.10)。
   */
  #line(text: string): void {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    try {
      this.#dispatch(message);
    } catch {
      // 確かめの漏れでも main の捕まえない例外にしない。
    }
  }

  #dispatch(message: unknown): void {
    if (typeof message !== 'object' || message === null) return;
    const m = message as Record<string, unknown>;
    switch (m['t']) {
      case 'ready':
        if (this.#state !== 'starting' || this.#stopping) return;
        this.#clearReady();
        this.#setState('ready');
        for (const p of [...this.#pending.values()]) if (p.childId === null) this.#send(p);
        return;
      case 'res':
        if (!isLineId(m['id'])) return;
        // ok が真偽でない行も、頼みの id があればその頼みを INTERNAL で断る(待たせたままにしない)。
        this.#onResponse(m['id'], m['ok'] === true ? { ok: true, value: m['value'] } : { ok: false, code: m['ok'] === false ? errorCodeOf(m['error']) : 'INTERNAL' });
        return;
      case 'counted': {
        const pano = servicePanoOf(m['pano']);
        if (!isLineId(m['id']) || pano === null) return;
        if (Array.isArray(m['hits']) && m['hits'].every((k) => typeof k === 'string')) this.#onCounted(m['id'], pano, m['hits'] as string[]);
        else if (typeof m['error'] === 'object' && m['error'] !== null) this.#onCounted(m['id'], pano, null);
        return;
      }
      default:
        // fatal はこの後の close で落ちたものとして扱う。知らない行は捨てる。
        return;
    }
  }

  /** res の行(形は #dispatch が確かめた)。失敗の code は読めなければ INTERNAL。 */
  #onResponse(id: number, reply: { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly code: string }): void {
    this.#crashes = 0;
    const p = this.#byChild.get(id);
    if (p === undefined) {
      this.#armUrgent(true);
      return;
    }
    this.#byChild.delete(id);
    this.#armUrgent(true);
    if (p.cancelled || this.#pending.get(p.id) !== p) return;
    if (!reply.ok) {
      this.#settleReject(p, error(reply.code));
      return;
    }
    let value: unknown;
    try {
      value = p.convert(reply.value);
    } catch {
      this.#settleReject(p, error('INTERNAL'));
      return;
    }
    this.#pending.delete(p.id);
    p.resolve(value);
  }

  /** counted の行(形は #dispatch が確かめた)。hits が null はその地点を読めなかった(error の行)。 */
  #onCounted(id: number, pano: { readonly dataset: string; readonly index: number }, hitList: readonly string[] | null): void {
    this.#crashes = 0;
    const p = this.#byChild.get(id);
    const imageId = this.#imageIdOf.get(`${pano.dataset}/${pano.index}`);
    if (p?.count === undefined || imageId === undefined) return;
    const keys = p.count.items.get(imageId) ?? [];
    const hits = new Set(hitList ?? []);
    const unreadable = hitList === null;
    for (const key of keys) this.ledger.record(imageId, key, unreadable ? 'unreadable' : hits.has(key) ? 'hit' : 'miss');
    if (p.cancelled || this.#pending.get(p.id) !== p) return;
    const statuses = keys.map((key) => ({ key, status: this.ledger.status(key), hit: hits.has(key) ? imageId : null, unreadable }));
    try {
      this.#deps.onCounted(p.id, statuses);
    } catch {
      // 聞き手の誤りでホストを止めない(#setState と同じ)。
    }
  }

  /** 子が終えた。止めている途中でなければ落ちたものとして数える。 */
  #onExit(child: ChildLike): void {
    if (this.#child !== child) return;
    this.#child = null;
    this.#byChild.clear();
    this.#clearTimers();
    if (this.#stopping) return;
    this.#crashed();
  }

  #crashed(): void {
    this.#crashes++;
    if (this.#crashes >= MASK_SERVICE_MAX_CRASHES) {
      this.#setState('stopped');
      for (const p of [...this.#pending.values()]) this.#settleReject(p, error(UNAVAILABLE));
      return;
    }
    this.#setState('starting');
    for (const p of this.#pending.values()) p.childId = null;
    this.#spawn();
  }

  /** 子へ送る(数え上げは台帳の残りで item を組み直す。残りが無ければ送らずに null で応える)。 */
  #send(p: Pending): void {
    let args: unknown;
    try {
      args = p.build();
    } catch {
      this.#settleReject(p, error('INTERNAL'));
      return;
    }
    if (args === null) {
      this.#pending.delete(p.id);
      p.resolve(null);
      return;
    }
    const childId = this.#nextChildId++;
    p.childId = childId;
    this.#byChild.set(childId, p);
    this.#write({ t: 'req', id: childId, op: p.op, args });
    if (p.op !== 'count') this.#armUrgent(false);
  }
}

const servicePano = (pano: MaskHostPano): { readonly dataset: string; readonly index: number } => ({ dataset: pano.dataset, index: pano.index });

/** 子の行の id(ホストが振った正の整数)。 */
const isLineId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;

/** 子の行の地点({ dataset, index })。形が違えば null。 */
function servicePanoOf(v: unknown): { readonly dataset: string; readonly index: number } | null {
  if (typeof v !== 'object' || v === null) return null;
  const { dataset, index } = v as { dataset?: unknown; index?: unknown };
  return typeof dataset === 'string' && Number.isSafeInteger(index) ? { dataset, index: index as number } : null;
}

/** 失敗の res の誤りの符号(読めなければ INTERNAL)。 */
function errorCodeOf(v: unknown): string {
  const code = typeof v === 'object' && v !== null ? (v as { code?: unknown }).code : undefined;
  return typeof code === 'string' && code.length > 0 ? code : 'INTERNAL';
}

/** 値が JSON のオブジェクトか(ヘルパーの値の形の確かめ。配列は除く)。 */
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** base64 をバイト列に戻す(Buffer の共有の領域を丸ごと写さないよう、ちょうどの大きさに写す)。 */
const fromBase64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));

/** 時計がプロセスの終わりを引き留めないようにする(main の終了を待たせない)。 */
function unrefTimer(timer: ReturnType<typeof setTimeout>): ReturnType<typeof setTimeout> {
  (timer as { unref?: () => void }).unref?.();
  return timer;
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
