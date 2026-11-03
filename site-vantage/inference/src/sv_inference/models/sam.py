"""SAM 3.1 の包み(詳細設計 §15.1.3)。公式の実装(`sam3` のパッケージ)を呼ぶだけにする。

- 精度: 計算能力 8.0 以上(bf16 を持つ)の GPU で bf16、それより前で fp16(機能設計 §14.2.3)。fp16 で
  崩れる処理は §14.2.4 の照合で見つけて fp32 へ回す(見つかったものをここに足す)。
- 語の指示は概念の指示(テキスト)で該当する物をすべて切り出し、文の指示は箱ごとに 1 物を切り出す。
- 重みは `HF_HOME` の下の記録の revision のファイルを直接指し、取得の機能を使わない。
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
    return "bf16" if capability >= (8, 0) else "fp16"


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
            self._model = build_sam3_image_model(checkpoint_path=str(self._checkpoint), load_from_HF=False,
                                                 enable_inst_interactivity=True, device="cuda")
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
