// cache-panel.ts の押せる条件・行の操作・文言の組み立て(機能設計 §7.10・§7.11・§7.15.6)。部品は描かず、部品が使う関数と原文を試す。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/shared/bridge-api.ts';
import type { CacheKindView, PinState, PinView } from '../../../src/shared/cache-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { PinRequest, applyRecommendedLimit, pinProgressText, pinSizeLine, canClearKind, canPinSite, isActionEnabled, pinActions, pinNote, pinSizeText, pinStatusText, pinStatusTitle, shortageSides, shortageText, usageText } from '../../../src/renderer/app/cache-panel.ts';
import type { CacheService } from '../../../src/renderer/services/cache.service.ts';
import { sortPins } from '../../../src/renderer/services/cache.service.ts';
import type { SettingsService } from '../../../src/renderer/services/settings.service.ts';

const SIDE0 = { doneBytes: 0, estimateBytes: 0, doneCount: 0, totalCount: 0 };

/** キーと引数をそのまま出す偽の翻訳。 */
const t = (key: string, params: Readonly<Record<string, unknown>> = {}): string => (Object.keys(params).length === 0 ? key : `${key}${JSON.stringify(params)}`);

const pin = (over: Partial<PinView> = {}): PinView => ({
  id: '00000000-0000-4000-8000-000000000001',
  instanceId: 'a',
  instanceName: 'kke',
  loggedIn: true,
  offline: false,
  siteId: 1,
  siteName: 'S',
  includePois: false,
  state: 'done',
  estimateBytes: { cloud: 60, pano: 40 },
  skipped: 0,
  skippedItems: [],
  hasSkipLog: false,
  checkedAt: null,
  reason: null,
  shortage: null,
  diff: null,
  progress: { doneBytes: 0, doneCount: 0, totalCount: 0, cloud: SIDE0, pano: SIDE0 },
  ...over,
});
const SHORT_CLOUD = { neededBytes: 12_300_000_000, availableBytes: 9_850_000_000, recommendedBytes: 22_450_000_000, recommendedGb: 20 };
const SHORT_PANO = { neededBytes: 850_000_000, availableBytes: 400_000_000, recommendedBytes: 2_450_000_000, recommendedGb: 5 };
const SRC = readFileSync(join(process.cwd(), 'src/renderer/app/cache-panel.ts'), 'utf8');

describe('UT-563 「このサイトを PIN」の押せる条件と POI を含める選択、消去の押せる条件', () => {
  const f = { handle: 3, siteId: 1, instanceId: 'a', limits: { cloud: 10, pano: 1 }, offline: false, pins: [] as Pick<PinView, 'instanceId' | 'siteId'>[] };
  it('1. a〜e は押せず、f(開いていて PIN が無くオンライン)だけ押せる。ボタンにサイト名を添える', () => {
    expect(canPinSite({ ...f, handle: null, siteId: null })).toBe(false);
    expect(canPinSite({ ...f, limits: { cloud: 0, pano: 1 } })).toBe(false);
    expect(canPinSite({ ...f, limits: { cloud: 10, pano: 0 } })).toBe(false);
    expect(canPinSite({ ...f, pins: [{ instanceId: 'a', siteId: 1 }] })).toBe(false);
    expect(canPinSite({ ...f, offline: true })).toBe(false);
    expect(canPinSite(f)).toBe(true);
    // 別のインスタンスの同じ ID のサイトは別の組。
    expect(canPinSite({ ...f, pins: [{ instanceId: 'b', siteId: 1 }] })).toBe(true);
    expect(SRC).toContain(`i18n.t('cache.pinSite', { name: site.selectedSite()?.name ?? '' })`);
    expect(SRC).toContain('data-testid="cache-pin"');
  });

  it('2. pin は常に includePois 真で呼ばれ、テンプレートに「POI を含める」が無い。拒否は理由を残す', async () => {
    const calls: [number, boolean][] = [];
    const cache: Pick<CacheService, 'pin'> = {
      pin: vi.fn(async (handle: number, includePois: boolean) => {
        calls.push([handle, includePois]);
        return calls.length === 2 ? err('offline') : ok('id');
      }),
    };
    const r = new PinRequest(cache);
    await r.pin(3);
    await r.pin(null);
    expect(calls).toEqual([[3, true]]);
    await r.pin(4);
    expect(r.error()).toBe('offline');
    expect(SRC).not.toContain('cache-include-pois');
  });

  it('3. 消去は PIN していない記録が 1 バイト以上あるときだけ押せる', () => {
    expect(canClearKind({ usedBytes: 5, pinnedUsedBytes: 5 })).toBe(false);
    expect(canClearKind({ usedBytes: 6, pinnedUsedBytes: 5 })).toBe(true);
    expect(canClearKind(null)).toBe(false);
  });
});

