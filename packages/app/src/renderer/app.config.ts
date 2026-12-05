// レンダラの構成。サービスは Angular に依らないクラスにして、ここで依存を渡して作る(試験でクラスを直接作るため)。
import { Injector, computed, effect, inject, provideAppInitializer, provideZonelessChangeDetection, untracked, type ApplicationConfig } from '@angular/core';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import type { SiteVantageBridge } from '../shared/bridge-api.ts';
import { formatDate } from './app/volume-panel.ts';
import { ConfirmRequests } from './app/confirm-dialog.ts';
import { AiRun } from './ai/ai-run.ts';
import { clearWorkFiles } from './ai/work-files.ts';
import { streamZip } from '../shared/label-codec.ts';
import { AiLabelService } from './services/ai-label.service.ts';
import { PlateRun } from './plates/plate-run.ts';
import { PlateService } from './services/plate.service.ts';
import { PlateRecordsService } from './services/plate-records.service.ts';
import { PlateGroupsService } from './services/plate-groups.service.ts';
import { AiStatusService } from './services/ai-status.service.ts';
import { CadStatusService } from './services/cad-status.service.ts';
import { LabelService } from './services/label.service.ts';
import { BridgeService, getBridge } from './services/bridge.service.ts';
import { CropService } from './services/crop.service.ts';
import { HideVolumeService } from './services/hide-volume.service.ts';
import { MaskService } from './services/mask.service.ts';
import { MaskPreviewService } from './services/mask-preview.service.ts';
import { CloudOverlapService } from './services/cloud-overlap.service.ts';
import { MASK_OVERWRITE_BODY_KEYS } from './app/mask-ui.ts';
import { MaskAttributes } from './app/mask-attributes.ts';
import { MaskPanoOps } from './app/mask-pano-ops.ts';
import { DollhouseService } from './services/dollhouse.service.ts';
import { CacheService } from './services/cache.service.ts';
import { AppTranslocoLoader, I18nService, resolveLanguage } from './services/i18n.service.ts';
import { InstanceService } from './services/instance.service.ts';
import { MeasureService } from './services/measure.service.ts';
import { MeasureExportService } from './services/measure-export.service.ts';
import { measureFormatOf } from './view/measure-format.ts';
import { createGeoConverter } from './view/geo-convert.ts';
import { LibraryCatalogService } from './services/library-catalog.service.ts';
import { ModelLoadService } from './services/model-load.service.ts';
import { Model3dBusyService } from './services/model3d-busy.service.ts';
import { Model3dSceneService } from './services/model3d-scene.service.ts';
import { ModelCollisionService } from './services/model-collision.service.ts';
import { runCollision } from './model-collision/collision-run.ts';
import { ModelPhysicsService } from './services/model-physics.service.ts';
import { physicsSite } from './services/bundle-entry.ts';
import { runPhysicsIndex } from './physics/index-run.ts';
import { PhysicsIndexCache } from './physics/index-cache.ts';
import { ShapeCache, buildModelShape, type ModelShape } from './physics/model-shape.ts';
import { collectRootLocalMeshes } from './view/model3d/model3d-layer.ts';
import { Model3dStorageService } from './services/model3d-storage.service.ts';
import { NodeDecoderService, decoderPoolSize } from './services/node-decoder.service.ts';
import { APP_TARGET_PREFIX, NoticeService } from './services/notice.service.ts';
import { PoiService } from './services/poi.service.ts';
import { PoiFilterService } from './services/poi-filter.service.ts';
import { PanoAdjustService } from './services/pano-adjust.service.ts';
import { PanoViewService } from './services/pano-view.service.ts';
import type { ViewPanoImage } from '../shared/viewer-api.ts';
import { tilePlace } from './view/pano-prefetch.ts';
import { drawPanoPatches, panoTileMime } from './view/pano-patches.ts';
import { type FloorMapLevel, FloorMapService } from './services/floor-map.service.ts';
import { SettingsService } from './services/settings.service.ts';
import { SiteService } from './services/site.service.ts';
import { ThemeService } from './services/theme.service.ts';
import { VolumeService, type VolumeWorkerPort } from './services/volume.service.ts';
import { gridmapInk, inkLevels, inkRgba } from './view/floor-map-raster.ts';
import { decodePoiIcon, releasePoiIcon } from './view/poi-icon-image.ts';
import { PlacementCatalogService } from './services/placement-catalog.service.ts';
import { Model3dDrawService } from './services/model3d-draw.service.ts';
import { UnsavedGuardService } from './services/unsaved-guard.service.ts';
import { MeshService } from './services/mesh.service.ts';
import { BimService } from './services/bim.service.ts';
import { BimRun } from './bim/bim-run.ts';
import { MeshRun } from './mesh/mesh-run.ts';
import { MeshTiledService } from './services/mesh-tiled.service.ts';
import { TiledRun } from './mesh-tiled/tiled-run.ts';
import { DEFAULT_LABEL_LIMITS } from './ai/label-protocol.ts';
import { FullResReader, type FullResDeps } from './volume/full-res-reader.ts';
import { Model3dBuilder, Model3dLayerAdapter } from './app/viewport.ts';
import { ModelLoader } from './view/model3d/model-loader.ts';
import { IfcLoader } from './view/model3d/ifc-loader.ts';
import { OcctConvertSwitch } from './view/model3d/occt-convert-switch.ts';
import { OcctLoader } from './view/model3d/occt-loader.ts';
import { UrdfLoader } from './view/model3d/urdf-loader.ts';
import { PoiToolsService } from './services/poi-tools.service.ts';
import { ProjectService } from './services/project.service.ts';
import { projectActions, projectBulkPort, projectRowPort, projectSources, type ProjectPortDeps } from './services/project-ports.ts';
import { Model3dUiState } from './app/model3d/model3d-ops-panel.ts';
import { ViewPresetService } from './services/view-preset.service.ts';
import { viewPresetPort } from './services/view-preset-ports.ts';
import type { Object3D } from 'three';
import type { OverlapJudge } from './view/cloud-overlap.ts';

