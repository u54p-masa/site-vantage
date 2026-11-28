"""read_vlm.py の問いの文・画像の縮め・返答の読み(詳細設計 §16.4.4)。"""

from __future__ import annotations

import io
import json
from typing import Any

import numpy as np
import pytest
from PIL import Image

from conftest import FakeQwen, make_residency
from sv_inference import read_vlm
from sv_inference.read_vlm import Item, VlmAsk
from sv_inference.residency import GpuMemoryError

NAMEPLATE = VlmAsk("mixed", False, (Item("model", "型式"), Item("product", "製品名"), Item("maker", "製造者"),
                                    Item("serial", "製造番号"), Item("year", "製造年")),
                   "銘板の型式は英数字とハイフン", "none")


def test_ut_1968_prompt() -> None:
    """UT-1968 問いの文は読む項目・ヒント・主な文字・縦書き・向きの読み方を並べ、none では矢印を求めない。"""
    prompt = read_vlm.build_prompt(NAMEPLATE)
    for item in NAMEPLATE.items:
        assert f"{item.key}: {item.name}" in prompt and f'"{item.key}"' in prompt
    assert "Hint: 銘板の型式は英数字とハイフン" in prompt
    assert "mixes Japanese and Latin" in prompt and "horizontally" in prompt
    assert "arrow" not in prompt.lower()
    for direction in ("arrow", "flow"):  # b・c
        other = read_vlm.build_prompt(VlmAsk("japanese", True, (), "", direction))
        assert '"arrow": {"kind": "none" | "one" | "both" | "unknown", "angle"' in other
        assert "vertically" in other and "mainly Japanese" in other and "Hint:" not in other
    assert "mainly Latin" in read_vlm.build_prompt(VlmAsk("latin", False))


def _png_size(png: bytes) -> tuple[int, int]:
    with Image.open(io.BytesIO(png)) as img:
        assert img.format == "PNG"
        return img.size


