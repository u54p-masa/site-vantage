// 設定の写しの signal と settings:update(詳細設計 §1.4)。メインが正で、応答を受けて揃える。
import { signal } from '@angular/core';
import { DEFAULT_SETTINGS, SETTINGS_LIMITS, type AppSettings, type Model3dSettings, type Model3dSettingsPatch, type SettingsPatch, type SiteVantageBridge } from '../../shared/bridge-api.ts';

export function mergeSettings(base: AppSettings, patch: SettingsPatch): AppSettings {
  return {
    language: patch.language !== undefined ? patch.language : base.language,
    theme: patch.theme !== undefined ? patch.theme : base.theme,
    pointBudget: patch.pointBudget ?? base.pointBudget,
    pointSize: patch.pointSize ?? base.pointSize,
    panels: {
      left: { ...base.panels.left, ...patch.panels?.left },
      right: { ...base.panels.right, ...patch.panels?.right },
    },
    model3d: mergeModel3d(base.model3d, patch.model3d),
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
  };
}

/** 今の上限の 1 段下(無ければ null)。 */
export function lowerBudget(budget: number): number | null {
  const lower = SETTINGS_LIMITS.pointBudget.options.filter((b) => b < budget);
  return lower.length === 0 ? null : lower[lower.length - 1]!;
}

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

  /** すぐ写しへ当てて保存する。応答が揃ったら写しをメインの値へ合わせる(拒まれたら確定した値へ戻す)。 */
  async patch(patch: SettingsPatch): Promise<void> {
    this.settings.update((s) => mergeSettings(s, patch));
    this.#inFlight++;
    const result = await this.#bridge.settingsUpdate(patch);
    this.#inFlight--;
    if (result.ok) this.#confirmed = result.value;
    // 後の変更が控えている間は写しを巻き戻さない。
    if (this.#inFlight === 0) this.settings.set(this.#confirmed);
  }

  /** 3D モデルの設定を変えた時点で、model3d の項目だけで保存する(詳細設計 §14.8.5。保存先の項目は送らない)。 */
  setModel3d(patch: Model3dSettingsPatch): Promise<void> {
    return this.patch({ model3d: patch });
  }

  /** 点の上限を 1 段下げて保存する(GPU のメモリ不足)。下げられなければ偽。 */
  stepDownBudget(): boolean {
    const next = lowerBudget(this.settings().pointBudget);
    if (next === null) return false;
    void this.patch({ pointBudget: next });
    return true;
  }
}
