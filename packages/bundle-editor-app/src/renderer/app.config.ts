// レンダラの構成。サービスは Angular に依らないクラスにして、ここで依存を渡して作る(試験でクラスを直接作るため)。
import { InjectionToken, effect, inject, provideAppInitializer, provideZonelessChangeDetection, untracked, type ApplicationConfig } from '@angular/core';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { BundleEditorBridge } from '../shared/bridge-api.ts';
import { AppInfoService } from './services/app-info.service.ts';
import { getBridge } from './services/bridge.service.ts';
import { BundleSession } from './services/bundle-session.service.ts';
import { EditViewRef } from './app/edit-view-ref.ts';
import { cropTilesInBrowser, encodeJpegInBrowser } from './services/mask-thumb-browser.ts';
import { MaskThumbService } from './services/mask-thumb.service.ts';
import { CloudSettings } from './services/cloud-settings.service.ts';
import { CloudViewService } from './services/cloud-view.service.ts';
import { CloudOverlapService } from './services/cloud-overlap.service.ts';
import { TopViewColorService } from './services/top-view-color.service.ts';
import { ViewBackgroundService } from './services/view-background.service.ts';
import { DatasetStyleService } from './services/dataset-style.service.ts';
import { ErrorMessageService } from './services/error-message.service.ts';
import { FloorService } from './services/floor.service.ts';
import { AppTranslocoLoader, I18nService } from './services/i18n.service.ts';
import { NavigationService } from './services/navigation.service.ts';
import { ProjectStore } from './services/project-store.service.ts';
import { ReaderPortReceiver } from './services/reader-port-receiver.service.ts';
import type { ClientPort, ReaderClient } from './services/reader-client.service.ts';
import { readerMaskRequests, type ExportBridge, type MaskRequests } from './services/edit-ports.ts';
import { EditStore } from './services/edit-store.service.ts';
import { ExportSession } from './services/export-session.service.ts';
import { HitCountService } from './services/hit-count.service.ts';
import { OverlayService } from './services/overlay.service.ts';
import { PreviewService, type PreviewTileSink } from './services/preview.service.ts';
import { CloudPreviewService, type CloudPreviewSink } from './services/cloud-preview.service.ts';

export const BRIDGE = new InjectionToken<BundleEditorBridge>('BRIDGE');

/** ProjectStore が呼ぶ時に今の client を引く(BundleSession との循環を避ける)。 */
export interface ClientRef {
  get: () => ReaderClient | null;
  getCurrent: () => ReaderClient | null;
}
export const CLIENT_REF = new InjectionToken<ClientRef>('CLIENT_REF');

/**
 * 編集がプロセスの外と話す口(読み取りプロセスのマスクの op と preload の書き出しの口。詳細設計 §3.13・§3.14)。
 * 要求は今の ReaderClient の maskOverlay など、書き出しは window.bundleEditor の口(BRIDGE)。
 */
export interface EditPorts {
  readonly requests: MaskRequests;
  readonly exporter: ExportBridge;
}
export const EDIT_PORTS = new InjectionToken<EditPorts>('EDIT_PORTS');

/** プレビューのタイルを差し替える口(ビューができたら Viewport が入れる)。 */
export interface PreviewSinkRef {
  sink: PreviewTileSink | null;
}
export const PREVIEW_SINK = new InjectionToken<PreviewSinkRef>('PREVIEW_SINK');

