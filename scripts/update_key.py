"""Check the update trust anchor without needing the signing key."""

import hashlib
import json
import os
import re
from pathlib import Path


def fingerprint(public: str) -> str:
    if not re.fullmatch(r"[a-fA-F0-9]{64}", public):
        raise ValueError("Expected a 64-digit hex Ed25519 public key")
    return hashlib.sha256(bytes.fromhex(public)).hexdigest()


def build_key() -> str:
    public = os.getenv("OPENLIFE_UPDATE_PUBLIC_KEY", "").strip().lower()
    expected = os.getenv("OPENLIFE_UPDATE_KEY_SHA256", "").strip().lower()
    if not public and not expected:
        return ""  # Manual-only preview, never substitute a test key.
    actual = fingerprint(public)
    if not expected or actual != expected:
        raise ValueError("Missing or mismatched OPENLIFE_UPDATE_KEY_SHA256")
    return public


def verify_embedded_update(config: Path, version: str, public: str, root: Path) -> None:
    if config.is_symlink() or not config.resolve().is_relative_to(root.resolve()) or not config.is_file():
        raise ValueError("Missing or linked desktop-update.json")
    info = json.loads(config.read_bytes())
    if info != {"version": version, "key": public}:
        raise ValueError("Packaged update key or version mismatch")
    mode = f"Ed25519 SHA-256 {fingerprint(public)}" if public else "manual only"
    print(f"Verified installer update configuration: {version}, {mode}")
