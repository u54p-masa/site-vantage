---
id: 20261115-site-vantage-hide-volume-orientation
type: feature-modify
title: SiteVantage — スペースクリアのボリュームに全方向の向き(3 軸の回転)を持たせる(mmview2 の pchv-ui-01)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model: opus
flow: spec-first
---

# SiteVantage — スペースクリアのボリュームに全方向の向き(3 軸の回転)を持たせる(mmview2 の pchv-ui-01)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

site-vantage のスペースクリアは 2026-11-09 の parity(aabc3140e、[20261109-site-vantage-hide-volume-mmview2-parity](../done/20261109-site-vantage-hide-volume-mmview2-parity.md))で mmview2 にそろえた後、mmview2 で pchv-ui-01〜06 が入った。本タスクはその土台の pchv-ui-01(0d04b37fa、mmview2 pointcloud-hide-volume 機能設計 §2.19)。

- 局所座標の形に向き(3 軸)と基準の点を持たせる。「回転」のモードでギズモの X・Y のリングと ±X・±Y を使え、再配置の「水平にする」を押せる。枠線・縞・プレビュー・視点・再配置の基準面も向きを掛けて描く。
- site-vantage の今: `HideVolume` に向きが無く、サイト座標の多角形と bottom/top だけ。

変える所: `site-vantage/src/shared/hide-volume.ts`(型・`hasOnly` の検証・古い形の読み込み)、`src/main/settings-store.ts`、`renderer/view/` の hide-volume・cloud-material・hide-volume-session・hide-volume-handles・hide-volume-layer・hide-volume-fill、`app/hide-volume-ops-panel.ts`。簡易物理も向きを見るよう `renderer/physics/index-build.ts`・`index-run.ts`、`view/pick.ts`・`pick-hidden.ts`。文書は機能設計 `hide-volume*.md` §62.4・§62.5・§62.8・§62.14、詳細設計 §62。

取り込まないもの: customData v1/v2 を POI に保存する形と古いアプリでの読み方(site-vantage は設定へ保存するので、形の版の扱いを `settings-store` 用に読み替える)。後続の pchv-ui-02〜06 のタスクはこれに依存する。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正
- [x] 機能設計が変わる → `functional-design.md` + `test-functional.md` を修正
- [x] 詳細設計が変わる → `detailed-design.md` + `test-unit.md` を修正

## 3. フェーズ(上から順に。完了したら [x])

### 3a. `flow: spec-first`(実装前に試験仕様を直す)

