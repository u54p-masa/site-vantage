"""文字を読む `vlm`(詳細設計 §16.4.4、機能設計 §15.6.3)。問いの文・画像の縮め・返答の読みの純関数と、
Qwen3-VL の呼び出しの包み。

画像は長辺を 1,280 px 以下に面積平均で縮め、PNG で渡す。生成は決まった手順(温度 0)・出力の上限 512 トークン。
返答は `{"readable", "lines", "items", "arrow"}` の JSON だけで、形が 1 か所でも違えば `badFormat`。
受けた画像と読んだ文字列はファイルとログに書かない(要件 §4.15.4)。
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from typing import Any, Literal

import numpy as np

from .boxes import _strip_fence
from .models.qwen import encode_png
from .residency import GpuMemoryError, Residency

LONG_SIDE_MAX = 1280
MAX_TOKENS = 512
TEMPERATURE = 0.0
LINES_MAX = 64
LINE_MAX = 500
ARROW_KINDS = ("none", "one", "both", "unknown")
_SCRIPTS = {
    "latin": "The text is mainly Latin letters, digits and symbols.",
    "japanese": "The text is mainly Japanese (kanji, kana) and may include Latin letters and digits.",
    "mixed": "The text mixes Japanese and Latin letters, digits and symbols.",
}

Status = Literal["ok", "badFormat", "timeout", "modelFailed"]


@dataclass(frozen=True)
class Item:
    key: str
    name: str


@dataclass(frozen=True)
class VlmAsk:
    """読みの要求のうち問いに要るもの(詳細設計 §16.4.1 の readText の payload)。"""

    script: str
    vertical: bool
    items: tuple[Item, ...] = ()
    hint: str = ""
    direction: str = "none"


@dataclass
class VlmRead:
    status: Status
    readable: bool = False
    lines: list[str] = field(default_factory=list)
    items: dict[str, str] = field(default_factory=dict)
    arrow: dict[str, Any] = field(default_factory=lambda: {"kind": "none"})

    def to_json(self) -> dict[str, Any]:
        return {"readable": self.readable, "lines": list(self.lines), "items": dict(self.items),
                "arrow": dict(self.arrow)}


def wants_arrow(ask: VlmAsk) -> bool:
    return ask.direction != "none"


def build_prompt(ask: VlmAsk) -> str:
    """読む項目のキーと名前・ヒント・主な文字・縦書き・向きの読み方を並べ、JSON だけを返させる。"""
    lines = ["Read all the text on the plate in the image.", _SCRIPTS.get(ask.script, _SCRIPTS["mixed"])]
    if ask.vertical:
        lines.append("Some lines may be written vertically; read vertical lines top to bottom, "
                     "and order vertical lines from right to left.")
    else:
        lines.append("The lines are written horizontally; order them from top to bottom.")
    if ask.hint.strip():
        lines.append("Hint: " + " ".join(ask.hint.split()))
    if ask.items:
        lines.append("Fill these items from the text (key: name); use an empty string when an item is absent:")
        lines.extend(f"{item.key}: {item.name}" for item in ask.items)
    keys = ", ".join(f'"{item.key}": "<text>"' for item in ask.items)
    shape = f'{{"readable": true or false, "lines": ["<line>", ...], "items": {{{keys}}}'
    if wants_arrow(ask):
        lines.append("Look for a direction arrow on the plate. kind is \"none\" when there is no arrow, \"one\" "
                     "for a single-headed arrow, \"both\" for a double-headed arrow, and \"unknown\" when an "
                     "arrow is present but its direction cannot be read. When kind is \"one\", give angle in "
                     "degrees 0-359 in the image: right is 0, counterclockwise.")
        shape += ', "arrow": {"kind": "none" | "one" | "both" | "unknown", "angle": <0-359, only for one>}'
    shape += "}"
    lines.append("Set readable to false when the text cannot be read.")
    lines.append("Return only this JSON and no other text: " + shape)
    return "\n".join(lines)


def shrink(image: np.ndarray) -> np.ndarray:
    """長辺を 1,280 px 以下に面積平均で縮める(縮める要が無ければそのまま)。"""
    height, width = image.shape[:2]
    long_side = max(width, height)
    if long_side <= LONG_SIDE_MAX:
        return image
    scale = LONG_SIDE_MAX / long_side
    new_w = max(1, round(width * scale))
    new_h = max(1, round(height * scale))
    from PIL import Image

    resized = Image.fromarray(image).resize((new_w, new_h), Image.Resampling.BOX)
    return np.asarray(resized, dtype=np.uint8)


def _reject_constant(_: str) -> Any:
    raise ValueError("non-finite number")


def _bad() -> VlmRead:
    return VlmRead("badFormat")


def _arrow(value: object) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    kind = value.get("kind")
    if kind not in ARROW_KINDS:
        return None
    if kind == "one":
        if set(value) != {"kind", "angle"}:
            return None
        angle = value["angle"]
        if isinstance(angle, bool) or not isinstance(angle, (int, float)) or not math.isfinite(angle) \
                or not 0 <= angle <= 359:
            return None
        return {"kind": "one", "angleDeg": float(angle)}
    if set(value) != {"kind"}:
        return None
    return {"kind": kind}


def parse_reply(reply: str, ask: VlmAsk) -> VlmRead:
    """返答を読む。形が合わなければ badFormat。readable 偽は行と項目を空にする。"""
    try:
        value = json.loads(_strip_fence(reply), parse_constant=_reject_constant)
    except ValueError:
        return _bad()
    if not isinstance(value, dict):
        return _bad()
    need = {"readable", "lines", "items"}
    arrow_wanted = wants_arrow(ask)
    keys = set(value)
    if arrow_wanted:
        if keys != need | {"arrow"}:
            return _bad()
    elif keys != need and keys != need | {"arrow"}:
        return _bad()
    readable, lines, items = value["readable"], value["lines"], value["items"]
    if not isinstance(readable, bool) or not isinstance(lines, list) or not isinstance(items, dict):
        return _bad()
    if len(lines) > LINES_MAX or any(not isinstance(line, str) or len(line) > LINE_MAX for line in lines):
        return _bad()
    allowed = {item.key for item in ask.items}
    if any(key not in allowed or not isinstance(text, str) or len(text) > LINE_MAX for key, text in items.items()):
        return _bad()
    arrow: dict[str, Any] = {"kind": "none"}
    if arrow_wanted:
        parsed = _arrow(value["arrow"])
        if parsed is None:
            return _bad()
        arrow = parsed
    if not readable:
        return VlmRead("ok", False, [], {}, arrow)
    return VlmRead("ok", True, list(lines), dict(items), arrow)


def read(residency: Residency, image: np.ndarray, ask: VlmAsk) -> VlmRead:
    """Qwen3-VL で読む。時間切れは timeout、モデルの失敗は modelFailed。GPU のメモリ不足と取り消しは外へ出す。"""
    png = encode_png(np.ascontiguousarray(shrink(image)))
    qwen = residency.use_qwen()
    try:
        reply = qwen.read_text(png, build_prompt(ask), max_tokens=MAX_TOKENS, temperature=TEMPERATURE)
    except GpuMemoryError:
        raise
    except TimeoutError:
        return VlmRead("timeout")
    except Exception:  # noqa: BLE001 — 種別だけにする(例外の文に読んだ文字列を載せない)
        return VlmRead("modelFailed")
    return parse_reply(reply, ask)
