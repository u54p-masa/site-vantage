// パノラマの画質調整の状態(詳細設計 §68.8、機能設計 §68.4)。mmview2 の PanoAdjustService の「操作」と「状態」の部分の写しで、
// モード・つまみの値(意図)・当たっているプリセットは設定(settings.json の panoAdjust。アプリ全体で 1 組)に覚え、「調整前を見る」と知らせはこの中だけに持つ。
// 写真の球(プライマリの PanoViewController と副ペインの Pane3d の PanoSphere)は state を読んで当てる。プリセットの解析はプライマリの今の写真で行う(setAnalyzer)。
// IVION の素材への差し込み・自己点検・再試行と見張り・利用者ごとのブラウザへの保存は移さない(機能設計 §68.6)。
import { computed, signal } from '@angular/core';
import { DEFAULT_PANO_ADJUST, NEUTRAL, isNeutralValues, type PanoAdjustPatch, type PanoAdjustSettings, type PanoAdjustSliderKey, type PresetKind } from '../../shared/pano-adjust.ts';
import { presetValues, type PanoStats } from '../view/pano-adjust-math.ts';
import type { PanoAdjustState } from '../view/pano-sphere.ts';
import type { SettingsService } from './settings.service.ts';

/** 直近の操作の結果の知らせ(辞書キーの末尾。panoAdjust.message.<値>)。 */
export type PanoAdjustMessage = 'analysisFailed';

export interface PanoAdjustServiceDeps {
  readonly settings: Pick<SettingsService, 'settings' | 'patch'>;
}

export class PanoAdjustService {
  readonly #deps: PanoAdjustServiceDeps;
  #analyzer: (() => PanoStats | null) | null = null;
  /** 設定の panoAdjust(前の版の写しで欠けていれば既定)。 */
  readonly saved = computed<PanoAdjustSettings>(() => this.#deps.settings.settings().panoAdjust ?? DEFAULT_PANO_ADJUST);
  /** 画質調整のモード。切りの間は何も効かせない。 */
  readonly modeOn = computed(() => this.saved().enabled);
  /** つまみの値(意図)。 */
  readonly values = computed(() => this.saved().values);
  /** いま当たっているプリセット。つまみを手で動かすか、リセットで消える。 */
  readonly activePreset = computed(() => this.saved().preset);
  /** すべての値が既定値か。 */
  readonly isNeutral = computed(() => isNeutralValues(this.values()));
  /** 「調整前を見る」を押している間だけ真。無調整で描く。 */
  readonly previewNeutral = signal(false);
  /** 直近の操作の結果の知らせ(プリセットの解析に失敗した等)。 */
  readonly message = signal<PanoAdjustMessage | null>(null);
  /** 写真の球へ渡す状態(モードが入で、調整前を見るを押しておらず、値が無調整でないときだけ on)。 */
  readonly state = computed<PanoAdjustState>(() => ({ on: this.modeOn() && !this.previewNeutral() && !this.isNeutral(), values: this.values() }));

  constructor(deps: PanoAdjustServiceDeps) {
    this.#deps = deps;
  }

  /** プリセットの解析に使う、プライマリの今の写真の統計の取り方(Viewport が置く)。外す関数を返す。 */
  setAnalyzer(analyze: () => PanoStats | null): () => void {
    this.#analyzer = analyze;
    return () => {
      if (this.#analyzer === analyze) this.#analyzer = null;
    };
  }

  /** モードを切り替える(切りにした瞬間に無調整で描く)。 */
  setMode(on: boolean): void {
    this.message.set(null);
    this.#patch({ enabled: on });
  }

  /** つまみ 1 本の値を入れて覚える(手で動かしたらプリセットの表示を消す)。 */
  setValue(key: PanoAdjustSliderKey, value: number): void {
    this.#patch({ values: { [key]: value }, preset: null });
  }

  /** すべての値を既定値に戻す(モードはそのまま)。 */
  reset(): void {
    this.#patch({ values: { ...NEUTRAL }, preset: null });
  }

  /** 今の写真を解析してその写真に合う値を入れる。解析できなければ何も変えずに偽を返し、「解析できませんでした」を知らせる。 */
  applyPreset(kind: PresetKind): boolean {
    let stats: PanoStats | null = null;
    try {
      stats = this.#analyzer?.() ?? null;
    } catch {
      stats = null;
    }
    if (stats === null) {
      this.message.set('analysisFailed');
      return false;
    }
    this.message.set(null);
    this.#patch({ values: presetValues(kind, stats), preset: kind });
    return true;
  }

  /** 「調整前を見る」を押し始めた / 離した。 */
  setPreviewNeutral(on: boolean): void {
    if (this.previewNeutral() !== on) this.previewNeutral.set(on);
  }

  #patch(patch: PanoAdjustPatch): void {
    void this.#deps.settings.patch({ panoAdjust: patch });
  }
}
