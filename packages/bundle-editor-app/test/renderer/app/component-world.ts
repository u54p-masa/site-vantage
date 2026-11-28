// 部品の試験の共通(test-unit/app-blur-settings.yml の UT-910〜UT-914)。TestBed を使わず、root の範囲の環境の Injector で部品のクラスを作る
// (テンプレートは描かない。配線はテンプレートの原文を照らす)。ProjectStore・EditStore は実物を偽の口でつなぐ(UT-500〜UT-502 と同じ)。
import '@angular/compiler';
import {
  createEnvironmentInjector,
  ElementRef,
  Injector,
  provideZonelessChangeDetection,
  runInInjectionContext,
  ɵINJECTOR_SCOPE as INJECTOR_SCOPE,
  type EnvironmentInjector,
  type Provider,
} from '@angular/core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { EditStore } from '../../../src/renderer/services/edit-store.service.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { ProjectStore } from '../../../src/renderer/services/project-store.service.ts';
import { t } from '../edit/fixtures.ts';
import { fakeProjectDeps } from '../services/fakes.ts';

export const P = '/d/s.mask.json';

export interface World {
  readonly project: ProjectStore;
  readonly edit: EditStore;
  /** ProjectStore.setValue の呼び出し。 */
  readonly setValues: unknown[];
  readonly i18n: Pick<I18nService, 't'>;
  create<T>(make: () => T, providers?: Provider[]): T;
  value(): ProjectValue;
}

/** value を保存した時点とした閲覧の ProjectStore と実物の EditStore。 */
export function world(value: ProjectValue): World {
  const { deps } = fakeProjectDeps();
  const project = new ProjectStore(deps);
  project.applyProbe({ kind: 'opened', defaultPath: P, path: P, value, migration: null }, '/d/s.bundle', value.source as never);
  const setValues: unknown[] = [];
  const original = project.setValue.bind(project);
  project.setValue = (v: unknown): void => {
    setValues.push(v);
    original(v);
  };
  const edit = new EditStore({ project, volumeLabel: () => 'ボリューム', mask2dLabel: () => 'Panoマスク' });
  const i18n: Pick<I18nService, 't'> = { t: (key, params) => t(key, params) };
  return {
    project,
    edit,
    setValues,
    i18n,
    value: () => project.value() as ProjectValue,
    create<T>(make: () => T, providers: Provider[] = []): T {
      const injector = createEnvironmentInjector(
        [
          { provide: INJECTOR_SCOPE, useValue: 'root' },
          provideZonelessChangeDetection(),
          { provide: ElementRef, useValue: new ElementRef({}) },
          { provide: ProjectStore, useValue: project },
          { provide: EditStore, useValue: edit },
          { provide: I18nService, useValue: i18n },
          ...providers,
        ],
        Injector.NULL as EnvironmentInjector,
      );
      return runInInjectionContext(injector, make);
    },
  };
}

/** 部品の原文。 */
export function source(name: string): string {
  return readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app', name), 'utf8');
}

/** テンプレートの中の、属性 attr を持つ開きタグ(1 つ)。 */
export function tagWith(src: string, attr: string): string {
  const at = src.indexOf(attr);
  if (at < 0) throw new Error(`見つからない: ${attr}`);
  const start = src.lastIndexOf('<', at);
  return src.slice(start, src.indexOf('>', at) + 1);
}

/** 値の入力の偽物(commit の受け手が読む value だけ)。 */
export function inputOf(value: string): HTMLInputElement {
  return { value } as HTMLInputElement;
}
