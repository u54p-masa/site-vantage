// 設定の写しの signal と settings:update(詳細設計 §1.4)。メインが正で、応答を受けて揃える。
import { signal } from '@angular/core';
import { DEFAULT_SETTINGS, SETTINGS_LIMITS, type AppSettings, type Model3dSettings, type Model3dSettingsPatch, type SettingsPatch, type SettingsUpdated, type SiteVantageBridge } from '../../shared/bridge-api.ts';
import { lowerPaneBudgets } from '../../shared/center-layout.ts';
import { applyCropPatch, applyPaneCropPatch } from '../../shared/crop.ts';
import { lowerPointBudget } from '../../shared/pane-display.ts';
import { applyHideVolumePatch } from '../../shared/hide-volume.ts';
import { applyModelPhysicsPatch, applyPhysicsVoxelPatch } from '../../shared/model-physics.ts';
import { applyDollhousePatch } from '../../shared/dollhouse.ts';
import { applyPoiFilterPatch } from '../../shared/poi-filter.ts';
import { applyPanoAdjustPatch } from '../../shared/pano-adjust.ts';
import { applyPlateSettingsPatch } from '../../shared/plate-api.ts';
import type { Result, ResultError } from '../../shared/result.ts';

export function mergeSettings(base: AppSettings, patch: SettingsPatch): AppSettings {
  return {
    language: patch.language !== undefined ? patch.language : base.language,
    theme: patch.theme !== undefined ? patch.theme : base.theme,
    pointBudget: patch.pointBudget ?? base.pointBudget,
    pointSize: patch.pointSize ?? base.pointSize,
    pointSizeMode: patch.pointSizeMode ?? base.pointSizeMode,
    attenuatedPointSize: patch.attenuatedPointSize ?? base.attenuatedPointSize,
    background: patch.background ?? base.background,
    pointColorMode: patch.pointColorMode ?? base.pointColorMode,
    edl: patch.edl ?? base.edl,
    projection: patch.projection ?? base.projection,
    pointTransparency: patch.pointTransparency ?? base.pointTransparency,
    cloudQuality: { ...base.cloudQuality, ...patch.cloudQuality },
    markerOcclusion: patch.markerOcclusion ?? base.markerOcclusion,
    cropGizmo: patch.cropGizmo ?? base.cropGizmo,
    cloudOverlap: patch.cloudOverlap ?? base.cloudOverlap,
    cropMode: patch.cropMode ?? base.cropMode,
    cropFloor: patch.cropFloor ?? base.cropFloor,
    cropDepth: patch.cropDepth ?? base.cropDepth,
    measureDigits: patch.measureDigits ?? base.measureDigits,
    measureUnits: patch.measureUnits ?? base.measureUnits,
    measureCoords: patch.measureCoords ?? base.measureCoords,
    measureDisplay: patch.measureDisplay ?? base.measureDisplay,
    panels: {
      left: { ...base.panels.left, ...patch.panels?.left },
      right: { ...base.panels.right, ...patch.panels?.right },
      map: { ...base.panels.map, ...patch.panels?.map },
      model3d: { ...base.panels.model3d, ...patch.panels?.model3d },
      hideVolume: { ...base.panels.hideVolume, ...patch.panels?.hideVolume },
      viewOps: { ...base.panels.viewOps, ...patch.panels?.viewOps },
      viewPreset: { ...base.panels.viewPreset, ...patch.panels?.viewPreset },
      mask: { ...base.panels.mask, ...patch.panels?.mask },
    },
    // メインの SettingsStore.patch と同じ関数で当てる(詳細設計 §10.3.1)。
    crops: patch.crop === undefined ? base.crops : applyCropPatch(base.crops, patch.crop),
    paneCrops: patch.paneCrop === undefined ? base.paneCrops : applyPaneCropPatch(base.paneCrops, patch.paneCrop),
    hideVolumes: patch.hideVolume === undefined ? base.hideVolumes : applyHideVolumePatch(base.hideVolumes, patch.hideVolume),
    dollhouses: patch.dollhouse === undefined ? base.dollhouses : applyDollhousePatch(base.dollhouses, patch.dollhouse),
    poiFilters: patch.poiFilter === undefined ? base.poiFilters : applyPoiFilterPatch(base.poiFilters, patch.poiFilter),
    cacheLimits: { ...base.cacheLimits, ...patch.cacheLimits },
    model3d: mergeModel3d(base.model3d, patch.model3d),
    aiLabel: { ...base.aiLabel, ...patch.aiLabel },
    mesh: { ...base.mesh, ...patch.mesh },
    meshTiled: { ...base.meshTiled, ...patch.meshTiled },
    plates: patch.plates === undefined ? base.plates : applyPlateSettingsPatch(base.plates, patch.plates),
    bim: {
      wallThickness: patch.bim?.wallThickness ?? base.bim.wallThickness,
      slabThickness: patch.bim?.slabThickness ?? base.bim.slabThickness,
      objects: { ...base.bim.objects, ...patch.bim?.objects },
    },
    // 丸ごと置き換える(詳細設計 §58.4)。
    center: patch.center ?? base.center,
    // メインの SettingsStore.patch と同じ関数で当てる(詳細設計 §65.12.4)。
    modelPhysics: applyModelPhysicsPatch(base.modelPhysics, patch.modelPhysics),
    physicsVoxels: patch.physicsVoxel === undefined ? base.physicsVoxels : applyPhysicsVoxelPatch(base.physicsVoxels, patch.physicsVoxel),
    // メインの SettingsStore.patch と同じ関数で当てる(詳細設計 §68.3)。
    panoAdjust: applyPanoAdjustPatch(base.panoAdjust, patch.panoAdjust),
  };
}

