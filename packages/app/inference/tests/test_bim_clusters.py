"""bim/clusters.py の塊の分割(詳細設計 §20.7.4、機能設計 §19.4.4)。点の置き方と期待値は手で決める。"""

from __future__ import annotations

import numpy as np
import pytest

from bim_room import OBJECT_CONDITIONS
from sv_inference.bim import clusters

V = 0.05


def cond(**kw: float) -> dict[str, float]:
    return {**OBJECT_CONDITIONS, **kw}


def group(voxel: tuple[int, int, int], n: int = 10, v: float = V) -> np.ndarray:
    """ボクセル voxel の中に n 点(中心の近く)。"""
    rng = np.random.default_rng(0)
    return (np.asarray(voxel, dtype=np.float64) + 0.5 + rng.uniform(-0.3, 0.3, size=(n, 3))) * v


def split(pts: np.ndarray, **kw: float) -> clusters.Clusters:
    return clusters.split(pts, np.arange(len(pts)), cond(**kw))


@pytest.mark.parametrize("base", [(0, 0, 0), (-7, -3, -11)])
def test_ut_2726_connectivity(base: tuple[int, int, int], monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2726 塊はボクセルの 26 近傍でつなぎ、各軸 2 ボクセル以上離れたものは別にする(負の座標でも)。"""
    b = np.array(base)

    def two(delta: tuple[int, int, int]) -> int:
        pts = np.vstack([group(tuple(b)), group(tuple(b + np.array(delta)))])
        return len(split(pts, minClusterPoints=1).items)

    assert two((1, 1, 1)) == 1  # a 頂点だけで接する
    assert two((1, 0, 0)) == 1  # b 面で接する
    assert two((2, 0, 0)) == 2  # c 間に空のボクセル 1 つ
    real = np.zeros
    monkeypatch.setattr(np, "zeros", lambda shape, *a, **k: (_ for _ in ()).throw(MemoryError())
                        if np.prod(shape) > 10**7 else real(shape, *a, **k))
    assert two((200_000, 0, 0)) == 2  # d 1e4 m 離す(密な 3 次元の配列を作らない)


def test_ut_2727_discard() -> None:
    """UT-2727 点の数が捨てる塊の点の数に満たない塊は捨て、数と点の数を統計に残す。"""
    pts = np.vstack([group((0, 0, 0), 499), group((10, 0, 0), 500), group((20, 0, 0), 1200)])
    out = split(pts, minClusterPoints=500)
    assert sorted(len(c) for c in out.items) == [500, 1200]
    assert (out.stats.discarded_clusters, out.stats.discarded_points, out.stats.clusters) == (1, 499, 3)


def rod(length: float, x0: float = 0.0, y: float = 0.0, step: float = 0.01) -> np.ndarray:
    n = int(round(length / step)) + 1
    return np.stack([x0 + np.linspace(0.0, length, n), np.full(n, y), np.full(n, 0.025)], axis=1)


def test_ut_2728_too_large() -> None:
    """UT-2728 外接箱の長い辺が 20 m を超える塊と、代表の点の見積もりが上限を超える塊は tooLarge で飛ばす。"""
    out = split(np.vstack([rod(20.0, y=0.0), rod(20.05, y=5.0)]), minClusterPoints=1)  # a
    assert [len(c) for c in out.items] == [2001] and out.stats.too_large == 1

    def plate(cells: int, y: float) -> np.ndarray:  # 2 cm のボクセル cells 個を 1 点ずつ占める(つながる)
        k = np.arange(cells)
        return np.stack([(k % 40) * 0.02 + 0.01, y + (k // 40) * 0.02 + 0.01, np.full(cells, 0.01)], axis=1)

    out = split(np.vstack([plate(1000, 0.0), plate(1001, 3.0)]), minClusterPoints=1, tooLargePoints=1000)  # b
    assert [len(c) for c in out.items] == [1000] and out.stats.too_large == 1


def test_ut_2729_order_and_limit() -> None:
    """UT-2729 塊は点の数の多い順(同じなら最も小さいボクセルの番号の順)で、200 番目より後は作らずに数える。"""
    small = group((40, 0, 0), 600)  # ボクセルの番号の大きい 600
    big = group((20, 0, 0), 800)
    low = group((0, 0, 0), 600)  # ボクセルの番号の小さい 600
    pts = np.vstack([small, big, low])
    out = split(pts, minClusterPoints=500)  # a
    assert [c[0] for c in out.items] == [600, 1400, 0]
    many = np.vstack([group((4 * k, 0, 0), 500) for k in range(201)])  # b
    out = split(many, minClusterPoints=500)
    assert len(out.items) == 200 and out.stats.over_limit == 1
    assert all(np.all(np.diff(c) > 0) for c in out.items)


def test_ut_w1441_cluster_branches() -> None:
    """UT-W1441 clusters の空の入力・1 ボクセル・全部捨てる分岐と、進みと取り消しの確かめの呼び出し。"""
    assert split(np.zeros((0, 3))).items == []  # a
    assert len(split(group((3, 3, 3), 600)).items) == 1  # b
    out = split(np.vstack([group((0, 0, 0), 100), group((9, 0, 0), 100)]))  # c
    assert out.items == [] and out.stats.discarded_clusters == 2
    seen: list[float] = []
    calls = []
    clusters.split(group((0, 0, 0), 600), np.arange(600), cond(), lambda: calls.append(1), seen.append)
    assert seen[-1] == pytest.approx(1.0) and len(seen) == 13 and calls
