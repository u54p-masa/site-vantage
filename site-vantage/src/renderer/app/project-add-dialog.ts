// アイテムを足すダイアログと画面から拾う(詳細設計 §63.7、機能設計 §63.6・§63.7)。種類のタブ・名前の絞り込み・未所属だけ・候補のチェックで、選んだものをまとめて入れる。
// 画面から拾うは表示中の POI・3D モデル・計測だけを候補にする。関連プロジェクトは同じインスタンスの他のサイトの保存から選ぶ。
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import type { RefItemKind } from '../../shared/project-api.ts';
import { refKey } from '../../shared/project-tree.ts';
import { I18nService } from '../services/i18n.service.ts';
import { CANDIDATE_KINDS, type CandidateKind, PICK_KINDS, ProjectService } from '../services/project.service.ts';
import { SiteService } from '../services/site.service.ts';

type Tab = CandidateKind | 'related';

interface Row {
  readonly key: string;
  readonly ref: string;
  readonly name: string;
  /** 入っているノードの道筋(未所属なら null)。 */
  readonly place: string | null;
  readonly projectId?: string;
}

@Component({
  selector: 'sv-project-add-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit()' },
  template: `
    <div class="modal-backdrop"></div>
    <div class="modal wide" role="dialog" aria-modal="true" data-testid="project-add-dialog">
      <h2 class="modal-title">{{ title() }}</h2>
      <div class="tabs" role="tablist">
        @for (k of tabs(); track k) {
          <button type="button" role="tab" class="tab" [class.on]="tab() === k" [attr.aria-selected]="tab() === k" [attr.data-testid]="'project-add-tab-' + k" (click)="setTab(k)">{{ i18n.t('project.kind.' + k) }}</button>
        }
      </div>
      @if (tab() === 'related') {
        <label class="site">
          <span>{{ i18n.t('project.dialog.site') }}</span>
          <select data-testid="project-add-site" (change)="pickSite($event)">
            <option value="" [selected]="relatedSite() === null"></option>
            @for (s of otherSites(); track s.id) {
              <option [value]="s.id" [selected]="relatedSite() === s.id">{{ s.name }}</option>
            }
          </select>
        </label>
      }
      <div class="filters">
        <input type="search" data-testid="project-add-filter" [placeholder]="i18n.t('project.dialog.filter')" [value]="filter()" (input)="filter.set($any($event.target).value)" />
        <label class="check"><input type="checkbox" data-testid="project-add-unassigned" [checked]="unassigned()" (change)="unassigned.set($any($event.target).checked)" />{{ i18n.t('project.dialog.unassigned') }}</label>
      </div>
      <ul class="rows">
        @for (r of visibleRows(); track r.key) {
          <li class="row" data-testid="project-add-row" [class.taken]="r.place !== null">
            <label>
              <input type="checkbox" data-testid="project-add-check" [disabled]="r.place !== null" [checked]="checked().has(r.key)" (change)="toggle(r.key)" />
              <span class="name">{{ r.name }}</span>
              @if (r.place !== null) {
                <span class="place" data-testid="project-add-place">— {{ r.place }}</span>
              }
            </label>
          </li>
        } @empty {
          <li class="empty">{{ i18n.t(tab() === 'related' && relatedSite() !== null ? 'project.dialog.noProjects' : 'project.dialog.none') }}</li>
        }
      </ul>
      <div class="btn-row">
        <button type="button" class="btn" data-testid="project-add-cancel" (click)="closed.emit()">{{ i18n.t('dialog.cancel') }}</button>
        <button type="button" class="btn btn-primary" data-testid="project-add-ok" [disabled]="checked().size === 0" (click)="confirm()">{{ i18n.t('project.dialog.add', { count: checked().size }) }}</button>
      </div>
    </div>
  `,
  styles: `
    .wide { width: 440px; }
    .tabs { display: flex; gap: 2px; margin-bottom: 8px; flex-wrap: wrap; }
    .tab { padding: 3px 8px; font-size: 12px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
    .tab.on { color: var(--accent); background: var(--active-bg); border-color: var(--accent); }
    .site { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; font-size: 12px; }
    .site select { flex: 1; height: 24px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .filters { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
    .filters input[type='search'] { flex: 1; height: 24px; padding: 0 6px; font-size: 12px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .check { display: flex; align-items: center; gap: 4px; font-size: 12px; white-space: nowrap; }
    .rows { list-style: none; margin: 0 0 8px; padding: 0; height: 240px; overflow-y: auto; border: 1px solid var(--border); border-radius: 4px; }
    .row label { display: flex; align-items: center; gap: 6px; height: 26px; padding: 0 6px; font-size: 13px; }
    .row.taken { color: var(--muted); }
    .name { flex: none; max-width: 60%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .place { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 12px; }
    .empty { padding: 8px; font-size: 12px; color: var(--muted); }
  `,
})
export class ProjectAddDialog {
  protected readonly i18n = inject(I18nService);
  readonly #projects = inject(ProjectService);
  readonly #site = inject(SiteService);
  readonly nodeId = input.required<string>();
  /** 画面から拾う(表示中の候補だけ)。 */
  readonly pick = input(false);
  readonly closed = output<void>();

