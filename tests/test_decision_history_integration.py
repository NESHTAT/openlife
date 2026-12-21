import os
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from test_integration import account, consent

from openlife import api, pipeline
from openlife.config import settings
from openlife.db import engine
from openlife.meetings.domain import default_workspace
from openlife.meetings.models import Meeting
from openlife.models import Recording, Transcript, TranscriptSegment


@pytest.mark.integration
@pytest.mark.skipif(os.getenv("OPENLIFE_INTEGRATION") != "1", reason="requires isolated PostgreSQL")
def test_decision_history_uses_current_confirmed_sources(monkeypatch):
    client = TestClient(api.app)
    auth, _ = account(client)
    other, _ = account(client)
    consent(client, auth)
    consent(client, other)
    owner = UUID(client.get("/api/v1/settings/profile", headers=auth).json()["id"])
    monkeypatch.setattr(settings(), "embedding_model", "")
    lines = [
        "Проект «Галерея»: решили открыть выставку в понедельник.",
        "Выставку перенесли на среду.",
        "Решили отправить договор клиенту в пятницу.",
        "Открытие выставки перенесли на пятницу.",
        "Выставку перенесли на субботу.",
        "Проект «Парк»: выставку перенесли на воскресенье.",
        "Отправку оборудования клиенту перенесли на пятницу.",
        "Решили провести демонстрацию в четверг.",
        "Демонстрацию перенесли на субботу.",
        "Решили отправить договор партнёру.",
        "Презентацию партнёру перенесли на пятницу.",
    ]
    ids = []
    with Session(engine()) as db, db.begin():
        for i, text in enumerate(lines):
            rid, sid = uuid4(), uuid4()
            ids.append((rid, sid))
            record = Recording(
                id=rid,
                user_id=owner,
                request_key=rid.hex,
                sha256=rid.hex * 2,
                size_bytes=1,
                recorded_at=datetime(2026, 3, 1, tzinfo=UTC) + timedelta(days=7 if i == 8 else i),
                status="ready",
                title=f"Встреча {i}",
            )
            db.add(record)
            db.flush()
            workspace = default_workspace(record)
            workspace.info.update(project="Галерея")
            db.add(workspace)
            db.add(Transcript(recording_id=rid, user_id=owner, language="ru", provider="fixture"))
            db.flush()
            segment = TranscriptSegment(
                id=sid,
                user_id=owner,
                recording_id=rid,
                position=1 if i == 8 else 0,
                start=10 + i,
                end=20 + i,
                text=text,
            )
            db.add(segment)
            db.flush()
            if i != 4:
                pipeline.remember_segment(db, segment, record)

    root = "/api/v2/connections/projects"
    project = next(p for p in client.get(root, headers=auth).json() if p["name"] == "Галерея")
    url = root + "?key=" + project["id"]
    assert client.get(url, headers=other).status_code == 404

    def history():
        response = client.get(url, headers=auth)
        assert response.status_code == 200
        return response.json()["points"]

    points = history()
    assert lines[4] not in str(points)
    chain = {p["text"]: p["previous"] for p in points if "previous" in p}
    for i in (5, 6, 8, 10):
        assert lines[i] not in chain
    for i, j in [(3, 1), (1, 0)]:
        assert chain[lines[i]] == {"recording_id": str(ids[j][0]), "start": 10 + j, "text": lines[j]}

    with Session(engine()) as db, db.begin():
        rid, sid = ids[1]
        db.get_one(Meeting, rid).edits = {f"s:{sid}": [{"text": "Уточним позже"}]}
    points = history()
    assert lines[1] not in str(points)
    assert next(p for p in points if p["text"] == lines[3])["previous"]["text"] == lines[0]
    with Session(engine()) as db, db.begin():
        db.get_one(Meeting, ids[0][0]).archived = True
    assert not any("previous" in p for p in history())
