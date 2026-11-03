// レンダラの構成。サービスは Angular に依らないクラスにして、ここで依存を渡して作る(試験でクラスを直接作るため)。
import { effect, inject, provideAppInitializer, provideZonelessChangeDetection, untracked, type ApplicationConfig } from '@angular/core';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import type { SiteVantageBridge } from '../shared/bridge-api.ts';
import { formatDate } from './app/volume-panel.ts';
import { BridgeService, getBridge } from './services/bridge.service.ts';
import { CropService } from './services/crop.service.ts';
import { DollhouseService } from './services/dollhouse.service.ts';
import { CacheService } from './services/cache.service.ts';
import { AppTranslocoLoader, I18nService, resolveLanguage } from './services/i18n.service.ts';
import { InstanceService } from './services/instance.service.ts';
import { MeasureService } from './services/measure.service.ts';
import { LibraryCatalogService } from './services/library-catalog.service.ts';
import { ModelLoadService } from './services/model-load.service.ts';
import { Model3dBusyService } from './services/model3d-busy.service.ts';
import { Model3dSceneService } from './services/model3d-scene.service.ts';
import { Model3dStorageService } from './services/model3d-storage.service.ts';
import { NodeDecoderService, decoderPoolSize } from './services/node-decoder.service.ts';
import { APP_TARGET_PREFIX, NoticeService } from './services/notice.service.ts';
import { PoiService } from './services/poi.service.ts';
import { SettingsService } from './services/settings.service.ts';
import { SiteService } from './services/site.service.ts';
import { ThemeService } from './services/theme.service.ts';
import { VolumeService, type VolumeWorkerPort } from './services/volume.service.ts';
import { decodePoiIcon, releasePoiIcon } from './view/poi-icon-image.ts';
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
    { provide: CacheService, useFactory: () => new CacheService(inject(BridgeService).api, inject(NoticeService)) },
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
        const instances = inject(InstanceService);
        instances.setSelectionListener((selected) => site.selectionChanged(selected));
        instances.setConnectivityListener((event) => site.connectivityChanged(event));
        const poi = inject(PoiService);
        site.setSiteListener((handle) => poi.setSite(handle));
        return site;
      },
    },
    {
      provide: CropService,
      useFactory: () => {
        const site = inject(SiteService);
        const instances = inject(InstanceService);
        const crop = new CropService({ settings: inject(SettingsService), notices: inject(NoticeService), bounds: () => site.bounds() });
        // サイトの切り替えへの追従(詳細設計 §10.8)。選択中のインスタンスとサイトの組だけを見る。
        effect(() => {
          const instanceId = instances.selectedId();
          const opened = site.selectedSite();
          untracked(() => crop.follow(instanceId === null || opened === null ? null : { instanceId, siteId: opened.id }));
        });
        return crop;
      },
    },
    {
      provide: DollhouseService,
      useFactory: () => {
        const site = inject(SiteService);
        const instances = inject(InstanceService);
        const dollhouse = new DollhouseService({ settings: inject(SettingsService), notices: inject(NoticeService), bridge: inject(BridgeService).api, bounds: () => site.bounds() });
        // サイトの切り替えへの追従と、開いたサイトの階の読み込み(詳細設計 §12.7.1)。
        effect(() => {
          const instanceId = instances.selectedId();
          const opened = site.selectedSite();
          untracked(() => dollhouse.follow(instanceId === null || opened === null ? null : { instanceId, siteId: opened.id }));
        });
        effect(() => {
          const handle = site.openHandle();
          untracked(() => dollhouse.handleChanged(handle));
        });
        return dollhouse;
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
          site: { get handle() { return site.handle; }, nodeLoader: site.nodeLoader, volumeSources: () => site.volumeSources(), volumeReady: () => site.volumeReady(), bounds: () => site.bounds(), readNodeBytes: (d, n, p, s) => site.readNodeBytes(d, n, p, s), setSiteListener: (l) => site.setVolumeSiteListener(l) },
          decode: (input, signal) => decoder.decode(input, signal),
          createWorker: (): VolumeWorkerPort => new Worker(new URL('./volume/volume.worker.ts', import.meta.url), { type: 'module' }),
          now: () => new Date(),
          defaultName: (at) => i18n.t('volume.saveDefault', { date: formatDate(at) }),
        });
      },
    },
    {
      provide: MeasureService,
      useFactory: () => {
        const i18n = inject(I18nService);
        const measure = new MeasureService({ bridge: inject(BridgeService).api, notices: inject(NoticeService), kindName: (kind) => i18n.t(`measure.kind.${kind}`) });
        inject(SiteService).setHandleListener((handle) => void measure.siteChanged(handle));
        return measure;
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
      const cache = inject(CacheService);
      inject(CropService);
      inject(DollhouseService);
      inject(VolumeService);
      inject(MeasureService);
      const site = inject(SiteService);
      // 未保存の確認と終了の確認をつなぐ(詳細設計 §14.8.3・§14.8.4)。
      inject(UnsavedGuardService).attach(site, instances);
      const storage = inject(Model3dStorageService);
      await settings.load();
      await i18n.setLanguage(resolveLanguage(settings.settings().language, settings.osLanguage()));
      theme.apply();
      if (settings.loadFailed()) notices.report(`${APP_TARGET_PREFIX}settings`, 'settingsReset');
      await instances.load();
      await cache.load();
      void storage.refreshStatus();
    }),
  ],
};
