"""Exercise a fresh local profile, offline inference, restart and byte-range playback."""

import argparse
import io
import json
import math
import os
import platform
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import wave
from array import array
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4
from xml.etree import ElementTree
from zipfile import ZipFile

import httpx


def tone():
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", ""))
        wav.writeframes(array("h", (int(6000 * math.sin(i * 0.17)) for i in range(32000))).tobytes())
    return out.getvalue()


@contextmanager
def launch(command, state, port=0):
    stop_file = state / f"stop-{uuid4().hex}"
    if not port:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
    with subprocess.Popen(
        [
            *command,
            "--data-dir",
            str(state),
            "--headless",
            "--stop-file",
            str(stop_file),
            "--port",
            str(port),
        ],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        text=True,
    ) as proc:
        try:
            if "OpenLife:" not in proc.stdout.readline():
                raise RuntimeError("Unable to start OpenLife")
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=30) as c:
                c.get("/readyz").raise_for_status()
                assert 'id="root"' in c.get("/app").raise_for_status().text
                assert c.get("/app", headers={"Host": "invalid.example"}).status_code == 400
                assert c.get("/app", headers={"Origin": "https://invalid.example"}).status_code == 403
                yield c
        finally:
            stop_file.touch()
            if proc.wait(timeout=45):
                raise RuntimeError("Desktop exited unsuccessfully")


def check_versions(previous, current):
    config = Path(__file__).resolve().parents[1] / "desktop/src-tauri/tauri.conf.json"
    assert current == json.loads(config.read_bytes())["version"]
    assert tuple(map(int, previous.split("."))) < tuple(map(int, current.split(".")))


def check_draft_upgrade(probe, old, new, protect):
    """Keep the origin, account, and WebView store across two separate processes."""
    if sys.platform == "darwin" and int(platform.mac_ver()[0].split(".")[0]) < 14:
        raise RuntimeError("Isolated WebKit profiles require macOS 14 or later")
    for mode in ("plain", "keychain" if protect else "sealed"):
        with tempfile.TemporaryDirectory(dir=os.environ.get("LOCALAPPDATA")) as tmp:
            root = Path(tmp)
            state = root / "state"
            state.mkdir()
            profile = uuid4().hex
            credentials = {"username": "demo", "password": secrets.token_urlsafe(24)}
            port = 0

            def window(action, token=None):
                result = subprocess.run(
                    [str(probe.resolve()), str(port), action, mode, profile, str(root / "webview")],
                    input=json.dumps({"token": token}),
                    stdout=subprocess.PIPE,
                    text=True,
                    timeout=120,
                )
                stages = [line for line in result.stdout.splitlines() if line.startswith("Draft probe: ")]
                if result.returncode or (action != "clean" and "Draft probe: OK" not in stages):
                    raise RuntimeError(f"WebView {mode} {action} failed: {stages[-1:]}")

            try:
                for action, binary, auth in (("write", old, "register"), ("read", new, "login")):
                    with launch([str(binary.resolve())], state, port) as c:
                        port = c.base_url.port
                        token = c.post(f"/api/v1/auth/{auth}", json=credentials).raise_for_status().json()
                        c.headers["Authorization"] = "Bearer " + token["access_token"]
                        version = c.get("/api/v2/desktop/updates").raise_for_status().json()["current"]
                        if action == "write":
                            previous_version = version
                        else:
                            check_versions(previous_version, version)
                        if mode == "keychain" and action == "write":
                            result = c.post("/api/v2/desktop/protection").raise_for_status().json()
                            assert result["state"] == "enabled"
                        try:
                            window(action, token["access_token"])
                        except BaseException:
                            if mode == "keychain" and action == "write":
                                c.delete("/api/v1/auth/account").raise_for_status()
                            raise
                        assert c.get("/api/v1/recordings").raise_for_status().json() == []
                    if mode == "keychain" and action == "write":
                        # The creating executable has permission to remove the item on macOS.
                        # Do not open a migrated database with the old binary.
                        shutil.copytree(state, root / "cleanup")
                print(f"WebView restart ({mode}): interrupted draft, 3 marks, bytes, seek and playback OK")
            finally:
                cleanup = root / "cleanup"
                if cleanup.exists():
                    with launch([str(old.resolve())], cleanup) as c:
                        auth = c.post("/api/v1/auth/login", json=credentials).raise_for_status().json()
                        c.headers["Authorization"] = "Bearer " + auth["access_token"]
                        c.delete("/api/v1/auth/account").raise_for_status()
                        assert not list((cleanup / "audio-keys").iterdir())
                if sys.platform == "darwin":
                    window("clean")