- [x] 1. 影響層の設計を修正（要件・機能設計層は**壁打ちして決める**対話フェーズ）
- [x] 2. 人間が設計変更を承認(Codex の上流レビューは通さない)※要件・機能設計を変更した場合のみ
- [x] 3. 対になる試験仕様を修正
- [x] 4. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映 ※**要件層を変更した場合のみ**(機能試験仕様はレビューしない)
- [x] 5. 実装 → 単体試験(詳細設計層を変えた場合)
- [x] 6. 【対話】実物レビュー: 動くものと設計書を並べて人間が確認 → 変更があれば該当層へ差し戻し(試験仕様も差分で追随)→ 確定
- [x] 7. 該当層の試験を再実施・デバッグ(修正した層の試験は必ず、影響範囲も確認)

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): spec-first(手本の mmview2 の設計があり、合意が具体的なため。2026-11-15 ユーザー選択)
- 壁打ちで合意したこと(該当する場合)(2026-11-15 ユーザー承認。清書は opus。ID の割り当て: REQ-1113〜REQ-1116・AC-1640〜AC-1649・ST-435〜ST-444・FT-4820〜FT-4839・UT-8630〜UT-8649):
  - 要件 REQ-990・REQ-1100 の「回転は Z 軸まわりだけ」を 3 軸に改め、向き・3 軸の回転・向きを掛けた除去/表示/ピック/簡易物理の索引・保存の版の要件を足す(mmview2 REQ-36〜39 相当)。
  - 形は基準の点と向き(3 つの角)と局所座標の形(頂点・下・上)。回転は基準の点と向きだけを変え、形は変えない(多角形の回転の自己交差の拒否は消える)。回転の中心は箱の中心。
  - 操作: 座標系のラジオを多角形にも出す(既定 OBJECT)。回転のモードでギズモを箱の中心に置き X・Y・Z の 3 リング、±X・±Y・±Z の 6 つのボタンを押せる(「水平の回転だけができます」を消す)。OBJECT の移動の面は局所の X-Y。再配置の「水平にする」を押せる(局所 Z をサイトの上へ重ねる最短の回転、箱の中心のまわり、3D モデルの「水平にする」と同じ)。「選択面に合わせる」は Z まわりのまま。形状編集は局所の底面か上面を含む平面で受け、高さのハンドルは局所 Z の線の上(8 隅のハンドルは pchv-ui-02 の範囲)。向きの数値欄は持たない。角の範囲は X・Z が −180〜180°、Y が −90〜90°(±90° では X を 0 にして Z へまとめる)。
  - 表示: 枠線・縞(面に沿った局所座標に貼る)・プレビュー・ホバー・上面の塗り・ハンドルの箱に向きを掛ける。視点は向きを掛けた形の全部の角を包む箱から求める。
  - 除去・ピック・簡易物理: 形の表にサイト → 局所の写像を足し、シェーダと純関数(`shapeContains`・`hiddenByShapes`)で点を局所へ戻してから今の 3 段で判定する。ピック・簡易物理の索引・`hideOrigin` に同じに効く。簡易物理の索引の鍵に基準の点と向きを足し、`PHYSICS_INDEX_FORMAT` を上げる(古い控えは 1 回作り直す)。
  - 保存: 立体ごとに `version: 2`・`origin`・`orientationDeg` を持つ。`version` の無い今の形は読むときに読み替える(矩形は中心と bottom を基準・向き (0, 0, 矩形の角)、多角形は重心と bottom を基準・向き 0)。読んだだけでは書かず、設定を書いたときに版 2 になる。`SETTINGS_VERSION` は上げない。古いアプリで書くと版 2 の立体が消える(既知の制約として書く)。基準の点は 1e-6 m、角は 1e-4° に丸める。
  - 取り込まないもの: customData・POI・古いビルドの表示・搬入経路・2D マップ・追加時の向き・8 隅のハンドル・水平の回転の設定。手本は mmview2 pointcloud-hide-volume 機能設計 `s02e-orientation.md` §2.19・`s04c-orientation.md` §4.15・`s03-s05.md` §3.2・§3.3、タスク 20261113-pchv-ui-01-orientation。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): 要件 `requirements/hide-volume.md`(REQ-990・REQ-996・REQ-1099・REQ-1100・REQ-1105・REQ-1106・AC-1590・§4.62・§6.62 を直し、REQ-1113〜REQ-1116・AC-1640〜AC-1649 を新設。清書は opus)。2026-11-15 ユーザーが確定。あわせて確定したこと: 回転の中心は局所座標で見た形の外接箱の中心(回しても動かない)。簡易物理の REQ-1031 は REQ-1115 で足りるので直さない。機能設計 `functional-design/hide-volume-orientation.md`(新パーツ §62.15)・`hide-volume.md` §62.1〜§62.13・`hide-volume-session.md` §62.4・`hide-volume-3d.md` §62.14・`functional-design.md` のパーツ表・図 `ui/hide-volume.drawio`/`.png`(清書は opus)。オーケストレータが推奨で改めた(ユーザー委任): 回転の中心は mmview2 の `boxCenterOf` と同じ(矩形は局所の外接箱の中心、多角形は局所の面積の重心を厚みの中央へ上げた点)。ユーザーが確定した「局所の外接箱の中心」は矩形では同じ点で、多角形だけ mmview2 と違っていたため、全体の方針「mmview2 に合わせる」を優先した(どちらも局所で決まるので回しても動かない)。**実物レビューで確認してもらう**。総合試験仕様 ST-435〜ST-444(新パーツ `test-system/hide-volume.yml`、meta.parts に登録)・`test-system.md` §2.4・§2.7・§2.14(新設)・§3。ST-444 の「重くならない」は回した 64 立体で 30 fps 以上かつ他の中央値の 0.9 倍以上とした(担当の読み。推奨で採用)。機能試験仕様 FT-4820〜FT-4836(新パーツ `test-functional/hide-volume-5.yml`、登録済み)・FT-4413・FT-4418〜FT-4420 を直した・`test-functional.md` §2.20。詳細設計 新パーツ `detailed-design/hide-volume-orientation.md` §62.25・`hide-volume.md`・`hide-volume-session.md`・`hide-volume-fill.md` の該当節・`detailed-design.md` のパーツ表。オーケストレータが推奨で確定(ユーザー委任): 版 2 になるのは main が設定を書いた時点(立体と関係ない設定でも全組)、縞の UV は回していない立体で今と同じ位相、「水平にする」は 3D モデルの `levelRotation` を流用(真下の閾値は three の値で mmview2 の 1e-6 と違いうる)、OBJECT の ±Z の移動は局所 Z。試験の口は詳細設計 §62.23 の形(`session.vertices` 等は局所、サイト座標は `points`)を正とし、機能試験をそれに合わせさせた(既存 FT 23 件を直し結果を untested へ)。単体試験仕様 UT-8630〜UT-8649(新パーツ `test-unit/hide-volume-7.yml`、登録済み)と既存 32 件の文言・UT-7001・UT-7071(簡易物理の鍵の版 3。`model-physics.yml`・`model-physics-3.yml` は簡易物理のタスクが触っていないのでこのタスクで直した)。結果は untested へ
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 判定 / 指摘と対応 / **不対応の理由** / カバレッジの穴(該当しない場合は「対象外」): 2026-11-16 Codex(gpt-6-sol / medium)で ST-435〜ST-444 を 1 回。判定 REVISE(major 5・minor 3)。全件反映: 縞と隠面を数値の画素の判定にした(test-system.md §2.14.2。縞の向きは ST-467 に分け、全面の側面は 2 枚の面が重なり画素で向きを切り分けられないので note に残した)/ 「水平にする」を独立に求めた最短の回転と boxCenterOf(L 字の多角形 T4 で面積の重心を確かめる)で比べ、基準面の板と基準点を ST-466 に分けた / 索引の作り直しを `ipcLog()` の `physics:index-put-begin` の件数で 1 回と判定し、回した T1 と同じ範囲の回さない T1r の件数の一致で中身を確かめる ST-465 / ST-444 の性能は読み込みを終えてから測り、5 回すべてに低下率の上限を当てる / ST-441 の許容差を保存の単位(1e-6 m・1e-4°)にした / ±180° をまたぐ正規化を ST-461 で新設 / 旧ビルド B0 を判定できる 2 条件(`orientationDeg` が無い・`PHYSICS_INDEX_FORMAT` が 2)で固定 / 大きいケースを ST-460〜ST-467 に分けた。要件の「対応する総合試験」を新しい ID に合わせて直した。カバレッジの穴: なし。要確認: test-system.md §2.7 の口の表の「使うケース」列に ST-460〜467 を足すか(§2.14 の外なので未編集)
  - 人間の指示による追加の Codex レビュー(無ければ「なし」):
