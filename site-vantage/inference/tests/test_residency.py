"""residency.py の段に従う載せ方と、健康確認のモデルの置き場(機能設計 §14.2.3、詳細設計 §15.2.1)。"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from conftest import FakeQwen, FakeSam, Harness, make_residency
from sv_inference import residency as residency_mod


def test_ut_1734_health_reports_places(harness_factory: Any) -> None:
    """UT-1734 載せ方は段に従い、健康確認がモデルの置き場を返す。"""
    swap: Harness = harness_factory(make_residency([], tier=2, mode="swap"))
    together: Harness = harness_factory(make_residency([], tier=3, mode="together"))
    for h, tier, places in ((swap, 2, {"sam3.1": "gpu", "qwen3-vl-4b": "none"}),
                            (together, 3, {"sam3.1": "gpu", "qwen3-vl-4b": "gpu"})):
        body = h.health()[0].json()
        assert body["state"] == "idle" and body["tier"] == tier
        assert {m["id"]: m["place"] for m in body["models"]} == places
        assert all(m["revision"] for m in body["models"])


def test_residency_together_and_close() -> None:
    """同時の段は載せ替えない。close は止めの失敗を外へ出さない。"""
    log: list[str] = []
    res = make_residency(log, mode="together")
    res.load()
    log.clear()
    res.use_qwen()
    res.use_sam()
    assert log == []

    class StopFails(FakeQwen):
        def stop(self) -> None:
            raise RuntimeError("stop")

    make_residency(log, qwen=StopFails(log)).close()


MANIFEST = {
    "models": [{"id": "sam3.1", "repo": "facebook/sam3.1", "revision": "abc", "include": ["sam3.pt"]},
               {"id": "qwen3-vl-4b", "repo": "Qwen/Qwen3-VL-4B-Instruct-GGUF", "revision": "def",
                "include": ["Qwen3VL-4B-Instruct-Q4_K_M.gguf", "mmproj-Qwen3VL-4B-Instruct-Q8_0.gguf"]},
               {"id": "qwen3-vl-2b", "repo": "Qwen/Qwen3-VL-2B-Instruct-GGUF", "revision": "ghi"}],
    "tiers": [{"tier": 1, "qwen": "qwen3-vl-2b", "residency": "swap"},
              {"tier": 2, "qwen": "qwen3-vl-4b", "residency": "swap"},
              {"tier": 3, "qwen": "qwen3-vl-8b", "residency": "swap"},
              {"tier": 4, "qwen": "qwen3-vl-4b", "residency": "other"}],
}


def test_plan_tier_from_manifest(tmp_path: Path) -> None:
    """段の表とモデルの表から載せ方と Hugging Face のキャッシュのファイルを求める(詳細設計 §15.5.2)。"""
    plan = residency_mod.plan_tier(MANIFEST, 2, tmp_path)
    snap = tmp_path / "hub" / "models--Qwen--Qwen3-VL-4B-Instruct-GGUF" / "snapshots" / "def"
    assert plan.mode == "swap" and plan.qwen.files == (snap / "Qwen3VL-4B-Instruct-Q4_K_M.gguf",
                                                       snap / "mmproj-Qwen3VL-4B-Instruct-Q8_0.gguf")
    assert plan.sam.files[0].name == "sam3.pt"
    assert residency_mod.plan_tier(MANIFEST, 1, tmp_path).qwen.files[0].name == "ghi"
    for tier in (3, 4, 9):
        with pytest.raises(ValueError):
            residency_mod.plan_tier(MANIFEST, tier, tmp_path)
    assert isinstance(FakeSam([]).place, str)
