// 待ち受けの表を読み、ポートの待ち受けが許すものだけかを判定する(詳細設計 §15.1.1・§15.3.2・§15.4)。
// Windows は PowerShell の Get-NetTCPConnection(netstat は状態の文字列が OS の言語で変わるので使わない)、
// Linux(開発と E2E)は /proc/net/tcp{,6} の LISTEN の行の inode を /proc/<pid>/fd と突き合わせて持ち主を確かめる(タスク §4.2 の 11)。
// 読めない・形が違う出力はどれも通らない判定にし、例外を外へ出さない。

/** 子プロセスを 1 つ流して標準出力を読む(シェルを通さない)。code は終了コード(起動できなければ null)。 */
export interface RunResult {
  readonly code: number | null;
  readonly stdout: string;
}

export interface RunOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

export type RunCommand = (command: string, args: readonly string[], options?: RunOptions) => Promise<RunResult>;

/** Windows の待ち受けの表の 1 行。processName は Get-Process の名前(拡張子なし)。 */
export interface ListenRow {
  readonly address: string;
  readonly port: number;
  readonly pid: number;
  readonly processName: string | null;
}

export const POWERSHELL = 'powershell.exe';
const LISTEN_TIMEOUT_MS = 5_000;

const isPort = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** PowerShell の引数の配列。ポートは整数として確かめてから埋める。 */
export function powershellListenArgs(port: number): string[] {
  if (!isPort(port)) throw new RangeError('port');
  const script =
    `$ErrorActionPreference = 'Stop'; ` +
    `$rows = @(Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue | ForEach-Object { ` +
    `[pscustomobject]@{ LocalAddress = $_.LocalAddress; LocalPort = $_.LocalPort; OwningProcess = $_.OwningProcess; ` +
    `ProcessName = (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName } }); ` +
    `ConvertTo-Json -InputObject $rows -Compress`;
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script];
}

