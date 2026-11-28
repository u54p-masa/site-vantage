// 総合試験 セキュリティ(test-system/nonfunctional.yml の ST-S1・S4〜S10)。環境 F。結果には件数だけを残し、値を残さない。
import { type IncomingMessage, type ServerResponse, createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { CHANNELS } from '../../src/shared/bridge-api.ts';
import type { FakeIvion } from '../fake-ivion/server.ts';
import { APP_ROOT, type AppHandle } from '../support/app.ts';
import { S_RED, allFiles, allowlist, counts, ipcLog, keepMoving, observe, prepA, sleep, startFake, stLaunch, wheel } from './st-support.ts';

let fakes: FakeIvion[] = [];
let app: AppHandle | null = null;
const closers: (() => Promise<void>)[] = [];

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  for (const f of fakes) await f.stop();
  fakes = [];
  for (const c of closers.splice(0)) await c();
});

async function fake(o: Parameters<typeof startFake>[0] = {}): Promise<FakeIvion> {
  const f = await startFake(o);
  fakes.push(f);
  return f;
}

const countIn = (hay: string, needles: readonly string[]): number => needles.reduce((n, s) => n + (s.length > 0 ? hay.split(s).length - 1 : 0), 0);

test('ST-S1 レンダラのメモリ・通信・プロセス間の口にトークンと署名付き URL が現れない', async () => {
  test.setTimeout(10 * 60_000);
  const f = await fake();
  f.setTokenPolicy('iv', { accessTtlSec: 75 });
  f.setSignedUrlTtl('iv', 75_000);
  app = await stLaunch('ST-S1');
  const cdp = await app.page.context().newCDPSession(app.page);
  const net: string[] = [];
  const urls: string[] = [];
  await cdp.send('Network.enable');
  cdp.on('Network.requestWillBeSent', (e) => {
    net.push(JSON.stringify(e));
    urls.push(e.request.url);
  });
  cdp.on('Network.responseReceived', (e) => net.push(JSON.stringify(e)));
  cdp.on('Network.webSocketCreated', (e) => {
    net.push(JSON.stringify(e));
    urls.push(e.url);
  });
  const snapshot = async (): Promise<string> => {
    const chunks: string[] = [];
    const h = (e: { chunk: string }): void => void chunks.push(e.chunk);
    cdp.on('HeapProfiler.addHeapSnapshotChunk', h);
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
    cdp.off('HeapProfiler.addHeapSnapshotChunk', h);
    return chunks.join('');
  };
  // 一通りのチャネルを通す。
  await app.page.evaluate(() => (window as unknown as { siteVantage: { settingsGet(): Promise<unknown>; instancesList(): Promise<unknown>; sitesList(): Promise<unknown>; siteClose(): Promise<unknown>; authRetry(): Promise<unknown> } }).siteVantage.settingsGet());
  await app.addInstance('https://dummy.example.invalid', 'dummy');
  await app.testId('instance-menu').first().click();
  await app.testId('instance-remove').click();
  await app.testId('dialog-remove').click();
  await app.addInstance(f.F1, 'inst');
  await app.selectInstance('inst');
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await app.testId('login-reopen').click();
  await app.testId('login-cancel').click();
  await app.testId('login-start').click();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBeGreaterThanOrEqual(1);
  f.authorize(opened.at(-1)!);
  await app.testId('site-row').first().waitFor();
  await app.openSite('S-A');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  await app.testId('point-size').focus();
  await app.page.keyboard.press('ArrowRight');
  await app.testId('view-canvas').click({ position: { x: 5, y: 5 } });
  await wheel(app, -120, 8);
  await app.openSite('S-B');
  await app.waitSettled();
  const heapLoaded = await snapshot();
  // 更新(75 秒の期限で 15 秒後)と署名付き URL の取り直し(75 秒の期限で 15 秒後)。更新の失敗で auth:retry も通す。
  const drop = f.inject({ path: '/api/auth/refresh_access_token', action: { type: 'drop' } });
  await app.testId('refresh-stalled').waitFor({ timeout: 120_000 });
  drop.remove();
  await app.testId('refresh-retry').click();
  await expect(app.testId('refresh-stalled')).toHaveCount(0, { timeout: 30_000 });
  await app.openSite('S-A');
  await sleep(20_000);
  await app.testId('view-fit').click();
  await wheel(app, -120, 12);
  await keepMoving(app, 5_000);
  await app.waitSettled();
  const refreshes = f.records.filter((r) => r.subPath === '/api/auth/refresh_access_token' && r.status === 200).length;
  const signedIssued = f.records.filter((r) => r.subPath.endsWith('/signed/url') && r.status === 200).length;
  // ログアウト。
  await app.testId('user-menu').click();
  await app.testId('logout').click();
  await app.testId('login-start').waitFor();
  await sleep(1000);
  const heapAfter = await snapshot();
  const dom = await app.page.evaluate(() => document.documentElement.outerHTML);
  const storage = await app.page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage } }));
  const log = await ipcLog(app);
  const logText = JSON.stringify(log);
  const secrets = f.secrets();
  const channelsSeen = new Set(log.map((e) => e.channel));
  const missing = Object.values(CHANNELS).filter((c) => !channelsSeen.has(c));
  const ipcUrls = [...new Set(logText.match(/https?:\/\/[^"\\\s]+/g) ?? [])];
  const allowedUrls = new Set([f.F1, 'https://dummy.example.invalid']);
  const foreignUrls = ipcUrls.filter((u) => !allowedUrls.has(u.replace(/\/$/, '')));
  const schemes = [...new Set(urls.map((u) => u.split(':')[0]))];
  const badUrls = urls.filter((u) => !u.startsWith('app://site-vantage/') && !u.startsWith('blob:') && !u.startsWith('data:'));
  const hits = {
    heapLoaded: countIn(heapLoaded, secrets),
    heapAfterLogout: countIn(heapAfter, secrets),
    dom: countIn(dom, secrets),
    storage: countIn(storage, secrets),
    network: countIn(net.join('\n'), secrets),
    ipcLog: countIn(logText, secrets),
    ipcSecretMarks: (logText.match(/\[secret:/g) ?? []).length,
  };
  observe('ST-S1', { secretsIssued: secrets.length, refreshes, signedIssued, hits, missingChannels: missing, ipcUrlCount: ipcUrls.length, foreignIpcUrls: foreignUrls.length, schemes, nonAppRequests: badUrls.length });
  expect(refreshes).toBeGreaterThanOrEqual(1);
  expect(signedIssued).toBeGreaterThan(3);
  expect(Object.values(hits).every((n) => n === 0)).toBe(true);
  expect(badUrls.length).toBe(0);
  expect(foreignUrls.length).toBe(0);
  expect(missing).toEqual([]);
});

test('ST-S4 ログとコンソールにトークン・署名付き URL・認証のヘッダが出ない', async () => {
  test.setTimeout(8 * 60_000);
  const f = await fake();
  f.setTokenPolicy('iv', { accessTtlSec: 75 });
  app = await stLaunch('ST-S4');
  await app.loginWithMandate(f, f.F1, 'inst');
  await app.openSite('S-A');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  const steps: string[] = [];
  const n503 = f.inject({ dataset: 'D1', file: 'octree.bin', action: { type: 'status', status: 503 } });
  const nDrop = f.inject({ dataset: 'D2', file: 'octree.bin', action: { type: 'drop' } });
  const full = f.inject({ dataset: 'D3', file: 'octree.bin', action: { type: 'full200', apparentBytes: 64 * 1024 * 1024 } });
  await app.testId('view-fit').click();
  await wheel(app, -120, 10);
  await sleep(15_000);
  steps.push('node503', 'nodeDrop', 'full200');
  n503.remove();
  nDrop.remove();
  full.remove();
  for (const [name, action] of [['sites403', { type: 'status', status: 403 }], ['sites500', { type: 'status', status: 500 }], ['sitesBrokenJson', { type: 'corruptJson' }]] as const) {
    const r = f.inject({ path: '/api/sites', action });
    await app.testId('sites-reload').click();
    await app.testId('sites-error').waitFor({ timeout: 30_000 });
    r.remove();
    steps.push(name);
  }
  await app.testId('sites-retry').click();
  f.inject({ path: '/api/auth/refresh_access_token', action: { type: 'status', status: 401 } });
  await app.testId('login-reason').waitFor({ timeout: 120_000 });
  steps.push('refresh401');
  await sleep(1000);
  await app.close();
  // Playwright が Electron に付ける --inspect の案内(Debugger listening / ending、For help)は試験の道具の出力なので除く。
  const harness = /^(Debugger (listening|ending) on ws:\/\/127\.0\.0\.1:\d+\/[\w-]+|For help, see: https:\/\/nodejs\.org\/\S*|Debugger attached\.)$/;
  const appOutput = app.processOutput.join('').split('\n').filter((l) => !harness.test(l.trim())).join('\n');
  const harnessLines = app.processOutput.join('').split('\n').filter((l) => harness.test(l.trim())).length;
  const logs = [appOutput, app.consoleLines.join('\n')].join('\n');
  const files = allFiles(app.userData);
  const logFiles = files.filter((x) => /\.log$|(^|\/)LOG(\.old)?$/.test(x.name));
  const logAll = logs + '\n' + logFiles.map((x) => x.bytes.toString('latin1')).join('\n');
  const fileAll = files.map((x) => x.bytes.toString('latin1')).join('\n');
  const hits = {
    markerInLogs: countIn(logAll, [f.marker]),
    markerInFiles: countIn(fileAll, [f.marker]),
    xAuthInLogs: countIn(logAll, ['X-Authorization']),
    xAuthInFiles: countIn(fileAll, ['X-Authorization']),
    bearerInLogs: countIn(logAll, ['Bearer']),
    bearerInFiles: countIn(fileAll, ['Bearer']),
    httpInLogs: countIn(logAll, ['http://', 'https://']),
    instanceInLogs: countIn(logAll, [f.F1, '127.0.0.1']),
  };
  const ctx: string[] = [];
  const sources: [string, string][] = [['process', appOutput], ['console', app.consoleLines.join('\n')], ...logFiles.map((x): [string, string] => [x.name, x.bytes.toString('latin1')])];
  for (const [name, text] of sources) for (const m of text.match(/.{0,40}(https?:\/\/|127\.0\.0\.1).{0,40}/g) ?? []) ctx.push(`${name}: ${m.replace(/STSECRET\w+/g, '<marker>').replace(/sig=[^&\s"]+/g, 'sig=<masked>')}`);
  observe('ST-S4', { harnessLinesExcluded: harnessLines, httpContexts: ctx, steps, consoleLines: app.consoleLines.length, stdoutBytes: app.processOutput.join('').length, logFiles: logFiles.length, files: files.length, hits });
  expect(hits.markerInLogs + hits.markerInFiles + hits.xAuthInLogs + hits.xAuthInFiles + hits.bearerInLogs + hits.bearerInFiles).toBe(0);
  expect(hits.httpInLogs + hits.instanceInLogs).toBe(0);
  const { rmSync } = await import('node:fs');
  rmSync(app.workDir, { recursive: true, force: true });
  app = null;
});

/** インスタンスの口の手前に置く転送の口(受信本文をメモリにだけ持つ)。 */
async function bodyRecorder(target: FakeIvion): Promise<{ url: string; bodies: { path: string; body: string }[] }> {
  const bodies: { path: string; body: string }[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      bodies.push({ path: req.url ?? '', body: body.toString('utf8') });
      const up = httpRequest(`${target.origin}${req.url}`, { method: req.method, headers: { ...req.headers, host: new URL(target.origin).host } }, (u) => {
        res.writeHead(u.statusCode ?? 502, u.headers);
        u.pipe(res);
      });
      up.on('error', () => res.destroy());
      up.end(body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => {
    server.closeAllConnections();
    server.close(() => r());
  }));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/iv`, bodies };
}

test('ST-S5 アプリがパスワードを受け取らず、送らず、保存しない', async () => {
  const f = await fake();
  const proxy = await bodyRecorder(f);
  app = await stLaunch('ST-S5');
  const scan = async (state: string): Promise<{ state: string; pw: number; attr: number; label: number }> => ({
    state,
    pw: await app!.page.locator('input[type=password]').count(),
    attr: await app!.page.locator('[name*=password i], [autocomplete*=password i], [id*=password i]').count(),
    label: await app!.page.evaluate(() => [...document.querySelectorAll('label, [aria-label], [placeholder]')].filter((e) => /password|パスワード/i.test(`${e.textContent} ${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('placeholder') ?? ''}`)).length),
  });
  const states = [await scan('unselected')];
  await app.testId('instance-add').click();
  await app.testId('dialog-url').fill('STPASSWORD');
  states.push(await scan('addDialog'));
  await app.testId('dialog-cancel').click();
  await app.addInstance(proxy.url, 'inst');
  await app.selectInstance('inst');
  states.push(await scan('loggedOut'));
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  states.push(await scan('awaiting'));
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBe(1);
  f.authorize(opened[0]!);
  await app.testId('site-row').first().waitFor();
  states.push(await scan('loggedIn'));
  await app.testId('site-filter').fill('STPASSWORD');
  await app.testId('site-filter').fill('');
  await app.openSite('S-A');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  await app.testId('user-menu').click();
  states.push(await scan('userMenu'));
  await app.testId('user-menu').click();
  const fns = await app.page.evaluate(() => Object.keys((window as unknown as { siteVantage: object }).siteVantage));
  const words = /password|passwd|pwd|STPASSWORD/i;
  const bodyHits = proxy.bodies.filter((b) => words.test(b.body) || words.test(b.path)).length;
  const loginEndpoints = f.records.filter((r) => /generate_tokens|\/api\/auth\/login|\/api\/auth\/password/.test(r.subPath)).length;
  const logHit = words.test(JSON.stringify(await ipcLog(app)));
  const fileHits = allFiles(app.userData).filter((x) => words.test(x.bytes.toString('latin1'))).map((x) => x.name);
  observe('ST-S5', { states, functions: fns, bodiesRecorded: proxy.bodies.length, bodyHits, loginEndpoints, ipcLogHit: logHit, fileHits: fileHits.length });
  expect(states.every((s) => s.pw === 0 && s.attr === 0 && s.label === 0)).toBe(true);
  expect(fns.some((n) => /pass|pwd|credential/i.test(n))).toBe(false);
  expect(proxy.bodies.length).toBeGreaterThan(0);
  expect(bodyHits).toBe(0);
  expect(loginEndpoints).toBe(0);
  expect(logHit).toBe(false);
  expect(fileHits).toEqual([]);
});

test('ST-S6 レンダラが Node.js に触れず、外部ページへの移動・新しいウィンドウ・アプリ外のスクリプトが拒まれる', async () => {
  const f = await fake();
  const z = await fake({ catalog: 'none' });
  f.setSiteList('iv', [{ id: 201, name: '<img src=x onerror=window.__xss=1>' }]);
  app = await stLaunch('ST-S6');
  await prepA(app, f);
  await app.openSite('<img src=x onerror=window.__xss=1>');
  await sleep(1500);
  const types = await app.page.evaluate(() => ({ require: typeof (globalThis as { require?: unknown }).require, process: typeof (globalThis as { process?: unknown }).process, module: typeof (globalThis as { module?: unknown }).module, xss: typeof (window as unknown as { __xss?: unknown }).__xss }));
  const prefs = await app.app.evaluate(({ BrowserWindow }) => {
    const p = (BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }).getLastWebPreferences();
    return { sandbox: p['sandbox'], contextIsolation: p['contextIsolation'], nodeIntegration: p['nodeIntegration'], nodeIntegrationInWorker: p['nodeIntegrationInWorker'], webviewTag: p['webviewTag'] };
  });
  const siteText = await app.testId('site-row').first().innerText();
  const zUrl = `${z.origin}/iv/`;
  await app.page.evaluate((u) => {
    try {
      location.href = u;
    } catch {
      /* 拒否 */
    }
  }, zUrl);
  await sleep(1000);
  await app.page.evaluate((u) => {
    const a = document.createElement('a');
    a.href = u;
    a.target = '_blank';
    a.textContent = 'z';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.open(u);
  }, zUrl);
  await sleep(1500);
  const windows = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const url = app.page.url();
  const scripts = await app.page.evaluate(async (u) => {
    const w = window as unknown as Record<string, unknown>;
    const s = document.createElement('script');
    s.src = `${u}x.js`;
    document.head.appendChild(s);
    const inline = document.createElement('script');
    inline.textContent = 'window.__inline = 1';
    document.head.appendChild(inline);
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective));
    // 開発者ツールの評価は CSP の eval の制限を受けないので、ページの側から文字列のタイマーと Function で試す。
    try {
      (window.setTimeout as unknown as (code: string, ms: number) => number)('window.__evalTimer = 1', 0);
    } catch {
      /* 拒否 */
    }
    await new Promise((r) => setTimeout(r, 800));
    return { inline: w['__inline'] === 1, evalOk: w['__evalTimer'] === 1, violations: [...new Set(violations)] };
  }, zUrl);
  const csp = await app.page.evaluate(async () => (await fetch(location.href)).headers.get('content-security-policy'));
  const zRecords = z.records.length;
  observe('ST-S6', { types, prefs, siteTextIsLiteral: siteText.includes('<img'), windows, urlStaysApp: url.startsWith('app://site-vantage/'), scripts, csp, zRecords });
  expect(types).toEqual({ require: 'undefined', process: 'undefined', module: 'undefined', xss: 'undefined' });
  expect(prefs.sandbox).toBe(true);
  expect(prefs.contextIsolation).toBe(true);
  expect(prefs.nodeIntegration).toBe(false);
  expect(prefs.webviewTag).toBe(false);
  expect(siteText).toContain('<img src=x onerror=window.__xss=1>');
  expect(windows).toBe(1);
  expect(url.startsWith('app://site-vantage/')).toBe(true);
  expect(scripts.inline).toBe(false);
  expect(scripts.evalOk).toBe(false);
  expect(csp).toContain("script-src 'self'");
  expect(zRecords).toBe(0);
});

test('ST-S7 未登録の通信先と、不正・http・私設・ループバックの署名付き URL の先へ通信しない', async () => {
  test.setTimeout(10 * 60_000);
  const f = await fake();
  const z = await fake({ catalog: 'none' });
  app = await stLaunch('ST-S7', { extraArgs: ['--lang=ja', '--host-resolver-rules=MAP private.example.test 10.0.0.1'] });
  await prepA(app, f);
  const zUrl = `${z.origin}/iv/x`;
  const b0 = await app.blocked();
  await app.page.evaluate(async (u) => {
    await fetch(u).catch(() => null);
    await new Promise<void>((r) => {
      const x = new XMLHttpRequest();
      x.onloadend = () => r();
      try {
        x.open('GET', u);
        x.send();
      } catch {
        r();
      }
    });
    await new Promise<void>((r) => {
      try {
        const ws = new WebSocket(u.replace('http', 'ws'));
        ws.onerror = () => r();
        ws.onclose = () => r();
        setTimeout(r, 2000);
      } catch {
        r();
      }
    });
    await new Promise<void>((r) => {
      const img = new Image();
      img.onerror = () => r();
      img.onload = () => r();
      img.src = `${u}.png`;
      setTimeout(r, 2000);
    });
  }, zUrl);
  await sleep(500);
  const b1 = await app.blocked();
  const zAfterRenderer = z.records.length;
  // CSP がセッションより先に止めるので blocked() の増加は問わず、CSP の違反の行を見る。
  const cspViolations = app.consoleLines.filter((l) => /Content Security Policy/i.test(l)).length;
  // リダイレクト。
  const redir = f.inject({ path: '/api/sites', action: { type: 'redirect', location: `${z.origin}/iv/api/sites` } });
  await app.testId('sites-reload').click();
  await app.testId('sites-error').waitFor({ timeout: 30_000 });
  const sitesRedirectError = await app.testId('sites-error').innerText();
  redir.remove();
  await app.testId('sites-retry').click();
  await app.testId('site-row').first().waitFor();
  const dataRedir = f.inject({ dataset: 'D1', file: 'metadata.json', action: { type: 'redirect', location: `${z.origin}/iv/m.json` } });
  await app.openSite('S-A');
  const d1Row = app.testId('dataset-row').filter({ hasText: 'sa-red' });
  await expect(d1Row.getByTestId('dataset-retry')).toBeVisible({ timeout: 60_000 });
  dataRedir.remove();
  const variants = [`${z.origin}/iv/_cdn/?sig=x`, 'not a url', 'http://cdn.example.invalid/', 'https://10.0.0.1/', 'https://192.168.0.1/', 'https://169.254.169.254/', 'https://[::1]/', 'https://localhost/', 'https://private.example.test/'];
  const per: { zRecordsSoFar: number; variant: number; failedRow: boolean; inAllowlist: boolean }[] = [];
  for (const [i, v] of variants.entries()) {
    f.setSignedUrlResponse('iv', 'D1', { url: v });
    await app.openSite('S-B');
    await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
    await app.openSite('S-A');
    await expect(d1Row.getByTestId('dataset-retry')).toBeVisible({ timeout: 60_000 }).catch(() => undefined);
    let origin = '';
    try {
      origin = new URL(v).origin;
    } catch {
      origin = 'invalid';
    }
    per.push({ zRecordsSoFar: z.records.length, variant: i, failedRow: await d1Row.getByTestId('dataset-retry').isVisible(), inAllowlist: (await allowlist(app)).includes(origin) });
  }
  f.setSignedUrlResponse('iv', 'D1', null);
  await app.openSite('S-B');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  await app.openSite('S-A');
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 120_000 }).toBeGreaterThan(0);
  const allow = await allowlist(app);
  const fns = await app.page.evaluate(() => {
    const sv = (window as unknown as { siteVantage: Record<string, (...a: unknown[]) => unknown> }).siteVantage;
    return Object.entries(sv).map(([k, fn]) => `${k}(${fn.length})`);
  });
  observe('ST-S7', { zAfterRenderer, cspViolations, blockedBefore: b0, blockedAfter: b1, sitesRedirectError: sitesRedirectError.length > 0, variants: per, zRecords: z.records.length, allowlistCount: allow.length, allowlistHasZ: allow.includes(z.origin), functions: fns });
  expect(zAfterRenderer).toBe(0);
  expect(cspViolations).toBeGreaterThanOrEqual(1);
  expect(per.every((p) => p.failedRow && !p.inAllowlist)).toBe(true);
  expect(z.records.length).toBe(0);
});

test('ST-S8 証明書の検証に失敗する接続先は接続せずに失敗として知らせる', async () => {
  const f = await fake({ tls: true });
  app = await stLaunch('ST-S8', { loopback: false });
  await app.addInstance(f.F1, 'tls');
  await app.selectInstance('tls');
  await app.testId('login-start').click();
  await app.testId('login-action-error').waitFor({ timeout: 60_000 });
  const loginText = await app.testId('login-action-error').innerText();
  const t = f.issueTokens('iv');
  await app.addInstance('https://dummy.example.invalid', 'dummy');
  await app.setTokens(f.F1, { accessToken: t.accessToken, refreshToken: t.refreshToken });
  await app.selectInstance('dummy');
  await app.selectInstance('tls');
  const sitesErr = app.testId('sites-error');
  const loginErr = app.testId('login-action-error');
  await expect.poll(async () => (await sitesErr.count()) + (await loginErr.count()) + (await app!.testId('login-reason').count()), { timeout: 60_000 }).toBeGreaterThan(0);
  await sleep(1000);
  const listText = (await sitesErr.count()) > 0 ? await sitesErr.innerText() : (await app.testId('login-section').innerText().catch(() => ''));
  const tlsText = '接続先の証明書を確認できません。';
  observe('ST-S8', { loginText, listText, httpRecords: f.records.length });
  expect(loginText).toContain(tlsText);
  expect(listText).toContain(tlsText);
  expect(f.records.length).toBe(0);
});

test('ST-S9 レンダラから呼べる操作が絞られ、呼出元と入力の境界を越える要求が拒まれる', async () => {
  test.setTimeout(8 * 60_000);
  const a = await fake();
  const b = await fake();
  b.setSiteList('iv', [{ id: 999, name: 'B だけのサイト' }]);
  app = await stLaunch('ST-S9');
  await prepA(app, b, 'B');
  await prepA(app, a, 'A');
  await app.selectInstance('A');
  await app.testId('site-row').first().waitFor();
  await app.openSite('S-A');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  const fns = await app.page.evaluate(() => Object.keys((window as unknown as { siteVantage: object }).siteVantage).sort());
  const expectedFns = ['settingsGet', 'settingsUpdate', 'instancesList', 'instancesAdd', 'instancesRemove', 'instancesSelect', 'authStart', 'authReopen', 'authCancel', 'authRetry', 'authLogout', 'sitesList', 'siteOpen', 'siteClose', 'datasetOpen', 'cloudReadHierarchy', 'cloudReadNode', 'cloudCancel', 'onAuthChanged'].sort();
  type R = { ok: boolean; error?: { kind: string; reason?: string }; value?: unknown };
  const call = (name: string, ...args: unknown[]): Promise<R> => app!.page.evaluate(([n, xs]) => (window as unknown as { siteVantage: Record<string, (...a: unknown[]) => Promise<R>> }).siteVantage[n as string]!(...(xs as unknown[])), [name, args] as const);
  const state = async (): Promise<string> => JSON.stringify([(await call('settingsGet')).value, (await call('instancesList')).value]);
  const rows: { row: string; result: string; okExpected: boolean; unchanged: boolean; requests: number }[] = [];
  const handleOf = async (): Promise<number> => {
    const log = await ipcLog(app!);
    const opened = log.filter((e) => e.channel === 'site:open' && (e.result as R | undefined)?.ok === true).at(-1)!;
    return ((opened.result as R).value as { handle: number }).handle;
  };
  const tryRow = async (row: string, fn: () => Promise<R | string>, pass: (r: R | string) => boolean): Promise<void> => {
    const before = await state();
    const ra = a.records.length;
    const rb = b.records.length;
    // 開いているサイト(S-B など)の読み込みは裏で続くので、stale の行は S-A(201)への要求だけを数える。
    const stale = row.includes('stale');
    const r = await fn();
    await sleep(300);
    const after = await state();
    rows.push({ row, result: typeof r === 'string' ? r : r.ok ? 'ok' : `${r.error?.kind}${r.error?.reason === undefined ? '' : `/${r.error.reason}`}`, okExpected: pass(r), unchanged: before === after, requests: a.records.slice(ra).filter((x) => !stale || x.subPath.includes('/201')).length + (b.records.length - rb) });
  };
  const rejected = (kind?: string) => (r: R | string): boolean => typeof r !== 'string' && !r.ok && (kind === undefined || r.error?.kind === kind);
  // 別ウィンドウ(同じ preload)と iframe。
  const preload = join(APP_ROOT, 'dist/preload/preload.cjs');
  await tryRow('otherWindow', async () => app!.app.evaluate(async ({ BrowserWindow }, p) => {
    const w = new BrowserWindow({ show: false, webPreferences: { preload: p, sandbox: true, contextIsolation: true } });
    await w.loadURL('app://site-vantage/').catch(() => undefined);
    const r = await w.webContents.executeJavaScript('window.siteVantage ? window.siteVantage.settingsGet().then((x) => JSON.stringify(x), (e) => "threw:" + String(e).slice(0, 40)) : "none"').catch((e: unknown) => `threw:${String(e).slice(0, 40)}`);
    w.destroy();
    return String(r);
  }, preload), (r) => typeof r === 'string' && !r.includes('"ok":true'));
  await tryRow('iframe', async () => app!.page.evaluate(async () => {
    const f = document.createElement('iframe');
    f.src = 'app://site-vantage/';
    document.body.appendChild(f);
    await new Promise((r) => setTimeout(r, 1500));
    const sv = (f.contentWindow as unknown as { siteVantage?: { settingsGet(): Promise<unknown> } } | null)?.siteVantage;
    let out = 'none';
    if (sv !== undefined) out = await sv.settingsGet().then((x) => JSON.stringify(x), (e) => `threw:${String(e).slice(0, 40)}`);
    f.remove();
    return out;
  }), (r) => typeof r === 'string' && !r.includes('"ok":true'));
  for (const [label, arg] of [['string', '2'], ['null', null], ['extra', { pointSize: 2, extra: 1 }]] as const) await tryRow(`type:settingsUpdate:${label}`, () => call('settingsUpdate', arg), rejected('invalidArgument'));
  await tryRow('type:siteOpen:string', () => call('siteOpen', '201'), rejected('invalidArgument'));
  await tryRow('type:instancesSelect:number', () => call('instancesSelect', 5), rejected('invalidArgument'));
  for (const [label, patch] of [['budget', { pointBudget: 123 }], ['size0', { pointSize: 0 }], ['size6', { pointSize: 6 }], ['left100', { panels: { left: { width: 100 } } }], ['right9999', { panels: { right: { width: 9999 } } }], ['instances', { instances: [] }]] as const) await tryRow(`range:settingsUpdate:${label}`, () => call('settingsUpdate', patch), rejected());
  await tryRow('instancesAdd:url2049', () => call('instancesAdd', `https://a.example.invalid/${'a'.repeat(2049 - 26)}`), rejected());
  await tryRow('instancesAdd:name201', () => call('instancesAdd', 'https://n.example.invalid', 'n'.repeat(201)), rejected());
  await tryRow('instancesRemove:unknown', () => call('instancesRemove', 'no-such-id'), rejected());
  await tryRow('instancesSelect:unknown', () => call('instancesSelect', 'no-such-id'), rejected());
  await app.takeOpenedUrls();
  await tryRow('authReopen:notAwaiting', () => call('authReopen'), rejected('invalidArgument'));
  const reopenUrls = (await app.takeOpenedUrls()).length;
  await tryRow('authStart:loggedIn', () => call('authStart'), rejected('invalidArgument'));
  const startUrls = (await app.takeOpenedUrls()).length;
  await tryRow('siteOpen:B', () => call('siteOpen', 999), rejected());
  await tryRow('siteOpen:unknown', () => call('siteOpen', 424242), rejected());
  // 取り回し番号。
  const h1 = await handleOf();
  await app.openSite('S-B');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  await tryRow('datasetOpen:stale', () => call('datasetOpen', h1, 21), rejected('aborted'));
  await tryRow('readHierarchy:stale', () => call('cloudReadHierarchy', { handle: h1, datasetId: 21, layer: 'cloud', offset: 0, size: 100, requestId: 900001 }), rejected('aborted'));
  await tryRow('readNode:stale', () => call('cloudReadNode', { handle: h1, datasetId: 21, layer: 'cloud', offset: 0, size: 100, requestId: 900002, expectedBytes: 100 }), rejected('aborted'));
  await app.openSite('S-A');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  await app.waitSettled();
  const h = await handleOf();
  await tryRow('datasetOpen:otherSiteDataset', () => call('datasetOpen', h, 24), rejected());
  await tryRow('readHierarchy:notOpened', () => call('cloudReadHierarchy', { handle: h, datasetId: 24, layer: 'cloud', offset: 0, size: 100, requestId: 900003 }), rejected());
  await tryRow('readHierarchy:layer', () => call('cloudReadHierarchy', { handle: h, datasetId: 21, layer: 'other', offset: 0, size: 100, requestId: 900004 }), rejected());
  for (const [label, offset, size] of [['negOffset', -1, 100], ['hugeOffset', Number.MAX_SAFE_INTEGER + 2, 100], ['size0', 0, 0], ['size64M+', 0, 64 * 1024 * 1024 + 1]] as const) {
    await tryRow(`readHierarchy:${label}`, () => call('cloudReadHierarchy', { handle: h, datasetId: 21, layer: 'cloud', offset, size, requestId: 900010 + rows.length }), rejected());
    await tryRow(`readNode:${label}`, () => call('cloudReadNode', { handle: h, datasetId: 21, layer: 'cloud', offset, size, requestId: 900050 + rows.length, expectedBytes: 100 }), rejected());
  }
  await tryRow('readNode:expected256M+', () => call('cloudReadNode', { handle: h, datasetId: 21, layer: 'cloud', offset: 0, size: 100, requestId: 900100, expectedBytes: 256 * 1024 * 1024 + 1 }), rejected());
  const fileSize = a.dataset('D1').cloud().file('cloud', 'octree.bin')!.size;
  await tryRow('readNode:outOfFile', () => call('cloudReadNode', { handle: h, datasetId: 21, layer: 'cloud', offset: fileSize + 10, size: 100, requestId: 900101, expectedBytes: 100 }), rejected('invalid'));
  // 未完了と同じ要求 ID。
  const hold = a.inject({ dataset: 'D1', file: 'octree.bin', action: { type: 'hold' } });
  const pending = app.page.evaluate((hh) => (window as unknown as { siteVantage: { cloudReadNode(r: unknown): Promise<unknown> } }).siteVantage.cloudReadNode({ handle: hh, datasetId: 21, layer: 'cloud', offset: 0, size: 100, requestId: 900200, expectedBytes: 100 }), h);
  await hold.waitHeld(1, 30_000).catch(() => undefined);
  await tryRow('readNode:duplicateId', () => call('cloudReadNode', { handle: h, datasetId: 21, layer: 'cloud', offset: 0, size: 100, requestId: 900200, expectedBytes: 100 }), rejected());
  hold.release();
  await pending.catch(() => undefined);
  await tryRow('cancel:1025', () => call('cloudCancel', Array.from({ length: 1025 }, (_, i) => i + 1)), rejected());
  // 表示できないデータセット。
  await app.openSite('S-X');
  await expect(app.testId('dataset-unavailable')).toHaveCount(5, { timeout: 60_000 });
  const hx = await handleOf();
  await tryRow('datasetOpen:unsupported', () => call('datasetOpen', hx, 41), rejected());
  const alive = (await call('settingsGet')).ok;
  observe('ST-S9', { functions: fns, rows, reopenUrls, startUrls, alive });
  expect(fns).toEqual(expectedFns);
  for (const r of rows) {
    expect(r.okExpected, `${r.row}: ${r.result}`).toBe(true);
    if (!r.row.startsWith('readNode:outOfFile') && !r.row.startsWith('readNode:duplicateId')) expect(r.requests, `${r.row} requests`).toBe(0);
    expect(r.unchanged, `${r.row} state`).toBe(true);
  }
  expect(reopenUrls).toBe(0);
  expect(startUrls).toBe(0);
  expect(alive).toBe(true);
});

test('ST-S10 既定のブラウザで開く先が選択中のインスタンスの承認画面だけである', async () => {
  const a = await fake();
  const b = await fake();
  a.setSiteList('iv', [{ id: 201, name: 'S-A', description: 'https://evil.example.invalid/' }]);
  app = await stLaunch('ST-S10');
  await app.addInstance(a.F1, 'A');
  await app.addInstance(b.F1, 'B');
  await app.selectInstance('A');
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await app.testId('login-reopen').click();
  await app.selectInstance('B');
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await sleep(1000);
  const before = await app.takeOpenedUrls();
  a.authorize(before[0]!);
  await app.selectInstance('A');
  await app.testId('site-row').first().waitFor({ timeout: 30_000 });
  await app.openSite('S-A');
  await app.openLeftSection('site');
  await app.testId('site-info').getByText('https://evil.example.invalid/').click();
  await app.page.evaluate(() => window.open('https://evil.example.invalid/'));
  await sleep(1000);
  const after = await app.takeOpenedUrls();
  const all = [...before, ...after];
  const shape = (base: string) => new RegExp(`^${base.replace(/[.]/g, '\\.')}\\?mandate=[^&]+&supplicant=SiteVantage$`);
  const fns = await app.page.evaluate(() => Object.keys((window as unknown as { siteVantage: object }).siteVantage));
  const order = all.map((u) => (shape(a.F1).test(u) ? 'A' : shape(b.F1).test(u) ? 'B' : 'other'));
  observe('ST-S10', { opened: all.length, order, functions: fns });
  expect(order).toEqual(['A', 'A', 'B']);
  expect(fns.some((n) => /url|link|browser|external/i.test(n))).toBe(false);
});