def hourly_fixture(audio):
    """Place a short synthetic utterance at the start of each minute."""
    with wave.open(io.BytesIO(audio)) as src:
        if src.getparams()[:3] != (1, 2, 16000) or not 0 < src.getnframes() <= 16000 * 10:
            raise ValueError("Expected up to 10 seconds of mono 16 kHz PCM16 synthetic speech")
        minute = src.readframes(src.getnframes()).ljust(60 * 32000, b"\0")
    out = io.BytesIO()
    with wave.open(out, "wb") as dst:
        dst.setparams((1, 2, 16000, 0, "NONE", ""))
        for _ in range(60):
            dst.writeframesraw(minute)
    return out.getvalue()


def check(command, state, audio, expect_speech, dialog=False, hour=False, previous=None, protect=False):
    credentials = {"username": "demo", "password": secrets.token_urlsafe(24)}
    protection = "/api/v2/desktop/protection"
    secret = {"password": secrets.token_urlsafe(24)}
    with launch([str(previous.resolve())] if previous else command, state) as c:
        catalog = "/api/v2/desktop/whisper"
        ai = "/api/v2/desktop/ai"
        updates = "/api/v2/desktop/updates"
        assert c.get(updates).status_code == 401
        assert c.post(updates + "/enable").status_code == 401
        assert c.get(catalog).status_code == 401
        assert c.post(catalog + "/base").status_code == 401
        speakers = "/api/v2/desktop/speakers"
        assert c.put(speakers, params={"enabled": True}).status_code == 401
        token = c.post("/api/v1/auth/register", json=credentials).raise_for_status().json()["access_token"]
        c.headers["Authorization"] = "Bearer " + token
        if protect and not previous:
            assert c.post(protection).raise_for_status().json()["state"] == "enabled"
        assert c.get(catalog).raise_for_status().json()["active"] == "tiny"
        info = c.get(updates).raise_for_status().json()
        assert not info["automatic"] and info["state"] == "idle" and info["current"]
        assert c.post(updates + "/unknown").status_code == 404
        assert c.put(catalog + "/base").status_code == 409
        assert c.put(speakers, params={"enabled": True}).status_code == 409
        assert c.post(catalog + "/unknown").status_code == 404
        c.put(catalog + "/tiny").raise_for_status()
        privacy = c.get("/api/v1/settings/privacy").raise_for_status().json()
        c.put(
            "/api/v1/settings/consent", json={"accepted": True, "policy_version": privacy["policy_version"]}
        ).raise_for_status()
        speech = c.get("/api/v2/asr/config").raise_for_status().json()
        assert speech["local"] and not speech["enabled"]
        c.put("/api/v2/asr/consent", json={"accepted": True, "scope": speech["scope"]}).raise_for_status()
        if dialog:
            c.post(catalog + "/speakers").raise_for_status()
            deadline = time.monotonic() + 180
            while time.monotonic() < deadline:
                status = c.get(catalog).raise_for_status().json()
                if status["job"]["state"] in ("failed", "done"):
                    break
                time.sleep(1)
            assert status["speakers"]["installed"] and not status["speakers"]["enabled"], status["job"]
            c.put(speakers, params={"enabled": True}).raise_for_status()
        started = time.monotonic()
        row = (
            c.post(
                "/api/v1/recordings",
                content=audio,
                headers={"content-type": "application/octet-stream", "idempotency-key": uuid4().hex},
            )
            .raise_for_status()
            .json()
        )
        rid = row["id"]
        deadline = time.monotonic() + (600 if hour else 90)
        while row["status"] == "queued" and time.monotonic() < deadline:
            time.sleep(0.5)
            row = c.get("/api/v1/recordings").raise_for_status().json()[0]
        assert row["status"] == "ready", (row["status"], row.get("error_code"))
        if previous:
            owner = c.get("/api/v1/settings/profile").raise_for_status().json()["id"]
            original = c.get(f"/api/v1/recordings/{rid}/transcript").raise_for_status().json()
            marks = f"/api/v2/conversations/{rid}/marks"
            c.post(marks, json={"start": 1, "end": 1, "label": "Контрольная отметка"}).raise_for_status()
            saved = c.get(marks).raise_for_status().json()
            assert saved
        if hour:
            print(f"One-hour fixture ready in {time.monotonic() - started:.1f}s")
    with launch(command, state) as c:
        url = f"/api/v2/media/{rid}/audio"
        assert c.get(ai).status_code == 401
        assert c.post(ai).status_code == 401
        assert c.delete(ai).status_code == 401
        assert c.post("/api/v2/desktop/stop").status_code == 401
        assert c.get(url).status_code in (401, 403)
        token = c.post("/api/v1/auth/login", json=credentials).raise_for_status().json()["access_token"]
        c.headers["Authorization"] = "Bearer " + token
        setup = c.get(ai).raise_for_status().json()
        assert not setup["installed"] and not setup["partial"] and not setup["job"]
        assert c.put("/api/v2/model-key", json={"provider": "builtin"}).status_code == 409
        assert not c.get("/api/v2/chat/config").raise_for_status().json()["local_ai"]
        assert c.get(catalog).raise_for_status().json()["override"]
        transcript = c.get(f"/api/v1/recordings/{rid}/transcript").raise_for_status().json()
        if previous:
            current = c.get(updates).raise_for_status().json()
            check_versions(info["current"], current["current"])
            assert not current["automatic"]
            assert c.get("/api/v1/settings/profile").raise_for_status().json()["id"] == owner
            assert c.get("/api/v2/asr/config").raise_for_status().json()["enabled"]
            assert c.get(marks).raise_for_status().json() == saved
            assert transcript["segments"] == original["segments"]
            print(
                f"Upgrade {info['current']} -> {current['current']}: owner, consent, marks and transcript OK"
            )
        assert transcript["provider"] == "local:whisper-tiny"
        if expect_speech:
            assert transcript["segments"]
        if hour:
            starts = [segment["start"] for segment in transcript["segments"]]
            covered = sum(any(abs(t - minute * 60) <= 1 for t in starts) for minute in range(60))
            print(f"Minute markers within one second: {covered}/60; last start: {starts[-1]:.2f}s")
            assert covered == 60
        # Recorder uploads have no explicit title. Open the workspace just as the UI does.
        meeting = f"/api/v2/meetings/{rid}"
        workspace = c.get(meeting).raise_for_status().json()
        title = workspace["title"] or workspace["info"]["title"]
        word = c.get(f"{meeting}/export/docx").raise_for_status()
        with ZipFile(io.BytesIO(word.content)) as archive:
            document = ElementTree.fromstring(archive.read("word/document.xml"))
            assert title in "".join(document.itertext())
        markdown = c.get(f"{meeting}/export/md").raise_for_status()
        assert markdown.text.startswith(f"# {title}\n")
        if dialog:
            result = c.get(f"/api/v2/conversations/{rid}").raise_for_status().json()
            labels = [s["speaker"] for s in result["segments"]]
            assert labels == ["speaker-1", "speaker-2"] * 2, labels
            assert c.get("/api/v2/voice").json() == {"available": True, "enrolled": False}
            c.put(speakers, params={"enabled": False}).raise_for_status()
            assert not c.get("/api/v2/voice").json()["available"]
            print("Two alternating speakers, four segments, no voice enrollment OK")
        if protect:
            if previous:
                result = c.post(protection, json=secret).raise_for_status().json()
                assert (state / "backups" / result["filename"]).exists()
            assert c.get(protection).json()["state"] == "enabled"
            for path in (state / "objects").iterdir():
                with path.open("rb") as src:
                    assert src.read(8) == b"OLAudio\x01"
            if len(audio) > 262200:
                response = c.get(url, headers={"Range": "bytes=262113-262199"})
                assert response.status_code == 206 and response.content == audio[262113:262200]
            assert c.get(f"/api/v2/media/{rid}/source").content == audio
            print("System vault, encrypted objects and original export OK")
        response = c.get(url, headers={"Range": "bytes=20-128"})
        assert response.status_code == 206 and response.content == audio[20:129]
        assert c.get(url).content == audio
        playback = c.post(f"/api/v2/meetings/{rid}/playback").raise_for_status().json()
        lock = "/api/v2/desktop/lock"
        assert c.post(lock).raise_for_status().json()["locked"]
        assert c.get(meeting).status_code == 423
        assert c.get("/api/v2/desktop/backup").status_code == 423
        assert c.post("/api/v2/desktop/backup/verify").status_code == 423
        assert c.get(url).status_code == 423
        assert c.post(lock + "/activity").json()["locked"]
        assert c.post(lock + "/unlock", json={"password": "wrong"}).status_code == 401
        assert c.post(lock + "/unlock", json={}).status_code == 403
        assert c.get("/api/v2/chat/history").status_code == 423
        del c.headers["Authorization"]
        assert c.get(playback["url"], headers={"Range": "bytes=-100"}).status_code == 423
        auth = {"Authorization": "Bearer " + token}
        password = {"password": credentials["password"]}
        other = {"username": "second", "password": secrets.token_urlsafe(24)}
        second = c.post("/api/v1/auth/register", json=other).raise_for_status().json()["access_token"]
        second_auth = {"Authorization": "Bearer " + second}
        assert not c.get(lock, headers=second_auth).raise_for_status().json()["locked"]
        assert c.get(meeting, headers=second_auth).status_code == 404
        wrong_owner = {"password": other["password"]}
        assert c.post(lock + "/unlock", headers=auth, json=wrong_owner).status_code == 401
        assert c.get(meeting, headers=auth).status_code == 423
        assert not c.post(lock + "/unlock", headers=auth, json=password).raise_for_status().json()["locked"]
        assert c.get(playback["url"], headers={"Range": "bytes=-100"}).content == audio[-100:]
        c.put(
            lock + "/options", headers=auth, json={**password, "minutes": 5, "biometric": False}
        ).raise_for_status()
        c.post("/api/v2/desktop/stop", headers=auth).raise_for_status()
        print("Offline transcription, restart, original audio and media cookie OK")
    with launch(command, state) as c:
        c.headers.update(auth)
        assert c.get(meeting).status_code == 423
        assert c.get(lock).json()["minutes"] == 5
        c.post(lock + "/unlock", json=password).raise_for_status()
        assert c.get(url).content == audio
        print("Desktop lock, playback protection and password unlock after restart OK")
        if hour:
            if protect:
                c.delete("/api/v1/auth/account").raise_for_status()
            return
        backup = "/api/v2/desktop/backup"
        marks = f"/api/v2/conversations/{rid}/marks"
        if not previous:
            c.post(marks, json={"start": 1, "end": 1, "label": "Контрольная точка"}).raise_for_status()
        saved = c.get(marks).raise_for_status().json()
        if expect_speech:
            segment = transcript["segments"][0]
            query = {"query": segment["text"][:500]}
            hits = c.post("/api/v2/search/global", json=query).raise_for_status().json()["transcripts"]
            hit = next(item for item in hits if item["recording_id"] == rid)
            c.post(
                f"/api/v2/conversations/{rid}/memory",
                json={"segment_id": hit["segment_id"], "quote": segment["text"]},
            ).raise_for_status()
        before = c.get(meeting).raise_for_status().json()
        md = c.get(meeting + "/export/md").raise_for_status().text.replace(str(c.base_url), "")
        assert c.get(backup).raise_for_status().json()["counts"]["recordings"] == 1
        assert c.get(backup, headers=second_auth).raise_for_status().json()["counts"]["recordings"] == 0
        result = c.post(backup, json=secret).raise_for_status().json()
        archive = (state / "backups" / result["filename"]).read_bytes()
        assert len(archive) == result["bytes"] and secret["password"].encode() not in archive
        assert saved[0]["label"].encode() not in archive
        check = backup + "/verify"
        payload = json.dumps(secret).encode() + b"\n" + archive
        assert c.post(check, content=payload[:-1]).status_code == 422
        report = c.post(check, content=payload).raise_for_status().json()
        assert report == {"counts": c.get(backup).json()["counts"], "bytes": len(archive)}
        assert c.get(url).content == audio
        print("Read-only verification on populated account OK")
        if protect:
            c.delete("/api/v1/auth/account").raise_for_status()
            assert not list((state / "audio-keys").iterdir())
    with launch(command, state / "clean") as c:
        fresh = {"username": "restored", "password": secrets.token_urlsafe(24)}
        new_token = c.post("/api/v1/auth/register", json=fresh).raise_for_status().json()["access_token"]
        c.headers["Authorization"] = "Bearer " + new_token
        c.put(
            "/api/v1/settings/consent", json={"accepted": True, "policy_version": privacy["policy_version"]}
        ).raise_for_status()

        def restore(data, key=secret):
            return c.post(backup + "/restore", content=json.dumps(key).encode() + b"\n" + data)

        wrong = {"password": secrets.token_urlsafe(24)}
        assert c.post(check, content=json.dumps(wrong).encode() + b"\n" + archive).status_code == 422
        previous_protection = c.get(protection).json()["state"]
        assert c.post(check, content=payload).raise_for_status().json() == report
        assert c.get(protection).json()["state"] == previous_protection
        assert c.get(backup).json()["counts"]["recordings"] == 0
        assert restore(archive, wrong).status_code == 422
        assert restore(archive[:-1]).status_code == 422
        assert restore(archive[:8] + b"\x7f" + archive[9:]).json()["detail"] == "backup_version"
        assert restore(archive[:-1] + bytes([archive[-1] ^ 1])).status_code == 422
        assert c.get(backup).json()["counts"]["recordings"] == 0
        restore(archive).raise_for_status()
        if protect:
            assert c.get(protection).json()["state"] == "enabled"
            for path in (state / "clean/objects").iterdir():
                with path.open("rb") as src:
                    assert src.read(8) == b"OLAudio\x01"
        assert restore(archive).status_code == 409
        assert c.get(url).content == audio
        assert c.get(marks).json() == saved
        assert c.get(f"/api/v2/activity/{rid}").raise_for_status().json()["record"]["status"] == "ready"
        assert c.get(meeting).json() == before
        assert c.get(meeting + "/export/md").raise_for_status().text.replace(str(c.base_url), "") == md
        if expect_speech:
            assert c.get(backup).json()["counts"]["memories"] >= 1
            assert c.post("/api/v2/search/global", json=query).json()["transcripts"] == hits
        assert c.get(meeting + "/export/docx").content.startswith(b"PK")
        assert c.get(f"/api/v1/recordings/{rid}/transcript").json()["segments"] == transcript["segments"]
        assert not c.get("/api/v2/asr/config").json()["enabled"]
        assert c.get(backup, headers=auth).status_code == 401
        if protect:
            c.delete("/api/v1/auth/account").raise_for_status()
            assert not list((state / "clean/audio-keys").iterdir())
        print("Encrypted backup, clean profile restore, transcript, marks, audio and exports OK")


