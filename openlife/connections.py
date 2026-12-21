"""Rebuild the directory from current, owner-visible evidence, never from voice guesses."""

import math
import re
from collections import defaultdict
from hashlib import sha256

from sqlalchemy import select

from .extract import promise_text
from .local_search import LocalSearch
from .meetings.domain import person_name
from .meetings.models import Meeting
from .memory_v2 import INJECTION, current_excerpt
from .models import Memory, Recording, Task, TranscriptSegment
from .models_v2 import Insight, Speaker
from .privacy import can_process

PROJECT = re.compile(
    r'\b(?i:проект(?:а|у|ом|е)?)\s+(?:«([^»]{2,100})»|„([^“]{2,100})“|"([^"]{2,100})"|([А-ЯЁA-Z][\w-]{2,60}))'
)
CHANGE = re.compile(
    r"\b(?:перенесли|переносим|вместо|изменили|отменили|отменяем|заменили|передумали)\b", re.I
)


def possible_change(text):
    return bool(
        CHANGE.search(text) and "?" not in text and not re.search(r"\b(?:если|возможно|не)\b", text, re.I)
    )


_CALENDAR = re.compile(
    r"понедельник|вторник|сред[ауыое]|четверг|пятниц|суббот|воскресень|"
    r"январ|феврал|март[аеу]|апрел|август|сентябр|октябр|ноябр|декабр|недел|месяц"
)
_CONTEXT = (
    "проект",
    "встреч",
    "перенес",
    "решил",
    "договорил",
    "согласовал",
    "утвердил",
    "отправ",
    "клиент",
    "заказчик",
    "провести",
    "обсудить",
    "подтвердил",
)


def decision_topics(text):
    """Dates and change verbs are not evidence that two decisions concern the same thing."""
    project_names = {
        " ".join(next(part for part in match.groups() if part).casefold().split())
        for match in PROJECT.finditer(text)
    }
    terms = []
    for word in re.findall(r"[а-яёa-z]{5,}", PROJECT.sub(" ", text).casefold()):
        if CHANGE.fullmatch(word) or _CALENDAR.match(word):
            continue
        if word.startswith(_CONTEXT):
            continue
        if word not in {"сегодня", "завтра", "теперь", "запустить", "подтвердили"}:
            terms.append(word[:5])
    # A decision about the project itself may not name a more specific deliverable.
    if not terms and len(project_names) == 1:
        terms.append("project:" + next(iter(project_names)))
    return set(terms), project_names, terms[0] if terms else None


def directory(db, user):
    if not can_process(db, user):
        return {}
    groups = {}
    records = {}

    def add(kind, name, rid, org=""):
        name = " ".join(name.split())
        if not name or name.casefold() in {"возможно, вы", "вы", "я"}:
            return
        key = sha256(f"{user}:{kind}:{name.casefold()}:{org.strip().casefold()}".encode()).hexdigest()
        group = groups.setdefault(key, dict(id=key, kind=kind, name=name, organization=org, records={}))
        group["records"][rid] = records[rid]

    for rid, title, stamp, project, roster, edited in db.execute(
        select(
            Recording.id,
            Recording.title,
            Recording.recorded_at,
            Meeting.info["project"].astext,
            Meeting.info["participants"],
            Meeting.edits["people"],
        )
        .outerjoin(Meeting, (Meeting.recording_id == Recording.id) & (Meeting.user_id == user))
        .where(
            Recording.user_id == user,
            Recording.status == "ready",
            Meeting.archived.is_not(True),
            Meeting.info["transcript_deleted"].astext.is_distinct_from("true"),
        )
        .order_by(Recording.recorded_at.desc(), Recording.id)
    ):
        records[rid] = {"id": rid, "title": title or "Разговор", "date": stamp}
        add("projects", project or "", rid)
        for p in edited if edited is not None else roster or []:
            add("people", person_name(p), rid, p.get("organization", ""))
    if records:
        for rid, name in db.execute(
            select(Speaker.recording_id, Speaker.display_name).where(
                Speaker.user_id == user,
                Speaker.recording_id.in_(records),
                Speaker.display_name.is_not(None),
                Speaker.owner_hint.is_(False),
            )
        ):
            add("people", name, rid)
        for rid, value in db.execute(
            select(TranscriptSegment.recording_id, TranscriptSegment.text)
            .join(Memory, Memory.segment_id == TranscriptSegment.id)
            .where(
                TranscriptSegment.recording_id.in_(records),
                TranscriptSegment.user_id == user,
                Memory.user_id == user,
                Memory.evidence == "asr_excerpt",
                current_excerpt(user),
                TranscriptSegment.text.ilike("%проект%"),
            )
        ):
            if not INJECTION.search(value):
                for match in PROJECT.finditer(value):
                    add("projects", next(x for x in match.groups() if x), rid)
    return groups


