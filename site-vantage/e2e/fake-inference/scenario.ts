// 偽の推論の部品の筋書き(詳細設計 §15.11)。JSON のファイルで渡し(`--scenario <パス>`)、無ければ既定の筋書きで動く。
// 切り出しは色で決める: prompts が語・文 → 色(RGB と許す差)を持ち、面の画像のその色の画素の連結成分を物とする(segment.ts)。
// faults で、応答の遅れ・N 要求目でのプロセスの終わり・署名の誤り・面の badFormat・gpuMemory を起こす。fetch の 403 と verifyEnv の不通過は fetch・verifyEnv で起こす。
import { readFileSync } from 'node:fs';

export type Rgb = readonly [number, number, number];

/** 語・文 1 つの色。 */
export interface PromptColor {
  readonly rgb: Rgb;
  /** チャネルごとの許す差(既定 48)。 */
  readonly tolerance?: number;
  /** 物の確からしさ(既定 0.9)。しきい値より低ければ物にしない。 */
  readonly score?: number;
  /** 物にする連結成分の画素の数の下限(既定 64)。 */
  readonly minPixels?: number;
}

/** 起こす失敗。on の要求(any は認証の通ったすべての要求)の nth 回目(1 から)に起こす。 */
export interface Fault {
  readonly on: 'segment' | 'translate' | 'health' | 'hello' | 'cancel' | 'shutdown' | 'any';
  readonly nth: number;
  /**
   * exit: 応答せずにプロセスを終える。badSignature: 応答の署名を壊す。delay: ms だけ待ってから応答する。
   * badFormat・modelFailed・timeout: 切り出しの全部の面をその status にする。gpuMemory・loading・modelFailedStatus: 503 の本文を返す。
   */
  readonly action: 'exit' | 'badSignature' | 'delay' | 'badFormat' | 'modelFailed' | 'timeout' | 'gpuMemory' | 'loading' | 'modelFailedStatus';
  readonly ms?: number;
}

export interface Scenario {
  /** 語・文 → 色。キーは指示の文字列そのもの(合わなければ前後の空白を除いて小文字で比べる)。 */
  readonly prompts: Readonly<Record<string, PromptColor>>;
  /** 訳(文 → SAM に渡す語)。無ければ前後の空白を除いて小文字にした文を返す。 */
  readonly translate?: Readonly<Record<string, string>>;
  /** 起動から idle になるまでの時間(既定 300 ms。その間の健康確認は loading)。 */
  readonly loadingMs?: number;
  /** 切り出しの応答の前に毎回待つ時間(既定 0)。 */
  readonly segmentDelayMs?: number;
  readonly precision?: string;
  readonly faults?: readonly Fault[];
  /** fetch の結末(既定 ok)。gated は 403 に当たる `{"event":"error","kind":"gated"}`。 */
  readonly fetch?: 'ok' | 'gated' | 'network';
  /** verify env の結末(既定 ok)。fail は `{"event":"error","kind":"cuda"}`。 */
  readonly verifyEnv?: 'ok' | 'fail';
  /** probe の出力に重ねる値(devices・ramMiB など)。 */
  readonly probe?: Readonly<Record<string, unknown>>;
  /** 要求ごとに 1 行の JSON(パス・状態のコード・拒否の種別)を足すファイル。無ければ書かない。画像・鍵は書かない。 */
  readonly log?: string;
}

export const DEFAULT_SCENARIO: Scenario = { prompts: {} };

/** 筋書きのファイルを読む。読めない・形が違えば投げる(試験の書き誤りを黙って既定にしない)。 */
export function loadScenario(path: string | null): Scenario {
  if (path === null) return DEFAULT_SCENARIO;
  const v = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('scenario: not an object');
  const s = v as Record<string, unknown>;
  const prompts = s['prompts'] ?? {};
  if (typeof prompts !== 'object' || prompts === null || Array.isArray(prompts)) throw new Error('scenario: prompts');
  for (const p of Object.values(prompts)) {
    const rgb = (p as { rgb?: unknown }).rgb;
    if (!Array.isArray(rgb) || rgb.length !== 3 || !rgb.every((c) => typeof c === 'number' && c >= 0 && c <= 255)) throw new Error('scenario: prompt rgb');
  }
  return { ...(s as unknown as Scenario), prompts: prompts as Scenario['prompts'] };
}

/** 指示の文字列の色(無ければ null)。 */
export function promptColor(scenario: Scenario, text: string): PromptColor | null {
  const exact = scenario.prompts[text];
  if (exact !== undefined) return exact;
  const norm = text.trim().toLowerCase();
  for (const [k, v] of Object.entries(scenario.prompts)) if (k.trim().toLowerCase() === norm) return v;
  return null;
}

/** 要求の回数を数え、その回に当たる失敗を返す。 */
export class FaultCounter {
  readonly #faults: readonly Fault[];
  readonly #counts = new Map<string, number>();

  constructor(faults: readonly Fault[] | undefined) {
    this.#faults = faults ?? [];
  }

  /** 認証の通った要求 1 つを数え、当たる失敗の列を返す。 */
  next(op: Exclude<Fault['on'], 'any'>): Fault[] {
    const n = (this.#counts.get(op) ?? 0) + 1;
    const any = (this.#counts.get('any') ?? 0) + 1;
    this.#counts.set(op, n);
    this.#counts.set('any', any);
    return this.#faults.filter((f) => (f.on === op && f.nth === n) || (f.on === 'any' && f.nth === any));
  }
}
