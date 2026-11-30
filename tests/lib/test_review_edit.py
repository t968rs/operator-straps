"""Behavioral tests for harness_lib.review_edit: per-field editors and the byte-stable load / save."""
from __future__ import annotations

import copy
import json
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Dict, Optional

import pytest

from harness_lib import review_edit as red
from harness_lib import review_merge as rmg
from harness_lib.config import activate, load_config

WALK_ROOTS = ("tests/fixtures/review_edit/",)
_FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "review_edit"
_CORPUS = sorted(_FIXTURES.glob("*.json"))
_SHA = "3333333ccccccc"


@pytest.fixture
def project(make_project) -> Path:
    """An activated throwaway project (the plugin's schema governs)."""
    root = make_project(config={})
    activate(load_config(root))
    return root


@pytest.fixture
def doc() -> Dict[str, object]:
    return red.load_review(_FIXTURES / "open_review.json")


def test_corpus_mixes_line_endings() -> None:
    endings = {b"\r\n" in p.read_bytes() for p in _CORPUS}
    assert endings == {True, False}


@pytest.mark.parametrize("src", _CORPUS, ids=lambda p: p.name)
def test_round_trip_is_byte_identical(project: Path, tmp_path: Path, src: Path) -> None:
    target = tmp_path / src.name
    shutil.copyfile(src, target)
    red.save_review(target, red.load_review(target), project)
    assert target.read_bytes() == src.read_bytes()


def test_save_refuses_invalid_document(project: Path, tmp_path: Path, doc: Dict[str, object]) -> None:
    target = tmp_path / "r.json"
    shutil.copyfile(_FIXTURES / "open_review.json", target)
    bad = {**doc, "verdict": "READY TO MERGE - forced"}
    with pytest.raises(ValueError, match="issue counts"):
        red.save_review(target, bad, project)
    assert target.read_bytes() == (_FIXTURES / "open_review.json").read_bytes()


_NEW_ISSUE = {"name": "N", "file": "f.py", "summary": "s", "fix": ["f"]}


def _as_is(d: Dict[str, object]) -> Dict[str, object]:
    """Seeding step for editors that run on the fixture document unchanged."""
    return d


_EDITORS = [
    pytest.param(_as_is, lambda d: red.set_schema(d, "x.json", rmg.SCHEMA_VERSION), id="set_schema"),
    pytest.param(_as_is, lambda d: red.set_pr_meta(d, pr_title="New title"), id="set_pr_meta"),
    pytest.param(_as_is, lambda d: red.set_shas(d, head_sha=_SHA), id="set_shas"),
    pytest.param(_as_is, lambda d: red.set_review_date(d, "2026-10-05"), id="set_review_date"),
    pytest.param(_as_is, lambda d: red.set_stats(d, 1, 2, 3), id="set_stats"),
    pytest.param(_as_is, lambda d: red.set_verdict(d, "NOT READY TO MERGE - hold"), id="set_verdict"),
    pytest.param(_as_is, red.recompute_verdict, id="recompute_verdict"),
    pytest.param(_as_is, lambda d: red.add_reviewer(d, "x"), id="add_reviewer"),
    pytest.param(_as_is, lambda d: red.remove_reviewer(d, "pr-reviewer-core"), id="remove_reviewer"),
    pytest.param(_as_is, lambda d: red.set_scoped_files(d, ["a/b.py"]), id="set_scoped_files"),
    pytest.param(_as_is, lambda d: red.add_bubble(d, "M1"), id="add_bubble"),
    pytest.param(lambda d: red.add_bubble(d, "M1"), lambda d: red.clear_bubble(d, "M1"), id="clear_bubble"),
    pytest.param(_as_is, lambda d: red.add_strength(d, "Good tests"), id="add_strength"),
    pytest.param(_as_is, lambda d: red.set_strengths(d, ["a", "b"]), id="set_strengths"),
    pytest.param(_as_is, lambda d: red.add_issue(d, "minor", _NEW_ISSUE), id="add_issue"),
    pytest.param(_as_is, lambda d: red.regrade_issue(d, "M2", "important"), id="regrade_issue"),
    pytest.param(_as_is, lambda d: red.merge_issue_ids(d, "M1", ["M2"]), id="merge_issue_ids"),
    pytest.param(_as_is, lambda d: red.set_issue_field(d, "I1", "lines", "10-14"), id="set_issue_field"),
    pytest.param(_as_is, lambda d: red.add_bubble_up(d, "I1", "out_of_scope", "later"), id="add_bubble_up"),
    pytest.param(lambda d: red.add_bubble_up(d, "I1", "out_of_scope", "later"),
                 lambda d: red.drop_bubble_up(d, "I1"), id="drop_bubble_up"),
    pytest.param(_as_is, lambda d: red.resolve(d, "M1", "RESOLVED", "done", "2026-10-02"), id="resolve"),
    pytest.param(_as_is, lambda d: red.resolve_all(
        d, [{"id": "M1", "status": "RESOLVED", "evidence": "typo fixed", "date": "2026-10-02"}], _SHA),
        id="resolve_all"),
    pytest.param(_as_is, lambda d: red.set_verification_phase(d, "dispatch_time", {"a": 1}),
                 id="set_verification_phase"),
    pytest.param(lambda d: red.set_verification_phase(d, "dispatch_time", {"a": 1}),
                 lambda d: red.set_verification_phase(d, "skipped", "catalog"),
                 id="set_verification_phase_skipped"),
]


