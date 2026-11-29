// instance-store.ts(詳細設計 §5.9、機能設計 §2.4.1)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { InstanceStore, normalizeInstanceUrl } from '../../src/main/instance-store.ts';
import { SETTINGS_FILE, SettingsStore } from '../../src/main/settings-store.ts';
import { TOKENS_FILE } from '../../src/main/token-store.ts';
import { makeBackend } from './backend-harness.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();
const invalid = { ok: false, kind: 'invalidUrl' };
const notHttps = { ok: false, kind: 'notHttps' };

describe('normalizeInstanceUrl', () => {
  it('UT-120 接続先の URL を origin と末尾の / を除いたパスの形にする', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['https://IVION.Example/', 'https://ivion.example'],
      ['https://ivion.example', 'https://ivion.example'],
      ['https://ivion.example:8443/', 'https://ivion.example:8443'],
      ['https://ivion.example/app/', 'https://ivion.example/app'],
      ['https://ivion.example/app', 'https://ivion.example/app'],
    ];
    for (const [input, url] of cases) expect(normalizeInstanceUrl(input), input).toEqual({ ok: true, url });
  });
  it('前後の空白を除く', () => {
    expect(normalizeInstanceUrl(' https://a.example.com ')).toEqual({ ok: true, url: 'https://a.example.com' });
  });
  it('UT-121 解釈できない URL・ユーザー情報・クエリ・フラグメントは invalidUrl', () => {
    for (const u of ['', 'ivion.example', 'https://', 'https://u:p@ivion.example', 'https://u@ivion.example', 'https://ivion.example?a=1', 'https://ivion.example#x', 'https://ivion.example/?', 'https://ivion.example/#']) {
      expect(normalizeInstanceUrl(u), u).toEqual(invalid);
    }
  });
  it('UT-122 https でなければ notHttps', () => {
    for (const u of ['http://ivion.example', 'ftp://ivion.example', 'file:///x', 'http://127.0.0.1:1234']) expect(normalizeInstanceUrl(u), u).toEqual(notHttps);
  });
  it('UT-123 http のループバックの例外は差し込み口の条件のときの 127.0.0.1 だけ', () => {
    expect(normalizeInstanceUrl('http://127.0.0.1:1234', true)).toEqual({ ok: true, url: 'http://127.0.0.1:1234' });
    expect(normalizeInstanceUrl('http://127.0.0.1:8000/iv', true)).toEqual({ ok: true, url: 'http://127.0.0.1:8000/iv' });
    for (const u of ['http://localhost:1234', 'http://127.0.0.2:1234', 'http://ivion.example']) expect(normalizeInstanceUrl(u, true), u).toEqual(notHttps);
  });
  it('UT-W44 URL の検証で new URL の投げる例外を受ける', () => {
    for (const u of ['https://[bad', 'http://[bad']) expect(normalizeInstanceUrl(u), u).toEqual(invalid);
  });
});

describe('InstanceStore', () => {
  const make = () => {
    const d = tmp();
    let n = 0;
    return { d, store: new InstanceStore(new SettingsStore(d), { newId: () => `id${++n}` }) };
  };
  it('UT-124 正規化した形で重複を判定する', () => {
    const { store } = make();
    expect(store.add('https://ivion.example/').ok).toBe(true);
    expect(store.add('https://IVION.example')).toEqual({ ok: false, kind: 'duplicate' });
    expect(store.list()).toHaveLength(1);
    expect(store.add('https://ivion.example/app').ok).toBe(true);
    expect(store.list()).toHaveLength(2);
  });
  it('UT-125 追加は UUID を発番し、表示名の既定はホスト名で、再起動後も残る', () => {
    const d = tmp();
    const store = new InstanceStore(new SettingsStore(d));
    const a = store.add('https://a.example/iv/');
    const b = store.add('https://b.example', '現場 A');
    if (!a.ok || !b.ok) throw new Error('追加に失敗');
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    expect(a.instance.id).toMatch(uuid);
    expect(b.instance.id).toMatch(uuid);
    expect(a.instance.id).not.toBe(b.instance.id);
    expect(a.instance.name).toBe('a.example');
    expect(b.instance.name).toBe('現場 A');
    expect(new InstanceStore(new SettingsStore(d)).list()).toEqual([a.instance, b.instance]);
  });
  it('表示名の空白は無いものとして扱う', () => {
    const { store } = make();
    expect(store.add('https://a.example.com/iv/', '  ')).toEqual({ ok: true, instance: { id: 'id1', url: 'https://a.example.com/iv', name: 'a.example.com' } });
    expect(store.add('https://b.example.com', ' B ')).toMatchObject({ ok: true, instance: { name: 'B' } });
  });
  it('無い ID の削除は偽', () => {
    const { store } = make();
    store.add('https://a.example.com');
    expect(store.remove('none')).toBe(false);
    expect(store.remove('id1')).toBe(true);
    expect(store.list()).toEqual([]);
  });
  it('UT-126 削除は接続先とそのインスタンスのトークンを消す', async () => {
    const d = tmp();
    const m = makeBackend(d);
    const a = m.b.instancesAdd('https://site-a.example', 'NAME_A');
    const b = m.b.instancesAdd('https://site-b.example', 'NAME_B');
    m.tokens.save(a.id, 'refresh-a');
    m.tokens.save(b.id, 'refresh-b');
    m.b.instancesRemove(a.id);
    const settings = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    const tokens = readFileSync(join(d, TOKENS_FILE), 'utf8');
    for (const v of ['https://site-a.example', 'NAME_A', a.id]) {
      expect(settings).not.toContain(v);
      expect(tokens).not.toContain(v);
    }
    expect(settings).toContain('https://site-b.example');
    expect(settings).toContain('NAME_B');
    expect(tokens).toContain(b.id);
    const again = makeBackend(d);
    expect((await again.b.instancesList()).instances.map((i) => i.id)).toEqual([b.id]);
    expect(again.tokens.load(a.id)).toBeUndefined();
    expect(again.tokens.load(b.id)).toBe('refresh-b');
  });
});

describe('UT-809 インスタンスの削除はその行を同じ書き込みで消し、他のインスタンスの行は残す', () => {
  it('A を削除すると (B, 1) だけが残り、書き込みは 1 回', () => {
    const d = tmp();
    const settings = new SettingsStore(d);
    let n = 0;
    const store = new InstanceStore(settings, { newId: () => ['A', 'B'][n++]! });
    store.add('https://a.example');
    store.add('https://b.example');
    const box = { center: [0, 0, 0] as const, size: [1, 1, 1] as const, yaw: 0 };
    for (const [instanceId, siteId] of [['A', 1], ['A', 2], ['B', 1]] as const) settings.patch({ crop: { instanceId, siteId, box } });
    // 削除の書き込みは setInstances の 1 回で、その書き込みが行も落とす。
    const write = vi.spyOn(settings, 'setInstances');
    expect(store.remove('A')).toBe(true);
    expect(write).toHaveBeenCalledOnce();
    expect(settings.settings.crops).toEqual([{ instanceId: 'B', siteId: 1, box }]);
    expect(new SettingsStore(d).settings.crops).toEqual([{ instanceId: 'B', siteId: 1, box }]);
    expect(JSON.parse(readFileSync(join(d, SETTINGS_FILE), 'utf8')).crops).toHaveLength(1);
  });
});
