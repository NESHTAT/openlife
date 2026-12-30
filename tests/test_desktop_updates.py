import hashlib
import sys
import threading
from pathlib import Path

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from openlife import desktop_updates as updates

ROOT = Path(__file__).resolve().parents[1]
NAME = updates.TARGETS["linux", "x86_64"]
PAYLOAD = b"synthetic release"
DOWNLOAD = updates.RELEASES + "/download/v0.6.0/"


def release(tag="v0.6.0"):
    return {
        "tag_name": tag,
        "draft": False,
        "prerelease": False,
        "assets": [
            {"name": name, "size": 64 if name == "SHA256SUMS.sig" else len(PAYLOAD), "state": "uploaded"}
            for name in [*updates.TARGETS.values(), "SHA256SUMS", "SHA256SUMS.sig"]
        ],
    }


@pytest.mark.parametrize("unsigned", [False, True])
def test_browser_installer_requires_current_manual_offer(tmp_path, monkeypatch, unsigned):
    metadata = release()
    if unsigned:
        metadata["assets"].pop()
    manager, _ = setup_update(tmp_path, monkeypatch, metadata=metadata)
    opened = []
    monkeypatch.setattr(updates.webbrowser, "open", lambda url: opened.append(url) or True)
    if not unsigned:
        manager.key = manager.target = None
    manager.check(False)
    assert not manager.open_installer("v0.5.0", len(PAYLOAD))
    assert not manager.open_installer("v0.6.0", 1)
    assert not manager.open_installer("v0.6.0/other", len(PAYLOAD))
    assert not opened
    assert manager.open_installer("v0.6.0", len(PAYLOAD))
    assert opened == [DOWNLOAD + NAME]
    assert manager.pending is None


@pytest.mark.parametrize("fault", ["", "signature", "network"])
def test_browser_cannot_bypass_signed_installer(tmp_path, monkeypatch, fault):
    manager, _ = setup_update(tmp_path, monkeypatch, fault)
    monkeypatch.setattr(updates.webbrowser, "open", lambda _: pytest.fail("unexpected manual download"))
    manager.check(False)
    assert not manager.open_installer("v0.6.0", len(PAYLOAD))


def test_only_new_complete_stable_desktop_releases():
    assert updates.candidate(release("v0.5.0"), "0.5.0-preview.1", NAME)
    assert updates.candidate(release("v0.10.0"), "0.9.9", NAME)
    for tag in ("v0.4.0", "v0.5.0", "v0.5.1-rc.1", "v1.0.0/other"):
        assert not updates.candidate(release(tag), "0.5.0", NAME)
    for field in ("draft", "prerelease"):
        assert not updates.candidate({**release(), field: True}, "0.5.0", NAME)
    incomplete = release()
    incomplete["assets"][0]["size"] = 0
    assert not updates.candidate(incomplete, "0.5.0", NAME)


@pytest.mark.parametrize(
    "code,headers,wait",
    [
        (403, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1700000300"}, 300),
        (429, {"Retry-After": "30"}, 31),
        (403, {"Retry-After": "10"}, 11),
        (429, {"Retry-After": "9" * 100}, 60),
        (403, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "0"}, 60),
    ],
)
def test_update_limit_waits_for_manual_retry(tmp_path, monkeypatch, code, headers, wait):
    manager = updates.Updates(ROOT, tmp_path)
    manager.current = "0.5.0"
    manager.name = NAME
    now = 1700000000
    monkeypatch.setattr(updates.time, "time", lambda: now)
    calls = []
    opened = []
    monkeypatch.setattr(updates.webbrowser, "open", opened.append)

    def respond(request):
        calls.append(str(request.url))
        if len(calls) == 1:
            return httpx.Response(code, headers=headers)
        return httpx.Response(200, json=release())

    client = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kw: client(transport=httpx.MockTransport(respond), **kw))
    manager.check(False)
    status = manager.snapshot()
    assert status["state"] == "rate_limited" and status["retry_at"] == now + wait
    assert not manager.open_installer("v0.6.0", len(PAYLOAD))
    manager.open_release()
    assert opened == [updates.RELEASES + "/latest"]
    now += wait - 1
    manager.start()
    manager.start(automatic=True)
    assert calls == [updates.LATEST] and not (manager.root / "checked").exists()
    now += 1
    finished = threading.Event()
    check = manager.check

    def run(*args):
        check(*args)
        finished.set()

    monkeypatch.setattr(manager, "check", run)
    manager.start()
    assert finished.wait(5)
    assert calls == [updates.LATEST, updates.LATEST]
    assert manager.snapshot()["state"] == "available" and "retry_at" not in manager.snapshot()


