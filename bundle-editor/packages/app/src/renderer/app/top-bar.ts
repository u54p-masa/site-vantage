// 上のバー(機能設計 §2.7)。開く ▾・保存 ▾・書き出し(押せない)・パノラマ / 点群・プロジェクト名と未保存の印。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { BundleSession } from '../services/bundle-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { ProjectStore } from '../services/project-store.service.ts';

@Component({
  selector: 'be-top-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="group">
      <div class="menu">
        <button data-testid="menu-open" (click)="toggle('open')">{{ i18n.t('topBar.open') }} ▾</button>
        @if (menu() === 'open') {
          <div class="items">
            <button data-testid="open-bundle" (click)="run(openBundle)">{{ i18n.t('topBar.openBundle') }}</button>
            <button data-testid="open-project" [disabled]="!hasBundle()" (click)="run(openProject)">{{ i18n.t('topBar.openProject') }}</button>
            <button data-testid="new-project" [disabled]="!hasBundle()" (click)="run(newProject)">{{ i18n.t('topBar.newProject') }}</button>
          </div>
        }
      </div>
      <div class="menu">
        <button data-testid="menu-save" [disabled]="!hasBundle()" (click)="toggle('save')">{{ i18n.t('topBar.save') }} ▾</button>
        @if (menu() === 'save') {
          <div class="items">
            <button data-testid="save-project" (click)="run(save)">{{ i18n.t('topBar.saveProject') }}</button>
            <button data-testid="save-project-as" (click)="run(saveAs)">{{ i18n.t('topBar.saveProjectAs') }}</button>
          </div>
        }
      </div>
      <button disabled data-testid="export">{{ i18n.t('topBar.export') }}</button>
    </div>
    <div class="group modes">
      <button data-testid="mode-pano" [class.active]="nav.mode() === 'pano'" [disabled]="!hasBundle()" (click)="nav.setMode('pano')">{{ i18n.t('topBar.pano') }}</button>
      <button data-testid="mode-cloud" [class.active]="nav.mode() === 'cloud'" [disabled]="!hasBundle()" (click)="nav.setMode('cloud')">{{ i18n.t('topBar.cloud') }}</button>
    </div>
    <div class="project" data-testid="project-name">{{ projectName() }}</div>
  `,
  styles: `
    :host { display: flex; align-items: center; gap: 16px; padding: 6px 10px; background: var(--panel); border-bottom: 1px solid var(--line); }
    .group { display: flex; gap: 6px; align-items: center; }
    .modes { margin-left: 12px; }
    .menu { position: relative; }
    .items { position: absolute; top: 100%; left: 0; z-index: 20; display: flex; flex-direction: column; min-width: 200px; margin-top: 2px;
      background: var(--panel-2); border: 1px solid var(--line); border-radius: 4px; padding: 4px; gap: 2px; }
    .items button { text-align: left; border: none; background: transparent; }
    .items button:hover:not(:disabled) { background: var(--accent); color: #fff; }
    .project { margin-left: auto; color: var(--muted); }
  `,
})
export class TopBar {
  protected readonly i18n = inject(I18nService);
  protected readonly nav = inject(NavigationService);
  readonly #session = inject(BundleSession);
  readonly #project = inject(ProjectStore);
  protected readonly menu = signal<'open' | 'save' | null>(null);
  protected readonly hasBundle = computed(() => this.#session.summary() !== null);
  protected readonly projectName = computed(() => {
    const kind = this.#project.kind();
    if (kind === 'none') return '';
    const path = this.#project.path();
    const name = kind === 'new' || path === null ? this.i18n.t('topBar.newProjectName') : path.split(/[\\/]/).pop();
    return this.#project.dirty() ? `${name} ${this.i18n.t('topBar.dirtyMark')}` : name;
  });

  protected toggle(menu: 'open' | 'save'): void {
    this.menu.update((m) => (m === menu ? null : menu));
  }

  protected run(fn: () => Promise<unknown> | void): void {
    this.menu.set(null);
    void fn();
  }

  protected readonly openBundle = (): Promise<boolean> => this.#session.openBundle();
  protected readonly openProject = async (): Promise<void> => {
    if (await this.#session.confirmLeave('openProject')) await this.#project.openFromDialog();
  };
  protected readonly newProject = async (): Promise<void> => {
    if (await this.#session.confirmLeave('newProject')) this.#project.newProject();
  };
  protected readonly save = (): Promise<boolean> => this.#project.save();
  protected readonly saveAs = (): Promise<boolean> => this.#project.saveAs();
}