describe('UT-564 PIN の行の操作は状態とログインと接続で決まり、一覧は進行中を先にサイト名の昇順', () => {
  it('1. 8 つの状態の操作が機能設計 §7.10 の表どおりで、行に両側の大きさと POI を含むかが出る', () => {
    const table: Record<PinState, readonly string[]> = {
      queued: ['cancel', 'unpin'],
      estimating: ['cancel', 'unpin'],
      fetching: ['cancel'],
      done: ['check', 'unpin'],
      checking: ['cancel'],
      diff: ['refetch', 'check', 'unpin'],
      stopped: ['resume', 'unpin'],
      shortage: ['resume', 'unpin'],
    };
    for (const [state, actions] of Object.entries(table)) {
      const p = pin({ state: state as PinState });
      expect(pinActions(p), state).toEqual(actions);
      for (const a of pinActions(p)) expect(isActionEnabled(p, a), `${state} ${a}`).toBe(true);
      expect(pinNote(p)).toBeNull();
      // 終わった状態でログがあれば末尾に「取得できなかった記録を開く」(§49.14)。進行中には出さない。
      const ended = ['done', 'diff', 'stopped', 'shortage'].includes(state);
      const withLog = pin({ state: state as PinState, hasSkipLog: true });
      expect(pinActions(withLog), `${state} log`).toEqual(ended ? [...actions, 'log'] : actions);
      if (ended) expect(isActionEnabled(pin({ state: state as PinState, hasSkipLog: true, loggedIn: false, offline: true }), 'log')).toBe(true);
    }
    expect(pinSizeText(t, pin({ estimateBytes: { cloud: 310_000_000, pano: 210_000_000 } }))).toBe('cache.sizes{"cloud":"0.31","pano":"0.21"}');
    expect(SRC).toContain(`i18n.t(p.includePois ? 'cache.poisYes' : 'cache.poisNo')`);
  });

  it('2. a 未ログインはログインが要る旨、b オフラインはオフラインの旨で、再開・差分を確認・取り直すを押せない。解除はどちらも押せる', () => {
    for (const state of ['stopped', 'done', 'diff'] as const) {
      for (const [over, note] of [
        [{ loggedIn: false, offline: true }, 'login'],
        [{ loggedIn: true, offline: true }, 'offline'],
      ] as const) {
        const p = pin({ state, ...over });
        expect(pinNote(p), state).toBe(note);
        for (const a of pinActions(p)) expect(isActionEnabled(p, a), `${state} ${a}`).toBe(a === 'unpin');
      }
    }
    // 取得中の取り消しはログインが無くても押せる(旨も添えない)。
    expect(pinNote(pin({ state: 'fetching', loggedIn: false }))).toBeNull();
    expect(isActionEnabled(pin({ loggedIn: false, offline: true }), 'cancel')).toBe(true);
  });

  it('3. 並びが進行中の z、続いて a・b・c', () => {
    const rows = [pin({ id: 'b', siteName: 'b' }), pin({ id: 'a', siteName: 'a' }), pin({ id: 'c', siteName: 'c' }), pin({ id: 'z', siteName: 'z', state: 'fetching' })];
    expect(sortPins(rows).map((p) => p.id)).toEqual(['z', 'a', 'b', 'c']);
  });
});

