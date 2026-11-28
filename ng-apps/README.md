# ng-apps(rvc からの写し)

rvc リポジトリの `ng-apps/` のうち、SiteVantage が参照している分だけを、rvc と同じパスに写して置いたもの。写した元は rvc の `site-vantage` ブランチのコミット `59b1ebf8d`(2026-11-28)。

**ここのファイルは書き換えない。** rvc の側の中身と同じであることに意味がある。

## 1. 中身

| ファイル | 何に使うか |
|---|---|
| `occt-import-js-0.0.23-4gb.3.tgz` | SiteVantage の依存(CAD 変換の wasm)。`site-vantage/package.json` が `file:` で参照する |
| `projects/lib/styles/_tokens.scss`・`_base.scss` | SiteVantage のスタイルが `@use` する共有の配色と土台 |
| `package-lock.json` | 単体試験が、SiteVantage の依存の版(fflate・urdf-loader・web-ifc)が rvc と同じことを確かめるのに読む |
| `projects/lib/src/lib/tooltip/tooltip.ts` | 単体試験が、ツールチップの作りが rvc の共有の部品と同じことを確かめるのに読む |
| `projects/mmview2/` の下の辞書・ソース | 単体試験が、SiteVantage の文言・アイコン・スタイルが mmview2 と同じことを確かめるのに読む |

上の 2 行はビルドに要る。下の 3 行は試験の期待値として読むだけで、ビルドには入らない。

## 2. 試験の期待値としての扱い

SiteVantage には、mmview2 と同じ操作・同じ見た目にそろえた機能(スペースクリア、3D モデルの配置、干渉チェック、計測など)があり、単体試験が mmview2 の辞書やソースを読んで値が同じことを確かめている。rvc の外へ出たので、その時点の mmview2 の中身をここに写して、試験の期待値にしている。

- SiteVantage の側の文言やアイコンを意図せず変えると、試験が落ちて気づける。
- rvc の mmview2 がその後に変わっても、ここは追従しない。追従させるときは、rvc の新しいコミットから同じパスのファイルを写し直し、上の「写した元」のコミットを書き換える。
- mmview2 とそろえるのをやめる機能は、その試験の期待値を SiteVantage の側の値に書き換えて、ここのファイルを消す。
