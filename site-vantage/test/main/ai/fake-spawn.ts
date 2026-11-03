// 偽の spawn(導入のジョブの試験)。実物の ChildProcess の部分(install-job.ts の ChildLike)だけを持ち、決めた行を標準出力へ書いて終わる。
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildLike, SpawnLike, SpawnOptionsLike } from '../../../src/main/ai/install-job.ts';

export interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: SpawnOptionsLike;
  readonly pid: number;
  /** 標準入力へ書かれたもの。 */
  stdin: string;
  stdinEnded: boolean;
}

/** 子の筋書き。hang は kill されるまで終わらない。 */
export interface ChildScript {
  readonly stdout?: readonly (string | Buffer)[];
  readonly stderr?: string;
  readonly code?: number | null;
  readonly hang?: boolean;
  /** 起こした直後に流す(ファイルを置くなど)。 */
  readonly effect?: () => void | Promise<void>;
  /** spawn そのものを投げる。 */
  readonly throws?: boolean;
}

export interface FakeSpawn {
  readonly spawn: SpawnLike;
  readonly calls: SpawnCall[];
  /** 動いている子を終わらせる(taskkill の偽が呼ぶ)。 */
  kill(pid: number): void;
  readonly running: () => number[];
}

export function fakeSpawn(handler: (call: SpawnCall) => ChildScript): FakeSpawn {
  const calls: SpawnCall[] = [];
  const live = new Map<number, (code: number | null) => void>();
  let nextPid = 4000;
  const spawn: SpawnLike = (command, args, options) => {
    const call: SpawnCall = { command, args: [...args], options, pid: nextPid++, stdin: '', stdinEnded: false };
    calls.push(call);
    const script = handler(call);
    if (script.throws === true) throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
    const emitter = new EventEmitter();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    stdin.on('data', (c: Buffer) => {
      call.stdin += c.toString('utf8');
    });
    stdin.on('finish', () => {
      call.stdinEnded = true;
    });
    let closed = false;
    const close = (code: number | null): void => {
      if (closed) return;
      closed = true;
      live.delete(call.pid);
      stdout.end();
      stderr.end();
      stdout.once('end', () => emitter.emit('close', code));
      stdout.resume();
    };
    const child: ChildLike = {
      pid: call.pid,
      stdin,
      stdout,
      stderr,
      once: (event: string, listener: (...a: never[]) => void) => emitter.once(event, listener as (...a: unknown[]) => void),
    };
    if (script.hang === true) live.set(call.pid, close);
    void (async () => {
      await script.effect?.();
      for (const chunk of script.stdout ?? []) stdout.write(chunk);
      if (script.stderr !== undefined) stderr.write(script.stderr);
      if (script.hang !== true) close(script.code === undefined ? 0 : script.code);
    })();
    return child;
  };
  return {
    spawn,
    calls,
    kill: (pid) => live.get(pid)?.(1),
    running: () => [...live.keys()],
  };
}

export const jsonLine = (v: unknown): string => `${JSON.stringify(v)}\n`;
