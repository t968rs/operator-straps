"""The adversarial review Workflow script, run under node against stub Workflow globals.

The script body (its ``export`` dropped) runs inside an async function that receives ``args`` and stubs of
``agent``, ``pipeline``, ``parallel`` and ``log``. The stub ``agent`` records each prompt and options object
and answers from a reply table keyed by label; the stub ``pipeline`` feeds each item through its stages and
stops an item at a null or undefined stage result; a thrown stage propagates, so the throwing-agent case
checks the script's own catch rather than any stub isolation. The cases pin the guidance pass-through, the
problem-line and null-result skips, the orphan and repeat refuter flags, the result rows and a throwing
agent.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any, Dict, List, Mapping, Optional

import pytest

from conftest import PLUGIN_ROOT
from harness_lib import review_models as rm

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="node is not installed")

# Spelled out so tools/select_tests.py selects this test when the script changes.
_SCRIPT_NAME = "adversarial-review.js"

# Reads {source, args, replies} on stdin and prints {result, calls, logs}. A reply entry is
# {"value": <any>}, {"undefined": true} or {"throw": <message>}; a label without one answers "done".
_HARNESS = r"""
const data = JSON.parse(require("fs").readFileSync(0, "utf8"));
const body = data.source.replace(/^export const meta\b/m, "const meta");
const AsyncFunction = (async () => {}).constructor;
const calls = [];
const logs = [];
const agent = (prompt, opts) => {
  calls.push({prompt, opts});
  const reply = data.replies[opts.label];
  if (reply === undefined) return Promise.resolve("done");
  if (reply.throw !== undefined) return Promise.reject(new Error(reply.throw));
  return Promise.resolve(reply.undefined ? undefined : reply.value);
};
const runItem = async (stages, item, index) => {
  let value = item;
  for (let i = 0; i < stages.length; i++) {
    value = i === 0 ? await stages[0](item, index) : await stages[i](value, item, index);
    if (value === null || value === undefined) return null;
  }
  return value;
};
const pipeline = (items, ...stages) => Promise.all(items.map((item, i) => runItem(stages, item, i)));
const parallel = fns => Promise.all(fns.map(fn => fn()));
const log = text => { logs.push(String(text)); };
const run = new AsyncFunction("args", "agent", "pipeline", "parallel", "log", body);
run(data.args, agent, pipeline, parallel, log).then(
  result => process.stdout.write(JSON.stringify({result, calls, logs})),
  error => { process.stderr.write(String(error && error.stack || error)); process.exit(1); });
