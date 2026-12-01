"""The harness rules reserve discarding unmerged work for the developer's words."""
from __future__ import annotations

import re

from conftest import PLUGIN_ROOT

RULES = PLUGIN_ROOT / "rules" / "HARNESS_RULES.md"


def _flow() -> str:
    """The ``## Branch and worktree flow`` section, one-line-joined."""
    body = RULES.read_text(encoding="utf-8").split("## Branch and worktree flow\n", 1)[1]
    return " ".join(body.split("\n## ", 1)[0].split())


def test_worktree_flow_discards_unmerged_work_only_on_the_developers_ask() -> None:
    flow = _flow()
    assert re.search(r"Discard unmerged work only when the developer asks for it in words\.", flow), flow