@pytest.mark.parametrize(("seed", "edit"), _EDITORS)
def test_editors_do_not_mutate(doc: Dict[str, object], seed, edit) -> None:
    seeded = seed(doc)
    before = copy.deepcopy(seeded)
    out = edit(seeded)
    assert out is not seeded
    assert seeded == before


def test_set_schema(doc: Dict[str, object]) -> None:
    assert red.set_schema(doc, "x.json", rmg.SCHEMA_VERSION)["schema_ref"] == "x.json"
    with pytest.raises(ValueError, match="unknown schema version"):
        red.set_schema(doc, "x.json", "9.9.9")


def test_set_pr_meta_keeps_unset(doc: Dict[str, object]) -> None:
    out = red.set_pr_meta(doc, pr_title="New title")
    assert (out["pr_title"], out["pr"], out["branch"]) == ("New title", 42, "feature/widget-cache")


def test_set_shas(doc: Dict[str, object]) -> None:
    assert red.set_shas(doc, head_sha=_SHA)["head_sha"] == _SHA
    assert red.set_shas(doc, base_sha="a" * 64)["base_sha"] == "a" * 64
    for bad in ("xyz1234", "abc", "A" * 40, "a" * 41):
        with pytest.raises(ValueError):
            red.set_shas(doc, base_sha=bad)


def test_set_review_date(doc: Dict[str, object]) -> None:
    assert red.set_review_date(doc, "2026-10-05")["review_date"] == "2026-10-05"
    for bad in ("10/05/2026", "2026-13-01"):
        with pytest.raises(ValueError):
            red.set_review_date(doc, bad)


def test_set_stats(doc: Dict[str, object]) -> None:
    assert red.set_stats(doc, 1, 2, 3)["stats"] == {"additions": 1, "deletions": 2, "files_changed": 3}
    with pytest.raises(ValueError):
        red.set_stats(doc, -1, 2, 3)
    with pytest.raises(ValueError):
        red.set_stats(doc, "1", 2, 3)
    with pytest.raises(ValueError):
        red.set_stats(doc, True, 2, 3)


def test_save_cleans_up_after_failed_replace(project: Path, tmp_path: Path, doc: Dict[str, object],
                                             monkeypatch: pytest.MonkeyPatch) -> None:
    target = tmp_path / "r.json"
    shutil.copyfile(_FIXTURES / "open_review.json", target)

    def _locked(src: object, dst: object) -> None:
        raise OSError("file locked")

    monkeypatch.setattr(red.os, "replace", _locked)
    with pytest.raises(OSError, match="file locked"):
        red.save_review(target, red.set_review_date(doc, "2026-10-05"), project)
    assert not target.with_name(target.name + ".tmp").exists()
    assert target.read_bytes() == (_FIXTURES / "open_review.json").read_bytes()


