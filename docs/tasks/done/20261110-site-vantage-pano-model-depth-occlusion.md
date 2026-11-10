---
id: 20261110-site-vantage-pano-model-depth-occlusion
type: feature-modify
title: SiteVantage — パノラマの表示で壁の向こうの 3D モデルを奥行きの画像で隠し、再配置のモードからもパノラマの表示へ入れるようにする
feature: site-vantage
target: site-vantage/src/renderer/view/pano-view-controller.ts、site-vantage/src/renderer/view/site-view-controller.ts、site-vantage/src/renderer/app/viewport.ts
status: done
created: 2026-11-10
flow: impl-first
interactive: false
issue: "2026-11-10 ユーザー指示「デプス画像を使って壁の向こうのモデルは見えなくしてほしいです。これもmmview2と同様にしたいです。」「再配置のモードの間は、パノラマの表示へ入れません。この制約は外してください」"
---

# SiteVantage — パノラマの表示で壁の向こうの 3D モデルを隠す

## 1. 要望

- パノラマの表示で、写真の奥行き(デプス画像)より奥にある 3D モデルを描かない。mmview2(IVION の描画)と同じ見え方にする。
- 3D モデルの再配置のモードの間でもパノラマの表示へ入れるようにする(REQ-310 の制約を外す)。

## 2. 決めたこと(推奨で決定)

- 隠す対象と隠し方(どの物を隠すか・境目の寄せ・半透明にするか消すか)は IVION 12.1.6 の描画(mmview2 で見える形)に合わせる。
- 選んでいるモデルのギズモは隠さない(点群の表示と同じく常に手前)。
- クリックの当たりは見え方と一致する(隠れた所は当たらない)。

## 3. フェーズ

- [x] 要件・機能設計・詳細設計の更新
- [x] 実装 + 単体試験
- [x] 機能試験(E2E)
- [x] 取り込み・記録

## 4. 記録

### 4.1. IVION 12.1.6 で確かめたこと

- 写真の球のシェーダ `imageFS`(`ImageMaterial`)が奥行きの画像の距離に 0.1 m(`// add a safety margin`)を足して `gl_FragDepthEXT` に書く。値の無い画素は最も遠い深度にして隠さない。
- IFC・CAD は同じ scene に入り、普通の深度の比較で隠れる(半透明の重ね描きは無い)。「Disable depth test」(`setUnoccludedRendering`)で隠さなくできるが、既定は隠す。
- 計測は隠さず、奥の所を灰色 0xC2C2C3・不透明度 0.6 で描き分ける。POI は深度を消した overlayScene に描き、印ごとに出し入れする。

### 4.2. 対処

- 担当(opus)が別の作業ツリーで実装し(17413123b)、調整役が site-vantage へ取り込んだ(2a0bd4e2a)。
- 3D 表示のシーンに奥行きの球(`PanoDepthSphere`、`pano-model-depth-sphere`、寄せ `PANO_MODEL_OCCLUDE_BIAS_M` = 0.1 m)を置き、深度を比べる物(3D モデルと選択の枠・メッシュ化の結果・部材・スペースクリアの面)を隠す。ギズモ・プレートの印・DOM の計測は隠さない。
- クリックの当たり(`panoHides`)も同じ 0.1 m の寄せにし、見え方と当たりを一致させた。パノラマの表示の間は POI の印の深度の比較を切る(隠れは今までどおり visibility_check の判定)。
- パノラマの表示へ入れない条件から 3D モデルの再配置のモードを外した(体積の計測・メッシュ化の面の選択は残す)。入っても戻ってもモードは続く。
- 要件 REQ-310・REQ-316、AC-1620・AC-1621、機能設計 §20.3.1・§20.3.2・§20.3.5、詳細設計 §21.4.19 ほか。単体試験 UT-4353〜UT-4357、機能試験 FT-2212(改め)・FT-2214(新設)。

### 4.3. 確認

- 担当: tsc(renderer・test・node)と本番ビルド(`--test-hooks`)は exit 0。`test/renderer` 267 ファイル 3,210 件 pass。E2E は pano-occlusion 8・pano-map 7・model3d 12・pano-marks 3・pano-wipe 1 件 pass。奥行きの球と条件を戻した版で FT-2212(向こうのモデルが 49/49 画素で橙)と FT-2214(入れない)が落ちることを確かめた。
- 担当の枝は site-vantage の HEAD(84deb07bb)から始めたので、取り込みで中身は変わらない。取り込んだ後は文書の検査(`check_docs_yaml`・`check_unit_test_ids`・`check_doc_links`・`check_test_results`)を流して exit 0。

### 4.4. 残した課題

- 計測は DOM の重ねなので隠さず、IVION の奥の灰色の描き分けもしていない。
- スペースクリアの面はパノラマの表示でも隠れる(IVION の volume clipping は隠れない)。
- 奥行きの画像が届く前と、パノラマを切り替える演出の途中は隠さない。
- IVION の「Disable depth test」に当たる切り替えは無い。
