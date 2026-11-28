// scripts/package/linux-config.ts・fetch.ts の OS の引数・stage.ts の target(詳細設計 §29.2・§29.3・§29.7)。
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builderConfig } from '../../../scripts/package/builder-config.ts';
import { electronArtifact } from '../../../scripts/package/fetch.ts';
import { APPIMAGE_TOOLSET, LINUX_ARTIFACT_EXTRAS, LINUX_TARGET, appImageName, debName, linuxBuilderConfig } from '../../../scripts/package/linux-config.ts';
import { createBuildInfo, type RunLike } from '../../../scripts/package/stage.ts';

const input = { work: '/w', electronVersion: '44.7.2', electronDist: '/c' };

describe('UT-3900 linuxBuilderConfig は Linux の dir を作らせ、静的な runtime と成果物の名前を決める', () => {
  const c = linuxBuilderConfig(input);

  it('Linux の dir の x64 と、.desktop に --no-sandbox を書かせない設定', () => {
    expect(c.linux?.target).toEqual([{ target: 'dir', arch: ['x64'] }]);
    expect(c.linux?.executableArgs).toEqual([]);
    expect(c.linux?.category).toBe('Graphics');
    expect(c.linux?.maintainer).toMatch(/^.+ <.+@.+>$/);
  });

  it('静的な runtime の道具と成果物の名前', () => {
    expect(c.toolsets?.appimage).toBe(APPIMAGE_TOOLSET);
    expect(APPIMAGE_TOOLSET).toBe('1.0.3');
    expect(c.appImage?.artifactName).toBe('site-vantage-${version}-linux-x86_64.${ext}');
    expect(c.deb?.artifactName).toBe('site-vantage_${version}_amd64.${ext}');
  });

  it('.deb に要る説明・homepage・author を足す', () => {
    const m = c.extraMetadata as Record<string, unknown>;
    expect(typeof m['description']).toBe('string');
    expect(m['homepage']).toMatch(/^https:\/\//);
    expect(m['author']).toMatchObject({ name: expect.any(String), email: expect.stringContaining('@') });
  });

  it('置き場・同梱・Electron は Windows と同じで、Windows の口・署名・publish が無い', () => {
    const win = builderConfig(input);
    expect(c.extraResources).toEqual(win.extraResources);
    expect(c.directories).toEqual(win.directories);
    expect(c.electronDist).toBe('/c');
    expect(c.projectDir).toBe(join('/w', 'app'));
    expect('win' in c).toBe(false);
    expect('forceCodeSigning' in c).toBe(false);
    expect(c.publish).toBeNull();
    expect(c.npmRebuild).toBe(false);
    expect(c.executableName).toBe('site-vantage');
  });

  it('AppImage の中で元に無くてよいものは electron-builder が足すものだけ', () => {
    const extra = (p: string): boolean => LINUX_ARTIFACT_EXTRAS.some((re) => re.test(p));
    for (const p of ['AppRun', 'site-vantage.desktop', 'site-vantage.png', '.DirIcon', 'usr/lib/libXss.so.1']) expect(extra(p), p).toBe(true);
    for (const p of ['site-vantage', 'resources/app/package.json', 'x/AppRun', 'usrx']) expect(extra(p), p).toBe(false);
  });
});

describe('UT-3901 成果物の名前と出自の記録の target', () => {
  it('AppImage と .deb の名前', () => {
    expect(appImageName('0.1.0')).toBe('site-vantage-0.1.0-linux-x86_64.AppImage');
    expect(debName('0.1.0')).toBe('site-vantage_0.1.0_amd64.deb');
  });

  it('createBuildInfo の target は既定 win32-x64、指定すれば linux-x64', async () => {
    const run: RunLike = async (_c, args) => ({ status: 0, stdout: args[0] === 'rev-parse' ? `${'a'.repeat(40)}\n` : '' });
    const base = { run, repoRoot: '/r', now: () => new Date('2026-11-05T00:00:00Z'), version: '0.1.0', electron: '44.7.2' };
    expect((await createBuildInfo(base)).target).toBe('win32-x64');
    expect((await createBuildInfo({ ...base, target: LINUX_TARGET })).target).toBe('linux-x64');
  });
});

describe('UT-3902 electronArtifact は OS の引数で zip の名前を替え、既定は win32', () => {
  it('既定と linux', () => {
    const win = electronArtifact('/c', '44.7.2');
    const linux = electronArtifact('/c', '44.7.2', 'linux');
    expect(win.fileName).toBe('electron-v44.7.2-win32-x64.zip');
    expect(linux.fileName).toBe('electron-v44.7.2-linux-x64.zip');
    expect(linux.dir).toBe(win.dir);
    expect(linux.baseUrl).toBe(win.baseUrl);
  });
});
