"""boxes.py の Qwen3-VL の返答の読みと箱の扱い(機能設計 §14.7 の表)。"""

from __future__ import annotations

import json

from sv_inference import boxes


def _reply(*coords: list[float]) -> str:
    return json.dumps([{"label": "x", "bbox_2d": c} for c in coords])


def test_ut_1722_empty_and_unreadable() -> None:
    """UT-1722 Qwen の返答の空の配列は正常な 0 個、読めない返答は形式の不正。"""
    empty = boxes.parse_boxes("[]")
    assert empty.status == "ok" and empty.boxes == []
    for reply in ("chair at left", '{"bbox_2d": [0, 0, 10, 10]}', '[{"box": [0, 0, 10, 10]}]',
                  '[{"bbox_2d": ["0", 0, 10, 10]}]', '[{"bbox_2d": [0, 0, 10]}]'):
        assert boxes.parse_boxes(reply).status == "badFormat", reply


def test_ut_1723_clip_and_invalid() -> None:
    """UT-1723 座標は −10〜1010 なら 0〜1000 に切り詰め、外や逆転はその箱だけを無効に数える。"""
    result = boxes.parse_boxes(_reply([-10, 0, 500, 1010], [-10.5, 0, 500, 500], [0, 0, 500, 1010.5],
                                      [500, 0, 500, 100], [0, 600, 100, 500], [100, 100, 300, 300]))
    assert result.status == "ok"
    assert result.boxes == [[0, 0, 500, 1000], [100, 100, 300, 300]]
    assert result.invalid == 4
    only_bad = boxes.parse_boxes(_reply([-10.5, 0, 500, 500], [500, 0, 500, 100]))
    assert only_bad.status == "badFormat"


def test_ut_1724_tiny_boxes_dropped() -> None:
    """UT-1724 面の 0.01% 未満の箱は無効に数えずに捨てる。"""
    a = boxes.parse_boxes(_reply([0, 0, 10, 10]))
    assert a.boxes == [[0, 0, 10, 10]] and a.invalid == 0
    b = boxes.parse_boxes(_reply([0, 0, 10, 9.9]))
    assert b.status == "ok" and b.boxes == [] and b.invalid == 0
    c = boxes.parse_boxes(_reply([100, 100, 300, 300], [0, 0, 10, 9.9]))
    assert c.status == "ok" and len(c.boxes) == 1 and c.invalid == 0


def test_ut_1725_overlap_keeps_larger() -> None:
    """UT-1725 IoU 0.7 以上の 2 つの箱は大きいほうを残す。"""
    small, large = [0, 0, 100, 70], [0, 0, 100, 100]  # IoU 0.70
    assert boxes.iou(small, large) == 0.7
    assert boxes.parse_boxes(_reply(small, large)).boxes == [large]
    near = [0, 0, 100, 69]  # IoU 0.69
    assert len(boxes.parse_boxes(_reply(near, large)).boxes) == 2


def _grid(n: int) -> list[list[float]]:
    return [[(i % 8) * 120, (i // 8) * 120, (i % 8) * 120 + 100, (i // 8) * 120 + 100] for i in range(n)]


def test_ut_1726_limit_32() -> None:
    """UT-1726 箱は 32 個までで、33 個目以降を捨てて上限を超えたことを記録する。"""
    for n, over in ((32, 0), (33, 1), (40, 8)):
        result = boxes.parse_boxes(_reply(*_grid(n)))
        assert result.boxes == _grid(32) if n > 32 else result.boxes == _grid(n)
        assert len(result.boxes) == 32 and result.over_limit == over


def test_ut_w937_branches() -> None:
    """UT-W937 boxes.py の分岐。"""
    mixed = boxes.parse_boxes('[{"bbox_2d": [100, 100.5, 300, 300], "label": "a", "extra": {"k": 1}}]')
    assert mixed.boxes == [[100, 100.5, 300, 300]]
    same = boxes.parse_boxes(_reply([0, 0, 100, 100], [5, 5, 105, 105], [0, 0, 100, 100]))
    assert same.boxes == [[0, 0, 100, 100]]  # 同じ大きさは先のもの
    a, b = [0, 0, 100, 100], [0, 25, 100, 125]  # 互いの IoU 0.6
    assert boxes.parse_boxes(_reply(a, b, [0, 12, 100, 112])).boxes == [a, b]  # 2 つと重なり、大きくない
    assert boxes.parse_boxes(_reply(a, b, [0, 10, 100, 115])).boxes == [[0, 10, 100, 115]]  # 2 つより大きい
    # コードの柵・bool・非有限・要素が dict でない
    assert boxes.parse_boxes('```json\n[{"bbox_2d": [0, 0, 100, 100]}]\n```').boxes == [[0, 0, 100, 100]]
    assert boxes.parse_boxes("```\n[]\n```").status == "ok"
    assert boxes.parse_boxes("```[]```").status == "ok"
    assert boxes.parse_boxes("```json```").status == "badFormat"
    assert boxes.parse_boxes('```\n[]').status == "badFormat"
    assert boxes.parse_boxes('[{"bbox_2d": [true, 0, 100, 100]}]').status == "badFormat"
    assert boxes.parse_boxes('[{"bbox_2d": [NaN, 0, 100, 100]}]').status == "badFormat"
    assert boxes.parse_boxes('[{"bbox_2d": [1e400, 0, 100, 100]}]').status == "badFormat"
    assert boxes.parse_boxes("[[0, 0, 100, 100]]").status == "badFormat"
    assert boxes.parse_boxes('[{"bbox_2d": "0,0,1,1"}]').status == "badFormat"
    assert boxes.iou([0, 0, 0, 0], [0, 0, 0, 0]) == 0.0
    assert boxes.to_pixels([0, 500, 1000, 250], 1008) == [0, 504, 1008, 252]
