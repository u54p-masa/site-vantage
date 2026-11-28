// 開く前のビューに出す版の文言(詳細設計 §3.19・機能設計 §2.6)。メインが起動時に作った appInfo を 1 度だけ読む。
// 出自の記録があれば view.appBuild(v{version} · {commit} · {date})、無ければ view.appVersion(v{version})。
import { computed, signal } from '@angular/core';
import type { AppInfo, BundleEditorBridge } from '../../shared/bridge-api.ts';

export interface AppInfoServiceDeps {
  readonly bridge: Pick<BundleEditorBridge, 'appInfo'>;
  /** 文言を引く(I18nService.t)。 */
  readonly t: (key: string, params?: Readonly<Record<string, unknown>>) => string;
}

/** ISO 8601 の時刻を PC の地方時の YYYY-MM-DD にする。読めなければ null。 */
export function localDate(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 版の文言(commit は先頭 7 桁、日付は地方時。日付を読めない記録は版だけにする)。 */
export function appInfoText(info: AppInfo, t: AppInfoServiceDeps['t']): string {
  const date = info.build === null ? null : localDate(info.build.builtAt);
  if (info.build === null || date === null) return t('view.appVersion', { version: info.version });
  return t('view.appBuild', { version: info.version, commit: info.build.commit.slice(0, 7), date });
}

export class AppInfoService {
  readonly #deps: AppInfoServiceDeps;
  readonly info = signal<AppInfo | null>(null);
  /** 出す文言(読む前・読めなかったときは null で何も出さない)。 */
  readonly text = computed(() => {
    const info = this.info();
    return info === null ? null : appInfoText(info, this.#deps.t);
  });

  constructor(deps: AppInfoServiceDeps) {
    this.#deps = deps;
  }

  async load(): Promise<void> {
    try {
      this.info.set(await this.#deps.bridge.appInfo());
    } catch {
      // 読めなくても開く前のビューは出す(版の行を出さないだけ)。
    }
  }
}