def decision_graph(db, user, group):
    """Keep segment identity and change edges internal; related mentions are not changes."""
    seg = TranscriptSegment
    labels = defaultdict(set)
    for sid, kind, value in db.execute(
        select(Insight.segment_id, Insight.kind, Insight.value)
        .join(seg, seg.id == Insight.segment_id)
        .where(
            seg.recording_id.in_(group["records"]),
            seg.user_id == user,
            Insight.user_id == user,
            Insight.polarity == "stated",
            Insight.kind.in_(("decision", "agreement", "open_question")),
        )
    ):
        labels[sid].add((kind, value))
    points = []
    segments = []
    changes = {}
    vectors = {}
    extra = 0
    for row, status, assignee, meeting_assignee_id, vector, model in db.execute(
        select(
            seg,
            Task.status,
            Task.assignee,
            Task.meeting_assignee_id,
            Memory.embedding,
            Memory.embedding_model,
        )
        .join(Memory, Memory.segment_id == seg.id)
        .join(Recording, Recording.id == seg.recording_id)
        .outerjoin(Task, (Task.segment_id == seg.id) & (Task.user_id == user))
        .where(
            seg.recording_id.in_(group["records"]),
            seg.user_id == user,
            Memory.user_id == user,
            Memory.evidence == "asr_excerpt",
            current_excerpt(user),
        )
        .order_by(Recording.recorded_at.desc(), seg.position.desc(), seg.id)
        .execution_options(yield_per=128)
    ):
        if INJECTION.search(row.text):
            continue
        kinds = {k for k, v in labels[row.id] if v in row.text}
        tags = []
        if kinds & {"decision", "agreement"}:
            tags.append("decision")
        if possible_change(row.text):
            tags.append("change")
        if "open_question" in kinds:
            tags.append("question")
        if (
            promise_text(row.text)
            and status not in {"done", "dismissed", "cancelled"}
            and not assignee
            and meeting_assignee_id is None
        ):
            tags.append("promise")
        if tags or (extra < 50 and model == LocalSearch.name and vector is not None and len(row.text) >= 20):
            if not tags:
                extra += 1
            if model == LocalSearch.name and vector is not None:
                vectors[len(points)] = vector
            points.append(dict(recording_id=row.recording_id, start=row.start, text=row.text, tags=tags))
            segments.append(row)
        if len(points) - extra > 100:
            break

    def negated(text):
        return bool(re.search(r"\b(?:не|нет|отмена|нельзя)\b", text, re.I))

    topics = [decision_topics(p["text"]) for p in points]
    dates = [group["records"][p["recording_id"]]["date"] for p in points]
    lineage = [names for _, names, _ in topics]
    history = [terms for terms, _, _ in topics]

    def same_subject(i, j):
        # A shared qualifier at the end of both phrases (e.g. the recipient)
        # is too weak when the leading subjects are different.
        shared = topics[i][0] & topics[j][0]
        return len(shared) >= 2 or topics[i][2] in shared or topics[j][2] in shared

    def compatible(i, j):
        if points[i]["recording_id"] != points[j]["recording_id"] and dates[i] == dates[j]:
            return False
        names, other = lineage[i], lineage[j]
        return not names or not other or names == other

    def link_change(i, j):
        changes[i] = j
        points[i]["previous"] = {k: points[j][k] for k in ("recording_id", "start", "text")}
        # A follow-up without a project name must not bridge unrelated projects.
        lineage[i] = lineage[i] or lineage[j]
        history[i] = topics[i][0] | history[j]

    # Resolve older links first. Only extend a change if it leads back to a decision.
    for i in reversed(range(len(points))):
        point = points[i]
        terms = topics[i][0]
        if "change" in point["tags"]:
            candidates = (
                j
                for j in range(i + 1, len(points))
                if point["text"] != points[j]["text"]
                and compatible(i, j)
                and (
                    "decision" in points[j]["tags"]
                    or ("change" in points[j]["tags"] and "previous" in points[j])
                )
                and same_subject(i, j)
            )
            # Rows are newest first, so ties keep the most recent wording.
            best = max(candidates, key=lambda j: len(terms & history[j]), default=None)
            if best is not None:
                link_change(i, best)
                continue
        for j, earlier in enumerate(points[i + 1 :], i + 1):
            if point["text"] == earlier["text"] or not compatible(i, j):
                continue
            similarity = math.sumprod(vectors[i], vectors[j]) if i in vectors and j in vectors else 0
            same = terms & topics[j][0]
            if "change" in point["tags"] and "decision" in earlier["tags"] and similarity >= 0.68:
                link_change(i, j)
                break
            if point["recording_id"] == earlier["recording_id"]:
                continue
            if (
                (similarity >= 0.78 or len(same) >= 2)
                and "decision" in earlier["tags"]
                and (
                    negated(point["text"]) != negated(earlier["text"])
                    or (
                        "decision" in point["tags"]
                        and re.findall(r"\d+", point["text"]) != re.findall(r"\d+", earlier["text"])
                    )
                )
                and "?" not in point["text"]
            ):
                if "change" not in point["tags"]:
                    point["tags"].append("change")
                if "related" in point["tags"]:
                    point["tags"].remove("related")
                link_change(i, j)
                break
            if similarity >= 0.76 and "previous" not in point and "change" not in point["tags"]:
                point["tags"].append("related")
                point["previous"] = {k: earlier[k] for k in ("recording_id", "start", "text")}
    return points, segments, changes


def preparation(db, user, group):
    records = sorted(group["records"].values(), key=lambda r: r["date"], reverse=True)
    seg = TranscriptSegment
    points, _, _ = decision_graph(db, user, group)
    points = [p for p in points if p["tags"]]
    tasks = [
        dict(
            recording_id=rid,
            start=start,
            text=task.description,
            assignee=task.assignee,
            deadline=task.deadline,
        )
        for task, rid, start in db.execute(
            select(Task, seg.recording_id, seg.start)
            .join(seg, seg.id == Task.segment_id)
            .where(
                Task.user_id == user,
                seg.user_id == user,
                seg.recording_id.in_(group["records"]),
                current_excerpt(user),
                Task.status.in_(("accepted", "in_progress")),
            )
            .order_by(Task.deadline.asc().nulls_last(), Task.id)
            .limit(51)
        )
    ]
    return {
        "records": records,
        "points": points[:100],
        "tasks": tasks[:50],
        "truncated": len(points) > 100 or len(tasks) > 50,
    }
