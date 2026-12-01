"""The pr-review skill's upstream list names the harness plan runner, not the folded superpowers-lt skills."""
from __future__ import annotations

from typing import List

from conftest import PLUGIN_ROOT

SKILL = PLUGIN_ROOT / "skills" / "pr-review" / "SKILL.md"


def _upstream() -> str:
    """The ``**Upstream ...**`` block of ``## Integration with Other Skills``, up to ``**Downstream``."""
    section = SKILL.read_text(encoding="utf-8").split("## Integration with Other Skills", 1)[1]
    return section.split("**Upstream", 1)[1].split("**Downstream", 1)[0]


def _bullets() -> List[str]:
    return [line for line in _upstream().splitlines() if line.startswith("- ")]


def test_upstream_names_parallel2_for_parallel_plans_and_write_plan_for_serial_ones() -> None:
    bullets = _bullets()
    assert len(bullets) == 2, bullets
    assert any("harness:parallel2" in line for line in bullets)
    assert any("harness:write-plan" in line and "serial" in line for line in bullets)


def test_upstream_names_no_superpowers_skill() -> None:
    assert "superpowers" not in _upstream()


def test_upstream_drops_the_merge_safety_gate_line() -> None:
    assert "safety gate before merging" not in SKILL.read_text(encoding="utf-8")
