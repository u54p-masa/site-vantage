// レンダラの構成。サービスは Angular に依らないクラスにして、ここで依存を渡して作る(試験でクラスを直接作るため)。
import { inject, provideAppInitializer, provideZonelessChangeDetection, type ApplicationConfig } from '@angular/core';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import type { SiteVantageBridge } from '../shared/bridge-api.ts';
import { formatDate } from './app/volume-panel.ts';
import { BridgeService, getBridge } from './services/bridge.service.ts';
import { AppTranslocoLoader, I18nService, resolveLanguage } from './services/i18n.service.ts';
import { InstanceService } from './services/instance.service.ts';
import { NodeDecoderService, decoderPoolSize } from './services/node-decoder.service.ts';
import { APP_TARGET_PREFIX, NoticeService } from './services/notice.service.ts';
import { SettingsService } from './services/settings.service.ts';
import { SiteService } from './services/site.service.ts';
import { ThemeService } from './services/theme.service.ts';
import { VolumeService, type VolumeWorkerPort } from './services/volume.service.ts';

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
        return site;
      },
    },
    {
      provide: VolumeService,
      useFactory: () => {
        const decoder = inject(NodeDecoderService);
        const site = inject(SiteService);
        const i18n = inject(I18nService);
        return new VolumeService({
          api: inject(BridgeService).api,
          site: { get handle() { return site.handle; }, nodeLoader: site.nodeLoader, volumeSources: () => site.volumeSources(), volumeReady: () => site.volumeReady(), bounds: () => site.bounds(), readNodeBytes: (d, n, p, s) => site.readNodeBytes(d, n, p, s), setSiteListener: (l) => site.setSiteListener(l) },
          decode: (input, signal) => decoder.decode(input, signal),
          createWorker: (): VolumeWorkerPort => new Worker(new URL('./volume/volume.worker.ts', import.meta.url), { type: 'module' }),
          now: () => new Date(),
          defaultName: (at) => i18n.t('volume.saveDefault', { date: formatDate(at) }),
        });
      },
    },
    provideAppInitializer(async () => {
      const settings = inject(SettingsService);
      const i18n = inject(I18nService);
      const theme = inject(ThemeService);
      const instances = inject(InstanceService);
      const notices = inject(NoticeService);
      inject(SiteService);
      inject(VolumeService);
      await settings.load();
      await i18n.setLanguage(resolveLanguage(settings.settings().language, settings.osLanguage()));
      theme.apply();
      if (settings.loadFailed()) notices.report(`${APP_TARGET_PREFIX}settings`, 'settingsReset');
      await instances.load();
    }),
  ],
};
