"""語の訳(機能設計 §14.7 の前処理)。Qwen3-VL で英語の名詞句へ直す。

実行の初めに 1 回だけ呼ばれ、Qwen3-VL を GPU へ載せる。続く語の指示の切り出しで SAM へ戻る。
"""

from __future__ import annotations

from .protocol import WORD_MAX
from .residency import Residency

_QUOTES = "\"'`“”‘’「」"


class TranslateError(Exception):
    """訳が英語の名詞句として読めない(503 modelFailed)。"""


def clean_phrase(reply: str) -> str:
    """返答の最初の空でない行から引用符と終わりの句点を外し、ASCII の印字できる 64 字までの句にする。"""
    line = next((ln.strip() for ln in reply.splitlines() if ln.strip()), "")
    phrase = line.strip(_QUOTES).strip().rstrip(".").strip()
    if not phrase or len(phrase) > WORD_MAX or not all(" " <= ch <= "~" for ch in phrase):
        raise TranslateError("not an English phrase")
    return phrase


def translate(residency: Residency, text: str) -> str:
    qwen = residency.use_qwen()
    return clean_phrase(qwen.translate(text))
