# superpowers-refs: the three decisions behind todo-d7ba (#357)

Status: proposed. todo-d7ba is `NEEDS_DECISION` on three questions. This memo checks each against the tree as
of `debfa08` (PR 370 merged) and recommends an answer. Nothing here is implemented.

## Today

Four lines in the plugin still name the three superpowers-lt skills (Grep over `plugins/`, no other hits):

| Line | Text |
|---|---|
| `plugins/harness/skills/pr-review/SKILL.md:1219` | `superpowers-lt:executing-plans` — invoke this skill when a plan phase completes |
| `plugins/harness/skills/pr-review/SKILL.md:1220` | `superpowers-lt:subagent-driven-development` — dispatch tasks, then invoke this skill on completion |
| `plugins/harness/skills/pr-review/SKILL.md:1221` | `superpowers-lt:finishing-a-development-branch` — safety gate before merging |
| `plugins/harness/schemas/PLANS_PIP_Template.md:16` | `> **For agentic workers:** Use [superpowers-lt:subagent-driven-development](link) ...` |

The item and #357 cite pr-review `:1188-1190`; the overlapping items cite `:1006-1008` and the PIP `:14`.
All of those numbers are stale. The lines above are the current ones.

## Q1: does todo-d7ba take over the repoints of todo-4n8b, todo-2jca and todo-x842?

**Recommend: yes. d7ba owns all four repoints, x842 retires into it, and 4n8b and 2jca drop their repoint
step.**

