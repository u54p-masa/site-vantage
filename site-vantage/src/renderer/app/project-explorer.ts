// 左パネルの区画「プロジェクト」(詳細設計 §63.7、機能設計 §63.3)。プロジェクトの選択・取り込み先の帯・ツリー・行の「⋮」のメニュー・名前の入力のダイアログ。
// 状態は ProjectService が持ち、部品は押下を渡して描くだけ。メニューは節のスクロール枠に切られないよう rowMenuAnchor で画面に固定して置く。
// 選んだ行を見える位置へ入れるかの判断は ProjectReveal に置き、ここは見せる要求・ツリーの箱の高さ・利用者の操作を渡してスクロールするだけ(詳細設計 §63.7.2)。
import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import type { ProjectItemKind } from '../../shared/project-api.ts';
import { type TreeRow, subtree } from '../../shared/project-tree.ts';
import { I18nService } from '../services/i18n.service.ts';
import { ProjectService } from '../services/project.service.ts';
import { ConfirmRequests } from './confirm-dialog.ts';
import { ProjectAddDialog } from './project-add-dialog.ts';
import { ProjectReveal } from './project-reveal.ts';
import { type RowMenuAnchor, rowMenuAnchor } from './row-menu.ts';

/** 種類の印(文字の絵柄)。 */
export const PROJECT_KIND_GLYPHS: Readonly<Record<ProjectItemKind | 'folder', string>> = {
  folder: '■',
  poi: '●',
  model3d: '◆',
  hideVolume: '▧',
  viewPreset: '◈',
  viewpoint: '◎',
  measure: '△',
  volume: '▲',
  related: '⇢',
};

type MenuTarget = { readonly id: string; readonly kind: 'project' | 'folder' | 'item' };
type NameDialog = { readonly mode: 'project' | 'folder' | 'rename'; readonly targetId: string | null; readonly title: string };

