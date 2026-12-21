"""Recognize explicit Russian questions about past decisions."""

import re

_EXCLUDED = re.compile(
    r"\b(?:не|ни|нет|ничего|никогда|если|бы|б|ли|когда|вдруг|может|возможно|"
    r"гипотетически|допустим|предположим|якобы)\b"
)
_OUTCOME = re.compile(
    r"(?:что (?:решили в итоге|в итоге решили)|чем закончилось обсуждение)"
    r"(?: (?:по|о|об|насчет|на|с) (.+))?"
)
_REASON = re.compile(
    r"(?:почему|из-за чего) "
    r"(?:(?:изменились|поменялись) планы|планы (?:изменились|поменялись)|"
    r"(?:изменили|поменяли) планы|перенесли|отменили)(?: (.+))?"
)


def history_intent(query: str) -> tuple[str, str] | None:
    text = " ".join(query.casefold().replace("ё", "е").split()).rstrip(" ?!.")
    text = text.removeprefix("а ").replace("‑", "-").replace("из за чего", "из-за чего")
    if _EXCLUDED.search(text) or re.search(r"[?!.;]", text):
        return None
    for kind, pattern in (("outcome", _OUTCOME), ("reason", _REASON)):
        if match := pattern.fullmatch(text):
            return kind, match[1] or ""
    return None
