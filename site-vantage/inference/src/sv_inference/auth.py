"""HMAC の照合・使い捨ての値の控え・時刻・試行の回数(詳細設計 §15.2.3、機能設計 §14.3.4)。

鍵はこのモジュールの外へ出さない(属性を公開せず、repr にも載せない)。
"""

from __future__ import annotations

import hashlib
import hmac
import re
import threading
from collections import deque
from typing import Callable

# 詳細設計 §15.12 の HMAC の定数
SKEW_MS = 30_000
NONCE_TTL_MS = 60_000
FAIL_WINDOW_MS = 10_000
FAIL_LIMIT = 5
LOCK_MS = 60_000

_SIGNATURE = re.compile(r"[0-9a-f]{64}")
_NONCE = re.compile(r"[0-9a-f]{32}")
_TIME = re.compile(r"0|[1-9][0-9]{0,15}")


def body_sha256(body: bytes) -> str:
    return hashlib.sha256(body).hexdigest()


def request_canonical(method: str, path: str, host: str, time: str, nonce: str, body_sha: str) -> bytes:
    """要求の正規の文字列(7 つを改行でつなぎ、末尾に改行を付けない)。"""
    return "\n".join(("SV1-REQ", method, path, host, time, nonce, body_sha)).encode("utf-8")


def response_canonical(nonce: str, status: int, body_sha: str) -> bytes:
    """応答の正規の文字列(4 つを改行でつなぐ)。状態のコードは 3 桁の 10 進。"""
    return "\n".join(("SV1-RES", nonce, f"{status:03d}", body_sha)).encode("utf-8")


def sign(key: bytes, canonical: bytes) -> str:
    return hmac.new(key, canonical, hashlib.sha256).hexdigest()


def signature_matches(key: bytes, canonical: bytes, signature: object) -> bool:
    """16 進の形と長さが違えば比較する前に不一致とし、合うものだけを時間の一定な比較で照合する。"""
    if not isinstance(signature, str) or not _SIGNATURE.fullmatch(signature):
        return False
    return hmac.compare_digest(sign(key, canonical), signature)


class Authenticator:
    """1 つの推論の部品の鍵と、使い捨ての値の控えと、認証の失敗の窓を持つ。

    clock は UNIX エポックからのミリ秒を返す。控えと失敗の記録は期限を過ぎたものを
    確かめのたびに掃除するので、際限なく増えない。
    """

    __slots__ = ("_key", "_clock", "_lock", "_nonces", "_nonce_set", "_failures", "_locked_until")

    def __init__(self, key: bytes, clock: Callable[[], int]) -> None:
        if len(key) != 32:
            raise ValueError("key must be 32 bytes")
        self._key = key
        self._clock = clock
        self._lock = threading.Lock()
        self._nonces: deque[tuple[int, str]] = deque()
        self._nonce_set: set[str] = set()
        self._failures: deque[int] = deque()
        self._locked_until: int | None = None

    def __repr__(self) -> str:  # 鍵を出さない
        return "Authenticator()"

    def admit(self) -> bool:
        """試行の回数の制限(429)の期間でなければ真。"""
        with self._lock:
            if self._locked_until is None:
                return True
            if self._clock() < self._locked_until:
                return False
            self._locked_until = None
            return True

    def precheck(self, time_value: str | None, nonce: str | None, *, hello: bool) -> str | None:
        """本文を読む前に済む確かめ(ヘッダの形・時刻のずれ・使い回し)。

        通れば None、通らなければ拒否の種別(`header`・`time`・`replay`)を返す。呼び手が fail() を呼ぶ。
        """
        if time_value is None or not _TIME.fullmatch(time_value):
            return "header"
        if nonce is None or not _NONCE.fullmatch(nonce):
            return "header"
        with self._lock:
            now = self._clock()
            if not hello and abs(int(time_value) - now) > SKEW_MS:
                return "time"
            self._prune_nonces(now)
            return "replay" if nonce in self._nonce_set else None

    def verify(self, canonical: bytes, signature: object, nonce: str) -> bool:
        """HMAC を照合し、合ったときだけ使い捨ての値を控える(合わない要求で控えを埋めさせない)。"""
        if not signature_matches(self._key, canonical, signature):
            return False
        with self._lock:
            now = self._clock()
            self._prune_nonces(now)
            if nonce in self._nonce_set:  # 同じ値の要求が並んで precheck を通った
                return False
            self._nonces.append((now, nonce))
            self._nonce_set.add(nonce)
            return True

    def fail(self) -> None:
        """認証の失敗(401)を数え、直近の 10 秒で 5 回を超えたら 60 秒拒む。"""
        with self._lock:
            now = self._clock()
            while self._failures and now - self._failures[0] >= FAIL_WINDOW_MS:
                self._failures.popleft()
            self._failures.append(now)
            if len(self._failures) > FAIL_LIMIT:
                self._locked_until = now + LOCK_MS
                self._failures.clear()

    def sign_response(self, nonce: str, status: int, body: bytes) -> str:
        return sign(self._key, response_canonical(nonce, status, body_sha256(body)))

    def counts(self) -> tuple[int, int]:
        """控えの数と失敗の記録の数(WhiteBox テストの確かめ用。値そのものは返さない)。"""
        with self._lock:
            return len(self._nonces), len(self._failures)

    def _prune_nonces(self, now: int) -> None:
        while self._nonces and now - self._nonces[0][0] >= NONCE_TTL_MS:
            _, old = self._nonces.popleft()
            self._nonce_set.discard(old)