def test_verdict_refuses_ready_while_undispositioned(doc: Dict[str, object]) -> None:
    with pytest.raises(ValueError, match="I1, M1, M2"):
        red.set_verdict(doc, "READY TO MERGE - all good")
    with pytest.raises(ValueError):
        red.set_verdict(doc, "LGTM")
    assert red.set_verdict(doc, "NOT READY TO MERGE - hold")["verdict"] == "NOT READY TO MERGE - hold"
    assert red.recompute_verdict(doc)["verdict"] == "NOT READY TO MERGE - important: I1"


def test_verdict_refuses_ready_over_bubbled_important(doc: Dict[str, object]) -> None:
    out = red.add_bubble(doc, "I1")
    out = red.resolve(out, "M1", "RESOLVED", "typo fixed", "2026-10-02")
    out = red.resolve(out, "M2", "RESOLVED", "import dropped", "2026-10-02")
    with pytest.raises(ValueError, match="computed verdict: NOT READY TO MERGE - important: I1"):
        red.set_verdict(out, "READY TO MERGE - forced")


def test_reviewers(doc: Dict[str, object]) -> None:
    out = red.add_reviewer(red.add_reviewer(doc, "external"), "external")
    assert out["reviewers"] == ["pr-reviewer-core", "external"]
    assert red.remove_reviewer(out, "external")["reviewers"] == ["pr-reviewer-core"]
    with pytest.raises(ValueError):
        red.remove_reviewer(doc, "nobody")


def test_set_scoped_files(doc: Dict[str, object]) -> None:
    out = red.set_scoped_files(doc, ["a\\b.py", "a/b.py", "c.py"])
    assert out["scoped_review_files"] == ["a/b.py", "c.py"]


def test_bubbles(doc: Dict[str, object]) -> None:
    out = red.add_bubble(doc, "M1")
    assert out["bubbles"] == ["M1"]
    assert red.clear_bubble(out, "M1")["bubbles"] == []
    with pytest.raises(ValueError, match="no issue"):
        red.add_bubble(doc, "M9")
    with pytest.raises(ValueError):
        red.clear_bubble(doc, "M1")


def test_issue_editors(doc: Dict[str, object]) -> None:
    added = red.add_issue(doc, "minor", _NEW_ISSUE)
    assert [i["id"] for i in added["issues"]["minor"]] == ["M1", "M2", "M3"]  # type: ignore[index]
    regraded = red.regrade_issue(doc, "M2", "important")
    assert [i["id"] for i in regraded["issues"]["important"]] == ["I1", "I2"]  # type: ignore[index]
    merged = red.merge_issue_ids(doc, "M1", ["M2"])
    assert [i["id"] for i in merged["issues"]["minor"]] == ["M1"]  # type: ignore[index]
    edited = red.set_issue_field(doc, "I1", "lines", "10-14")
    assert edited["issues"]["important"][0]["lines"] == "10-14"  # type: ignore[index]
    with pytest.raises(ValueError):
        red.set_issue_field(doc, "I1", "id", "I7")


def test_regrade_carries_dispositions(doc: Dict[str, object]) -> None:
    out = red.resolve(doc, "M1", "RESOLVED", "first", "2026-10-02")
    out = red.add_bubble(red.add_bubble_up(out, "M2", "out_of_scope", "later"), "M2")
    out = red.resolve(out, "M2", "DOWNGRADED_TO_MINOR", "minor after all", "2026-10-02")
    regraded = red.regrade_issue(out, "M2", "important")
    assert regraded["bubbles"] == ["I2"]
    assert [b["id"] for b in regraded["bubble_up"]] == ["I2"]  # type: ignore[union-attr]
    assert [e["id"] for e in regraded["post_review_resolutions"]] == ["M1", "I2"]  # type: ignore[union-attr]
    assert red.recompute_verdict(regraded)["verdict"] == "NOT READY TO MERGE - important: I1, I2"
    # The regraded-away M2 names no issue or disposition any more, so add_issue reuses it on purpose.
    added = red.add_issue(regraded, "minor", _NEW_ISSUE)
    assert [i["id"] for i in added["issues"]["minor"]] == ["M1", "M2"]  # type: ignore[index]


