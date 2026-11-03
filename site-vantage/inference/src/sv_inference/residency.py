"""段に従うモデルの載せ方と載せ替え(詳細設計 §15.1.3、機能設計 §14.2.3)。

- 1 つずつ(`swap`): SAM と Qwen3-VL のうち使うほうだけを GPU に置く。SAM は PC のメモリへ退かして戻し、
  Qwen3-VL は llama-server を止めて起動し直す(GPU のメモリを空けさせる形は採らない。下記)。
- 同時(`together`): 両方を GPU に置いたままにする。

Qwen3-VL の載せ替えは、llama-server を止めて起動し直す形で始める。止めればプロセスごと GPU の
メモリが確実に空き、2 回目以降の読み込みは約 5 秒(機能設計 §14.2.3 の実測)で済むためである。
GPU のメモリを空けさせる形へ替えるときは、このモジュールの中だけで切り替える(詳細設計 §15.16)。
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, Protocol

import numpy as np

from .protocol import Detection

Place = Literal["gpu", "cpu", "none"]
Mode = Literal["swap", "together"]


class GpuMemoryError(Exception):
    """GPU のメモリ不足(503 gpuMemory)。モデルの部品が torch や llama-server の不足をこれに替える。"""


class ModelLoadError(Exception):
    """モデルの読み込み・載せ替えの失敗(503 modelFailed)。"""


class SamModel(Protocol):
    """SAM の包み(models/sam.py の `Sam` と試験の偽が満たす)。"""

    model_id: str
    revision: str
    precision: str

    @property
    def place(self) -> Place: ...

    def load(self) -> None: ...

    def to_gpu(self) -> None: ...

    def to_cpu(self) -> None: ...

    def segment_text(self, image: np.ndarray, phrase: str) -> list[Detection]: ...

    def segment_boxes(self, image: np.ndarray, boxes: list[list[float]]) -> list[Detection]: ...

    def segment_box_word(self, image: np.ndarray, box: list[float], word: str) -> Detection: ...


class QwenModel(Protocol):
    """Qwen3-VL の包み(models/qwen.py の `Qwen` と試験の偽が満たす)。"""

    model_id: str
    revision: str

    @property
    def place(self) -> Place: ...

    def start(self) -> None: ...

    def stop(self) -> None: ...

    def ask_boxes(self, image: np.ndarray, sentence: str) -> str: ...

    def ask_compare(self, photo: np.ndarray, render: np.ndarray) -> str: ...

    def translate(self, text: str) -> str: ...

    def ask_plates(self, image: np.ndarray, prompt: str) -> str: ...

    def read_text(self, png: bytes, prompt: str, *, max_tokens: int, temperature: float) -> str: ...


class DepthModel(Protocol):
    """深度推定の包み(models/depth.py の `Depth` と試験の偽が満たす。詳細設計 §17.7.11)。"""

    model_id: str
    revision: str
    precision: str

    @property
    def place(self) -> Place: ...

    def to_gpu(self) -> None: ...

    def to_cpu(self) -> None: ...

    def estimate(self, rgb: np.ndarray) -> np.ndarray: ...


class Residency:
    """載せ方を持ち、使うモデルを GPU へ置いて返す。GPU を使う要求は同時に 1 つなので、呼び手が直列にする。

    深度推定(任意)はどの段でも 1 つずつ載せる(SAM・Qwen3-VL を退かしてから載せ、SAM・Qwen3-VL を使う前に
    退かす。詳細設計 §17.7.11)。
    """

    def __init__(self, tier: int, mode: Mode, sam: SamModel, qwen: QwenModel,
                 depth: DepthModel | None = None) -> None:
        self.tier = tier
        self.mode = mode
        self.sam = sam
        self.qwen = qwen
        self.depth = depth
        self._lock = threading.Lock()

    def load(self) -> None:
        """待機の形にする。1 つずつの段は SAM だけを GPU に置き、同時の段は両方を置く。"""
        with self._lock:
            self._guard(self.sam.load)
            if self.mode == "together":
                self._guard(self.qwen.start)

    def use_sam(self) -> SamModel:
        with self._lock:
            self._evict_depth()
            if self.mode == "swap" and self.qwen.place == "gpu":
                self._guard(self.qwen.stop)
            if self.sam.place != "gpu":
                self._guard(self.sam.to_gpu)
            return self.sam

    def use_qwen(self) -> QwenModel:
        with self._lock:
            self._evict_depth()
            if self.mode == "swap" and self.sam.place == "gpu":
                self._guard(self.sam.to_cpu)
            if self.qwen.place != "gpu":
                self._guard(self.qwen.start)
            return self.qwen

    def use_depth(self) -> DepthModel:
        """深度推定を載せる(SAM・Qwen3-VL を退かす)。深度推定が無ければ ModelLoadError。"""
        with self._lock:
            if self.depth is None:
                raise ModelLoadError("no depth model")
            if self.sam.place == "gpu":
                self._guard(self.sam.to_cpu)
            if self.qwen.place == "gpu":
                self._guard(self.qwen.stop)
            if self.depth.place != "gpu":
                self._guard(self.depth.to_gpu)
            return self.depth

    def _evict_depth(self) -> None:
        if self.depth is not None and self.depth.place == "gpu":
            self._guard(self.depth.to_cpu)

    def models(self) -> list[dict[str, str]]:
        held: list[Any] = [self.sam, self.qwen] + ([self.depth] if self.depth is not None else [])
        return [{"id": m.model_id, "revision": m.revision, "place": m.place} for m in held]

    def close(self) -> None:
        """llama-server を止める(推論の部品の終わり)。失敗しても止めを続ける。"""
        try:
            self.qwen.stop()
        except Exception:  # noqa: BLE001 — 終わりの段では種別を問わない
            pass

    @staticmethod
    def _guard(step: Any) -> None:
        try:
            step()
        except GpuMemoryError:
            raise
        except Exception:
            raise ModelLoadError("model swap failed") from None


# ---- 配布物の manifest.json からの段の組み立て(詳細設計 §15.5.2) ----

SAM_MODEL_ID = "sam3.1"


@dataclass(frozen=True)
class ModelFiles:
    model_id: str
    repo: str
    revision: str
    files: tuple[Path, ...]


@dataclass(frozen=True)
class TierPlan:
    tier: int
    mode: Mode
    sam: ModelFiles
    qwen: ModelFiles


def snapshot_dir(hf_home: Path, repo: str, revision: str) -> Path:
    """Hugging Face のキャッシュの形(`hub/models--<組織>--<名前>/snapshots/<revision>`)。"""
    return hf_home / "hub" / ("models--" + repo.replace("/", "--")) / "snapshots" / revision


def plan_tier(manifest: dict[str, Any], tier: int, hf_home: Path) -> TierPlan:
    """段の表とモデルの表から、その段の載せ方とモデルのファイルを求める。合わなければ ValueError。"""
    rows = [row for row in manifest.get("tiers", []) if row.get("tier") == tier]
    if len(rows) != 1:
        raise ValueError("unknown tier")
    row = rows[0]
    mode = row.get("residency")
    if mode not in ("swap", "together"):
        raise ValueError("bad residency")
    models = {m.get("id"): m for m in manifest.get("models", [])}

    def files_of(model_id: object) -> ModelFiles:
        model = models.get(model_id)
        if model is None:
            raise ValueError("unknown model")
        base = snapshot_dir(hf_home, model["repo"], model["revision"])
        names = model.get("include") or []
        return ModelFiles(str(model_id), model["repo"], model["revision"],
                          tuple(base / n for n in names) if names else (base,))

    return TierPlan(tier, mode, files_of(SAM_MODEL_ID), files_of(row.get("qwen")))