/** PowerShell の出力(JSON の配列。1 行だけのときは物のこともある)を読む。読めなければ null。 */
export function parsePowerShellRows(stdout: string): ListenRow[] | null {
  let v: unknown;
  try {
    v = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  const list = Array.isArray(v) ? v : isRecord(v) ? [v] : null;
  if (list === null) return null;
  const rows: ListenRow[] = [];
  for (const r of list) {
    if (!isRecord(r)) return null;
    const address = r['LocalAddress'];
    const port = r['LocalPort'];
    const pid = r['OwningProcess'];
    const name = r['ProcessName'];
    if (typeof address !== 'string' || !isPort(port) || typeof pid !== 'number' || !Number.isInteger(pid) || pid < 0) return null;
    if (!(name === null || name === undefined || typeof name === 'string')) return null;
    rows.push({ address, port, pid, processName: typeof name === 'string' ? name : null });
  }
  return rows;
}

/** Windows の待ち受けの表から、そのポートの行を読む。失敗・読めない出力は null。 */
export async function readWindowsListeners(port: number, run: RunCommand): Promise<ListenRow[] | null> {
  try {
    const r = await run(POWERSHELL, powershellListenArgs(port), { timeoutMs: LISTEN_TIMEOUT_MS });
    if (r.code !== 0) return null;
    const rows = parsePowerShellRows(r.stdout);
    return rows === null ? null : rows.filter((row) => row.port === port);
  } catch {
    return null;
  }
}

/** 直接の形: そのポートの待ち受けが子の pid の 127.0.0.1 の 1 行だけ。 */
export function judgeDirect(rows: readonly ListenRow[] | null, pid: number): boolean {
  return rows !== null && rows.length === 1 && rows[0]?.address === '127.0.0.1' && rows[0].pid === pid;
}

/** WSL2 の外の待ち受けの判定(§15.4 の段 4)。pending は転送の待ち受けがまだ無い(読み直す)。 */
export type OuterJudgement = 'ok' | 'pending' | 'bad' | 'conflict';

const RELAY = 'wslrelay';
const LOOPBACK = new Set(['127.0.0.1', '::1']);

/** NAT の形: wslrelay の 127.0.0.1・::1 だけ。他のプロセスの行は競合、wslrelay の他のアドレスは不正。 */
export function judgeNat(rows: readonly ListenRow[]): OuterJudgement {
  if (rows.length === 0) return 'pending';
  if (rows.some((r) => r.processName?.toLowerCase() !== RELAY)) return 'conflict';
  return rows.every((r) => LOOPBACK.has(r.address)) ? 'ok' : 'bad';
}

/** ミラーの形: Windows の表にそのポートの待ち受けが無いこと。あれば競合。 */
export function judgeMirrored(rows: readonly ListenRow[]): OuterJudgement {
  return rows.length === 0 ? 'ok' : 'conflict';
}

// ---- Linux ----

/** /proc の読み(試験で差し替える)。 */
export interface ProcFs {
  readFile(path: string): Promise<string>;
  readdir(path: string): Promise<string[]>;
  readlink(path: string): Promise<string>;
}

export interface ProcTcpRow {
  readonly address: string;
  readonly port: number;
  /** 状態の 16 進(0A が LISTEN)。 */
  readonly state: string;
  readonly inode: string;
}

const LISTEN_STATE = '0A';

/** 4 バイトずつ little endian の 16 進を、アドレスの文字列にする。 */
function procAddress(hex: string): string | null {
  if (hex.length === 8) {
    const n = Number.parseInt(hex, 16);
    return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, n >>> 24].join('.');
  }
  if (hex.length !== 32) return null;
  const bytes: number[] = [];
  for (let w = 0; w < 4; w++) {
    const n = Number.parseInt(hex.slice(w * 8, w * 8 + 8), 16);
    bytes.push(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, n >>> 24);
  }
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push((((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0)).toString(16));
  const full = groups.join(':');
  if (full === '0:0:0:0:0:0:0:0') return '::';
  if (full === '0:0:0:0:0:0:0:1') return '::1';
  return full;
}

/** /proc/net/tcp・tcp6 の本文を読む。見出しの行は飛ばし、列の欠けた行があれば null。 */
export function parseProcNetTcp(text: string): ProcTcpRow[] | null {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l !== '');
  if (lines.length === 0) return null;
  const rows: ProcTcpRow[] = [];
  for (const line of lines.slice(1)) {
    const cols = line.split(/\s+/);
    const local = cols[1];
    const state = cols[3];
    const inode = cols[9];
    if (local === undefined || state === undefined || inode === undefined || !/^\d+$/.test(inode)) return null;
    const m = /^([0-9A-Fa-f]+):([0-9A-Fa-f]{4})$/.exec(local);
    const address = m?.[1] === undefined ? null : procAddress(m[1]);
    if (m === null || address === null || m[2] === undefined) return null;
    rows.push({ address, port: Number.parseInt(m[2], 16), state: state.toUpperCase(), inode });
  }
  return rows;
}

/** pid の持つソケットの inode。 */
async function socketInodes(pid: number, fs: ProcFs): Promise<Set<string>> {
  const out = new Set<string>();
  for (const fd of await fs.readdir(`/proc/${pid}/fd`)) {
    try {
      const m = /^socket:\[(\d+)\]$/.exec(await fs.readlink(`/proc/${pid}/fd/${fd}`));
      if (m?.[1] !== undefined) out.add(m[1]);
    } catch {
      // 閉じた記述子は飛ばす。
    }
  }
  return out;
}

/** Linux: tcp と tcp6 の LISTEN のうちそのポートの行が、pid の持つ 127.0.0.1 の 1 行だけ。 */
export async function checkLinuxListen(port: number, pid: number, fs: ProcFs): Promise<boolean> {
  try {
    const listening: ProcTcpRow[] = [];
    for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
      const rows = parseProcNetTcp(await fs.readFile(file));
      if (rows === null) return false;
      listening.push(...rows.filter((r) => r.port === port && r.state === LISTEN_STATE));
    }
    const only = listening[0];
    if (listening.length !== 1 || only === undefined || only.address !== '127.0.0.1') return false;
    return (await socketInodes(pid, fs)).has(only.inode);
  } catch {
    return false;
  }
}

export interface ListenCheckDeps {
  readonly platform: NodeJS.Platform;
  readonly run: RunCommand;
  readonly procFs: ProcFs;
}

/** 直接の形の待ち受けの確かめ(§15.3.2)。Windows と Linux 以外は通さない。 */
export async function checkDirectListen(port: number, pid: number, deps: ListenCheckDeps): Promise<boolean> {
  if (deps.platform === 'win32') return judgeDirect(await readWindowsListeners(port, deps.run), pid);
  if (deps.platform === 'linux') return checkLinuxListen(port, pid, deps.procFs);
  return false;
}
