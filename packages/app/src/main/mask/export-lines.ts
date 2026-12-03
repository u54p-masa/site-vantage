// --progress-json の行の読み手(詳細設計 §73.8。bundle-editor の shared/export-lines.ts を移したもの)。書き手は CLI の output/progress-json.ts で、
// 行の型は両側に 1 つずつ持つ(main が CLI を import しないため)。食い違いは export-lines.test.ts が書き手の出力をここに通して見る。
// JSON として読めない行(Node 自身の警告など)・形の違う行は捨てる(null)。

export type ExportLine =
  | { readonly t: 'progress'; readonly phase: string; readonly done: number; readonly total: number; readonly entry: string }
  | { readonly t: 'warning'; readonly code: string; readonly params: Readonly<Record<string, unknown>> }
  | { readonly t: 'renamed'; readonly kind: 'bundle' | 'report'; readonly path: string }
  | { readonly t: 'error'; readonly code: string; readonly params: Readonly<Record<string, unknown>> }
  | { readonly t: 'result'; readonly maxRssBytes: number; readonly elapsedMs: number };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isParams = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 1 行を読む(末尾の改行・CR は無視する)。読めなければ null。 */
export function parseExportLine(line: string): ExportLine | null {
  const text = line.trim();
  if (!text.startsWith('{')) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isParams(value)) return null;
  const v = value as Record<string, unknown>;
  switch (v['t']) {
    case 'progress':
      return isStr(v['phase']) && isNum(v['done']) && isNum(v['total']) && isStr(v['entry'])
        ? { t: 'progress', phase: v['phase'], done: v['done'], total: v['total'], entry: v['entry'] }
        : null;
    case 'warning':
    case 'error':
      return isStr(v['code']) && isParams(v['params']) ? { t: v['t'], code: v['code'], params: v['params'] } : null;
    case 'renamed':
      return (v['kind'] === 'bundle' || v['kind'] === 'report') && isStr(v['path']) ? { t: 'renamed', kind: v['kind'], path: v['path'] } : null;
    case 'result':
      return isNum(v['maxRssBytes']) && isNum(v['elapsedMs']) ? { t: 'result', maxRssBytes: v['maxRssBytes'], elapsedMs: v['elapsedMs'] } : null;
    default:
      return null;
  }
}

/**
 * 塊に割れて届く文字列を行に分ける(1 行の長さに上限を置かない。詳細設計 §73.12.3)。改行を含まない塊は溜めるだけにし、改行が来た塊でだけ
 * 溜めた分とつなぐ。溜めた全体を塊ごとにつないで分け直すと、重ね表示の応答のような数十 MB の 1 行で塊の数 × 行の長さの写しになり、
 * 読み取りプロセスで数秒かかるため(bundle-editor の 2026-10-30 の FT-109 の観察の対処。bundle-editor のアプリ(手順 5 で消した)の export-lines.ts から移した)。返す行は分け直す形と同じ。
 */
export class LineSplitter {
  /** 改行の来ていない行の塊(つなげると今の行の頭)。 */
  #pending: string[] = [];

  /** 塊を足し、揃った行を返す(改行は含めない)。 */
  push(chunk: string): string[] {
    if (!chunk.includes('\n')) {
      if (chunk !== '') this.#pending.push(chunk);
      return [];
    }
    const lines = chunk.split('\n');
    lines[0] = this.#pending.join('') + (lines[0] as string);
    const rest = lines.pop() as string;
    this.#pending = rest === '' ? [] : [rest];
    return lines;
  }

  /** 終わり: 改行で終わらない残りを 1 行として返す(空なら無し)。 */
  end(): string[] {
    const rest = this.#pending.join('');
    this.#pending = [];
    return rest === '' ? [] : [rest];
  }
}
