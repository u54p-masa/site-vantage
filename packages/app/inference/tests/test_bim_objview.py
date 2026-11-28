"""bim/objview.py の膜の判定のパノラマと奥行きの格子(詳細設計 §20.7.6、機能設計 §19.4.6)。

奥行きの格子の期待は tests/vectors/bim-object-depth.json(tests/bim_object_vectors.py が画素の式から直接書いたもの。
vitest の UT-2707 と同じファイル)。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import bim_room
from fakes.objbuild import Inline
from sv_inference.bim import objects, objview
from sv_inference.bim.occupancy import Occupancy
from sv_inference.bim.params import ObjBox
from sv_inference.progress import CancelToken

VECTORS = Path(__file__).parent / "vectors" / "bim-object-depth.json"
COND = dict(bim_room.OBJECT_CONDITIONS)
LINE = ObjBox((5.0, 0.0, 0.0), (10.0, 1.0, 1.0), 0.0)  # 見本の点を並べる線の外接箱(y・z は ±0.5)


class FakeOccupancy:
    """パノラマの位置ごとに見えの割合を決めた占有の格子(Occupancy の blocked_many だけを持つ)。"""

    def __init__(self, ratios: dict[tuple[float, float, float], float]) -> None:
        self.ratios = ratios
        self.samples: list[np.ndarray] = []

    def blocked_many(self, p: np.ndarray, q: np.ndarray, margin: float = 0.1) -> np.ndarray:
        self.samples.append(np.asarray(p))
        visible = int(round(self.ratios[tuple(float(x) for x in q[0])] * len(p)))
        out = np.ones(len(p), dtype=bool)
        out[:visible] = False
        return out


def _line(n: int) -> np.ndarray:
    return np.stack([np.arange(n) * (10.0 / n), np.zeros(n), np.zeros(n)], axis=1)


def _select(reps: np.ndarray, panos: list[tuple[float, float, float]], ratios: list[float]) -> tuple[list[int], Any]:
    occ = FakeOccupancy({p: r for p, r in zip(panos, ratios)})
    return objview.select(reps, LINE, np.array(panos), occ, COND), occ  # type: ignore[arg-type]


def test_ut_2736_select() -> None:
    """UT-2736 膜の判定のパノラマは塊から 15 m 以内の候補を見えの割合 20% 以上で、割合の高い順・近い順に 8 枚まで。"""
    reps = _line(1000)
    panos = [(5.0, 0.5 + 15.0, 0.0), (5.0, 0.5 + 15.01, 0.0), (5.0, 3.0, 0.0), (5.0, 4.0, 0.0), (6.0, 6.5, 0.0),
             (6.0, 5.5, 0.0)] + [(k * 1.0, -2.0, 0.0) for k in range(10)]
    ratios = [1.0, 1.0, 0.2, 0.19, 0.5, 0.5] + [1.0] * 10
    chosen, occ = _select(reps, panos, ratios)
    assert all(len(s) == 200 for s in occ.samples)
    assert np.allclose(occ.samples[0], reps[::5])
    assert 1 not in chosen and 3 not in chosen and len(chosen) == 8
    assert chosen[:8] == [6, 7, 8, 9, 10, 11, 12, 13]  # 割合 1 の 11 枚のうち近い順(外接箱から 1.5 m の 10 枚)
    rest, _ = _select(reps, panos[2:6], ratios[2:6])
    assert rest == [3, 2, 0]  # 割合 0.5 の 2 枚は近い順、0.2 は最後、0.19 は選ばない


def test_ut_2737_depth_grid(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2737 奥行きの格子は bim-object-depth.json の全例で期待と一致し、範囲の全点で作って使い回す。"""
    data = json.loads(VECTORS.read_text(encoding="utf-8"))
    kinds = set()
    for case in data["cases"]:  # a
        pts = np.asarray(case["points"], dtype=np.float64).reshape(-1, 3)
        depth, count = objview.depth_grid(pts, case["position"], case["radius"], COND["depthNear"])
        assert depth.shape == (1024, 2048) and depth.dtype == np.float32 and count.dtype == np.uint8
        want_d = np.zeros(1024 * 2048, np.float32)
        want_c = np.zeros(1024 * 2048, np.uint8)
        for p in case["pixels"]:
            want_d[p["index"]] = p["depth"]
            want_c[p["index"]] = p["count"]
        assert np.array_equal(depth.reshape(-1), want_d) and np.array_equal(count.reshape(-1), want_c), case["name"]
        d = np.linalg.norm(pts - np.asarray(case["position"]), axis=1)
        kinds |= {"far" for x in d if x > case["radius"]} | {"near" for x in d if x < 0.5}
        kinds |= {"crowded" for p in case["pixels"] if p["count"] == 255}
        values, counts = np.unique(np.round(d, 9), return_counts=True)
        kinds |= {"same" for c in counts if c >= 2}
    assert kinds == {"far", "near", "crowded", "same"}
    calls: list[int] = []
    real = objview.depth_grid
    monkeypatch.setattr(objview, "depth_grid", lambda *a, **k: (calls.append(len(a[0])), real(*a, **k))[1])
    sizes: list[int] = []
    real_grids = objview.DepthGrids
    monkeypatch.setattr(objview, "DepthGrids",
                        lambda points, *a, **k: (sizes.append(len(points)), real_grids(points, *a, **k))[1])
    pts, cols, members = bim_room.floor_scene([((2.0, 2.0, 0.0), (0.4, 0.4, 0.4)), ((4.0, 4.0, 0.0), (0.4, 0.4, 0.4))])
    bim_room.scene_job(tmp_path, pts, cols, members, panoramas=[[3.0, 3.0, 1.5]])
    files: list[list[Path]] = []

    class Watch(Inline):
        def run(self, task: Path, check: Any = lambda: None) -> str:
            files.append(sorted(task.parent.glob("depth-*.bin")))
            return super().run(task, check)

    code = objects.run_job(tmp_path, 1, lambda *a: None, CancelToken(0), worker_factory=Watch)
    assert code == 0
    assert sizes == [len(pts)]  # b 説明済みの点(床)を含む範囲の全点
    assert calls == [len(pts)]  # c 2 つ目の塊で作り直さない
    assert [len(f) for f in files] == [1, 1] and files[0] == files[1]


