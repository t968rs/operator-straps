"""No plugin file names the superpowers-lt skills the harness folded in; PROVENANCE records the fold."""
from __future__ import annotations

from pathlib import Path
from typing import List

from conftest import REPO_ROOT

PLUGINS = REPO_ROOT / "plugins"
PROVENANCE = REPO_ROOT / "docs" / "PROVENANCE.md"
WALK_ROOTS = ("plugins/",)
FOLDED = (
    "superpowers-lt:executing-plans",
    "superpowers-lt:subagent-driven-development",
    "superpowers-lt:finishing-a-development-branch",
)
TEXT_SUFFIXES = {
    ".md", ".py", ".json", ".ts", ".tsx", ".txt", ".toml", ".yml", ".yaml",
    ".js", ".mjs", ".cjs", ".sh", ".tmpl", ".css",
}


def _is_text(path: Path) -> bool:
    return path.suffix in TEXT_SUFFIXES or path.suffix == ""


def _hits() -> List[str]:
    hits = []
    for path in sorted(PLUGINS.rglob("*")):
        if not path.is_file() or not _is_text(path) or "__pycache__" in path.parts:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        hits.extend(f"{path.relative_to(REPO_ROOT).as_posix()}: {name}" for name in FOLDED if name in text)
    return hits


def test_no_plugin_file_names_a_folded_superpowers_skill() -> None:
    assert _hits() == []


def test_provenance_records_the_finishing_fold_and_its_destinations() -> None:
    rows = [line for line in PROVENANCE.read_text(encoding="utf-8").splitlines()
            if line.startswith("| ") and "finishing-a-development-branch" in line]
    assert len(rows) == 1, rows
    for token in ("superpowers-lt", "rules/HARNESS_RULES.md", "skills/d-w/SKILL.md", "MIT, Jesse Vincent"):
        assert token in rows[0], token
