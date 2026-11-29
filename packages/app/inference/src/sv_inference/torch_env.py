"""torch を読む前に決める環境変数(詳細設計 §15.1.3、機能設計 §14.2.3 の実行時のコンパイル)。

PyTorch 2.14 は、GPU の一部の計算(1 トークンの注意が通る、外積の形の `bmm`)を、初めて使うときに Triton で
コンパイルする。これには PC に C コンパイラが要り、無いと SAM の最初の推論が止まる。推論の部品の導入は C コンパイラを
入れないので、この道を切り、PyTorch の元の実装(cuBLAS)を使わせる。結果は変わらない(機能設計 §14.2.3 の実測)。

PyTorch はこの変数を torch を読むときに 1 回だけ見るので、パッケージの入口(`__init__.py`)で立てる。torch に依らない。
"""

from __future__ import annotations

from collections.abc import MutableMapping

#: PyTorch の、実行時にコンパイルする計算をすべて切る変数(`torch/_native/common_utils.py` の `check_native_jit_disabled`)。
NATIVE_JIT_SWITCH = "TORCH_DISABLE_NATIVE_JIT"


def prepare(environ: MutableMapping[str, str]) -> None:
    """実行時のコンパイルを切る。PC の側で入にする値が入っていても切る(C コンパイラの有無に依らず同じ道を通す)。"""
    environ[NATIVE_JIT_SWITCH] = "1"