@Component({
  selector: 'sv-project-explorer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ProjectAddDialog],
  host: { 'data-testid': 'project-explorer', '(document:pointerdown)': 'menu.set(null)', '(document:keydown.escape)': 'onEscape($event)' },
  template: `
    <div class="panel-head" data-testid="project-head">
      <span>{{ i18n.t('project.title') }}</span>
      @if (projects.state() === 'ready') {
        <button type="button" class="head-btn" data-testid="project-add" [title]="i18n.t('project.add')" [attr.aria-label]="i18n.t('project.add')" (click)="openName('project', null)">＋</button>
      }
    </div>
    @switch (projects.state()) {
      @case ('closed') {
        <p class="status-text" data-testid="project-message">{{ i18n.t('project.noSite') }}</p>
      }
      @case ('loading') {
        <p class="status-text" data-testid="project-message">{{ i18n.t('project.loading') }}</p>
      }
      @default {
        @if (projects.projects().length === 0) {
          <p class="status-text" data-testid="project-empty">{{ i18n.t('project.empty') }}</p>
        } @else {
          <div class="proj-row">
            <select data-testid="project-select" [attr.aria-label]="i18n.t('project.title')" (change)="onSelect($event)">
              @for (p of projects.projects(); track p.id) {
                <option [value]="p.id" [selected]="p.id === projects.selectedProject()?.id">{{ p.name }}</option>
              }
            </select>
            @if (projects.selectedProject(); as p) {
              <button type="button" class="more" data-testid="project-menu" [title]="i18n.t('project.menu')" [attr.aria-label]="i18n.t('project.menu')" (pointerdown)="$event.stopPropagation()" (click)="toggleMenu($event, { id: p.id, kind: 'project' })">⋮</button>
            }
          </div>
        }
        <div class="intake" data-testid="project-intake" [class.on]="projects.intakePath() !== null">
          @if (projects.intakePath(); as path) {
            <span class="label">{{ i18n.t('project.intakeLabel') }}</span>
            <span class="path" data-testid="project-intake-path" [title]="path">{{ path }}</span>
            <button type="button" class="btn btn-sm" data-testid="project-pick" [class.on]="projects.picking()" [attr.aria-pressed]="projects.picking()" (click)="projects.setPicking(!projects.picking())">{{ i18n.t('project.pick') }}</button>
            <button type="button" class="icon-btn" data-testid="project-intake-clear" [title]="i18n.t('project.intakeClear')" [attr.aria-label]="i18n.t('project.intakeClear')" (click)="projects.setIntake(null)">×</button>
          } @else {
            <span class="label">{{ i18n.t('project.intakeNone') }}</span>
          }
        </div>
        @if (projects.lastIntake(); as last) {
          <div class="note" data-testid="project-intaken">
            <span class="path">{{ i18n.t('project.intaken', { name: last.name }) }}</span>
            <button type="button" class="btn btn-sm" data-testid="project-intake-undo" (click)="projects.undoIntake()">{{ i18n.t('project.undo') }}</button>
          </div>
        }
        @if (projects.already(); as a) {
          <div class="note warn" data-testid="project-already">
            <span class="path">{{ i18n.t('project.already', { name: a.name, path: a.path }) }}</span>
            <button type="button" class="icon-btn" (click)="projects.already.set(null)">×</button>
          </div>
        }
        @if (projects.selectedProject() !== null) {
          @if (projects.rows().length === 0) {
            <p class="status-text" data-testid="project-tree-empty">{{ i18n.t('project.treeEmpty') }}</p>
          } @else {
            <ul #rowsBox class="rows" role="tree" [attr.aria-label]="i18n.t('project.title')">
              @for (r of projects.rows(); track r.id) {
                <li
                  class="row"
                  role="treeitem"
                  data-testid="project-row"
                  [attr.data-kind]="r.type === 'node' ? 'folder' : r.item.kind"
                  [attr.data-id]="r.id"
                  [attr.aria-selected]="projects.selectedRow() === r.id"
                  [attr.aria-expanded]="r.type === 'node' ? r.expanded : null"
                  [class.selected]="projects.selectedRow() === r.id"
                  (click)="projects.select(r.id)"
                  (dblclick)="onDouble(r)"
                >
                  <span class="indent" aria-hidden="true" [style.width.px]="8 + r.depth * 16"></span>
                  @if (r.type === 'node') {
                    <button type="button" class="toggle" data-testid="project-toggle" [attr.aria-label]="i18n.t(r.expanded ? 'project.collapse' : 'project.expand')" (click)="$event.stopPropagation(); projects.toggle(r.id)">{{ r.expanded ? '▾' : '▸' }}</button>
                    <span class="glyph" aria-hidden="true">{{ glyphs.folder }}</span>
                    <span class="name" data-testid="project-row-name" [title]="r.node.name">{{ r.node.name }}</span>
                    @if (projects.doc()?.intakeId === r.id) {
                      <span class="tag" data-testid="project-intake-mark">{{ i18n.t('project.intakeTag') }}</span>
                    }
                  } @else {
                    <span class="toggle-space"></span>
                    <span class="glyph" aria-hidden="true" [title]="i18n.t('project.kind.' + r.item.kind)">{{ glyphs[r.item.kind] }}</span>
                    <span class="name" data-testid="project-row-name" [title]="projects.displayName(r.item)">{{ projects.displayName(r.item) }}</span>
                    <span class="kind">{{ i18n.t('project.kind.' + r.item.kind) }}</span>
                    @if (projects.isBroken(r.item)) {
                      <span class="tag broken" data-testid="project-broken">{{ i18n.t('project.broken') }}</span>
                    }
                  }
                  <button type="button" class="more" data-testid="project-row-menu" [title]="i18n.t('project.rowMenu')" [attr.aria-label]="i18n.t('project.rowMenu')" (pointerdown)="$event.stopPropagation()" (click)="$event.stopPropagation(); toggleMenu($event, { id: r.id, kind: r.type === 'node' ? 'folder' : 'item' })">⋮</button>
                </li>
              }
            </ul>
          }
        }
      }
    }
    @if (menu(); as m) {
      <div class="menu" role="menu" data-testid="project-menu-list" [style.left.px]="menuAt().x" [style.top.px]="menuAt().y" (pointerdown)="$event.stopPropagation()">
        @if (m.kind === 'item') {
          <button type="button" role="menuitem" data-testid="project-cmd-open" (click)="run(m, 'open')">{{ i18n.t('project.cmd.open') }}</button>
          <button type="button" role="menuitem" data-testid="project-cmd-rename" [disabled]="!isViewpoint(m.id)" (click)="run(m, 'rename')">{{ i18n.t('project.cmd.rename') }}</button>
        } @else {
          <button type="button" role="menuitem" data-testid="project-cmd-addFolder" [disabled]="!projects.canAddFolder(m.id)" (click)="run(m, 'addFolder')">{{ i18n.t('project.cmd.addFolder') }}</button>
          <button type="button" role="menuitem" data-testid="project-cmd-addItems" (click)="run(m, 'addItems')">{{ i18n.t('project.cmd.addItems') }}</button>
          <button type="button" role="menuitem" data-testid="project-cmd-addView" [disabled]="!canAddView()" (click)="run(m, 'addView')">{{ i18n.t('project.cmd.addView') }}</button>
          <button type="button" role="menuitem" data-testid="project-cmd-setIntake" (click)="run(m, 'setIntake')">{{ i18n.t('project.cmd.setIntake') }}</button>
          <button type="button" role="menuitem" data-testid="project-cmd-rename" (click)="run(m, 'rename')">{{ i18n.t('project.cmd.rename') }}</button>
        }
        @if (m.kind !== 'project') {
          <button type="button" role="menuitem" data-testid="project-cmd-up" [disabled]="!projects.canMove(m.id, -1)" (click)="run(m, 'up')">{{ i18n.t('project.cmd.up') }}</button>
          <button type="button" role="menuitem" data-testid="project-cmd-down" [disabled]="!projects.canMove(m.id, 1)" (click)="run(m, 'down')">{{ i18n.t('project.cmd.down') }}</button>
        }
        @if (m.kind === 'item') {
          <button type="button" role="menuitem" data-testid="project-cmd-unlink" (click)="run(m, 'unlink')">{{ i18n.t('project.cmd.unlink') }}</button>
        } @else {
          <button type="button" role="menuitem" data-testid="project-cmd-remove" (click)="run(m, 'remove')">{{ i18n.t('project.cmd.remove') }}</button>
        }
      </div>
    }
    @if (nameDialog(); as d) {
      <div class="modal-backdrop"></div>
      <div class="modal" role="dialog" aria-modal="true" data-testid="project-name-dialog">
        <h2 class="modal-title">{{ d.title }}</h2>
        <label class="field">
          <span>{{ i18n.t('project.nameLabel') }}</span>
          <input type="text" data-testid="project-name-input" [value]="nameValue()" (input)="nameValue.set($any($event.target).value)" (keydown.enter)="confirmName()" autofocus />
        </label>
        <div class="btn-row">
          <button type="button" class="btn" data-testid="project-name-cancel" (click)="nameDialog.set(null)">{{ i18n.t('dialog.cancel') }}</button>
          <button type="button" class="btn btn-primary" data-testid="project-name-ok" [disabled]="!nameOk()" (click)="confirmName()">{{ i18n.t('project.ok') }}</button>
        </div>
      </div>
    }
    @if (addDialog(); as a) {
      <sv-project-add-dialog [nodeId]="a.nodeId" (closed)="addDialog.set(null)" />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; }
    .head-btn { margin-left: auto; width: 22px; height: 20px; padding: 0; font-size: 14px; line-height: 1; color: var(--muted); background: none; border: 1px solid transparent; border-radius: 3px; cursor: pointer; }
    .head-btn:hover { color: var(--app-fg); background: var(--hover-bg); }
    .proj-row { display: flex; align-items: center; gap: 4px; padding: 6px 8px 4px; }
    .proj-row select { flex: 1; min-width: 0; height: 24px; font-size: 13px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .intake { display: flex; align-items: center; gap: 4px; margin: 2px 8px; padding: 3px 6px; min-height: 26px; font-size: 12px; color: var(--muted); border: 1px solid var(--border); border-radius: 4px; }
    .intake.on { color: var(--app-fg); border-color: var(--accent); }
    /* 拾うモードのあいだは「画面から拾う」を押した見た目にする(機能設計 §63.6.1)。 */
    .intake .btn.on, .intake .btn.on:hover { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .note { display: flex; align-items: center; gap: 4px; margin: 2px 8px; padding: 2px 6px; font-size: 12px; color: var(--muted); }
    .note.warn { color: var(--app-fg); }
    .label { flex: none; }
    .path { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .icon-btn { flex: none; width: 20px; height: 20px; padding: 0; color: var(--muted); background: none; border: none; cursor: pointer; }
    .icon-btn:hover { color: var(--app-fg); }
    .rows { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0; padding: 4px 0; }
    .row { display: flex; align-items: center; gap: 6px; height: 28px; padding-right: 4px; font-size: 13px; cursor: default; user-select: none; }
    /* 字下げは padding-left でなく縮められる空き要素で作る(詳細設計 §63.7.1)。縮む順は種類の文字 → 名前 → 字下げで、flex-shrink の重みで作る。 */
    .indent { flex: 0 0.001 auto; min-width: 0; }
    .row:hover { background: var(--hover-bg); }
    .row.selected { background: var(--active-bg); }
    .toggle, .toggle-space { flex: none; width: 16px; height: 20px; margin: 0; padding: 0; border: none; background: none; color: var(--muted); font-size: 11px; line-height: 20px; cursor: pointer; }
    .glyph { flex: none; width: 14px; text-align: center; font-size: 11px; color: var(--accent); }
    .name { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .kind { flex: 0 1000 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 11px; color: var(--muted); }
    .tag { flex: none; padding: 0 4px; font-size: 11px; color: var(--accent); border: 1px solid var(--accent); border-radius: 3px; }
    .tag.broken { color: var(--danger, #cf222e); border-color: var(--danger, #cf222e); }
    .more { flex: none; width: 20px; height: 20px; padding: 0; color: var(--muted); background: none; border: none; cursor: pointer; }
    .more:hover { color: var(--app-fg); background: var(--hover-bg); }
    .menu { position: fixed; transform: translateX(-100%); z-index: var(--z-menu); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    .menu button { display: block; width: 100%; padding: 5px 12px; font-size: 12px; text-align: left; white-space: nowrap; color: var(--app-fg); background: none; border: none; cursor: pointer; }
    .menu button:hover:not(:disabled) { background: var(--hover-bg); }
    .menu button:disabled { opacity: 0.5; cursor: default; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
    .field input { height: 26px; padding: 0 6px; font-size: 13px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
  `,
})
export class ProjectExplorer {
  protected readonly i18n = inject(I18nService);
  protected readonly projects = inject(ProjectService);
  readonly #confirm = inject(ConfirmRequests);
  protected readonly glyphs = PROJECT_KIND_GLYPHS;
  protected readonly menu = signal<MenuTarget | null>(null);
  protected readonly menuAt = signal<RowMenuAnchor>({ x: 0, y: 0 });
  protected readonly nameDialog = signal<NameDialog | null>(null);
  protected readonly nameValue = signal('');
  protected readonly nameOk = computed(() => {
    const v = this.nameValue().trim();
    return v !== '' && Array.from(v).length <= 100;
  });
  protected readonly addDialog = signal<{ readonly nodeId: string } | null>(null);
  /** 今の視点を足せる(サイトの文書を読み終えている。パノラマの表示でも足せる。機能設計 §63.3.2)。 */
  protected readonly canAddView = computed(() => this.projects.state() === 'ready');
  readonly #injector = inject(Injector);
  /** ツリーの箱(スクロールする要素)。行が 1 つ以上ある間だけ在る。 */
  private readonly rowsBox = viewChild<ElementRef<HTMLElement>>('rowsBox');
  readonly #reveal = new ProjectReveal((id) => this.#scrollTo(id));

