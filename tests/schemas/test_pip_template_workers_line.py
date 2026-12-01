"""The PIP template's agentic-workers line routes a plan by its Execution model to harness skills."""
from __future__ import annotations

from conftest import PLUGIN_ROOT

TEMPLATE = PLUGIN_ROOT / "schemas" / "PLANS_PIP_Template.md"


def _workers_line() -> str:
    lines = TEMPLATE.read_text(encoding="utf-8").splitlines()
    return next(line for line in lines if "For agentic workers" in line)


def test_parallel_and_staged_plans_run_through_parallel2() -> None:
    line = _workers_line()
    assert "harness:parallel2" in line
    head = line.split("harness:parallel2", 1)[0]
    assert "parallel" in head and "staged" in head


def test_serial_plans_record_each_item_through_write_plan() -> None:
    line = _workers_line()
    assert "serial" in line.lower()
    for token in ("record", "--start", "--staged", "--sha", "harness:write-plan"):
        assert token in line, token


def test_workers_line_names_no_superpowers_skill() -> None:
    assert "superpowers" not in _workers_line()
