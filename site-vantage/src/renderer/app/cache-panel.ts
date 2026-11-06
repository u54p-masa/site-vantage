// 右パネルの「キャッシュ」の節(機能設計 §7.10・§7.11・§7.15.6)。点群の側とパノラマ写真の側の区画(上限・使用量・消去)と、PIN の区画(このサイトをダウンロード・ダウンロードしたサイトの一覧。画面では PIN を「ダウンロード」と呼ぶ。機能設計 §49.7)を縦に並べる。判断はメインが持つ。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CACHE_KINDS, CACHE_LIMITS, type CacheKind, type CacheKindView, type PinShortage, type PinView } from '../../shared/cache-api.ts';
import type { ResultError } from '../../shared/result.ts';
import { CacheService, donePercent, formatCacheSize, formatGb } from '../services/cache.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { skippedListText } from './info-rows.ts';

export type PinAction = 'cancel' | 'unpin' | 'resume' | 'check' | 'refetch' | 'log';

/** 状態ごとの操作(機能設計 §7.10 の表)。容量不足の「<側>の上限を <選択肢> にする」は足りない側ごとに本文の中に置く。終わった状態でログがあれば末尾に「取得できなかった記録を開く」(§49.14)。 */
export function pinActions(pin: Pick<PinView, 'state'> & { readonly hasSkipLog?: boolean }): readonly PinAction[] {
  const log: readonly PinAction[] = pin.hasSkipLog === true ? ['log'] : [];
  switch (pin.state) {
    case 'queued':
    case 'estimating':
      return ['cancel', 'unpin'];
    case 'fetching':
    case 'checking':
      return ['cancel'];
    case 'done':
      return ['check', 'unpin', ...log];
    case 'diff':
      return ['refetch', 'check', 'unpin', ...log];
    case 'stopped':
    case 'shortage':
      return ['resume', 'unpin', ...log];
  }
}

/** 行の状態の文言のツールチップ: 飛ばした件があればその一覧(info-rows.ts の skippedListText)、無ければ null(機能設計 §49.13)。 */
export function pinStatusTitle(t: Translate, pin: Pick<PinView, 'skipped' | 'skippedItems'>): string | null {
  const list = pin.skipped > 0 ? skippedListText(t, pin) : '';
  return list === '' ? null : list;
}

/** ログインしてオンラインのときだけ押せる操作。 */
const NEEDS_ONLINE: readonly PinAction[] = ['resume', 'check', 'refetch'];

/** 押せるか(ログインが無い行・オフラインの行は再開・差分の確認・取り直しを押せない)。 */
export const isActionEnabled = (pin: Pick<PinView, 'loggedIn' | 'offline'>, action: PinAction): boolean => !NEEDS_ONLINE.includes(action) || (pin.loggedIn && !pin.offline);

/** 行に添える旨: ログインが要る・オフライン・無し。 */
export function pinNote(pin: Pick<PinView, 'loggedIn' | 'offline' | 'state'>): 'login' | 'offline' | null {
  if (!pinActions(pin).some((a) => NEEDS_ONLINE.includes(a))) return null;
  if (!pin.loggedIn) return 'login';
  return pin.offline ? 'offline' : null;
}

/** 「このサイトを PIN」を押せるか: 開いているサイトがあり、両方の側が有効で、そのサイトの PIN が無く、オンライン。 */
export function canPinSite(args: {
  readonly handle: number | null;
  readonly siteId: number | null;
  readonly instanceId: string | null;
  readonly limits: Readonly<Record<CacheKind, number>>;
  readonly offline: boolean;
  readonly pins: readonly Pick<PinView, 'instanceId' | 'siteId'>[];
}): boolean {
  if (args.handle === null || args.siteId === null || args.instanceId === null || args.offline) return false;
  if (args.limits.cloud === 0 || args.limits.pano === 0) return false;
  return !args.pins.some((p) => p.instanceId === args.instanceId && p.siteId === args.siteId);
}

/** PIN していない記録があるときだけ消せる。 */
export const canClearKind = (k: Pick<CacheKindView, 'usedBytes' | 'pinnedUsedBytes'> | null): boolean => k !== null && k.usedBytes - k.pinnedUsedBytes > 0;

