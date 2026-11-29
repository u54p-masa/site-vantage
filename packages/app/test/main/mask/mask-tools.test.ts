// main/mask/mask-tools.ts MaskTools(詳細設計 §73.7。単体試験仕様 test-unit/mask.yml の UT-9442〜UT-9444)。bundle-editor の node-locator.test.ts を移したもの。
// 環境変数・在るファイルの集合・platform を差し替え、--version の起こし方は呼ばれたパスを記録して偽の出力を返す偽物にする。
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MASK_NODE_ENV, MaskTools, VERSION_TIMEOUT_MS, type ChildLike, type SpawnLike } from '../../../src/main/mask/mask-tools.ts';

afterEach(() => vi.useRealTimers());

class FakeStream extends EventEmitter {
  setEncoding(): this {
    return this;
  }
}

class VersionChild extends EventEmitter implements ChildLike {
  readonly pid = 900;
  readonly stdin = null;
  readonly stdout = new FakeStream();
  readonly stderr = null;
  readonly kill = vi.fn((_signal?: NodeJS.Signals) => true);
  /** 出力して閉じる。 */
  answer(text: string): void {
    this.stdout.emit('data', text);
    this.emit('close', 0, null);
  }
}

type Reply = string | 'error' | 'hang';

function tools(options: { env: NodeJS.ProcessEnv; platform?: NodeJS.Platform; files: readonly string[]; reply?: Reply | ((path: string) => Reply); appRoot?: string; packaged?: boolean; resourcesPath?: string }) {
  const asked: string[] = [];
  const spawned: { command: string; args: readonly string[]; shell: unknown }[] = [];
  const children: VersionChild[] = [];
  const spawn: SpawnLike = (command, args, o) => {
    spawned.push({ command, args, shell: o.shell });
    const child = new VersionChild();
    children.push(child);
    const reply = typeof options.reply === 'function' ? options.reply(command) : (options.reply ?? 'v22.18.0\n');
    queueMicrotask(() => {
      if (reply === 'error') child.emit('error', new Error('EACCES'));
      else if (reply !== 'hang') child.answer(reply);
    });
    return child;
  };
  const files = new Set(options.files);
  const t = new MaskTools({
    env: options.env,
    platform: options.platform ?? 'linux',
    appRoot: options.appRoot ?? '/a/app',
    spawn,
    isFile: (p) => (asked.push(p), files.has(p)),
    packaged: options.packaged ?? false,
    resourcesPath: options.resourcesPath ?? '/r',
  });
  return { t, files, spawned, children, asked, paths: () => spawned.map((s) => s.command) };
}

const CLI = '/a/cli/dist/main.js';
const PACKED_CLI = '/r/bundle-tools/cli/dist/main.js';
const PACKED_NODE = '/r/bundle-tools/node/node';

describe('UT-9442 Node の見つけ方: 配布物は同梱の Node だけ(SITE_VANTAGE_NODE も見ない)、ソースからは SITE_VANTAGE_NODE があればそれだけ、無ければ PATH(win32 は PATHEXT)。無ければ nodeNotFound', () => {
  it('a〜k', async () => {
    expect(MASK_NODE_ENV).toBe('SITE_VANTAGE_NODE');
    // ソースから起こすときは同梱の Node が在っても見ない。
    const BUNDLED = [PACKED_NODE, '/r/bundle-tools/node/node.exe'];
    const a = tools({ env: { SITE_VANTAGE_NODE: '/x/node', PATH: '/p1' }, files: [...BUNDLED, '/x/node', '/p1/node', CLI] });
    const b = tools({ env: { SITE_VANTAGE_NODE: '/x/none', PATH: '/p1' }, files: [...BUNDLED, '/p1/node', CLI] });
    const c = tools({ env: { PATH: '/p0:/p1:/p2' }, files: [...BUNDLED, '/p1/node', '/p2/node', CLI] });
    const d = tools({ env: { PATH: 'C:\\p0;C:\\p1', PATHEXT: '.COM;.EXE' }, platform: 'win32', files: ['C:\\p1\\node.EXE', 'C:\\a\\cli\\dist\\main.js'], appRoot: 'C:\\a\\app' });
    const e = tools({ env: { PATH: '/p0' }, files: [...BUNDLED, CLI] });
    // 配布物: 同梱の Node(PATH に在っても PATH は見ない)。win32 は node.exe。
    const f = tools({ env: { PATH: '/p1' }, files: [PACKED_NODE, '/p1/node', PACKED_CLI], packaged: true });
    const g = tools({ env: { PATH: '/p1' }, files: ['/p1/node', PACKED_CLI], packaged: true });
    const h = tools({ env: { PATH: 'C:\\p1', PATHEXT: '.EXE' }, platform: 'win32', files: ['C:\\r\\bundle-tools\\node\\node.exe', 'C:\\r\\bundle-tools\\cli\\dist\\main.js'], packaged: true, resourcesPath: 'C:\\r' });
    // 空の SITE_VANTAGE_NODE は無いものとして扱う。配布物は SITE_VANTAGE_NODE を見ない(j: 同梱の Node を使う、k: 同梱の Node が無ければ在る変数の先も使わない)。
    const i = tools({ env: { SITE_VANTAGE_NODE: '', PATH: '/p1' }, files: ['/p1/node', CLI] });
    const j = tools({ env: { SITE_VANTAGE_NODE: '/x/node' }, files: [PACKED_NODE, '/x/node', PACKED_CLI], packaged: true });
    const k = tools({ env: { SITE_VANTAGE_NODE: '/x/node' }, files: ['/x/node', PACKED_CLI], packaged: true });
    expect(await a.t.locate()).toEqual({ ok: true, node: '/x/node', cliEntry: CLI });
    expect(await b.t.locate()).toEqual({ ok: false, reason: 'nodeNotFound' });
    expect(await c.t.locate()).toEqual({ ok: true, node: '/p1/node', cliEntry: CLI });
    expect(await d.t.locate()).toEqual({ ok: true, node: 'C:\\p1\\node.EXE', cliEntry: 'C:\\a\\cli\\dist\\main.js' });
    expect(await e.t.locate()).toEqual({ ok: false, reason: 'nodeNotFound' });
    expect(await f.t.locate()).toEqual({ ok: true, node: PACKED_NODE, cliEntry: PACKED_CLI });
    expect(await g.t.locate()).toEqual({ ok: false, reason: 'nodeNotFound' });
    expect(await h.t.locate()).toEqual({ ok: true, node: 'C:\\r\\bundle-tools\\node\\node.exe', cliEntry: 'C:\\r\\bundle-tools\\cli\\dist\\main.js' });
    expect(await i.t.locate()).toEqual({ ok: true, node: '/p1/node', cliEntry: CLI });
    expect(await j.t.locate()).toEqual({ ok: true, node: PACKED_NODE, cliEntry: PACKED_CLI });
    expect(await k.t.locate()).toEqual({ ok: false, reason: 'nodeNotFound' });
    expect([a, b, c, d, e, f, g, h, i, j, k].map((x) => x.paths())).toEqual([['/x/node'], [], ['/p1/node'], ['C:\\p1\\node.EXE'], [], [PACKED_NODE], [], ['C:\\r\\bundle-tools\\node\\node.exe'], ['/p1/node'], [PACKED_NODE], []]);
    // b・e は同梱の Node を問わず、g は PATH を問わない。
    expect(b.asked).not.toContain(PACKED_NODE);
    expect(e.asked).not.toContain(PACKED_NODE);
    expect(g.asked).not.toContain('/p1/node');
    // j・k は SITE_VANTAGE_NODE の先を問わない。
    expect(j.asked).not.toContain('/x/node');
    expect(k.asked).not.toContain('/x/node');
    // which・where を起こさない(起こすのは見つけた Node の --version だけ)。シェルを通さない。
    for (const x of [a, c, d, f, h, i, j]) for (const s of x.spawned) expect(s).toMatchObject({ args: ['--version'], shell: false });
  });
});

