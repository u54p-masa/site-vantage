"""プレートを探す問いの文と返答の読み(詳細設計 §16.4.3、機能設計 §15.4)。純関数。

返答は面ごとの JSON の配列で、要素は `{"box_2d": [x1, y1, x2, y2], "groups": [{"id": …, "score": 0〜1}]}`。
座標は面の画像を 0〜1000 に正規化したもの。読みは機能設計 §14.7 の表(JSON の取り出し・切り詰め・小さい箱・
重なり)に従い、プレートでは次を足す。

- 座標の入れ替わり(x1 > x2・y1 > y2)は入れ替えて採り、面積 0 の箱は無効に数える。
- `groups` が無い・空・配列でない、要素が辞書でない、選んだ ID の外、`score` が 0〜1 の数でない箱は無効に数える。
- 1 つの箱の中の同じ ID は高い `score` のほうを採る。
- 1 面の箱は 64 個まで(確からしさの最大の高い順)。超えた分は `over_limit` に数える。

Qwen3-VL が慣れた `bbox_2d` の名前も `box_2d` と同じに受ける。
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from typing import Literal

from .boxes import AREA_MIN, IOU_MERGE, NORM, SLACK, _strip_fence, iou
from .protocol import OBJECTS_MAX

BOX_KEYS = ("box_2d", "bbox_2d")


@dataclass(frozen=True)
class GroupRef:
    """問いに載せるグループ(詳細設計 §16.4.1 の payload の groups)。"""

    id: str
    prompt: str
    sam_word: str


@dataclass
class PlateBox:
    box: list[float]
    #: (グループの ID, 確からしさ) の列。確からしさの高い順。
    groups: list[tuple[str, float]]

    @property
    def best(self) -> tuple[str, float]:
        return self.groups[0]


@dataclass
class PlateParse:
    status: Literal["ok", "badFormat"]
    boxes: list[PlateBox] = field(default_factory=list)
    invalid: int = 0
    over_limit: int = 0


def _one_line(text: str) -> str:
    return " ".join(text.split())


def build_prompt(groups: list[GroupRef]) -> str:
    """選んだグループの ID と指示を 1 行ずつ並べ、返す JSON の形を指示する。文の組み立てはここだけ。"""
    lines = [
        "Find every plate, sign, label or marker in the image that matches one of the groups below.",
        "Groups (one per line, as id: description):",
        *(f"{g.id}: {_one_line(g.prompt)}" for g in groups),
        'Return only a JSON array; each element is {"box_2d": [x1, y1, x2, y2], "groups": '
        '[{"id": "<group id>", "score": <0 to 1>}]} with coordinates normalized to 0-1000 of the image. '
        "List in groups every group the plate may belong to, with your confidence as score. "
        f"Return at most {OBJECTS_MAX} elements, and [] if nothing matches. No other text.",
    ]
    return "\n".join(lines)


def _reject_constant(_: str) -> float:
    raise ValueError("non-finite number")


def _number(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def _box_of(item: dict[str, object]) -> list[float] | None:
    """箱の 4 つの数。キーが無い・4 つの数でなければ None(形式の不正)。"""
    key = next((k for k in BOX_KEYS if k in item), None)
    if key is None:
        return None
    coords = item[key]
    if not isinstance(coords, list) or len(coords) != 4:
        return None
    values = [_number(v) for v in coords]
    if any(v is None for v in values):
        return None
    return [float(v) for v in values]  # type: ignore[arg-type]


def _groups_of(value: object, allowed: set[str]) -> list[tuple[str, float]] | None:
    """箱のグループの候補。無効なら None。同じ ID は高いほうを採り、高い順に並べる。"""
    if not isinstance(value, list) or not value:
        return None
    best: dict[str, float] = {}
    for entry in value:
        if not isinstance(entry, dict):
            return None
        group_id = entry.get("id")
        score = _number(entry.get("score"))
        if not isinstance(group_id, str) or group_id not in allowed or score is None or not 0 <= score <= 1:
            return None
        if score > best.get(group_id, -1.0):
            best[group_id] = score
    return sorted(best.items(), key=lambda pair: (-pair[1], pair[0]))


def _area(box: list[float]) -> float:
    return (box[2] - box[0]) * (box[3] - box[1])


def _normalize(raw: list[float]) -> list[float] | None:
    """範囲の外は None(無効)。入れ替わりは直し、0〜1000 に切り詰める。面積 0 は None。"""
    if any(v < -SLACK or v > NORM + SLACK for v in raw):
        return None
    x1, x2 = sorted((raw[0], raw[2]))
    y1, y2 = sorted((raw[1], raw[3]))
    box = [min(max(v, 0.0), float(NORM)) for v in (x1, y1, x2, y2)]
    return box if _area(box) > 0 else None


def parse_plates(reply: str, allowed: set[str]) -> PlateParse:
    """返答を読む。配列として読めない・箱の座標が読めない要素があれば形式の不正。"""
    try:
        items = json.loads(_strip_fence(reply), parse_constant=_reject_constant)
    except ValueError:
        return PlateParse("badFormat")
    if not isinstance(items, list):
        return PlateParse("badFormat")
    parsed: list[tuple[list[float], object]] = []
    for item in items:
        if not isinstance(item, dict):
            return PlateParse("badFormat")
        raw = _box_of(item)
        if raw is None:
            return PlateParse("badFormat")
        parsed.append((raw, item.get("groups")))
    invalid = 0
    kept: list[PlateBox] = []
    for raw, groups_value in parsed:
        box = _normalize(raw)
        groups = _groups_of(groups_value, allowed)
        if box is None or groups is None:
            invalid += 1
            continue
        if _area(box) < AREA_MIN:  # 小さい箱は捨てるが、無効に数えない
            continue
        kept.append(PlateBox(box, groups))
    if parsed and invalid == len(parsed):
        return PlateParse("badFormat", invalid=invalid)
    merged = sorted(_merge_overlaps(kept), key=lambda b: -b.best[1])
    return PlateParse("ok", merged[:OBJECTS_MAX], invalid, max(0, len(merged) - OBJECTS_MAX))


def _merge_overlaps(boxes: list[PlateBox]) -> list[PlateBox]:
    """IoU が 0.7 以上の箱は大きいほうを残し(同じなら先のもの)、グループの候補は ID ごとの高いほうで合わせる。"""
    out: list[PlateBox] = []
    for plate in boxes:
        hits = [i for i, other in enumerate(out) if iou(plate.box, other.box) >= IOU_MERGE]
        if not hits:
            out.append(plate)
            continue
        scores: dict[str, float] = {}
        for candidate in [plate, *(out[i] for i in hits)]:
            for group_id, score in candidate.groups:
                scores[group_id] = max(score, scores.get(group_id, -1.0))
        winner = out[hits[0]].box
        for i in hits[1:]:
            if _area(out[i].box) > _area(winner):
                winner = out[i].box
        if _area(plate.box) > _area(winner):
            winner = plate.box
        out[hits[0]] = PlateBox(winner, sorted(scores.items(), key=lambda pair: (-pair[1], pair[0])))
        for i in reversed(hits[1:]):
            del out[i]
    return out