- 実物レビュー: 確認した内容 / 指摘と対応 / 確定日: 2026-11-21 ユーザーが合格とした(指摘なし。設計への差し戻しなし)。
- 主な実装(ファイル・コミット): 未コミット。新規 `site-vantage/src/shared/hide-volume-pose.ts`、`src/shared/{hide-volume,model-physics,test-probe}.ts`、`src/renderer/view/{hide-volume,cloud-material,hide-volume-session,hide-volume-handles,hide-volume-fill,hide-volume-layer}.ts`、`src/renderer/physics/index-cache.ts`(版 3)、`src/renderer/app/hide-volume-ops-panel.ts`・`services/hide-volume.service.ts`、同居ファイル `viewport.ts`・`app.config.ts`・辞書(2 キーを消した)。テスト 10 ファイル(新規 `hide-volume-pose.test.ts`)。typecheck・build 可。vitest 全体 7628 件中 4 件 fail(UT-6864・UT-7486 は mmview2 の辞書 `editor.guide.beforePlace` の差で以前から、UT-2394・UT-2784 は web-ifc の生成物が無い環境。どれも本タスク外)。仕様の誤り(UT-7069・UT-7070・UT-7297 d・UT-8645 a/d・UT-8648・UT-7239 と、実装者がテストを直した UT-7202・UT-7474・UT-6866・UT-6882・UT-7004・UT-7064・UT-7084・UT-7009・UT-7010・UT-7014・UT-7090)を仕様の担当に直させている。`wrap180` の `v > 180` は通れない守りの分岐として v8 ignore。機能試験のフェーズで直す E2E: `e2e/hide-volume{,-2,-3,-4}.spec.ts`・`e2e/support/hide-volume.ts`・`e2e/pano-occlusion.spec.ts`・`e2e/project-explorer.spec.ts` の `session.vertices` をサイト座標として読む箇所と FT-4418〜FT-4420 の逆になった判定
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 【済】model-physics 側の文書の直しは、コードが `PHYSICS_INDEX_FORMAT` 3 に上がって設計と食い違ったため、簡易物理のコミットを待たず 2026-11-16 に入れた(簡易物理のタスクの未コミットの差分と同じファイル。コミット時は `git add -p` で分ける): `detailed-design/model-physics-index.md` §65.5.1 の鍵の行(`PHYSICS_INDEX_FORMAT` 2 → 3、立体の形の列 → 形(局所)・基準の点・向き、「版 1 の控えは…版 2」→「版 2 以下の控えは…版 3」)、`detailed-design/model-physics.md` の定数表の `PHYSICS_INDEX_FORMAT` の行と作り直しの契機の行。機能設計 `model-physics.md` の 3 か所を、簡易物理のタスクのコミットの後に直す(§65.5.3 作る契機「入切・形を変えたとき」→「入切・形・基準の点・向きを変えたとき」、§65.9.2 鍵「形」→「形(局所座標)・基準の点・向き」と形式の版を上げて古い控えを 1 回作り直す旨、任意で §65.5.1 に「向きを掛けた形で」)。機能設計の担当の申し送り: 試験の口 `hideVolume()` の `session`・`outlines` は頂点を局所とサイトの 2 つに分ける。逆になる既存の試験は多角形の回転の拒否・回転のボタン 4 つが押せない・「水平にする」が押せない・多角形に座標系のラジオを出さない・縞をサイトの X・Y に貼る
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 単体(絞り込み)2026-11-16 / ローカル vitest / — / 対象 97 件: pass 96・fail 1(UT-7486)・blocked 0、ほかに既存の UT-6864 が fail。2 件とも `editor.guide.beforePlace`(と `placed`)の文言が mmview2(置く面の向きの機能の後)と違うためで本タスク外(place-by-normal のタスクで取り込む)。19 ファイル 891 件中 889 pass。分岐 shared/hide-volume.ts・hide-volume-pose.ts・view/hide-volume.ts・hide-volume-session.ts・hide-volume-fill.ts 100、hide-volume-handles.ts 96.0(目標 90)。差分内の未到達は handles の再配置の `offset !== null` の偽側 1 か所(offset は常に非 null。目標を満たすので残す)。全件回帰・機能試験・Codex の総合試験仕様レビューは未実施 / 単体(全件回帰)2026-11-21 / ローカル vitest(three 0.187.0、main の取り込み後)/ — / 503 ファイル 7,628 件: pass 7,624・fail 4・blocked 0。fail の内訳: UT-6864・UT-7486(スペースクリアの案内文が mmview2 の置く面の向きの機能の後の文と違う。todo の 20261115-site-vantage-hide-volume-place-by-normal で取り込む)、UT-2394・UT-2784(`npm run test:inference` が作る `inference/tests/out/*.ifc` が手元に無い。このタスクと無関係)。typecheck 通過。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 機能試験(E2E)はこのタスクでは流していない(実物レビューの合格で代えた。2026-11-21 ユーザー判断。SiteVantage は主なケースの E2E を後でまとめて流す方針)。
- ドキュメント量: `lint_docs.py` の結果(error 0)/ 機能フォルダの増分(KB)と、増えた理由:
- 積み残し・派生タスク: このタスクの機能試験(E2E)の実施。案内文の 2 件(UT-6864・UT-7486)は place-by-normal のタスクで取り込む。
- **中断と再開のメモ(2026-11-15、コンテナのリビルドのため中断)**: フェーズ 1 の壁打ちは合意済み(上の合意)。要件(REQ-1113〜1116)と機能設計(hide-volume*.md・UI 図)の清書を委譲した直後に止めたため、文書はまだ何も変わっていない。機能設計 `model-physics.md` の索引の鍵の行も直す必要がある(簡易物理のタスクと同じファイルなので、そちらのコミットの後に直す)。再開時は requirements-author と functional-designer(どちらも opus)へ委譲し直す。