/** 点群のプレビューの判定を当てる口(ビューができたら Viewport が入れる。詳細設計 §4.52)。 */
export interface CloudPreviewSinkRef {
  sink: CloudPreviewSink | null;
}
export const CLOUD_PREVIEW_SINK = new InjectionToken<CloudPreviewSinkRef>('CLOUD_PREVIEW_SINK');

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideTransloco({
      config: { availableLangs: ['ja'], defaultLang: 'ja', fallbackLang: 'ja', reRenderOnLangChange: false, prodMode: true },
      loader: AppTranslocoLoader,
    }),
    provideAppInitializer(() => firstValueFrom(inject(TranslocoService).load('ja'))),
    { provide: BRIDGE, useFactory: () => getBridge(window as unknown as { bundleEditor?: BundleEditorBridge }) },
    { provide: ReaderPortReceiver, useFactory: () => new ReaderPortReceiver(window as never) },
    { provide: CloudSettings, useFactory: () => new CloudSettings() },
    { provide: CloudViewService, useFactory: () => new CloudViewService() },
    {
      provide: AppInfoService,
      useFactory: () => {
        const i18n = inject(I18nService);
        return new AppInfoService({ bridge: inject(BRIDGE), t: (key, params) => i18n.t(key, params) });
      },
    },
    { provide: NavigationService, useFactory: () => new NavigationService() },
    { provide: ErrorMessageService, useFactory: () => {
      const i18n = inject(I18nService);
      return new ErrorMessageService((key, params) => i18n.t(key, params));
    } },
    { provide: CLIENT_REF, useFactory: (): ClientRef => ({ get: () => null, getCurrent: () => null }) },
    {
      provide: EDIT_PORTS,
      useFactory: (): EditPorts => {
        const session = inject(BundleSession);
        return {
          requests: readerMaskRequests({ client: () => session.client(), summary: () => session.summary() }),
          exporter: inject(BRIDGE),
        };
      },
    },
    { provide: PREVIEW_SINK, useFactory: (): PreviewSinkRef => ({ sink: null }) },
    { provide: CLOUD_PREVIEW_SINK, useFactory: (): CloudPreviewSinkRef => ({ sink: null }) },
    {
      provide: CloudPreviewService,
      useFactory: () => {
        const edit = inject(EditStore);
        const sink = inject(CLOUD_PREVIEW_SINK);
        return new CloudPreviewService({ requests: inject(EDIT_PORTS).requests, value: () => edit.value(), sink: () => sink.sink });
      },
    },
    {
      provide: EditStore,
      useFactory: () => {
        const i18n = inject(I18nService);
        return new EditStore({ project: inject(ProjectStore), volumeLabel: () => i18n.t('edit.volumeLabel'), mask2dLabel: () => i18n.t('edit.mask2dLabel') });
      },
    },
    {
      provide: MaskThumbService,
      useFactory: () => {
        const edit = inject(EditStore);
        const session = inject(BundleSession);
        const nav = inject(NavigationService);
        const view = inject(EditViewRef);
        const service = new MaskThumbService({
          value: () => edit.value(),
          summary: () => session.summary(),
          client: () => session.client(),
          cloudMode: () => nav.mode() === 'cloud',
          renderVolume: (volume, size) => view.controller?.renderVolumeThumb(volume, size) ?? null,
          cropTiles: cropTilesInBrowser,
          encode: encodeJpegInBrowser,
        });
        // 保存の後に隣へ書く(§2.33.5)。
        inject(ProjectStore).onSaved((path) => service.save(path));
        return service;
      },
    },
    {
      provide: OverlayService,
      useFactory: () => {
        const edit = inject(EditStore);
        return new OverlayService({ requests: inject(EDIT_PORTS).requests, value: () => edit.value() });
      },
    },
    {
      provide: HitCountService,
      useFactory: () => {
        const edit = inject(EditStore);
        return new HitCountService({ requests: inject(EDIT_PORTS).requests, value: () => edit.value() });
      },
    },
    {
      provide: PreviewService,
      useFactory: () => {
        const edit = inject(EditStore);
        const session = inject(BundleSession);
        const sink = inject(PREVIEW_SINK);
        return new PreviewService({
          requests: inject(EDIT_PORTS).requests,
          value: () => edit.value(),
          summary: () => session.summary(),
          decode: (tile) => createImageBitmap(new Blob([tile.data as Uint8Array<ArrayBuffer>], { type: tile.mime }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }),
          sink: () => sink.sink,
        });
      },
    },
    {
      provide: ExportSession,
      useFactory: () => {
        const ports = inject(EDIT_PORTS);
        const session = inject(BundleSession);
        const exportSession = new ExportSession({
          exporter: ports.exporter,
          requests: ports.requests,
          project: inject(ProjectStore),
          edit: inject(EditStore),
          hitCount: inject(HitCountService),
          session,
        });
        // ヘルパーの状態は今の読み取りプロセスの maskService の知らせ(§3.13)。読み取りプロセスが無い間は unavailable、知らせの前は starting。
        let off: (() => void) | null = null;
        effect(() => {
          const client = session.client();
          untracked(() => {
            off?.();
            off = null;
            if (client === null) {
              exportSession.serviceState.set('unavailable');
              return;
            }
            exportSession.serviceState.set(client.maskServiceState ?? 'starting');
            off = client.onMaskService((state) => exportSession.serviceState.set(state));
          });
        });
        return exportSession;
      },
    },
    {
      provide: BundleSession,
      useFactory: () => {
        const bridge = inject(BRIDGE);
        const receiver = inject(ReaderPortReceiver);
        const project = inject(ProjectStore);
        const ref = inject(CLIENT_REF);
        const session = new BundleSession({ bridge, waitForPort: (g) => receiver.waitFor(g) as Promise<ClientPort>, project });
        ref.get = () => session.activeClient;
        ref.getCurrent = () => session.client();
        return session;
      },
    },
    {
      // データセットの色は serial ごとにレンダラの localStorage へ覚える(詳細設計 §2.17)。
      provide: DatasetStyleService,
      useFactory: () => new DatasetStyleService({ summary: inject(BundleSession).summary, storage: window.localStorage }),
    },
    {
      // 背景色はレンダラの localStorage へ覚える(詳細設計 §2.29)。
      provide: ViewBackgroundService,
      useFactory: () => new ViewBackgroundService({ storage: window.localStorage }),
    },
    {
      // 上面図の色の選択もレンダラの localStorage へ覚える(詳細設計 §4.75.9)。
      provide: TopViewColorService,
      useFactory: () => new TopViewColorService({ storage: window.localStorage }),
    },
    {
      // 重なりの整理の ON / OFF もレンダラの localStorage へ覚える(詳細設計 §4.73)。
      provide: CloudOverlapService,
      useFactory: () => new CloudOverlapService({ storage: window.localStorage }),
    },
    {
      provide: FloorService,
      useFactory: () => new FloorService({ summary: inject(BundleSession).summary, nav: inject(NavigationService) }),
    },
    {
      provide: ProjectStore,
      useFactory: () => {
        const bridge = inject(BRIDGE);
        const ref = inject(CLIENT_REF);
        return new ProjectStore({
          projectSave: (args) => {
            const client = ref.get();
            if (client === null) return Promise.reject(new Error('読み取りプロセスがありません'));
            return client.request('projectSave', args, 'current');
          },
          projectOpen: (path) => {
            const client = ref.getCurrent();
            if (client === null) return Promise.reject(new Error('読み取りプロセスがありません'));
            return client.request('projectOpen', { path }, 'current');
          },
          saveProjectDialog: (p) => bridge.saveProjectDialog(p),
          openProjectDialog: () => bridge.openProjectDialog(),
          setDirty: (d) => bridge.setDirty(d),
        });
      },
    },
  ],
};
