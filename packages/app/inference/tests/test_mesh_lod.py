"""mesh/lod.py の粗さの段(詳細設計 §19.7.2・§19.13、機能設計 §18.4.2)。

偽の減らしは `lod.simplify` と同じ形(頂点・面・目標・Open3D へ渡す名前付きの値)で、渡されたものを控え、決めた
メッシュを返す。縁を保つ重みを受けない版の偽物は、Open3D の古い版と同じく名前付きの値に TypeError を返す。
"""

from __future__ import annotations

from typing import Any, Callable

import numpy as np
import pytest

import mesh_score
from mesh_shapes import merge, square
from sv_inference.mesh import lod
from sv_inference.mesh.clip import clip_to_box
from sv_inference.mesh.schema import BoxL, MeshArrays

RATIOS = (0.25, 0.0625)
BOX = BoxL((0.0, 0.0, 0.0), (5.0, 5.0, 1.5))


def _plane(faces: int) -> MeshArrays:
    """z = 0 の平面から faces 枚の面を取ったもの(頂点ごとに違う色)。"""
    cells = int(np.ceil(np.sqrt(faces / 2)))
    mesh = square((0.0, 0.0, 0.0), 2, 1.0, cells)
    used = mesh.faces[:faces]
    rng = np.random.default_rng(faces)
    return MeshArrays(mesh.vertices, used, rng.integers(0, 256, (len(mesh.vertices), 3)).astype(np.uint8))


class FakeSimplify:
    """減らしの偽物。targets・入力の面の数・名前付きの値を控える。answer(target, k) が返す面の数を決める。"""

    def __init__(self, answer: Callable[[int, int], int] | None = None, *, weight: bool = True,
                 make: Callable[[int], tuple[np.ndarray, np.ndarray]] | None = None) -> None:
        self.answer = answer or (lambda target, k: target)
        self.weight = weight
        self.make = make
        self.targets: list[int] = []
        self.inputs: list[int] = []
        self.options: list[dict[str, Any]] = []
        self.before: Callable[[int], None] | None = None

    def __call__(self, vertices: np.ndarray, faces: np.ndarray, target: int, **options: Any
                 ) -> tuple[np.ndarray, np.ndarray]:
        if options and not self.weight:
            raise TypeError("simplify_quadric_decimation(): incompatible function arguments")
        k = len(self.targets)
        self.targets.append(int(target))
        self.inputs.append(len(faces))
        self.options.append(dict(options))
        if self.before is not None:
            self.before(k)
        if self.make is not None:
            return self.make(k)
        n = min(len(faces), self.answer(int(target), k))
        return np.asarray(vertices), np.asarray(faces)[:n]


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch) -> Callable[..., FakeSimplify]:
    def install(*args: Any, **kwargs: Any) -> FakeSimplify:
        f = FakeSimplify(*args, **kwargs)
        monkeypatch.setattr(lod, "simplify", f)
        return f
    return install


def _as_dict(mesh: MeshArrays) -> dict[str, Any]:
    return {"vertices": mesh.vertices, "faces": mesh.faces, "colors": mesh.colors}


def test_ut_2560_target(fake: Callable[..., FakeSimplify]) -> None:
    """UT-2560 decimate_lod の目標は面の数 × 比の四捨五入で 1 以上(偶数への丸めにしない)。"""
    f = fake()
    lod.decimate_lod(_plane(1000), BOX, (0.25,), 1)  # a
    lod.decimate_lod(_plane(1000), BOX, (0.0625,), 1)  # b: 62.5 → 63
    lod.decimate_lod(_plane(3), BOX, RATIOS, 1)  # c
    lod.decimate_lod(_plane(10), BOX, (0.25,), 1)  # d: 2.5 → 3
    assert f.targets == [250, 63, 1, 1, 3]
    assert lod.target_of(1000, 0.0625) == 63 != round(62.5)


def test_ut_2561_from_fine(fake: Callable[..., FakeSimplify]) -> None:
    """UT-2561 粗さの段はどちらも細かい段から作り、boundary_weight を渡す。"""
    f = fake()
    levels, _ = lod.decimate_lod(_plane(1000), BOX, RATIOS, 1)
    assert f.inputs == [1000, 1000]
    assert all(o == {"boundary_weight": lod.BOUNDARY_WEIGHT} for o in f.options)
    assert [m.face_count for m in levels] == [250, 63]


@pytest.mark.parametrize("answers, targets, retargeted, out", [
    ([230], [250, 63], 0, 0),  # a
    ([200, 240], [250, 313, 63], 1, 0),  # b: 250 × 250 ÷ 200 = 312.5 → 313
    ([200, 200], [250, 313, 63], 1, 1),  # c
])
def test_ut_2562_tolerance(fake: Callable[..., FakeSimplify], answers: list[int], targets: list[int],
                           retargeted: int, out: int) -> None:
    """UT-2562 面の数が目標の ±10% の外なら目標 × 目標 ÷ F' で 1 回だけ作り直し、それでも外なら作り直した方を使う
    (AC-570)。"""
    f = fake(lambda target, k: answers[k] if k < len(answers) else target)
    levels, stats = lod.decimate_lod(_plane(1000), BOX, RATIOS, 1)
    assert f.targets == targets
    assert (stats.retargeted, stats.out_of_tolerance) == (retargeted, out)
    assert levels[0].face_count == answers[-1]
    assert stats.to_json() == {"snapped": 0, "retargeted": retargeted, "outOfTolerance": out}