/** 3D モデルの設定へ変更を重ねる(選択の枠は項目ごと)。 */
export function mergeModel3d(base: Model3dSettings, patch: Model3dSettingsPatch | undefined): Model3dSettings {
  if (patch === undefined) return base;
  return {
    autoPreview: patch.autoPreview ?? base.autoPreview,
    selectionBox: { ...base.selectionBox, ...patch.selectionBox },
    simultaneous: patch.simultaneous ?? base.simultaneous,
    libraryView: patch.libraryView ?? base.libraryView,
    gizmoMoveWithRotate: patch.gizmoMoveWithRotate ?? base.gizmoMoveWithRotate,
  };
}

/** 今の上限の 1 段下(無ければ null。値の正は pane-display.ts の lowerPointBudget)。 */
export const lowerBudget = lowerPointBudget;

export class SettingsService {
  readonly #bridge: Pick<SiteVantageBridge, 'settingsGet' | 'settingsUpdate'>;
  readonly settings = signal<AppSettings>(DEFAULT_SETTINGS);
  readonly osLanguage = signal<'ja' | 'en'>('en');
  readonly encryptionAvailable = signal(true);
  readonly loadFailed = signal(false);
  #confirmed: AppSettings = DEFAULT_SETTINGS;
  #inFlight = 0;

  constructor(bridge: Pick<SiteVantageBridge, 'settingsGet' | 'settingsUpdate'>) {
    this.#bridge = bridge;
  }

  /** 起動時に読む。読めなければ既定のまま。 */
  async load(): Promise<void> {
    const result = await this.#bridge.settingsGet();
    if (!result.ok) return;
    this.#confirmed = result.value.settings;
    this.settings.set(result.value.settings);
    this.osLanguage.set(result.value.osLanguage);
    this.encryptionAvailable.set(result.value.encryptionAvailable);
    this.loadFailed.set(result.value.loadFailed);
  }

  /** すぐ写しへ当てて保存する。応答が揃ったら写しをメインの値へ合わせる(拒まれたら確定した値へ戻す)。ファイルへ書けたかを返す。 */
  async patch(patch: SettingsPatch): Promise<boolean> {
    const result = await this.#apply(patch);
    return result.ok && result.value.saved;
  }

  /** patch と同じく当てて保存し、拒否の理由(cacheTooSmall など)を返す。成功なら null(キャッシュの上限の変更が使う)。 */
  async patchChecked(patch: SettingsPatch): Promise<ResultError | null> {
    const result = await this.#apply(patch);
    return result.ok ? null : result.error;
  }

  async #apply(patch: SettingsPatch): Promise<Result<SettingsUpdated>> {
    this.settings.update((s) => mergeSettings(s, patch));
    this.#inFlight++;
    const result = await this.#bridge.settingsUpdate(patch);
    this.#inFlight--;
    if (result.ok) this.#confirmed = result.value.settings;
    // 後の変更が控えている間は写しを巻き戻さない。
    if (this.#inFlight === 0) this.settings.set(this.#confirmed);
    return result;
  }

  /** 3D モデルの設定を変えた時点で、model3d の項目だけで保存する(詳細設計 §14.8.5。保存先の項目は送らない)。 */
  async setModel3d(patch: Model3dSettingsPatch): Promise<void> {
    await this.patch({ model3d: patch });
  }

  /**
   * 点の上限を 1 段下げて保存する(GPU のメモリ不足)。プライマリの上限と、3D 表示の副ペインごとの上限をそれぞれ 1 段下げ(下げられないものはそのまま)、
   * 表示クオリティをカスタムにする(詳細設計 §47.3。2026-11-07 に副ペインも対象にした)。どれも下げられなければ偽。
   */
  stepDownBudget(): boolean {
    const s = this.settings();
    const next = lowerBudget(s.pointBudget);
    const center = lowerPaneBudgets(s.center);
    if (next === null && center === s.center) return false;
    void this.patch({ ...(next === null ? {} : { pointBudget: next, cloudQuality: { preset: 'custom' } }), ...(center === s.center ? {} : { center }) });
    return true;
  }
}
