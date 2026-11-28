// 接続先の一覧と URL の検証(詳細設計 §5.9、機能設計 §2.4.1)。追加の時点では接続を試さない。
import { randomUUID } from 'node:crypto';
import type { ErrorKind } from '../shared/result.ts';
import type { InstanceRecord, SettingsStore } from './settings-store.ts';

export type NormalizedUrl = { readonly ok: true; readonly url: string } | { readonly ok: false; readonly kind: Extract<ErrorKind, 'invalidUrl' | 'notHttps'> };

/** 保存する形は origin + 末尾の / を除いたパス。allowLoopbackHttp は試験の口(詳細設計 §3.4)だけが真にする。 */
export function normalizeInstanceUrl(input: string, allowLoopbackHttp = false): NormalizedUrl {
  const text = input.trim();
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return { ok: false, kind: 'invalidUrl' };
  }
  // 空のクエリ・フラグメント(末尾の ? と #)は URL の値に残らないので原文でも見る。
  if (parsed.username !== '' || parsed.password !== '' || text.includes('?') || text.includes('#')) return { ok: false, kind: 'invalidUrl' };
  const loopback = allowLoopbackHttp && parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !loopback) return { ok: false, kind: 'notHttps' };
  if (parsed.hostname === '') return { ok: false, kind: 'invalidUrl' };
  return { ok: true, url: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}` };
}

export type AddResult = { readonly ok: true; readonly instance: InstanceRecord } | { readonly ok: false; readonly kind: Extract<ErrorKind, 'invalidUrl' | 'notHttps' | 'duplicate'> };

export class InstanceStore {
  readonly #settings: Pick<SettingsStore, 'instances' | 'setInstances'>;
  readonly #newId: () => string;
  readonly #allowLoopbackHttp: boolean;

  constructor(settings: Pick<SettingsStore, 'instances' | 'setInstances'>, options: { readonly newId?: () => string; readonly allowLoopbackHttp?: boolean } = {}) {
    this.#settings = settings;
    this.#newId = options.newId ?? randomUUID;
    this.#allowLoopbackHttp = options.allowLoopbackHttp === true;
  }

  list(): readonly InstanceRecord[] {
    return this.#settings.instances;
  }

  get(id: string): InstanceRecord | undefined {
    return this.#settings.instances.find((i) => i.id === id);
  }

  add(url: string, name?: string): AddResult {
    const normalized = normalizeInstanceUrl(url, this.#allowLoopbackHttp);
    if (!normalized.ok) return normalized;
    if (this.#settings.instances.some((i) => i.url === normalized.url)) return { ok: false, kind: 'duplicate' };
    const label = name?.trim() ?? '';
    const instance: InstanceRecord = { id: this.#newId(), url: normalized.url, name: label === '' ? new URL(normalized.url).hostname : label };
    this.#settings.setInstances([...this.#settings.instances, instance]);
    return { ok: true, instance };
  }

  /** 無い ID は偽。 */
  remove(id: string): boolean {
    if (this.get(id) === undefined) return false;
    this.#settings.setInstances(this.#settings.instances.filter((i) => i.id !== id));
    return true;
  }
}