def _made(vertices: list[list[float]], faces: list[list[int]]) -> Callable[[int], tuple[np.ndarray, np.ndarray]]:
    return lambda k: (np.asarray(vertices, dtype=np.float64), np.asarray(faces))


def test_ut_2563_snap(fake: Callable[..., FakeSimplify]) -> None:
    """UT-2563 芯の各辺の半分 + 0.1 mm の外の頂点を外れた軸ごとに芯の面へ寄せ、潰れた面と使わない頂点を除く。"""
    fine = _plane(8)
    base = [[4.0, 0.0, 0.0], [4.0, 1.0, 0.0]]
    fake(make=_made(base + [[5.00009, 0.0, 0.0]], [[0, 1, 2]]))  # a
    levels, stats = lod.decimate_lod(fine, BOX, RATIOS, 1)
    assert levels[0].vertices[2].tolist() == [5.00009, 0.0, 0.0] and stats.snapped == 0
    fake(make=_made(base + [[5.0002, 5.0003, 0.0]], [[0, 1, 2]]))  # b
    levels, stats = lod.decimate_lod(fine, BOX, (0.25,), 1)
    assert levels[0].vertices[2].tolist() == [5.0, 5.0, 0.0] and stats.snapped == 1
    thin = [[5.001, 2.0, 0.0], [5.002, 2.0, 0.0], [5.003, 2.0, 1e-6]]  # c: x に並ぶ細い面
    fake(make=_made(base + [[4.0, 0.0, 1.0]] + thin, [[0, 1, 2], [3, 4, 5]]))
    levels, stats = lod.decimate_lod(fine, BOX, RATIOS, 1)
    for level in levels:
        assert level.face_count == 1 and len(level.vertices) == 3
        assert mesh_score.tile_outside_vertices(_as_dict(level), BOX) == 0
    assert stats.snapped == 6


def test_ut_2564_recolor(fake: Callable[..., FakeSimplify]) -> None:
    """UT-2564 粗さの段の頂点の色は細かい段の最も近い頂点の色に付け直す(色を落とす偽物と実物の両方)。"""
    fine = square((0.0, 0.0, 0.0), 2, 1.0, 32)
    assert fine.face_count == 2048
    fine.colors = np.random.default_rng(1).integers(0, 256, (len(fine.vertices), 3)).astype(np.uint8)
    real = lod.simplify
    f = fake(make=lambda k: (fine.vertices[::3] + 1e-4, np.array([[0, 1, 40]])))  # 頂点を少しずらし、色を持たない
    levels, _ = lod.decimate_lod(fine, BOX, RATIOS, 1)
    assert len(f.targets) >= 2
    for level in levels:
        assert mesh_score.lod_color_error(_as_dict(fine), _as_dict(level)) == 0
    levels, _ = _real(fine, real)
    for level in levels:
        assert level.face_count and mesh_score.lod_color_error(_as_dict(fine), _as_dict(level)) == 0


def _real(fine: MeshArrays, real: Callable[..., Any]) -> tuple[list[MeshArrays], lod.LodStats]:
    mp = pytest.MonkeyPatch()
    mp.setattr(lod, "simplify", real)
    try:
        return lod.decimate_lod(fine, BOX, RATIOS, 1)
    finally:
        mp.undo()


def bumpy_box(cells: int = 59) -> tuple[MeshArrays, BoxL]:
    """1 辺 2 m の箱の 6 面に凹凸を付け、芯(半分の辺 1.2・1.2・0.7)で上下を切ったもの(縁は芯の z の面の上)。"""
    sides = []
    for axis in range(3):
        for sign in (1.0, -1.0):
            center = [0.0, 0.0, 0.0]
            center[axis] = sign
            sides.append(square(tuple(center), axis, 1.0, cells))  # type: ignore[arg-type]
    box_mesh = merge(*sides)
    uniq, inverse = np.unique(np.round(box_mesh.vertices, 9), axis=0, return_inverse=True)  # 箱の稜で頂点をつなぐ
    box_mesh = MeshArrays(uniq, inverse.reshape(-1)[box_mesh.faces])
    v = box_mesh.vertices.copy()
    bump = 0.03 * np.sin(7 * v[:, 0] + 3 * v[:, 1]) * np.cos(5 * v[:, 2])
    v *= (1 + bump)[:, None]
    core = BoxL((0.0, 0.0, 0.0), (1.2, 1.2, 0.7))
    clipped, _ = clip_to_box(MeshArrays(v, box_mesh.faces), core)
    clipped.colors = np.random.default_rng(2).integers(0, 256, (len(clipped.vertices), 3)).astype(np.uint8)
    return clipped, core