type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

/** 使用量の文言。無効なら「無効」だけ。 */
export function usageText(t: Translate, k: Pick<CacheKindView, 'usedBytes' | 'pinnedUsedBytes'> | null, limitGb: number): string {
  if (limitGb === 0) return t('cache.disabled');
  return t('cache.usage', { used: formatGb(k?.usedBytes ?? 0), limit: limitGb, pinned: formatGb(k?.pinnedUsedBytes ?? 0) });
}

/** 行の側ごとの大きさ(見積もり)。 */
export const pinSizeText = (t: Translate, pin: Pick<PinView, 'estimateBytes'>): string => t('cache.sizes', { cloud: formatGb(pin.estimateBytes.cloud), pano: formatGb(pin.estimateBytes.pano) });

/** 取得中・中断の行の側ごとの進捗(済んだ / 見積もりの大きさと、点群はノード数・パノラマ写真は枚数)。 */
export function pinProgressText(t: Translate, pin: Pick<PinView, 'progress'>): string {
  const side = (kind: CacheKind): string => {
    const p = pin.progress[kind];
    return t(`cache.progress.${kind}`, { done: formatGb(p.doneBytes), total: formatGb(p.estimateBytes), doneCount: p.doneCount.toLocaleString(), totalCount: p.totalCount.toLocaleString() });
  };
  return `${side('cloud')}${t('cache.progress.separator')}${side('pano')}`;
}

/** 行の大きさの欄: 取得中と中断は側ごとの進捗、他は側ごとの見積もり。 */
export const pinSizeLine = (t: Translate, pin: Pick<PinView, 'state' | 'estimateBytes' | 'progress'>): string => (pin.state === 'fetching' || pin.state === 'stopped' ? pinProgressText(t, pin) : pinSizeText(t, pin));

const hhmm = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 理由の文言(fileMissing は辞書の cache.reasonFileMissing、他は errors.*)。 */
export const pinReasonText = (t: Translate, reason: NonNullable<PinView['reason']>): string => t(reason === 'fileMissing' ? 'cache.reasonFileMissing' : reason === 'response' ? 'cache.reasonResponse' : `errors.${reason}`);

/** 行の状態の文言(機能設計 §7.10・§7.11)。容量不足の側ごとの本文は shortageText。 */
export function pinStatusText(t: Translate, pin: PinView): string {
  const reason = pin.reason === null ? '' : t('cache.reason', { reason: pinReasonText(t, pin.reason) });
  switch (pin.state) {
    case 'queued':
    case 'estimating':
    case 'checking':
      return t(`cache.state.${pin.state}`);
    case 'fetching':
      return t('cache.state.fetching', { percent: donePercent(pin) });
    case 'done':
      return (pin.checkedAt === null ? t('cache.state.done') : t('cache.state.doneAt', { time: hhmm(pin.checkedAt) })) + (pin.skipped > 0 ? t('cache.state.skipped', { count: pin.skipped }) : '') + reason;
    case 'diff': {
      const d = pin.diff;
      if (d === null) return t('cache.state.diffUnknown') + reason;
      const sum = (f: (side: CacheKind) => number): number => f('cloud') + f('pano');
      return (
        t('cache.state.diff', {
          added: sum((k) => d[k].added.count),
          changed: sum((k) => d[k].changed.count),
          removed: sum((k) => d[k].removed.count),
          refetch: formatGb(sum((k) => d[k].refetchBytes)),
        }) + reason
      );
    }
    case 'stopped':
      return t('cache.state.stopped', { missing: 100 - donePercent(pin) }) + reason;
    case 'shortage':
      if (pin.shortage === null) return pin.reason === 'diskFull' ? t('cache.state.diskFull') : t('cache.state.shortage') + reason;
      return t('cache.state.shortage');
  }
}

