// レンダラの構成。サービスは Angular に依らないクラスにして、ここで依存を渡して作る(試験でクラスを直接作るため)。
import { InjectionToken, inject, provideAppInitializer, provideZonelessChangeDetection, type ApplicationConfig } from '@angular/core';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { BundleEditorBridge } from '../shared/bridge-api.ts';
import { getBridge } from './services/bridge.service.ts';
import { BundleSession } from './services/bundle-session.service.ts';
import { CloudSettings } from './services/cloud-settings.service.ts';
import { ErrorMessageService } from './services/error-message.service.ts';
import { AppTranslocoLoader, I18nService } from './services/i18n.service.ts';
import { NavigationService } from './services/navigation.service.ts';
import { ProjectStore } from './services/project-store.service.ts';
import { ReaderPortReceiver } from './services/reader-port-receiver.service.ts';
import type { ClientPort, ReaderClient } from './services/reader-client.service.ts';

export const BRIDGE = new InjectionToken<BundleEditorBridge>('BRIDGE');

/** ProjectStore が呼ぶ時に今の client を引く(BundleSession との循環を避ける)。 */
export interface ClientRef {
  get: () => ReaderClient | null;
  getCurrent: () => ReaderClient | null;
}
export const CLIENT_REF = new InjectionToken<ClientRef>('CLIENT_REF');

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
    { provide: NavigationService, useFactory: () => new NavigationService() },
    { provide: ErrorMessageService, useFactory: () => {
      const i18n = inject(I18nService);
      return new ErrorMessageService((key, params) => i18n.t(key, params));
    } },
    { provide: CLIENT_REF, useFactory: (): ClientRef => ({ get: () => null, getCurrent: () => null }) },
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