def test_ut_1969_shrink_and_generation() -> None:
    """UT-1969 長辺を 1,280 px 以下に面積平均で縮め、生成は温度 0・512 トークンまで。"""
    log: list[str] = []
    qwen = FakeQwen(log)
    residency = make_residency(log, qwen=qwen)
    for width, height in ((1600, 400), (1280, 900), (640, 32)):
        image = np.zeros((height, width, 3), dtype=np.uint8)
        image[:, : width // 2] = 200
        assert read_vlm.read(residency, image, VlmAsk("latin", False)).status == "ok"
    sizes = [_png_size(r["png"]) for r in qwen.reads]
    assert sizes == [(1280, 320), (1280, 900), (640, 32)]
    assert all(r["temperature"] == 0 and r["max_tokens"] == 512 for r in qwen.reads)
    # 面積平均: 白黒の縞(2 px ずつ)を半分に縮めると、各画素が 2 つの平均の灰になる
    stripes = np.zeros((4, 2560, 3), dtype=np.uint8)
    stripes[:, 0::2] = 255
    small = read_vlm.shrink(stripes)
    assert small.shape == (2, 1280, 3) and np.all(np.abs(small.astype(int) - 128) <= 1)

def _reply(**over: Any) -> str:
    value: dict[str, Any] = {"readable": True, "lines": ["AHU-3F-01", "空調機"], "items": {"model": "AHU-3F-01"}}
    value.update(over)
    return json.dumps({k: v for k, v in value.items() if v is not ...}, ensure_ascii=False)


def test_ut_1970_reply() -> None:
    """UT-1970 返答は形が合わなければ badFormat で、readable 偽は行と項目を空にする。"""
    arrow = VlmAsk("mixed", False, (Item("model", "型式"),), "", "arrow")
    plain = VlmAsk("mixed", False, (Item("model", "型式"),), "", "none")
    ok = read_vlm.parse_reply(_reply(arrow={"kind": "one", "angle": 90}), arrow)  # a
    assert ok.status == "ok" and ok.lines == ["AHU-3F-01", "空調機"] and ok.items == {"model": "AHU-3F-01"}
    assert ok.arrow == {"kind": "one", "angleDeg": 90.0}
    bad = [
        "not json",  # b
        _reply(lines=..., arrow={"kind": "none"}),  # c
        _reply(arrow={"kind": "none"}, extra=1),  # d
        _reply(items={"maker": "x"}, arrow={"kind": "none"}),  # e
        _reply(lines=["x"] * 65, arrow={"kind": "none"}),  # f
        _reply(lines=["x" * 501], arrow={"kind": "none"}),  # g
        _reply(arrow={"kind": "one", "angle": 360}),  # h
        _reply(arrow={"kind": "one"}),  # h
    ]
    for reply in bad:
        assert read_vlm.parse_reply(reply, arrow).status == "badFormat", reply[:40]
    hidden = read_vlm.parse_reply(_reply(readable=False, arrow={"kind": "unknown"}), arrow)  # i
    assert hidden.status == "ok" and hidden.readable is False and hidden.lines == [] and hidden.items == {}
    assert hidden.arrow == {"kind": "unknown"}
    none = read_vlm.parse_reply(_reply(), plain)  # j
    assert none.status == "ok" and none.arrow == {"kind": "none"}
    assert none.to_json() == {"readable": True, "lines": ["AHU-3F-01", "空調機"], "items": {"model": "AHU-3F-01"},
                              "arrow": {"kind": "none"}}


def test_ut_w1081_branches() -> None:
    """UT-W1081 返答の読みの分岐: readable・items・lines の型、kind の 4 つと angle の境。"""
    ask = VlmAsk("mixed", False, (Item("model", "型式"),), "", "arrow")
    for over in ({"readable": "yes"}, {"items": ["model"]}, {"lines": [1]}, {"lines": "x"},
                 {"items": {"model": 3}}, {"items": {"model": "x" * 501}}):
        assert read_vlm.parse_reply(_reply(arrow={"kind": "none"}, **over), ask).status == "badFormat"
    for kind in ("none", "both", "unknown"):
        assert read_vlm.parse_reply(_reply(arrow={"kind": kind}), ask).arrow == {"kind": kind}
        assert read_vlm.parse_reply(_reply(arrow={"kind": kind, "angle": 10}), ask).status == "badFormat"
    for angle, status in ((0, "ok"), (359, "ok"), (-1, "badFormat"), (359.5, "badFormat"), (True, "badFormat"),
                          ("90", "badFormat")):
        assert read_vlm.parse_reply(_reply(arrow={"kind": "one", "angle": angle}), ask).status == status
    for arrow in ({"kind": "left"}, "one", {"kind": "one", "angle": 3, "x": 1}):
        assert read_vlm.parse_reply(_reply(arrow=arrow), ask).status == "badFormat"
    assert read_vlm.parse_reply("[1]", ask).status == "badFormat"
    assert read_vlm.parse_reply("[NaN]", ask).status == "badFormat"
    assert read_vlm.parse_reply(_reply(), ask).status == "badFormat"  # arrow を求めたのに無い
    plain = VlmAsk("mixed", False, (Item("model", "型式"),))
    assert read_vlm.parse_reply(_reply(extra=1), plain).status == "badFormat"
    assert read_vlm.parse_reply("```json\n" + _reply() + "\n```", plain).status == "ok"


@pytest.mark.parametrize("error,status", [(TimeoutError(), "timeout"), (RuntimeError("x"), "modelFailed")])
def test_read_failures(error: BaseException, status: str) -> None:
    """Qwen3-VL の時間切れは timeout、他の失敗は modelFailed、GPU のメモリ不足は外へ出す(詳細設計 §16.4.4)。"""

    def raise_it(prompt: str) -> str:
        raise error

    log: list[str] = []
    residency = make_residency(log, qwen=FakeQwen(log, read=raise_it))
    assert read_vlm.read(residency, np.zeros((4, 4, 3), dtype=np.uint8), VlmAsk("latin", False)).status == status

    def oom(prompt: str) -> str:
        raise GpuMemoryError()

    residency = make_residency(log, qwen=FakeQwen(log, read=oom))
    with pytest.raises(GpuMemoryError):
        read_vlm.read(residency, np.zeros((4, 4, 3), dtype=np.uint8), VlmAsk("latin", False))