/** 容量不足の側(点群・パノラマ写真の順)。 */
export function shortageSides(pin: Pick<PinView, 'state' | 'shortage'>): readonly { readonly side: CacheKind; readonly shortage: PinShortage }[] {
  if (pin.state !== 'shortage' || pin.shortage === null) return [];
  const out: { side: CacheKind; shortage: PinShortage }[] = [];
  for (const side of CACHE_KINDS) {
    const s = pin.shortage[side];
    if (s !== undefined) out.push({ side, shortage: s });
  }
  return out;
}

/** 足りない側の本文。最大でも足りなければその旨を足す。 */
export function shortageText(t: Translate, side: CacheKind, s: PinShortage): string {
  const body = t('cache.shortageSide', { side: t(`cache.side.${side}`), needed: formatGb(s.neededBytes), available: formatGb(s.availableBytes), recommended: formatGb(s.recommendedBytes), margin: CACHE_LIMITS[side].marginGb });
  return s.recommendedGb === null ? `${body}${t('cache.shortageMax')}` : body;
}

/** 「<側>の上限を <選択肢> にする」: その側の上限だけを変え、取得は始めない(機能設計 §7.7.2)。 */
export async function applyRecommendedLimit(side: CacheKind, s: PinShortage, patch: SettingsService['patchChecked']): Promise<ResultError | null> {
  if (s.recommendedGb === null) return null;
  return patch({ cacheLimits: { [side]: s.recommendedGb } });
}

/** 「このサイトをダウンロード」の呼び出し。POI は必ず含める(機能設計 §49.6。2026-11-05 に選択を外した)。 */
export class PinRequest {
  readonly error = signal<string | null>(null);
  readonly #cache: Pick<CacheService, 'pin'>;

  constructor(cache: Pick<CacheService, 'pin'>) {
    this.#cache = cache;
  }

  async pin(handle: number | null): Promise<void> {
    if (handle === null) return;
    this.error.set(null);
    const result = await this.#cache.pin(handle, true);
    if (!result.ok && result.error.kind !== 'aborted') this.error.set(result.error.kind);
  }
}

