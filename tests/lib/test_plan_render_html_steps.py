"""Numbered steps in a task's action on the HTML PIP: one list item per step.

An action whose text numbers its steps inline, ``(1) ... (2) ...`` or ``1. ... 2. ...``, draws the text before
the first step as the ``action`` paragraph and each step as an item of an ``<ol class="steps">``; the text
after the last marker stays with the last step. A marker counts only at the start of the text or after
whitespace, and only when the markers run 1, 2, 3 ... in order, at least two of them; anything else is drawn
as the one paragraph it was.
"""
from __future__ import annotations

from typing import Any, Dict

from harness_lib import plan_render_html as prh
from harness_lib.plan_models import ActionPlan

WALK_ROOTS = ()
NAME = "0001_Add_operators_ActionPlan.json"
FROZEN = {"commit": "a" * 40, "tree": "b" * 40, "date": "2026-11-10", "digest": "d" * 64,
          "records": "receipts"}


def section(action: str) -> str:
    """The TASK-1 section of a page whose only item has ``action``."""
    raw: Dict[str, Any] = {
        "plan_id": "0001", "plan_created": "2026-11-10", "execution_model": "serial", "base_commit": "e" * 40,
        "frozen": FROZEN,
        "items": [{"id": "TASK-1", "title": "Add sub", "action": action, "status": "PENDING",
                   "evidence": "not started", "files": ["src/calc.py"]}],
    }
    text = prh.render_pip_html(ActionPlan.model_validate(raw), NAME)
    start = text.index('<section class="item" id="item-TASK-1"')
    return text[start:text.index("</section>", start)]


def test_parenthesized_steps_become_an_ordered_list_under_the_lead() -> None:
    text = section("Answers: (1) scriptPath works; (2) validate passes; (3) the agent resolves.")
    assert '<p class="action">Answers:</p>' in text
    assert ('<ol class="steps"><li>scriptPath works;</li><li>validate passes;</li>'
            "<li>the agent resolves.</li></ol>") in text


def test_dotted_steps_become_an_ordered_list_under_the_lead() -> None:
    text = section("Do this: 1. read the file. 2. write the test.")
    assert '<p class="action">Do this:</p>' in text
    assert '<ol class="steps"><li>read the file.</li><li>write the test.</li></ol>' in text


def test_an_action_that_opens_on_its_first_step_has_no_empty_lead() -> None:
    text = section("(1) read it (2) write it")
    assert '<p class="action"></p>' not in text
    assert '<ol class="steps"><li>read it</li><li>write it</li></ol>' in text


def test_step_text_is_escaped() -> None:
    text = section("Then: (1) keep <b> (2) drop a & b")
    assert "<li>keep &lt;b&gt;</li><li>drop a &amp; b</li>" in text


def test_a_lone_marker_stays_in_the_paragraph() -> None:
    text = section("Only one step: (1) do it.")
    assert '<p class="action">Only one step: (1) do it.</p>' in text and "<ol" not in text


def test_markers_out_of_order_stay_in_the_paragraph() -> None:
    text = section("Pick (2) before (3) here.")
    assert '<p class="action">Pick (2) before (3) here.</p>' in text and "<ol" not in text


def test_a_marker_inside_a_word_is_not_a_step() -> None:
    text = section("Compare f(1) with f(2) and v1. 2. later.")
    assert '<p class="action">Compare f(1) with f(2) and v1. 2. later.</p>' in text and "<ol" not in text
