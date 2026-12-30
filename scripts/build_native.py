"""Build the offline preview independently of the Docker release channel."""

import argparse
import hashlib
import json
import os
import plistlib
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

import pgserver

if __package__:
    from .update_key import build_key, verify_embedded_update
else:
    from update_key import build_key, verify_embedded_update

ROOT = Path(__file__).resolve().parents[1]
SHELL = ROOT / "desktop/src-tauri"
VERSION = json.loads((SHELL / "tauri.conf.json").read_bytes())["version"]
WHISPER = "sherpa-onnx-whisper-tiny"
MODEL_SHA = "c46116994e539aa165266d96b325252728429c12535eb9d8b6a2b10f129e66b1"
RUNTIME_SHA = "617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46"


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def fetch(path, url, expected):
    if not path.exists():
        run("curl", "-q", "-fsSL", "--retry", "3", "--output", str(path), url)
    if digest(path) != expected:
        raise ValueError(f"{path.name}: checksum mismatch")


def model_files(archive, dest, *, offline=False):
    if offline:
        if digest(archive) != MODEL_SHA:
            raise ValueError("Local Whisper archive: checksum mismatch")
    else:
        fetch(
            archive,
            f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{WHISPER}.tar.bz2",
            MODEL_SHA,
        )
    dest.mkdir()
    names = {"tiny-encoder.int8.onnx", "tiny-decoder.int8.onnx", "tiny-tokens.txt"}
    with tarfile.open(archive, "r:bz2") as bundle:
        for item in bundle:
            name = Path(item.name).name
            if name in names and item.name == f"{WHISPER}/{name}" and item.isfile():
                with bundle.extractfile(item) as src, (dest / name).open("xb") as out:
                    shutil.copyfileobj(src, out)
                names.remove(name)
    if names:
        raise ValueError("Missing Whisper weights")


@contextmanager
def windows_stage():
    programs = Path(os.environ["LOCALAPPDATA"]) / "Programs"
    programs.mkdir(exist_ok=True)
    directory = tempfile.TemporaryDirectory(dir=programs)
    try:
        yield Path(directory.name) / "OpenLife"
    finally:
        # Windows can briefly retain an executable handle after PostgreSQL exits.
        for delay in (0.25, 0.5, 1, 2, 4, 0):
            try:
                directory.cleanup()
                break
            except PermissionError as exc:
                if not delay or exc.winerror not in (5, 32):
                    raise
                time.sleep(delay)


def windows_read_access(stage):
    # PostgreSQL drops administrator privileges when starting on hosted Windows runners.
    run(
        "icacls",
        stage,
        "/grant",
        f"{os.environ['USERNAME']}:(OI)(CI)RX",
        "/T",
        "/Q",
        stdout=subprocess.DEVNULL,
    )


@contextmanager
def previous_server(work):
    """Unpack the pinned stable installer on disposable hosted runners only."""
    assets = {
        "darwin": (
            "OpenLife-macOS-arm64.dmg",
            "be349cdd96a3230953aa0e2baa95208d0fbb36fc4378727cdba8079fb9eaaffd",
        ),
        "win32": (
            "OpenLife-Windows-x64.exe",
            "72ce0dd8f6c97d3352e79b06ddd1990863c2c8e72eac0240c2aed4e0fac89050",
        ),
        "linux": (
            "OpenLife-Linux-x64.AppImage",
            "a65ce8b7c4c782f729b6bb06d303bdf168aa178f292662a1545a4b71c6b98b80",
        ),
    }
    name, checksum = assets[sys.platform]
    installer = work.resolve() / name
    fetch(installer, f"https://github.com/NESHTAT/openlife/releases/download/v0.14.0/{name}", checksum)
    if sys.platform == "linux":
        installer.chmod(0o700)
    with installer_server(installer, work) as binary:
        if sys.platform != "darwin":
            yield binary
            return
        # Detach the read-only volume before starting any server or WebView.
        app = work.resolve() / "previous" / "OpenLife.app"
        app.parent.mkdir()
        run("ditto", binary.parents[3], app)
    yield app / "Contents/MacOS/server/OpenLife"


