"""Sign an already staged release offline. Key is an Ed25519 PEM outside the checkout."""

import argparse
import getpass
import hashlib
import json
import os
import re
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import load_pem_private_key
from desktop_release import FILES, ROOT
from update_key import fingerprint


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--key", type=Path)
    mode.add_argument("--verify", action="store_true", help="Verify with OPENLIFE_UPDATE_PUBLIC_KEY")
    parser.add_argument("--tag")
    parser.add_argument("--directory", type=Path)
    parser.add_argument("--public", action="store_true")
    parser.add_argument("--fingerprint", action="store_true", help="Print SHA-256 of the public key only")
    args = parser.parse_args()
    expected = os.getenv("OPENLIFE_UPDATE_PUBLIC_KEY", "").strip()
    if (args.public or args.fingerprint) and not args.key:
        parser.error("--public and --fingerprint require --key")
    if args.public and args.fingerprint:
        parser.error("Choose either --public or --fingerprint")
    if not (args.public or args.fingerprint) and not re.fullmatch("[a-fA-F0-9]{64}", expected):
        parser.error("Set OPENLIFE_UPDATE_PUBLIC_KEY to the trusted build key")
    if args.key:
        if args.key.resolve().is_relative_to(ROOT):
            parser.error("Use a key outside the checkout")
        data = args.key.read_bytes()
        if b"ENCRYPTED" not in data:
            parser.error("Use an encrypted PEM")
        key = load_pem_private_key(data, password=getpass.getpass("Пароль ключа: ").encode())
        if not isinstance(key, Ed25519PrivateKey):
            parser.error("Expected an Ed25519 key")
        public = key.public_key().public_bytes_raw()
        if args.fingerprint:
            print(fingerprint(public.hex()))
            return
        if args.public:
            print(public.hex())
            return
        if public != bytes.fromhex(expected):
            parser.error("Signing key does not match OPENLIFE_UPDATE_PUBLIC_KEY")
    version = json.loads((ROOT / "desktop/src-tauri/tauri.conf.json").read_bytes())["version"]
    if not args.directory or not re.fullmatch(r"v\d+\.\d+\.\d+", args.tag or "") or args.tag != f"v{version}":
        parser.error("Specify --directory and a stable --tag matching tauri.conf.json")
    checks = []
    for name in FILES.values():
        if not (args.directory / name).stat().st_size:
            parser.error("Empty installer")
        with (args.directory / name).open("rb") as stream:
            checks.append(f"{hashlib.file_digest(stream, 'sha256').hexdigest()}  {name}\n")
    sums = "".join(checks).encode("ascii")
    if sums != (args.directory / "SHA256SUMS").read_bytes():
        parser.error("Installer checksums do not match")
    message = b"OpenLife:" + args.tag.encode("ascii") + b"\n" + sums
    path = args.directory / "SHA256SUMS.sig"
    if args.verify:
        if path.stat().st_size != 64:
            parser.error("Invalid signature size")
        signature = path.read_bytes()
    else:
        signature = key.sign(message)
    try:
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(expected)).verify(signature, message)
    except InvalidSignature:
        parser.error("Invalid release signature")
    if args.verify:
        print(f"{args.tag}: signature and installer checksums OK")
        return
    with path.open("xb") as stream:
        stream.write(signature)
    print("Public key:", key.public_key().public_bytes_raw().hex())


if __name__ == "__main__":
    main()
