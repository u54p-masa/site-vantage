// 書き出しのホスト(詳細設計 §73.8。bundle-editor の export-host.ts を移したもの)。書き出しの CLI を 1 つまで持ち、Node で export --json --progress-json を起こして
// 標準エラーの行を出来事にして送り手(MaskBackend)へ渡す。終わりは close(標準入出力が閉じ切った後)で決め、exit では決めない(読み残しを取りこぼすため)。
// 中止は子の標準入力を閉じる(Windows では子へ SIGINT を届けられないため。CLI は標準入力の終わりを 1 度目の SIGINT と同じ中断として扱う)。
// 10 秒で終わらなければ kill し、CLI が自分で片付けられなかった経路(kill・異常終了)だけ main が後片付けをする。
// ここの出来事はパスと params を含む(main の中だけで使う)。レンダラへ渡す形(符号だけ)へは MaskBackend が写す(§73.8)。
import { LineSplitter, parseExportLine } from './export-lines.ts';
import { outputDirOf, type ExportCleanupTarget } from './export-cleanup.ts';
import type { ChildLike, MaskToolsLocation, SpawnLike } from './mask-tools.ts';
import { ProgressThrottle } from './progress-throttle.ts';

/** CLI を起こせない・知らない終わり方をしたときの符号(core の誤りの符号と重ならない)。 */
export const EXPORT_PROCESS_EXITED = 'EXPORT_PROCESS_EXITED';

export interface ExportStartArgs {
  readonly input: string;
  readonly project: string;
  readonly output: string;
  readonly force: boolean;
}
export type ExportStartResult = 'started' | 'busy' | 'unavailable';

/** 書き出しの出来事(main の中の形。パスと params を含む)。 */
export type ExportEvent =
  | { readonly kind: 'progress'; readonly phase: string; readonly done: number; readonly total: number; readonly entry?: string }
  | { readonly kind: 'warning'; readonly code: string; readonly params: Readonly<Record<string, unknown>> }
  | { readonly kind: 'done'; readonly output: string; readonly report: string; readonly elapsedMs: number }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'failed'; readonly code: string; readonly params: Readonly<Record<string, unknown>> };

/** 中止から kill までの時間。 */
export const EXPORT_ABORT_TIMEOUT_MS = 10_000;

export interface ExportHostDeps {
  /** Node と CLI の入口の確かめ(MaskTools.locate)。 */
  locate(): Promise<MaskToolsLocation>;
  readonly spawn: SpawnLike;
  /** 出来事を送る(MaskBackend が受けてレンダラの形へ写す)。 */
  send(event: ExportEvent): void;
  /** 後片付け(既定は export-cleanup の cleanupExport)。 */
  cleanup(target: ExportCleanupTarget): void | Promise<void>;
  /** OS の一時フォルダ(CLI の作業領域の親)。 */
  readonly tmpDir: string;
  readonly env?: NodeJS.ProcessEnv;
}

interface Running {
  readonly child: ChildLike;
  /** spawn の時点で控えた pid(execve し直しても変わらない。kill の後に子の pid が消えても使う)。 */
  readonly pid: number | undefined;
  readonly output: string;
  aborting: boolean;
  finished: boolean;
  abortTimer: ReturnType<typeof setTimeout> | null;
  stdout: string;
  readonly stderr: LineSplitter;
  readonly renamed: { bundle?: string; report?: string; readonly paths: string[] };
  error: { readonly code: string; readonly params: Readonly<Record<string, unknown>> } | null;
  /** result の行の所要時間(標準出力の JSON が読めないときだけ使う)。 */
  elapsedFromResult: number | null;
  readonly throttle: ProgressThrottle<ExportEvent>;
}

export class ExportHost {
  readonly #deps: ExportHostDeps;
  #running: Running | null = null;
  /** 開始の手続きの途中(Node の確かめを待っている間も 2 つめを busy にする)。 */
  #starting = false;
  #idleWaiters: (() => void)[] = [];
  #lastMaxRssBytes: number | null = null;

  constructor(deps: ExportHostDeps) {
    this.#deps = deps;
  }

  /** 書き出し中か(中止中・後片付け中を含む)。 */
  get busy(): boolean {
    return this.#running !== null || this.#starting;
  }

  /** 書き出しの CLI の pid(試験用の口。書き出し中でなければ null)。 */
  get pid(): number | null {
    return this.#running?.pid ?? null;
  }

  /** 最後に読んだ result の行の最大 RSS(試験用の口)。 */
  get lastMaxRssBytes(): number | null {
    return this.#lastMaxRssBytes;
  }

  /** 書き出しの CLI を kill する(試験用の口。異常終了として後片付けの後に failed になる)。 */
  kill(): boolean {
    return this.#running?.child.kill('SIGKILL') ?? false;
  }

