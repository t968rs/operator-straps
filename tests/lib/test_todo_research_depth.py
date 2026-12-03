"""The ``research_depth`` of a TODO catalog item: how deeply the item's text was researched.

The catalog schema takes it as an optional enum (``note``, ``issue``, ``issue+review``, ``deep``) laid right
after ``sources``; an ``add`` spec may carry it, and an update sets it only together with a rewritten
``summary`` (a re-research), never as ``note``, which names an item drafted with no research at all.
"""
from __future__ import annotations

import copy
import sys
from pathlib import Path
from typing import Any, Callable, Dict, List

sys.path.insert(0, str(Path(__file__).resolve().parent))

from _todo_helpers import ID3, MIN_CATALOG  # noqa: E402
from harness_lib.todo_sync import TodoSyncError, reshape, updates  # noqa: E402

WALK_ROOTS = ()
DEPTHS = ("note", "issue", "issue+review", "deep")
SUMMARY = "Re-read against the code: the parser skips the last row (src/parser.py:41)."
NOTE_SPEC = {"title": "Parser drops the last row", "kind": "bug", "summary": "The parser skips a row.",
             "proposed_change": "Read every row.", "impact": "silent_wrong_output", "severity": 3,
             "why_ranked": "Computed from ranking_method.",
             "blast_radius": {"level": "S", "reasoning": "One module.", "consumers": []},
             "loe": {"size": "S", "reasoning": "Small."}}


def _attempt(call: Callable[..., Any], *args: Any) -> Any:
    """``call(*args)``, or the ``TodoSyncError`` it raised."""
    try:
        return call(*args)
    except TodoSyncError as exc:
        return exc


def _catalog() -> Dict[str, Any]:
    return copy.deepcopy(MIN_CATALOG)


def _item(catalog: Dict[str, Any], item_id: str) -> Dict[str, Any]:
    return next(i for i in catalog["items"] if i["id"] == item_id)


def _after_sources(item: Dict[str, Any]) -> str:
    keys: List[str] = list(item)
    return keys[keys.index("sources") + 1]


def test_schema_takes_each_research_depth() -> None:
    for depth in DEPTHS:
        item = {**_item(_catalog(), ID3), "research_depth": depth}
        assert _attempt(reshape._check_item, 1, item) is None, depth


def test_schema_refuses_an_unknown_research_depth() -> None:
    item = {**_item(_catalog(), ID3), "research_depth": "shallow"}
    out = _attempt(reshape._check_item, 1, item)
    assert isinstance(out, TodoSyncError) and str(out).startswith("item 1: research_depth:"), out


def test_add_lays_research_depth_after_sources() -> None:
    out = _attempt(reshape.add_items, _catalog(), [{**NOTE_SPEC, "research_depth": "note"}], "2026-12-03")
    assert isinstance(out, reshape.Reshape), out
    [(new_id, _issue)] = out.added
    item = _item(out.catalog, new_id)
    assert item["research_depth"] == "note" and _after_sources(item) == "research_depth"


def test_update_sets_research_depth_with_summary() -> None:
    entry = {"id": ID3, "fields": {"summary": SUMMARY, "research_depth": "deep"}}
    out = _attempt(updates.apply_updates, _catalog(), [entry])
    assert isinstance(out, updates.Updated), out
    item = _item(out.catalog, ID3)
    assert item["research_depth"] == "deep" and _after_sources(item) == "research_depth"


def test_update_refuses_research_depth_without_summary() -> None:
    out = _attempt(updates.apply_updates, _catalog(), [{"id": ID3, "fields": {"research_depth": "deep"}}])
    assert isinstance(out, TodoSyncError) and "summary" in str(out), out


def test_update_never_sets_research_depth_to_note() -> None:
    entry = {"id": ID3, "fields": {"summary": SUMMARY, "research_depth": "note"}}
    out = _attempt(updates.apply_updates, _catalog(), [entry])
    assert isinstance(out, TodoSyncError) and "`note`" in str(out), out
