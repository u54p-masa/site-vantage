"""深度推定の包み(詳細設計 §17.7.11、機能設計 §16.2.3)。正距円筒の RGB から m の奥行きを返す。

既定のモデルは Depth Any Panoramas(候補 DepthMaster・MoGe)。コードと重みの公開の場所と呼び方は機能設計 §16.13 で
確かめる事項なので、ここでは重みのフォルダの TorchScript(`model.pt`)を読み、入力 (1, 3, H, W) の 0〜1 の値から
出力 (1, 1, H, W) か (1, H, W) の m の奥行きを受ける形にしておく。確かめで呼び方が違えばこのモジュールの中だけを直す。
PyTorch の GPU のメモリ不足は `GpuMemoryError` に替える。pytest のカバレッジから除く(詳細設計 §17.11)。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from ..residency import GpuMemoryError, ModelLoadError, Place

WEIGHTS_FILE = "model.pt"


class Depth:
    def __init__(self, model_id: str, revision: str, weights_dir: Path, *, precision: str = "fp16") -> None:
        self.model_id = model_id
        self.revision = revision
        self.precision = precision
        self._dir = weights_dir
        self._model: Any = None
        self._place: Place = "none"

    @property
    def place(self) -> Place:
        return self._place

    def _load(self) -> Any:
        import torch

        try:
            model = torch.jit.load(str(self._dir / WEIGHTS_FILE), map_location="cpu")
        except Exception:
            raise ModelLoadError("depth load failed") from None
        model.eval()
        return model

    def to_gpu(self) -> None:
        import torch

        if self._model is None:
            self._model = self._load()
        try:
            self._model = self._model.to("cuda", dtype=torch.float16 if self.precision == "fp16" else torch.float32)
        except torch.cuda.OutOfMemoryError:
            raise GpuMemoryError("depth out of memory") from None
        self._place = "gpu"

    def to_cpu(self) -> None:
        import torch

        if self._model is not None:
            self._model = self._model.to("cpu", dtype=torch.float32)
            torch.cuda.empty_cache()
        self._place = "cpu" if self._model is not None else "none"

    def estimate(self, rgb: np.ndarray) -> np.ndarray:
        import torch

        dtype = torch.float16 if self.precision == "fp16" else torch.float32
        try:
            with torch.inference_mode():
                x = torch.from_numpy(np.ascontiguousarray(rgb)).to("cuda").permute(2, 0, 1)[None].to(dtype) / 255
                out = self._model(x)
                return out.reshape(rgb.shape[0], rgb.shape[1]).float().cpu().numpy()
        except torch.cuda.OutOfMemoryError:
            raise GpuMemoryError("depth out of memory") from None