  /** 無しに戻るのを待つ(閉じる確認・アプリの終了)。 */
  whenIdle(): Promise<void> {
    if (!this.busy) return Promise.resolve();
    return new Promise((resolve) => this.#idleWaiters.push(resolve));
  }

  async start(args: ExportStartArgs): Promise<ExportStartResult> {
    if (this.busy) return 'busy';
    this.#starting = true;
    let location: MaskToolsLocation;
    try {
      location = await this.#deps.locate();
    } finally {
      this.#starting = false;
    }
    if (this.#running !== null) return 'busy';
    if (!location.ok) {
      this.#notifyIdle();
      return 'unavailable';
    }
    const { node, cliEntry } = location;
    const argv = [cliEntry, 'export', args.input, '--project', args.project, '-o', args.output, '--json', '--progress-json'];
    if (args.force) argv.push('--force');
    let child: ChildLike;
    try {
      // シェルを通さず、malloc の環境変数は付けない(CLI の入口が付ける。bundle-editor の詳細設計 §4.11・§4.19)。
      child = this.#deps.spawn(node, argv, { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'], env: this.#deps.env ?? process.env });
    } catch {
      this.#notifyIdle();
      this.#deps.send({ kind: 'failed', code: EXPORT_PROCESS_EXITED, params: {} });
      return 'started';
    }
    const running: Running = {
      child,
      pid: child.pid,
      output: args.output,
      aborting: false,
      finished: false,
      abortTimer: null,
      stdout: '',
      stderr: new LineSplitter(),
      renamed: { paths: [] },
      error: null,
      elapsedFromResult: null,
      throttle: new ProgressThrottle((event) => this.#deps.send(event)),
    };
    this.#running = running;
    // 書き込み先の子が先に終えたとき(EPIPE)の error で落ちないようにする。
    child.stdin?.on('error', () => undefined);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      running.stdout += chunk;
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk) => {
      for (const line of running.stderr.push(chunk)) this.#line(running, line);
    });
    child.on('error', () => void this.#finishAbnormally(running));
    child.on('close', (code, signal) => this.#onClose(running, code, signal));
    return 'started';
  }

  /** 中止を始める(子の標準入力を閉じ、10 秒で終わらなければ kill)。書き出し中でなければ何もしない。 */
  abort(): void {
    const running = this.#running;
    if (running === null || running.aborting || running.finished) return;
    running.aborting = true;
    try {
      running.child.stdin?.end();
    } catch {
      // 既に閉じている。
    }
    running.abortTimer = setTimeout(() => {
      running.abortTimer = null;
      if (!running.finished) running.child.kill('SIGKILL');
    }, EXPORT_ABORT_TIMEOUT_MS);
  }

  #line(running: Running, text: string): void {
    const line = parseExportLine(text);
    if (line === null) return;
    switch (line.t) {
      case 'progress':
        running.throttle.push({ kind: 'progress', phase: line.phase, done: line.done, total: line.total, entry: line.entry });
        return;
      case 'warning':
        this.#deps.send({ kind: 'warning', code: line.code, params: line.params });
        return;
      case 'renamed':
        running.renamed[line.kind] = line.path;
        running.renamed.paths.push(line.path);
        return;
      case 'error':
        running.error = { code: line.code, params: line.params };
        return;
      case 'result':
        this.#lastMaxRssBytes = line.maxRssBytes;
        running.elapsedFromResult = line.elapsedMs;
        return;
    }
  }

  #onClose(running: Running, code: number | null, signal: NodeJS.Signals | null): void {
    if (running.finished) return;
    for (const line of running.stderr.end()) this.#line(running, line);
    if (signal === null && code === 0) {
      this.#finish(running, { kind: 'done', output: running.renamed.bundle ?? running.output, report: running.renamed.report ?? '', elapsedMs: this.#elapsedOf(running) });
    } else if (signal === null && code === 2) {
      this.#finish(running, running.error === null ? exited() : { kind: 'failed', code: running.error.code, params: running.error.params });
    } else if (signal === null && code === 130) {
      this.#finish(running, { kind: 'aborted' });
    } else {
      void this.#finishAbnormally(running);
    }
  }

  /** 所要時間は標準出力の JSON(レポートと同じ形)の値を正とし、読めなければ result の行の値。 */
  #elapsedOf(running: Running): number {
    try {
      const report = JSON.parse(running.stdout) as { elapsedMs?: unknown };
      if (typeof report.elapsedMs === 'number') return report.elapsedMs;
    } catch {
      // 読めなければ下へ。
    }
    return running.elapsedFromResult ?? 0;
  }

  /** 起こせない・ほかの終了コード・シグナル: 後片付けの後に、中止中なら aborted、それ以外は failed(EXPORT_PROCESS_EXITED)。 */
  async #finishAbnormally(running: Running): Promise<void> {
    if (running.finished) return;
    running.finished = true;
    this.#clearAbortTimer(running);
    if (running.pid !== undefined) {
      try {
        await this.#deps.cleanup({ outputDir: outputDirOf(running.output), tmpDir: this.#deps.tmpDir, pid: running.pid, renamed: [...running.renamed.paths] });
      } catch {
        // 片付けられないものは残す(知らせは変えない)。
      }
    }
    this.#end(running, running.aborting ? { kind: 'aborted' } : exited());
  }

  #finish(running: Running, event: ExportEvent): void {
    running.finished = true;
    this.#clearAbortTimer(running);
    this.#end(running, event);
  }

  #clearAbortTimer(running: Running): void {
    if (running.abortTimer !== null) clearTimeout(running.abortTimer);
    running.abortTimer = null;
  }

  /** 保留中の最後の進捗を送ってから終わりを送り、無しに戻る。 */
  #end(running: Running, event: ExportEvent): void {
    running.throttle.flush();
    if (this.#running === running) this.#running = null;
    this.#deps.send(event);
    this.#notifyIdle();
  }

  #notifyIdle(): void {
    if (this.busy) return;
    for (const resolve of this.#idleWaiters.splice(0)) resolve();
  }
}

const exited = (): ExportEvent => ({ kind: 'failed', code: EXPORT_PROCESS_EXITED, params: {} });