  protected readonly tabs = computed<readonly Tab[]>(() => (this.pick() ? PICK_KINDS : [...CANDIDATE_KINDS, 'related']));
  protected readonly tab = signal<Tab>('poi');
  protected readonly filter = signal('');
  protected readonly unassigned = signal(true);
  protected readonly checked = signal<ReadonlySet<string>>(new Set());
  protected readonly relatedSite = signal<number | null>(null);
  readonly #relatedProjects = signal<readonly { readonly id: string; readonly name: string }[]>([]);

  protected readonly title = computed(() => this.i18n.t(this.pick() ? 'project.dialog.pickTitle' : 'project.dialog.addTitle', { path: this.#projects.pathOf(this.nodeId()) }));
  protected readonly otherSites = computed(() => this.#site.sites().filter((s) => s.id !== this.#projects.siteId));

  readonly #rows = computed<readonly Row[]>(() => {
    const tab = this.tab();
    this.#projects.doc();
    if (tab === 'related') {
      const siteId = this.relatedSite();
      const instanceId = this.#projects.instanceId();
      if (siteId === null || instanceId === null) return [];
      const siteName = this.otherSites().find((s) => s.id === siteId)?.name ?? String(siteId);
      return this.#relatedProjects().map((p) => {
        const key = `related#${instanceId}/${siteId}/${p.id}`;
        return { key, ref: p.id, projectId: p.id, name: this.i18n.t('project.dialog.relatedName', { site: siteName, project: p.name }), place: this.#projects.placeOf(key) };
      });
    }
    return this.#projects.candidates(tab, this.pick()).map((c) => {
      const key = refKey(tab, c.ref);
      return { key, ref: c.ref, name: c.name, place: this.#projects.placeOf(key) };
    });
  });

  protected readonly visibleRows = computed(() => {
    const f = this.filter().trim().toLowerCase();
    return this.#rows().filter((r) => (!this.unassigned() || r.place === null) && (f === '' || r.name.toLowerCase().includes(f)));
  });

  protected setTab(tab: Tab): void {
    this.tab.set(tab);
    this.checked.set(new Set());
  }

  protected async pickSite(e: Event): Promise<void> {
    const v = (e.target as HTMLSelectElement).value;
    const siteId = v === '' ? null : Number(v);
    this.relatedSite.set(siteId);
    this.checked.set(new Set());
    this.#relatedProjects.set(siteId === null ? [] : await this.#projects.peek(siteId));
  }

  protected toggle(key: string): void {
    this.checked.update((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  protected confirm(): void {
    const keys = this.checked();
    const rows = this.#rows().filter((r) => keys.has(r.key));
    const tab = this.tab();
    if (tab === 'related') {
      const instanceId = this.#projects.instanceId();
      const siteId = this.relatedSite();
      if (instanceId !== null && siteId !== null) for (const r of rows) this.#projects.addRelated(this.nodeId(), { instanceId, siteId, projectId: r.projectId! }, r.name);
    } else {
      this.#projects.addRefs(this.nodeId(), tab as RefItemKind, rows.map((r) => ({ ref: r.ref, name: r.name })));
    }
    this.closed.emit();
  }
}
