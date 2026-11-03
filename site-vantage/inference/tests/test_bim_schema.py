"""bim/schema.py の bimFit の見出しの検証と、口の接頭辞 bim(詳細設計 §18.7.2・§18.3.3・§18.3.4)。"""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from bim_room import small_body, small_header
from sv_inference.bim import inputs
from sv_inference.bim.schema import SchemaError, parse_fit_header
from test_server_mesh import Runner, _harness, _json


def _bad(h: dict[str, Any]) -> bool:
    try:
        parse_fit_header(h)
    except SchemaError:
        return True
    return False


def test_ut_2370_header() -> None:
    """UT-2370 bimFit の見出しの検証は未知のキー・塊の表の隙間・長さの不一致を SchemaError にする。"""
    good = small_header(10)
    assert [b["length"] for b in good["blobs"]] == [120, 12]
    parsed = parse_fit_header(good)  # a
    assert parsed.point_count == 10 and parsed.total_bytes == 132 and parsed.threads == 2
    for change in ("top", "conditions", "gap", "positions", "kinds"):
        h = copy.deepcopy(good)
        if change == "top":
            h["extra"] = 1
        elif change == "conditions":
            h["conditions"]["extra"] = 1
        elif change == "gap":
            h["blobs"][1]["offset"] += 4
        elif change == "positions":
            h["blobs"][0]["length"] = 119
        else:
            h["blobs"][1]["length"] = 10
        assert _bad(h), change


def test_ut_2371_limits() -> None:
    """UT-2371 bimFit の見出しは点 3,000 万・パノラマ 10,000 件・points.format 1 を超え・外れると SchemaError。"""
    assert not _bad(small_header(30_000_000))
    assert _bad(small_header(30_000_001))
    assert not _bad(small_header(10, panoramas=10_000))
    assert _bad(small_header(10, panoramas=10_001))
    for fmt, bad in ((1, False), (2, True), (None, True)):
        h = small_header(10)
        if fmt is None:
            del h["points"]["format"]
        else:
            h["points"]["format"] = fmt
        assert _bad(h) is bad


def test_ut_w1260_layout(tmp_path: Path) -> None:
    """UT-W1260 schema.py の見出しの検証と inputs.py の読みの分岐(塊の表の順・重なり・欠け・詰めの長さ)。"""
    h = small_header(10)
    for blobs in (h["blobs"][::-1], [h["blobs"][0], {**h["blobs"][1], "offset": 100}], h["blobs"][:1]):
        assert _bad({**h, "blobs": blobs})
    for n, pad in ((8, 0), (9, 3)):  # d
        h = small_header(n)
        assert h["blobs"][1]["length"] == n + pad
        parsed = parse_fit_header(h)
        kinds = np.arange(1, n + 1, dtype=np.uint8) % 8
        (tmp_path / "input.bin").write_bytes(small_body(np.zeros((n, 3)), kinds))
        _, got = inputs.load(parsed, tmp_path / "input.bin")
        assert got.shape == (n,) and np.array_equal(got, kinds)
    for key, value in (("labelKinds", ["wall"]), ("version", 2)):
        assert _bad({**small_header(10), key: value})
    for key, value in (("seed", 1.5), ("voxel", -1.0)):
        bad = small_header(10)
        bad["conditions"][key] = value
        assert _bad(bad)
    bad = small_header(10)
    bad["panoramas"] = [{"imageId": -1, "position": [0, 0, 0]}]
    assert _bad(bad)
    assert parse_fit_header(small_header(10)).blob("none") is None
    lo, hi = parse_fit_header({**small_header(10), "range": {"center": [0, 0, 0], "size": [2, 4, 3],
                                                             "yaw": 1.5707963267948966}}).range.bounds()
    assert np.allclose(lo, [-2, -1, -1.5]) and np.allclose(hi, [2, 1, 1.5])


def test_ut_2373_route(harness_factory: Any, tmp_path: Path) -> None:
    """UT-2373 口の接頭辞 bim が種類 bimFit を固定し、PARSERS が parse_fit_header を引く。"""
    h = _harness(harness_factory, tmp_path, Runner())
    head = small_header(10)
    total = sum(b["length"] for b in head["blobs"])
    res = _json(h, "/v1/bim-open", {"requestId": 5, "kind": "bimFit", "header": head, "totalBytes": total})  # a
    assert res.status == 200 and res.json() == {"requestId": 5}
    assert json.loads((tmp_path / "jobs" / "5" / "header.json").read_text()) == json.loads(json.dumps(head))
    assert _json(h, "/v1/bim-open", {"requestId": 6, "kind": "meshBuild", "header": head,  # b
                                     "totalBytes": total}).status == 400
    bad = {**head, "extra": 1}  # c
    assert _json(h, "/v1/bim-open", {"requestId": 7, "kind": "bimFit", "header": bad, "totalBytes": total}).status == 400
    assert _json(h, "/v1/mesh-open", {"requestId": 8, "kind": "bimFit", "header": head,  # d
                                      "totalBytes": total}).status == 400
