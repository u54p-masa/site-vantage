// 操作パネル(機能設計 §13.10.2。移植元 MM `cad/cad-model-panel-base.ts`)。モデルを選んでいるあいだ一覧の下に出す。
// 数値の入力は確定ごとに Model3dSceneService.commit へ写し(未保存の印)、3D 表示の外側の行列は Model3dController が場面から当て直す。
// 再配置の設定とスケールの比の固定は Model3dUiState に置き、3D 表示の Model3dController が読む。
import { ChangeDetectionStrategy, Component, Injectable, computed, inject, input, signal } from '@angular/core';
import { Quaternion, Vector3 } from 'three';
import { I18nService } from '../../services/i18n.service.ts';
import { Model3dBusyService } from '../../services/model3d-busy.service.ts';
import { type OperationMode, type SceneCommit, type SceneRow, Model3dSceneService, attributeOf, transformBlocked, transformOf } from '../../services/model3d-scene.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { PlacementCatalogService } from '../../services/placement-catalog.service.ts';
import { SettingsService } from '../../services/settings.service.ts';
import { BASELINE_ATTRIBUTE_KEYS, baselineAttributesOf, formatScaleText } from '../../view/model3d/model-transform.ts';
import type { RelocationAxisLimit, RelocationPivot, RelocationSettings } from '../../view/model3d/relocation.ts';
import { isUrdfMovableModel } from '../../view/model3d/urdf-attributes.ts';
import { ConfirmRequests } from '../confirm-dialog.ts';

/** 右パネルと 3D 表示が共有する画面の状態(再配置の設定・比の固定・視点を移す口)。 */
@Injectable({ providedIn: 'root' })
export class Model3dUiState {
  readonly relocation = signal<RelocationSettings>({ limit: 'horizontal', pivot: 'bottom', levelHorizontal: false, alignToFace: false });
  readonly scaleLocked = signal(true);
  /** 視点をモデルへ移す(3D 表示が置く)。 */
  focus: (id: string) => void = () => undefined;
}

const MOVE_PRESETS_MM = [1, 10, 100] as const;
const SCALE_FACTORS = [2, 10, 1000] as const;
const PIVOTS: readonly RelocationPivot[] = ['origin', 'top', 'bottom', 'pos-x', 'neg-x', 'pos-y', 'neg-y'];
const MODES: readonly OperationMode[] = ['move', 'rotate', 'scale', 'relocate', 'deform'];
type Axis = 'x' | 'y' | 'z';
const AXES: readonly Axis[] = ['x', 'y', 'z'];
const UNIT: Record<Axis, Vector3> = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) };

const attrMap = (row: SceneRow): Record<string, string> => Object.fromEntries(row.working.attributes.map((a) => [a.name, a.value]));

