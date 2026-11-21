---
id: 20261121-site-vantage-physics-ground-skip-embedded-move
type: feature-modify
title: SiteVantage — 簡易物理に接地の除外範囲と、当たったまま始まる水平の移動の規則(相手の側へ進まない・相手の層の点を数えない・支持を上げない・壁ずりしない)を取り込む
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-21
issue: "2026-11-21 ユーザー依頼: 最新の main を取り込み、mmview2 の改修を site-vantage の同じ機能にも反映する(2026-11-15 の取り込みタスクの起票より後の mmview2 の改修)"
interactive: true
upstream_model:
flow: spec-first
---

# SiteVantage — 簡易物理に接地の除外範囲と、当たったまま始まる水平の移動の規則(相手の側へ進まない・相手の層の点を数えない・支持を上げない・壁ずりしない)を取り込む(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定を引き継ぐ): main の mmview2 で行った改修を site-vantage にも取り込み、挙動が違うところは **mmview2 に合わせる**。

2026-11-15 の取り込みタスク(done の [20261115-site-vantage-physics-support-sweep-port](../done/20261115-site-vantage-physics-support-sweep-port.md))の起票より後に、mmview2 の簡易物理へ次の 2 つが入った。site-vantage の `physics/sweep.ts` の `startContactRule` は `(pose) => boolean` を返す古い形で、`GroundRef`・`excludes`・`horizontalBase`・`embedded`・`towards`・`maxSupport` がまだ無い。

- 接地の除外範囲(`GroundRef`・`groundSkip`・`PhysicsGroundStore`)と、規則を値にする形(`hits`・`worse`・`excludes`)。水平の移動は底を支持 + 今のクリアランスまで上げて読む(`horizontalBase`)。mmview2 のタスク `20261115-model3d-physics-clearance-side-band`(ST-155)。コミット e0ea1fa21・2cd892942・1048de130・249957787・a79a965e6・c31381c85・393c84702。
- 当たったまま始まる水平の移動は、相手の側へ進まず、相手の層の点を数えず、支持を上げず、壁ずりしない(REQ-4・AC-83・FT-163)。mmview2 のタスク `20261115-model3d-physics-embedded-wall-support`。コミット 2c56b63ac・2f82b061b・013fdc63b・8ed5b7ff3・d790d463e。

手本の文書: model3d-physics 機能設計 `functional-design/s04-core.md` §4.4.3・§4.5.1〜§4.5.3・§4.12、`s04-drag.md` §4.35・§4.37、`s04-guide.md` §4.47.6・§4.48.9、要件 REQ-4・REQ-25・AC-13・AC-83(`requirements/s04-s06.md`)、詳細設計 `detailed-design/s01-s05-core.md`・`s01-s05-embedded.md`・`s06-s07.md`。

変える所: `site-vantage/src/renderer/physics/` の contact・sweep・drop、`services/model-physics.service.ts`、`test/renderer/physics/`。文書は site-vantage 機能設計 `model-physics.md` §65.6.5・§65.7.1・§65.7.2、詳細設計 `model-physics.md` と対の試験仕様。

決めること(壁打ち): `PhysicsGroundStore` のうち mmview2 の CAD・POI に依る部分(IVION の箱の通知など)を site-vantage でどう置き換えるか、または取り込まないか。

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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): spec-first(計算の層が中心で UI がほぼ無く、手本の mmview2 の設計があるため。推奨で決定 2026-11-21)
- 壁打ちで合意したこと(該当する場合)(2026-11-21。方針は mmview2 に合わせる。清書は opus):
  - 接地の除外範囲を取り込む: 支持に置かれた位置での点群の判定は、どの場面(置く・ドラッグ・止めない操作)でも、xy = 外接箱を各辺クリアランスだけ広げた範囲、高さ = 支持より上〜支持 + 段差の高さ の点を当たりに数えない(縁とモデルには効かない)。水平の移動は p0 の底を支持 + 今のクリアランスまで上げて読む。点の高さは支持の高さと同じ物差しで比べる(代表点の方式は点の z で mmview2 と同じ。mmview2 に無いビットマップの方式は、支持面と同じ球の頂で比べる。2026-11-21 ユーザー決定。当初「z にそろえる」としたが、ビットマップは SV だけの方式で、支持と同じ高さで比べるのが mmview2 の規則と同じ意味になるため改めた)。
  - 接地の控え: `model-physics.service.ts` にモデルごとの控え(支持の高さ・位置・四元数)を持つ。読むときに位置か四元数が違えば捨てる。形の変更・行の削除でも捨てる。書くのは落とした後・ドラッグの 1 回ごと・取り消し、読むのはドラッグの始めと止めない操作(±・数値・同時変形・尺度。mmview2 §4.37)。
  - 当たったまま始まる水平の移動: 相手の側(n_c)へは進まない、相手の層の点は距離に数えない(沿う・離れる向きへは動ける)、落とし直しの支持は始めの支持より上げない(段差も乗り越えない)、壁ずりしない。
  - 床にめり込んだ状態から始めた場合も例外を設けず mmview2 に完全に合わせる(支持の上限 = 底 − クリアランス。床の上へ浮き上がって戻らない。FT-4799 の期待を直し、§65.13 に制約として書く。2026-11-21 ユーザー決定)。
  - 重力無しの分岐は取り込まない(SV は落とす向きが「下」だけ)。§65.13 に後の拡張として書く。
  - 要件: REQ は新設せず REQ-1029(当たったまま始まる移動の 4 項。「回転・尺度・鉛直では止めず」の今の挙動とのずれも直す)と REQ-1027(側面の低い物を当たりに数えない)へ足す。AC-1650(mmview2 AC-13 相当)・AC-1651(AC-83 相当)を新設し、必要なら AC-1652(側面のすぐ外のケーブルで壁に近づけなくならない。ST-155 相当)。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): 要件 `requirements/model-physics.md`(REQ-1027・REQ-1029、AC-1650〜AC-1652)、機能設計 `functional-design/model-physics.md` §65.2・§65.6.4〜§65.6.6・§65.7.1・§65.7.2・§65.12・§65.13 と図 `diagrams/model-physics-drop`、詳細設計 `detailed-design/model-physics-ground.md`(新規 §65.20〜§65.23)・`model-physics.md` §65.19、機能試験 `test-functional/model-physics-support.yml`(FT-4797・FT-4799・FT-4840〜FT-4843)と `test-functional.md` §2.13、単体試験 `test-unit/model-physics-6.yml`(新規 UT-7717〜UT-7741)・`model-physics-2.yml`(UT-7030・UT-7031・UT-7033・UT-7034・UT-7045)・`model-physics-5.yml`。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 判定 / 指摘と対応 / **不対応の理由** / カバレッジの穴(該当しない場合は「対象外」): 後回し(SiteVantage は総合試験仕様と Codex のレビューを後でまとめて行う方針。簡易物理の総合試験仕様は REQ-1024〜REQ-1032 とも「未定」で、AC-1650〜AC-1652 も「未定」とした)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」):
