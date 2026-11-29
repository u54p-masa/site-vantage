"""sam_weights.py の SAM 3.1 の重みの名前の対応づけと、読み込みの検査(詳細設計 §15.1.3)。

重みの名前は、`sam3.1_multiplex.pt` と SAM のコード(固定のコミット)の静止画のモデルを実際に突き合わせて
得たもの(機能設計 §14.2.3 の SAM 3.1 の実測)。値は中身を見ないので文字列で代える。
"""

from __future__ import annotations

import pytest

from sv_inference import sam_weights
from sv_inference.residency import ModelLoadError


def test_ut_9248_image_model_state_renames_and_drops() -> None:
    """UT-9248 検出の重みは接頭辞を外し、箱から切り出す部品の重みは静止画のモデルの名前へ直し、追跡だけの重みは捨てる。"""
    raw = {"model": {
        "detector.backbone.vision_backbone.trunk.blocks.0.attn.qkv.weight": "a",
        "detector.transformer.encoder.layers.0.norm1.weight": "b",
        "detector.backbone.vision_backbone.interactive_convs.0.conv_1x1.weight": "c",
        "detector.backbone.vision_backbone.propagation_convs.0.conv_1x1.weight": "dropped",
        "tracker.model.interactive_sam_mask_decoder.iou_token.weight": "d",
        "tracker.model.interactive_sam_prompt_encoder.pe_layer.positional_encoding_gaussian_matrix": "e",
        "tracker.model.interactive_obj_ptr_proj.layers.0.weight": "f",
        "tracker.model.interactive_mask_downsample.weight": "g",
        "tracker.model.interactivity_no_mem_embed": "h",
        "tracker.model.sam_mask_decoder.iou_token.weight": "dropped",
        "tracker.model.transformer.encoder.layers.0.norm1.weight": "dropped",
        "tracker.model.maskmem_tpos_enc": "dropped",
    }}
    assert sam_weights.image_model_state(raw) == {
        "backbone.vision_backbone.trunk.blocks.0.attn.qkv.weight": "a",
        "transformer.encoder.layers.0.norm1.weight": "b",
        "backbone.vision_backbone.sam2_convs.0.conv_1x1.weight": "c",
        "inst_interactive_predictor.model.sam_mask_decoder.iou_token.weight": "d",
        "inst_interactive_predictor.model.sam_prompt_encoder.pe_layer.positional_encoding_gaussian_matrix": "e",
        "inst_interactive_predictor.model.obj_ptr_proj.layers.0.weight": "f",
        "inst_interactive_predictor.model.mask_downsample.weight": "g",
        "inst_interactive_predictor.model.no_mem_embed": "h",
    }


def test_ut_9249_image_model_state_accepts_bare_state() -> None:
    """UT-9249 重みが `model` の下に無い形(名前と値の表そのもの)でも同じに扱う。"""
    assert sam_weights.image_model_state({"detector.dot_prod_scoring.prompt_proj.weight": "x"}) == {
        "dot_prod_scoring.prompt_proj.weight": "x"}


def test_ut_9250_check_missing_allows_unused_parts_only() -> None:
    """UT-9250 欠けてよいのは、捨てる層と、静止画の切り出しが使わない追跡の部品だけ。"""
    sam_weights.check_missing([
        "backbone.vision_backbone.convs.3.conv_1x1.weight",
        "backbone.vision_backbone.sam2_convs.3.conv_3x3.bias",
        "inst_interactive_predictor.model.transformer.encoder.layers.0.norm1.weight",
        "inst_interactive_predictor.model.maskmem_backbone.out_proj.weight",
        "inst_interactive_predictor.model.obj_ptr_tpos_proj.weight",
        "inst_interactive_predictor.model.maskmem_tpos_enc",
        "inst_interactive_predictor.model.no_mem_pos_enc",
        "inst_interactive_predictor.model.no_obj_ptr",
        "inst_interactive_predictor.model.no_obj_embed_spatial",
    ], [])


@pytest.mark.parametrize(("missing", "unexpected"), [
    (["backbone.vision_backbone.trunk.blocks.0.attn.qkv.weight"], []),          # 画像の部分
    (["backbone.vision_backbone.convs.2.conv_1x1.weight"], []),                 # 捨てない層
    (["inst_interactive_predictor.model.sam_mask_decoder.iou_token.weight"], []),   # 箱から切り出す部品
    (["inst_interactive_predictor.model.sam_prompt_encoder.no_mask_embed.weight"], []),
    (["inst_interactive_predictor.model.no_mem_embed"], []),
    (["convs.3.conv_1x1.weight"], []),                                          # 接頭辞の無い名前は別物
    ([], ["backbone.vision_backbone.interactive_convs.0.conv_1x1.weight"]),     # 余分
])
def test_ut_9251_check_missing_rejects_used_parts_and_extras(missing: list[str], unexpected: list[str]) -> None:
    """UT-9251 推論に使う重みが 1 つでも欠けるか、余分な重みがあれば、読み込みの失敗にする。"""
    with pytest.raises(ModelLoadError):
        sam_weights.check_missing(missing, unexpected)
