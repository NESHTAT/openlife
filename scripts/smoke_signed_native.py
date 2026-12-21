"""Exercise two disposable macOS builds against a synthetic loopback release."""

import hashlib
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import chdir
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from openlife.desktop_updates import TARGETS
from scripts import build_native as build
from scripts.smoke_native import launch, tone

NAME = TARGETS["darwin", "arm64"]
VERSION = build.VERSION
PREVIEW = VERSION + "-preview.1"
TAG = "v" + VERSION
API = "/api/v2/desktop/updates"


def release_files(image, key):
    sums = f"{build.digest(image)}  {NAME}\n".encode()
    files = {
        NAME: image,
        "SHA256SUMS": sums,
        "SHA256SUMS.sig": key.sign(b"OpenLife:" + TAG.encode() + b"\n" + sums),
    }
    sizes = {name: 1 for name in TARGETS.values()}
    sizes.update(
        {name: data.stat().st_size if isinstance(data, Path) else len(data) for name, data in files.items()}
    )
    metadata = {
        "tag_name": TAG,
        "draft": False,
        "prerelease": False,
        "assets": [{"name": name, "size": size, "state": "uploaded"} for name, size in sizes.items()],
    }
    return {"/latest": json.dumps(metadata).encode(), **{f"/download/{TAG}/{k}": v for k, v in files.items()}}


def handler(files):
    class Release(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            data = files.get(self.path)
            if data is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header(
                "Content-Length", str(data.stat().st_size if isinstance(data, Path) else len(data))
            )
            self.end_headers()
            if isinstance(data, Path):
                with data.open("rb") as stream:
                    shutil.copyfileobj(stream, self.wfile)
            else:
                self.wfile.write(data)

    return Release


def wait_for(client, state):
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        info = client.get(API).raise_for_status().json()
        if info["state"] not in ("checking", "downloading"):
            assert info["state"] == state, info["state"]
            return info
        time.sleep(0.1)
    raise TimeoutError(state)


def exercise(root, app):
    binary = app / "Contents/MacOS/server/OpenLife"
    config = binary.parent / "_internal/desktop-update.json"
    profile = root / "profile"
    profile.mkdir()
    credentials = {"username": "demo", "password": secrets.token_urlsafe(24)}
    audio = tone()
    before = build.digest(config)
    for action in ("cancel", "damage", "install", "restart"):
        with launch([str(binary)], profile) as client:
            method = "register" if action == "cancel" else "login"
            token = (
                client.post("/api/v1/auth/" + method, json=credentials)
                .raise_for_status()
                .json()["access_token"]
            )
            client.headers["Authorization"] = "Bearer " + token
            info = client.get(API).raise_for_status().json()
            assert info["can_install"] and not info["automatic"]
            assert info["current"] == (VERSION if action == "restart" else PREVIEW)
            assert info["state"] == ("install_failed" if action == "install" else "idle")
            if action == "cancel":
                policy = client.get("/api/v1/settings/privacy").raise_for_status().json()
                client.put(
                    "/api/v1/settings/consent",
                    json={"accepted": True, "policy_version": policy["policy_version"]},
                ).raise_for_status()
                speech = client.get("/api/v2/asr/config").raise_for_status().json()
                if not speech["local"] or speech["enabled"]:
                    raise RuntimeError("Expected a fresh profile with local speech recognition disabled")
                client.put(
                    "/api/v2/asr/consent", json={"accepted": True, "scope": speech["scope"]}
                ).raise_for_status()
                row = (
                    client.post(
                        "/api/v1/recordings",
                        content=audio,
                        headers={
                            "content-type": "application/octet-stream",
                            "idempotency-key": uuid4().hex,
                        },
                    )
                    .raise_for_status()
                    .json()
                )
                media = f"/api/v2/media/{row['id']}/audio"
                deadline = time.monotonic() + 90
                while row["status"] == "queued" and not row.get("error_code") and time.monotonic() < deadline:
                    time.sleep(0.5)
                    row = client.get("/api/v1/recordings").raise_for_status().json()[0]
                assert row["status"] == "ready", (row["status"], row.get("error_code"))
                print("Local ASR and test recording ready OK", flush=True)
            records = client.get("/api/v1/recordings").raise_for_status().json()
            assert len(records) == 1 and records[0]["id"] == row["id"]
            assert client.get(media).raise_for_status().content == audio
            if action == "restart":
                print("Updated server reports target version, login and audio OK")
                return
            client.post(API + "/check").raise_for_status()
            offer = wait_for(client, "available")
            assert offer["latest"] == TAG and not offer["manual_only"]
            client.post(API + "/download", params={"tag": TAG, "size": offer["size"]}).raise_for_status()
            wait_for(client, "ready")
            assert client.get(API).raise_for_status().json()["current"] == PREVIEW
            assert build.digest(config) == before
            staged = profile / "updates" / NAME
            assert staged.stat().st_size == offer["size"]
            if action == "cancel":
                client.post(API + "/cancel").raise_for_status()
                assert not staged.exists()
            elif action == "damage":
                with staged.open("r+b") as stream:
                    first = stream.read(1)[0]
                    stream.seek(0)
                    stream.write(bytes([first ^ 1]))
        assert (build.digest(config) != before) == (action == "install")
        print(f"Signed update {action} at shutdown OK", flush=True)


def main():
    if sys.platform != "darwin" or not __debug__ or os.getenv("OPENLIFE_CHECK_UPGRADE") == "1":
        raise RuntimeError("Run on Mac with assertions enabled and without the CI upgrade flag")
    if subprocess.run(["pgrep", "-x", "OpenLife"], stdout=subprocess.DEVNULL).returncode != 1:
        raise RuntimeError("Close OpenLife before testing")
    with socket.socket() as check:
        check.bind(("127.0.0.1", 18083))
    key = Ed25519PrivateKey.generate()
    raw = key.public_key().public_bytes_raw()
    os.environ.update(
        OPENLIFE_UPDATE_PUBLIC_KEY=raw.hex(), OPENLIFE_UPDATE_KEY_SHA256=hashlib.sha256(raw).hexdigest()
    )
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        with chdir(Path.cwd()):
            build.build(output=root / "next")
        image = "OpenLife-preview-macOS-arm64.dmg"
        files = release_files(root / "next" / image, key)
        with ThreadingHTTPServer(("127.0.0.1", 0), handler(files)) as server:
            url = f"http://127.0.0.1:{server.server_port}"
            # Only the disposable source build talks to the fixture. The target uses the normal entry.
            entry = root / "preview.py"
            entry.write_text(
                'if __name__ == "__main__":\n'
                "    import multiprocessing\n"
                "    multiprocessing.freeze_support()\n"
                "    from openlife import desktop_updates, desktop\n"
                f"    desktop_updates.LATEST = '{url}/latest'\n"
                f"    desktop_updates.RELEASES = '{url}'\n"
                "    desktop.main()\n"
            )
            build.VERSION = PREVIEW
            try:
                with chdir(Path.cwd()):
                    build.build(output=root / "previous", entry=entry)
            finally:
                build.VERSION = VERSION
            app = root / "OpenLife.app"
            with build.installer_server(root / "previous" / image, root) as binary:
                subprocess.run(["ditto", binary.parents[3], app], check=True)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                exercise(root, app)
            finally:
                server.shutdown()


if __name__ == "__main__":
    main()
