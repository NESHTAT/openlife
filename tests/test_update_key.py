import hashlib
import json

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from scripts.update_key import build_key, verify_embedded_update


def test_preview_never_invents_a_key(tmp_path, monkeypatch):
    monkeypatch.delenv("OPENLIFE_UPDATE_PUBLIC_KEY", raising=False)
    monkeypatch.delenv("OPENLIFE_UPDATE_KEY_SHA256", raising=False)
    assert build_key() == ""
    config = tmp_path / "desktop-update.json"
    config.write_text('{"version":"0.12.0","key":""}')
    verify_embedded_update(config, "0.12.0", "", tmp_path)
    monkeypatch.setenv("OPENLIFE_UPDATE_KEY_SHA256", "a" * 64)
    with pytest.raises(ValueError):
        build_key()


def test_pinned_key_matches_packaged_version_and_key(tmp_path, monkeypatch):
    raw = Ed25519PrivateKey.generate().public_key().public_bytes_raw()
    monkeypatch.setenv("OPENLIFE_UPDATE_PUBLIC_KEY", raw.hex().upper())
    monkeypatch.delenv("OPENLIFE_UPDATE_KEY_SHA256", raising=False)
    with pytest.raises(ValueError):
        build_key()
    monkeypatch.setenv("OPENLIFE_UPDATE_KEY_SHA256", hashlib.sha256(raw).hexdigest())
    public = build_key()
    assert public == raw.hex()
    path = tmp_path / "desktop-update.json"
    with pytest.raises(ValueError):
        verify_embedded_update(path, "0.12.0", public, tmp_path)
    path.write_text(json.dumps({"version": "0.12.0", "key": public}))
    verify_embedded_update(path, "0.12.0", public, tmp_path)
    with pytest.raises(ValueError):
        verify_embedded_update(path, "0.12.0", public, tmp_path / "other")
    for version, key in [("0.11.0", public), ("0.12.0", ""), ("0.12.0", "b" * 64)]:
        with pytest.raises(ValueError):
            verify_embedded_update(path, version, key, tmp_path)
    for invalid in ("11" * 32, "ab " * 32, "z" * 64, "ab"):
        monkeypatch.setenv("OPENLIFE_UPDATE_PUBLIC_KEY", invalid)
        with pytest.raises(ValueError):
            build_key()
