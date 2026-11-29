"""SAM の GPU のメモリを抑える部品(詳細設計 §15.1.3、機能設計 §14.2.3 の SAM 3.1 の実測)。

- 全体の注意の分割: SAM 3.1 の画像の部分と検出の変換器には、面の全部のトークン(1,008 px の面で 5,184 個)どうしの
  注意があり、1 回で 3.8 GB を一時に使う。問い合わせの行を区間に分けて順に計算すると、行ごとの計算は独立なので
  結果は変わらず、一度に持つ注意の行列だけが小さくなる。
- 語の特徴の使い回し: 語の特徴は語だけで決まるので、語ごとに 1 回だけ求めて覚える。

torch に依らない(注意の関数と連結の関数を外から受け取る)。torch への当てはめは models/sam.py が行う。
"""

from __future__ import annotations

from collections import OrderedDict
from typing import Any, Callable, Generic, Hashable, TypeVar

T = TypeVar("T")

#: 全体の注意を分ける区間の数(機能設計 §14.2.3 の実測で、8 つより増やしてもピークが下がらなかった)。
ATTENTION_CHUNKS = 8
#: 分ける注意の行の数の下限。窓の注意(576 行)と問い合わせの注意(200 行)は分けない。
ATTENTION_MIN_TOKENS = 2048
#: 覚える語の数の上限(語の特徴は 1 語で 1 MB に満たない)。
PHRASE_CACHE_LIMIT = 64


def query_slices(length: int, chunks: int) -> list[slice]:
    """`length` 行を、空の区間を作らずに `chunks` 個までの区間へ分ける。"""
    step = -(-length // max(1, chunks))
    return [slice(start, min(start + step, length)) for start in range(0, length, step)]


def chunked_attention(attend: Callable[..., Any], concat: Callable[[list[Any]], Any], *,
                      chunks: int = ATTENTION_CHUNKS, min_tokens: int = ATTENTION_MIN_TOKENS) -> Callable[..., Any]:
    """`scaled_dot_product_attention` と同じ引数で、問い合わせの行を分けて計算する関数を作る。

    行が `min_tokens` 未満の呼び出しと、dropout・因果のマスク・追加の引数を使う呼び出しは、分けずにそのまま流す。
    `concat` は区間ごとの結果を行の軸(後ろから 2 番目)で連結する。
    """
    def attention(q: Any, k: Any, v: Any, attn_mask: Any = None, dropout_p: float = 0.0,
                  is_causal: bool = False, **kwargs: Any) -> Any:
        length = q.shape[-2]
        if length < min_tokens or dropout_p or is_causal or kwargs:
            return attend(q, k, v, attn_mask, dropout_p, is_causal, **kwargs)
        parts = []
        for rows in query_slices(length, chunks):
            mask = attn_mask
            if mask is not None and mask.shape[-2] == length:
                mask = mask[..., rows, :]
            parts.append(attend(q[..., rows, :], k, v, mask))
        return concat(parts)

    return attention


class FunctionalProxy:
    """`torch.nn.functional` の代わりに置く口。注意の関数だけを替え、ほかの名前は元のモジュールのものを返す。"""

    def __init__(self, functional: Any, attention: Callable[..., Any]) -> None:
        self._functional = functional
        self.scaled_dot_product_attention = attention

    def __getattr__(self, name: str) -> Any:
        return getattr(self._functional, name)


class PhraseCache(Generic[T]):
    """語(か語の組)ごとの値を、使った順に `limit` 個まで覚える。求めるのに失敗した語は覚えない。"""

    def __init__(self, limit: int = PHRASE_CACHE_LIMIT) -> None:
        self._limit = limit
        self._items: OrderedDict[Hashable, T] = OrderedDict()

    def get(self, phrase: Any, compute: Callable[[Any], T]) -> T:
        if phrase in self._items:
            self._items.move_to_end(phrase)
            return self._items[phrase]
        value = compute(phrase)
        self._items[phrase] = value
        if len(self._items) > self._limit:
            self._items.popitem(last=False)
        return value

    def clear(self) -> None:
        self._items.clear()
