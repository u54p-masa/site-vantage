---
id: 20261104-site-vantage-pano-map
type: feature-add
title: SiteVantage — 点群とパノラマの表示の切り替えと、2D フロアマップの表示
feature: site-vantage
target: site-vantage/(main のパノラマ画像とグリッドマップの読み出し、renderer のパノラマの表示・切り替え・小さな地図)
status: doing
created: 2026-11-04
issue: "2026-11-04 のユーザー指示「bundle-editor のように、パノラマ表示と点群表示を切り替えられるようにして、あと 2D フロアマップを表示して」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 点群とパノラマの表示の切り替えと、2D フロアマップ(機能追加)

## 1. やりたいこと

bundle-editor と同じように、3D 表示の中で点群の表示とパノラマの表示を切り替えられるようにする。あわせて、2D のフロアマップを 3D 表示に重ねて出す。作業は `site-vantage-pano-map` ブランチ(worktree `.claude/worktrees/sv-panomap`)で行う。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- bundle-editor のように、パノラマ表示と点群表示を切り替えられるようにする。
- 2D フロアマップを表示する。

オーケストレータが置いた前提(推奨案。ユーザーが後で変えられる):

- パノラマの表示へは、点群の表示でパノラマの位置の印をダブルクリックする・右クリックのメニューの「パノラマで見る」を選ぶ・上部の切り替え(点群 / パノラマ)で入る。
- パノラマの表示ではその位置から 360° を見回す(ドラッグで向き、ホイールで画角)。隣のパノラマの印のクリックでそのパノラマへ移る。
- 点群へ戻ると、そのパノラマの位置と向きから点群を見る。パノラマへ入るときは点群の視線の向きを引き継ぐ。
- 画像は IVION の `.nvr`(キャッシュ・PIN 済みならオフラインでも)を main で復号する。AI の復号の部品を共用する。最初は粗い解像度を出し、細かいものに差し替える。
- 点群の半透明の重ねは、bundle-editor に無いため後回しにする。
- POI・計測・3D モデルはパノラマの表示では表示だけとし、編集しない。
- プレートの一覧で記録を選ぶと、その記録のパノラマを開いてプレートの方向へ向ける(§16.11.4 の保留を解く)。
- 2D フロアマップは IVION の `gridmap_filename` と `site_model` の階を使い、3D 表示の右下に重ねる小さな地図(開閉・拡大の切り替え付き)とする。今の視点の位置と向き・パノラマの位置の印・選んだ POI を描く。地図のクリックでそこへ視点を移し、パノラマの印のクリックでそのパノラマを開く。階は視点の高さから自動で選び、手でも選べる。PIN したサイトではオフラインでも出し、地図の無いサイトでは理由を出して出さない。
- 言葉と見た目: ja / en の辞書、dark / light のテーマ、mmview2 の風の UI に合わせる。
- 番号の帯: REQ-310〜329 / AC-640〜669 / 要件 §3.20・§4.20・§5.20・§6.20(`requirements/pano-map.md`)/ 機能設計 §20(`functional-design/pano-map.md`)/ 詳細設計 §21(`detailed-design/pano-map.md`)/ UT-2900〜2999・UT-W1600〜W1699(`test-unit/pano-map*.yml`)/ FT-1500〜1549(`test-functional/pano-map.yml`)。
- 進め方(ユーザーの方針): 総合試験仕様の作成・Codex レビュー・異常系と負荷・環境 K の試験は後でまとめて行う。機能試験仕様は正常系の分だけ書く。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計 — 要件 `requirements/pano-map.md`(REQ-310〜323・AC-640〜653)、機能設計 §20、詳細設計 §21、UI 図 `ui/pano-map.drawio`
- [x] 2. 単体試験仕様と正常系の機能試験仕様 — `test-unit/pano-map.yml`(70 件。UT-2900〜2970・UT-W1600〜W1604)、`test-functional/pano-map.yml`(FT-1500〜1509)
- [x] 3. 実装 → 単体試験
- [x] 4. 正常系の E2E の見本 — `e2e/pano-map.spec.ts`(3 本)と偽 IVION の地図棟 `e2e/fake-ivion/pano-map-site.ts`
- [ ] 5. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。パノラマの見え方と地図の重なりは実物で判断するため。
- 決定(推奨案で決めたもの):
  1. renderer へはパノラマの局所の向きの正距円筒の JPEG を渡し、撮影の向きはシェーダで当てる(main で軸を回さない)。粗い 1,024 px・細かい 4,096 px。復号は AI のラベル付けと同じ `pano-worker.mjs` の別の 1 本に足した要求 `viewPano` で行う(`readNvrLevel`・`buildEquirect`・`JpegEncoder` を共用)。
  2. 視点はパノラマの表示でも `CloudNavigator` の一人称の視点として持つ(計測のラベル・POI の印・投影の口をそのまま使い、点群へ戻ると撮影位置・向き・画角のまま)。
  3. 点群の半透明の重ねは bundle-editor に無いので作らない(要件 §6.20.3 の対象外)。
  4. 2D フロアマップは 3D 表示の左下(右下は体積と部材の凡例があるため)。座標の換算は体積の平面図の `plan-camera.ts` の `PlanView` を共用。小 240 × 180・大 480 × 360。
  5. グリッドマップの置き方は画像と同じ名前の `.yaml`(`resolution`・`origin`)とした(NavVis の `maps/map.2cm.*` の形。IVION の実データでの確かめは残り)。
  6. PIN は images の本文を「表示に要る項目だけ・storage_file_path はファイル名だけ」に削って残す(点群の側の記録に storage_prefix を置かない UT-484 の守りのため)。置き方の `.yaml` も残す。どちらも差分の確認には比べない。
  7. プレートの一覧で記録を選ぶと、代表の読み(無ければ最初の読み)のパノラマをプレートの中心へ向けて開き、開けなければこれまでどおり飛ぶ。
  8. 自動の階は、視点の高さの階にパノラマが無い(全体を見下ろす視点など)ときは水平に最も近いパノラマの階にした(見本で、全体を表示の視点が 2F の高さにあって空の階が出たため)。
  9. AI のラベル付けの層は同じ位置にパノラマの印を描くので、その間はこちらの印を描かずに当たりだけに使う。パノラマの表示の間は AI の印を出さない。