def _blocked_panoramas() -> list[list[float]]:
    return [[8.0, 2.0, -0.5], [2.0, 5.5, -0.5]]  # 床の下の遠く(床の点が線分を遮る)


@pytest.mark.parametrize("panoramas", [[], _blocked_panoramas()])
def test_ut_2738_no_membrane(tmp_path: Path, panoramas: list[list[float]]) -> None:
    """UT-2738 見えるパノラマが無い塊は膜の削除をしない印を渡し、根拠の membrane を null にする。"""
    pts, cols, members = bim_room.floor_scene([((2.0, 2.0, 0.0), (0.4, 0.4, 0.4))])
    bim_room.scene_job(tmp_path, pts, cols, members, panoramas=panoramas)
    seen: list[Any] = []

    class Watch(Inline):
        def run(self, task: Path, check: Any = lambda: None) -> str:
            seen.append(json.loads((task / "meta.json").read_text())["grids"])
            return super().run(task, check)

    assert objects.run_job(tmp_path, 1, lambda *a: None, CancelToken(0), worker_factory=Watch) == 0
    head, _ = objects.parse_result((tmp_path / "result.svf").read_bytes())
    assert len(head["objects"]) == 1 and head["objects"][0]["evidence"]["membrane"] is None
    assert head["stats"]["noMembrane"] == 1 and seen == [[]]


def test_ut_w1443_select_branches() -> None:
    """UT-W1443 objview の境の分岐(15 m ちょうど・20% ちょうど・代表の点が 200 未満)と、選べないときの空。"""
    reps = _line(1000)
    chosen, _ = _select(reps, [(5.0, 15.5, 0.0)], [1.0])  # a
    assert chosen == [0]
    chosen, _ = _select(reps, [(5.0, 3.0, 0.0)], [0.2])  # b
    assert chosen == [0]
    few = _line(50)
    chosen, occ = _select(few, [(5.0, 3.0, 0.0)], [1.0])  # c
    assert len(occ.samples[0]) == 50 and chosen == [0]
    assert objview.select(reps, LINE, np.zeros((0, 3)), None, COND) == []
    assert objview.select(reps, LINE, np.array([[5.0, 40.0, 0.0]]), FakeOccupancy({}), COND) == []  # type: ignore[arg-type]
    real = Occupancy(np.array([[5.0, 2.0, 0.0]]), 0.05, (0.0, -1.0, -1.0), (10.0, 4.0, 1.0))
    assert objview.select(reps, LINE, np.array([[5.0, 3.0, 0.0]]), real, COND) == [0]
    depth, count = objview.depth_grid(np.array([[0.1, 0.0, 0.0]]), (0.0, 0.0, 0.0), 10.0, 0.5)
    assert not depth.any() and not count.any()
    assert objview.far_corner(np.zeros(3), np.array([-1.0, -2.0, -2.0]), np.array([3.0, 1.0, 2.0])) == \
        pytest.approx(np.sqrt(9 + 4 + 4))
