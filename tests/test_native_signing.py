import hashlib
import json
import sys
from pathlib import Path

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from openlife import desktop_updates


def test_offline_signing_matches_desktop_verifier(tmp_path, monkeypatch):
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