- 実装で見つけて直したもの: 写真の球の色(テクスチャを sRGB にするとシェーダが線形のまま出して暗くなった。`NoColorSpace` にして JPEG の値のまま描く。見本の中央の色の判定で発見)。
- 実装の後に足した決定: パノラマの表示の間は「通常 / ドールハウス」を押せず、「全体を表示」は点群の表示へ戻してから行う。ドールハウス表示の間に入ると表示の種類を通常へ戻す(機能設計 §20.3.4)。

### 4.1. 試験の結果(2026-11-04)

- vitest の全件: 5,153 件のうち 5,149 件が合格。落ちた 4 件は新しい変更が原因ではない: UT-2394・UT-2784(`test/inference/bim-ifc-webifc.test.ts`。この worktree に推論の部品の pytest の出力 `inference/tests/out/*.ifc` が無い)、UT-18(既知。負荷で落ちる)、UT-477 b(5 ms のタイマーの競争。単独で 4 回とも合格。images と置き方の取得の経路を通らないケース)。足した 70 件(UT-2900〜2970・UT-W1600〜W1604)は全件合格。
- 型チェック: `npm run typecheck`(node・renderer・test)と `tsc -p e2e/tsconfig.json` の 4 つとも 0 件。`npm run build` は成功。
- E2E(`env -u RVC_TEST_PASSWORD_DEV -u RVC_TEST_PASSWORD_DEV04 xvfb-run -a npx playwright test --grep-invert FT-53` で、samples・fake-ivion・ft-crop・ft-instance・ft-site・ft-view・ft-shell と各機能の見本と pano-map): 141 件のうち 135 件が合格。落ちた 6 件: fake-ivion.spec.ts:158(既知)、FT-416(ログインの画面を待つ所の時間切れ。単独の再実行で合格)、mesh・mesh-tiled・bim・bim-residual の見本(この worktree に `inference/.venv` が無い環境の失敗)。`.venv` を同じ推論の部品のソースの sv-bim の worktree のものへの一時の symlink で置いて再実行すると、FT-416・mesh・mesh-tiled・bim・bim-residual・dollhouse・pano-map の 9 件が全件合格(symlink は後で消した)。
- 新しい見本 `e2e/pano-map.spec.ts` の 3 本は合格。写真の向きは、撮影の向き 30° のパノラマで +x・+y・下を向いた中央の色が期待の色(赤・青・灰)と一致した(差 1 以下)。
- 文書の検査: check_docs_yaml・check_unit_test_ids・check_design_refs・check_code_refs・check_code_doc_refs・check_doc_links・check_i18n_key_refs・check_test_env_features・check_test_results は 0 件。check_spec_source_paths の 6 件は ng-apps の spec(この worktree の ng-apps に node_modules が無い)で、この変更と関係しない。

### 4.2. 残りの作業

- フェーズ 5(総合試験仕様・Codex レビュー・異常系と負荷・環境 K)。
- 実 IVION(kke など)で、グリッドマップの置き方の `.yaml` が `gridmap_filename` と同じ場所にあるか、パノラマの印の足元の高さ、キューブの型の `.nvr` の見え方を確かめる(要件 §6.20.2)。
- 機能試験の結果ファイル(`test-functional-results.yml`)への FT-1500〜1509 の記録と、単体試験の結果ファイルへの UT-2900 帯の記録(試験実行者の担当)。
- 隣の印の隠れの判定(`.nvr` の深度の段)、点群の半透明の重ね、地図の回転と開閉・大きさの保存は対象外として残した(要件 §6.20.3)。