def _adv_issue(issue_id: str) -> Dict[str, object]:
    return {"id": issue_id, "name": f"n {issue_id}", "file": "src/a.py", "reviewer": "runtime",
            "fix_kind": "mechanical", "summary": f"s {issue_id}", "fix": ["f"]}


def _adv_doc(check: Optional[Dict[str, object]]) -> Dict[str, object]:
    """C1 closed as REFUTED and I1 reopened; ``check``, when given, is ``dispatch_time.adversarial_check``."""
    dispatch: Dict[str, object] = {"pr_metadata_check": {"result": "OK (state=OPEN)"}}
    if check is not None:
        dispatch["adversarial_check"] = check
    return {"verdict": "NOT READY TO MERGE - important: I1",
            "issues": {"critical": [_adv_issue("C1")], "important": [_adv_issue("I1")], "minor": []},
            "bubbles": [], "bubble_up": [],
            "post_review_resolutions": [
                {"id": "C1", "status": "REFUTED", "date": "2026-11-12", "evidence": "guarded at :2"},
                {"id": "I1", "status": "REFUTED", "date": "2026-11-12", "evidence": "guarded at :5"},
                {"id": "I1", "status": "NOT_RESOLVED", "date": "2026-11-12", "evidence": "overruled"}],
            "verification_log": {"dispatch_time": dispatch}}


def test_regrade_issue_renames_the_id_in_adversarial_check() -> None:
    check = {"applies": True, "counts": {"refuted": 2}, "result": "OK", "refuted_ids": ["C1"],
             "unrefuted_ids": ["I1"]}
    out = red.regrade_issue(red.regrade_issue(_adv_doc(check), "C1", "minor"), "I1", "minor")
    assert [i["id"] for i in out["issues"]["minor"]] == ["M1", "M2"]  # type: ignore[index]
    assert [e["id"] for e in out["post_review_resolutions"]] == ["M1", "M2", "M2"]  # type: ignore[union-attr]
    renamed = out["verification_log"]["dispatch_time"]["adversarial_check"]  # type: ignore[index]
    assert renamed == {**check, "refuted_ids": ["M1"], "unrefuted_ids": ["M2"]}


def test_regrade_issue_leaves_a_review_without_adversarial_check_untouched() -> None:
    doc = _adv_doc(None)
    out = red.regrade_issue(doc, "C1", "minor")
    assert out["verification_log"] == doc["verification_log"]
    assert "adversarial_check" not in out["verification_log"]["dispatch_time"]  # type: ignore[index]


def test_merge_refuses_dispositioned_drop(doc: Dict[str, object]) -> None:
    out = red.resolve(doc, "M2", "RESOLVED", "done", "2026-10-02")
    with pytest.raises(ValueError, match="M2 carries a resolution or bubble"):
        red.merge_issue_ids(out, "M1", ["M2"])
    kept = red.merge_issue_ids(red.resolve(doc, "M1", "DOWNGRADED_TO_MINOR", "minor", "2026-10-02"),
                               "M1", ["M2"])
    assert [i["id"] for i in kept["issues"]["minor"]] == ["M1"]  # type: ignore[index]


@pytest.mark.parametrize("settle", [
    pytest.param(lambda d: red.resolve(d, "M1", "RESOLVED", "done", "2026-10-02"), id="resolved"),
    pytest.param(lambda d: red.resolve(d, "M1", "CLOSED_NO_ACTION", "moot", "2026-10-02"), id="closed"),
    pytest.param(lambda d: red.add_bubble(d, "M1"), id="bubbled"),
    pytest.param(lambda d: red.add_bubble_up(d, "M1", "out_of_scope", "later"), id="bubble_up"),
])
def test_merge_refuses_settled_keep(doc: Dict[str, object], settle) -> None:
    with pytest.raises(ValueError, match="M1 is already closed or bubbled"):
        red.merge_issue_ids(settle(doc), "M1", ["M2"])


