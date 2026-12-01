"""Numbered steps in a task's action on the HTML PIP: one list item per step.

An action whose text numbers its steps inline, ``(1) ... (2) ...`` or ``1. ... 2. ...``, draws the text before
the first step as the ``action`` paragraph and each step as an item of an ``<ol class="steps">``; the text
after the last marker stays with the last step. A marker counts only at the start of the text or after
whitespace, and only when the markers run 1, 2, 3 ... in order, at least two of them; anything else is drawn
as the one paragraph it was. A dotted marker also needs the text start, a line start or a clause end
(``:;.!?``) before it, an earlier citation of a marker stays in the text, and blank steps are dropped.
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


def test_an_earlier_citation_of_the_first_marker_stays_in_the_lead() -> None:
    text = section("See note (1) above. Steps: (1) read (2) write")
    assert '<p class="action">See note (1) above. Steps:</p>' in text
    assert '<ol class="steps"><li>read</li><li>write</li></ol>' in text


def test_a_broken_run_keeps_the_steps_before_the_break() -> None:
    text = section("(1) a (2) b (4) c")
    assert '<p class="action">' not in text
    assert '<ol class="steps"><li>a</li><li>b (4) c</li></ol>' in text


def test_a_marker_after_a_newline_is_a_step() -> None:
    text = section("Steps:\n(1) read\n(2) write")
    assert '<p class="action">Steps:</p>' in text
    assert '<ol class="steps"><li>read</li><li>write</li></ol>' in text


def test_dotted_markers_are_tried_when_parenthesized_ones_do_not_run() -> None:
    text = section("(1) only. Then: 1. a; 2. b")
    assert '<p class="action">(1) only. Then:</p>' in text
    assert '<ol class="steps"><li>a;</li><li>b</li></ol>' in text


def test_sentences_ending_on_numbers_stay_one_paragraph() -> None:
    for action in ("Raise the retry limit from 1. Keep the floor at 2. Run the suite.",
                   "Return exit code 1. On a refusal exit 2. Log it.",
                   "Phase 1. Add X. Phase 2. Add Y."):
        assert f'<p class="action">{action}</p>' in section(action) and "<ol" not in section(action)


def test_dotted_markers_at_line_starts_are_steps() -> None:
    text = section("Steps\n1. read the file.\n2. write the test.")
    assert '<p class="action">Steps</p>' in text
    assert '<ol class="steps"><li>read the file.</li><li>write the test.</li></ol>' in text


def test_adjacent_markers_leave_no_empty_step() -> None:
    text = section("(1) (2) text")
    assert '<p class="action">(1) (2) text</p>' in text and "<li></li>" not in text
