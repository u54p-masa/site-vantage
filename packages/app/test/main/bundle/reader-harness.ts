// 試験の部品: 偽の読み取りプロセス(詳細設計 §72.5)。本物の BundleReader を ReaderChild の形でつなぐものと、試験が手で応答するもの。
// 本物のプロセスの間では値が構造化複製されるので、どちらの向きも structuredClone を通し、次のマイクロタスクで届ける。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReaderChild } from '../../../src/main/bundle/reader-client.ts';
import type { FromReader, ToReader } from '../../../src/main/bundle/reader-protocol.ts';
import { BundleReader, type BundleReaderDeps } from '../../../src/main/bundle/reader/bundle-reader.ts';
import type { SampleBundle } from '../../../e2e/fake-ivion/sample-bundle.ts';

interface Listeners {
  readonly message: ((message: FromReader) => void)[];
  readonly exit: (() => void)[];
}

/** 手で動かす偽物の共通(送ったもの・kill の回数・聞き手)。 */
abstract class FakeChildBase implements ReaderChild {
  readonly sent: ToReader[] = [];
  kills = 0;
  exited = false;
  protected readonly listeners: Listeners = { message: [], exit: [] };

  /** ready が偽でなければ、本物の入口と同じく起動の合図({ t: 'ready' })を送る(作った直後に聞き手を置く呼び手に届くよう、次のマイクロタスクで。§72.5.1)。 */
  constructor(options: { readonly ready?: boolean } = {}) {
    if (options.ready !== false) this.emit({ t: 'ready' });
  }

  abstract postMessage(message: ToReader): void;

  on(event: 'message', listener: (message: FromReader) => void): void;
  on(event: 'exit', listener: () => void): void;
  on(event: 'message' | 'exit', listener: ((message: FromReader) => void) | (() => void)): void {
    if (event === 'message') this.listeners.message.push(listener as (message: FromReader) => void);
    else this.listeners.exit.push(listener as () => void);
  }

  kill(): boolean {
    this.kills++;
    this.exit();
    return true;
  }

  /** 子から main へ送る(複製して次のマイクロタスクで)。終わった後は送らない。 */
  emit(message: FromReader): void {
    if (this.exited) return;
    const copy = structuredClone(message);
    queueMicrotask(() => {
      if (!this.exited) for (const l of this.listeners.message) l(copy);
    });
  }

  /** 子が終わる(exit を 1 度だけ送る)。 */
  exit(): void {
    if (this.exited) return;
    this.exited = true;
    queueMicrotask(() => {
      for (const l of this.listeners.exit) l();
    });
  }
}

/** 試験が emit で応答する偽物。 */
export class ManualChild extends FakeChildBase {
  postMessage(message: ToReader): void {
    if (this.exited) throw new Error('終わっている');
    this.sent.push(structuredClone(message));
  }
}

/** 本物の BundleReader をつないだ偽物。dropClosed は入口が closed を送った直後に終わる様子(closed が届かずに exit だけが来る)を真似る。 */
export class ReaderBackedChild extends FakeChildBase {
  readonly reader: BundleReader;
  /** 読み取りの側が送ったもの(届く前に記録する)。 */
  readonly received: FromReader[] = [];
  readonly #dropClosed: boolean;
  #closed!: () => void;
  /** 読み取りの側が closed を送ったら終わる(後始末が済んだ)。 */
  readonly closed = new Promise<void>((resolve) => {
    this.#closed = resolve;
  });

  constructor(deps?: BundleReaderDeps, options: { readonly dropClosed?: boolean } = {}) {
    super();
    this.#dropClosed = options.dropClosed === true;
    this.reader = new BundleReader((m) => {
      this.received.push(m);
      if (m.t === 'closed') {
        this.#closed();
        if (this.#dropClosed) {
          this.exit();
          return;
        }
        this.emit(m);
        this.exit();
        return;
      }
      this.emit(m);
    }, deps);
  }

  /** 読み取りプロセスが落ちる様子: main へ exit を送り、中の読み手は後始末をして(closed は main へ届かない)止まる。 */
  crash(): void {
    this.exit();
    void this.reader.handle({ t: 'close' });
  }

  postMessage(message: ToReader): void {
    if (this.exited) throw new Error('終わっている');
    this.sent.push(structuredClone(message));
    const copy = structuredClone(message);
    queueMicrotask(() => void this.reader.handle(copy));
  }
}

/** 見本の bundle を dir に fileName(既定は sample.bundle)で書き、bundle のパスと作業フォルダの根を返す。 */
export function placeSample(dir: string, sample: SampleBundle, fileName = 'sample.bundle'): { readonly path: string; readonly workRoot: string } {
  const path = join(dir, fileName);
  writeFileSync(path, sample.bytes);
  return { path, workRoot: join(dir, 'work') };
}

/** 解凍を止める差し込み口。name で終わるエントリの解凍は release まで終わらず、release で失敗する(.part は作らない)。 */
export function stallExtract(name: string): { readonly extract: NonNullable<BundleReaderDeps['extract']>; release(): void; readonly started: Promise<void> } {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const startedP = new Promise<void>((resolve) => {
    started = resolve;
  });
  return {
    extract: async (zip, entry, dest) => {
      if (!entry.name.endsWith(name)) return zip.extractToFile(entry, dest);
      started();
      await released;
      throw new Error('止めた解凍');
    },
    release,
    started: startedP,
  };
}
