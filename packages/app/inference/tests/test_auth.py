"""auth.py と、server.py の時刻・使い捨ての値・試行の回数の確かめ(詳細設計 §15.2.3、機能設計 §14.3.4)。"""

from __future__ import annotations

import base64
import hmac
from typing import Any

import pytest

from conftest import KEY, Clock, Harness
from sv_inference import auth
from sv_inference.auth import Authenticator


def test_ut_1604_signatures_match_shared_vectors(vectors: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-1604 auth.py の要求と応答の署名が共有の試験ベクトルと一致する。"""
    # 1. 全件で署名が一致する
    for v in vectors["requests"]:
        body = base64.b64decode(v["bodyBase64"])
        assert auth.body_sha256(body) == v["bodySha256"]
        canonical = auth.request_canonical(v["method"], v["path"], v["host"], v["time"], v["nonce"], v["bodySha256"])
        assert canonical == v["canonical"].encode("utf-8")
        assert auth.sign(bytes.fromhex(v["key"]), canonical) == v["signature"]
    for v in vectors["responses"]:
        body = base64.b64decode(v["bodyBase64"])
        assert auth.body_sha256(body) == v["bodySha256"]
        canonical = auth.response_canonical(v["nonce"], v["status"], v["bodySha256"])
        assert canonical == v["canonical"].encode("utf-8")
        assert auth.sign(bytes.fromhex(v["key"]), canonical) == v["signature"]

    # 2. 正しい署名だけ照合が通り、形と長さの違うものは compare_digest を呼ばずに不一致
    calls: list[tuple[str, str]] = []
    real = hmac.compare_digest

    def spy(a: Any, b: Any) -> bool:
        calls.append((a, b))
        return real(a, b)

    monkeypatch.setattr(hmac, "compare_digest", spy)
    v = vectors["requests"][0]
    key, canonical, good = bytes.fromhex(v["key"]), v["canonical"].encode("utf-8"), v["signature"]
    assert auth.signature_matches(key, canonical, good) is True
    assert len(calls) == 1
    flipped = good[:-1] + ("0" if good[-1] != "0" else "1")
    for bad in (good.upper(), good[:63], good + "0", "g" + good[1:], "", None):  # a〜e と欠落
        calls.clear()
        assert auth.signature_matches(key, canonical, bad) is False
        assert calls == []
    calls.clear()
    assert auth.signature_matches(key, canonical, flipped) is False  # f
    assert len(calls) == 1


def test_ut_1605_time_skew_except_hello(harness: Harness) -> None:
    """UT-1605 hello 以外は時刻のずれが 30 秒を超えると 401、hello はずれを見ない。"""
    t = harness.clock.now
    for offset in (-30_000, 30_000):
        res, _ = harness.health(time=str(t + offset))
        assert res.status == 200
    for offset in (-30_001, 30_001):
        res, _ = harness.health(time=str(t + offset))
        assert res.status == 401
        assert "x-sv-signature" not in res.headers
        assert res.body == b""
    res, nonce = harness.send("POST", "/v1/hello", b'{"challenge":"0f0e0d0c0b0a09080706050403020100"}',
                              time=str(t + 3_600_000))
    assert res.status == 200
    assert res.signed_by(harness.key, nonce)
    assert res.json()["serverTime"] == t


def test_ut_1606_nonce_kept_only_after_hmac(harness: Harness) -> None:
    """UT-1606 使い捨ての値は HMAC が合ったものだけを 60 秒控え、使い回しを 401 にする。"""
    nonce = "0123456789abcdef0123456789abcdef"
    assert harness.health(nonce=nonce)[0].status == 200
    harness.clock.now += 59_000
    assert harness.health(nonce=nonce)[0].status == 401  # a
    harness.clock.now += 2_000
    assert harness.health(nonce=nonce)[0].status == 200  # b(61 秒)
    other = "fedcba9876543210fedcba9876543210"
    assert harness.health(nonce=other, signature="0" * 64)[0].status == 401
    assert harness.health(nonce=other)[0].status == 200  # c
    hello_nonce = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    body = b'{"challenge":"00112233445566778899aabbccddeeff"}'
    assert harness.send("POST", "/v1/hello", body, nonce=hello_nonce)[0].status == 200
    assert harness.send("POST", "/v1/hello", body, nonce=hello_nonce)[0].status == 401  # d


def _fail(h: Harness, kind: int) -> None:
    if kind == 0:
        res, _ = h.health(signature="0" * 64)  # 署名の誤り
    elif kind == 1:
        res, _ = h.health(time=str(h.clock.now - 31_000))  # 時刻のずれ
    else:
        nonce = "5" * 32
        h.health(nonce=nonce)
        res, _ = h.health(nonce=nonce)  # 使い回し(1 回目は成功)
    assert res.status == 401


def test_ut_1607_rate_limit(harness_factory: Any) -> None:
    """UT-1607 認証の失敗が 10 秒に 5 回を超えたら、その後の 60 秒は正しい要求も 429。"""
    a = harness_factory()
    for i in range(5):
        _fail(a, i % 3)
        a.clock.now += 1_000
    assert a.health()[0].status == 200  # a

    b = harness_factory()
    for _ in range(6):
        _fail(b, 0)
    t = b.clock.now
    b.clock.now = t + 59_000
    res, _ = b.health()
    assert res.status == 429  # b の 59 秒
    assert "x-sv-signature" not in res.headers and res.body == b""
    b.clock.now = t + 61_000
    assert b.health()[0].status == 200  # b の 61 秒

    c = harness_factory()
    for i in range(6):
        _fail(c, i % 3)
        c.clock.now += 2_500
        assert c.health()[0].status == 200  # c は窓の中が 5 回以下


def test_ut_w902_authenticator_branches(vectors: dict[str, Any]) -> None:
    """UT-W902 auth.py の控えと試行の窓の分岐。"""
    clock = Clock(1_000_000)
    guard = Authenticator(KEY, clock)
    assert repr(guard) == "Authenticator()" and KEY.hex() not in repr(guard)
    with pytest.raises(ValueError):
        Authenticator(b"short", clock)
    # ヘッダの欠落の各種
    assert guard.precheck(None, "a" * 32, hello=False) == "header"
    assert guard.precheck("01", "a" * 32, hello=False) == "header"
    assert guard.precheck("1x", "a" * 32, hello=False) == "header"
    assert guard.precheck(str(clock.now), None, hello=False) == "header"
    assert guard.precheck(str(clock.now), "A" * 32, hello=False) == "header"
    assert guard.precheck(str(clock.now), "a" * 31, hello=False) == "header"
    assert guard.precheck("0", "a" * 32, hello=False) == "time"
    assert guard.precheck("0", "a" * 32, hello=True) is None
    # 控えの期限切れの掃除がある・無い
    canonical = b"x"
    sig = auth.sign(KEY, canonical)
    assert guard.verify(canonical, sig, "a" * 32) is True
    assert guard.precheck(str(clock.now), "a" * 32, hello=False) == "replay"
    assert guard.verify(canonical, sig, "a" * 32) is False  # 並んで precheck を通った同じ値
    assert guard.verify(canonical, "0" * 64, "b" * 32) is False
    clock.now += 30_000
    assert guard.verify(canonical, sig, "c" * 32) is True
    assert guard.counts()[0] == 2  # 掃除なし
    clock.now += 30_000
    assert guard.precheck(str(clock.now), "a" * 32, hello=False) is None  # 60 秒で掃除
    assert guard.counts()[0] == 1
    clock.now += 60_000
    assert guard.verify(canonical, sig, "d" * 32) is True
    assert guard.counts()[0] == 1
    # 窓から古い失敗が落ちる・落ちない、拒否の期間の中・明けた直後
    for _ in range(5):
        guard.fail()
    assert guard.counts()[1] == 5 and guard.admit() is True
    clock.now += 10_000
    guard.fail()
    assert guard.counts()[1] == 1  # 10 秒を過ぎた 5 回が落ちた
    for _ in range(5):
        guard.fail()
    assert guard.admit() is False and guard.counts()[1] == 0
    clock.now += 59_999
    assert guard.admit() is False
    clock.now += 1
    assert guard.admit() is True
    assert guard.admit() is True
    # 応答の署名はベクトルと同じ
    r = vectors["responses"][0]
    assert Authenticator(bytes.fromhex(r["key"]), clock).sign_response(
        r["nonce"], r["status"], base64.b64decode(r["bodyBase64"])) == r["signature"]
