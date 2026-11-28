"""plate_boxes.py の問いの文と返答の読み(詳細設計 §16.4.3)。"""

from __future__ import annotations

import json

from sv_inference import plate_boxes
from sv_inference.plate_boxes import GroupRef

ALLOWED = {"room-sign", "pipe-marker"}


def _box(x1: float, y1: float, x2: float, y2: float, *groups: tuple[str, object]) -> dict[str, object]:
    return {"box_2d": [x1, y1, x2, y2], "groups": [{"id": g, "score": s} for g, s in groups]}


def test_ut_1960_prompt() -> None:
    """UT-1960 問いの文は選んだグループの ID と指示を 1 行ずつ並べ、返す JSON の形を指示する。"""
    prompt = plate_boxes.build_prompt([GroupRef("room-sign", "Room name\nplates  on doors", "room sign"),
                                       GroupRef("pipe-marker", "Pipe\nlabels", "pipe label")])
    lines = prompt.splitlines()
    first = lines.index("room-sign: Room name plates on doors")
    assert lines[first + 1] == "pipe-marker: Pipe labels"
    assert '"box_2d": [x1, y1, x2, y2]' in prompt and '"groups"' in prompt
    assert '"id"' in prompt and '"score"' in prompt and "JSON array" in prompt


def test_ut_1961_reply() -> None:
    """UT-1961 groups の無い・空・選んだ外の ID・範囲外の score を無効に数え、同じ ID は高いほう、入れ替わりは直す。"""
    items = [
        _box(100, 100, 200, 150, ("room-sign", 0.9)),  # a
        _box(300, 100, 400, 150, ("pipe-marker", 0.8), ("room-sign", 0.2)),  # a
        {"box_2d": [500, 100, 600, 150]},  # b
        _box(500, 200, 600, 250),  # c
        _box(500, 300, 600, 350, ("other", 0.5)),  # d
        _box(500, 400, 600, 450, ("room-sign", 1.2)),  # e
        _box(500, 500, 600, 550, ("room-sign", -0.1)),  # e
        _box(100, 600, 200, 650, ("room-sign", 0.4), ("room-sign", 0.7), ("room-sign", 0.5)),  # f
        _box(400, 750, 300, 700, ("pipe-marker", 0.6)),  # g
        _box(700, 100, 700, 200, ("room-sign", 0.9)),  # h
    ]
    parsed = plate_boxes.parse_plates("```json\n" + json.dumps(items) + "\n```", ALLOWED)  # j
    assert parsed.status == "ok"
    assert parsed.invalid == 6  # b・c・d・e 2 つ・h
    boxes = {tuple(p.box): p.groups for p in parsed.boxes}
    assert boxes[(100.0, 100.0, 200.0, 150.0)] == [("room-sign", 0.9)]
    assert boxes[(300.0, 100.0, 400.0, 150.0)] == [("pipe-marker", 0.8), ("room-sign", 0.2)]
    assert boxes[(100.0, 600.0, 200.0, 650.0)] == [("room-sign", 0.7)]  # f
    assert boxes[(300.0, 700.0, 400.0, 750.0)] == [("pipe-marker", 0.6)]  # g
    assert len(parsed.boxes) == 4
    # i. 65 個の箱は確からしさの高い 64 個
    many = [_box(i * 15, 0, i * 15 + 10, 20, ("room-sign", round(0.2 + i / 100, 3))) for i in range(65)]
    capped = plate_boxes.parse_plates(json.dumps(many), ALLOWED)
    assert len(capped.boxes) == 64 and capped.over_limit == 1
    assert min(p.best[1] for p in capped.boxes) == 0.21  # 0.2 の 1 つを捨てる
    assert [p.best[1] for p in capped.boxes] == sorted((p.best[1] for p in capped.boxes), reverse=True)