"""


def _source() -> str:
    path = PLUGIN_ROOT / rm.ADVERSARIAL_WORKFLOW
    assert path.name == _SCRIPT_NAME and path.is_file(), path
    return path.read_text(encoding="utf-8")


def _run(args: Mapping[str, Any], replies: Optional[Mapping[str, Any]] = None) -> Dict[str, Any]:
    feed = json.dumps({"source": _source(), "args": args, "replies": dict(replies or {})})
    done = subprocess.run([NODE, "-e", _HARNESS], input=feed, capture_output=True, text=True,
                          encoding="utf-8", timeout=60, check=False)
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


def _entry(slot: str, target: Optional[str] = None) -> Dict[str, Any]:
    entry: Dict[str, Any] = {"id": slot, "agentType": "harness:adversarial-reviewer", "model": "opus",
                             "prompt": f"P {slot}"}
    if target is not None:
        entry["target"] = target
    return entry


def _args(guidance: Optional[str] = None, refute: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
    reviewers = [dict(_entry("runtime"), agentType="harness:pr-reviewer", model="sonnet")]
    refute = refute if refute is not None else [
        _entry("adv_refute_runtime", "runtime"), _entry("adv_refute_adv_code", "adv_code")]
    return {"run_key": "local-x", "run_id": "r1", "guidance": guidance, "reviewers": reviewers,
            "code": [_entry("adv_code")], "refute": refute}


def _labels(out: Mapping[str, Any]) -> List[str]:
    return sorted(call["opts"]["label"] for call in out["calls"])


def _rows(out: Mapping[str, Any]) -> Dict[str, Dict[str, Any]]:
    return {row["id"]: row for row in out["result"]}


def test_guidance_is_appended_to_every_prompt_with_whitespace_folded() -> None:
    out = _run(_args(guidance="  look at\n\tthe   retry\r\npath  "))
    prompts = {call["opts"]["label"]: call["prompt"] for call in out["calls"]}
    assert sorted(prompts) == ["adv_code", "adv_refute_adv_code", "adv_refute_runtime", "runtime"]
    for label, prompt in prompts.items():
        assert prompt == f"P {label}\nDeveloper guidance: look at the retry path", prompt


def test_no_guidance_leaves_every_prompt_unchanged() -> None:
    out = _run(_args())
    assert {call["prompt"] for call in out["calls"]} == {
        "P runtime", "P adv_code", "P adv_refute_runtime", "P adv_refute_adv_code"}


def test_each_dispatch_carries_the_entry_label_type_model_and_phase() -> None:
    opts = {call["opts"]["label"]: call["opts"] for call in _run(_args())["calls"]}
    assert opts["runtime"] == {"phase": "Review", "label": "runtime", "agentType": "harness:pr-reviewer",
                               "model": "sonnet"}
    assert opts["adv_refute_runtime"]["phase"] == "Review"
    for label in ("adv_code", "adv_refute_adv_code"):
        assert opts[label] == {"phase": "Attack", "label": label,
                               "agentType": "harness:adversarial-reviewer", "model": "opus"}


def test_a_problem_reply_returns_false_and_skips_its_refuter() -> None:
    out = _run(_args(), {"runtime": {"value": "\n  problem: the brief is missing"}})
    assert "adv_refute_runtime" not in _labels(out)
    rows = _rows(out)
    assert rows["runtime"]["returned"] is False and rows["adv_refute_runtime"]["returned"] is False
    assert rows["adv_code"]["returned"] is True and rows["adv_refute_adv_code"]["returned"] is True


def test_a_reply_that_only_mentions_a_problem_still_returns() -> None:
    out = _run(_args(), {"runtime": {"value": "recorded; no problem: all clear"}})
    assert "adv_refute_runtime" in _labels(out)
    assert _rows(out)["runtime"]["returned"] is True


@pytest.mark.parametrize("reply", [{"value": None}, {"undefined": True}], ids=["null", "undefined"])
def test_a_null_stage_result_skips_the_refuter(reply: Dict[str, Any]) -> None:
    out = _run(_args(), {"adv_code": reply})
    assert _labels(out) == ["adv_code", "adv_refute_runtime", "runtime"]
    rows = _rows(out)
    assert rows["adv_code"]["returned"] is False and rows["adv_refute_adv_code"]["returned"] is False
    assert rows["runtime"]["returned"] is True and rows["adv_refute_runtime"]["returned"] is True


def test_orphan_and_repeat_refuters_are_flagged_and_never_dispatched() -> None:
    refute = [_entry("adv_refute_runtime", "runtime"), _entry("adv_refute_ghost", "ghost"),
              _entry("adv_refute_runtime_2", "runtime"), _entry("adv_refute_adv_code", "adv_code")]
    out = _run(_args(refute=refute))
    assert _labels(out) == ["adv_code", "adv_refute_adv_code", "adv_refute_runtime", "runtime"]
    rows = _rows(out)
    assert rows["adv_refute_ghost"] == {"id": "adv_refute_ghost", "returned": False, "orphan": True}
    assert rows["adv_refute_runtime_2"] == {"id": "adv_refute_runtime_2", "returned": False, "repeat": True}
    assert "findings refuters without a target in args, not run: adv_refute_ghost" in out["logs"]
    assert "findings refuters repeating a target, not run: adv_refute_runtime_2" in out["logs"]
    assert not [line for line in out["logs"] if line.startswith("not returned")]


def test_result_rows_list_reviewers_code_then_refuters() -> None:
    out = _run(_args())
    assert out["result"] == [{"id": "runtime", "returned": True}, {"id": "adv_code", "returned": True},
                             {"id": "adv_refute_runtime", "returned": True},
                             {"id": "adv_refute_adv_code", "returned": True}]
    assert out["logs"] == ["returned 4/4"]


def test_a_throwing_agent_returns_false_and_the_rest_still_run() -> None:
    out = _run(_args(), {"runtime": {"throw": "agent crashed"}})
    rows = _rows(out)
    assert rows["runtime"] == {"id": "runtime", "returned": False}
    assert rows["adv_code"]["returned"] is True and rows["adv_refute_adv_code"]["returned"] is True
    assert "adv_refute_runtime" not in _labels(out)
    assert out["logs"][-1] == ("not returned (recover with a plain Agent dispatch, reviewer first): "
                               "runtime, adv_refute_runtime")
