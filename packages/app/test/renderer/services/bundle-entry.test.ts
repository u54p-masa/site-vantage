// bundle-entry.ts(詳細設計 §72.7)。bundle の入口の画面の判断(設定の鍵・自動で開く条件・解凍の割合・開けなかった理由の文言)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLE_CAPABILITIES, IVION_CAPABILITIES, type InstanceView } from '../../../src/shared/bridge-api.ts';
import { BUNDLE_ERROR_KINDS, bundleErrorParams, entryHasCache, extractPercent, geoCoordsState, isBundleEntry, openFailureText, physicsSite, settingsKey, shortenPath, shouldAutoOpen, siteCapabilities, unsupportedTitle } from '../../../src/renderer/services/bundle-entry.ts';
import { instanceInfoRows } from '../../../src/renderer/app/info-rows.ts';
import { I1 } from './service-fakes.ts';

const BUNDLE: InstanceView = { id: 'bundle-row', kind: 'bundle', url: '', name: 'office', auth: 'loggedIn', connectivity: 'online', reason: null, lastOnlineAt: null, path: '/data/scans/office.zip', missing: false };
const SITE = { id: 1, name: 'office', description: '' };

describe('UT-9331 設定を引く鍵は開き終えた後は recordKey、IVION は開き終える前もインスタンスの ID、bundle は開き終えるまで null', () => {
  it('IVION: recordKey が無い間はインスタンスの ID、あればその値', () => {
    expect(settingsKey(null, I1)).toBe('a');
    expect(settingsKey('a', I1)).toBe('a');
  });
  it('bundle: recordKey が無い間は null(行の ID を鍵にしない)、あればその値', () => {
    expect(settingsKey(null, BUNDLE)).toBeNull();
    expect(settingsKey('bundle-0123', BUNDLE)).toBe('bundle-0123');
  });
  it('入口を選んでいなければ null', () => {
    expect(settingsKey(null, null)).toBeNull();
  });
});

describe('UT-9332 入口の種類と自動で開く条件', () => {
  it('isBundleEntry は kind が bundle の入口だけ真', () => {
    expect(isBundleEntry(BUNDLE)).toBe(true);
    expect(isBundleEntry(I1)).toBe(false);
    expect(isBundleEntry(null)).toBe(false);
  });
  it('shouldAutoOpen は bundle でサイトが 1 件のときだけ真', () => {
    expect(shouldAutoOpen(BUNDLE, [SITE])).toBe(true);
    expect(shouldAutoOpen(BUNDLE, [])).toBe(false);
    expect(shouldAutoOpen(BUNDLE, [SITE, { ...SITE, id: 2 }])).toBe(false);
    expect(shouldAutoOpen(I1, [SITE])).toBe(false);
    expect(shouldAutoOpen(null, [SITE])).toBe(false);
  });
});

describe('UT-9333 解凍の割合と、パスの先頭を省く表示', () => {
  it('extractPercent は done / total の切り捨ての百分率で、0〜100 に収め、total が 0 なら 0', () => {
    expect(extractPercent({ done: 42, total: 100 })).toBe(42);
    expect(extractPercent({ done: 999, total: 1000 })).toBe(99);
    expect(extractPercent({ done: 1000, total: 1000 })).toBe(100);
    expect(extractPercent({ done: 5, total: 0 })).toBe(0);
    expect(extractPercent({ done: 200, total: 100 })).toBe(100);
  });
  it('shortenPath は上限以内ならそのまま、越えれば先頭を「…」にして末尾を残し、全体を上限の字数にする', () => {
    expect(shortenPath('/a/b.zip', 10)).toBe('/a/b.zip');
    const long = '/home/user/projects/scans/2026/office-building.zip';
    const short = shortenPath(long, 24);
    expect(short.length).toBe(24);
    expect(short.startsWith('…')).toBe(true);
    expect(long.endsWith(short.slice(1))).toBe(true);
  });
});

