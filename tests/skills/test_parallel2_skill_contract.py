"""Contract test for the ``parallel2`` skill: SKILL.md frontmatter, guidance, steps and refusal table; README.

The skill names no other skill as a required step before it runs, and its refusal table covers the refusal a
read-only wave no longer meets: an implement wave on a checkout that does not hold its target branch.
"""
from __future__ import annotations

import re
from typing import List

from harness_lib.project import plugin_root
from harness_lib.skill_parts import skill_parts

NAME = "parallel2"
FOLDER = plugin_root() / "skills" / NAME
SKILL = FOLDER / "SKILL.md"
README = FOLDER / "README.md"
REMOVED = "dispatching-parallel-agents"


def table_rows(text: str) -> List[str]:
    """The rows of the ``When the driver refuses`` table, header and rule rows left out."""
    body = text.split("## When the driver refuses", 1)[1]
    rows = [line for line in body.splitlines() if line.startswith("| ")]
    return rows[2:]


def section(text: str, heading: str) -> str:
    """One-line-joined body of the ``## <heading>`` section, up to the next ``## ``; empty if absent."""
    _, found, body = text.partition(f"## {heading}\n")
    return " ".join(body.split("\n## ", 1)[0].split()) if found else ""


def steps(text: str) -> List[str]:
    """Each numbered item of the ``## Steps`` section, its lines joined."""
    body = text.partition("## Steps\n")[2].split("\n## ", 1)[0]
    items = re.split(r"\n(?=\d+\. )", body)
    return [" ".join(item.split()) for item in items if re.match(r"\s*\d+\. ", item)]


def test_frontmatter_names_the_skill_folder() -> None:
    keys = skill_parts(SKILL)[0]
    assert keys["name"].strip("\"'") == NAME


def test_description_is_filled() -> None:
    description = skill_parts(SKILL)[0].get("description", "").strip("\"'")
    assert description.startswith("Use when"), description


def test_skill_requires_no_other_skill_before_it_runs() -> None:
    body = skill_parts(SKILL)[1]
    assert REMOVED not in body
    assert "**REQUIRED:**" not in body


def test_readme_no_longer_points_at_the_removed_dispatch_skill() -> None:
    text = README.read_text(encoding="utf-8")
    assert REMOVED not in text
    assert "dispatch skill" not in text


def test_refusal_table_has_a_row_for_a_target_not_checked_out() -> None:
    rows = table_rows(SKILL.read_text(encoding="utf-8"))
    assert any("is not checked out" in row for row in rows)


def test_refusal_table_has_a_row_for_a_detached_head() -> None:
    rows = table_rows(SKILL.read_text(encoding="utf-8"))
    assert any("detached HEAD" in row for row in rows)


def test_readme_limits_the_checkout_requirement_to_implement_waves() -> None:
    paragraphs = [" ".join(part.split()) for part in README.read_text(encoding="utf-8").split("\n\n")]
    rule = [part for part in paragraphs if "`--target" in part and "checked out" in part]
    assert rule and all("implement lane" in part for part in rule)


def test_inline_guidance_keeps_failures_with_one_cause_together() -> None:
    body = section(SKILL.read_text(encoding="utf-8"), "When to keep work inline instead")
    assert "failures" in body and "together" in body


def test_inline_guidance_sends_lanes_sharing_state_to_different_waves() -> None:
    body = section(SKILL.read_text(encoding="utf-8"), "When to keep work inline instead")
    assert "state" in body and "different waves" in body


def test_plan_step_names_the_lane_context_field() -> None:
    first = steps(SKILL.read_text(encoding="utf-8"))[0]
    assert '"context":' in first and "## Context" in first


def test_last_step_hands_the_full_suite_run_to_the_developer() -> None:
    items = steps(SKILL.read_text(encoding="utf-8"))
    assert "suite" in items[-1] and "developer" in items[-1]