/** 重なりの整理が入のときだけ判定を返す(AI・プレート・BIM・メッシュ・タイル化メッシュが負けの点を除くのに共通で使う。詳細設計 §72.10.5)。 */
const overlapJudgeOf = (overlap: CloudOverlapService) => (): OverlapJudge | null => (overlap.enabled() ? overlap.judge() : null);
/** バイト列の SHA-256 の 16 進(簡易物理の索引の鍵の重なりの整理の要約。詳細設計 §65.5.1)。 */
const sha256Hex = async (bytes: Uint8Array): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))].map((b) => b.toString(16).padStart(2, '0')).join('');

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
        // bundle の解凍の進み具合(詳細設計 §72.7.3)。
        inject(BridgeService).api.onBundleProgress((event) => site.bundleProgress(event));
        const poi = inject(PoiService);
        site.setSiteListener((handle) => poi.setSite(handle));
        return site;
      },
    },
    {
      provide: PoiToolsService,
      useFactory: () => {
        const i18n = inject(I18nService);
        const poi = inject(PoiService);
        const site = inject(SiteService);
        const instances = inject(InstanceService);
        const confirm = inject(ConfirmRequests);
        const tools = new PoiToolsService({
          bridge: inject(BridgeService).api,
          poi,
          handle: () => site.openHandle(),
          siteId: () => site.selectedSite()?.id ?? null,
          instanceUrl: () => instances.selected()?.url ?? null,
          language: () => i18n.language(),
          untitled: () => i18n.t('pois.untitled'),
          parseHtml: (html) => new DOMParser().parseFromString(html, 'text/html').body,
          t: (key, params) => i18n.t(key, params),
          confirm: (request) => confirm.ask(request),
        });
        // サイトの切り替え・POI の表示の入切で状態を戻し、開いたサイトの階の名前を読む(詳細設計 §26.5)。
        poi.setAdvanceListener(() => tools.reset());
        effect(() => {
          const handle = site.openHandle();
          untracked(() => void tools.loadEntities(handle));
        });
        return tools;
      },
    },
    // パノラマの画質調整(詳細設計 §68.8)。値は設定に覚え、写真の球はプライマリ(Viewport)と副ペイン(Pane3d)が state を読んで当てる。
    { provide: PanoAdjustService, useFactory: () => new PanoAdjustService({ settings: inject(SettingsService) }) },
    // POI の表示の木(詳細設計 §33.4)。サイトの組に追従して覚えた入切を当て、印の判定を PoiService へ渡す。
    {
      provide: PoiFilterService,
      useFactory: () => {
        const i18n = inject(I18nService);
        const site = inject(SiteService);
        const poi = inject(PoiService);
        const filter = new PoiFilterService({
          settings: inject(SettingsService),
          notices: inject(NoticeService),
          poi,
          language: () => i18n.language(),
          labels: () => ({ unnamed: i18n.t('poiTree.unnamed'), ungrouped: i18n.t('poiTree.ungrouped'), untyped: i18n.t('poiTree.untyped') }),
        });
        effect(() => {
          // 鍵は記録の鍵(詳細設計 §72.7.4)。IVION はインスタンスの ID で今までと同じ。
          const instanceId = site.settingsKey();
          const opened = site.selectedSite();
          untracked(() => filter.follow(instanceId === null || opened === null ? null : { instanceId, siteId: opened.id }));
        });
        effect(() => {
          const shown = filter.shownPredicate();
          untracked(() => poi.setShown(shown));
        });
        return filter;
      },
    },
    {
      provide: CropService,
      useFactory: () => {
        const site = inject(SiteService);
        const dollhouse = inject(DollhouseService);
        const crop = new CropService({ settings: inject(SettingsService), notices: inject(NoticeService), bounds: () => site.bounds(), floors: () => dollhouse.floors() });
        // サイトの切り替えへの追従(詳細設計 §10.8)。選択中のインスタンスとサイトの組だけを見る。
        effect(() => {
          // 鍵は記録の鍵(詳細設計 §72.7.4)。IVION はインスタンスの ID で今までと同じ。
          const instanceId = site.settingsKey();
          const opened = site.selectedSite();
          untracked(() => crop.follow(instanceId === null || opened === null ? null : { instanceId, siteId: opened.id }));
        });
        return crop;
      },
    },
    {
      provide: HideVolumeService,
      useFactory: () => {
        const site = inject(SiteService);
        const i18n = inject(I18nService);
        const confirm = inject(ConfirmRequests);
        const volume = inject(VolumeService);
        const draw = inject(Model3dDrawService);
        const measure = inject(MeasureService);
        const settings = inject(SettingsService);
        const hide = new HideVolumeService({
          settings,
          notices: inject(NoticeService),
          bounds: () => site.bounds(),
          // 体積の計測の間と描画(§69)の間は始められない(詳細設計 §62.22)。
          busy: () => volume.measuring() || draw.active(),
          nameFor: (n) => i18n.t('hideVolume.defaultName', { n }),
          // 始める前に計測の道具を外す。3D モデルの選択は外さない(詳細設計 §62.22)。
          beforeStart: () => measure.tool.set(null),
          confirmRemoveMany: (count, excluded) =>
            confirm.ask({
              title: i18n.t('hideVolume.dialog.deleteTitle'),
              body: i18n.t('hideVolume.dialog.bulkDeleteMessage', { count }),
              ...(excluded > 0 ? { lines: [i18n.t('hideVolume.dialog.bulkDeleteExcluded', { count: excluded })] } : {}),
              confirmLabel: i18n.t('hideVolume.dialog.deleteConfirm'),
              layout: 'framed',
            }),
        });
        // サイトの切り替えへの追従と、排他の終わり(体積の計測・計測の道具で保存せずに終える。3D モデルの選択では終えない。詳細設計 §62.7・§62.22)。
        effect(() => {
          // 鍵は記録の鍵(詳細設計 §72.7.4)。IVION はインスタンスの ID で今までと同じ。
          const instanceId = site.settingsKey();
          const opened = site.selectedSite();
          untracked(() => hide.follow(instanceId === null || opened === null ? null : { instanceId, siteId: opened.id }));
        });
        effect(() => {
          if (volume.measuring() || measure.tool() !== null) untracked(() => hide.cancel());
        });
        // 右パネルが閉じる・区画がスペースクリアでなくなったら行のホバーを消す(詳細設計 §62.22)。
        effect(() => {
          const right = settings.settings().panels.right;
          if (!right.open || right.section !== 'hideVolume') untracked(() => hide.setHover(null));
        });
        return hide;
      },
    },
    {
      // マスク(詳細設計 §73.4)。区画の編集は HideVolumeService のセッションを客として借りるので、busy は足さない。
      provide: MaskService,
      useFactory: () => {
        const site = inject(SiteService);
        const i18n = inject(I18nService);
        const confirm = inject(ConfirmRequests);
        const settings = inject(SettingsService);
        const instances = inject(InstanceService);
        const bridge = inject(BridgeService).api;
        const pano = inject(PanoViewService);
        const mask = new MaskService({
          bridge,
          hide: inject(HideVolumeService),
          // パノラマの 2D マスクのセッション(詳細設計 §73.21)。操作パネルの中身(§73.22)は宿の sv-hide-foreign-body が置く。
          pano,
          panoBody: MaskPanoOps,
          panoText: (key, params) => i18n.t(key, params),
          // 属性編集のモードに足す処理の欄(詳細設計 §73.5.4)。
          attributes: MaskAttributes,
          nameFor: (n) => i18n.t('mask.defaultName', { n }),
          confirmRemoveMany: (count) =>
            confirm.ask({
              title: i18n.t('mask.dialog.deleteTitle'),
              body: i18n.t('mask.dialog.bulkDeleteMessage', { count }),
              confirmLabel: i18n.t('mask.dialog.deleteConfirm'),
              layout: 'framed',
            }),
          confirmReset: () =>
            confirm.ask({
              title: i18n.t('mask.dialog.resetTitle'),
              body: i18n.t('mask.dialog.resetMessage'),
              confirmLabel: i18n.t('mask.dialog.resetConfirm'),
              layout: 'framed',
            }),
          // 上書きの確認(本文は上書きするもの。bundle・レポート・両方。本文の下にそのパス。詳細設計 §73.9.2)。
          confirmOverwrite: (what, paths) =>
            confirm.ask({
              title: i18n.t('mask.export.overwrite.title'),
              body: i18n.t(MASK_OVERWRITE_BODY_KEYS[what]),
              lines: [...paths],
              confirmLabel: i18n.t('mask.export.overwrite.confirm'),
            }),
          // 「この bundle を開く」は「bundle を開く」と同じ道で選ぶ(詳細設計 §73.9.2)。
          openInstance: (row) => instances.openBundleRow(row),
        });
        // 書き出しの出来事(詳細設計 §73.9.2)。MaskService は root と同じだけ生きるので解除しない。
        bridge.onMaskExport((event) => mask.exportEvent(event));
        // サイトの切り替えへの追従(HideVolumeService.follow と同じ契機。詳細設計 §73.4.2)。機能の口が偽のサイトでは IPC を出さない。
        effect(() => {
          const handle = site.openHandle();
          const enabled = site.capabilities().mask;
          untracked(() => mask.follow(handle === null ? null : { handle, mask: enabled }));
        });
        // パノラマの移り(表示の種類・今のパノラマ)をパノラマのマスクのセッションへ伝える(置いている途中なら点を捨てる。詳細設計 §73.21.2)。
        effect(() => {
          pano.kind();
          pano.current();
          untracked(() => mask.panoMoved());
        });
        // 区画を隠したら一覧の行のホバーを外す(行の mouseleave が届かないため。スペースクリアと同じ。詳細設計 §73.5.2)。
        effect(() => {
          const right = settings.settings().panels.right;
          if (!right.open || right.section !== 'mask') untracked(() => mask.setHover(null));
        });
        return mask;
      },
    },
    {
      // マスクのプレビューと数え上げ(詳細設計 §73.13・§73.14)。ヘルパーの知らせは root と同じだけ生きるので解除しない。
      provide: MaskPreviewService,
      useFactory: () => {
        const site = inject(SiteService);
        const settings = inject(SettingsService);
        const bridge = inject(BridgeService).api;
        const panoView = inject(PanoViewService);
        // パノラマのプレビュー(§73.14.4)は、表示しているパノラマの地点に出し、届いたら今の段の画像を読み直して載せる。
        const pano = { imageId: () => (panoView.kind() === 'pano' ? (panoView.current()?.imageId ?? null) : null), refreshImage: () => panoView.refreshImage() };
        const preview = new MaskPreviewService({ bridge, mask: inject(MaskService), site: { handle: () => site.openHandle(), mask: () => site.capabilities().mask }, settings, pano });
        bridge.onMaskService((event) => preview.serviceEvent(event));
        // サイト・区画の列・状態・道具・書き出し・パノラマの表示・入切の替わりに合わせて頼む・取り消す(§73.13.2・§73.14.4)。
        effect(() => preview.sync());
        // 区画「マスク」を開いているかを入れる(行のホバーを外す effect と同じ値を読む。マスクの編集のセッションの間は、閉じていても MaskPreviewService が続ける。§73.13.2)。
        effect(() => {
          const right = settings.settings().panels.right;
          const open = right.open && right.section === 'mask';
          untracked(() => preview.setSectionOpen(open));
        });
        return preview;
      },
    },
    {
      // 重なりの整理(詳細設計 §74.5)。main の知らせは root と同じだけ生きるので解除しない。機能の口(capabilities.overlap)が偽のサイトでは IPC を出さない。
      provide: CloudOverlapService,
      useFactory: () => {
        const site = inject(SiteService);
        const bridge = inject(BridgeService).api;
        const overlap = new CloudOverlapService({ bridge, site: { handle: () => site.openHandle(), overlap: () => site.capabilities().overlap, datasets: () => site.datasets() }, settings: inject(SettingsService) });
        bridge.onOverlap((event) => overlap.event(event));
        // サイト・入切・隠したデータセットの替わりに合わせて始める・隠す(§74.5.1)。
        effect(() => overlap.sync());
        return overlap;
      },
    },
    {
      provide: DollhouseService,
      useFactory: () => {
        const site = inject(SiteService);
        const dollhouse = new DollhouseService({ settings: inject(SettingsService), notices: inject(NoticeService), bridge: inject(BridgeService).api, bounds: () => site.bounds() });
        // サイトの切り替えへの追従と、開いたサイトの階の読み込み(詳細設計 §12.7.1)。
        effect(() => {
          // 鍵は記録の鍵(詳細設計 §72.7.4)。IVION はインスタンスの ID で今までと同じ。
          const instanceId = site.settingsKey();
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
    // パノラマの表示と 2D フロアマップ(詳細設計 §21.4.5・§21.4.7)。サイトの番号の替わりで読み直し、データセットの表示の切り替えで今のパノラマを確かめる。
    {
      provide: PanoViewService,
      useFactory: () => {
        const site = inject(SiteService);
        const dollhouse = inject(DollhouseService);
        const service = new PanoViewService({
          bridge: inject(BridgeService).api,
          notices: inject(NoticeService),
          site: { handle: () => site.openHandle(), datasets: () => site.datasets() },
          floors: () => dollhouse.floors(),
          decode: decodePanoImage,
        });
        effect(() => {
          const handle = site.openHandle();
          untracked(() => void service.handleChanged(handle));
        });
        effect(() => {
          service.panos();
          untracked(() => service.checkCurrent());
        });
        return service;
      },
    },
    {
      provide: FloorMapService,
      useFactory: () => {
        const site = inject(SiteService);
        const dollhouse = inject(DollhouseService);
        const panoView = inject(PanoViewService);
        const settings = inject(SettingsService);
        const service = new FloorMapService({
          bridge: inject(BridgeService).api,
          site: { handle: () => site.openHandle() },
          floors: () => dollhouse.floors(),
          panos: () => panoView.panos(),
          decode: async (png) => {
            const image = await decodeBitmap(png, 'image/png');
            return image === null ? null : { image, width: image.width, height: image.height, levels: await gridmapInkLevels(image) };
          },
          decodeTile: (png) => decodeBitmap(png, 'image/png'),
          saveOpen: (open) => void settings.patch({ panels: { map: { open } } }),
          saveRotation: (rotation) => void settings.patch({ panels: { map: { rotation } } }),
        });
        // 地図の回転は設定に残したものを当てる(値で比べ、他の設定の変更では当て直さない。詳細設計 §21.4.7)。
        const savedRotation = computed(() => settings.settings().panels.map.rotation);
        effect(() => {
          const rotation = savedRotation();
          untracked(() => service.syncRotation(rotation));
        });
        // 区画の開閉は設定に残したものを当てる(詳細設計 §21.4.11)。
        effect(() => {
          const open = settings.settings().panels.map.open;
          untracked(() => service.syncOpen(open));
        });
        effect(() => {
          const handle = site.openHandle();
          untracked(() => service.handleChanged(handle));
        });
        return service;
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
        const bridge = inject(BridgeService).api;
        const measure = new MeasureService({
          bridge,
          notices: inject(NoticeService),
          kindName: (kind) => i18n.t(`measure.kind.${kind}`),
          // サイトの地理基準(詳細設計 §13.22.5)。持たない・読めない・proj4 が定義を読めなければ null。
          geoRef: async (handle) => {
            const r = await bridge.siteGeoRef(handle);
            if (!r.ok || r.value === null) return null;
            const c = createGeoConverter(r.value);
            return c === null ? null : (p) => c.toGeo(p);
          },
        });
        inject(SiteService).setHandleListener((handle) => void measure.siteChanged(handle));
        return measure;
      },
    },
    // 計測の書き出し(詳細設計 §13.14.6)。対象は表示を入れている計測、写すのは中央パネルの 3D 表示の描く面。
    {
      provide: MeasureExportService,
      useFactory: () => {
        const i18n = inject(I18nService);
        const settings = inject(SettingsService);
        const site = inject(SiteService);
        const measure = inject(MeasureService);
        const exporter = new MeasureExportService({
          bridge: inject(BridgeService).api,
          measurements: () => measure.measurements(),
          digits: () => measureFormatOf(settings.settings(), measure.geo()),
          t: (key, params) => i18n.t(key, params),
          lang: () => i18n.language(),
          siteName: () => site.selectedSite()?.name ?? '',
          captureRect: () => {
            const canvas = document.querySelector('[data-testid="view-canvas"]');
            if (canvas === null) return null;
            const r = canvas.getBoundingClientRect();
            const x = Math.max(0, Math.round(r.left));
            const y = Math.max(0, Math.round(r.top));
            const width = Math.round(r.right) - x;
            const height = Math.round(r.bottom) - y;
            return width < 1 || height < 1 ? null : { x, y, width, height };
          },
          now: () => new Date(),
        });
        effect(() => {
          measure.stops();
          untracked(() => exporter.reset());
        });
        return exporter;
      },
    },
    // AI のラベル付け(詳細設計 §15.10)。導入の状態は ai:changed の写し、ラベルの一覧と色はサイトごと、実行は AiRun の 1 個。
    { provide: AiStatusService, useFactory: () => new AiStatusService(inject(BridgeService).api) },
    { provide: LabelService, useFactory: () => new LabelService({ bridge: inject(BridgeService).api, zip: streamZip }) },
    {
      provide: AiLabelService,
      useFactory: () => {
        const api = inject(BridgeService).api;
        const site = inject(SiteService);
        const decoder = inject(NodeDecoderService);
        const status = inject(AiStatusService);
        const labels = inject(LabelService);
        const settings = inject(SettingsService);
        const confirm = inject(ConfirmRequests);
        const i18n = inject(I18nService);
        const instances = inject(InstanceService);
        const overlap = inject(CloudOverlapService);
        let requestId = 1;
        const service = new AiLabelService({
          bridge: api,
          status: () => status.status(),
          settings,
          labels,
          site: { handle: () => site.openHandle(), datasets: () => site.datasets(), volumeSources: () => site.volumeSources() },
          createRun: (input, changed, view) =>
            new AiRun(
              {
                bridge: api,
                reader: {
                  loadProxy: (d, n, p, s) => site.nodeLoader.loadProxy(d, n, p, s),
                  readNodeBytes: (d, n, p, s) => site.readNodeBytes(d, n, p, s),
                  decode: (i, s) => decoder.decode(i, s),
                  retained: (d, n) => {
                    const positions = view?.retainedPositions(d, n) ?? null;
                    return positions === null ? null : { positions, indices: view?.retainedIndices(d, n) ?? null };
                  },
                  budget: view?.loadBudget ?? { reserve: () => true, release: () => undefined },
                  sleep: (ms, signal) =>
                    new Promise((resolve) => {
                      const t = setTimeout(resolve, ms);
                      signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
                    }),
                },
                // 重なりの整理が入のとき、写しに渡す点から負けの点を除く判定(詳細設計 §72.10.5)。
                overlapJudge: overlapJudgeOf(overlap),
                createWorker: () => new Worker(new URL('./ai/label.worker.ts', import.meta.url), { type: 'module' }),
                workRoot: () => navigator.storage.getDirectory(),
                zip: streamZip,
                sha256: async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))].map((b) => b.toString(16).padStart(2, '0')).join(''),
                nextRequestId: () => requestId++,
                newRunId: () => crypto.randomUUID(),
                now: () => new Date(),
                changed,
              },
              input,
            ),
          confirmReplace: (name) => confirm.ask({ title: i18n.t('aiLabel.confirmReplaceTitle'), body: i18n.t('aiLabel.confirmReplaceBody', { name }), confirmLabel: i18n.t('aiLabel.replace') }),
        });
        // サイトの開閉で一覧と選びを捨てて読み直す。データセットの表示の切り替えで選びを絞る。ログイン状態を失えば取り消す(§15.10.2 の破棄)。
        effect(() => {
          const handle = site.openHandle();
          untracked(() => {
            void labels.siteChanged(handle);
            void service.siteChanged(handle);
          });
        });
        effect(() => {
          site.datasets();
          untracked(() => service.syncDatasets());
        });
        effect(() => {
          const auth = instances.auth();
          untracked(() => service.authChanged(auth));
        });
        return service;
      },
    },
    // メッシュ化(詳細設計 §17.5)。導入の状態は ai:changed の写し、結果の一覧はサイトごと、実行は MeshRun の 1 個。
    {
      provide: MeshService,
      useFactory: () => {
        const api = inject(BridgeService).api;
        const site = inject(SiteService);
        const decoder = inject(NodeDecoderService);
        const status = inject(AiStatusService);
        const settings = inject(SettingsService);
        const crop = inject(CropService);
        const confirm = inject(ConfirmRequests);
        const i18n = inject(I18nService);
        const instances = inject(InstanceService);
        const injector = inject(Injector);
        type ReaderView = Parameters<MeshService['attachReader']>[0];
        const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
          new Promise((resolve) => {
            const t = setTimeout(resolve, ms);
            signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
          });
        // 重なりの整理が入のとき、メッシュ化に渡す点から負けの点を除く判定(詳細設計 §72.10.5)。
        const overlap = inject(CloudOverlapService);
        const overlapJudge = overlapJudgeOf(overlap);
        const readerDeps = (view: ReaderView): Omit<FullResDeps, 'sink' | 'progress'> => ({
          loadProxy: (d, n, p, s) => site.nodeLoader.loadProxy(d, n, p, s),
          readNodeBytes: (d, n, p, s) => site.readNodeBytes(d, n, p, s),
          decode: (i, s) => decoder.decode(i, s),
          retained: (d, n) => {
            const positions = view?.retainedPositions(d, n) ?? null;
            return positions === null ? null : { positions, indices: view?.retainedIndices(d, n) ?? null };
          },
          budget: view?.loadBudget ?? { reserve: () => true, release: () => undefined },
          sleep,
        });
        const service = new MeshService({
          bridge: api,
          status: () => status.status(),
          settings,
          site: { handle: () => site.openHandle(), datasets: () => site.datasets(), volumeSources: () => site.volumeSources() },
          crop: () => crop.box(),
          planNodes: (sources, filter, signal, view) =>
            new FullResReader(sources, filter, { ...readerDeps(view), sink: async () => true, progress: () => undefined }, signal).plan(),
          createRun: (hooks, view) =>
            new MeshRun({
              bridge: api,
              reader: readerDeps(view),
              retainedColors: (d, n) => view?.retainedColors(d, n) ?? null,
              overlapJudge,
              createWorker: () => new Worker(new URL('./mesh/mesh.worker.ts', import.meta.url), { type: 'module' }),
              newRequestId: () => crypto.randomUUID(),
              onBuilt: (built) => hooks.onBuilt(built),
              renderFaces: (position) => hooks.renderFaces(position),
              changed: () => hooks.changed(),
            }),
          depthPointsMax: () => Math.floor(DEFAULT_LABEL_LIMITS.heldBytes / 16),
          confirmDiscard: () => confirm.ask({ title: i18n.t('mesh.confirm.discardTitle'), body: i18n.t('mesh.confirm.discardBody'), confirmLabel: i18n.t('mesh.confirm.discard') }),
          confirmOverwrite: (name) => confirm.ask({ title: i18n.t('mesh.confirm.overwriteTitle'), body: i18n.t('mesh.confirm.overwriteBody', { name }), confirmLabel: i18n.t('mesh.confirm.overwrite') }),
          confirmDelete: (name) => confirm.ask({ title: i18n.t('mesh.confirm.deleteTitle'), body: i18n.t('mesh.confirm.deleteBody', { name }), confirmLabel: i18n.t('mesh.delete') }),
          defaultName: (at) => i18n.t('mesh.defaultName', { date: formatDate(at) }),
          now: () => new Date(),
          // タイル化メッシュに結果か実行がある間は始められない(詳細設計 §19.5.1)。互いに参照するので遅れて引く。
          tiledActive: () => injector.get(MeshTiledService).active(),
          // 範囲の種類と階の選択はタイル化の節の部品が持つ。閾値以下の範囲だけを §16 で流す(機能設計 §18.2.1)。
          range: () => injector.get(MeshTiledService).singleRange(),
        });
        // サイトの開閉で結果を捨てて一覧を読み直す。ログイン状態を失えば取り消して捨てる(§17.4.1 の破棄)。
        effect(() => {
          const handle = site.openHandle();
          untracked(() => void service.siteChanged(handle));
        });
        effect(() => {
          const auth = instances.auth();
          untracked(() => service.authChanged(auth));
        });
        return service;
      },
    },
    // 部材の当てはめ(詳細設計 §18.5)。導入の状態は ai:changed の写し、記録の写しはサイトごと、実行は BimRun の 1 個。
    {
      provide: BimService,
      useFactory: () => {
        const api = inject(BridgeService).api;
        const site = inject(SiteService);
        const decoder = inject(NodeDecoderService);
        const status = inject(AiStatusService);
        const crop = inject(CropService);
        const dollhouse = inject(DollhouseService);
        const aiLabel = inject(AiLabelService);
        const overlap = inject(CloudOverlapService);
        const confirm = inject(ConfirmRequests);
        const i18n = inject(I18nService);
        const instances = inject(InstanceService);
        type ReaderView = Parameters<BimService['attachReader']>[0];
        const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
          new Promise((resolve) => {
            const t = setTimeout(resolve, ms);
            signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
          });
        const readerDeps = (view: ReaderView): Omit<FullResDeps, 'sink' | 'progress'> => ({
          loadProxy: (d, n, p, sg) => site.nodeLoader.loadProxy(d, n, p, sg),
          readNodeBytes: (d, n, p, sg) => site.readNodeBytes(d, n, p, sg),
          decode: (i, sg) => decoder.decode(i, sg),
          retained: (d, n) => {
            const positions = view?.retainedPositions(d, n) ?? null;
            return positions === null ? null : { positions, indices: view?.retainedIndices(d, n) ?? null };
          },
          budget: view?.loadBudget ?? { reserve: () => true, release: () => undefined },
          sleep,
        });
        const service = new BimService({
          bridge: api,
          status: () => status.status(),
          site: { handle: () => site.openHandle(), volumeSources: () => site.volumeSources() },
          crop: () => crop.box(),
          floors: () => dollhouse.floors(),
          siteBox: () => dollhouse.siteBox(),
          createRun: (input, changed, view) =>
            new BimRun(
              {
                bridge: api,
                reader: readerDeps(view),
                // 重なりの整理が入のとき、当てはめに渡す点から負けの点を除く判定(詳細設計 §72.10.5)。
                overlapJudge: overlapJudgeOf(overlap),
                zip: streamZip,
                createWorker: () => new Worker(new URL('./bim/bim.worker.ts', import.meta.url), { type: 'module' }),
                newRequestId: () => crypto.randomUUID(),
                changed,
              },
              input,
            ),
          newId: () => crypto.randomUUID(),
          now: () => new Date().toISOString(),
          kindNames: () => ({
            wall: i18n.t('bim.kind.wall'),
            floor: i18n.t('bim.kind.floor'),
            ceiling: i18n.t('bim.kind.ceiling'),
            column: i18n.t('bim.kind.column'),
            pipe: i18n.t('bim.kind.pipe'),
            object: i18n.t('bim.kind.object'),
          }),
          confirmReplace: (count) => confirm.ask({ title: i18n.t('bim.confirm.replaceTitle'), body: i18n.t('bim.confirm.replaceBody', { count }), confirmLabel: i18n.t('bim.run') }),
          panoramas: () => aiLabel.panoramas(),
        });
        // サイトの開閉で写しと選びを捨てて読み直す。ログイン状態を失えば取り消す(§18.4.1 の破棄)。
        effect(() => {
          const handle = site.openHandle();
          untracked(() => void service.siteChanged(handle));
        });
        effect(() => {
          const auth = instances.auth();
          untracked(() => service.authChanged(auth));
        });
        return service;
      },
    },
    // タイル化メッシュ(詳細設計 §19.5)。実行は TiledRun の 1 個で、1 タイルの準備は §17 の MeshRun に任せる。
    {
      provide: MeshTiledService,
      useFactory: () => {
        const api = inject(BridgeService).api;
        const site = inject(SiteService);
        const decoder = inject(NodeDecoderService);
        const status = inject(AiStatusService);
        const settings = inject(SettingsService);
        const crop = inject(CropService);
        const confirm = inject(ConfirmRequests);
        const i18n = inject(I18nService);
        const instances = inject(InstanceService);
        const dollhouse = inject(DollhouseService);
        const mesh = inject(MeshService);
        type ReaderView = Parameters<MeshTiledService['attachReader']>[0];
        const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
          new Promise((resolve) => {
            const t = setTimeout(resolve, ms);
            signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
          });
        // 重なりの整理が入のとき、メッシュ化に渡す点から負けの点を除く判定(詳細設計 §72.10.5)。
        const overlap = inject(CloudOverlapService);
        const overlapJudge = overlapJudgeOf(overlap);
        const readerDeps = (view: ReaderView): Omit<FullResDeps, 'sink' | 'progress'> => ({
          loadProxy: (d, n, p, sg) => site.nodeLoader.loadProxy(d, n, p, sg),
          readNodeBytes: (d, n, p, sg) => site.readNodeBytes(d, n, p, sg),
          decode: (i, sg) => decoder.decode(i, sg),
          retained: (d, n) => {
            const positions = view?.retainedPositions(d, n) ?? null;
            return positions === null ? null : { positions, indices: view?.retainedIndices(d, n) ?? null };
          },
          budget: view?.loadBudget ?? { reserve: () => true, release: () => undefined },
          sleep,
        });
        const service = new MeshTiledService({
          bridge: api,
          status: () => status.status(),
          settings,
          site: { handle: () => site.openHandle(), datasets: () => site.datasets(), volumeSources: () => site.volumeSources() },
          crop: () => crop.box(),
          floors: () => dollhouse.floors(),
          meshBusy: () => mesh.running() || mesh.result() !== null,
          putSaved: (row) => mesh.putItem(row),
          createRun: (view) =>
            new TiledRun({
              bridge: api,
              overlapJudge,
              planNodes: (sources, filter, signal) => new FullResReader(sources, filter, { ...readerDeps(view), sink: async () => true, progress: () => undefined }, signal).plan(),
              createMeshRun: (bridge, options) =>
                new MeshRun(
                  {
                    bridge,
                    reader: readerDeps(view),
                    retainedColors: (d, n) => view?.retainedColors(d, n) ?? null,
                    overlapJudge,
                    createWorker: () => new Worker(new URL('./mesh/mesh.worker.ts', import.meta.url), { type: 'module' }),
                    newRequestId: () => crypto.randomUUID(),
                  },
                  options,
                ),
              newRequestId: () => crypto.randomUUID(),
              depthPointsMax: () => Math.floor(DEFAULT_LABEL_LIMITS.heldBytes / 16),
            }),
          confirmDiscard: () => confirm.ask({ title: i18n.t('meshTiled.confirmDiscard.title'), body: i18n.t('meshTiled.confirmDiscard.body'), confirmLabel: i18n.t('meshTiled.confirmDiscard.discard') }),
          confirmOverwrite: (name) => confirm.ask({ title: i18n.t('mesh.confirm.overwriteTitle'), body: i18n.t('mesh.confirm.overwriteBody', { name }), confirmLabel: i18n.t('mesh.confirm.overwrite') }),
          defaultName: (at) => i18n.t('meshTiled.defaultName', { date: formatDate(at) }),
          now: () => new Date(),
        });
        effect(() => {
          const handle = site.openHandle();
          untracked(() => void service.siteChanged(handle));
        });
        effect(() => {
          const auth = instances.auth();
          untracked(() => service.authChanged(auth));
        });
        return service;
      },
    },
    // プレートの読み取り(詳細設計 §16.11)。一覧と印はサイトごと、グループの一覧と編集、実行は PlateRun の 1 個。
    {
      provide: PlateRecordsService,
      useFactory: () =>
        new PlateRecordsService({
          bridge: inject(BridgeService).api,
          createUrl: (bytes) => URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })),
          revokeUrl: (url) => URL.revokeObjectURL(url),
        }),
    },
    {
      provide: PlateGroupsService,
      useFactory: () => {
        const injector = inject(Injector);
        const confirm = inject(ConfirmRequests);
        const i18n = inject(I18nService);
        // 実行の状態は PlateService が持つ(PlateService はグループの一覧を読むので、互いに後から引く)。
        return new PlateGroupsService({
          bridge: inject(BridgeService).api,
          runGroups: () => injector.get(PlateService).runGroups(),
          confirmDiscard: () => confirm.ask({ title: i18n.t('plates.groupsDialog.discardTitle'), body: i18n.t('plates.groupsDialog.discardBody'), confirmLabel: i18n.t('plates.groupsDialog.discard') }),
        });
      },
    },
    {
      provide: PlateService,
      useFactory: () => {
        const api = inject(BridgeService).api;
        const site = inject(SiteService);
        const decoder = inject(NodeDecoderService);
        const status = inject(AiStatusService);
        const settings = inject(SettingsService);
        const records = inject(PlateRecordsService);
        const groups = inject(PlateGroupsService);
        const aiLabel = inject(AiLabelService);
        const instances = inject(InstanceService);
        const overlap = inject(CloudOverlapService);
        let requestId = 1;
        const service = new PlateService({
          status: () => status.status(),
          settings,
          groups: () => groups.groups(),
          hasRecords: () => records.hasRecords(),
          site: { handle: () => site.openHandle(), volumeSources: () => site.volumeSources() },
          // 対象の選び方は AI のラベル付けと同じ印の選びを使う(機能設計 §15.11.2)。
          targets: { markers: () => aiLabel.markers(), selected: () => aiLabel.selected() },
          createRun: (input, changed, view) =>
            new PlateRun(
              {
                bridge: api,
                reader: {
                  loadProxy: (d, n, p, s) => site.nodeLoader.loadProxy(d, n, p, s),
                  readNodeBytes: (d, n, p, s) => site.readNodeBytes(d, n, p, s),
                  decode: (i, s) => decoder.decode(i, s),
                  retained: (d, n) => {
                    const positions = view?.retainedPositions(d, n) ?? null;
                    return positions === null ? null : { positions, indices: view?.retainedIndices(d, n) ?? null };
                  },
                  budget: view?.loadBudget ?? { reserve: () => true, release: () => undefined },
                  sleep: (ms, signal) =>
                    new Promise((resolve) => {
                      const t = setTimeout(resolve, ms);
                      signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
                    }),
                },
                // 重なりの整理が入のとき、位置の推定に渡す点から負けの点を除く判定(詳細設計 §72.10.5)。
                overlapJudge: overlapJudgeOf(overlap),
                createWorker: () => new Worker(new URL('./plates/plate.worker.ts', import.meta.url), { type: 'module' }),
                nextRequestId: () => requestId++,
                changed,
              },
              input,
            ),
        });
        // サイトの開閉で一覧・印・結果を捨てて読み直す。ログイン状態を失えば取り消す(§16.12.2 の破棄)。
        effect(() => {
          const handle = site.openHandle();
          untracked(() => {
            void records.siteChanged(handle);
            service.siteChanged(handle);
          });
        });
        effect(() => {
          const auth = instances.auth();
          untracked(() => service.authChanged(auth));
        });
        return service;
      },
    },
    // 3D モデル(詳細設計 §14.8.1)。層は 3D 表示ができてから Model3dLayerAdapter へ付く。
    { provide: Model3dBusyService, useFactory: () => new Model3dBusyService() },
    { provide: Model3dSceneService, useFactory: () => new Model3dSceneService() },
    // CAD 変換の部品(詳細設計 §67.1.3)。STEP・IGES・BREP は OcctConvertSwitch(ネイティブの口と札の口 = CadStatusService、wasm = OcctLoader)を通る。
    { provide: CadStatusService, useFactory: () => new CadStatusService(inject(BridgeService).api) },
    {
      provide: ModelLoader,
      useFactory: () => {
        const cad = inject(CadStatusService);
        return new ModelLoader({ ifc: new IfcLoader(), occt: new OcctConvertSwitch({ native: cad, wasm: new OcctLoader(), badge: cad }), urdf: new UrdfLoader() });
      },
    },
    {
      provide: Model3dStorageService,
      useFactory: () => new Model3dStorageService({ bridge: inject(BridgeService).api, busy: inject(Model3dBusyService), notices: inject(NoticeService) }),
    },
    { provide: Model3dBuilder, useFactory: () => new Model3dBuilder(inject(ModelLoader)) },
    { provide: Model3dLayerAdapter, useFactory: () => new Model3dLayerAdapter(inject(Model3dSceneService)) },
    // 3D モデルと点群の干渉チェック(詳細設計 §61.6)。点は表示と同じ口で全解像度を読み、判定はレンダラで行う。
    {
      provide: ModelCollisionService,
      useFactory: () => {
        const scene = inject(Model3dSceneService);
        const adapter = inject(Model3dLayerAdapter);
        const site = inject(SiteService);
        const decoder = inject(NodeDecoderService);
        const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
          new Promise((resolve) => {
            const t = setTimeout(resolve, ms);
            signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
          });
        // 高精度のメッシュの表面(詳細設計 §61.12)。形の版と尺度で控え、サイトの開閉で捨てる。
        const shapes = new ShapeCache();
        const service = new ModelCollisionService({
          surface: (id, scale) => {
            const layer = adapter.layer;
            const entry = layer?.get(id) ?? null;
            const revision = layer?.shapeRevision(id) ?? null;
            if (entry === null || revision === null) return null;
            return shapes.get(id, revision, scale, () => {
              entry.outer.updateMatrixWorld(true);
              return buildModelShape(collectRootLocalMeshes(entry.outer, () => false), scale);
            }) as ModelShape | null;
          },
          selected: () => scene.selected(),
          mode: () => scene.mode(),
          layer: () => adapter.layer,
          sources: () => site.volumeSources(),
          ready: () => site.volumeReady(),
          run: (input, signal, progress) =>
            runCollision(
              input,
              {
                loadProxy: (d, n, p, sg) => site.nodeLoader.loadProxy(d, n, p, sg),
                readNodeBytes: (d, n, p, sg) => site.readNodeBytes(d, n, p, sg),
                decode: (i, sg) => decoder.decode(i, sg),
                sleep,
                now: () => performance.now(),
                random: Math.random,
              },
              signal,
              progress,
            ),
        });
        // 行・選択・操作モードの変化で結果を捨てるかを見て、層の箱を読み直し、隠しとプレビューを当て直す。サイトの開閉で捨てる(§61.6.3)。
        effect(() => {
          scene.rows();
          scene.selectedId();
          scene.mode();
          untracked(() => {
            service.layerChanged();
            service.sceneChanged();
          });
        });
        effect(() => {
          site.openHandle();
          untracked(() => {
            shapes.clear();
            service.siteChanged();
          });
        });
        return service;
      },
    },
    // 3D モデルの簡易物理(詳細設計 §65.12)。索引は worker で作り、キャッシュは main の口に置く。判定はレンダラで行う。
    {
      provide: ModelPhysicsService,
      useFactory: () => {
        const scene = inject(Model3dSceneService);
        const adapter = inject(Model3dLayerAdapter);
        const site = inject(SiteService);
        const crop = inject(CropService);
        const hide = inject(HideVolumeService);
        const dollhouse = inject(DollhouseService);
        const decoder = inject(NodeDecoderService);
        const overlap = inject(CloudOverlapService);
        const overlapJudge = overlapJudgeOf(overlap);
        const bridge = inject(BridgeService).api;
        const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
          new Promise((resolve) => {
            const t = setTimeout(resolve, ms);
            signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
          });
        // worker は 1 本を使い回し、世代で通を分ける(異常終了したら次の構築で作り直す)。
        let worker: Worker | null = null;
        const workerPort = (): Worker => {
          if (worker === null) {
            const w = new Worker(new URL('./physics/physics.worker.ts', import.meta.url), { type: 'module' });
            w.addEventListener('error', () => {
              if (worker === w) worker = null;
              w.terminate();
            });
            worker = w;
          }
          return worker;
        };
        const service = new ModelPhysicsService({
          settings: inject(SettingsService),
          crop: { settled: () => crop.settled(), box: () => crop.box() },
          // 簡易物理のサイトの鍵も記録の鍵(詳細設計 §72.7.4)。3D モデルを使えないサイト(旗 `model3d` が偽)では null(§72.7.6)。bundle も使える(§72.10)。
          site: () => physicsSite(site.openHandle(), site.settingsKey(), site.selectedSite(), site.capabilities()),
          sources: () => site.volumeSources(),
          clouds: () => site.physicsClouds(),
          ready: () => site.volumeReady(),
          // 保存した形で作る(立体のドラッグの間は替えない。詳細設計 §65.12.3)。
          hide: () => hide.volumes().filter((v) => v.enabled).map((v) => ({ origin: v.origin, orientationDeg: v.orientationDeg, vertices: v.vertices, bottom: v.bottom, top: v.top })),
          // 重なりの整理が入のとき、索引から負けの点を除き、判定の要約を鍵に入れる(詳細設計 §65.5.1・§72.10.5)。
          // 入で数え終えていない間は判定が決まっていないので索引を作らず待つ(§65.5.1)。
          overlap: { judge: overlapJudge, pending: () => overlap.pending(), sha256: sha256Hex },
          layer: () => adapter.layer,
          rows: () => scene.rows().map((r) => ({ id: r.id, visible: r.visible, ready: r.load === 'ready' })),
          floors: () => dollhouse.floors() ?? [],
          run: (input, signal, progress) =>
            runPhysicsIndex(
              input,
              {
                loadProxy: (d, n, p, sg) => site.nodeLoader.loadProxy(d, n, p, sg),
                readNodeBytes: (d, n, p, sg) => site.readNodeBytes(d, n, p, sg),
                decode: (i, sg) => decoder.decode(i, sg),
                sleep,
                now: () => performance.now(),
                worker: workerPort(),
              },
              signal,
              progress,
            ),
          cache: new PhysicsIndexCache(bridge),
          buildShape: (id, scale) => {
            const entry = adapter.layer?.get(id) ?? null;
            if (entry === null) return null;
            entry.outer.updateMatrixWorld(true);
            return buildModelShape(collectRootLocalMeshes(entry.outer, () => false), scale);
          },
        });
        // 設定・サイト・箱・点群・スペースクリア・重なりの整理の判定の変化で索引を合わせる(詳細設計 §65.12.3)。
        effect(() => {
          service.settings();
          site.openHandle();
          site.volumeReady();
          site.physicsClouds();
          crop.settled();
          crop.box();
          hide.volumes();
          overlapJudge();
          overlap.pending();
          untracked(() => service.refresh());
        });
        effect(() => {
          scene.rows();
          untracked(() => service.rowsChanged());
        });
        return service;
      },
    },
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
    // 3D 表示で描く多角形・矩形の立体(詳細設計 §69.9)。コントローラは 3D 表示ができてから viewport が付ける。サイトの開閉で描画を終える。
    {
      provide: Model3dDrawService,
      useFactory: () => {
        const site = inject(SiteService);
        const adapter = inject(Model3dLayerAdapter);
        const i18n = inject(I18nService);
        const service = new Model3dDrawService({
          catalog: inject(PlacementCatalogService),
          scene: inject(Model3dSceneService),
          storage: inject(Model3dStorageService),
          notices: inject(NoticeService),
          handle: () => site.openContext?.handle ?? null,
          hide: (id) => adapter.layer?.setDrawHidden(id),
          t: (key, params) => i18n.t(key, params ?? {}),
        });
        effect(() => {
          site.openHandle();
          untracked(() => service.siteChanged());
        });
        return service;
      },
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
          mesh: inject(MeshService),
          bim: inject(BimService),
        }),
    },
    // ビュープリセット(詳細設計 §70.7)。サイトの切り替えで読み直す。
    {
      provide: ViewPresetService,
      useFactory: () => {
        const site = inject(SiteService);
        const pano = inject(PanoViewService);
        const i18n = inject(I18nService);
        const confirm = inject(ConfirmRequests);
        const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
        const service = new ViewPresetService({
          bridge: inject(BridgeService).api,
          notices: inject(NoticeService),
          view: viewPresetPort({
            site,
            pano: { kind: () => pano.kind(), current: () => pano.current(), currentLook: () => pano.currentLook(), has: (id) => pano.has(id), open: (id, opts) => pano.open(id, opts), back: () => pano.back() },
            settings: inject(SettingsService),
            dollhouse: inject(DollhouseService),
            crop: inject(CropService),
            canvas: () => document.querySelector<HTMLCanvasElement>('canvas[data-testid="view-canvas"]'),
            createCanvas: (width, height) => {
              const c = document.createElement('canvas');
              c.width = width;
              c.height = height;
              return c;
            },
            settle: async () => {
              await frame();
              await frame();
            },
          }),
          confirm: (title, body, confirmLabel) => confirm.ask({ title, body, confirmLabel, layout: 'framed' }),
          newId: () => crypto.randomUUID(),
          now: () => Date.now(),
          t: (key, params) => i18n.t(key, params),
        });
        effect(() => {
          const handle = site.openHandle();
          untracked(() => void service.siteChanged(handle));
        });
        return service;
      },
    },
    // プロジェクトエクスプローラー(詳細設計 §63.6)。サイトの切り替えで読み直し、各機能の created と POI の一覧の差を取り込み先へ渡し、3D モデルの選択をツリーの選んだ行へ連動させる。
    {
      provide: ProjectService,
      useFactory: () => {
        const site = inject(SiteService);
        const poi = inject(PoiService);
        const measure = inject(MeasureService);
        const volume = inject(VolumeService);
        const catalog = inject(PlacementCatalogService);
        const hide = inject(HideVolumeService);
        const scene = inject(Model3dSceneService);
        const viewPresets = inject(ViewPresetService);
        const i18n = inject(I18nService);
        const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
        // 利用者が隠した POI のピン(行の目とまとめての切り替え。詳細設計 §63.5.4)。
        const pins = { rows: () => poi.rows(), hiddenIds: () => poi.hiddenIds(), setHidden: (ids: ReadonlySet<number>) => poi.setHidden(ids) };
        const deps: ProjectPortDeps = {
          poi: { state: () => poi.state(), rows: () => poi.rows(), open: (id) => poi.open(id) },
          scene,
          catalog,
          measure,
          volume: volume as unknown as ProjectPortDeps['volume'],
          hide,
          viewPreset: { presets: () => viewPresets.presets(), state: () => viewPresets.state(), restore: (id) => viewPresets.restore(id), saveQuick: () => viewPresets.saveQuick() },
          settings: inject(SettingsService),
          dollhouse: inject(DollhouseService),
          pano: inject(PanoViewService),
          site,
          instance: inject(InstanceService),
          settle: async () => {
            await frame();
            await frame();
          },
        };
        const service = new ProjectService({
          bridge: inject(BridgeService).api,
          notices: inject(NoticeService),
          sources: projectSources(deps),
          actions: projectActions(deps),
          // 行の操作は各機能の一覧の行と同じ口へ(詳細設計 §63.6)。
          rows: projectRowPort({
            scene,
            catalog,
            storage: inject(Model3dStorageService),
            busy: inject(Model3dBusyService),
            ui: inject(Model3dUiState),
            hide,
            viewPreset: viewPresets,
            measure,
            settings: deps.settings,
            poi: pins,
          }),
          // まとめての表示の切り替え(詳細設計 §63.5.4)。
          bulk: projectBulkPort({ scene, catalog, hide, measure, poi: pins }),
          newId: () => crypto.randomUUID(),
          now: () => Date.now(),
          t: (key, params) => i18n.t(key, params),
        });
        effect(() => {
          const handle = site.openHandle();
          untracked(() => void service.siteChanged(handle, handle === null ? null : (site.selectedSite()?.id ?? null)));
        });
        effect(() => {
          const c = measure.created();
          if (c !== null) untracked(() => service.notifyCreated('measure', c.id, c.name));
        });
        effect(() => {
          const c = catalog.created();
          if (c !== null) untracked(() => service.notifyCreated('model3d', c.id, c.name));
        });
        effect(() => {
          const c = volume.created();
          if (c !== null) untracked(() => service.notifyCreated('volume', c.id, c.name));
        });
        effect(() => {
          const c = hide.created();
          if (c !== null) untracked(() => service.notifyCreated('hideVolume', c.id, c.name));
        });
        effect(() => {
          const c = viewPresets.created();
          if (c !== null) untracked(() => service.notifyCreated('viewPreset', c.id, c.name));
        });
        effect(() => {
          const list = poi.list();
          untracked(() => service.poisChanged(list === null ? null : list.pois.map((p) => ({ id: p.id, title: poi.rows().find((r) => r.id === p.id)?.title ?? String(p.id) }))));
        });
        // 3D モデルの選択とツリーの選んだ行の連動(詳細設計 §63.5.1)。
        effect(() => {
          const id = scene.selectedId();
          untracked(() => service.modelSelectionChanged(id));
        });
        // 画面から拾うモードのあいだだけ 3D モデルの形のクリックを受ける(詳細設計 §63.5.2)。
        effect((onCleanup) => {
          if (!service.picking()) return;
          onCleanup(untracked(() => scene.registerPickClickReceiver((id) => service.pickClick('model3d', id))));
        });
        return service;
      },
    },
    provideAppInitializer(async () => {
      const settings = inject(SettingsService);
      const i18n = inject(I18nService);
      const theme = inject(ThemeService);
      const instances = inject(InstanceService);
      const notices = inject(NoticeService);
      const cache = inject(CacheService);
      inject(CropService);
      inject(HideVolumeService);
      inject(MaskService);
      inject(MaskPreviewService);
      inject(CloudOverlapService);
      inject(DollhouseService);
      inject(VolumeService);
      inject(MeasureService);
      inject(ViewPresetService);
      inject(ProjectService);
      inject(AiLabelService);
      inject(MeshService);
      inject(MeshTiledService);
      inject(BimService);
      inject(PlateService);
      const plateGroups = inject(PlateGroupsService);
      const aiStatus = inject(AiStatusService);
      const cadStatus = inject(CadStatusService);
      // 前の起動で残った AI のラベル付けの作業の置き場を消す(アプリは同時に 1 つしか起動しない。詳細設計 §15.7.3)。待たない。
      void clearWorkFiles(() => navigator.storage.getDirectory());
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
      void aiStatus.load();
      void cadStatus.load();
      void plateGroups.load();
    }),
  ],
};