@Component({
  selector: 'sv-cache-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'clearTarget.set(null)' },
  template: `
    <div class="panel-head">{{ i18n.t('cache.title') }}</div>
    <div class="body" data-testid="cache-section">
      <!-- 選んでいるインスタンス・サイトのキャッシュをまとめて消す(左パネルの行のメニューと同じ確認へ渡す。機能設計 §35.3)。 -->
      @if (scopes(); as sc) {
        <section class="block" data-testid="cache-scope">
          <div class="block-title">{{ i18n.t('cache.delete.scopeTitle') }}</div>
          <div class="field">
            <span class="name">{{ sc.instance.name }}</span>
            <span class="size" data-testid="cache-scope-instance-size">{{ sc.instance.size ?? '—' }}</span>
            <button type="button" class="btn btn-sm" data-testid="cache-scope-instance-delete" [disabled]="!sc.instance.can" (click)="askDelete(sc.instance.id, null, sc.instance.name, null)">{{ i18n.t('cache.delete.menu') }}</button>
          </div>
          @if (sc.site; as st) {
            <div class="field">
              <span class="name">{{ st.name }}</span>
              <span class="size" data-testid="cache-scope-site-size">{{ st.size ?? '—' }}</span>
              <button type="button" class="btn btn-sm" data-testid="cache-scope-site-delete" [disabled]="!st.can" (click)="askDelete(sc.instance.id, st.id, sc.instance.name, st.name)">{{ i18n.t('cache.delete.menu') }}</button>
            </div>
          }
        </section>
      }
      @for (kind of kinds; track kind) {
        @let k = kindView(kind);
        <section class="block" [attr.data-testid]="'cache-kind-' + kind">
          <div class="block-title">{{ i18n.t('cache.side.' + kind) }}</div>
          <div class="field">
            <span class="name">{{ i18n.t('cache.limit') }}</span>
            <select [attr.data-testid]="'cache-limit-' + kind" [class.invalid]="limitErrors()[kind] !== null" (change)="onLimit(kind, $event)">
              @for (o of options(kind); track o) {
                <option [value]="o" [selected]="o === limit(kind)">{{ limitLabel(o) }}</option>
              }
            </select>
            <button type="button" class="btn btn-sm" [attr.data-testid]="'cache-clear-' + kind" [disabled]="!canClear(k)" (click)="clearTarget.set(kind)">{{ i18n.t('cache.clear') }}</button>
          </div>
          @if (limitErrors()[kind]; as e) {
            <p class="error" [attr.data-testid]="'cache-limit-error-' + kind">{{ limitErrorText(e) }}</p>
          }
          <div class="usage" [attr.data-testid]="'cache-usage-' + kind">
            @if (limit(kind) !== 0) {
              <div class="bar" aria-hidden="true">
                <span class="seg pinned" [style.width.%]="share(k?.pinnedUsedBytes ?? 0, kind)"></span>
                <span class="seg other" [style.width.%]="share((k?.usedBytes ?? 0) - (k?.pinnedUsedBytes ?? 0), kind)"></span>
              </div>
            }
            <span class="muted">{{ usage(kind, k) }}</span>
          </div>
        </section>
      }
      <section class="block">
        <div class="block-title">{{ i18n.t('cache.pinTitle') }}</div>
        <button type="button" class="btn pin-btn" data-testid="cache-pin" [disabled]="!canPin()" (click)="request.pin(site.openHandle())">{{ i18n.t('cache.pinSite', { name: site.selectedSite()?.name ?? '' }) }}</button>
        @if (offline()) {
          <p class="warn" data-testid="cache-pin-offline">{{ i18n.t('cache.offlineNote') }}</p>
        }
        @if (request.error(); as e) {
          <p class="error" data-testid="cache-pin-error">{{ i18n.t('errors.' + e) }}</p>
        }
        <div class="list-head">{{ i18n.t('cache.pinned') }}</div>
        @for (p of cache.pins(); track p.id) {
          <div class="pin-row" data-testid="pin-row" [attr.data-pin-state]="p.state" [class.shortage]="p.state === 'shortage'">
            <div class="row-head">
              <span class="site">{{ i18n.t('cache.rowTitle', { site: p.siteName, instance: p.instanceName }) }}</span>
              <span class="muted">{{ i18n.t(p.includePois ? 'cache.poisYes' : 'cache.poisNo') }}</span>
            </div>
            <div class="muted">{{ sizeText(p) }}</div>
            @if (p.state === 'fetching') {
              <div class="progress" aria-hidden="true"><span [style.width.%]="percent(p)"></span></div>
            }
            <div class="status" data-testid="pin-status" [class.warn]="p.state === 'diff'" [class.danger]="p.state === 'shortage'" [attr.title]="statusTitle(p)">{{ statusText(p) }}</div>
            @for (s of shortages(p); track s.side) {
              <div class="danger shortage-side">{{ shortageBody(s.side, s.shortage) }}</div>
              @if (s.shortage.recommendedGb !== null) {
                <button type="button" class="btn btn-sm btn-primary set-limit" [attr.data-testid]="'pin-set-limit-' + s.side" (click)="setRecommended(s.side, s.shortage)">
                  {{ i18n.t('cache.setLimit', { side: i18n.t('cache.side.' + s.side), gb: s.shortage.recommendedGb }) }}
                </button>
              }
            }
            @switch (note(p)) {
              @case ('login') {
                <div class="muted note" data-testid="pin-login-note">{{ i18n.t('cache.loginRequired') }}</div>
              }
              @case ('offline') {
                <div class="muted note" data-testid="pin-offline-note">{{ i18n.t('cache.offlineRow') }}</div>
              }
            }
            <div class="actions">
              @for (a of actions(p); track a) {
                <button type="button" class="btn btn-sm" [class.btn-primary]="a === 'refetch'" [attr.data-testid]="'pin-' + a" [disabled]="!enabled(p, a)" (click)="act(p, a)">{{ i18n.t('cache.action.' + a) }}</button>
              }
            </div>
          </div>
        } @empty {
          <p class="status-text">{{ i18n.t('cache.noPins') }}</p>
        }
      </section>
    </div>
    @if (clearTarget(); as t) {
      <div class="modal-backdrop" (pointerdown)="clearTarget.set(null)"></div>
      <div class="modal" role="dialog" aria-modal="true" data-testid="cache-clear-dialog">
        <h2 class="modal-title">{{ i18n.t('cache.clearTitle') }}</h2>
        <p class="dialog-body">{{ i18n.t('cache.clearBody', { kind: i18n.t('cache.kind.' + t) }) }}</p>
        <div class="btn-row">
          <button type="button" class="btn" data-testid="cache-clear-cancel" (click)="clearTarget.set(null)">{{ i18n.t('dialog.cancel') }}</button>
          <button type="button" class="btn btn-danger" data-testid="cache-clear-confirm" (click)="confirmClear(t)">{{ i18n.t('cache.clear') }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    .body { padding: 0 8px 8px; font-size: 12px; }
    .block { padding: 8px 0; }
    .block + .block { border-top: 1px solid var(--border); }
    .block-title { margin-bottom: 6px; font-weight: 600; }
    .field { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
    .name { flex: none; width: 60px; color: var(--muted); }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    select.invalid { border-color: var(--state-danger-text); }
    .btn:disabled { opacity: 0.5; cursor: default; }
    .error, .danger { color: var(--state-danger-text); }
    .error { margin: 0 0 6px; }
    .warn { margin: 0 0 6px; color: var(--state-warning-text); }
    .usage { display: flex; flex-direction: column; gap: 3px; }
    .bar, .progress { display: flex; height: 6px; overflow: hidden; background: var(--surface); border: 1px solid var(--border); border-radius: 3px; }
    .seg.pinned, .progress span { background: var(--accent); }
    .seg.other { background: var(--muted); }
    .muted { color: var(--muted); }
    .pin-btn { width: 100%; margin-bottom: 6px; }
    .list-head { margin: 4px 0; color: var(--muted); }
    .pin-row { display: flex; flex-direction: column; gap: 4px; margin-bottom: 6px; padding: 6px 8px; border: 1px solid var(--border); border-radius: 4px; }
    .pin-row.shortage { border-color: var(--state-danger-text); }
    .row-head { display: flex; justify-content: space-between; gap: 8px; }
    .site { min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
    .status, .shortage-side { overflow-wrap: anywhere; }
    .status.warn { color: var(--state-warning-text); }
    .status.danger { font-weight: 600; color: var(--state-danger-text); }
    .set-limit { align-self: flex-start; }
    .note { font-size: 11px; }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
    .dialog-body { margin: 0; font-size: 13px; }
    [data-testid='cache-scope'] .field .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    [data-testid='cache-scope'] .size { color: var(--text-muted); font-size: 12px; }
  `,
})
export class CachePanel {
  protected readonly i18n = inject(I18nService);
  protected readonly cache = inject(CacheService);
  protected readonly site = inject(SiteService);
  readonly #settings = inject(SettingsService);
  readonly #instances = inject(InstanceService);
  protected readonly kinds = CACHE_KINDS;
  protected readonly clearTarget = signal<CacheKind | null>(null);
  protected readonly limitErrors = signal<Readonly<Record<CacheKind, ResultError | null>>>({ cloud: null, pano: null });
  protected readonly request = new PinRequest(this.cache);
  /** 選んでいるインスタンスと開いているサイトの大きさと、消せるか(大きさが 0 か削除中なら押せない)。 */
  protected readonly scopes = computed(() => {
    const inst = this.#instances.selected();
    if (inst === null) return null;
    const idle = (this.cache.view()?.deleting ?? null) === null;
    const sized = (siteId: number | null) => {
      const bytes = this.cache.sizeOf({ instanceId: inst.id, siteId });
      return { size: formatCacheSize(bytes), can: bytes > 0 && idle };
    };
    const s = this.site.selectedSite();
    return { instance: { id: inst.id, name: inst.name, ...sized(null) }, site: s === null ? null : { id: s.id, name: s.name, ...sized(s.id) } };
  });