describe('UT-9334 開けなかった理由の文言の鍵と、空きの不足の数字', () => {
  it('bundle の入口では noSpace・invalid・notFound を bundle.errors から引き、外の文は bundle.openFailed', () => {
    for (const kind of BUNDLE_ERROR_KINDS) {
      const params = kind === 'noSpace' ? { need: '2.5', free: '0.3' } : undefined;
      expect(openFailureText({ kind, ...(params === undefined ? {} : { params }) }, true)).toEqual({ key: 'bundle.openFailed', reasonKey: `bundle.errors.${kind}`, params: params ?? {} });
    }
    expect(openFailureText({ kind: 'server' }, true)).toEqual({ key: 'bundle.openFailed', reasonKey: 'errors.server', params: {} });
  });
  it('数字の無い noSpace は一般の文言にする', () => {
    expect(openFailureText({ kind: 'noSpace' }, true).reasonKey).toBe('errors.noSpace');
  });
  it('IVION の入口は今までどおり datasets.failed と errors.<kind>', () => {
    expect(openFailureText({ kind: 'notFound' }, false)).toEqual({ key: 'datasets.failed', reasonKey: 'errors.notFound', params: {} });
    expect(openFailureText({ kind: 'invalid' }, false).reasonKey).toBe('errors.invalid');
  });
  it('bundleErrorParams は noSpace の stats の needBytes・freeBytes を GB(小数 1 桁)にする。ほかと数字の無いものは null', () => {
    expect(bundleErrorParams({ kind: 'noSpace', stats: { needBytes: 2_540_000_000, freeBytes: 312_000_000 } })).toEqual({ need: '2.5', free: '0.3' });
    expect(bundleErrorParams({ kind: 'noSpace', stats: { needBytes: 0, freeBytes: 0 } })).toEqual({ need: '0.0', free: '0.0' });
    expect(bundleErrorParams({ kind: 'noSpace' })).toBeNull();
    expect(bundleErrorParams({ kind: 'noSpace', stats: { needBytes: 1 } })).toBeNull();
    expect(bundleErrorParams({ kind: 'invalid', stats: { needBytes: 1, freeBytes: 1 } })).toBeNull();
  });
});

describe('UT-9802 NVD を断る理由は無くなった: BUNDLE_ERROR_KINDS は noSpace・invalid・notFound で、辞書に bundle.errors.unsupported が無い(詳細設計 §75.1)', () => {
  it('種類と辞書', () => {
    expect(BUNDLE_ERROR_KINDS).toEqual(['noSpace', 'invalid', 'notFound']);
    for (const lang of ['ja', 'en']) {
      const dict = JSON.parse(readFileSync(join(process.cwd(), `src/renderer/i18n/${lang}.json`), 'utf8')) as { bundle: { errors: Record<string, string> } };
      expect(Object.keys(dict.bundle.errors).sort(), lang).toEqual(['invalid', 'noSpace', 'notFound']);
    }
  });
});

describe('UT-9335 bundle の行の情報と、文言の鍵が日本語と英語の辞書の両方にある', () => {
  const t = (key: string, params?: Readonly<Record<string, unknown>>): string => (params === undefined ? key : `${key}${JSON.stringify(params)}`);

  it('bundle の行の情報は名前・パス・ファイルの状態で、URL・接続・ログイン・ユーザー名・通信・キャッシュを出さない(UT-9342 で接続を外した)', () => {
    const rows = instanceInfoRows(BUNDLE, { state: 'loggedIn', username: 'u' }, true, '1 GB', t)!;
    expect(rows.map((r) => r.key)).toEqual(['name', 'path', 'file']);
    expect(rows.find((r) => r.key === 'path')?.value).toBe('/data/scans/office.zip');
    expect(rows.find((r) => r.key === 'file')?.value).toBe('bundle.info.fileFound');
    expect(instanceInfoRows({ ...BUNDLE, missing: true }, null, false, null, t)!.find((r) => r.key === 'file')?.value).toBe('bundle.missing');
  });

  it('IVION の行の情報は今までどおり', () => {
    expect(instanceInfoRows(I1, { state: 'loggedIn', username: 'u' }, true, null, t)!.map((r) => r.key)).toEqual(['name', 'url', 'connection', 'auth', 'user', 'network', 'cache']);
  });

  it.each(['ja', 'en'] as const)('%s: 画面が引く bundle.* の鍵が全部あり、空でない', (lang) => {
    const d = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n', `${lang}.json`), 'utf8')) as Record<string, unknown>;
    const at = (path: string): unknown => path.split('.').reduce<unknown>((o, k) => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined), d);
    const keys = ['open', 'missing', 'extracting', 'opening', 'openFailed', 'addFailed', 'removeTitle', 'removeBody', 'remove', 'info.path', 'info.file', 'info.fileFound', ...BUNDLE_ERROR_KINDS.map((k) => `errors.${k}`)].map((k) => `bundle.${k}`);
    expect(keys.filter((k) => typeof at(k) !== 'string' || (at(k) as string).trim() === '')).toEqual([]);
    expect(at('bundle.errors.noSpace')).toMatch(/\{need\}.*\{free\}/);
    expect(at('bundle.extracting')).toMatch(/\{percent\}/);
  });
});

