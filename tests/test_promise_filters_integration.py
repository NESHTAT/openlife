import os
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from test_integration import account, consent

from openlife import api, api_product
from openlife.db import engine
from openlife.meetings.domain import default_workspace
from openlife.meetings.models import Meeting
from openlife.models import Memory, Recording, Task, Transcript, TranscriptSegment


@pytest.mark.integration
@pytest.mark.skipif(os.getenv("OPENLIFE_INTEGRATION") != "1", reason="requires isolated PostgreSQL")
def test_active_promises_follow_current_task_and_local_deadline(monkeypatch):
    client = TestClient(api.app)
    auth, _ = account(client)
    other, _ = account(client)
    consent(client, auth)
    consent(client, other)
    owner = UUID(client.get("/api/v1/settings/profile", headers=auth).json()["id"])
    now = datetime(2026, 3, 10, 21, 30, tzinfo=UTC)
    monkeypatch.setattr(api_product, "now", lambda: now)
    spoken = now - timedelta(days=7)
    rid = uuid4()
    ids = []
    with Session(engine()) as db, db.begin():
        record = Recording(
            id=rid,
            user_id=owner,
            request_key=rid.hex,
            sha256=rid.hex * 2,
            size_bytes=1,
            recorded_at=spoken,
            status="ready",
        )
        db.add(record)
        db.flush()
        db.add(default_workspace(record))
        db.add(Transcript(recording_id=rid, user_id=owner, language="ru", provider="fixture"))
        db.flush()
        for i, status in enumerate(
            (
                "accepted",
                "in_progress",
                "suggested",
                "done",
                "cancelled",
                "dismissed",
                "accepted",
                "accepted",
                "accepted",
                "accepted",
            )
        ):
            sid = uuid4()
            ids.append(sid)
            text = f"Я отправлю документ {i}"
            db.add(
                TranscriptSegment(
                    id=sid, user_id=owner, recording_id=rid, position=i, start=i, end=i + 1, text=text
                )
            )
            db.flush()
            db.add(
                Memory(
                    user_id=owner, segment_id=sid, summary=text, observed_at=spoken, embedding_model="fixture"
                )
            )
            db.add(
                Task(
                    user_id=owner,
                    segment_id=sid,
                    status=status,
                    description="Другая задача" if i == 6 else text,
                    deadline=None if i == 7 else now.date() + timedelta(days=int(i == 1)),
                    assignee="Исполнитель" if i == 8 else None,
                )
            )
        db.get_one(Meeting, rid).edits = {f"s:{ids[9]}": [{"text": "Исправленная реплика"}]}

    url = "/api/v2/memory/commitments"

    def positions(headers=auth, **params):
        response = client.get(url, headers=headers, params=params)
        assert response.status_code == 200
        return [item["start"] for item in response.json()["items"]]

    assert positions(active_only=True) == [0, 1, 7]
    assert positions(other, active_only=True) == []
    assert positions(active_only=True, due="undated") == [7]
    assert positions(active_only=True, due="today") == [0]
    assert positions(active_only=True, due="today", tz="Europe/Moscow") == [1]
    assert positions(due="overdue", tz="Europe/Moscow") == [0]
    assert positions(due="overdue") == []
    assert positions(due="today", since=now.isoformat()) == []
    ordinary = positions()
    assert 2 in ordinary and not {3, 4, 5, 6, 8, 9}.intersection(ordinary)
    with Session(engine()) as db, db.begin():
        db.query(Task).filter_by(segment_id=ids[6]).update({"deadline": None})
    assert positions(due="undated") == [7]
    assert positions(active_only=True, limit=1, offset=1) == [1]
    assert positions(active_only=True, since=spoken.isoformat()) == [0, 1, 7]
    assert positions(active_only=True, until=spoken.isoformat()) == []
    assert client.get(url, headers=auth, params={"active_only": "invalid"}).status_code == 422
    with Session(engine()) as db, db.begin():
        db.get_one(Meeting, rid).archived = True
    assert positions() == []