@contextmanager
def installer_server(installer, work):
    """Mount read-only on Mac; only run installers on disposable hosted runners."""
    installer = installer.resolve()
    if sys.platform != "darwin" and os.getenv("RUNNER_ENVIRONMENT") != "github-hosted":
        raise RuntimeError("Installer extraction requires a disposable GitHub-hosted runner")
    if sys.platform == "darwin":
        mount = work.resolve() / "mounted"
        run("hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, installer)
        try:
            yield mount / "OpenLife.app/Contents/MacOS/server/OpenLife"
        finally:
            run("hdiutil", "detach", mount)
    elif os.name == "nt":
        with windows_stage() as stage:
            run(installer, "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", f"/DIR={stage}", timeout=180)
            windows_read_access(stage)
            yield stage / "server/OpenLife.exe"
    else:
        run(installer, "--appimage-extract", cwd=work, stdout=subprocess.DEVNULL)
        yield work.resolve() / "squashfs-root/server/OpenLife"


def package(work, folder, out, speech, public):
    def smoke(binary):
        run(sys.executable, "scripts/smoke_native.py", "--binary", binary, *speech, timeout=240)
        if os.getenv("OPENLIFE_CHECK_UPGRADE") == "1":
            if os.getenv("RUNNER_ENVIRONMENT") != "github-hosted":
                raise RuntimeError("Installer upgrade test requires a disposable GitHub-hosted runner")
            with previous_server(work) as old:
                run(
                    sys.executable,
                    "scripts/smoke_native.py",
                    "--binary",
                    binary,
                    "--previous-binary",
                    old,
                    *speech,
                    timeout=300,
                )
                probe = SHELL / "target/release/examples" / f"draft_upgrade{ext}"
                display = ["xvfb-run", "-a", "dbus-run-session", "--"] if sys.platform == "linux" else []
                run(
                    *display,
                    sys.executable,
                    "scripts/smoke_native.py",
                    "--binary",
                    binary,
                    "--previous-binary",
                    old,
                    "--draft-probe",
                    probe,
                    env={**os.environ, "WEBKIT_DISABLE_DMABUF_RENDERER": "1"},
                    timeout=360,
                )

    ext = ".exe" if os.name == "nt" else ""
    launcher = SHELL / "target/release" / f"openlife-desktop{ext}"
    if sys.platform == "darwin":
        image = work / "image"
        app = image / "OpenLife.app" / "Contents"
        app.mkdir(parents=True)
        (app / "MacOS").mkdir()
        (app / "Resources").mkdir()
        shutil.copy(SHELL / "icons/icon.icns", app / "Resources")
        shutil.copy(launcher, app / "MacOS/OpenLife")
        run(
            "swiftc",
            "-O",
            "-target",
            "arm64-apple-macos13.0",
            "desktop/OpenLifeLock.swift",
            "-o",
            app / "MacOS/OpenLifeLock",
        )
        run(
            "swiftc",
            "-O",
            "-parse-as-library",
            "-target",
            "arm64-apple-macos13.0",
            "desktop/OpenLifeAudio.swift",
            "-o",
            app / "MacOS/OpenLifeAudio",
        )
        shutil.move(folder, app / "MacOS/server")
        (app / "Info.plist").write_bytes(
            plistlib.dumps(
                {
                    "CFBundleName": "OpenLife",
                    "CFBundleIdentifier": "ru.neshtat.openlife",
                    "CFBundleExecutable": "OpenLife",
                    "CFBundlePackageType": "APPL",
                    "CFBundleShortVersionString": VERSION.split("-")[0],
                    "CFBundleVersion": "1",
                    "CFBundleIconFile": "icon.icns",
                    "NSMicrophoneUsageDescription": "OpenLife использует микрофон для записи разговоров",
                    "NSAudioCaptureUsageDescription": "Для записи звука приложений вместе с микрофоном",
                    "NSScreenCaptureUsageDescription": "Для записи системного звука без сохранения изображения",
                }
            )
        )
        (image / "Applications").symlink_to("/Applications")
        smoke(app / "MacOS/server/OpenLife")
        run(app / "MacOS/OpenLife", "--smoke-window", timeout=180)
        result = out / "OpenLife-preview-macOS-arm64.dmg"
        run(
            "hdiutil", "create", "-ov", "-srcfolder", image, "-volname", "OpenLife", "-format", "UDZO", result
        )
    else:
        stage = work / "desktop"
        stage.mkdir()
        shutil.move(folder, stage / "server")
        folder = stage
        shutil.copy(launcher, folder / f"OpenLife{ext}")
    if os.name == "nt":
        result = out / "OpenLife-preview-Windows-x86_64.exe"
        # PostgreSQL drops administrator privileges. Exercise the program files under
        # the user's Programs directory rather than the build agent's private temp tree.
        with windows_stage() as stage:
            shutil.copytree(folder, stage)
            windows_read_access(stage)
            smoke(stage / "server/OpenLife.exe")
            run(stage / "OpenLife.exe", "--smoke-window", timeout=180)
        run(
            "iscc",
            f"/DSourceDir={folder}",
            f"/DAppVersion={VERSION}",
            f"/O{out}",
            f"/F{result.stem}",
            "scripts/native.iss",
        )
    elif sys.platform.startswith("linux"):
        smoke(folder / "server/OpenLife")
        runtime = work / "runtime"
        fetch(
            runtime,
            "https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64",
            RUNTIME_SHA,
        )
        (folder / "AppRun").symlink_to("OpenLife")
        shutil.copy("web/public/favicon.svg", folder / "openlife.svg")
        (folder / "openlife.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=OpenLife\nExec=OpenLife\nIcon=openlife\nCategories=Office;\n"
        )
        result = out / "OpenLife-preview-Linux-x86_64.AppImage"
        squash = work / "desktop.squashfs"
        run("mksquashfs", folder, squash, "-noappend", "-comp", "gzip", "-all-root")
        with result.open("wb") as target:
            for path in (runtime, squash):
                with path.open("rb") as src:
                    shutil.copyfileobj(src, target)
        result.chmod(0o755)
        if os.environ.get("CI"):
            run(
                "xvfb-run",
                "-a",
                "dbus-run-session",
                "--",
                result,
                "--appimage-extract-and-run",
                "--smoke-window",
                env={**os.environ, "WEBKIT_DISABLE_DMABUF_RENDERER": "1"},
                timeout=180,
            )
    if sys.platform == "darwin" or os.getenv("RUNNER_ENVIRONMENT") == "github-hosted":
        with tempfile.TemporaryDirectory(dir=work) as tmp:
            with installer_server(result, Path(tmp)) as binary:
                root = binary.parents[1] if os.name == "nt" else Path(tmp)
                verify_embedded_update(binary.parent / "_internal/desktop-update.json", VERSION, public, root)
    result.with_suffix(result.suffix + ".sha256").write_bytes(f"{digest(result)}  {result.name}\n".encode())
    print(result.name)


def build(*, output=None, entry=ROOT / "scripts/native_entry.py"):
    out = ROOT / "dist/native" if output is None else Path(output).resolve()
    if output is None and entry != ROOT / "scripts/native_entry.py":
        raise ValueError("Test entry requires an isolated output directory")
    parser = argparse.ArgumentParser()
    parser.add_argument("--weights", type=Path)
    parser.add_argument("--synthetic-speech", type=Path)
    args = parser.parse_args()
    if output is not None and (not args.weights or not args.weights.is_file()):
        parser.error("Isolated smoke builds require an existing local --weights archive")
    if args.weights:
        args.weights = args.weights.resolve()
    if args.synthetic_speech:
        args.synthetic_speech = args.synthetic_speech.resolve()
    public = build_key()
    if public and sys.platform != "darwin" and os.getenv("RUNNER_ENVIRONMENT") != "github-hosted":
        raise RuntimeError("Keyed Windows/Linux installers require verification on a GitHub-hosted runner")
    os.chdir(ROOT)
    run("cargo", "build", "--release", "--locked", "--manifest-path", SHELL / "Cargo.toml")
    if os.getenv("OPENLIFE_CHECK_UPGRADE") == "1":
        run(
            "cargo",
            "build",
            "--release",
            "--locked",
            "--manifest-path",
            SHELL / "Cargo.toml",
            "--example",
            "draft_upgrade",
        )
    out.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        run(
            sys.executable,
            "-m",
            "PyInstaller",
            "--onedir",
            "--noupx",
            "--name",
            "OpenLife",
            "--distpath",
            work / "dist",
            "--workpath",
            work / "build",
            "--specpath",
            work,
            "--paths",
            ROOT,
            "--log-level",
            "WARN",
            "--collect-all",
            "sherpa_onnx",
            "--hidden-import",
            "openlife.free_models",
            "--hidden-import",
            "sqlalchemy.dialects.postgresql.psycopg",
            "--hidden-import",
            "psycopg_binary",
            "--hidden-import",
            "uvicorn.loops.asyncio",
            "--hidden-import",
            "uvicorn.protocols.http.h11_impl",
            "--hidden-import",
            "uvicorn.lifespan.on",
            "--exclude-module",
            "onnxruntime",
            "--exclude-module",
            "pytest",
            "--exclude-module",
            "pgserver",
            entry,
        )
        folder = work / "dist/OpenLife"
        runtime = folder / "_internal"
        (runtime / "desktop-update.json").write_text(json.dumps({"version": VERSION, "key": public}))
        pg = Path(pgserver.__file__).parent
        for source in (pg / "pginstall", pg / ".dylibs", pg.parent / "pgserver.libs"):
            if source.is_dir():
                shutil.copytree(source, runtime / source.relative_to(pg.parent), symlinks=True)
        shutil.copytree("web/dist", runtime / "web/dist")
        shutil.copytree(
            "migrations", runtime / "migrations", ignore=shutil.ignore_patterns("__pycache__", "*.pyc")
        )
        model_files(args.weights or work / "tiny.tar.bz2", runtime / "whisper", offline=output is not None)
        run(sys.executable, "scripts/free-v1-notices.py", folder / "notices")
        for name in ("LICENSE", "THIRD_PARTY_NOTICES.md", "NATIVE.md"):
            shutil.copy(name, folder)
        speech = ["--synthetic-speech", args.synthetic_speech] if args.synthetic_speech else []
        package(work, folder, out, speech, public)


if __name__ == "__main__":
    build()