def test_ut_2565_boundary_and_repeat() -> None:
    """UT-2565 芯で切った箱の縁は粗さの段でも芯の面の上に残り、同じ入力とスレッドの数なら同じ出力になる。"""
    fine, core = bumpy_box()
    assert 18_000 <= fine.face_count <= 22_000
    edges = mesh_score.boundary_edges(fine.faces)
    assert len(edges) and lod._on_core(fine.vertices, core)[edges].all()
    first, _ = lod.decimate_lod(fine, core, RATIOS, 2)
    second, _ = lod.decimate_lod(fine, core, RATIOS, 2)
    for level, ratio in zip(first, RATIOS):
        edges = mesh_score.boundary_edges(level.faces)
        assert len(edges) and lod._on_core(level.vertices, core)[edges].all()
        assert abs(level.face_count - lod.target_of(fine.face_count, ratio)) <= 0.1 * fine.face_count * ratio
    for a, b in zip(first, second):
        assert a.vertices.astype("<f4").tobytes() == b.vertices.astype("<f4").tobytes()
        assert a.colors.tobytes() == b.colors.tobytes()  # type: ignore[union-attr]
        assert a.faces.astype("<u4").tobytes() == b.faces.astype("<u4").tobytes()


def test_ut_w1360_branches(fake: Callable[..., FakeSimplify]) -> None:
    """UT-W1360 lod.py の分岐(目標の頭打ち・作り直しの有無・寄せの有無・潰れた面の除き・boundary_weight の差し替え)。"""
    one = _plane(1)  # 面 1
    f = fake()
    levels, stats = lod.decimate_lod(one, BOX, RATIOS, 1)
    assert f.targets == [1, 1] and [m.face_count for m in levels] == [1, 1] and stats.retargeted == 0
    out = [[6.0, 6.0, 2.0], [-6.0, 6.0, 2.0], [6.0, -6.0, -2.0]]  # 全頂点が芯の外
    fake(make=_made(out, [[0, 1, 2]]))
    levels, stats = lod.decimate_lod(one, BOX, RATIOS, 1)
    assert stats.snapped == 6 and all(mesh_score.tile_outside_vertices(_as_dict(m), BOX) == 0 for m in levels)
    flat = [[6.0, 0.0, 0.0], [7.0, 0.0, 0.0], [8.0, 1.0, 0.0]]  # 寄せで全部の面が潰れる
    fake(make=_made(flat, [[0, 1, 2]]))
    levels, _ = lod.decimate_lod(one, BOX, RATIOS, 1)
    assert all(m.face_count == 0 and len(m.vertices) == 0 and m.colors is not None and m.colors.shape == (0, 3)
               for m in levels)
    fake(lambda target, k: 0)  # 減らした結果が 0 面(作り直さずに外れとして数える)
    levels, stats = lod.decimate_lod(_plane(100), BOX, RATIOS, 1)
    assert stats.retargeted == 0 and stats.out_of_tolerance == 2
    empty = MeshArrays(np.zeros((0, 3)), np.zeros((0, 3)), np.zeros((0, 3), dtype=np.uint8))
    levels, _ = lod.decimate_lod(empty, BOX, RATIOS, 1)
    assert [m.face_count for m in levels] == [0, 0]
    with pytest.raises(ValueError):
        lod.decimate_lod(MeshArrays(one.vertices, one.faces), BOX, RATIOS, 1)
    steps: list[float] = []
    fake()
    lod.decimate_lod(_plane(100), BOX, RATIOS, 1, step=steps.append)
    assert steps == [0.5, 1.0]


def test_ut_w1360_fixed_fallback(fake: Callable[..., FakeSimplify]) -> None:
    """UT-W1360 boundary_weight を受けない版の偽の Open3D では、芯の面の上の頂点を持つ面を残して内側だけを減らす。"""
    fine, core = bumpy_box(cells=21)
    f = fake(weight=False)
    levels, stats = lod.decimate_lod(fine, core, RATIOS, 1)
    band = lod._on_core(fine.vertices, core)[fine.faces].any(axis=1)
    assert all(o == {} for o in f.options) and set(f.inputs) == {int((~band).sum())}
    assert f.targets[0] == lod.target_of(fine.face_count, RATIOS[0]) - int(band.sum())
    for level in levels:
        assert isinstance(level, MeshArrays) and level.colors is not None and len(level.colors) == len(level.vertices)
        kept = lod._on_core(level.vertices, core)[level.faces].any(axis=1)
        assert int(kept.sum()) == int(band.sum())  # 芯の面の上の頂点を持つ面はそのまま残る
    assert isinstance(stats, lod.LodStats)
    all_band = _plane(4)  # 全部の面が芯の面の上の頂点を持つ
    fake(weight=False)
    levels, _ = lod.decimate_lod(all_band, BoxL((0.0, 0.0, 0.0), (1.0, 1.0, 1.0)), RATIOS, 1)
    assert [m.face_count for m in levels] == [4, 4]
