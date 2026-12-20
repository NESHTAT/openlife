"""Read-only project overview for the selected local week."""

from collections import defaultdict
from datetime import timedelta

from sqlalchemy import select

from .connections import PROJECT, possible_change
from .day_points import MAX_TURNS, distinct_points, local_points
from .meetings.models import Meeting
from .memory_v2 import INJECTION, current_excerpt
from .models import Memory, Recording, TranscriptSegment
from .privacy import can_process


def weekly_projects(session, user, ids, points, monday, truncated):
    if not ids or not can_process(session, user):
        return []
    names = {}
    for rid, project in session.execute(
        select(Meeting.recording_id, Meeting.info["project"].astext)
        .join(Recording, Recording.id == Meeting.recording_id)
        .where(
            Meeting.user_id == user,
            Recording.user_id == user,
            Recording.status == "ready",
            Meeting.recording_id.in_(ids),
            Meeting.info["analysis"].astext == "true",
        )
    ):
        names[rid] = " ".join((project or "").split())
    if not names:
        return []

    # Explicit project names win. Never assign a multi-project meeting by guessing.
    candidates = defaultdict(dict)
    changes = []
    seg = TranscriptSegment
    excerpts = session.execute(
        select(seg.recording_id, seg.text, seg.start)
        .join(Memory, Memory.segment_id == seg.id)
        .where(
            Memory.user_id == user,
            Memory.evidence == "asr_excerpt",
            seg.user_id == user,
            seg.recording_id.in_(names),
            current_excerpt(user),
        )
        .order_by(seg.recording_id, seg.position.desc())
        .limit(MAX_TURNS + 1)
        .execution_options(yield_per=128)
    )
    for index, (rid, text, start) in enumerate(excerpts):
        if index == MAX_TURNS:
            # The last recording may have other project mentions beyond the limit.
            candidates.pop(rid, None)
            truncated = True
            break
        if INJECTION.search(text):
            continue
        if not names[rid]:
            for match in PROJECT.finditer(text):
                name = " ".join(next(part for part in match.groups() if part).split())
                if name:
                    candidates[rid][name.casefold()] = name
        if possible_change(text):
            changes.append(
                dict(recording_id=rid, start=start, kind="change", label=text[:600], status="stated")
            )
    groups = {}
    for rid in ids:
        name = names.get(rid)
        if not name and len(candidates.get(rid, {})) == 1:
            name = next(iter(candidates[rid].values()))
        if name:
            group = groups.setdefault(name.casefold(), {"name": name, "records": []})
            group["records"].append(rid)
    if not groups:
        return []

    sources = defaultdict(list)
    local, partial = local_points(session, user, [rid for g in groups.values() for rid in g["records"]])
    for item in [*changes, *points, *local]:
        if item["status"] != "suggested":
            sources[item["recording_id"]].append(item)

    result = []
    for group in groups.values():
        rows = [item for rid in group["records"] for item in sources[rid]]
        changed = {(p["recording_id"], p["start"]) for p in rows if p["kind"] == "change"}
        items = []
        for item in distinct_points(rows):
            kind = item["kind"]
            if kind == "decision" and (item["recording_id"], item["start"]) in changed:
                continue
            if kind == "task":
                due = item.get("deadline")
                if item["status"] == "done":
                    kind = "done"
                elif due and monday + timedelta(days=7) <= due < monday + timedelta(days=14):
                    kind = "next"
            items.append(
                dict(
                    kind=kind,
                    **{k: item.get(k) for k in ("recording_id", "start", "label", "assignee", "deadline")},
                )
            )
        if items:
            result.append(
                dict(
                    name=group["name"], count=len(group["records"]), items=items, partial=partial or truncated
                )
            )
    return result
