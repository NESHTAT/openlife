import json
from uuid import uuid4

import pytest

from openlife.chat import SemanticSource, relevant, verify
from openlife.llm import ProviderError
from openlife.memory_v2 import terms
from openlife.schemas import Source


def test_late_topic_in_confirmed_quote():
    intro = (
        "Сначала обсудили макеты приложения, замечания дизайнеров, результаты проверки "
        "регистрации новых пользователей, изменения личного кабинета, настройки уведомлений, "
        "оформление карточек встреч, архив документов, экспорт таблиц и отчётов. "
    )
    assert len(terms(intro)) == 20
    query = "Когда релиз?"
    quote = intro + "Запуск намечен на пятницу."
    assert not relevant(query, intro)
    assert relevant(query, quote)
    assert len(terms(quote)) == 20  # SQL query expansion stays bounded.
    source = Source(recording_id=uuid4(), segment_id=uuid4(), start=12, end=39, quote=quote)
    raw = json.dumps({"items": [{"id": 1, "quote": quote}]})
    [claim] = verify(raw, [source], query)
    assert claim.source == source and claim.text == quote
    assert not verify(json.dumps({"items": [{"id": 2, "quote": quote}]}), [source], query)
    assert not verify(json.dumps({"items": [{"id": 1, "quote": quote + " В мае."}]}), [source], query)


def test_semantic_citation_must_include_final_correction():
    first = "Релиз в пятницу."
    quote = first + " Нет, переносим на понедельник."
    source = SemanticSource(recording_id=uuid4(), segment_id=uuid4(), start=1, end=3, quote=quote)
    assert not verify(json.dumps({"items": [{"id": 1, "quote": first}]}), [source], "Когда релиз?")
    assert verify(json.dumps({"items": [{"id": 1, "quote": quote}]}), [source], "Когда релиз?")


@pytest.mark.parametrize("size", [900, 901, 1200, 1201])
def test_model_quote_limit_matches_payload(size):
    quote = "Релиз " + "а" * (size - 6)
    source = Source(recording_id=uuid4(), segment_id=uuid4(), start=0, end=60, quote=quote)
    raw = json.dumps({"items": [{"id": 1, "quote": quote}]})
    if size > 1200:
        with pytest.raises(ProviderError):
            verify(raw, [source], "Когда релиз?")
    else:
        assert verify(raw, [source], "Когда релиз?")
