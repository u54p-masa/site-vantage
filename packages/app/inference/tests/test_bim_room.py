"""tests/bim_room.py の合成の部屋(詳細設計 §18.8、機能設計 §17.14.1)。"""

from __future__ import annotations

from pathlib import Path

import numpy as np

import bim_room
from sv_inference.bim import inputs
from sv_inference.bim.schema import parse_fit_header


def test_ut_2358_generate(tmp_path: Path) -> None:
    """UT-2358 generate_room は定義どおりの面・見え・雑音・ラベルの点を作り、seed で同じ点を返す。"""
    spec = bim_room.load_spec()
    a = bim_room.generate_room(spec, labels=True, spacing=0.02)
    again = bim_room.generate_room(spec, labels=True, spacing=0.02)
    assert np.array_equal(a.points, again.points) and np.array_equal(a.labels, again.labels)  # a
    origin = np.asarray(spec["origin"])
    local = a.points - origin
    names = [e["name"] for e in spec["elements"]]
    k = {n: names.index(n) for n in names}
    south = a.source == k["south"]
    inner = south & ~a.reveal & (np.abs(local[:, 1]) < 0.01)
    door = (local[:, 0] > 1.22) & (local[:, 0] < 2.08) & (local[:, 2] > 0.02) & (local[:, 2] < 2.08)
    assert not (inner & door).any()
    north = (a.source == k["north"]) & ~a.reveal
    window = (local[:, 0] > 3.02) & (local[:, 0] < 4.18) & (local[:, 2] > 0.92) & (local[:, 2] < 1.88)
    assert not (north & window & (np.abs(local[:, 1] - 6.0) < 0.01)).any()
    assert (a.reveal & (a.source == k["south"])).any() and (a.reveal & (a.source == k["north"])).any()
    # 柱の陰: 角柱の南の面(y = 1.8)は 2 つのパノラマから見えない
    col = a.source == k["squareColumn"]
    assert not (col & (a.normals[:, 1] < -0.5)).any()
    east = a.source == k["east"]
    assert (east & (np.abs(local[:, 0] - 8.12) < 0.01)).any()
    hb = a.source == k["hBeam"]
    for x in (3.85, 4.15):
        assert (hb & (np.abs(local[:, 0] - x) < 0.01)).any()
    assert (hb & (np.abs(local[:, 1] - 1.505) < 0.01) & (np.abs(local[:, 0] - 4.0) < 0.12)).any()
    # H 形鋼の柱の 3 つの箱の陰(ウェブの南の面)に点が無い
    assert not (hb & (a.normals[:, 1] < -0.5) & (np.abs(local[:, 0] - 4.0) < 0.13)).any()
    labels_h = a.labels[hb]
    assert np.mean(labels_h == bim_room.LABELS["wall"]) > 0.9
    west = (a.source == k["west"]) & ~a.reveal
    assert abs(np.std(local[west, 0]) - 0.002) <= 0.0002
    slab = np.isin(a.source, [k["floor"], k["ceiling"]])
    truth = np.where(a.source[slab] == k["floor"], bim_room.LABELS["floor"], bim_room.LABELS["ceiling"])
    assert abs(np.mean(a.labels[slab] != truth) - 0.05) <= 0.01
    b = bim_room.generate_room(spec, labels=False, spacing=0.02)  # b
    assert not b.labels.any()
    job = tmp_path / "job"  # c
    header = bim_room.write_job(job, a, spec)
    parsed = parse_fit_header(header)
    positions, kinds = inputs.load(parsed, job / "input.bin")
    assert positions.dtype == np.float32 and np.allclose(positions, local, atol=1e-4)
    assert np.array_equal(kinds, a.labels)
    bim_room.dump(tmp_path / "dump", spacing=0.02)  # d
    pts, labels, meta = bim_room.load_dump(tmp_path / "dump")
    assert np.array_equal(pts, a.points) and np.array_equal(labels, a.labels) and meta["count"] == len(pts)
    assert len(meta["panoramas"]) == 3
    assert bim_room._main([]) == 2
