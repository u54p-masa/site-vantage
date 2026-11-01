// 上のバー(機能設計 §2.7・§2.7.1・§2.17・§2.26)。開く ▾・保存 ▾・取り消し・やり直し・書き出し・パノラマ / 点群・フロアセレクタ・プロジェクト名と未保存の印。
// 書き出し中は開く・保存を止める。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { BundleSession } from '../services/bundle-session.service.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { ExportSession, nodeShortText } from '../services/export-session.service.ts';
import { FloorService } from '../services/floor.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { ProjectStore } from '../services/project-store.service.ts';

@Component({
  selector: 'be-top-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="group">
      <div class="menu">
        <button data-testid="menu-open" [disabled]="edit.readOnly()" (click)="toggle('open')">{{ i18n.t('topBar.open') }} ▾</button>
        @if (menu() === 'open') {
          <div class="items">
            <button data-testid="open-bundle" (click)="run(openBundle)">{{ i18n.t('topBar.openBundle') }}</button>
            <button data-testid="open-project" [disabled]="!hasBundle()" (click)="run(openProject)">{{ i18n.t('topBar.openProject') }}</button>
            <button data-testid="new-project" [disabled]="!hasBundle()" (click)="run(newProject)">{{ i18n.t('topBar.newProject') }}</button>
          </div>
        }
      </div>
      <div class="menu">
        <button data-testid="menu-save" [disabled]="!hasBundle() || edit.readOnly()" (click)="toggle('save')">{{ i18n.t('topBar.save') }} ▾</button>
        @if (menu() === 'save') {
          <div class="items">
            <button data-testid="save-project" (click)="run(save)">{{ i18n.t('topBar.saveProject') }}</button>
            <button data-testid="save-project-as" (click)="run(saveAs)">{{ i18n.t('topBar.saveProjectAs') }}</button>
          </div>
        }
      </div>
      <button data-testid="undo" [title]="i18n.t('edit.undo')" [disabled]="!edit.canUndo()" (click)="edit.undo()">↶</button>
      <button data-testid="redo" [title]="i18n.t('edit.redo')" [disabled]="!edit.canRedo()" (click)="edit.redo()">↷</button>
      <button data-testid="export" [disabled]="!exporter.canExport()" [title]="exportHint()" (click)="exporter.openDialog()">{{ i18n.t('topBar.export') }}</button>
    </div>
    <div class="group modes">
      <button data-testid="mode-pano" [class.active]="nav.mode() === 'pano'" [disabled]="!hasBundle()" (click)="nav.setMode('pano')">{{ i18n.t('topBar.pano') }}</button>
      <button data-testid="mode-cloud" [class.active]="nav.mode() === 'cloud'" [disabled]="!hasBundle()" (click)="nav.setMode('cloud')">{{ i18n.t('topBar.cloud') }}</button>
    </div>
    @if (floorOptions().length > 0) {
      <label class="group floors">{{ i18n.t('topBar.floor') }}
        <select data-testid="floor-select" (change)="selectFloor($event)">
          @for (o of floorOptions(); track o.value) {
            <option [value]="o.value" [disabled]="o.disabled" [selected]="o.selected" [attr.data-testid]="'floor-option-' + o.value">{{ o.label }}</option>
          }
        </select>
      </label>
    }
    <div class="project" data-testid="project-name">{{ projectName() }}</div>
  `,
  styles: `
    :host { display: flex; align-items: center; gap: 16px; padding: 6px 10px; background: var(--panel); border-bottom: 1px solid var(--line); }
    .group { display: flex; gap: 6px; align-items: center; }
    .modes { margin-left: 12px; }
    .floors { color: var(--muted); }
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
  protected readonly edit = inject(EditStore);
  protected readonly exporter = inject(ExportSession);
  readonly #session = inject(BundleSession);
  readonly #floors = inject(FloorService);
  /** フロアセレクタの選択肢(階が 2 つ以上のときだけ。value は全階が "all"、階名は階名の中の位置。階名は任意の文字列なので value に入れない。§4.60)。 */
  protected readonly floorOptions = computed(() => {
    const selected = this.#floors.selected();
    // 先頭が全階なので、階名の中の位置は選択肢の位置 − 1。
    return this.#floors.options().map((o, i) => ({
      value: o.name === null ? 'all' : String(i - 1),
      name: o.name,
      label: o.name === null ? this.i18n.t('topBar.allFloors') : o.name,
      disabled: o.disabled,
      selected: o.name === selected,
    }));
  });
  /** 書き出しを押せない理由(Node が使えないとき)。 */
  protected readonly exportHint = computed(() => nodeShortText(this.exporter.node(), (key, params) => this.i18n.t(key, params)) ?? '');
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

  protected selectFloor(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const option = this.floorOptions().find((o) => o.value === select.value);
    if (option !== undefined) this.#floors.select(option.name);
    // 選べなかった(移れる地点の無い階名など)ときに表示を今の選択へ戻す。
    const selected = this.#floors.selected();
    select.value = this.floorOptions().find((o) => o.name === selected)?.value ?? 'all';
  }

  protected toggle(menu: 'open' | 'save'): void {
    this.menu.update((m) => (m === menu ? null : menu));
  }

  protected run(fn: () => Promise<unknown> | void): void {
    this.menu.set(null);
    void fn();
  }

  // 確かめる前に、置いている途中・ドラッグ中のものを捨てる(詳細設計 §5.21)。
  protected readonly openBundle = (): Promise<boolean> => {
    this.edit.cancelPending();
    return this.#session.openBundle();
  };
  protected readonly openProject = async (): Promise<void> => {
    this.edit.cancelPending();
    if (await this.#session.confirmLeave('openProject')) await this.#project.openFromDialog();
  };
  protected readonly newProject = async (): Promise<void> => {
    this.edit.cancelPending();
    if (await this.#session.confirmLeave('newProject')) this.#project.newProject();
  };
  protected readonly save = (): Promise<boolean> => this.#project.save();
  protected readonly saveAs = (): Promise<boolean> => this.#project.saveAs();
}