describe('UT-9443 Node の版は --version で確かめ、22.18 以上を使い、22.18 未満は nodeTooOld、起こせない・読めない・5 秒の時間切れは nodeNotFound(子を kill する)', () => {
  const locateWith = async (reply: Reply) => tools({ env: { PATH: '/n' }, files: ['/n/node', CLI], reply }).t.locate();

  it('a〜e 版の境と読めない出力', async () => {
    for (const v of ['v22.18.0', 'v24.17.0', 'v22.19.0', 'v23.0.0', 'v100.1.2']) expect(await locateWith(`${v}\n`), v).toEqual({ ok: true, node: '/n/node', cliEntry: CLI });
    for (const v of ['v22.17.9', 'v22.17.99', 'v22.9.0', 'v21.99.0']) expect(await locateWith(`${v}\n`), v).toEqual({ ok: false, reason: 'nodeTooOld' });
    for (const reply of ['hello', '', 'error'] as const) expect(await locateWith(reply), reply).toEqual({ ok: false, reason: 'nodeNotFound' });
  });

  it('f 応えなければ 5,000 ms で nodeNotFound を返して子を kill する', async () => {
    vi.useFakeTimers();
    const l = tools({ env: { PATH: '/n' }, files: ['/n/node', CLI], reply: 'hang' });
    let result: unknown = null;
    void l.t.locate().then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(VERSION_TIMEOUT_MS - 1);
    expect(result).toBeNull();
    expect(l.children[0]!.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toEqual({ ok: false, reason: 'nodeNotFound' });
    expect(l.children[0]!.kill).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9444 CLI の入口は配布物 <resourcesPath>/bundle-tools/cli/dist/main.js、ソース <appRoot>/../cli/dist/main.js で、無ければ cliNotFound。成功だけを覚える', () => {
  it('a〜c 入口', async () => {
    expect(await tools({ env: { PATH: '/n' }, files: ['/n/node'] }).t.locate()).toEqual({ ok: false, reason: 'cliNotFound' });
    // ソースから起こすときは配布物の入口があっても見ない。配布物はソースの入口があっても見ない。
    expect(await tools({ env: { PATH: '/n' }, files: ['/n/node', PACKED_CLI] }).t.locate()).toEqual({ ok: false, reason: 'cliNotFound' });
    expect(await tools({ env: {}, files: [PACKED_NODE, CLI], packaged: true }).t.locate()).toEqual({ ok: false, reason: 'cliNotFound' });
  });

  it('d 成功の後は --version を起こし直さず、確かめの途中に重ねた呼び出しも 1 回', async () => {
    const l = tools({ env: { PATH: '/n' }, files: ['/n/node', CLI] });
    const results = await Promise.all([l.t.locate(), l.t.locate(), l.t.locate()]);
    expect(results.map((r) => r.ok)).toEqual([true, true, true]);
    await l.t.locate();
    expect(l.spawned).toHaveLength(1);
  });

  it('e 失敗は覚えず、次の locate で確かめ直す(Node や CLI を入れた後に通る)', async () => {
    const l = tools({ env: { PATH: '/n' }, files: ['/n/node'] });
    expect(await l.t.locate()).toEqual({ ok: false, reason: 'cliNotFound' });
    l.files.add(CLI);
    expect(await l.t.locate()).toEqual({ ok: true, node: '/n/node', cliEntry: CLI });
    expect(l.spawned).toHaveLength(2);
  });
});
