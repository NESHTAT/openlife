from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from openlife import desktop_lock as lock
from openlife.models import Login


def test_system_lock_survives_one_unwritable_marker(tmp_path, monkeypatch):
    guard = lock.DesktopLock(tmp_path)
    first, second = Login(token_hash="a" * 64), Login(token_hash="b" * 64)
    state = guard.state(first)
    guard.state(second)

    def unavailable():
        raise OSError("no space")

    with monkeypatch.context() as patch:
        patch.setattr(state, "persist", unavailable)
        guard.lock_all()
        assert guard.status(first)["locked"]
        assert guard.status(second)["locked"]
        assert lock.DesktopLock(tmp_path).status(first)["locked"]
        assert lock.DesktopLock(tmp_path).status(second)["locked"]
    assert guard.status(first)["locked"]
    assert not state.pending_lock
    assert lock.DesktopLock(tmp_path).status(first)["locked"]


def test_read_only_storage_reports_failure_and_retries(tmp_path, monkeypatch):
    guard = lock.DesktopLock(tmp_path)
    login = Login(token_hash="a" * 64)
    state = guard.state(login)

    def denied(*args, **kwargs):
        raise PermissionError

    with monkeypatch.context() as patch:
        patch.setattr(state, "persist", denied)
        patch.setattr(type(state.file), "touch", denied)
        with pytest.raises(HTTPException) as error:
            guard.status(login, "lock")
        assert error.value.status_code == 503
        assert guard.status(login, "activity")["locked"] and state.pending_lock
    assert guard.status(login)["locked"]
    assert lock.DesktopLock(tmp_path).status(login)["locked"]


def test_fallback_does_not_overwrite_existing_options(tmp_path, monkeypatch):
    guard = lock.DesktopLock(tmp_path)
    login = Login(token_hash="a" * 64)
    state = guard.state(login)
    state.minutes = 15
    state.persist()
    before = state.file.read_bytes()

    def denied():
        raise PermissionError

    monkeypatch.setattr(state, "persist", denied)
    guard.lock_all()
    assert state.file.read_bytes() == before
    assert lock.DesktopLock(tmp_path).status(login)["minutes"] == 15


def test_failed_settings_write_locks_and_retries(tmp_path, monkeypatch):
    guard = lock.DesktopLock(tmp_path)
    login = Login(token_hash="a" * 64)
    session = SimpleNamespace(get=lambda *_: SimpleNamespace(email="demo"))
    monkeypatch.setattr(lock, "verify", lambda *_: None)
    state = guard.state(login)

    def unavailable():
        raise OSError("no space")

    with monkeypatch.context() as patch:
        patch.setattr(state, "persist", unavailable)
        with pytest.raises(HTTPException) as error:
            guard.authorize(login, session, lock.Options(password="synthetic", minutes=5, biometric=False))
        assert error.value.status_code == 503
        assert state.locked and state.pending_lock
        assert lock.DesktopLock(tmp_path).status(login)["locked"]
    assert guard.status(login)["locked"]
    assert lock.DesktopLock(tmp_path).status(login)["minutes"] == 5


def test_idle_lock_is_not_reset_by_reads_or_late_activity(tmp_path, monkeypatch):
    clock = [100]
    monkeypatch.setattr(lock, "time", SimpleNamespace(monotonic=lambda: clock[0]))
    guard = lock.DesktopLock(tmp_path)
    first, other = Login(token_hash="a" * 64), Login(token_hash="b" * 64)
    guard.status(first, "activity")
    guard.state(first).minutes = 1
    clock[0] += 59
    assert not guard.status(first)["locked"]
    clock[0] += 2
    assert guard.status(first, "activity")["locked"]
    assert not guard.status(other)["locked"]
    assert lock.DesktopLock(tmp_path).status(first)["locked"]
    guard.lock_all()
    assert guard.status(other)["locked"]


def test_touch_id_rejects_changed_enrollment_and_stale_approval(tmp_path, monkeypatch):
    login = Login(token_hash="c" * 64)
    guard = lock.DesktopLock(tmp_path)
    guard.state(login).enrollment = "initial"
    guard.status(login, "lock")
    monkeypatch.setattr(lock, "touch_id", lambda _: "changed")
    with pytest.raises(HTTPException) as changed:
        guard.authorize(login, None, lock.Unlock())
    assert changed.value.status_code == 403

    def relock(_):
        guard.lock_all()
        return "initial"

    monkeypatch.setattr(lock, "touch_id", relock)
    with pytest.raises(HTTPException) as stale:
        guard.authorize(login, None, lock.Unlock())
    assert stale.value.status_code == 409
    assert guard.status(login)["locked"]
    monkeypatch.setattr(lock, "touch_id", lambda _: "initial")
    assert not guard.authorize(login, None, lock.Unlock())["locked"]


def test_password_cooldown_does_not_unlock_or_change_options(tmp_path, monkeypatch):
    clock = [100]
    monkeypatch.setattr(lock, "time", SimpleNamespace(monotonic=lambda: clock[0]))
    login = Login(token_hash="d" * 64)
    session = SimpleNamespace(get=lambda *_: SimpleNamespace(email="demo"))
    guard = lock.DesktopLock(tmp_path)

    def verify(_, email, password):
        assert email == "demo"
        if password != "synthetic-valid":
            raise HTTPException(401, "invalid_credentials")

    monkeypatch.setattr(lock, "verify", verify)
    guard.status(login, "lock")
    for _ in range(5):
        with pytest.raises(HTTPException) as denied:
            guard.authorize(login, session, lock.Unlock(password="wrong"))
        assert denied.value.status_code == 401
    valid = lock.Unlock(password="synthetic-valid")
    with pytest.raises(HTTPException) as limited:
        guard.authorize(login, session, valid)
    assert limited.value.status_code == 429
    assert guard.status(login)["locked"]
    clock[0] += 31
    assert not guard.authorize(login, session, valid)["locked"]
    assert not lock.DesktopLock(tmp_path).status(login)["locked"]
