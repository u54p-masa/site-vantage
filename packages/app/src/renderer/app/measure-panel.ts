// 右パネルの「計測」の節(機能設計 §12.4)。種類のボタン・案内・一覧・詳細・桁・単位系。
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import { IVION_MEASURE_KINDS, MEASURE_COORDS, MEASURE_DIGITS_LIMITS, MEASURE_DISPLAY_KEYS, MEASURE_KINDS, MEASURE_LIMITS, MEASURE_UNITS, type MeasureDigits, type MeasureDisplay, type MeasureFormat, type MeasureCoords, type MeasureKind, type MeasureUnits, type Measurement, isMeasureCoords, isMeasureUnits } from '../../shared/measure.ts';
import { MEASURE_EXPORT_FORMATS, type MeasureExportFormat } from '../../shared/measure-export-api.ts';
import { MeasureExportService } from '../services/measure-export.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { MeasureService } from '../services/measure.service.ts';
import { geoCoordsState, unsupportedTitle } from '../services/bundle-entry.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { areaUnit, coordParts, formatAngle, formatArea, formatLength, formatNumber, formatSignedLength, lengthUnit, mainValue, measureFormatOf, pointText, reasonOf } from '../view/measure-format.ts';
import { groupByFolder } from '../view/measure-edit.ts';
import { measureValues } from '../view/measure-math.ts';
import { KIND_SHORTCUTS } from '../view/measure-tool.ts';

/** 種類の線画(16 × 16 の viewBox の path)。 */
export const KIND_ICONS: Readonly<Record<MeasureKind, string>> = {
  distanceFree: 'M3 13L13 3M2 12l2 2M12 2l2 2',
  distanceHorizontal: 'M2 9h12M2 6v6M14 6v6',
  distanceVertical: 'M8 2v12M5 2h6M5 14h6',
  areaFree: 'M2 12l3-9 9 2-2 8z',
  areaHorizontal: 'M1 11l3-5h9l2 5z',
  areaVertical: 'M4 2l8 3v9l-8-3z',
  rectangleHorizontal: 'M2 6h12v5H2z',
  rectangleVertical: 'M5 2h6v12H5z',
  orthogonal: 'M4 13V3M4 3h9M4 13l9-10',
  circleHorizontal: 'M2 8a6 3 0 1 0 12 0a6 3 0 1 0-12 0M8 8h.01',
  circleVertical: 'M5 8a3 6 0 1 0 6 0a3 6 0 1 0-6 0M8 8h.01',
  point: 'M8 3v10M3 8h10M8 8m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  polyline: 'M2 12l5-5 7-3M2 12m-1 0h2M7 7m-1 0h2M14 4m-1 0h2',
  angle: 'M13 4L3 13h11M7 13a4 4 0 0 0-1-3',
  azimuth: 'M5 13V2M5 13l8-6M5 8a5 5 0 0 1 3 1',
  section: 'M2 11l12-6M2 8v6M14 2v6',
  circle: 'M8 8m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0M8 8h.01',
};

interface Row {
  readonly m: Measurement;
  readonly value: string;
}

/** 一覧のフォルダの組(folder が null はフォルダに入れない計測。visible は中の計測が全部表示を入れている)。 */
interface Group {
  readonly folder: string | null;
  readonly rows: readonly Row[];
  readonly visible: boolean;
}

interface DetailRow {
  readonly label: string;
  readonly value: string;
}

