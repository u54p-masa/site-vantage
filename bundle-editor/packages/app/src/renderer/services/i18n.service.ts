// 文言を引く(詳細設計 §3.11)。transloco で app:// の同じオリジンから辞書を読み、言語は ja に固定する。
// 差し込みは CLI の辞書と同じ {name} の形。
import { Injectable, inject } from '@angular/core';
import { TranslocoService, type Translation, type TranslocoLoader } from '@jsverse/transloco';

/** 辞書の読み手(同じオリジンの i18n/<lang>.json)。 */
@Injectable({ providedIn: 'root' })
export class AppTranslocoLoader implements TranslocoLoader {
  async getTranslation(lang: string): Promise<Translation> {
    const response = await fetch(`i18n/${lang}.json`);
    if (!response.ok) throw new Error(`辞書を読めない: ${lang}`);
    return (await response.json()) as Translation;
  }
}

export function interpolate(text: string, params: Readonly<Record<string, unknown>> = {}): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly #transloco = inject(TranslocoService);

  t(key: string, params: Readonly<Record<string, unknown>> = {}): string {
    const raw = this.#transloco.translate<string>(key);
    return interpolate(typeof raw === 'string' ? raw : key, params);
  }
}
