import pytest

from openlife.decision_intent import history_intent


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        ("Что решили в итоге?", ("outcome", "")),
        ("Что в итоге решили по выставке?", ("outcome", "выставке")),
        ("Чем закончилось обсуждение?", ("outcome", "")),
        ("Почему изменились планы?", ("reason", "")),
        ("Почему перенесли выставку?", ("reason", "выставку")),
        ("Из‑за чего отменили запуск?", ("reason", "запуск")),
        ("  ПОЧЕМУ   планы изменились ?  ", ("reason", "")),
    ],
)
def test_history_intent(query, expected):
    assert history_intent(query) == expected


@pytest.mark.parametrize(
    "query",
    [
        "Почему?",
        "Почему выставка важна?",
        "Когда перенесли выставку?",
        "Что решили по выставке?",
        "Что в итоге не решили?",
        "Почему не перенесли выставку?",
        "Почему перенесли не выставку, а запуск?",
        "Что решили бы в итоге?",
        "Почему отменили бы запуск?",
        "Почему перенесли выставку, если это возможно?",
        "Почему перенесли выставку и когда?",
        "Почему перенесли выставку? Что дальше?",
    ],
)
def test_other_questions(query):
    assert history_intent(query) is None


def test_suggested_links_need_consistent_subject_and_project():
    from openlife.chat import consistent_history

    group = {"kind": "projects", "name": "Парк"}

    def check(*texts, ambiguous=()):
        path = [{"text": text, "recording_id": i} for i, text in enumerate(texts)]
        return consistent_history(path, group, ambiguous)

    budget = "Решили провести презентацию бюджета."
    assert not check(budget, "Перенесли презентацию макета из-за болезни.")
    assert not check(budget, "Презентацию перенесли.", "Презентацию макета отменили.")
    assert not check(budget, "Аудит перенесли из-за бюджета.")
    assert not check(budget, "Презентацию перенесли.", ambiguous={1})
    assert check(budget, "Проект «Парк»: презентацию перенесли.", ambiguous={1})
