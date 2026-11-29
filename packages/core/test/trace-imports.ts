// 入口から値の import を辿る試験の道具(詳細設計 §1.9・§1.37。UT-551・UT-1176・UT-2079 が使う)。
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** 値の import の指定子を拾う(import type・export type は飛ばす)。 */
function valueSpecifiers(text: string): string[] {
  const out: string[] = [];
  const statement = /(^|\n)\s*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/g;
  for (const m of text.matchAll(statement)) {
    if (m[3] !== undefined) continue;
    out.push(m[5] as string);
  }
  for (const m of text.matchAll(/(^|\n)\s*import\s+['"]([^'"]+)['"]/g)) out.push(m[2] as string);
  for (const m of text.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1] as string);
  return out;
}

/** 禁じた指定子か。一覧の要素が ':' で終われば前方一致(例 'node:')、ほかは完全一致。 */
function isForbidden(spec: string, forbidden: readonly string[]): boolean {
  return forbidden.some((f) => (f.endsWith(':') ? spec.startsWith(f) : spec === f));
}

/** 起点から値の import を辿り、辿ったファイルと禁じた指定子(どのファイルからか)を返す。 */
export function trace(
  entry: string,
  forbidden: readonly string[],
): { readonly files: Set<string>; readonly forbidden: { readonly file: string; readonly spec: string }[] } {
  const files = new Set<string>();
  const found: { file: string; spec: string }[] = [];
  const queue = [resolve(entry)];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (files.has(file)) continue;
    files.add(file);
    for (const spec of valueSpecifiers(readFileSync(file, 'utf8'))) {
      if (spec.startsWith('.')) {
        const next = resolve(dirname(file), spec);
        queue.push(next.endsWith('.ts') ? next : `${next}.ts`);
      } else if (isForbidden(spec, forbidden)) {
        found.push({ file, spec });
      }
    }
  }
  return { files, forbidden: found };
}