def test_add_issue_skips_ids_named_by_dispositions(doc: Dict[str, object]) -> None:
    stale = red._with(doc, bubbles=["M5"])
    added = red.add_issue(stale, "minor", _NEW_ISSUE)
    assert added["issues"]["minor"][-1]["id"] == "M6"  # type: ignore[index]


def test_strengths(doc: Dict[str, object]) -> None:
    out = red.add_strength(doc, "Good tests")
    assert out["strengths"][-1] == "Good tests"  # type: ignore[index]
    assert red.set_strengths(doc, ["a", "a", " ", "b"])["strengths"] == ["a", "b"]
    with pytest.raises(ValueError, match="blank"):
        red.add_strength(doc, "  ")


def test_bubble_up(doc: Dict[str, object]) -> None:
    out = red.add_bubble_up(doc, "I1", "out_of_scope", "tracked   separately")
    entry = {"id": "I1", "classification": "out_of_scope", "reason": "tracked separately"}
    assert out["bubble_up"] == [entry]
    with pytest.raises(ValueError, match="already"):
        red.add_bubble_up(out, "I1", "out_of_scope", "again")
    with pytest.raises(ValueError, match="classification"):
        red.add_bubble_up(doc, "I1", "wontfix", "r")
    assert red.add_bubble_up(doc, "I1", "out_of_scope", "r" * 200)["bubble_up"][0]["reason"] == "r" * 200
    with pytest.raises(ValueError, match="1-200 characters"):
        red.add_bubble_up(doc, "I1", "out_of_scope", "r" * 201)
    assert red.drop_bubble_up(out, "I1")["bubble_up"] == []


def test_resolve_appends_history(doc: Dict[str, object]) -> None:
    out = red.resolve(doc, "M1", "DOWNGRADED_TO_MINOR", "first", "2026-10-02")
    out = red.resolve(out, "M2", "RESOLVED", "other", "2026-10-02")
    out = red.resolve(out, "M1", "CLOSED_NO_ACTION", "not applicable", "2026-10-03")
    assert [(e["id"], e["status"]) for e in out["post_review_resolutions"]] == [  # type: ignore[union-attr]
        ("M1", "DOWNGRADED_TO_MINOR"), ("M2", "RESOLVED"), ("M1", "CLOSED_NO_ACTION")]
    out = red.resolve(out, "I1", "RESOLVED", "bound", "2026-10-03")
    assert red.recompute_verdict(out)["verdict"] == "READY TO MERGE - 3 of 3 findings resolved, 0 bubbled"
    with pytest.raises(ValueError, match="rationale"):
        red.resolve(doc, "M1", "CLOSED_NO_ACTION", " ")
    with pytest.raises(ValueError, match="status"):
        red.resolve(doc, "M1", "FIXED", "x")


def test_resolve_all_is_all_or_nothing(doc: Dict[str, object]) -> None:
    entries = [{"id": "I1", "status": "RESOLVED", "evidence": "bound added", "date": "2026-10-02"},
               {"id": "M1", "status": "RESOLVED", "evidence": f"{_SHA} typo fixed", "date": "2026-10-02"},
               {"id": "M2", "status": "CLOSED_NO_ACTION", "evidence": "re-exported", "date": "2026-10-02"}]
    out = red.resolve_all(doc, entries, _SHA)
    evidence = [e["evidence"] for e in out["post_review_resolutions"]]  # type: ignore[union-attr]
    assert evidence[0] == red.snapshot_evidence(_SHA, "bound added")
    assert evidence[1] == f"{_SHA} typo fixed"
    assert out["verdict"] == "READY TO MERGE - 3 of 3 findings resolved, 0 bubbled"
    with pytest.raises(ValueError, match="entry 2 \\(M9\\)"):
        red.resolve_all(doc, [entries[0], {"id": "M9", "status": "RESOLVED", "evidence": "x"}])