/** 画像のバイト列を描ける画像へ(読めなければ null)。 */
async function decodeBitmap(bytes: Uint8Array, type: string): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    return null;
  }
}

/** グリッドマップの画像 → 墨の段の列(詳細設計 §21.4.7)。画素を読めなければ元の画像 1 段。 */
async function gridmapInkLevels(image: ImageBitmap): Promise<readonly FloorMapLevel[]> {
  try {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no 2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    const levels: FloorMapLevel[] = [];
    for (const l of inkLevels(gridmapInk(pixels, image.width, image.height), image.width, image.height)) {
      levels.push({ image: await createImageBitmap(new ImageData(inkRgba(l.ink) as Uint8ClampedArray<ArrayBuffer>, l.width, l.height)), width: l.width, height: l.height });
    }
    return levels;
  } catch {
    return [{ image, width: image.width, height: image.height }];
  }
}

/**
 * パノラマの段の絵(詳細設計 §43.5.2)。JPEG はそのまま、タイルの列は各タイルを createImageBitmap で並行して絵にし(ブラウザが主スレッドの外で復号する)、
 * 1 枚の正距円筒へ並べる。どれかが読めなければ null。
 */
async function decodePanoImage(image: ViewPanoImage): Promise<ImageBitmap | null> {
  if (image.kind === 'jpeg') return decodeBitmap(image.jpeg, 'image/jpeg');
  const bitmaps = await Promise.all(image.tiles.map((t) => decodeBitmap(t, panoTileMime(t))));
  try {
    if (bitmaps.some((b) => b === null)) return null;
    const canvas = new OffscreenCanvas(image.columns * image.tileWidth, image.rows * image.tileHeight);
    const ctx = canvas.getContext('2d');
    if (ctx === null) return null;
    bitmaps.forEach((b, m) => {
      const at = tilePlace(m, image.columns, image.tileWidth, image.tileHeight);
      ctx.drawImage(b!, at.x, at.y, image.tileWidth, image.tileHeight);
    });
    // マスクのプレビューのタイル(main が添えたときだけ)を土台の上に描く(詳細設計 §73.14.3)。
    await drawPanoPatches(ctx, image, decodeBitmap);
    return canvas.transferToImageBitmap();
  } catch {
    return null;
  } finally {
    for (const b of bitmaps) b?.close();
  }
}
