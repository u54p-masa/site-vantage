"""Qwen3-VL の返答の読みと箱の扱い(機能設計 §14.7 の表)。純関数。

返答は `bbox_2d` の `[x1, y1, x2, y2]`(面の画像を 0〜1000 に正規化した座標)を要素に持つ JSON の配列。
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from typing import Literal

NORM = 1000
SLACK = 10  # −10〜1010 は切り詰める
AREA_MIN = NORM * NORM * 0.0001  # 面の 0.01%
IOU_MERGE = 0.7
BOXES_MAX = 32


@dataclass
class BoxParse:
    status: Literal["ok", "badFormat"]
    boxes: list[list[float]] = field(default_factory=list)
    invalid: int = 0
    over_limit: int = 0


def _strip_fence(text: str) -> str:
    """返答を囲むコードの柵(```json … ```)を 1 組だけ外す。"""
    body = text.strip()
    if body.startswith("```") and body.endswith("```") and len(body) >= 6:
        body = body[3:-3]
        newline = body.find("\n")
        first = body if newline < 0 else body[:newline]
        if first.strip().isalpha() or not first.strip():
            body = "" if newline < 0 else body[newline + 1:]
    return body.strip()


def _reject_constant(_: str) -> float:
    raise ValueError("non-finite number")


def _coord(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def _area(box: list[float]) -> float:
    return (box[2] - box[0]) * (box[3] - box[1])


def iou(a: list[float], b: list[float]) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = _area(a) + _area(b) - inter
    return inter / union if union > 0 else 0.0


def parse_boxes(reply: str) -> BoxParse:
    """返答を読み、表の順に箱を扱う。読めなければ形式の不正。"""
    try:
        items = json.loads(_strip_fence(reply), parse_constant=_reject_constant)
    except ValueError:
        return BoxParse("badFormat")
    if not isinstance(items, list):
        return BoxParse("badFormat")
    raw: list[list[float]] = []
    for item in items:
        if not isinstance(item, dict) or "bbox_2d" not in item:
            return BoxParse("badFormat")
        coords = item["bbox_2d"]
        if not isinstance(coords, list) or len(coords) != 4:
            return BoxParse("badFormat")
        values: list[float] = []
        for value in coords:
            number = _coord(value)
            if number is None:
                return BoxParse("badFormat")
            values.append(number)
        raw.append(values)
    invalid = 0
    kept: list[list[float]] = []
    for x1, y1, x2, y2 in raw:
        if any(v < -SLACK or v > NORM + SLACK for v in (x1, y1, x2, y2)) or x1 >= x2 or y1 >= y2:
            invalid += 1
            continue
        box = [min(max(v, 0.0), float(NORM)) for v in (x1, y1, x2, y2)]
        if _area(box) < AREA_MIN:  # 小さい箱は捨てるが、無効に数えない
            continue
        kept.append(box)
    if raw and invalid == len(raw):
        return BoxParse("badFormat", invalid=invalid)
    merged = _merge_overlaps(kept)
    return BoxParse("ok", merged[:BOXES_MAX], invalid, max(0, len(merged) - BOXES_MAX))


def _merge_overlaps(boxes: list[list[float]]) -> list[list[float]]:
    """IoU が 0.7 以上の箱は大きいほうを残す(同じ大きさなら先のもの)。残す箱は先のものの位置に置く。"""
    out: list[list[float]] = []
    for box in boxes:
        hits = [i for i, other in enumerate(out) if iou(box, other) >= IOU_MERGE]
        if not hits:
            out.append(box)
        elif all(_area(box) > _area(out[i]) for i in hits):
            out[hits[0]] = box
            for i in reversed(hits[1:]):
                del out[i]
    return out


def to_pixels(box: list[float], face_size: int) -> list[float]:
    """0〜1000 の箱を面の画素へ換算する。"""
    return [v * face_size / NORM for v in box]
