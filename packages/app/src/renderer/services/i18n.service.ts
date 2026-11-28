// 文言を引く(詳細設計 §1.4)。transloco で app:// の同じオリジンから辞書を読み、ja / en を切り替える。差し込みは {name} の形。
// t は言語の signal を読むので、OnPush のテンプレートも切り替えで描き直される。
import { Injectable, signal } from '@angular/core';
import type { Translation, TranslocoLoader, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { Language } from '../../shared/bridge-api.ts';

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

/** 使う言語: 保存した値、無ければ OS の言語(メインが ja か en に決める)。 */
export function resolveLanguage(saved: Language | null, osLanguage: Language): Language {
  return saved ?? osLanguage;
}

export class I18nService {
  readonly #transloco: Pick<TranslocoService, 'translate' | 'setActiveLang' | 'load'>;
  readonly #setDocumentLang: (lang: Language) => void;
  readonly language = signal<Language>('ja');

  constructor(transloco: Pick<TranslocoService, 'translate' | 'setActiveLang' | 'load'>, setDocumentLang: (lang: Language) => void) {
    this.#transloco = transloco;
    this.#setDocumentLang = setDocumentLang;
  }

  /** 辞書を読んでから切り替える(読めない間は前の言語のまま)。 */
  async setLanguage(lang: Language): Promise<void> {
    await firstValueFrom(this.#transloco.load(lang));
    this.#transloco.setActiveLang(lang);
    this.#setDocumentLang(lang);
    this.language.set(lang);
  }

  t(key: string, params: Readonly<Record<string, unknown>> = {}): string {
    this.language();
    const raw = this.#transloco.translate<string>(key);
    return interpolate(typeof raw === 'string' ? raw : key, params);
  }
}