@pytest.mark.parametrize("url,code", [(updates.LATEST, 403), (updates.LATEST, 503), (DOWNLOAD, 429)])
def test_unrelated_failures_are_not_release_api_limits(url, code):
    response = httpx.Response(code, request=httpx.Request("GET", url))
    assert updates.rate_limit_reset(response) is None


def setup_update(tmp_path, monkeypatch, fault="", metadata=None):
    manager = updates.Updates(ROOT, tmp_path)
    manager.name = NAME
    manager.current = "0.5.0"
    manager.target = tmp_path / "old.AppImage"
    manager.status["can_install"] = True
    manager.target.write_bytes(b"old")
    key = Ed25519PrivateKey.generate()
    manager.key = key.public_key()
    sums = f"{hashlib.sha256(PAYLOAD).hexdigest()}  {NAME}\n".encode()
    tag = b"v0.5.1" if fault == "replay" else b"v0.6.0"
    signature = key.sign(b"OpenLife:" + tag + b"\n" + sums)
    calls = []

    def respond(request):
        url = str(request.url)
        calls.append(url)
        assert "authorization" not in request.headers
        if url == updates.LATEST:
            return httpx.Response(200, json=metadata if metadata is not None else release())
        assert url.startswith(DOWNLOAD)
        if url.endswith("/SHA256SUMS"):
            return httpx.Response(200, content=sums)
        if url.endswith(".sig"):
            if fault == "network":
                raise httpx.ReadTimeout("synthetic timeout")
            return httpx.Response(200, content=bytes(64) if fault == "signature" else signature)
        assert url.endswith(NAME)
        if fault == "cancel":
            manager.cancel()
        return httpx.Response(
            200, content={"short": PAYLOAD[:-1], "corrupt": bytes(len(PAYLOAD))}.get(fault, PAYLOAD)
        )

    client = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kw: client(transport=httpx.MockTransport(respond), **kw))
    return manager, calls


@pytest.mark.parametrize("download", [False, True])
@pytest.mark.parametrize("missing", [False, True])
def test_unsigned_release_is_manual_until_signed(tmp_path, monkeypatch, download, missing):
    metadata = release()
    signature = metadata["assets"].pop()
    if not missing:
        metadata["assets"].append({**signature, "state": "starter"})
    manager, calls = setup_update(tmp_path, monkeypatch, metadata=metadata)
    assert not manager.snapshot()["manual_only"]
    manager.check(download)
    assert calls == [updates.LATEST]
    status = manager.snapshot()
    assert status["state"] == "available" and status["latest"] == "v0.6.0"
    assert status["manual_only"] and status["can_install"]
    assert not manager.pending

    metadata["assets"].append(signature)
    manager.check(False)
    status = manager.snapshot()
    assert status["state"] == "available" and status["can_install"]
    assert not status["manual_only"]
    manager.check(True)
    assert manager.snapshot()["state"] == "ready"
    manager.automatic(True)
    path = manager.pending[0]
    manager.cancel()
    assert manager.snapshot()["automatic"] and manager.snapshot()["state"] == "available"
    assert not path.exists() and not manager.pending


def test_cancel_locked_installer_clears_pending_before_exit(tmp_path, monkeypatch):
    manager, _ = setup_update(tmp_path, monkeypatch)
    manager.check(True)
    path = manager.pending[0]
    unlink = Path.unlink

    def locked(file, **kwargs):
        if file == path:
            raise PermissionError
        return unlink(file, **kwargs)

    monkeypatch.setattr(Path, "unlink", locked)
    manager.cancel()
    assert not manager.pending
    manager.finish()
    assert manager.target.read_bytes() == b"old"


@pytest.mark.parametrize(
    "confirmation", [None, ("v0.6.0", len(PAYLOAD)), ("v0.5.1", len(PAYLOAD)), ("v0.6.0", 1)]
)
def test_start_rechecks_manual_confirmation(tmp_path, monkeypatch, confirmation):
    manager, calls = setup_update(tmp_path, monkeypatch)
    manager.check(False)
    finished = threading.Event()
    check = manager.check

    def run(*args):
        try:
            check(*args)
        finally:
            finished.set()

    monkeypatch.setattr(manager, "check", run)
    manager.start(download=True, confirmation=confirmation)
    assert finished.wait(5)
    accepted = confirmation is None or confirmation == ("v0.6.0", len(PAYLOAD))
    assert manager.snapshot()["state"] == ("ready" if accepted else "available")
    assert any(url.endswith(NAME) for url in calls) == accepted