describe('UT-565 容量不足の行は足りない側ごとに推奨の選択肢のボタンで上限を変え、使用量の表示は無効を分ける', () => {
  it('a. 両側の推奨のボタンは cacheLimits.cloud 20、次に cacheLimits.pano 5 で settings:update を呼ぶ(cache:resume の口を持たない)', async () => {
    const p = pin({ state: 'shortage', shortage: { cloud: SHORT_CLOUD, pano: SHORT_PANO } });
    const sides = shortageSides(p);
    expect(sides.map((s) => s.side)).toEqual(['cloud', 'pano']);
    const patch = vi.fn<SettingsService['patchChecked']>(async () => null);
    for (const s of sides) expect(await applyRecommendedLimit(s.side, s.shortage, patch)).toBeNull();
    expect(patch.mock.calls.map((c) => c[0])).toEqual([{ cacheLimits: { cloud: 20 } }, { cacheLimits: { pano: 5 } }]);
    expect(SRC).toContain(`[attr.data-testid]="'pin-set-limit-' + s.side"`);
    expect(shortageText(t, 'cloud', SHORT_CLOUD)).toBe('cache.shortageSide{"side":"cache.side.cloud","needed":"12.30","available":"9.85","recommended":"22.45","margin":10}');
    expect(pinStatusText(t, p)).toBe('cache.state.shortage');
  });

  it('b. 点群の側の recommendedGb が null の行は最大でも足りない旨で、ボタンを出さない', async () => {
    const s = { ...SHORT_CLOUD, recommendedGb: null };
    expect(shortageText(t, 'cloud', s)).toContain('cache.shortageMax');
    const patch = vi.fn<SettingsService['patchChecked']>(async () => null);
    expect(await applyRecommendedLimit('cloud', s, patch)).toBeNull();
    expect(patch).not.toHaveBeenCalled();
    expect(SRC).toContain('@if (s.shortage.recommendedGb !== null)');
  });

  it('c. 上限 10・使用量 3×10^9・PIN 10^9 は使用量・上限・うち PIN を出し、d. 上限 0 は無効とだけ出す', () => {
    const k: Pick<CacheKindView, 'usedBytes' | 'pinnedUsedBytes'> = { usedBytes: 3_000_000_000, pinnedUsedBytes: 1_000_000_000 };
    expect(usageText(t, k, 10)).toBe('cache.usage{"used":"3.00","limit":10,"pinned":"1.00"}');
    expect(usageText(t, k, 0)).toBe('cache.disabled');
  });
});

describe('cache-panel の行の状態の文言', () => {
  it('取得中・中断・差分あり(両側の和)・空きの不足・ファイルの欠け・理由つきの完了', () => {
    expect(pinStatusText(t, pin({ state: 'fetching', estimateBytes: { cloud: 150, pano: 50 }, progress: { doneBytes: 90, doneCount: 1234, totalCount: 2747, cloud: SIDE0, pano: SIDE0 } }))).toBe(
      'cache.state.fetching{"percent":45}',
    );
    expect(pinStatusText(t, pin({ state: 'stopped', reason: 'response' }))).toContain('cache.reasonResponse');
    expect(pinStatusText(t, pin({ state: 'stopped', estimateBytes: { cloud: 50, pano: 50 }, progress: { doneBytes: 70, doneCount: 0, totalCount: 0, cloud: SIDE0, pano: SIDE0 }, reason: 'network' }))).toBe('cache.state.stopped{"missing":30}cache.reason{"reason":"errors.network"}');
    expect(pinStatusText(t, pin({ state: 'stopped', reason: 'fileMissing' }))).toContain('cache.reasonFileMissing');
    const side = (n: number) => ({ added: { count: n, bytes: 1 }, changed: { count: 1, bytes: 1, oldBytes: 1 }, removed: { count: 0, bytes: 0 }, refetchBytes: 6_000_000, removeBytes: 0 });
    expect(pinStatusText(t, pin({ state: 'diff', diff: { cloud: side(2), pano: side(0) } }))).toBe('cache.state.diff{"added":2,"changed":2,"removed":0,"refetch":"0.01"}');
    expect(pinStatusText(t, pin({ state: 'shortage', reason: 'diskFull' }))).toBe('cache.state.diskFull');
    expect(pinStatusText(t, pin({ state: 'done', reason: 'forbidden' }))).toBe('cache.state.donecache.reason{"reason":"errors.forbidden"}');
    expect(pinStatusText(t, pin({ state: 'done', checkedAt: new Date(2026, 10, 3, 10, 42).getTime() }))).toBe('cache.state.doneAt{"time":"10:42"}');
    for (const state of ['queued', 'estimating', 'checking'] as const) expect(pinStatusText(t, pin({ state }))).toBe(`cache.state.${state}`);
  });

  it('既定の上限は点群 10 GB・パノラマ写真 1 GB', () => {
    expect(DEFAULT_SETTINGS.cacheLimits).toEqual({ cloud: 10, pano: 1 });
  });
});

