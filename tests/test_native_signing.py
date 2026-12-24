import hashlib
import json
import sys
from pathlib import Path

import httpx
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from openlife import desktop_updates


def test_offline_signing_matches_desktop_verifier(tmp_path, monkeypatch, capsys):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1] / "scripts"))
    import sign_native as cli

    version = json.loads((cli.ROOT / "desktop/src-tauri/tauri.conf.json").read_bytes())["version"]
    tag = f"v{version}"
    key = Ed25519PrivateKey.generate()
    pem = tmp_path / "synthetic.pem"
    pem.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.BestAvailableEncryption(b"fixture"),
        )
    )
    monkeypatch.setattr(cli.getpass, "getpass", lambda _: "fixture")
    checks = []
    for name in cli.FILES.values():
        payload = name.encode()
        (tmp_path / name).write_bytes(payload)
        checks.append(f"{hashlib.sha256(payload).hexdigest()}  {name}\n")
    sums = "".join(checks).encode()
    (tmp_path / "SHA256SUMS").write_bytes(sums)
    sig = tmp_path / "SHA256SUMS.sig"

    def run(*args):
        monkeypatch.setattr(sys, "argv", ["sign_native", "--directory", str(tmp_path), "--tag", tag, *args])
        cli.main()

    monkeypatch.setenv(
        "OPENLIFE_UPDATE_PUBLIC_KEY", Ed25519PrivateKey.generate().public_key().public_bytes_raw().hex()
    )
    run("--key", str(pem), "--fingerprint")
    assert capsys.readouterr().out.strip() == hashlib.sha256(key.public_key().public_bytes_raw()).hexdigest()
    assert not sig.exists()
    with pytest.raises(SystemExit):
        run("--key", str(pem))
    assert not sig.exists()
    monkeypatch.setenv("OPENLIFE_UPDATE_PUBLIC_KEY", key.public_key().public_bytes_raw().hex())
    run("--key", str(pem))
    run("--verify")
    for name in desktop_updates.TARGETS.values():
        assert (
            desktop_updates.verify(key.public_key(), tag, sums, sig.read_bytes(), name)
            == hashlib.sha256(name.encode()).hexdigest()
        )
    original = sig.read_bytes()
    sig.write_bytes(key.sign(b"OpenLife:v0.0.0\n" + sums))
    with pytest.raises(SystemExit):
        run("--verify")
    sig.write_bytes(original)
    # Exercise the actual downloader against the offline signer's three-file manifest.
    manager = desktop_updates.Updates(cli.ROOT, tmp_path)
    manager.name = desktop_updates.TARGETS["linux", "x86_64"]
    manager.current = "0.0.0"
    manager.key = key.public_key()
    manager.target = tmp_path / "installed.AppImage"
    manager.target.write_bytes(b"old")
    assets = [
        {"name": name, "size": (tmp_path / name).stat().st_size, "state": "uploaded"}
        for name in [*cli.FILES.values(), "SHA256SUMS", "SHA256SUMS.sig"]
    ]
    release = {"tag_name": tag, "draft": False, "prerelease": False, "assets": assets}
    requested = []

    def respond(request):
        if str(request.url) == desktop_updates.LATEST:
            return httpx.Response(200, json=release)
        name = request.url.path.split("/")[-1]
        assert name in {"SHA256SUMS", "SHA256SUMS.sig", manager.name}
        requested.append(name)
        return httpx.Response(200, content=(tmp_path / name).read_bytes())

    with monkeypatch.context() as patch:
        client = httpx.Client
        patch.setattr(httpx, "Client", lambda **kw: client(transport=httpx.MockTransport(respond), **kw))
        manager.check(False)
        assert manager.snapshot()["state"] == "available"
        assert requested == ["SHA256SUMS", "SHA256SUMS.sig"]
        manager.check(True)
        assert manager.snapshot()["state"] == "ready"
        assert manager.target.read_bytes() == b"old"
        patch.setattr(sys, "platform", "linux")
        manager.finish()
        assert manager.target.read_bytes() == manager.name.encode()

    monkeypatch.delenv("OPENLIFE_UPDATE_PUBLIC_KEY")
    with pytest.raises(SystemExit):
        run("--verify")
    monkeypatch.setenv("OPENLIFE_UPDATE_PUBLIC_KEY", key.public_key().public_bytes_raw().hex())
    sig.write_bytes(original[:-1])
    with pytest.raises(SystemExit):
        run("--verify")
    sig.write_bytes(bytes(64))
    with pytest.raises(SystemExit):
        run("--verify")
    sig.write_bytes(original)
    (tmp_path / name).write_bytes(b"changed")
    with pytest.raises(SystemExit):
        run("--verify")