- 実物レビュー: 確認した内容 / 指摘と対応 / 確定日: 壁際へのドラッグ・壁にめり込んだ状態からの押し込み/沿う/離れる・接地の控えの破棄・床にめり込んだ状態からの落下(箱の底まで)の 5 点を案内し、ユーザーが「このままで確定」(指摘なし)/ 2026-11-22
- 主な実装(ファイル・コミット): 未コミット。`site-vantage/src/renderer/physics/{contact,drop,sweep,physics-constants}.ts`(`groundSkip`・`CloudSkipBand`・`maxSupport`・`StartContactRule`・`embeddedSide`・`horizontalBase`)、`services/model-physics.service.ts`(接地の控え `#grounds`)、テスト 4 本、E2E `e2e/model-physics-support.spec.ts`(新規)と偽 IVION の壁際のケーブル。E2E の中で見つけた不具合の修正: `view/model3d/model3d-controller.ts` の `syncLayer`(同じ位置へ落とし直した確定の後に自分の確定の印 `#ownCommits` が残り、次の ± のボタン・数値入力で judge を呼ばなかった。今回より前からの不具合。UT-7045 f′)。E2E の補助 `e2e/support/crop.ts` の `openViewMenu` を、ビューの固定のタスク(20261115-site-vantage-view-lock-mmview2-parity)で浮いたパネルへ移ったメインのペインの「視点の操作」に合わせた(63 か所の呼び出しがメインのペインで止まっていた)。コミットは本タスクの完了の 1 本。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない):
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 単体(絞り込み)2026-11-21 / ローカル vitest / — / 対象 39 件 pass・0 fail・0 blocked(13 ファイル 675 件 pass、contact・drop・sweep 分岐 100、model-physics.service.ts 98.02)。全件回帰 503 ファイル 7,748 件中 7,744 pass・4 fail(既知: UT-6864・UT-7486 は place-by-normal で取り込む案内文、UT-2394・UT-2784 は inference/tests/out が手元に無い)。typecheck 通過。機能試験(E2E)2026-11-22 / 偽 IVION のドールハウス棟・ローカル Xvfb / SwiftShader / 6 件 pass・0 fail・0 blocked(1 回目は openViewMenu で 6 件止まり、2 回目は 4 fail。デバッグで (1) 偽 IVION の横の 1 列が 2 cm おきで 1 m の足元(4096 柱・要る数 41)では 1 列だけで支持になっていた → 5 cm おきへ、(2) FT-4799 は箱の底 −0.4 では落ちた立方体が床をまたいで当たり §65.7.2 の 1 で落ちない → 箱の底を −1.1 にし、戻し方を再配置に改めた、(3) syncLayer の不具合を直した)。単体 37 ファイル 866 件 pass、typecheck 通過。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(仕様が「未定」。SiteVantage は総合試験仕様と Codex のレビューを後でまとめる方針)。E2E の全件回帰(主なケースだけで先へ進む方針)。FT-4796(spec が未作成。偽 IVION のダクトは前提に合わせて 5 cm おきにした)。
- ドキュメント量: `lint_docs.py` の結果: error 14 件はすべて HEAD からあるサイズ超過(`test-functional.md` 85KB・`test-unit.yml` 57KB・`test-unit/pano-map.yml` 62KB ほか)で、本タスクで新たに上限を超えたファイルは無い / 機能フォルダは 29,192 KB。増えたのは接地の除外範囲と当たったまま始まる移動の詳細設計(新規パーツ)と単体試験(新規パーツ 25 件)。
- 積み残し・派生タスク: 支持の走査で「1 m の足元(4096 柱)で 1 列が 41 柱未満なら支持にならず、以上なら支持になる」の境界の単体ケースは、デバッグ者の提案として残す(今回は追加していない)。機能設計 §65.6.4(細い 1 列でも密なら支持になりうる)と §65.13(床をまたぐと落ちない・床の下からは Z で戻せない)は文言だけ実際の動きに合わせた(挙動は変えていない)。
