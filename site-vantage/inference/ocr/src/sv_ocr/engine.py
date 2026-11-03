"""PaddleOCR 3.x(PP-OCRv5)の薄い包み(詳細設計 §16.4.5、機能設計 §15.6.1・§15.6.2)。

- モデルは行の検出(PP-OCRv5_mobile_det)・認識(PP-OCRv5_server_rec)・行の向き(PP-LCNet_x1_0_textline_ori)の 3 つで、
  重みの置き場(Hugging Face のキャッシュの形 `hub/models--PaddlePaddle--<名前>/snapshots/<revision>`)から
  `--model <名前>@<revision>` の revision を明示して読む。PaddleOCR の取得の機能を使わない。
- CPU のスレッドは 4 本、文書の向きと歪みの補正は使わない。
- `vertical` が偽なら縦の行(高さが幅の 1.5 倍以上の行)を捨てる。真なら残して `vertical` を立てる。
- 2026-11-03 の確かめ(WSL2・x86_64・Python 3.12、paddlepaddle 3.2.2・paddleocr 3.7.0): 英数字の型番と日本語の行と
  縦書きの 5 字を読み、1 枚 0.2〜0.8 秒、読み込み 5.3 秒、RSS の最大 約 1.1 GB。PaddlePaddle が Windows で直接動かないと
  決まったときは、このファイルの中だけで ONNX Runtime の実装に替える(詳細設計 §16.4.6)。

pytest のカバレッジから除く(詳細設計 §16.16)。
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import numpy as np

ORG = "PaddlePaddle"
DET = "PP-OCRv5_mobile_det"
REC = "PP-OCRv5_server_rec"
ORI = "PP-LCNet_x1_0_textline_ori"
CPU_THREADS = 4
VERTICAL_RATIO = 1.5


def snapshot_dir(models_dir: Path, name: str, revision: str) -> Path:
    return models_dir / "hub" / f"models--{ORG}--{name}" / "snapshots" / revision


def _role(name: str) -> str:
    if name.endswith("_det"):
        return "det"
    if name.endswith("_rec"):
        return "rec"
    if "textline_ori" in name:
        return "ori"
    raise ValueError("unknown model")


def parse_models(specs: list[str]) -> dict[str, tuple[str, str]]:
    """`<名前>@<revision>` の列を役割(det・rec・ori)ごとに分ける。3 つそろわなければ ValueError。"""
    out: dict[str, tuple[str, str]] = {}
    for spec in specs:
        name, sep, revision = spec.partition("@")
        if not sep or not name or not revision or "/" in name or "/" in revision or ".." in revision:
            raise ValueError("bad model spec")
        role = _role(name)
        if role in out:
            raise ValueError("duplicate model")
        out[role] = (name, revision)
    if set(out) != {"det", "rec", "ori"}:
        raise ValueError("models missing")
    return out


def _is_vertical(poly: np.ndarray) -> bool:
    xs, ys = poly[:, 0], poly[:, 1]
    width = float(xs.max() - xs.min())
    height = float(ys.max() - ys.min())
    return height >= VERTICAL_RATIO * max(width, 1.0)


class PaddleReader:
    def __init__(self, models_dir: Path, specs: list[str]) -> None:
        roles = parse_models(specs)
        dirs = {role: snapshot_dir(models_dir, name, revision) for role, (name, revision) in roles.items()}
        if not all(d.is_dir() for d in dirs.values()):
            raise FileNotFoundError("model files")
        os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")
        from paddleocr import PaddleOCR

        self._ocr = PaddleOCR(
            text_detection_model_name=roles["det"][0], text_detection_model_dir=str(dirs["det"]),
            text_recognition_model_name=roles["rec"][0], text_recognition_model_dir=str(dirs["rec"]),
            textline_orientation_model_name=roles["ori"][0], textline_orientation_model_dir=str(dirs["ori"]),
            use_doc_orientation_classify=False, use_doc_unwarping=False, use_textline_orientation=True,
            device="cpu", cpu_threads=CPU_THREADS, enable_mkldnn=True)
        self.models = [{"id": name, "revision": revision} for name, revision in (roles["det"], roles["rec"], roles["ori"])]

    def read(self, image: np.ndarray, *, script: str, vertical: bool) -> list[dict[str, Any]]:
        del script  # PP-OCRv5 の認識は 1 つのモデルで日本語・英数字を読む
        bgr = np.ascontiguousarray(image[:, :, ::-1])
        lines: list[dict[str, Any]] = []
        for result in self._ocr.predict(bgr):
            for text, score, poly in zip(result["rec_texts"], result["rec_scores"], result["rec_polys"]):
                points = np.asarray(poly, dtype=np.float64).reshape(-1, 2)
                if points.shape != (4, 2) or not str(text).strip():
                    continue
                tall = _is_vertical(points)
                if tall and not vertical:
                    continue
                lines.append({"text": str(text), "score": float(score), "poly": points.tolist(), "vertical": tall})
        return lines


def load_reader(models_dir: Path, specs: list[str]) -> PaddleReader:
    return PaddleReader(models_dir, specs)
