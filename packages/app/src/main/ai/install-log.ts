// 導入のログ(詳細設計 §15.5.8)。導入のジョブごとに導入先の logs/install-<yyyyMMdd-HHmmss>.log を 1 本書き、古い物は 10 本まで残す。
// 書くのは段の遷移・起こした子(コマンドと引数。標準入力は書かない)・子の標準出力の JSON でない行と標準エラーの行・終了コード・失敗の理由。
// 1 行 4 KiB まで、hf_ で始まる token の形は伏せ、合計 8 MiB で打ち切る。書けなくてもジョブは止めない(ログは助け)。
import { closeSync, mkdirSync, openSync, readdirSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';

export const INSTALL_LOG_KEEP = 10;
export const INSTALL_LOG_MAX_BYTES = 8 * 1024 * 1024;
export const INSTALL_LOG_LINE_MAX = 4096;
const NAME_RE = /^install-\d{8}-\d{6}\.log$/;
const TRUNCATED = '... (truncated: the log reached 8 MiB)';

/** Hugging Face の token の形(hf_ と 10 字以上の英数字)を hf_*** に伏せる。 */
export const maskInstallSecrets = (text: string): string => text.replace(/hf_[A-Za-z0-9]{10,}/g, 'hf_***');

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** ログのファイル名(その PC の時刻)。 */
export function installLogName(at: Date): string {
  return `install-${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}.log`;
}

/** フォルダの中のログ(名前の昇順 = 古い順)。読めなければ空。 */
export function listInstallLogs(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => NAME_RE.test(n)).sort();
  } catch {
    return [];
  }
}

/** 新しい 1 本を置く前に、古い物を keep - 1 本まで消す。 */
function prune(dir: string, keep: number): void {
  const names = listInstallLogs(dir);
  for (const n of names.slice(0, Math.max(0, names.length - (keep - 1)))) {
    try {
      rmSync(join(dir, n), { force: true });
    } catch {
      // 消せなければ次に回す。
    }
  }
}

export interface InstallLogOptions {
  readonly now?: () => Date;
  readonly keep?: number;
  readonly maxBytes?: number;
}

/** 導入のジョブ 1 回のログ。 */
export class InstallLog {
  readonly path: string;
  readonly #now: () => Date;
  readonly #maxBytes: number;
  #fd: number | null;
  #bytes = 0;
  #truncated = false;

  private constructor(path: string, fd: number, now: () => Date, maxBytes: number) {
    this.path = path;
    this.#fd = fd;
    this.#now = now;
    this.#maxBytes = maxBytes;
  }

  /** dir にログを開く(古い物を消してから)。開けなければ null。 */
  static open(dir: string, options: InstallLogOptions = {}): InstallLog | null {
    const now = options.now ?? (() => new Date());
    try {
      mkdirSync(dir, { recursive: true });
      prune(dir, options.keep ?? INSTALL_LOG_KEEP);
      const path = join(dir, installLogName(now()));
      return new InstallLog(path, openSync(path, 'a'), now, options.maxBytes ?? INSTALL_LOG_MAX_BYTES);
    } catch {
      return null;
    }
  }

  /** 1 行を書く(時刻と見出しを前に付け、改行を空白にし、4 KiB で切り、token の形を伏せる)。 */
  write(tag: string, text: string): void {
    if (this.#fd === null || this.#truncated) return;
    let body = maskInstallSecrets(text.replace(/[\r\n]+/g, ' '));
    if (Buffer.byteLength(body) > INSTALL_LOG_LINE_MAX) body = `${Buffer.from(body).subarray(0, INSTALL_LOG_LINE_MAX).toString('utf8')}…`;
    const line = `${this.#now().toISOString()} ${tag} ${body}\n`;
    const size = Buffer.byteLength(line);
    if (this.#bytes + size > this.#maxBytes) {
      this.#truncated = true;
      this.#raw(`${this.#now().toISOString()} log ${TRUNCATED}\n`);
      return;
    }
    this.#bytes += size;
    this.#raw(line);
  }

  close(): void {
    if (this.#fd === null) return;
    try {
      closeSync(this.#fd);
    } catch {
      // 閉じられなくても続ける。
    }
    this.#fd = null;
  }

  #raw(line: string): void {
    try {
      writeSync(this.#fd!, line);
    } catch {
      // 書けなければ以後は書かない。
      this.close();
    }
  }
}
