"""translate.py の語の訳と、訳の前後の載せ方(機能設計 §14.2.3・§14.7)。"""

from __future__ import annotations

import json
from typing import Any

import pytest

from conftest import FakeQwen, FakeSam, Harness, face_blob, make_residency, segment_header
from sv_inference import translate


def _places(h: Harness) -> dict[str, str]:
    return {m["id"]: m["place"] for m in h.health()[0].json()["models"]}


def test_ut_1733_translate_loads_qwen_once(harness_factory: Any) -> None:
    """UT-1733 語の訳は英語の名詞句を返し、実行の初めに Qwen を 1 回だけ載せる。"""
    log: list[str] = []
    places: list[dict[str, str]] = []
    h: Harness | None = None

    def qwen_script(face: int, text: str) -> str:
        assert h is not None
        places.append({"sam": h.residency.sam.place, "qwen": h.residency.qwen.place})
        return "fire extinguisher" if face == -1 else "[]"

    def sam_script(face: int, prompt: Any) -> list[Any]:
        assert h is not None
        places.append({"sam": h.residency.sam.place, "qwen": h.residency.qwen.place})
        return []

    h = harness_factory(make_residency(log, tier=1, sam=FakeSam(log, sam_script), qwen=FakeQwen(log, qwen_script)))
    res, _ = h.send("POST", "/v1/translate", json.dumps({"text": "消火器"}).encode("utf-8"))
    assert res.status == 200 and res.json() == {"phrase": "fire extinguisher"}
    assert places == [{"sam": "cpu", "qwen": "gpu"}]
    res, _ = h.segment(segment_header(text="fire extinguisher"), [face_blob(f) for f in range(6)])
    assert res.status == 200
    assert all(p == {"sam": "gpu", "qwen": "none"} for p in places[1:]) and len(places) == 7
    assert log.count("qwen.start") == 1 and log.count("qwen.translate") == 1
    assert _places(h) == {"sam3.1": "gpu", "qwen3-vl-4b": "none"}


def test_translate_clean_phrase() -> None:
    """訳の返答は最初の行から引用符と句点を外し、英語の句でなければ失敗(詳細設計 §15.2.2 の modelFailed)。"""
    assert translate.clean_phrase('\n  "Fire extinguisher."\nextra') == "Fire extinguisher"
    for reply in ("", "消火器", "x" * 65, "\n\n"):
        with pytest.raises(translate.TranslateError):
            translate.clean_phrase(reply)