def test_resolve_all_clears_closed_bubbles(doc: Dict[str, object]) -> None:
    out = red.add_bubble_up(red.add_bubble(red.add_bubble(doc, "M1"), "M2"), "M1", "out_of_scope", "later")
    entries = [{"id": "M1", "status": "RESOLVED", "evidence": "typo fixed", "date": "2026-10-02"},
               {"id": "M2", "status": "DOWNGRADED_TO_MINOR", "evidence": "minor", "date": "2026-10-02"}]
    closed = red.resolve_all(out, entries, _SHA)
    assert closed["bubbles"] == ["M2"]
    assert [b["id"] for b in closed["bubble_up"]] == ["M1"]  # type: ignore[union-attr]


def test_resolve_refuses_a_latest_refuted_id(doc: Dict[str, object]) -> None:
    refuted = red.apply_refute(doc, "M1", "guarded at :3", "2026-10-02")
    with pytest.raises(ValueError, match="M1 latest status is REFUTED .*unrefute"):
        red.resolve(refuted, "M1", "RESOLVED", "fixed", "2026-10-03")
    overruled = red.apply_unrefute(refuted, "M1", "fix", "not guarded", "2026-10-03")
    out = red.resolve(overruled, "M1", "RESOLVED", "fixed", "2026-10-03")
    assert out["post_review_resolutions"][-1]["status"] == "RESOLVED"  # type: ignore[index]


def test_resolve_all_refuses_a_latest_refuted_id(doc: Dict[str, object]) -> None:
    refuted = red.apply_refute(doc, "M1", "guarded at :3", "2026-10-02")
    entries = [{"id": "M2", "status": "RESOLVED", "evidence": "re-exported", "date": "2026-10-03"},
               {"id": "M1", "status": "RESOLVED", "evidence": "typo fixed", "date": "2026-10-03"}]
    with pytest.raises(ValueError, match="entry 2 \\(M1\\).*unrefute"):
        red.resolve_all(refuted, entries, _SHA)


def test_recompute_holds_ready_while_pre_fix_pending(doc: Dict[str, object]) -> None:
    out = red.resolve(doc, "I1", "RESOLVED", "bound", "2026-10-02")
    out = red.resolve(out, "M1", "RESOLVED", "typo fixed", "2026-10-02")
    out = red.resolve(out, "M2", "CLOSED_NO_ACTION", "re-exported", "2026-10-02")
    pending = red.set_verification_phase(out, "pre_fix_time", "pending - to be populated in Phase 4")
    held = "NOT READY TO MERGE - Phase 4 first run failed: pre_fix_time pending"
    assert red.recompute_verdict(pending)["verdict"] == held
    assert red.recompute_verdict(out)["verdict"].startswith("READY TO MERGE")  # type: ignore[union-attr]


def test_snapshot_evidence() -> None:
    assert red.snapshot_evidence(_SHA, "LRU bound added") == (
        f"{_SHA} (working-tree snapshot; developer commits) - LRU bound added")
    with pytest.raises(ValueError, match="blank"):
        red.snapshot_evidence(_SHA, " ")
    with pytest.raises(ValueError, match="7-40"):
        red.snapshot_evidence("a" * 64, "sha-256 ids miss the hook's evidence rule")


def test_set_verification_phase(doc: Dict[str, object]) -> None:
    out = red.set_verification_phase(doc, "dispatch_time", {"a": 1})
    assert out["verification_log"] == {"dispatch_time": {"a": 1}}
    out = red.set_verification_phase(out, "pre_fix_time", "pending - to be populated in Phase 4")
    assert set(out["verification_log"]) == {"dispatch_time", "pre_fix_time"}  # type: ignore[arg-type]
    skipped = red.set_verification_phase(out, "skipped", "catalog")
    assert skipped["verification_log"] == {"skipped": True, "reason": "catalog"}
    with pytest.raises(ValueError):
        red.set_verification_phase(doc, "post_fix_time", {})