@pytest.mark.parametrize("change", ["tag", "size", "digest"])
def test_manual_download_requires_same_verified_offer(tmp_path, monkeypatch, change):
    manager, calls = setup_update(tmp_path, monkeypatch)
    manager.check(False)
    tag, size, digest = manager.offer
    expected = {
        "tag": ("v0.5.1", size, digest),
        "size": (tag, size + 1, digest),
        "digest": (tag, size, "0" * 64),
    }[change]
    manager.check(True, expected)
    assert manager.snapshot()["state"] == "available"
    assert not manager.pending and not any(url.endswith(NAME) for url in calls)
    manager.check(True, manager.offer)
    assert manager.snapshot()["state"] == "ready"


@pytest.mark.parametrize("size", [0, 63, 65, "duplicate"])
def test_invalid_signature_metadata(tmp_path, monkeypatch, size):
    metadata = release()
    assets = metadata["assets"]
    if size == "duplicate":
        assets.append(assets[-1].copy())
    else:
        assets[-1]["size"] = size
    manager, calls = setup_update(tmp_path, monkeypatch, metadata=metadata)
    manager.check(True)
    assert calls == [updates.LATEST]
    assert manager.snapshot()["state"] == "invalid"
    assert not manager.snapshot()["manual_only"]
    monkeypatch.setattr(updates.webbrowser, "open", lambda _: pytest.fail("invalid release"))
    manager.open_release()


@pytest.mark.parametrize("fault", ["signature", "replay", "network"])
def test_check_verifies_before_offering_download(tmp_path, monkeypatch, fault):
    manager, calls = setup_update(tmp_path, monkeypatch, fault)
    manager.check(False)
    assert calls == [updates.LATEST, DOWNLOAD + "SHA256SUMS", DOWNLOAD + "SHA256SUMS.sig"]
    assert manager.snapshot()["state"] == ("error" if fault == "network" else "invalid")
    assert not manager.snapshot()["manual_only"]


@pytest.mark.parametrize("fault", ["signature", "replay", "short", "corrupt", "cancel"])
def test_rejected_updates_never_replace_program(tmp_path, monkeypatch, fault):
    manager, calls = setup_update(tmp_path, monkeypatch, fault)
    manager.check(True)
    assert manager.snapshot()["state"] == ("idle" if fault == "cancel" else "invalid")
    if fault in ("signature", "replay"):
        assert not any(url.endswith(NAME) for url in calls)
    assert not manager.pending
    assert not list(manager.root.iterdir())
    manager.finish()
    assert manager.target.read_bytes() == b"old"


@pytest.mark.parametrize("action", ["install", "disable", "tamper"])
def test_signed_update_only_installs_at_shutdown(tmp_path, monkeypatch, action):
    manager, calls = setup_update(tmp_path, monkeypatch)
    assert not manager.snapshot()["automatic"]
    manager.check(False)
    assert calls == [updates.LATEST, DOWNLOAD + "SHA256SUMS", DOWNLOAD + "SHA256SUMS.sig"]
    assert manager.snapshot()["state"] == "available"
    manager.automatic(True)
    assert updates.Updates(ROOT, tmp_path).snapshot()["automatic"]
    manager.check(True)
    assert manager.snapshot()["state"] == "ready"
    assert manager.target.read_bytes() == b"old"
    if action == "tamper":
        manager.pending[0].write_bytes(b"changed")
    if action == "disable":
        manager.automatic(False)
    monkeypatch.setattr(sys, "platform", "linux")
    manager.finish()
    assert manager.target.read_bytes() == (PAYLOAD if action == "install" else b"old")


def test_unkeyed_build_only_checks_metadata(tmp_path, monkeypatch):
    manager, calls = setup_update(tmp_path, monkeypatch)
    manager.target = None
    manager.key = None
    manager.status["can_install"] = False
    manager.check(True)
    assert calls == [updates.LATEST]
    assert manager.snapshot()["state"] == "available"
    assert not manager.snapshot()["manual_only"]
    assert not manager.pending
