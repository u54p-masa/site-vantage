// 同梱の occt-import-js の glue が文字列の eval 無しで初期化できること(機能設計 §13.17.2。詳細設計 §14.5.2 の変換の worker が読む glue)。
// レンダラの CSP は 'unsafe-eval' を持たないので、embind が new Function で呼び出し口を作る glue は初期化で EvalError になる。
// 子の Node に --disallow-code-generation-from-strings を付けて、CSP と同じく文字列からのコード生成を禁じた下で確かめる。
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const GLUE = join(process.cwd(), 'node_modules/occt-import-js/dist/occt-import-js.js');
const STEP = join(process.cwd(), 'e2e/fixtures/cube-1m.step');

const SCRIPT = `
const fs = require('fs');
const factory = require(process.argv[1]);
factory().then((m) => {
  const r = m.ReadStepFile(new Uint8Array(fs.readFileSync(process.argv[2])), null);
  process.stdout.write(JSON.stringify({ success: r.success, meshes: r.meshes.length, index: r.meshes[0] ? r.meshes[0].index.array.length : 0 }));
}).catch((e) => { process.stdout.write(JSON.stringify({ error: String(e) })); });
`;

describe('occt-glue-csp', () => {
  it('site-vantage UT-7176 occt-import-js の glue は文字列の eval 無しで初期化できる(CSP)', () => {
    const out = execFileSync(process.execPath, ['--disallow-code-generation-from-strings', '-e', SCRIPT, GLUE, STEP], { encoding: 'utf-8', timeout: 60_000 });
    expect(JSON.parse(out)).toEqual({ success: true, meshes: 1, index: 36 });
  }, 90_000);
});
