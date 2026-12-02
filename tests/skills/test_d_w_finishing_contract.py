"""d-w's Afterward section: a forced worktree removal waits for the listed loss and the developer's word."""
from __future__ import annotations

import re

from conftest import PLUGIN_ROOT

SKILL = PLUGIN_ROOT / "skills" / "d-w" / "SKILL.md"


def _afterward() -> str:
    """The ``## Afterward`` section of the d-w skill, one-line-joined."""
    body = SKILL.read_text(encoding="utf-8").split("## Afterward\n", 1)[1]
    return " ".join(body.split("\n## ", 1)[0].split())


def test_a_forced_removal_lists_what_it_destroys_first() -> None:
    text = _afterward()
    force = text.index("runs `--force` only after")
    assert text.index("status --porcelain -uall") < force
    assert text.index("log <base sha>..HEAD") < force


def test_a_forced_removal_waits_for_the_developer_to_confirm() -> None:
    assert re.search(r"--force[^.]*only after[^.]*developer confirms", _afterward())


def test_discarded_work_is_no_longer_a_bare_force_case() -> None:
    text = _afterward()
    assert "whose work is discarded or that holds nothing to move" not in text
    for sentence in text.split(". "):
        if "--force" in sentence and "discard" in sentence:
            assert "developer confirms" in sentence, sentence


def test_the_developers_suite_run_on_the_target_is_the_one_that_counts() -> None:
    text = _afterward()
    assert re.search(r"suite[^.]*target", text)
    assert "do not stand in for it" in text
