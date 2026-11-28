"""深度推定の 1 要求(詳細設計 §17.7.11、機能設計 §16.5.7)。

大きさを確かめ、`residency.py` の 1 つずつ載せる段で深度推定のモデルを載せ(SAM・Qwen3-VL を退かす)、
`models/depth.py` の包みで m の奥行きを求める。GPU のメモリの不足は呼び手が 503 `gpuMemory` にし、時間切れ・
失敗は 200 の中の `status` で返す(例外の文を返さない)。`gpu` の通り道は呼び手(server.py)が取る。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import numpy as np

from .protocol import DEPTH_HEIGHT, DEPTH_WIDTH, PanoDepthRequest
from .residency import GpuMemoryError, Residency

Status = Literal["ok", "badFormat", "timeout", "modelFailed"]


@dataclass
class DepthResult:
    status: Status
    depth: np.ndarray | None
    model: str | None
    precision: str | None


def run(request: PanoDepthRequest, residency: Residency) -> DepthResult:
    """GpuMemoryError は外へ出す。"""
    depth_model = residency.depth
    model = None if depth_model is None else depth_model.model_id
    precision = None if depth_model is None else depth_model.precision
    if request.width != DEPTH_WIDTH or request.height != DEPTH_HEIGHT:
        return DepthResult("badFormat", None, model, precision)
    rgb = np.frombuffer(request.rgb, dtype=np.uint8).reshape(request.height, request.width, 3)
    try:
        estimator = residency.use_depth()
        out = np.asarray(estimator.estimate(rgb), dtype=np.float32)
    except GpuMemoryError:
        raise
    except TimeoutError:
        return DepthResult("timeout", None, model, precision)
    except Exception:  # noqa: BLE001 — 種別だけにする
        return DepthResult("modelFailed", None, model, precision)
    if out.shape != (DEPTH_HEIGHT, DEPTH_WIDTH) or not np.all(np.isfinite(out)):
        return DepthResult("modelFailed", None, model, precision)
    return DepthResult("ok", np.maximum(out, 0), model, precision)
