"""見比べの指摘の 1 要求(詳細設計 §17.7.11、機能設計 §16.5.9)。

面の組ごとに写真と描画の 2 枚を 1 つの問いで Qwen3-VL(`models/qwen.py` の `ask_compare`)に見せ、
`[{box_2d, label}]` の JSON を返させる。読みは §14.7 の箱の JSON の扱い(`boxes.py`)に従い、読めない箱は
捨てて `dropped` に数え、面あたり 16 個・文 200 字で切る。取り消しは面の間で見る。
"""

from __future__ import annotations

import json
from typing import Any

import numpy as np

from .. import boxes as box_rules
from ..progress import Cancelled, CancelToken
from ..protocol import FACE_SIZE, CompareRequest
from ..residency import GpuMemoryError, Residency

ITEMS_MAX = 16
TEXT_MAX = 200


def _reject_constant(_: str) -> float:
    raise ValueError("non-finite number")


def parse_items(reply: str) -> tuple[str, list[dict[str, Any]], int]:
    """返答を読む。配列でなければ `badFormat`。読めない箱は捨てて数える。"""
    try:
        items = json.loads(box_rules._strip_fence(reply), parse_constant=_reject_constant)
    except ValueError:
        return "badFormat", [], 0
    if not isinstance(items, list):
        return "badFormat", [], 0
    out: list[dict[str, Any]] = []
    dropped = 0
    for item in items:
        coords = item.get("box_2d") if isinstance(item, dict) else None
        label = item.get("label") if isinstance(item, dict) else None
        values = [box_rules._coord(v) for v in coords] if isinstance(coords, list) and len(coords) == 4 else None
        if values is None or any(v is None for v in values) or not isinstance(label, str):
            dropped += 1
            continue
        x1, y1, x2, y2 = values  # type: ignore[misc]
        slack, norm = box_rules.SLACK, box_rules.NORM
        if any(v < -slack or v > norm + slack for v in (x1, y1, x2, y2)) or x1 >= x2 or y1 >= y2:
            dropped += 1
            continue
        box = [int(round(min(max(v, 0.0), float(norm)))) for v in (x1, y1, x2, y2)]
        if len(out) < ITEMS_MAX:
            out.append({"box": box, "text": label.strip()[:TEXT_MAX]})
    return "ok", out, dropped


def _image(blob: memoryview) -> np.ndarray:
    return np.frombuffer(blob, dtype=np.uint8).reshape(FACE_SIZE, FACE_SIZE, 3)


def run(request: CompareRequest, residency: Residency, token: CancelToken) -> dict[str, Any]:
    """結果 `{faces, model, tier}`。GpuMemoryError・Cancelled・ModelLoadError(載せ替え)は外へ出す。"""
    qwen = residency.use_qwen()
    faces: list[dict[str, Any]] = []
    for face, photo, render in request.faces:
        token.check()
        try:
            status, items, dropped = parse_items(qwen.ask_compare(_image(photo), _image(render)))
        except (GpuMemoryError, Cancelled):
            raise
        except TimeoutError:
            status, items, dropped = "timeout", [], 0
        except Exception:  # noqa: BLE001 — 面の失敗は種別だけにする
            status, items, dropped = "modelFailed", [], 0
        faces.append({"face": face, "status": status, "items": items, "dropped": dropped})
    return {"faces": faces, "model": qwen.model_id, "tier": residency.tier}