def test_hand_closeout_flips_verdict_to_ready(project: Path, tmp_path: Path, doc: Dict[str, object]) -> None:
    out = red.resolve(doc, "I1", "RESOLVED", red.snapshot_evidence(_SHA, "LRU bound added"), "2026-10-02")
    out = red.resolve(out, "M1", "RESOLVED", red.snapshot_evidence(_SHA, "typo fixed"), "2026-10-02")
    out = red.resolve(out, "M2", "CLOSED_NO_ACTION", "import is re-exported", "2026-10-02")
    out = red.recompute_verdict(out)
    assert out["verdict"] == "READY TO MERGE - 3 of 3 findings resolved, 0 bubbled"
    target = tmp_path / "r.json"
    red.save_review(target, out, project)
    assert target.read_bytes() == red.dumps_review(out).encode("utf-8")


def _cli(script: str, target: Path, project: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, script, str(target), "--repo", str(project), *args],
                          capture_output=True, text=True, timeout=60)


def _ok(done: subprocess.CompletedProcess) -> None:
    assert done.returncode == 0, done.stderr


def test_cli_resolve_and_check(project: Path, plugin_root: Path) -> None:
    target = project / "review.json"
    shutil.copyfile(_FIXTURES / "open_review_crlf.json", target)
    script = str(plugin_root / "scripts" / "review_edit.py")

    _ok(_cli(script, target, project, "resolve", "I1", "RESOLVED", "bound added", "--sha", _SHA,
             "--date", "2026-10-02"))
    before = target.read_bytes()
    bad = _cli(script, target, project, "verdict", "--text", "READY TO MERGE - nope")
    assert bad.returncode == 1 and "problem: READY verdict refused" in bad.stderr
    assert target.read_bytes() == before
    _ok(_cli(script, target, project, "--recompute", "bubble-up", "M1", "needs_follow_up", "later"))
    assert b"\r\n" in target.read_bytes()
    assert b"\n" not in target.read_bytes().replace(b"\r\n", b"")
    doc = red.load_review(target)
    assert doc["verdict"] == "NOT READY TO MERGE - minor findings pending Phase 5: M2"
    _ok(_cli(script, target, project, "resolve", "M2", "RESOLVED", "x", "--sha", _SHA, "--recompute"))
    assert red.load_review(target)["verdict"] == "READY TO MERGE - 2 of 3 findings resolved, 1 bubbled"
    _ok(_cli(script, target, project, "check"))


def test_cli_check_refuses_invalid_document(project: Path, plugin_root: Path) -> None:
    target = project / "review.json"
    forced = red._with(red.load_review(_FIXTURES / "open_review.json"), verdict="READY TO MERGE - forced")
    target.write_bytes(red.dumps_review(forced).encode("utf-8"))
    before = target.read_bytes()
    bad = _cli(str(plugin_root / "scripts" / "review_edit.py"), target, project, "check")
    assert bad.returncode == 1 and "problem: issue counts" in bad.stderr, bad.stderr
    assert target.read_bytes() == before


def test_cli_resolve_file_writes_once(project: Path, plugin_root: Path) -> None:
    target = project / "review.json"
    shutil.copyfile(_FIXTURES / "open_review.json", target)
    proposed = project / "proposed_resolutions.json"
    script = str(plugin_root / "scripts" / "review_edit.py")
    good = [{"id": "I1", "status": "RESOLVED", "evidence": "bound added", "date": "2026-10-02"},
            {"id": "M1", "status": "RESOLVED", "evidence": "typo fixed", "date": "2026-10-02"}]
    proposed.write_text(json.dumps([*good, {"id": "M9", "status": "RESOLVED", "evidence": "x"}]), "utf-8")
    bad = _cli(script, target, project, "resolve-file", str(proposed), "--sha", _SHA)
    assert bad.returncode == 1 and "problem: entry 3 (M9): no issue M9" in bad.stderr
    assert target.read_bytes() == (_FIXTURES / "open_review.json").read_bytes()
    proposed.write_text(json.dumps({"post_review_resolutions": good}), "utf-8")
    _ok(_cli(script, target, project, "resolve-file", str(proposed), "--sha", _SHA))
    doc = red.load_review(target)
    assert [e["id"] for e in doc["post_review_resolutions"]] == ["I1", "M1"]  # type: ignore[union-attr]
    assert doc["verdict"] == "NOT READY TO MERGE - minor findings pending Phase 5: M2"
