// レンダラの構成。サービスは Angular に依らないクラスにして、ここで依存を渡して作る(試験でクラスを直接作るため)。
import { inject, provideAppInitializer, provideZonelessChangeDetection, type ApplicationConfig } from '@angular/core';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import type { SiteVantageBridge } from '../shared/bridge-api.ts';
import { BridgeService, getBridge } from './services/bridge.service.ts';
import { AppTranslocoLoader, I18nService, resolveLanguage } from './services/i18n.service.ts';
import { InstanceService } from './services/instance.service.ts';
import { LibraryCatalogService } from './services/library-catalog.service.ts';
import { ModelLoadService } from './services/model-load.service.ts';
import { Model3dBusyService } from './services/model3d-busy.service.ts';
import { Model3dSceneService } from './services/model3d-scene.service.ts';
import { Model3dStorageService } from './services/model3d-storage.service.ts';
import { NodeDecoderService, decoderPoolSize } from './services/node-decoder.service.ts';
import { APP_TARGET_PREFIX, NoticeService } from './services/notice.service.ts';
import { SettingsService } from './services/settings.service.ts';
import { SiteService } from './services/site.service.ts';
import { ThemeService } from './services/theme.service.ts';
import { PlacementCatalogService } from './services/placement-catalog.service.ts';
import { UnsavedGuardService } from './services/unsaved-guard.service.ts';
import { Model3dBuilder, Model3dLayerAdapter } from './app/viewport.ts';
import { ModelLoader } from './view/model3d/model-loader.ts';
import type { Object3D } from 'three';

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
    // 3D モデル(詳細設計 §14.8.1)。層は 3D 表示ができてから Model3dLayerAdapter へ付く。
    { provide: Model3dBusyService, useFactory: () => new Model3dBusyService() },
    { provide: Model3dSceneService, useFactory: () => new Model3dSceneService() },
    { provide: ModelLoader, useFactory: () => new ModelLoader() },
    {
      provide: Model3dStorageService,
      useFactory: () => new Model3dStorageService({ bridge: inject(BridgeService).api, busy: inject(Model3dBusyService), notices: inject(NoticeService) }),
    },
    { provide: Model3dBuilder, useFactory: () => new Model3dBuilder(inject(ModelLoader)) },
    { provide: Model3dLayerAdapter, useFactory: () => new Model3dLayerAdapter(inject(Model3dSceneService)) },
    {
      provide: ModelLoadService,
      useFactory: () =>
        new ModelLoadService<Object3D>({
          storage: inject(Model3dStorageService),
          scene: inject(Model3dSceneService),
          busy: inject(Model3dBusyService),
          builder: inject(Model3dBuilder),
          layer: inject(Model3dLayerAdapter),
          log: (message) => console.warn(message),
        }),
    },
    {
      provide: PlacementCatalogService,
      useFactory: () =>
        new PlacementCatalogService<Object3D>({
          storage: inject(Model3dStorageService),
          scene: inject(Model3dSceneService),
          busy: inject(Model3dBusyService),
          notices: inject(NoticeService),
          loader: inject(ModelLoadService) as ModelLoadService<Object3D>,
        }),
    },
    {
      provide: LibraryCatalogService,
      useFactory: () => new LibraryCatalogService({ storage: inject(Model3dStorageService), busy: inject(Model3dBusyService), notices: inject(NoticeService) }),
    },
    {
      provide: UnsavedGuardService,
      useFactory: () =>
        new UnsavedGuardService({
          scene: inject(Model3dSceneService),
          busy: inject(Model3dBusyService),
          catalog: inject(PlacementCatalogService),
          bridge: inject(BridgeService).api,
        }),
    },
    provideAppInitializer(async () => {
      const settings = inject(SettingsService);
      const i18n = inject(I18nService);
      const theme = inject(ThemeService);
      const instances = inject(InstanceService);
      const notices = inject(NoticeService);
      const site = inject(SiteService);
      // 未保存の確認と終了の確認をつなぐ(詳細設計 §14.8.3・§14.8.4)。
      inject(UnsavedGuardService).attach(site, instances);
      const storage = inject(Model3dStorageService);
      await settings.load();
      await i18n.setLanguage(resolveLanguage(settings.settings().language, settings.osLanguage()));
      theme.apply();
      if (settings.loadFailed()) notices.report(`${APP_TARGET_PREFIX}settings`, 'settingsReset');
      await instances.load();
      void storage.refreshStatus();
    }),
  ],
};