  protected askDelete(instanceId: string, siteId: number | null, instanceName: string, siteName: string | null): void {
    this.cache.deleteTarget.set({ instanceId, siteId, instanceName, siteName });
  }
  readonly #limits = computed(() => this.#settings.settings().cacheLimits);
  /** 選択中のインスタンスがオフライン、または一覧をキャッシュから返している。 */
  protected readonly offline = computed(() => this.#instances.offlineReason() !== null || this.site.offline() !== null);

  protected kindView(kind: CacheKind): CacheKindView | null {
    return this.cache.view()?.[kind] ?? null;
  }

  protected options(kind: CacheKind): readonly number[] {
    return CACHE_LIMITS[kind].options;
  }

  protected limit(kind: CacheKind): number {
    return this.#limits()[kind];
  }

  protected limitLabel(gb: number): string {
    return gb === 0 ? this.i18n.t('cache.disabled') : this.i18n.t('cache.gb', { gb });
  }

  /** 上限に対する割合(%)。 */
  protected share(bytes: number, kind: CacheKind): number {
    const limit = this.limit(kind) * 1e9;
    return limit <= 0 ? 0 : Math.max(0, Math.min(100, (bytes / limit) * 100));
  }

  protected percent(pin: PinView): number {
    return donePercent(pin);
  }

  protected canClear(k: CacheKindView | null): boolean {
    return canClearKind(k);
  }

  protected canPin(): boolean {
    return canPinSite({ handle: this.site.openHandle(), siteId: this.site.selectedSite()?.id ?? null, instanceId: this.#instances.selectedId(), limits: this.#limits(), offline: this.offline(), pins: this.cache.pins() });
  }

  protected usage(kind: CacheKind, k: CacheKindView | null): string {
    return usageText(this.#t, k, this.limit(kind));
  }

  protected async onLimit(kind: CacheKind, e: Event): Promise<void> {
    const select = e.target as HTMLSelectElement;
    this.#showLimitError(kind, await this.#settings.patchChecked({ cacheLimits: { [kind]: Number(select.value) } }));
    // 拒まれたら選択欄を確定した値へ戻す(signal が変わらないと描き直されないため)。
    select.value = String(this.limit(kind));
  }

  #showLimitError(kind: CacheKind, error: ResultError | null): void {
    this.limitErrors.update((errors) => ({ ...errors, [kind]: error }));
  }

  protected limitErrorText(error: ResultError): string {
    if (error.kind === 'cacheTooSmall') return this.i18n.t('cache.tooSmall', { pinned: formatGb(error.detail ?? 0) });
    return this.i18n.t(`errors.${error.kind}`);
  }

  protected async confirmClear(kind: CacheKind): Promise<void> {
    this.clearTarget.set(null);
    await this.cache.clear(kind);
  }

  protected actions(pin: PinView): readonly PinAction[] {
    return pinActions(pin);
  }

  protected enabled(pin: PinView, a: PinAction): boolean {
    return isActionEnabled(pin, a);
  }

  protected note(pin: PinView): 'login' | 'offline' | null {
    return pinNote(pin);
  }

  protected shortages(pin: PinView): ReturnType<typeof shortageSides> {
    return shortageSides(pin);
  }

  protected shortageBody(side: CacheKind, s: PinShortage): string {
    return shortageText(this.#t, side, s);
  }

  protected setRecommended(side: CacheKind, s: PinShortage): void {
    void applyRecommendedLimit(side, s, (patch) => this.#settings.patchChecked(patch)).then((error) => this.#showLimitError(side, error));
  }

  protected act(pin: PinView, a: PinAction): void {
    switch (a) {
      case 'cancel':
        void this.cache.cancel(pin.id);
        return;
      case 'unpin':
        void this.cache.unpin(pin.id);
        return;
      case 'resume':
      case 'refetch':
        void this.cache.resume(pin.id);
        return;
      case 'check':
        void this.cache.check(pin.id);
        return;
      case 'log':
        void this.cache.openLog(pin.id);
    }
  }

  protected sizeText(pin: PinView): string {
    return pinSizeLine(this.#t, pin);
  }

  protected statusText(pin: PinView): string {
    return pinStatusText(this.#t, pin);
  }

  protected statusTitle(pin: PinView): string | null {
    return pinStatusTitle(this.#t, pin);
  }

  readonly #t: Translate = (key, params) => this.i18n.t(key, params);
}
