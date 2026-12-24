import asyncio
import errno
import hashlib
from types import SimpleNamespace
from uuid import uuid4

import pytest
from cryptography.exceptions import InvalidTag
from fastapi import HTTPException

from openlife import backup_archive as archive
from openlife.desktop_backup import FIELDS, Reader, encode, operation, unpack
from openlife.desktop_lock import DesktopLock
from openlife.models import Login


def test_stream_boundaries_and_authentication_before_read(tmp_path):
    password = "synthetic-only"
    audio = b"a" * (archive.BLOCK + 13)
    with (tmp_path / "sample").open("w+b") as out:
        archive.encrypt(out, password, [encode({"count": 1}), audio, encode("конец")])
        reader = Reader(archive.verify(out, password))
        assert reader.row() == {"count": 1}
        assert b"".join(reader.take(len(audio))) == audio
        assert reader.row() == "конец"
        reader.finish()
        out.seek(archive.BLOCK)
        byte = out.read(1)[0]
        out.seek(archive.BLOCK)
        out.write(bytes([byte ^ 1]))
        with pytest.raises(InvalidTag):
            archive.verify(out, password)


def test_no_space_before_or_during_backup(tmp_path, monkeypatch):
    monkeypatch.setattr(archive.shutil, "disk_usage", lambda _: SimpleNamespace(free=100))
    with pytest.raises(HTTPException) as early:
        archive.space(tmp_path, 200)
    assert early.value.status_code == 507
    with pytest.raises(HTTPException) as late, operation():
        raise OSError(errno.ENOSPC, "disk full")
    assert late.value.status_code == 507
    with operation():
        pass


@pytest.mark.parametrize("inspect_only", [True, False])
def test_lock_then_unlock_during_upload_invalidates_operation(tmp_path, monkeypatch, inspect_only):
    from openlife import desktop_backup as backup

    guard = DesktopLock(tmp_path)
    login = Login(token_hash="a" * 64)
    monkeypatch.setattr(backup, "settings", lambda: SimpleNamespace(desktop_dir=tmp_path))
    prefix = b'{"password":"synthetic-only"}\n'

    async def stream():
        yield prefix
        guard.lock_all()
        guard.state(login).locked = False
        yield b"data"

    request = SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(desktop_lock=guard)),
        headers={"content-length": str(len(prefix) + 4)},
        stream=stream,
    )
    with pytest.raises(HTTPException) as error:
        asyncio.run(backup.receive(request, login, inspect_only=inspect_only))
    assert error.value.status_code == 423
    assert not backup.busy.locked()
    assert list(tmp_path.iterdir()) == [tmp_path / "locks"]


@pytest.mark.parametrize("fault", ["none", "digest", "trailing", "size", "missing", "locked"])
def test_read_only_inspection_validates_audio_without_owner_keys(tmp_path, monkeypatch, fault):
    from openlife import audio_vault

    monkeypatch.setattr(audio_vault, "owner_key", lambda *a, **kw: pytest.fail("accessed key store"))
    counts = dict.fromkeys(FIELDS, 0)
    counts["recordings"] = 1
    data = b"synthetic"
    row = dict.fromkeys(FIELDS["recordings"].split())
    row.update(id=str(uuid4()), status="ready", size_bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
    if fault == "size":
        row["size_bytes"] = -1
    blocks = [
        encode({"counts": counts, "name": "", "protected": True}),
        encode(row),
        b"corrupted" if fault == "digest" else data,
        encode(None),
    ]
    if fault == "missing":
        blocks.pop()
    if fault == "trailing":
        blocks.append(b"extra")

    def access():
        if fault == "locked":
            raise HTTPException(423, "desktop_locked")

    with (tmp_path / "synthetic.openlife").open("w+b") as file:
        archive.encrypt(file, "synthetic-only", blocks)
        reader = Reader(archive.verify(file, "synthetic-only"))
        if fault == "none":
            assert unpack(reader, None, uuid4(), None, check_access=access) == counts
        else:
            with pytest.raises(HTTPException) as error, operation():
                unpack(reader, None, uuid4(), None, check_access=access)
            assert error.value.status_code == (423 if fault == "locked" else 422)
