"""Unit tests of the lane brief ``harness_lib.parallel_lanes.render_brief`` writes: its context and report.

A lane brief carries the background the plan gives the lane (the plan's optional ``context`` string) under a
``## Context`` heading, and every brief ends with a ``## Report`` section stating what the lane returns.
"""
from __future__ import annotations

from typing import List

from harness_lib import parallel_lanes as pl

CONTEXT = "The tokenizer moved to src/tokens/ last week; the parser still imports the old path."


def lanes(kind: str = "research", **extra: object) -> List[pl.Lane]:
    tools = ["Read", "Grep"] if kind != pl.IMPLEMENT else ["Read", "Edit", "Bash(git commit *)"]
    raw = {"id": "a", "kind": kind, "model": "haiku", "tools": tools, "files": ["src/"], **extra}
    return pl.plan_lanes({"target": "feat-x", "lanes": [raw]})[1]


def section(text: str, heading: str) -> str:
    """The body under ``## <heading>`` up to the next ``## `` heading; empty when the heading is absent."""
    _, found, body = text.partition(f"## {heading}\n")
    return body.split("\n## ", 1)[0] if found else ""


def test_brief_carries_the_lane_context_under_its_own_heading() -> None:
    text = pl.render_brief(lanes(context=CONTEXT)[0], "/work")
    assert section(text, "Context").strip() == CONTEXT


def test_context_survives_the_run_state_round_trip() -> None:
    _, back = pl.load_state(pl.dump_state("feat-x", lanes(context=CONTEXT)))
    assert back[0].context == CONTEXT


def test_brief_without_context_has_no_context_heading() -> None:
    assert "## Context" not in pl.render_brief(lanes()[0], "/work")


def test_read_only_brief_states_what_the_lane_reports() -> None:
    report = section(pl.render_brief(lanes()[0], "/work"), "Report")
    assert "path:line" in report


def test_implement_brief_states_what_the_lane_reports() -> None:
    report = section(pl.render_brief(lanes(kind=pl.IMPLEMENT)[0], "/work"), "Report")
    assert "commit" in report and "tests" in report