def test_ut_w1080_branches() -> None:
    """UT-W1080 plate_boxes.py の分岐。"""
    assert plate_boxes.parse_plates("[]", ALLOWED).status == "ok"
    assert plate_boxes.parse_plates('{"box_2d": [1, 2, 3, 4]}', ALLOWED).status == "badFormat"  # 配列でない
    assert plate_boxes.parse_plates("not json", ALLOWED).status == "badFormat"
    assert plate_boxes.parse_plates("[NaN]", ALLOWED).status == "badFormat"
    for bad in ([1, 2, 3], [1, 2, "3", 4], [1, 2, True, 4], "box"):
        assert plate_boxes.parse_plates(json.dumps([{"box_2d": bad, "groups": [{"id": "room-sign", "score": 1}]}]),
                                        ALLOWED).status == "badFormat"
    assert plate_boxes.parse_plates(json.dumps([[1, 2, 3, 4]]), ALLOWED).status == "badFormat"  # 要素が辞書でない
    assert plate_boxes.parse_plates(json.dumps([{"groups": []}]), ALLOWED).status == "badFormat"  # 箱が無い
    good = _box(10, 10, 100, 100, ("room-sign", 0.5))
    for groups in ([{"id": "room-sign", "score": "0.5"}], ["room-sign"], "room-sign",
                   [{"id": 3, "score": 0.5}], [{"id": "room-sign", "score": True}]):
        parsed = plate_boxes.parse_plates(json.dumps([good, {"box_2d": [10, 200, 100, 300], "groups": groups}]),
                                          ALLOWED)
        assert parsed.status == "ok" and parsed.invalid == 1 and len(parsed.boxes) == 1
    # 全部の箱が無効なら形式の不正
    only_bad = plate_boxes.parse_plates(json.dumps([{"box_2d": [10, 10, 20, 20], "groups": []}]), ALLOWED)
    assert only_bad.status == "badFormat" and only_bad.invalid == 1
    # 範囲の外は無効、少し出る座標は切り詰め、小さい箱は数えずに捨てる、bbox_2d も受ける
    edge = plate_boxes.parse_plates(json.dumps([
        good, _box(-20, 10, 50, 50, ("room-sign", 0.5)), _box(-5, 500, 1005, 600, ("room-sign", 0.5)),
        _box(800, 800, 805, 805, ("room-sign", 0.5)),
        {"bbox_2d": [10, 700, 90, 790], "groups": [{"id": "pipe-marker", "score": 0.3}]}]), ALLOWED)
    assert edge.invalid == 1
    assert [0.0, 500.0, 1000.0, 600.0] in [p.box for p in edge.boxes]
    assert [10.0, 700.0, 90.0, 790.0] in [p.box for p in edge.boxes]
    assert len(edge.boxes) == 3
    # IoU 0.7 以上の重なりは大きいほうを残し、候補は ID ごとの高いほうで合わせる
    merged = plate_boxes.parse_plates(json.dumps([
        _box(100, 100, 200, 200, ("room-sign", 0.6)), _box(100, 100, 205, 205, ("pipe-marker", 0.7)),
        _box(100, 100, 201, 201, ("room-sign", 0.9)), _box(600, 600, 650, 650, ("room-sign", 0.4)),
        _box(600, 600, 649, 649, ("room-sign", 0.5))]), ALLOWED)
    assert [p.box for p in merged.boxes] == [[100.0, 100.0, 205.0, 205.0], [600.0, 600.0, 650.0, 650.0]]
    assert merged.boxes[0].groups == [("room-sign", 0.9), ("pipe-marker", 0.7)]
    assert merged.boxes[1].groups == [("room-sign", 0.5)]
    # 2 つの箱に重なる箱は、重なった中で最も大きい箱 1 つにまとめる
    chain = plate_boxes.parse_plates(json.dumps([
        _box(0, 0, 100, 100, ("room-sign", 0.5)), _box(20, 0, 121, 100, ("pipe-marker", 0.6)),
        _box(10, 0, 110, 100, ("room-sign", 0.8))]), ALLOWED)
    assert [p.box for p in chain.boxes] == [[20.0, 0.0, 121.0, 100.0]]
    assert chain.boxes[0].groups == [("room-sign", 0.8), ("pipe-marker", 0.6)]
