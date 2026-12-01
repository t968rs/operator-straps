"""Behavioral tests of ``scripts/parallel2.py`` for read-only waves on a detached HEAD.

A wave of review or research lanes cuts no worktree and stages nothing, so it plans and sets up from any
checkout: on a detached HEAD without ``--target`` the run takes the name ``detached-<sha7>``. A run holding an
implement lane keeps the checked-out-target requirement for every wave.
"""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from types import ModuleType
from typing import Callable, Dict, List, Optional, Tuple

import pytest
from conftest import git

pytestmark = pytest.mark.cross_os

Result = Tuple[int, str, str]
BASE_FILES = {"src/a.py": "a = 1\n", "docs/guide.md": "guide\n"}
READ_ONLY_TOOLS = ["Read", "Grep"]


@pytest.fixture(scope="module")
def driver(plugin_root: Path) -> ModuleType:
    """Import parallel2.py by absolute path."""
    path = plugin_root / "scripts" / "parallel2.py"
    spec = importlib.util.spec_from_file_location("parallel2_detached_under_test", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture()
def project(make_project, tmp_path: Path) -> Path:
    """A project on branch ``feat-x``; new worktrees land in ``tmp_path/trees``."""
    config = {"base_branch": "main", "worktree_root": (tmp_path / "trees").as_posix()}
    root = make_project(config, files=BASE_FILES)
    git(root, "checkout", "-q", "-b", "feat-x")
    return root


@pytest.fixture()
def run(driver: ModuleType, project: Path, capsys: pytest.CaptureFixture) -> Callable[..., Result]:
    """``run(*args)`` -> (exit code, stdout, stderr) of ``parallel2.py --repo <project> *args``."""
    def _run(*args: str) -> Result:
        try:
            code = driver.main(["--repo", str(project), *args])
        except SystemExit as exc:
            code = int(exc.code or 0)
        captured = capsys.readouterr()
        return code, captured.out, captured.err
    return _run


def lane(lane_id: str, kind: str = "research", files: Optional[List[str]] = None) -> Dict[str, object]:
    tools = READ_ONLY_TOOLS if kind != "implement" else ["Read", "Edit"]
    return {"id": lane_id, "kind": kind, "model": "haiku", "tools": tools, "files": files or ["src/"]}


def plan(run: Callable[..., Result], tmp_path: Path, lanes: List[Dict[str, object]], **top: object) -> Result:
    path = tmp_path / "plan.json"
    path.write_text(json.dumps({"lanes": lanes, **top}), encoding="utf-8")
    return run("plan", str(path))


def detach(project: Path) -> str:
    """Detach HEAD at its commit; return the run name a target-less read-only run takes there."""
    git(project, "checkout", "-q", "--detach")
    return f"detached-{git(project, 'rev-parse', '--short=7', 'HEAD')}"


def folder(project: Path) -> Path:
    return project / ".claude" / "state" / "harness" / "parallel2"


def lanes_of(project: Path, target: str) -> List[Dict[str, object]]:
    return json.loads((folder(project) / f"{target}.json").read_text(encoding="utf-8"))["lanes"]


def test_read_only_plan_on_a_detached_head_names_the_run_after_the_commit(run, project, tmp_path) -> None:
    name = detach(project)
    code, out, err = plan(run, tmp_path, [lane("look"), lane("rev", kind="review")])
    assert (code, err) == (0, "")
    assert out.startswith(f"target: {name}\n")
    assert [item["id"] for item in lanes_of(project, name)] == ["look", "rev"]


def test_read_only_wave_sets_up_on_a_detached_head(run, project, tmp_path) -> None:
    name = detach(project)
    plan(run, tmp_path, [lane("look")])
    code, out, err = run("setup")
    assert (code, err) == (0, "")
    brief = folder(project) / name / "look.md"
    assert brief.is_file()
    assert f"Brief: {brief.resolve().as_posix()}" in out.splitlines()
    assert "lane=look model=haiku kind=research worktree=-" in out.splitlines()
    assert lanes_of(project, name)[0]["status"] == "dispatched"
    assert not (tmp_path / "trees").exists()


def test_read_only_wave_with_a_named_target_sets_up_on_a_detached_head(run, project, tmp_path) -> None:
    detach(project)
    plan(run, tmp_path, [lane("look")], target="audit")
    code, out, err = run("--target", "audit", "setup")
    assert (code, err) == (0, "")
    assert "lane=look model=haiku kind=research worktree=-" in out.splitlines()
    assert lanes_of(project, "audit")[0]["status"] == "dispatched"


def test_later_commands_find_the_detached_run_without_target(run, project, tmp_path) -> None:
    name = detach(project)
    plan(run, tmp_path, [lane("look")])
    run("setup")
    code, out, err = run("status")
    assert (code, err) == (0, "")
    assert out.startswith("look 1 research dispatched ")
    assert lanes_of(project, name)[0]["status"] == "dispatched"


def test_a_wave_with_an_implement_lane_still_refuses_a_detached_head(run, project, tmp_path) -> None:
    plan(run, tmp_path, [lane("fix", kind="implement", files=["src/a.py"]), lane("look")], target="feat-x")
    detach(project)
    code, out, err = run("--target", "feat-x", "setup")
    assert code == 1 and out == ""
    assert "target feat-x is not checked out" in err and "detached HEAD" in err
    assert not (tmp_path / "trees").exists()


def test_an_implement_plan_still_needs_a_target_on_a_detached_head(run, project, tmp_path) -> None:
    detach(project)
    code, out, err = plan(run, tmp_path, [lane("fix", kind="implement", files=["src/a.py"]), lane("look")])
    assert code == 1 and out == ""
    assert err.startswith("problem: ") and "detached" in err
    assert not folder(project).exists()


def test_an_implement_plan_never_takes_over_a_detached_read_only_run(run, project, tmp_path) -> None:
    name = detach(project)
    plan(run, tmp_path, [lane("look")])
    path = tmp_path / "impl.json"
    impl = [lane("fix", kind="implement", files=["src/a.py"])]
    path.write_text(json.dumps({"lanes": impl}), encoding="utf-8")
    code, out, err = run("plan", "--replace", str(path))
    assert code == 1 and out == ""
    assert err.startswith("problem: ") and "detached" in err
    assert [item["id"] for item in lanes_of(project, name)] == ["look"]


def test_a_moved_detached_head_names_the_runs_it_left_behind(run, project, tmp_path) -> None:
    name = detach(project)
    plan(run, tmp_path, [lane("look")])
    git(project, "commit", "-q", "--allow-empty", "-m", "moved")
    code, out, err = run("status")
    assert code == 1 and out == ""
    assert f"existing detached runs: {name}, pass --target <name>" in err
    assert "a plan of read-only lanes needs neither" not in err


def test_a_read_only_wave_of_a_run_with_an_implement_lane_needs_the_target(run, project, tmp_path) -> None:
    fix = {**lane("fix", kind="implement", files=["src/a.py"]), "wave": 1}
    lanes = [fix, {**lane("rev", kind="review"), "wave": 2}]
    plan(run, tmp_path, lanes, target="feat-x")
    git(project, "checkout", "-q", "main")
    code, out, err = run("--target", "feat-x", "setup", "--wave", "2")
    assert code == 1 and out == ""
    assert "target feat-x is not checked out" in err
    assert lanes_of(project, "feat-x")[1]["status"] == "planned"


def test_a_read_only_wave_cuts_no_snapshot_and_prints_no_base_note(run, project, tmp_path) -> None:
    detach(project)
    (project / "src" / "a.py").write_text("a = 2\n", encoding="utf-8")
    git(project, "add", "src/a.py")
    (project / "docs" / "guide.md").write_text("changed\n", encoding="utf-8")
    plan(run, tmp_path, [lane("look")])
    code, out, err = run("setup")
    assert (code, err) == (0, "")
    assert "note:" not in out
