"""SAM 3.1 の包み(詳細設計 §15.1.3)。公式の実装(`sam3` のパッケージ)を呼ぶだけにする。

- 精度: FP32 の重みに BF16 の autocast(機能設計 §14.2.3 の SAM 3.1 の実測。RTX 2060 でも動く)。`half()` は型が
  食い違って動かず、backbone だけの BF16 は収まらず検出も落ちるので使わない。
- GPU のメモリ(機能設計 §14.2.3 の SAM 3.1 の実測): 全体の注意を問い合わせの行で分けて計算し(sam_memory.py)、
  語の部分(約 1.3 GB)は語の特徴を求める間だけ GPU に置く。語の特徴は語ごとに 1 回だけ求めて覚える。どちらも出力を
  変えない。6 GB の GPU でピークが 7.3 GB から約 3 GB になる。
- 語の指示は概念の指示(テキスト)で該当する物をすべて切り出し、文の指示は箱ごとに 1 物を切り出す。
- 重みは `HF_HOME` の下の記録の revision のファイル(`sam3.1_multiplex.pt`)を明示して読む。名前を静止画のモデル
  (`build_sam3_image_model(checkpoint_path=None, load_from_HF=False)`)のものへ直して `strict=False` で読ませ、
  欠けてよいのは scalp = 1 で捨てる層と、静止画の切り出しが使わない追跡の部品だけとする(sam_weights.py。詳細設計
  §15.1.3)。`load_from_HF` の取得(既定は `facebook/sam3`)を使わない。
- torch の GPU のメモリ不足は `GpuMemoryError` に替える。

公式の実装の呼び方(`build_sam3_image_model`・`Sam3Processor`・`predict_inst`)は SAM 3 の公開の案内に
よる。SAM 3.1 で名前が変わっていれば GPU の PC の確かめ(機能設計 §14.2.4)でここを直す。
pytest のカバレッジから除く(詳細設計 §15.14)。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from .. import sam_memory, sam_weights
from ..protocol import Detection
from ..residency import GpuMemoryError, ModelLoadError, Place


def choose_precision(capability: tuple[int, int]) -> str:
    """FP32 の重みに BF16 の autocast(計算能力に依らない。機能設計 §14.2.3 の実測)。"""
    del capability
    return "bf16"


class Sam:
    def __init__(self, model_id: str, revision: str, checkpoint: Path) -> None:
        self.model_id = model_id
        self.revision = revision
        self.precision = "fp32"
        self._checkpoint = checkpoint
        self._model: Any = None
        self._processor: Any = None
        self._place: Place = "none"
        self._texts: sam_memory.PhraseCache[dict[str, Any]] = sam_memory.PhraseCache()
        self._encode_text: Any = None

    @property
    def place(self) -> Place:
        return self._place

    def _torch(self) -> Any:
        import torch

        return torch

    def _dtype(self) -> Any:
        torch = self._torch()
        return {"bf16": torch.bfloat16, "fp16": torch.float16, "fp32": torch.float32}[self.precision]

    def load(self) -> None:
        torch = self._torch()
        try:
            from sam3.model.sam3_image_processor import Sam3Processor
            from sam3.model_builder import build_sam3_image_model

            self.precision = choose_precision(torch.cuda.get_device_capability(0))
            self._chunk_attention()
            # 重みはファイルを明示して読み、公式の実装の Hugging Face からの取得を使わない。
            model = build_sam3_image_model(checkpoint_path=None, load_from_HF=False,
                                           enable_inst_interactivity=True, device="cpu")
            raw = torch.load(str(self._checkpoint), map_location="cpu", weights_only=True)
            missing, unexpected = model.load_state_dict(sam_weights.image_model_state(raw), strict=False)
            del raw
            sam_weights.check_missing(list(missing), list(unexpected))
            self._model = model.eval()
            self._cache_text()
            self._to_cuda()
            self._processor = Sam3Processor(self._model)
            self._place = "gpu"
        except torch.cuda.OutOfMemoryError:
            raise GpuMemoryError("sam out of memory") from None
        except ImportError:
            raise ModelLoadError("sam3 is not installed") from None

    def to_gpu(self) -> None:
        self._move("cuda")
        self._place = "gpu"

    def to_cpu(self) -> None:
        self._texts.clear()  # 覚えた語の特徴は GPU に在る
        self._move("cpu")
        self._place = "cpu"
        self._torch().cuda.empty_cache()

    def _move(self, device: str) -> None:
        torch = self._torch()
        if self._model is None:
            raise ModelLoadError("sam is not loaded")
        try:
            if device == "cuda":
                self._to_cuda()
            else:
                self._model.to(device)
        except torch.cuda.OutOfMemoryError:
            raise GpuMemoryError("sam out of memory") from None

    def _to_cuda(self) -> None:
        """語の部分を除いて GPU へ置く(語の部分は、語の特徴を求める間だけ GPU に置く)。"""
        backbone = self._model.backbone
        for name, child in self._model.named_children():
            if name != "backbone":
                child.to("cuda")
        for name, child in backbone.named_children():
            if name != "language_backbone":
                child.to("cuda")
        backbone.language_backbone.to("cpu")

    def _chunk_attention(self) -> None:
        """SAM のコードの注意の関数を、問い合わせの行で分けて計算するものへ替える(sam_memory.py)。

        替えるのは、面の全部のトークンどうしの注意を持つ 3 つのモジュール(画像の部分 vitdet、検出の変換器の
        model_misc と decoder)が見ている `torch.nn.functional` の名前だけで、torch の側は変えない。
        """
        torch = self._torch()
        import sam3.model.decoder as decoder
        import sam3.model.model_misc as model_misc
        import sam3.model.vitdet as vitdet
        import torch.nn.functional as functional

        attention = sam_memory.chunked_attention(functional.scaled_dot_product_attention,
                                                 lambda parts: torch.cat(parts, dim=-2))
        proxy = sam_memory.FunctionalProxy(functional, attention)
        vitdet.F = proxy
        model_misc.F = proxy
        decoder.torchF = proxy

    def _cache_text(self) -> None:
        """語の特徴を求める口(`backbone.forward_text`)を、語ごとに 1 回だけ求めて覚えるものへ替える。

        語の部分は求める間だけ GPU に置き、済んだら PC のメモリへ戻す。公式の処理(`set_text_prompt`・
        `add_geometric_prompt`)はこの口を通るので、呼び方は変えない。
        """
        torch = self._torch()
        backbone = self._model.backbone
        encode = backbone.forward_text

        def on_gpu(captions: list[str], **kwargs: Any) -> dict[str, Any]:
            language = backbone.language_backbone
            language.to("cuda")
            try:
                found = encode(captions, device="cuda", **kwargs)
                return {k: (v.clone() if torch.is_tensor(v) else v) for k, v in found.items()}
            finally:
                language.to("cpu")
                torch.cuda.empty_cache()

        def forward_text(captions: list[str], input_boxes: Any = None, additional_text: Any = None,
                         device: Any = "cuda") -> dict[str, Any]:
            del device  # 特徴は GPU に置く(SAM は GPU でだけ推論する)
            if input_boxes is not None or additional_text is not None:  # 語だけで決まらない呼び方は覚えない
                return on_gpu(list(captions), input_boxes=input_boxes, additional_text=additional_text)
            return dict(self._texts.get(tuple(captions), lambda key: on_gpu(list(key))))

        self._encode_text = encode
        backbone.forward_text = forward_text

    def _run(self, fn: Any) -> Any:
        torch = self._torch()
        try:
            with torch.inference_mode(), torch.autocast("cuda", dtype=self._dtype(),
                                                        enabled=self.precision != "fp32"):
                return fn()
        except torch.cuda.OutOfMemoryError:
            raise GpuMemoryError("sam out of memory") from None

    def segment_text(self, image: np.ndarray, phrase: str) -> list[Detection]:
        def go() -> list[Detection]:
            from PIL import Image

            state = self._processor.set_image(Image.fromarray(image))
            out = self._processor.set_text_prompt(state=state, prompt=phrase)
            masks = out["masks"].squeeze(1).bool().cpu().numpy()
            scores = out["scores"].float().cpu().numpy()
            return [Detection(float(s), m) for m, s in zip(masks, scores)]

        return self._run(go)

    def segment_boxes(self, image: np.ndarray, boxes: list[list[float]]) -> list[Detection]:
        def go() -> list[Detection]:
            from PIL import Image

            state = self._processor.set_image(Image.fromarray(image))
            out: list[Detection] = []
            for box in boxes:
                masks, scores, _ = self._model.predict_inst(state, box=np.asarray(box, dtype=np.float32),
                                                            multimask_output=False)
                out.append(Detection(float(scores[0]), np.asarray(masks[0], dtype=bool)))
            return out

        return self._run(go)

    def segment_box_word(self, image: np.ndarray, box: list[float], word: str) -> Detection:
        """プレートの箱 1 つ(面の画素)とグループの SAM の語で 1 物を切り出す(詳細設計 §16.4.3)。

        概念の指示(語)に箱の指示を正として足し、出た物のうち箱との重なりの最も大きいものを採る。物が出なければ
        箱だけの指示(`predict_inst`)へ戻す。`add_geometric_prompt` の形(正規化した cx・cy・w・h)は SAM 3 の
        公開の案内による。GPU の PC の確かめ(機能設計 §15.6.2)で見る。
        """
        def go() -> Detection:
            from PIL import Image

            height, width = image.shape[:2]
            state = self._processor.set_image(Image.fromarray(image))
            self._processor.set_text_prompt(state=state, prompt=word)
            x1, y1, x2, y2 = box
            norm = [(x1 + x2) / 2 / width, (y1 + y2) / 2 / height, (x2 - x1) / width, (y2 - y1) / height]
            out = self._processor.add_geometric_prompt(box=norm, label=True, state=state)
            masks = out["masks"].squeeze(1).bool().cpu().numpy()
            scores = out["scores"].float().cpu().numpy()
            inside = np.zeros((height, width), dtype=bool)
            inside[int(max(0, y1)):int(min(height, y2)) + 1, int(max(0, x1)):int(min(width, x2)) + 1] = True
            best: Detection | None = None
            best_overlap = 0
            for mask, score in zip(masks, scores):
                overlap = int(np.logical_and(mask, inside).sum())
                if overlap > best_overlap:
                    best, best_overlap = Detection(float(score), mask), overlap
            if best is not None:
                return best
            got, got_scores, _ = self._model.predict_inst(state, box=np.asarray(box, dtype=np.float32),
                                                          multimask_output=False)
            return Detection(float(got_scores[0]), np.asarray(got[0], dtype=bool))

        return self._run(go)