describe('UT-9342 bundle の入口では情報のサブパネルに接続・ダウンロード・キャッシュを出さず、IVION の入口は今までどおり(詳細設計 §72.7.1)', () => {
  const t = (key: string): string => key;
  it('instanceInfoRows: bundle は connection を持たず、IVION は connection を持つ', () => {
    expect(instanceInfoRows(BUNDLE, null, true, null, t)!.some((r) => r.key === 'connection')).toBe(false);
    expect(instanceInfoRows(I1, null, true, null, t)!.some((r) => r.key === 'connection')).toBe(true);
  });
  it('entryHasCache: サイトの情報にダウンロードとキャッシュの行を出すのは IVION の入口だけ', () => {
    expect(entryHasCache(BUNDLE)).toBe(false);
    expect(entryHasCache(I1)).toBe(true);
    expect(entryHasCache(null)).toBe(false);
  });
});

describe('UT-9344 開いているサイトの機能の有無(詳細設計 §72.7.6)', () => {
  it('開き終えたら site:open の capabilities、bundle を開いている途中は BUNDLE_CAPABILITIES、ほかは IVION_CAPABILITIES', () => {
    expect(siteCapabilities(BUNDLE_CAPABILITIES, BUNDLE, true)).toBe(BUNDLE_CAPABILITIES);
    expect(siteCapabilities(IVION_CAPABILITIES, I1, true)).toBe(IVION_CAPABILITIES);
    expect(siteCapabilities(null, BUNDLE, true)).toBe(BUNDLE_CAPABILITIES);
    // サイトを開いていない間は、bundle の入口を選んでいても今の画面(IVION)。
    expect(siteCapabilities(null, BUNDLE, false)).toBe(IVION_CAPABILITIES);
    expect(siteCapabilities(null, I1, true)).toBe(IVION_CAPABILITIES);
    expect(siteCapabilities(null, null, false)).toBe(IVION_CAPABILITIES);
  });
});

describe('UT-9345 計測の地理座標の切り替えと、押せないボタンのツールチップ(詳細設計 §72.7.6)', () => {
  const toGeo = (): [number, number, number] => [0, 0, 0];
  it('geoCoordsState は geoRef が偽なら unsupported、地理基準が無ければ unavailable、あれば ok', () => {
    expect(geoCoordsState(BUNDLE_CAPABILITIES, null)).toBe('unsupported');
    expect(geoCoordsState(BUNDLE_CAPABILITIES, toGeo)).toBe('unsupported');
    expect(geoCoordsState(IVION_CAPABILITIES, null)).toBe('unavailable');
    expect(geoCoordsState(IVION_CAPABILITIES, toGeo)).toBe('ok');
  });
  it('unsupportedTitle は押せないときだけ「名前 — bundle では使えません」にする', () => {
    const t = (key: string, params?: Readonly<Record<string, string | number>>): string => (key === 'bundle.unsupported' ? `${String(params?.['name'])} — bundle では使えません` : key);
    expect(unsupportedTitle(t, 'POI', true)).toBe('POI — bundle では使えません');
    expect(unsupportedTitle(t, 'POI', false)).toBe('POI');
  });
});

describe('UT-9355 簡易物理へ渡すサイトは、3D モデルを使えるサイトのときだけ。bundle も記録の鍵で渡す(詳細設計 §72.7.6・§72.10)', () => {
  it('IVION は今と同じ値、bundle は記録の鍵の組、3D モデルを使えない・開いていない・鍵が無いときは null', () => {
    const site = { id: 7 };
    expect(physicsSite(3, 'a', site, IVION_CAPABILITIES)).toEqual({ handle: 3, instanceId: 'a', siteId: 7 });
    expect(physicsSite(3, 'bundle-0123', SITE, BUNDLE_CAPABILITIES)).toEqual({ handle: 3, instanceId: 'bundle-0123', siteId: SITE.id });
    expect(physicsSite(3, 'a', site, { ...IVION_CAPABILITIES, model3d: false })).toBeNull();
    expect(physicsSite(null, 'a', site, IVION_CAPABILITIES)).toBeNull();
    expect(physicsSite(3, null, site, IVION_CAPABILITIES)).toBeNull();
    expect(physicsSite(3, 'a', null, IVION_CAPABILITIES)).toBeNull();
  });
});
