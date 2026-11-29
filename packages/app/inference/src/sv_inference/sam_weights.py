"""SAM 3.1 の重み(`sam3.1_multiplex.pt`)を静止画のモデルへ読ませるための名前の対応づけ(詳細設計 §15.1.3)。

`sam3.1_multiplex.pt` は検出の重み(`detector.*`)と動画の追跡の重み(`tracker.model.*`)を 1 つに持つ。静止画の
モデル(`build_sam3_image_model`)が使うのは、検出の重みの全部と、箱から 1 物を切り出す部品(`predict_inst`)の重み
だけで、後者は追跡の重みの中に `interactive_` の付いた名前で入っている。公式の読み込み(`_load_checkpoint`)は
この名前を直さないので、ここで直す。対応は、重みとモデルの名前と形を突き合わせ、箱からの切り出しが語の指示と同じ物を
切り出すことで確かめた(機能設計 §14.2.3 の SAM 3.1 の実測)。

torch に依らない(名前だけを見る)。
"""

from __future__ import annotations

from typing import Any

from .residency import ModelLoadError

#: 重みの名前の接頭辞 → 静止画のモデルの名前の接頭辞。上から順に当て、当たった最初の行を使う。`None` は捨てる。
RENAMES: tuple[tuple[str, str | None], ...] = (
    ("detector.backbone.vision_backbone.interactive_convs.", "backbone.vision_backbone.sam2_convs."),
    ("detector.backbone.vision_backbone.propagation_convs.", None),  # 追跡だけが使う
    ("detector.", ""),
    ("tracker.model.interactive_sam_mask_decoder.", "inst_interactive_predictor.model.sam_mask_decoder."),
    ("tracker.model.interactive_sam_prompt_encoder.", "inst_interactive_predictor.model.sam_prompt_encoder."),
    ("tracker.model.interactive_obj_ptr_proj.", "inst_interactive_predictor.model.obj_ptr_proj."),
    ("tracker.model.interactive_mask_downsample.", "inst_interactive_predictor.model.mask_downsample."),
    ("tracker.model.interactivity_no_mem_embed", "inst_interactive_predictor.model.no_mem_embed"),
)

#: 欠けてよい重みの接頭辞。scalp = 1 で捨てる層と、静止画の切り出しが使わない追跡の部品(記憶と時刻の符号)。
ALLOWED_MISSING_PREFIXES = (
    "backbone.vision_backbone.convs.3.",
    "backbone.vision_backbone.sam2_convs.3.",
    "inst_interactive_predictor.model.transformer.",
    "inst_interactive_predictor.model.maskmem_backbone.",
    "inst_interactive_predictor.model.obj_ptr_tpos_proj.",
    "inst_interactive_predictor.model.maskmem_tpos_enc",
    "inst_interactive_predictor.model.no_mem_pos_enc",
    "inst_interactive_predictor.model.no_obj_ptr",
    "inst_interactive_predictor.model.no_obj_embed_spatial",
)


def image_model_state(raw: dict[str, Any]) -> dict[str, Any]:
    """multiplex の重みから、静止画のモデルの名前に直した重みを取り出す。対応の無い重み(追跡だけのもの)は捨てる。"""
    state = raw.get("model", raw)
    out: dict[str, Any] = {}
    for name, value in state.items():
        for prefix, target in RENAMES:
            if name.startswith(prefix):
                if target is not None:
                    out[target + name[len(prefix):]] = value
                break
    return out


def check_missing(missing: list[str], unexpected: list[str]) -> None:
    """欠けた重みが許したものだけで、余分が無いことを確かめる。違えば読み込みの失敗。"""
    bad = [k for k in missing if not k.startswith(ALLOWED_MISSING_PREFIXES)]
    if bad or unexpected:
        raise ModelLoadError(f"sam weights do not match the image model ({len(bad)} missing, {len(unexpected)} unexpected)")
