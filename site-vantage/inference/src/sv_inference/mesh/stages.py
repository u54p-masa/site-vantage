"""段の関数の入口(詳細設計 §17.7.1・§19.7.2)。

段の関数は見出し・作業の置き場・進みを知らず、配列と値だけを受けて返す(オブジェクト化の塊ごとの面張りも
この入口だけを import する)。印は段の関数の外で運び、面を消す・分ける関数が返す各面の元の面の番号で呼び手が写す。
任意の `step(ratio)` は段の中の区切り(パノラマごと・光線の束ごと)で呼ばれ、呼び手はそこで取り消しを確かめる。
"""

from __future__ import annotations

from .clip import clip_to_box
from .colorize import colorize, distance_marks
from .holes import fill_holes
from .lod import decimate_lod
from .membrane import remove_membranes
from .normals import estimate_normals, orient_normals
from .poisson import depth_for, poisson, trim_density

__all__ = ["estimate_normals", "orient_normals", "depth_for", "poisson", "trim_density", "remove_membranes",
           "fill_holes", "clip_to_box", "colorize", "distance_marks", "decimate_lod"]
