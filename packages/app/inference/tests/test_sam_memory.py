"""sam_memory.py の SAM の GPU のメモリを抑える部品(詳細設計 §15.1.3、機能設計 §14.2.3)。

注意の計算は numpy の実装を渡して確かめる(torch と GPU を要さない)。
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from sv_inference import sam_memory


def _attend(q: np.ndarray, k: np.ndarray, v: np.ndarray, attn_mask: np.ndarray | None = None,
            dropout_p: float = 0.0, is_causal: bool = False) -> np.ndarray:
    """注意の参照の実装(softmax(q k^T / sqrt(d) + mask) v)。"""
    scores = q @ np.swapaxes(k, -1, -2) / np.sqrt(q.shape[-1])
    if attn_mask is not None:
        scores = scores + attn_mask
    scores = scores - scores.max(axis=-1, keepdims=True)
    weights = np.exp(scores)
    return (weights / weights.sum(axis=-1, keepdims=True)) @ v


class _Recorder:
    """渡された問い合わせの行の数を覚えて、参照の実装へ流す。"""

    def __init__(self) -> None:
        self.rows: list[int] = []
        self.kwargs: list[dict[str, Any]] = []

    def __call__(self, q: np.ndarray, k: np.ndarray, v: np.ndarray, attn_mask: np.ndarray | None = None,
                 dropout_p: float = 0.0, is_causal: bool = False, **kwargs: Any) -> np.ndarray:
        self.rows.append(q.shape[-2])
        self.kwargs.append({"dropout_p": dropout_p, "is_causal": is_causal, **kwargs})
        return _attend(q, k, v, attn_mask)


def _qkv(tokens: int, sources: int | None = None, heads: int = 2, dim: int = 4) -> tuple[np.ndarray, ...]:
    rng = np.random.default_rng(7)
    sources = tokens if sources is None else sources
    return (rng.normal(size=(1, heads, tokens, dim)), rng.normal(size=(1, heads, sources, dim)),
            rng.normal(size=(1, heads, sources, dim)))


@pytest.mark.parametrize(("length", "chunks", "want"), [
    (10, 4, [(0, 3), (3, 6), (6, 9), (9, 10)]),
    (8, 8, [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 6), (6, 7), (7, 8)]),
    (5184, 8, [(i * 648, (i + 1) * 648) for i in range(8)]),
    (3, 8, [(0, 1), (1, 2), (2, 3)]),
    (7, 1, [(0, 7)]),
])
def test_ut_9241_query_slices(length: int, chunks: int, want: list[tuple[int, int]]) -> None:
    """UT-9241 問い合わせの行を、空の区間を作らずに、数のそろった区間へ分ける。"""
    got = sam_memory.query_slices(length, chunks)
    assert [(s.start, s.stop) for s in got] == want


def test_ut_9242_chunked_attention_matches_and_bounds_rows() -> None:
    """UT-9242 全体の注意を分けて計算しても結果は同じで、一度に渡す問い合わせの行は 1 区間ぶんに収まる。"""
    q, k, v = _qkv(tokens=40)
    inner = _Recorder()
    attention = sam_memory.chunked_attention(inner, lambda parts: np.concatenate(parts, axis=-2),
                                             chunks=8, min_tokens=16)
    got = attention(q, k, v)
    np.testing.assert_allclose(got, _attend(q, k, v), rtol=0, atol=1e-12)
    assert inner.rows == [5] * 8


def test_ut_9243_short_or_special_calls_pass_through() -> None:
    """UT-9243 窓の注意(行が少ない)と、dropout・因果・追加の引数つきの呼び出しは、分けずにそのまま流す。"""
    inner = _Recorder()
    attention = sam_memory.chunked_attention(inner, lambda parts: np.concatenate(parts, axis=-2),
                                             chunks=8, min_tokens=16)
    q, k, v = _qkv(tokens=15)
    np.testing.assert_allclose(attention(q, k, v), _attend(q, k, v), rtol=0, atol=1e-12)
    q, k, v = _qkv(tokens=40)
    attention(q, k, v, None, 0.1)
    attention(q, k, v, is_causal=True)
    attention(q, k, v, scale=0.5)
    assert inner.rows == [15, 40, 40, 40]
    assert inner.kwargs[1:] == [{"dropout_p": 0.1, "is_causal": False}, {"dropout_p": 0.0, "is_causal": True},
                                {"dropout_p": 0.0, "is_causal": False, "scale": 0.5}]


def test_ut_9244_mask_follows_query_rows() -> None:
    """UT-9244 行ごとに違うマスクは区間に合わせて切り、行に依らないマスクはそのまま渡す。"""
    q, k, v = _qkv(tokens=24, sources=6)
    rng = np.random.default_rng(11)
    per_row = rng.normal(size=(1, 2, 24, 6)) * 3
    shared = rng.normal(size=(1, 1, 1, 6)) * 3
    attention = sam_memory.chunked_attention(_Recorder(), lambda parts: np.concatenate(parts, axis=-2),
                                             chunks=4, min_tokens=8)
    np.testing.assert_allclose(attention(q, k, v, per_row), _attend(q, k, v, per_row), rtol=0, atol=1e-12)
    np.testing.assert_allclose(attention(q, k, v, shared), _attend(q, k, v, shared), rtol=0, atol=1e-12)


def test_ut_9245_functional_proxy_replaces_only_attention() -> None:
    """UT-9245 差し替えの口は注意の関数だけを替え、ほかの名前は元のモジュールのものを返す。"""
    class Functional:
        @staticmethod
        def scaled_dot_product_attention(*args: Any, **kwargs: Any) -> str:
            return "original"

        @staticmethod
        def interpolate(x: int) -> int:
            return x * 2

    proxy = sam_memory.FunctionalProxy(Functional, lambda *args, **kwargs: "chunked")
    assert proxy.scaled_dot_product_attention(1, 2, 3) == "chunked"
    assert proxy.interpolate(21) == 42
    with pytest.raises(AttributeError):
        proxy.no_such_function  # noqa: B018 — 無い名前は元のモジュールと同じく AttributeError


def test_ut_9246_phrase_cache_computes_once_and_evicts_oldest() -> None:
    """UT-9246 語の特徴は語ごとに 1 回だけ求め、上限を超えたら最も前に使った語から捨てる。"""
    calls: list[str] = []

    def compute(phrase: str) -> str:
        calls.append(phrase)
        return phrase.upper()

    cache = sam_memory.PhraseCache(limit=2)
    assert cache.get("pipe", compute) == "PIPE"
    assert cache.get("pipe", compute) == "PIPE"
    assert cache.get("valve", compute) == "VALVE"
    assert cache.get("pipe", compute) == "PIPE"      # pipe を使い直したので、次に捨てるのは valve
    assert cache.get("door", compute) == "DOOR"
    assert calls == ["pipe", "valve", "door"]
    assert cache.get("pipe", compute) == "PIPE"
    assert cache.get("valve", compute) == "VALVE"    # 捨てたので求め直す
    assert calls == ["pipe", "valve", "door", "valve"]
    cache.clear()
    assert cache.get("pipe", compute) == "PIPE"
    assert calls[-1] == "pipe" and len(calls) == 5


def test_ut_9247_phrase_cache_does_not_keep_failures() -> None:
    """UT-9247 語の特徴を求めるのに失敗した語は覚えず、次の呼び出しで求め直す。"""
    attempts = 0

    def compute(phrase: str) -> str:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise RuntimeError("out of memory")
        return phrase

    cache = sam_memory.PhraseCache(limit=2)
    with pytest.raises(RuntimeError):
        cache.get("pipe", compute)
    assert cache.get("pipe", compute) == "pipe"
    assert attempts == 2