@Component({
  selector: 'sv-measure-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'onDocumentPointer($event)' },
  template: `
    <div class="panel-head">{{ i18n.t('measure.title') }}</div>
    @if (!measure.open()) {
      <p class="status-text" data-testid="measure-none">{{ i18n.t('measure.none') }}</p>
    } @else {
      <div class="body" data-testid="measure-panel">
        @for (group of kindGroups; track $index) {
          <div class="kinds" role="toolbar" [attr.data-testid]="$index === 0 ? 'measure-kinds-ivion' : 'measure-kinds-own'">
            @for (k of group; track k) {
              <button
                type="button"
                class="kind"
                [class.on]="measure.tool() === k"
                [attr.aria-pressed]="measure.tool() === k"
                [attr.data-testid]="'measure-kind-' + k"
                [disabled]="measure.full() && measure.tool() !== k"
                [title]="measure.full() ? i18n.t('measure.full') : kindTitle(k)"
                [attr.aria-label]="i18n.t('measure.kind.' + k)"
                (click)="measure.toggleTool(k)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons[k]" /></svg>
              </button>
            }
          </div>
        }
        @if (measure.tool(); as k) {
          <p class="guide" data-testid="measure-guide">{{ i18n.t('measure.guide.' + k) }}</p>
        }
        <div class="export">
          <button
            type="button"
            class="btn btn-sm"
            data-testid="measure-export"
            aria-haspopup="menu"
            [attr.aria-expanded]="exportMenu()"
            [disabled]="!canExport() || exporter.busy()"
            [title]="canExport() ? i18n.t('measure.export.hint') : i18n.t('measure.export.none')"
            (click)="exportMenu.set(!exportMenu())"
          >
            {{ exporter.busy() ? i18n.t('measure.export.busy') : i18n.t('measure.export.button') }} ▾
          </button>
          @if (exportMenu()) {
            <div class="export-menu" role="menu" data-testid="measure-export-menu" (keydown.escape)="exportMenu.set(false)">
              @for (f of formats; track f) {
                <button type="button" role="menuitem" [attr.data-testid]="'measure-export-' + f" (click)="runExport(f)">{{ i18n.t('measure.export.' + f) }}</button>
              }
            </div>
          }
          @if (exporter.status(); as st) {
            <span class="export-status" [class.error]="st.kind === 'failed'" data-testid="measure-export-status">
              {{ st.kind === 'done' ? i18n.t('measure.export.done', { file: st.file }) : i18n.t('measure.export.failed') }}
            </span>
          }
        </div>
        <ul class="list" data-testid="measure-list">
          @for (g of groups(); track g.folder ?? '') {
            @if (g.folder !== null) {
              <li class="folder" data-testid="measure-folder" [attr.data-folder]="g.folder">
                <button type="button" class="fold" data-testid="measure-folder-toggle" [attr.aria-expanded]="!collapsed().has(g.folder)" [title]="i18n.t(collapsed().has(g.folder) ? 'measure.folderOpen' : 'measure.folderClose')" (click)="toggleFolder(g.folder)">{{ collapsed().has(g.folder) ? '▸' : '▾' }}</button>
                <input type="checkbox" data-testid="measure-folder-visible" [checked]="g.visible" [title]="i18n.t('measure.folderVisible')" (change)="onFolderVisible(g.folder, $event)" />
                <span class="folder-name" data-testid="measure-folder-name">{{ g.folder }}</span>
                <span class="folder-count">{{ g.rows.length }}</span>
              </li>
            }
            @if (g.folder === null || !collapsed().has(g.folder)) {
              @for (r of g.rows; track r.m.id) {
                <li class="row" [class.in-folder]="g.folder !== null" [class.selected]="r.m.id === measure.selectedId()" data-testid="measure-row" (click)="measure.select(r.m.id)">
                  <input type="checkbox" data-testid="measure-visible" [checked]="r.m.visible" [title]="i18n.t('measure.visible')" (click)="$event.stopPropagation()" (change)="onVisible(r.m.id, $event)" />
                  <span class="row-icon" data-testid="measure-row-icon" [style.color]="r.m.color ?? null" [title]="i18n.t('measure.kind.' + r.m.kind)"><svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons[r.m.kind]" /></svg></span>
                  @if (editing() === r.m.id) {
                    <input
                      class="name-input"
                      data-testid="measure-name-input"
                      [value]="r.m.name"
                      (click)="$event.stopPropagation()"
                      (keydown.enter)="commitName(r.m.id, $event)"
                      (keydown.escape)="editing.set(null)"
                      (blur)="editing.set(null)"
                    />
                  } @else {
                    <span class="name" data-testid="measure-name" [title]="r.m.note ?? i18n.t('measure.renameHint')" (dblclick)="editing.set(r.m.id)">{{ r.m.name }}</span>
                  }
                  <span class="value" data-testid="measure-value">{{ r.value }}</span>
                  <button type="button" class="btn btn-sm" data-testid="measure-fit" (click)="$event.stopPropagation(); measure.fit(r.m.id)">{{ i18n.t('measure.fit') }}</button>
                  <button type="button" class="btn btn-sm" data-testid="measure-remove" (click)="$event.stopPropagation(); measure.requestRemove(r.m.id)">{{ i18n.t('measure.remove') }}</button>
                </li>
              }
            }
          } @empty {
            <li class="status-text">{{ i18n.t('measure.empty') }}</li>
          }
        </ul>
        @if (measure.selected(); as s) {
          <div class="detail" data-testid="measure-detail">
            <div class="detail-head">{{ i18n.t('measure.detail', { name: s.name }) }}</div>
            <dl>
              @for (d of detail(); track $index) {
                <dt>{{ d.label }}</dt>
                <dd>{{ d.value }}</dd>
              }
            </dl>
            <div class="edit">
              <span class="edit-name">{{ i18n.t('measure.color') }}</span>
              <span class="swatch" data-testid="measure-color-swatch" [style.background]="s.color ?? defaultColor"></span>
              <button type="button" class="btn btn-sm" data-testid="measure-color" (click)="measure.recolor(s.id)">{{ i18n.t('measure.hover.color') }}</button>
            </div>
            <label class="edit">
              <span class="edit-name">{{ i18n.t('measure.folder') }}</span>
              <input class="edit-input" data-testid="measure-folder-input" list="sv-measure-folders" [maxLength]="limits.folderLength" [value]="s.folder ?? ''" [placeholder]="i18n.t('measure.folderNone')" (change)="onFolder(s.id, $event)" (keydown.enter)="blurTarget($event)" />
            </label>
            <datalist id="sv-measure-folders">
              @for (f of folderNames(); track f) {
                <option [value]="f"></option>
              }
            </datalist>
            <label class="edit note">
              <span class="edit-name">{{ i18n.t('measure.note') }}</span>
              <textarea class="edit-input" data-testid="measure-note" rows="2" [maxLength]="limits.noteLength" [value]="s.note ?? ''" (change)="onNote(s.id, $event)"></textarea>
            </label>
          </div>
        }
        <div class="digits">
          <span class="digits-name">{{ i18n.t('measure.digits.title') }}</span>
          <select data-testid="measure-digits-length" (change)="onDigits('length', $event)">
            @for (n of digitOptions.length; track n) {
              <option [value]="n" [selected]="n === digits().length">{{ i18n.t('measure.digits.length', { value: stepText('length', n) }) }}</option>
            }
          </select>
          <select data-testid="measure-digits-area" (change)="onDigits('area', $event)">
            @for (n of digitOptions.area; track n) {
              <option [value]="n" [selected]="n === digits().area">{{ i18n.t('measure.digits.area', { value: stepText('area', n) }) }}</option>
            }
          </select>
          <select data-testid="measure-digits-angle" (change)="onDigits('angle', $event)">
            @for (n of digitOptions.angle; track n) {
              <option [value]="n" [selected]="n === digits().angle">{{ i18n.t('measure.digits.angle', { value: stepText('angle', n) }) }}</option>
            }
          </select>
        </div>
        <div class="units">
          <span class="digits-name">{{ i18n.t('measure.units.title') }}</span>
          <select data-testid="measure-units" (change)="onUnits($event)">
            @for (u of unitOptions; track u) {
              <option [value]="u" [selected]="u === format().units">{{ i18n.t('measure.units.' + u) }}</option>
            }
          </select>
        </div>
        <div class="units">
          <span class="digits-name">{{ i18n.t('measure.coords.title') }}</span>
          <select data-testid="measure-coords" (change)="onCoords($event)" [attr.title]="coordsTitle()">
            @for (c of coordOptions; track c) {
              <option [value]="c" [selected]="c === coords()" [disabled]="c === 'geo' && measure.geo() === null">{{ i18n.t('measure.coords.' + c) }}</option>
            }
          </select>
        </div>
        <div class="display" data-testid="measure-display">
          <span class="digits-name">{{ i18n.t('measure.display.title') }}</span>
          @for (k of displayKeys; track k) {
            <label class="display-item"><input type="checkbox" [attr.data-testid]="'measure-display-' + k" [checked]="display()[k]" (change)="onDisplay(k, $event)" />{{ i18n.t('measure.display.' + k) }}</label>
          }
        </div>
      </div>
    }
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .kinds { display: grid; grid-template-columns: repeat(auto-fill, minmax(28px, 1fr)); gap: 4px; }
    .kinds + .kinds { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--border); }
    .kind { min-width: 0; height: 28px; padding: 0; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; cursor: pointer; }
    .kind:hover:not(:disabled) { border-color: var(--accent); }
    .kind.on { color: var(--on-emphasis); background: var(--accent-emphasis); border-color: var(--accent-emphasis); }
    .kind:disabled { opacity: 0.45; cursor: default; }
    .kind svg, .row-icon svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; vertical-align: middle; }
    .guide { margin: 6px 0 0; color: var(--muted); }
    .export { position: relative; display: flex; align-items: center; gap: 6px; margin-top: 8px; }
    .export-menu { position: absolute; top: 100%; left: 0; z-index: 5; display: flex; flex-direction: column; min-width: 96px; margin-top: 2px; padding: 2px 0; background: var(--panel-bg); border: 1px solid var(--control-border); border-radius: 4px; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2); }
    .export-menu button { padding: 4px 10px; font-size: 12px; text-align: left; color: var(--app-fg); background: none; border: 0; cursor: pointer; }
    .export-menu button:hover, .export-menu button:focus-visible { background: var(--hover-bg); }
    .export-status { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
    .export-status.error { color: var(--state-danger-text); }
    .list { margin: 8px 0 0; padding: 0; list-style: none; }
    .row { display: flex; align-items: center; gap: 6px; padding: 3px 4px; border-radius: 4px; cursor: pointer; }
    .row:hover { background: var(--hover-bg); }
    .row.selected { background: var(--active-bg); }
    .row-icon { flex: none; display: flex; color: var(--muted); }
    .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row.selected .name { color: var(--accent); }
    .name-input { flex: 1; min-width: 0; padding: 1px 4px; font-size: 12px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--accent); border-radius: 3px; }
    .value { flex: none; text-align: right; font-variant-numeric: tabular-nums; }
    .btn-sm { flex: none; }
    .detail { margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--border); }
    .detail-head { font-weight: 600; margin-bottom: 4px; }
    dl { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 4px 8px; margin: 0; }
    dt { color: var(--muted); }
    dd { margin: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
    .digits { display: flex; align-items: center; gap: 6px; margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--border); }
    .digits-name { flex: none; color: var(--muted); }
    .units { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
    .folder { display: flex; align-items: center; gap: 6px; padding: 3px 4px; font-weight: 600; }
    .fold { flex: none; width: 18px; padding: 0; color: var(--muted); background: none; border: 0; cursor: pointer; }
    .folder-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .folder-count { flex: none; color: var(--muted); font-weight: 400; }
    .row.in-folder { padding-left: 22px; }
    .edit { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
    .edit.note { align-items: flex-start; }
    .edit-name { flex: none; width: 120px; color: var(--muted); }
    .edit-input { flex: 1; min-width: 0; padding: 2px 4px; font: inherit; font-size: 12px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 3px; resize: vertical; }
    .swatch { flex: none; width: 14px; height: 14px; border: 1px solid var(--control-border); border-radius: 3px; }
    .display { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--border); }
    .display-item { display: inline-flex; align-items: center; gap: 4px; }
    select { flex: 1; min-width: 0; padding: 3px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
  `,
})
export class MeasurePanel {
  protected readonly i18n = inject(I18nService);
  protected readonly measure = inject(MeasureService);
  readonly #settings = inject(SettingsService);
  /** IVION の 13 種と、その後ろの IVION に無い 4 種(機能設計 §12.4)。 */
  protected readonly kindGroups: readonly (readonly MeasureKind[])[] = [IVION_MEASURE_KINDS, MEASURE_KINDS.filter((k) => !IVION_MEASURE_KINDS.includes(k))];
  protected readonly icons = KIND_ICONS;
  protected readonly editing = signal<string | null>(null);
  protected readonly digits = computed(() => this.#settings.settings().measureDigits);
  /** 桁と単位系(詳細設計 §13.19.4)。 */
  protected readonly format = computed(() => measureFormatOf(this.#settings.settings(), this.measure.geo()));
  /** 今出している座標系(地理基準の無いサイトは設定によらず site。機能設計 §12.22.2)。 */
  protected readonly coords = computed<MeasureCoords>(() => (this.format().geo === undefined ? 'site' : 'geo'));
  protected readonly coordOptions = MEASURE_COORDS;
  readonly #site = inject(SiteService);
  /**
   * 座標系の選択のツールチップ。地理基準の無いサイトは今までどおりの案内(§13.22.4)、地理座標を持たないサイト(bundle)は
   * 「地理座標 — bundle では使えません」(詳細設計 §72.7.6。bundle の地理基準は null なので、地理座標の選択肢は今の条件で押せない)。
   */
  protected readonly coordsTitle = computed<string | null>(() => {
    const state = geoCoordsState(this.#site.capabilities(), this.measure.geo());
    if (state === 'unsupported') return unsupportedTitle((k, p) => this.i18n.t(k, p), this.i18n.t('measure.coords.geo'), true);
    return state === 'unavailable' ? this.i18n.t('measure.coords.unavailable') : null;
  });
  protected readonly unitOptions = MEASURE_UNITS;
  protected readonly digitOptions = {
    length: range(MEASURE_DIGITS_LIMITS.length),
    area: range(MEASURE_DIGITS_LIMITS.area),
    angle: range(MEASURE_DIGITS_LIMITS.angle),
  };
  protected readonly exporter = inject(MeasureExportService);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly formats = MEASURE_EXPORT_FORMATS;
  protected readonly exportMenu = signal(false);
  /** 表示を入れている計測がある(書き出しの対象。機能設計 §12.14.1)。 */
  protected readonly canExport = computed(() => this.measure.measurements().some((m) => m.visible));
  /** 桁の選択肢の文字列(0.001 m・0.01 ft² など。単位系の単位で、値を換えない)。 */
  protected stepText(key: keyof MeasureDigits, n: number): string {
    return digitStepText(key, n, this.format().units);
  }

  protected readonly display = computed(() => this.#settings.settings().measureDisplay);
  protected readonly displayKeys = MEASURE_DISPLAY_KEYS;
  protected readonly limits = MEASURE_LIMITS;
  /** 色を当てていない計測の色(3D の既定の橙)。 */
  protected readonly defaultColor = '#f57c00';
  /** 畳んでいるフォルダ(このウィンドウの間だけ)。 */
  protected readonly collapsed = signal<ReadonlySet<string>>(new Set());

  /** 一覧の並び(機能設計 §12.18.4): フォルダに入れない計測を先に、その後にフォルダを名前の順。 */
  protected readonly groups = computed<Group[]>(() => {
    const d = this.format();
    this.i18n.language();
    return groupByFolder(this.measure.measurements()).map((g) => ({
      folder: g.folder,
      visible: g.items.every((m) => m.visible),
      rows: g.items.map((m) => {
        const v = measureValues(m);
        const reason = reasonOf(v);
        return { m, value: mainValue(v, d) ?? (reason === null ? '' : this.i18n.t(`measure.reason.${reason}`)) };
      }),
    }));
  });

  /** 今あるフォルダの名前(フォルダの入力の候補)。 */
  protected readonly folderNames = computed(() => this.groups().flatMap((g) => (g.folder === null ? [] : [g.folder])));

  protected readonly detail = computed<DetailRow[]>(() => {
    const m = this.measure.selected();
    this.i18n.language();
    return m === null ? [] : detailRows(m, this.format(), (key, params) => this.i18n.t(key, params));
  });

  /** ボタンのツールチップ: 種類の名前とキー(IVION の種類だけ)。 */
  protected kindTitle(k: MeasureKind): string {
    const name = this.i18n.t(`measure.kind.${k}`);
    const key = KIND_SHORTCUTS[k];
    return key === undefined ? name : this.i18n.t('measure.kindKey', { name, key });
  }

  protected runExport(format: MeasureExportFormat): void {
    this.exportMenu.set(false);
    void this.exporter.run(format);
  }

  /** 外の押下でメニューを閉じる。 */
  protected onDocumentPointer(e: Event): void {
    if (this.exportMenu() && !this.#host.nativeElement.querySelector('.export')?.contains(e.target as Node)) this.exportMenu.set(false);
  }

  protected onVisible(id: string, e: Event): void {
    this.measure.setVisible(id, (e.target as HTMLInputElement).checked);
  }

  protected commitName(id: string, e: Event): void {
    this.measure.rename(id, (e.target as HTMLInputElement).value);
    this.editing.set(null);
  }

  protected onCoords(e: Event): void {
    const value = (e.target as HTMLSelectElement).value;
    if (isMeasureCoords(value)) void this.#settings.patch({ measureCoords: value });
  }

  protected onUnits(e: Event): void {
    const value = (e.target as HTMLSelectElement).value;
    if (isMeasureUnits(value)) void this.#settings.patch({ measureUnits: value });
  }

  protected toggleFolder(folder: string): void {
    const next = new Set(this.collapsed());
    if (next.has(folder)) next.delete(folder);
    else next.add(folder);
    this.collapsed.set(next);
  }

  protected onFolderVisible(folder: string, e: Event): void {
    this.measure.setFolderVisible(folder, (e.target as HTMLInputElement).checked);
  }

  protected onFolder(id: string, e: Event): void {
    this.measure.setFolder(id, (e.target as HTMLInputElement).value);
  }

  protected onNote(id: string, e: Event): void {
    this.measure.setNote(id, (e.target as HTMLTextAreaElement).value);
  }

  protected blurTarget(e: Event): void {
    (e.target as HTMLElement).blur();
  }

  protected onDisplay(key: keyof MeasureDisplay, e: Event): void {
    void this.#settings.patch({ measureDisplay: { ...this.display(), [key]: (e.target as HTMLInputElement).checked } });
  }

  protected onDigits(key: keyof MeasureDigits, e: Event): void {
    void this.#settings.patch({ measureDigits: { ...this.digits(), [key]: Number((e.target as HTMLSelectElement).value) } });
  }
}

/** 桁の選択肢の文字列: 1 桁ぶんの刻みに単位系の単位を付ける(機能設計 §12.19.2)。 */
export function digitStepText(key: keyof MeasureDigits, n: number, units: MeasureUnits = 'metric'): string {
  const step = formatNumber(10 ** -n, n);
  return key === 'angle' ? `${step}°` : key === 'area' ? `${step} ${areaUnit(units)}` : `${step} ${lengthUnit(units)}`;
}

function range(limit: { readonly min: number; readonly max: number }): number[] {
  return Array.from({ length: limit.max - limit.min + 1 }, (_, i) => limit.min + i);
}

/** 選んだ計測の値をすべて(区間ごとの値、点ごとの座標など。機能設計 §12.4)。 */
export function detailRows(m: Measurement, d: MeasureFormat, t: (key: string, params?: Record<string, unknown>) => string): DetailRow[] {
  const v = measureValues(m);
  const u = d.units;
  const len = (x: number): string => formatLength(x, d.length, u);
  const rows: DetailRow[] = [];
  const add = (key: string, value: string, params?: Record<string, unknown>): void => void rows.push({ label: t(`measure.value.${key}`, params), value });
  const reason = reasonOf(v);
  if (reason !== null) rows.push({ label: '', value: t(`measure.reason.${reason}`) });
  switch (v.kind) {
    case 'point': {
      // 地理座標は経度・緯度・高さ、サイト座標は X・Y・Z(機能設計 §12.22.2)。
      const [a, b, c] = coordParts([v.x, v.y, v.z], d);
      add(d.geo === undefined ? 'x' : 'lon', a);
      add(d.geo === undefined ? 'y' : 'lat', b);
      add('z', c);
      return rows;
    }
    case 'distance':
      if (v.segments.length <= 1) {
        // 2 点の距離: 長さ・水平距離・高さの差。
        add('length', len(v.total));
        add('horizontal', len(v.horizontal));
        add('dz', formatSignedLength(v.dz, d.length, u));
        break;
      }
      add('total', len(v.total));
      add('totalHorizontal', len(v.horizontal));
      add('dz', formatSignedLength(v.dz, d.length, u));
      v.segments.forEach((s, i) => add('segment', t('measure.value.segmentValue', { length: len(s.length), horizontal: len(s.horizontal), dz: formatSignedLength(s.dz, d.length, u) }), { n: i + 1 }));
      break;
    case 'orthogonal':
      add('slope', len(v.slope));
      add('horizontal', len(v.horizontal));
      add('dz', formatSignedLength(v.dz, d.length, u));
      break;
    case 'angle':
      if (v.angle !== null) add('angle', formatAngle(v.angle, d.angle));
      break;
    case 'area':
      if (v.area !== null) add('area', formatArea(v.area, d.area, u));
      if (v.horizontalArea !== null) add('horizontalArea', formatArea(v.horizontalArea, d.area, u));
      add('perimeter', len(v.perimeter));
      break;
    case 'rectangle':
      add('area', formatArea(v.area, d.area, u));
      add('sideA', len(v.width));
      add('sideB', len(v.depth));
      add('perimeter', len(v.perimeter));
      break;
    case 'circle':
      if (v.radius !== null && v.center !== null) {
        add('radius', len(v.radius));
        add('diameter', len(v.radius * 2));
        if (v.area !== null) add('area', formatArea(v.area, d.area, u));
        if (v.circumference !== null) add('circumference', len(v.circumference));
        add('center', pointText(v.center, d));
      }
      break;
    case 'azimuth':
      if (v.azimuth !== null) add('azimuth', formatAngle(v.azimuth, d.angle));
      add('horizontal', len(v.horizontal));
      break;
    case 'section':
      add('lineLength', len(v.horizontal));
      add('width', len(v.width));
      break;
  }
  m.points.forEach((p, i) => add('pointN', pointText(p, d), { n: i + 1 }));
  return rows;
}