| Item | Repoint it carries | Rest of the item | After d7ba |
|---|---|---|---|
| todo-4n8b (#135) | pr-review `:1006`, PIP `:14` | the inline (serial) execution path in write-plan | narrow: keep the inline path, drop the repoint |
| todo-2jca (#137) | pr-review `:1007`, PIP `:14` | parallel2 per-lane review-fix loop (its own decision on the cap) | narrow: keep the loop, drop the repoint |
| todo-x842 (#130) | pr-review `:1008` | the choice between a HARNESS_RULES checklist and a trimmed port | retire: "fold, do not port" answers the choice, and d7ba does the fold |

Reasons:
- The four lines are one edit of about four lines. Splitting them across three items puts three PRs on the
  same lines of the same two files, and each PR would conflict with the others.
- 4n8b and 2jca are feature work, and the repoint is a side task in each. If the repoint waits for the
  feature, the stale pointer stays live in every consumer's PIP until both features ship.
- The developer's mapping (executing-plans and subagent-driven-development go to parallel2;
  finishing-a-development-branch is folded in, not ported) is exactly the answer x842 is waiting for. Once
  d7ba lands, x842 has nothing left to do.

## Q2: where do the finishing facts land?

**Recommend: not merge-commit-msg. Two facts go to `HARNESS_RULES.md` "Branch and worktree flow", one sentence
goes to d-w's "Afterward", and pr-review `:1221` is dropped.**

merge-commit-msg describes itself as "Mechanical: no review, no verdict on whether the PR should merge"
(`plugins/harness/skills/merge-commit-msg/SKILL.md:29`). Any gate added there contradicts its own scope line.
A check of the five uncovered facts against the tree shows that only two need a new home:

| Fact (source: superpowers-lt 7.0.1 `finishing-a-development-branch/SKILL.md`) | Already in harness? | Home |
|---|---|---|
| Test the integrated tree, not an earlier run (`:98-104`, `:216`, `:223`) | Partly. Full-suite runs belong to the developer (`HARNESS_RULES.md:97`), and parallel2 step 8 hands the suite to the developer for the staged result (`parallel2/SKILL.md:98-100`). a-w says nothing about it. | One clause in the Worktrees bullet (`HARNESS_RULES.md:65-68`): after `harness:a-w` lands, the developer's suite run covers the target's resulting tree, and a pass inside the worktree does not stand in for it. |
| Typed `discard` confirmation before work is thrown away (`:132-157`, `:219`) | No. d-w even names `git worktree remove --force` for "a worktree whose work is discarded" (`d-w/SKILL.md:66-73`), with no confirmation step. | HARNESS_RULES Worktrees bullet. Discarding unmerged commits or uncommitted files happens only when the developer asks for it in words. The agent lists what will be lost first: commits (`git log <target>..HEAD`) and files (`git status --porcelain -uall`). |
| Never `--force` a removal refused for uncommitted files (`:177-198`, `:222`) | No, and d-w's `--force` instruction cuts against it. | d-w Afterward: `--force` only after that list is shown and the developer confirms. A refused plain `git worktree remove` is the cue to show the list. The "remove zero-loss stale worktrees unasked" practice still holds, because zero-loss means `status --porcelain` is empty and no commit is missing from a branch. |
| Keep the worktree while PR feedback is open (`:126`, `:220`) | Not applicable. A d-w worktree is detached, and a-w removes it when the work lands on the branch before any PR exists. pr-review Phase 4 fixes PR feedback on the checked-out PR branch, never in a worktree. | None. |
| A rejected push is no reason to force-push (`:225`) | Yes. The agent never pushes or force-pushes at all (`HARNESS_RULES.md:19`). | None. A narrower rule would only weaken the absolute one. |

pr-review `:1221` lists finishing-a-development-branch as an upstream skill and calls it a "safety gate before
merging". That gate is now the "Pre-merge recommendation" rule (`HARNESS_RULES.md:44-52`), and it already fires
"after review fixes". A rule section is not a skill that leads into pr-review, so drop the line rather than
repoint it.

The PROVENANCE row then names `t968rs/superpowers-lt` `skills/finishing-a-development-branch/` at the 7.0.1
commit (MIT, Jesse Vincent) and the two files the facts went into (`HARNESS_RULES.md`, `d-w/SKILL.md`). It
should say that three of the five facts were not carried over, and why. The row is for paraphrased facts, not
copied text, so the "No verbatim import commit" wording of the todo_sync rows fits better than the
strap-debugging row's "Verbatim except" format.

## Q3: does a serial (one-lane) plan still get its own pointer?

**Recommend: yes. Route the PIP header by its own `Execution model` field, and point the serial branch at what
write-plan already ships.**

The template already makes the split: `**Execution model:** [serial | parallel (...) | staged (...)]`
(`PLANS_PIP_Template.md:20`). A pointer to parallel2 alone sends a serial plan into worktrees, probes and
staging for one lane. parallel2's own guidance says to stay inline for small work
(`parallel2/SKILL.md:24-30`).

Proposed `:16`:

> **For agentic workers:** parallel or staged: run each wave with `harness:parallel2` (its Step 5 is the
> two-stage review: spec compliance, then code quality). Serial: work the items in order in the session,
> recording each with `PLAN record <id> <ITEM>` (`--start`, then `--staged` or `--sha`) per `harness:write-plan`.

Every name in the proposed line exists today: `--start`, `--staged` and `--sha` are at
`write-plan/SKILL.md:323-333`, and parallel2 Step 5 is at `parallel2/SKILL.md:82-86`. todo-4n8b's fuller
inline path (stop conditions, a rulings list, a final review without a PR) can later replace the serial clause
without touching the parallel one. pr-review `:1219-1220` become one line:
`harness:parallel2` — run plan waves in `harness:d-w` lanes, staged with `P2 stage` (or `harness:a-w` for a
single worktree), then invoke this skill on the branch.

## Tests

`tests/schemas/test_agent_schemas.py:120-125` and `tests/skills/test_write_plan_archive_contract.py:46-53` read
the PIP template but assert other sections. No test pins `:16` or pr-review `:1219-1221`. A contract
assertion that no file under `plugins/` names these three skills would keep them from coming back. A file
that names a superpowers-lt skill with no anchor folder may be skipped by `select_tests.py` on a pull request,
so the test should spell out the paths it reads.

## Open when picked up

- Refreeze: pr-review has a strap spec (`docs/plans/strap/pr-review/`), so the `:1219-1221` edit makes it
  stale and d7ba carries a `strap.py freeze pr-review --refreeze`. d-w has no strap spec, so its Afterward
  edit needs none.
- Whether superpowers-lt stays installed after the pointers are gone, which the developer's mapping leaves
  open ("stays installed for now").