  constructor() {
    // 見せる要求(revealSerial が進んだ・部品を作ったときの最初の実行)。描いた後にその行を探す。
    effect(() => {
      this.projects.revealSerial();
      untracked(() => afterNextRender(() => this.#reveal.reveal(this.projects.selectedRow()), { injector: this.#injector }));
    });
    effect(() => {
      const selected = this.projects.selectedRow();
      untracked(() => this.#reveal.selectionChanged(selected));
    });
    // ツリーの箱が替わるたびに、高さの見張りと利用者の操作の受け手を付け替える。
    effect((onCleanup) => {
      const box = this.rowsBox()?.nativeElement;
      if (box === undefined) return;
      const observer = new ResizeObserver((entries) => {
        const height = entries.at(-1)?.contentRect.height ?? box.clientHeight;
        this.#reveal.resized(height, untracked(this.projects.selectedRow));
      });
      observer.observe(box);
      const forget = (): void => this.#reveal.userActed();
      const userEvents = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;
      for (const type of userEvents) box.addEventListener(type, forget, { passive: true });
      onCleanup(() => {
        observer.disconnect();
        for (const type of userEvents) box.removeEventListener(type, forget);
      });
    });
  }

  /** その ID の行を、ツリーの見える範囲へ最小のスクロールで入れる(行が描かれていなければ何もしない)。 */
  #scrollTo(id: string): void {
    this.rowsBox()?.nativeElement.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  protected onSelect(e: Event): void {
    this.projects.selectProject((e.target as HTMLSelectElement).value);
  }

  protected toggleMenu(event: MouseEvent, target: MenuTarget): void {
    if (this.menu()?.id === target.id) {
      this.menu.set(null);
      return;
    }
    this.menuAt.set(rowMenuAnchor(event.currentTarget));
    this.menu.set(target);
  }

  protected onEscape(e?: Event): void {
    this.menu.set(null);
    this.nameDialog.set(null);
    // 拾うモードは Esc で抜ける。文字の入力欄にフォーカスがあるときは抜けない(機能設計 §63.6.1)。
    if (this.projects.picking() && !isTextEntry(e?.target ?? null)) this.projects.setPicking(false);
  }

  protected isViewpoint(id: string): boolean {
    return this.projects.doc()?.items.find((i) => i.id === id)?.kind === 'viewpoint';
  }

  protected onDouble(r: TreeRow): void {
    if (r.type === 'node') this.projects.toggle(r.id);
    else void this.projects.open(r.id);
  }

  protected openName(mode: NameDialog['mode'], targetId: string | null): void {
    const doc = this.projects.doc();
    if (doc === null) return;
    const titleKey = mode === 'project' ? 'project.nameNewProject' : mode === 'folder' ? 'project.nameNewFolder' : 'project.nameRename';
    let value = '';
    if (mode === 'rename' && targetId !== null) value = doc.nodes.find((n) => n.id === targetId)?.name ?? doc.items.find((i) => i.id === targetId)?.name ?? '';
    else value = this.projects.defaultNodeName(mode === 'project' ? null : targetId);
    this.nameValue.set(value);
    this.nameDialog.set({ mode, targetId, title: this.i18n.t(titleKey) });
  }

  protected confirmName(): void {
    const d = this.nameDialog();
    if (d === null || !this.nameOk()) return;
    const value = this.nameValue();
    this.nameDialog.set(null);
    if (d.mode === 'project') this.projects.createProject(value);
    else if (d.mode === 'folder' && d.targetId !== null) this.projects.createFolder(d.targetId, value);
    else if (d.targetId !== null) this.projects.rename(d.targetId, value);
  }

  protected openAdd(nodeId: string): void {
    this.addDialog.set({ nodeId });
  }

  protected async run(m: MenuTarget, cmd: string): Promise<void> {
    this.menu.set(null);
    switch (cmd) {
      case 'open':
        await this.projects.open(m.id);
        return;
      case 'rename':
        this.openName('rename', m.id);
        return;
      case 'addFolder':
        this.openName('folder', m.id);
        return;
      case 'addItems':
        this.openAdd(m.id);
        return;
      case 'addView':
        void this.projects.addViewpoint(m.id);
        return;
      case 'setIntake':
        this.projects.setIntake(m.id);
        return;
      case 'up':
      case 'down':
        this.projects.move(m.id, cmd === 'up' ? -1 : 1);
        return;
      case 'unlink':
        this.projects.removeItem(m.id);
        return;
      case 'remove':
        await this.#remove(m.id);
    }
  }

  async #remove(id: string): Promise<void> {
    const doc = this.projects.doc();
    const node = doc?.nodes.find((n) => n.id === id);
    if (doc === null || doc === undefined || node === undefined) return;
    const sub = subtree(doc, id);
    const folders = sub.nodes.size - 1;
    const items = sub.items;
    const ok = await this.#confirm.ask({ title: this.i18n.t('project.removeTitle', { name: node.name }), body: this.i18n.t('project.removeBody', { folders, items }), confirmLabel: this.i18n.t('project.removeConfirm') });
    if (ok) this.projects.removeNode(id);
  }
}

/** 文字の入力欄(input の文字の種類・textarea・select・contenteditable)か。 */
function isTextEntry(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file', 'image'].includes(target.type);
}
