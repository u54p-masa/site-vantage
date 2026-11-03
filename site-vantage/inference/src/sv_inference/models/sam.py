"""SAM 3.1 の包み(詳細設計 §15.1.3)。公式の実装(`sam3` のパッケージ)を呼ぶだけにする。

- 精度: FP32 の重みに BF16 の autocast(機能設計 §14.2.3 の SAM 3.1 の実測。RTX 2060 でも動く)。`half()` は型が
  食い違って動かず、backbone だけの BF16 は収まらず検出も落ちるので使わない。
- 語の指示は概念の指示(テキスト)で該当する物をすべて切り出し、文の指示は箱ごとに 1 物を切り出す。
- 重みは `HF_HOME` の下の記録の revision のファイル(`sam3.1_multiplex.pt`)を明示して読む。`detector.*` の接頭辞を
  外して静止画のモデル(`build_sam3_image_model(checkpoint_path=None, load_from_HF=False)`)へ `strict=False` で読ませ、
  欠けてよいのは scalp = 1 で捨てる `convs.3.*` だけとする(詳細設計 §15.1.3)。`load_from_HF` の取得(既定は
  `facebook/sam3`)を使わない。
- torch の GPU のメモリ不足は `GpuMemoryError` に替える。

公式の実装の呼び方(`build_sam3_image_model`・`Sam3Processor`・`predict_inst`)は SAM 3 の公開の案内に
よる。SAM 3.1 で名前が変わっていれば GPU の PC の確かめ(機能設計 §14.2.4)でここを直す。
pytest のカバレッジから除く(詳細設計 §15.14)。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from ..protocol import Detection
from ..residency import GpuMemoryError, ModelLoadError, Place


def choose_precision(capability: tuple[int, int]) -> str:
    """FP32 の重みに BF16 の autocast(計算能力に依らない。機能設計 §14.2.3 の実測)。"""
    del capability
    return "bf16"


#: 欠けてよい重みの接頭辞(scalp = 1 で捨てる層)。
ALLOWED_MISSING_PREFIXES = ("convs.3.",)


def detector_state(raw: dict[str, Any]) -> dict[str, Any]:
    """multiplex の重みから静止画のモデルの重み(`detector.*` の接頭辞を外したもの)を取り出す。"""
    state = raw.get("model", raw)
    return {k[len("detector."):]: v for k, v in state.items() if k.startswith("detector.")}


def check_missing(missing: list[str], unexpected: list[str]) -> None:
    """欠けた重みが許したものだけで、余分が無いことを確かめる。違えば読み込みの失敗。"""
    bad = [k for k in missing if not k.startswith(ALLOWED_MISSING_PREFIXES)]
    if bad or unexpected:
        raise ModelLoadError(f"sam weights do not match the image model ({len(bad)} missing, {len(unexpected)} unexpected)")


class Sam:
    def __init__(self, model_id: str, revision: str, checkpoint: Path) -> None:
        self.model_id = model_id
        self.revision = revision
        self.precision = "fp32"
        self._checkpoint = checkpoint
        self._model: Any = None
        self._processor: Any = None
        self._place: Place = "none"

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
            # 重みはファイルを明示して読み、公式の実装の Hugging Face からの取得を使わない。
            model = build_sam3_image_model(checkpoint_path=None, load_from_HF=False,
                                           enable_inst_interactivity=True, device="cpu")
            raw = torch.load(str(self._checkpoint), map_location="cpu", weights_only=True)
            missing, unexpected = model.load_state_dict(detector_state(raw), strict=False)
            del raw
            check_missing(list(missing), list(unexpected))
            self._model = model.to("cuda")
            self._model.eval()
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
        self._move("cpu")
        self._place = "cpu"
        self._torch().cuda.empty_cache()

    def _move(self, device: str) -> None:
        torch = self._torch()
        if self._model is None:
            raise ModelLoadError("sam is not loaded")
        try:
            self._model.to(device)
        except torch.cuda.OutOfMemoryError:
            raise GpuMemoryError("sam out of memory") from None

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