@Component({
  selector: 'sv-model3d-ops-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let r = row();
    <div class="head">
      <span class="title" data-testid="model3d-ops-title" (dblclick)="ui.focus(r.id)">{{ r.working.title }}</span>
      <button type="button" class="btn btn-sm" [class.on]="r.locked" data-testid="model3d-ops-lock" [disabled]="r.locked && !writable()" (click)="scene.setLocked(r.id, !r.locked)">{{ i18n.t(r.locked ? 'model3d.row.locked' : 'model3d.row.unlocked') }}</button>
      <button type="button" class="btn btn-sm" [class.on]="r.visible" data-testid="model3d-ops-visible" (click)="catalog.setVisible(r.id, !r.visible)">{{ i18n.t('model3d.row.visible') }}</button>
      <button type="button" class="btn btn-sm" data-testid="model3d-ops-close" (click)="scene.select(null)">{{ i18n.t('model3d.ops.close') }}</button>
    </div>
    <div class="modes">
      @for (m of modes; track m) {
        <button type="button" class="btn btn-sm" [class.on]="scene.mode() === m" [attr.data-testid]="'model3d-mode-' + m" [disabled]="m === 'deform' && !movable()" (click)="scene.setMode(m)">{{ i18n.t('model3d.ops.mode.' + m) }}</button>
      }
    </div>
    <fieldset class="body" [disabled]="blocked()" [title]="blocked() ? blockedReason() : ''">
      @if (scene.mode() === 'move' || scene.mode() === 'rotate') {
        <div class="line">
          <label><input type="radio" name="sv-space" [checked]="scene.space() === 'object'" (change)="scene.setSpace('object')" />{{ i18n.t('model3d.ops.spaceObject') }}</label>
          <label><input type="radio" name="sv-space" [checked]="scene.space() === 'site'" (change)="scene.setSpace('site')" />{{ i18n.t('model3d.ops.spaceSite') }}</label>
        </div>
      }
      @switch (scene.mode()) {
        @case ('move') {
          <div class="line">
            <span class="name">{{ i18n.t('model3d.ops.moveStep') }}</span>
            <input type="number" class="num" min="0.1" step="1" data-testid="model3d-move-step" [value]="scene.moveStepMm()" (change)="setMoveStep($event)" />
            <span>mm</span>
            @for (p of movePresets; track p) {
              <button type="button" class="btn btn-sm" (click)="scene.moveStepMm.set(p)">{{ presetLabel(p) }}</button>
            }
          </div>
          <div class="line">
            @for (a of axes; track a) {
              <span class="axis">{{ a.toUpperCase() }}</span>
              <button type="button" class="btn btn-sm" [attr.data-testid]="'model3d-move-' + a + '-minus'" (click)="move(a, -1)">−</button>
              <button type="button" class="btn btn-sm" [attr.data-testid]="'model3d-move-' + a + '-plus'" (click)="move(a, 1)">+</button>
            }
          </div>
        }
        @case ('rotate') {
          <div class="line">
            <span class="name">{{ i18n.t('model3d.ops.rotateStep') }}</span>
            <input type="number" class="num" min="0.1" step="1" data-testid="model3d-rotate-step" [value]="scene.rotateStepDeg()" (change)="setRotateStep($event)" />
            <span>°</span>
          </div>
          <div class="line">
            @for (a of axes; track a) {
              <span class="axis">{{ a.toUpperCase() }}</span>
              <button type="button" class="btn btn-sm" [attr.data-testid]="'model3d-rotate-' + a + '-minus'" (click)="rotate(a, -1)">−</button>
              <button type="button" class="btn btn-sm" [attr.data-testid]="'model3d-rotate-' + a + '-plus'" (click)="rotate(a, 1)">+</button>
            }
          </div>
        }
        @case ('scale') {
          <label class="line"><input type="checkbox" [checked]="ui.scaleLocked()" (change)="ui.scaleLocked.set($any($event.target).checked)" />{{ i18n.t('model3d.ops.scaleLock') }}</label>
          <div class="line">
            @for (a of axes; track a) {
              <span class="axis">{{ a.toUpperCase() }}</span>
              <input type="number" class="num" step="0.1" [attr.data-testid]="'model3d-scale-' + a" [value]="scaleText(a)" (change)="setScale(a, $event)" />
            }
          </div>
          <div class="line">
            @for (f of scaleFactors; track f) {
              <button type="button" class="btn btn-sm" (click)="multiplyScale(1 / f)">÷{{ f }}</button>
              <button type="button" class="btn btn-sm" (click)="multiplyScale(f)">×{{ f }}</button>
            }
          </div>
        }
        @case ('relocate') {
          <div class="line">
            <span class="name">{{ i18n.t('model3d.ops.limit') }}</span>
            @for (l of limits; track l) {
              <label><input type="radio" name="sv-reloc-limit" [checked]="ui.relocation().limit === l" (change)="patchRelocation({ limit: l })" />{{ i18n.t('model3d.ops.limitValue.' + l) }}</label>
            }
          </div>
          <label class="line">
            <span class="name">{{ i18n.t('model3d.ops.pivot') }}</span>
            <select (change)="patchRelocation({ pivot: $any($event.target).value })">
              @for (p of pivots; track p) {
                <option [value]="p" [selected]="ui.relocation().pivot === p">{{ i18n.t('model3d.ops.pivotValue.' + pivotKey(p)) }}</option>
              }
            </select>
          </label>
          <label class="line"><input type="checkbox" [checked]="ui.relocation().levelHorizontal" (change)="patchRelocation({ levelHorizontal: $any($event.target).checked })" />{{ i18n.t('model3d.ops.level') }}</label>
          <label class="line"><input type="checkbox" [disabled]="ui.relocation().limit !== 'horizontal'" [checked]="ui.relocation().alignToFace" (change)="patchRelocation({ alignToFace: $any($event.target).checked })" />{{ i18n.t('model3d.ops.alignToFace') }}</label>
          <p class="guide">{{ i18n.t('model3d.ops.relocateGuide') }}</p>
        }
        @case ('deform') {
          <p class="guide">{{ i18n.t('model3d.ops.deformUnsupported') }}</p>
        }
      }
      <div class="line">
        <button type="button" class="btn btn-sm" data-testid="model3d-baseline-set" (click)="setBaseline()">{{ i18n.t('model3d.ops.baselineSet') }}</button>
        <button type="button" class="btn btn-sm" data-testid="model3d-baseline-reset" [disabled]="baseline() === null" (click)="resetBaseline()">{{ i18n.t('model3d.ops.baselineReset') }}</button>
        @if (displacement(); as d) {
          <span class="muted">{{ i18n.t('model3d.ops.displacement', { meters: d }) }}</span>
        }
      </div>
    </fieldset>
    <div class="line">
      <button type="button" class="btn btn-sm" [class.on]="r.edges" data-testid="model3d-look-edges" (click)="scene.setLook(r.id, { edges: !r.edges })">{{ i18n.t('model3d.ops.edges') }}</button>
      <button type="button" class="btn btn-sm" [class.on]="r.transparent" data-testid="model3d-look-transparent" (click)="scene.setLook(r.id, { transparent: !r.transparent })">{{ i18n.t('model3d.ops.transparent') }}</button>
      <button type="button" class="btn btn-sm" [class.on]="r.boundingBox" data-testid="model3d-look-bbox" (click)="scene.setLook(r.id, { boundingBox: !r.boundingBox })">{{ i18n.t('model3d.ops.boundingBox') }}</button>
      @if (r.dirty && writable()) {
        <span class="spacer"></span>
        <button type="button" class="btn btn-sm" data-testid="model3d-ops-cancel" [disabled]="!busy.canWrite()" (click)="cancel()">{{ i18n.t('model3d.ops.cancel') }}</button>
        <button type="button" class="btn btn-sm btn-primary" data-testid="model3d-ops-save" [disabled]="!busy.canWrite() || catalog.saving()" (click)="save()">{{ i18n.t('model3d.ops.save') }}</button>
      }
    </div>
  `,
  styles: `
    :host { display: block; padding: 6px 8px; font-size: 12px; border-top: 1px solid var(--border); background: var(--panel-bg); }
    .head { display: flex; align-items: center; gap: 4px; margin-bottom: 6px; }
    .title { flex: 1; min-width: 0; overflow: hidden; font-weight: 600; white-space: nowrap; text-overflow: ellipsis; cursor: default; }
    .modes { display: flex; gap: 4px; margin-bottom: 6px; }
    .modes .btn { flex: 1; }
    fieldset { margin: 0; padding: 0; border: none; min-width: 0; }
    .line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-bottom: 6px; }
    .name { color: var(--muted); }
    .axis { margin-left: 4px; font-weight: 600; }
    .num { width: 64px; padding: 2px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    select { padding: 2px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .on { color: var(--accent); border-color: var(--accent); }
    .guide, .muted { margin: 0; color: var(--muted); }
    .spacer { flex: 1; }
  `,
})
export class Model3dOpsPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly scene = inject(Model3dSceneService);
  protected readonly catalog = inject(PlacementCatalogService);
  protected readonly busy = inject(Model3dBusyService);
  protected readonly ui = inject(Model3dUiState);
  readonly #storage = inject(Model3dStorageService);
  readonly #settings = inject(SettingsService);
  readonly #confirm = inject(ConfirmRequests);
  readonly row = input.required<SceneRow>();

  protected readonly modes = MODES;
  protected readonly axes = AXES;
  protected readonly movePresets = MOVE_PRESETS_MM;
  protected readonly scaleFactors = SCALE_FACTORS;
  protected readonly pivots = PIVOTS;
  protected readonly limits: readonly RelocationAxisLimit[] = ['vertical', 'horizontal'];

  protected readonly writable = computed(() => (this.#storage.status()?.placementsWritable ?? false) && this.row().writable);
  protected readonly movable = computed(() => isUrdfMovableModel(attrMap(this.row())));
  /** 変形が効かない(表示中でロックを外したモデルだけ効く。REQ-107)。 */
  protected readonly blocked = computed(() => transformBlocked(this.row(), this.busy.targets()));
  protected readonly blockedReason = computed(() => {
    const r = this.row();
    if (!r.visible) return this.i18n.t('model3d.ops.blockedHidden');
    if (r.locked) return this.i18n.t('model3d.ops.blockedLocked');
    return this.i18n.t('model3d.ops.blockedOther');
  });
  protected readonly baseline = computed(() => {
    const r = this.row();
    const v = BASELINE_ATTRIBUTE_KEYS.map((k) => Number(attributeOf(r.working, k)));
    return v.every((n) => Number.isFinite(n)) && attributeOf(r.working, 'refLocX') !== undefined ? v : null;
  });
  protected readonly displacement = computed(() => {
    const b = this.baseline();
    if (b === null) return null;
    const p = this.row().working.position;
    return Math.hypot(p.x - b[0]!, p.y - b[1]!, p.z - b[2]!).toFixed(3);
  });

  protected presetLabel(mm: number): string {
    return mm >= 10 ? `${mm / 10} cm` : `${mm} mm`;
  }

  protected pivotKey(p: RelocationPivot): string {
    return p.replace('-', '');
  }

  protected scaleText(axis: Axis): string {
    return formatScaleText(transformOf(this.row().working).scale[axis]);
  }

  protected patchRelocation(patch: Partial<RelocationSettings>): void {
    this.ui.relocation.update((r) => ({ ...r, ...patch, alignToFace: (patch.limit ?? r.limit) === 'horizontal' && (patch.alignToFace ?? r.alignToFace) }));
  }

  protected setMoveStep(e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v) && v > 0) this.scene.moveStepMm.set(v);
    else (e.target as HTMLInputElement).value = `${this.scene.moveStepMm()}`;
  }

  protected setRotateStep(e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v) && v > 0) this.scene.rotateStepDeg.set(v);
    else (e.target as HTMLInputElement).value = `${this.scene.rotateStepDeg()}`;
  }

  /** 変形の対象: 同時変形が ON ならアンロック中の全モデル、OFF なら選んでいる 1 件(機能設計 §13.10.2)。 */
  #targets(): SceneRow[] {
    const busy = this.busy.targets();
    const r = this.row();
    if (transformBlocked(r, busy)) return [];
    if (!this.#settings.settings().model3d.simultaneous) return [r];
    return [r, ...this.scene.rows().filter((x) => x.id !== r.id && !transformBlocked(x, busy))];
  }

  protected move(axis: Axis, sign: 1 | -1): void {
    const targets = this.#targets();
    if (targets.length === 0) return;
    const ref = transformOf(targets[0]!.working);
    const d = UNIT[axis].clone().multiplyScalar((sign * this.scene.moveStepMm()) / 1000);
    if (this.scene.space() === 'object') d.applyQuaternion(new Quaternion(ref.quaternion.x, ref.quaternion.y, ref.quaternion.z, ref.quaternion.w));
    this.scene.commit(
      targets.map((t): SceneCommit => {
        const p = t.working.position;
        return { id: t.id, transform: { position: { x: p.x + d.x, y: p.y + d.y, z: p.z + d.z } } };
      }),
    );
  }

  protected rotate(axis: Axis, sign: 1 | -1): void {
    const targets = this.#targets();
    if (targets.length === 0) return;
    const ref = transformOf(targets[0]!.working);
    const refQ = new Quaternion(ref.quaternion.x, ref.quaternion.y, ref.quaternion.z, ref.quaternion.w);
    const angle = (sign * this.scene.rotateStepDeg() * Math.PI) / 180;
    // サイト座標の回転に直して、参照の位置を中心に全部を回す。
    const local = new Quaternion().setFromAxisAngle(UNIT[axis], angle);
    const world = this.scene.space() === 'object' ? refQ.clone().multiply(local).multiply(refQ.clone().invert()) : local;
    const center = new Vector3(ref.position.x, ref.position.y, ref.position.z);
    this.scene.commit(
      targets.map((t): SceneCommit => {
        const tr = transformOf(t.working);
        const q = world.clone().multiply(new Quaternion(tr.quaternion.x, tr.quaternion.y, tr.quaternion.z, tr.quaternion.w)).normalize();
        const p = new Vector3(tr.position.x, tr.position.y, tr.position.z).sub(center).applyQuaternion(world).add(center);
        return { id: t.id, transform: { position: { x: p.x, y: p.y, z: p.z }, quaternion: { x: q.x, y: q.y, z: q.z, w: q.w } } };
      }),
    );
  }

  /** 受け付けない値は直前の値へ戻す。比の固定なら 3 軸を同じ比で変える。 */
  protected setScale(axis: Axis, e: Event): void {
    const el = e.target as HTMLInputElement;
    const v = Number(el.value);
    const r = this.row();
    const s = transformOf(r.working).scale;
    if (!Number.isFinite(v) || v <= 0 || transformBlocked(r, this.busy.targets())) {
      el.value = formatScaleText(s[axis]);
      return;
    }
    const ratio = v / s[axis];
    const next = this.ui.scaleLocked() ? { x: s.x * ratio, y: s.y * ratio, z: s.z * ratio } : { ...s, [axis]: v };
    this.scene.commit([{ id: r.id, transform: { scale: next } }]);
  }

  protected multiplyScale(factor: number): void {
    const r = this.row();
    if (transformBlocked(r, this.busy.targets())) return;
    const s = transformOf(r.working).scale;
    this.scene.commit([{ id: r.id, transform: { scale: { x: s.x * factor, y: s.y * factor, z: s.z * factor } } }]);
  }

  /** 基準設定: 今の位置・姿勢・スケールを ref* の属性に書く(MM と同じ名前)。 */
  protected setBaseline(): void {
    const r = this.row();
    const t = transformOf(r.working);
    const attrs = Object.fromEntries(baselineAttributesOf(t).map((a) => [a.name, a.value]));
    this.scene.commit([{ id: r.id, attributes: attrs }]);
  }

  /** 基準に戻す: ref* の値へ変形を戻す。 */
  protected resetBaseline(): void {
    const b = this.baseline();
    if (b === null) return;
    const [lx, ly, lz, rx, ry, rz, rw, sx, sy, sz] = b as [number, number, number, number, number, number, number, number, number, number];
    this.scene.commit([{ id: this.row().id, transform: { position: { x: lx, y: ly, z: lz }, quaternion: { x: rx, y: ry, z: rz, w: rw }, scale: { x: sx, y: sy, z: sz } } }]);
  }

  protected save(): void {
    void this.catalog.save([this.row().id]);
  }

  protected async cancel(): Promise<void> {
    const r = this.row();
    const ok = await this.#confirm.ask({ title: this.i18n.t('model3d.confirm.cancelTitle'), body: this.i18n.t('model3d.confirm.cancelBody', { title: r.working.title }), confirmLabel: this.i18n.t('model3d.confirm.cancelConfirm') });
    if (ok) await this.catalog.cancel(r.id);
  }
}
