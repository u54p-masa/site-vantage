// レンダラの構成。サービスは Angular に依らないクラスにして、ここで依存を渡して作る(試験でクラスを直接作るため)。
import { inject, provideAppInitializer, provideZonelessChangeDetection, type ApplicationConfig } from '@angular/core';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import type { SiteVantageBridge } from '../shared/bridge-api.ts';
import { BridgeService, getBridge } from './services/bridge.service.ts';
import { AppTranslocoLoader, I18nService, resolveLanguage } from './services/i18n.service.ts';
import { InstanceService } from './services/instance.service.ts';
import { NodeDecoderService, decoderPoolSize } from './services/node-decoder.service.ts';
import { APP_TARGET_PREFIX, NoticeService } from './services/notice.service.ts';
import { PoiService } from './services/poi.service.ts';
import { SettingsService } from './services/settings.service.ts';
import { SiteService } from './services/site.service.ts';
import { ThemeService } from './services/theme.service.ts';
import { decodePoiIcon, releasePoiIcon } from './view/poi-icon-image.ts';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideTransloco({
      config: { availableLangs: ['ja', 'en'], defaultLang: 'ja', fallbackLang: 'ja', reRenderOnLangChange: false, prodMode: true },
      loader: AppTranslocoLoader,
    }),
    { provide: BridgeService, useFactory: () => new BridgeService(getBridge(window as unknown as { siteVantage?: SiteVantageBridge })) },
    { provide: NoticeService, useFactory: () => new NoticeService() },
    {
      provide: I18nService,
      useFactory: () => new I18nService(inject(TranslocoService), (lang) => document.documentElement.setAttribute('lang', lang)),
    },
    { provide: SettingsService, useFactory: () => new SettingsService(inject(BridgeService).api) },
    {
      provide: ThemeService,
      useFactory: () =>
        new ThemeService({
          settings: inject(SettingsService),
          classList: document.documentElement.classList,
          media: window.matchMedia('(prefers-color-scheme: dark)'),
          readToken: (name) => getComputedStyle(document.documentElement).getPropertyValue(name),
        }),
    },
    { provide: InstanceService, useFactory: () => new InstanceService(inject(BridgeService).api) },
    {
      provide: NodeDecoderService,
      useFactory: () =>
        new NodeDecoderService(() => new Worker(new URL('./view/node-decoder.worker.ts', import.meta.url), { type: 'module' }), decoderPoolSize(navigator.hardwareConcurrency || 2)),
    },
    {
      provide: PoiService,
      useFactory: () => {
        const i18n = inject(I18nService);
        return new PoiService({
          bridge: inject(BridgeService).api,
          notices: inject(NoticeService),
          language: () => i18n.language(),
          untitled: () => i18n.t('pois.untitled'),
          decodeIcon: (icon) => decodePoiIcon(icon),
          releaseIcon: (image) => releasePoiIcon(image),
          // 不活性な文書(スクリプトを動かさず、画像も取りに行かない。詳細設計 §9.4.3)。
          parseHtml: (html) => new DOMParser().parseFromString(html, 'text/html').body,
        });
      },
    },
    {
      provide: SiteService,
      useFactory: () => {
        const decoder = inject(NodeDecoderService);
        const site = new SiteService({
          bridge: inject(BridgeService),
          notices: inject(NoticeService),
          decode: (input, signal, onStart) => decoder.decode(input, signal, onStart),
          parseHierarchy: (bytes, rootName, visibility, signal) => decoder.parseHierarchy(bytes, rootName, visibility, signal),
          clearDecoders: () => decoder.clearQueue(),
        });
        inject(InstanceService).setSelectionListener((selected) => site.selectionChanged(selected));
        const poi = inject(PoiService);
        site.setSiteListener((handle) => poi.setSite(handle));
        return site;
      },
    },
    provideAppInitializer(async () => {
      const settings = inject(SettingsService);
      const i18n = inject(I18nService);
      const theme = inject(ThemeService);
      const instances = inject(InstanceService);
      const notices = inject(NoticeService);
      inject(SiteService);
      await settings.load();
      await i18n.setLanguage(resolveLanguage(settings.settings().language, settings.osLanguage()));
      theme.apply();
      if (settings.loadFailed()) notices.report(`${APP_TARGET_PREFIX}settings`, 'settingsReset');
      await instances.load();
    }),
  ],
};