describe('UT-564 PIN の行の側ごとの大きさ: 取得中と中断は側ごとの進捗、他は側ごとの見積もり', () => {
  const progress = {
    doneBytes: 170_000_000,
    doneCount: 1234,
    totalCount: 2747,
    cloud: { doneBytes: 70_000_000, estimateBytes: 150_000_000, doneCount: 1204, totalCount: 2650 },
    pano: { doneBytes: 100_000_000, estimateBytes: 390_000_000, doneCount: 30, totalCount: 97 },
  };
  it('1. 点群は 0.07 / 0.15 GB・1,204 / 2,650 ノード、パノラマ写真は 0.10 / 0.39 GB・30 / 97 枚を出す', () => {
    expect(pinProgressText(t, { progress })).toBe(
      `cache.progress.cloud{"done":"0.07","total":"0.15","doneCount":"${(1204).toLocaleString()}","totalCount":"${(2650).toLocaleString()}"}cache.progress.separatorcache.progress.pano{"done":"0.10","total":"0.39","doneCount":"30","totalCount":"97"}`,
    );
  });

  it('1. 大きさの欄は取得中と中断で側ごとの進捗、他の状態は側ごとの見積もり', () => {
    for (const state of ['fetching', 'stopped'] as const) expect(pinSizeLine(t, pin({ state, progress }))).toBe(pinProgressText(t, { progress }));
    for (const state of ['done', 'diff', 'queued', 'shortage'] as const) expect(pinSizeLine(t, pin({ state, progress }))).toBe('cache.sizes{"cloud":"0.00","pano":"0.00"}');
  });
});

describe('UT-6145 完了の行の文言は飛ばした件数があれば「n 件取得できず」を添え、辞書は ja / en の両方に持つ', () => {
  it('a. 完了で skipped 34 は件数を添える、0 は添えない', () => {
    expect(pinStatusText(t, pin({ state: 'done', checkedAt: null, skipped: 34 }))).toBe('cache.state.donecache.state.skipped{"count":34}');
    expect(pinStatusText(t, pin({ state: 'done', checkedAt: null, skipped: 0 }))).toBe('cache.state.done');
  });
  it('c. 文言のツールチップは飛ばした件の一覧、件が無ければ null。テンプレートは状態の title と pin-log のボタンを持つ', () => {
    const items = [{ kind: 'icon', ref: 'img/poi_navvis/a.png', reason: 'notFound' }] as const;
    expect(pinStatusTitle(t, pin({ state: 'done', skipped: 1, skippedItems: [...items] }))).toBe('cache.skip.item{"kind":"cache.skip.kind.icon","ref":"img/poi_navvis/a.png","reason":"cache.skip.reason.notFound"}');
    expect(pinStatusTitle(t, pin({ state: 'done', skipped: 0, skippedItems: [] }))).toBeNull();
    expect(SRC).toContain('[attr.title]="statusTitle(p)"');
    expect(SRC).toContain("case 'log':");
    const read = (lang: string) => JSON.parse(readFileSync(join(process.cwd(), `src/renderer/i18n/${lang}.json`), 'utf8')) as { cache: { action: Record<string, string> } };
    expect(read('ja').cache.action['log']).toBe('取得できなかった記録を開く');
    expect(read('en').cache.action['log']).toBe('Open the log of unavailable items');
  });
  it('b. 辞書の cache.state.skipped', () => {
    const read = (lang: string) => JSON.parse(readFileSync(join(process.cwd(), `src/renderer/i18n/${lang}.json`), 'utf8')) as { cache: { state: Record<string, string> } };
    expect(read('ja').cache.state['skipped']).toBe('({count} 件取得できず)');
    expect(read('en').cache.state['skipped']).toBe(' ({count} not available)');
  });
});
