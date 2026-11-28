// Ubuntu(x64)向けの electron-builder の設定と成果物の名前(詳細設計 §29.3・§29.7)。
// Windows の builderConfig と同じ置き場・同梱を使い、Linux の dir(展開済みフォルダ)までを作らせる。
// AppImage と .deb は入口(package-linux.ts)が作り済みのフォルダ(prepackaged)から targets を替えて作らせる。
import type { Configuration } from 'electron-builder';
import { builderConfig, type BuilderConfig, type BuilderConfigInput } from './builder-config.ts';

/** 出自の記録の target。 */
export const LINUX_TARGET = 'linux-x64';
/** electron-builder の AppImage の道具の版(静的にリンクした runtime。libfuse2 に頼らない)。 */
export const APPIMAGE_TOOLSET = '1.0.3';
/** .deb の Maintainer(.deb は名前とメールの形を求める)。 */
export const LINUX_MAINTAINER = 'SiteVantage <umeda@kke.co.jp>';
/** .deb の制御情報に要るアプリの説明(electron-builder は package.json の homepage と author が無いと .deb を作らない)。 */
export const LINUX_METADATA = {
  description: 'SiteVantage — IVION のサイトの点群表示',
  homepage: 'https://www.kke.co.jp/',
  author: { name: 'SiteVantage', email: 'umeda@kke.co.jp' },
} as const;

/** AppImage の名前(electron-builder の artifactName の形と、版を入れた形)。 */
export const APPIMAGE_ARTIFACT = 'site-vantage-${version}-linux-x86_64.${ext}';
export const DEB_ARTIFACT = 'site-vantage_${version}_amd64.${ext}';
export const appImageName = (version: string): string => `site-vantage-${version}-linux-x86_64.AppImage`;
export const debName = (version: string): string => `site-vantage_${version}_amd64.deb`;

/** AppImage を開いた中で、包みを入れたフォルダに無くてよいもの(electron-builder が足す。詳細設計 §29.6)。 */
export const LINUX_ARTIFACT_EXTRAS: readonly RegExp[] = [/^AppRun$/, /^site-vantage\.desktop$/, /^site-vantage\.png$/, /^\.DirIcon$/, /^usr\//];

export function linuxBuilderConfig(input: BuilderConfigInput): BuilderConfig {
  // Windows の設定から Windows の口だけを外す(置き場・同梱・依存を作り直さない値は同じ)。
  const { win: _win, forceCodeSigning: _sign, ...base } = builderConfig(input);
  const linux: Configuration['linux'] = {
    target: [{ target: 'dir', arch: ['x64'] }],
    category: 'Graphics',
    synopsis: 'SiteVantage',
    maintainer: LINUX_MAINTAINER,
    // 既定の --no-sandbox を .desktop に書かせない(AppImage は起動の包み、.deb は postinst が決める。機能設計 §28.2)。
    executableArgs: [],
  };
  return {
    ...base,
    linux,
    appImage: { artifactName: APPIMAGE_ARTIFACT },
    deb: { artifactName: DEB_ARTIFACT },
    toolsets: { appimage: APPIMAGE_TOOLSET },
    extraMetadata: { ...LINUX_METADATA },
  };
}