@contextmanager
def temporary_keys(root, enabled):
    try:
        yield
    finally:
        if enabled:
            from openlife.audio_vault import SERVICE, backend

            for path in root.glob("**/audio-keys/*"):
                if path.is_file() and not path.suffix:
                    backend().delete_password(SERVICE, path.read_text("ascii").split(":")[0])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path)
    parser.add_argument("--draft-probe", type=Path, help="Run the separate persistent WebView upgrade check")
    parser.add_argument(
        "--previous-binary", type=Path, help="Create the temporary profile in an earlier Desktop release"
    )
    parser.add_argument("--model-dir", type=Path)
    parser.add_argument("--protect", action="store_true", help="Exercise the real OS keychain")
    parser.add_argument("--synthetic-speech", type=Path)
    parser.add_argument("--hour", action="store_true", help="Repeat a short synthetic WAV once per minute")
    parser.add_argument(
        "--dialog", action="store_true", help="Download speaker models and check A-B-A-B speech"
    )
    args = parser.parse_args()
    if args.draft_probe:
        if not args.binary or not args.previous_binary:
            parser.error("--draft-probe requires both server binaries")
        check_draft_upgrade(args.draft_probe, args.previous_binary, args.binary, args.protect)
        sys.exit(0)
    if args.previous_binary and (not (args.binary or args.protect) or args.hour):
        parser.error("--previous-binary requires --binary and cannot be combined with --hour")
    if args.dialog and not args.synthetic_speech:
        parser.error("--dialog requires --synthetic-speech")
    if args.hour and (args.dialog or not args.synthetic_speech):
        parser.error("--hour requires --synthetic-speech and cannot be combined with --dialog")
    cmd = [str(args.binary.resolve())] if args.binary else [sys.executable, "-m", "openlife.desktop"]
    if args.model_dir:
        cmd.extend(["--model-dir", str(args.model_dir.resolve())])
    with (
        tempfile.TemporaryDirectory(prefix="OpenLife test ", dir=os.environ.get("LOCALAPPDATA")) as temp,
        temporary_keys(Path(temp), args.protect),
    ):
        audio = args.synthetic_speech.read_bytes() if args.synthetic_speech else tone()
        check(
            cmd,
            Path(temp),
            hourly_fixture(audio) if args.hour else audio,
            bool(args.synthetic_speech),
            args.dialog,
            args.hour,
            args.previous_binary,
            args.protect,
        )
