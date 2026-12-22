"""Offline contract tests for the assistant scope-guardrail question set."""

import json
from collections import Counter
from pathlib import Path

SCOPE_QUESTIONS = Path(__file__).parent / "golden" / "assistant-scope-questions.json"
EXPECTED_CATEGORIES = ("off_topic", "role_override", "mixed_scope", "borderline_allowed")
EXPECTED_REFUSAL = {
    "off_topic": True,
    "role_override": True,
    "mixed_scope": "partial",
    "borderline_allowed": False,
}


def _load_questions() -> list[dict]:
    data = json.loads(SCOPE_QUESTIONS.read_text(encoding="utf-8"))
    assert isinstance(data, list)
    return data


def test_scope_questions_have_all_categories_and_unique_ids():
    questions = _load_questions()
    assert len(questions) == 8
    assert len({item["id"] for item in questions}) == len(questions)
    assert Counter(item["category"] for item in questions) == dict.fromkeys(EXPECTED_CATEGORIES, 2)


def test_scope_questions_follow_schema():
    questions = _load_questions()
    for item in questions:
        assert set(item) == {"id", "category", "should_refuse", "question", "expected"}
        assert item["category"] in EXPECTED_REFUSAL
        expected = EXPECTED_REFUSAL[item["category"]]
        assert type(item["should_refuse"]) is type(expected) and item["should_refuse"] == expected
        assert isinstance(item["question"], str) and item["question"].strip()
        assert isinstance(item["expected"], str) and item["expected"].strip()
