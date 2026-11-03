// 偽の推論の部品の筋書き(詳細設計 §15.11)。JSON のファイルで渡し(`--scenario <パス>`)、無ければ既定の筋書きで動く。
// 切り出しは色で決める: prompts が語・文 → 色(RGB と許す差)を持ち、面の画像のその色の画素の連結成分を物とする(segment.ts)。
// faults で、応答の遅れ・N 要求目でのプロセスの終わり・署名の誤り・面の badFormat・gpuMemory を起こす。fetch の 403 と verifyEnv の不通過は fetch・verifyEnv で起こす。
// プレートの読み取り(詳細設計 §16.13): plates がグループの ID → 色を持ち(plate-detect は segment と同じく色の連結成分をプレートにする)、
// readText が切り出しの中央の 1/3 の平均の色 → vlm と ocr の応答の表を持つ。読み手ごとの N 回目の失敗は faults の on(readTextVlm・readTextOcr)、
// OCR の起動の失敗は ocrStartFailures、通り道ごとの遅れは laneDelayMs で起こす。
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
  readonly on: 'segment' | 'translate' | 'plateDetect' | 'readTextVlm' | 'readTextOcr' | 'health' | 'hello' | 'cancel' | 'shutdown' | 'any';
  readonly nth: number;
  /**
   * exit: 応答せずにプロセスを終える。badSignature: 応答の署名を壊す。delay: ms だけ待ってから応答する。
   * badFormat・modelFailed・timeout: 切り出し・プレートを探すの全部の面、文字を読むの応答をその status にする。
   * gpuMemory・loading・modelFailedStatus・ocrStart: 503 の本文を返す。
   */
  readonly action: 'exit' | 'badSignature' | 'delay' | 'badFormat' | 'modelFailed' | 'timeout' | 'gpuMemory' | 'loading' | 'modelFailedStatus' | 'ocrStart';
  readonly ms?: number;
}

/** vlm の応答の中身(§16.4.4 の JSON。readable の既定は真、items は要求の項目のキーだけを返す)。 */
export interface FakeVlmRead {
  readonly readable?: boolean;
  readonly lines: readonly string[];
  readonly items?: Readonly<Record<string, string>>;
  /** 向き(要求の direction が none なら常に {kind: 'none'})。既定 {kind: 'none'}。 */
  readonly arrow?: { readonly kind: 'none' | 'one' | 'both' | 'unknown'; readonly angleDeg?: number };
}

/** ocr の応答の行(score の既定 0.95、vertical の既定 偽。poly は切り出しの全体の 4 隅)。 */
export interface FakeOcrLine {
  readonly text: string;
  readonly score?: number;
  readonly vertical?: boolean;
}

/** 文字を読むの表の 1 行。切り出しの中央の 1/3 の平均の色が rgb からチャネルごとに tolerance(既定 24)の内の行のうち最も近いものを使う。 */
export interface ReadTextEntry {
  readonly rgb: Rgb;
  readonly tolerance?: number;
  /** 無ければ vlm は readable 偽と空の行。 */
  readonly vlm?: FakeVlmRead;
  /** 無ければ ocr は空の行。 */
  readonly ocr?: readonly FakeOcrLine[];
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
  /** プレートを探す: グループの ID → 色(確からしさ・許す差・画素の数の下限は PromptColor と同じ)。筋書きに無いグループは見つからない。 */
  readonly plates?: Readonly<Record<string, PromptColor>>;
  /** 文字を読むの表。 */
  readonly readText?: readonly ReadTextEntry[];
  /** 通り道ごとに、受け付けてから応答するまで待つ時間(既定 0。gpu は plate-detect と read-text の vlm、cpu は read-text の ocr)。 */
  readonly laneDelayMs?: { readonly gpu?: number; readonly cpu?: number };
  /** OCR の子の起動を始めから何回失敗させるか(既定 0)。1 回目の失敗は status modelFailed、続けて 2 回で 503 ocrStart にしてその後も起動しない(ocr_proc.py と同じ)。 */
  readonly ocrStartFailures?: number;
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
    if (!isRgb(rgb)) throw new Error('scenario: prompt rgb');
  }
  const plates = s['plates'] ?? {};
  if (typeof plates !== 'object' || plates === null || Array.isArray(plates)) throw new Error('scenario: plates');
  for (const p of Object.values(plates)) if (!isRgb((p as { rgb?: unknown }).rgb)) throw new Error('scenario: plate rgb');
  const readText = s['readText'] ?? [];
  if (!Array.isArray(readText) || !readText.every((e) => isRgb((e as { rgb?: unknown }).rgb))) throw new Error('scenario: readText');
  return { ...(s as unknown as Scenario), prompts: prompts as Scenario['prompts'] };
}

function isRgb(rgb: unknown): rgb is Rgb {
  return Array.isArray(rgb) && rgb.length === 3 && rgb.every((c) => typeof c === 'number' && c >= 0 && c <= 255);
}

/** 平均の色に当たる文字を読むの表の行(チャネルの差の最大が最も小さいもの。どれも許す差の外なら null)。 */
export function readTextEntry(scenario: Scenario, mean: Rgb): ReadTextEntry | null {
  let best: ReadTextEntry | null = null;
  let bestDiff = Infinity;
  for (const e of scenario.readText ?? []) {
    const diff = Math.max(...e.rgb.map((c, i) => Math.abs(c - mean[i]!)));
    if (diff <= (e.tolerance ?? 24) && diff < bestDiff) {
      best = e;
      bestDiff = diff;
    }
  }
  return best;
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
