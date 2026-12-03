# `operator-straps`

[![ci](https://github.com/t968rs/operator-straps/actions/workflows/ci.yml/badge.svg?branch=main&event=push)](https://github.com/t968rs/operator-straps/actions/workflows/ci.yml)
[![Pylint](https://github.com/t968rs/operator-straps/actions/workflows/pylint.yml/badge.svg?branch=main&event=push)](https://github.com/t968rs/operator-straps/actions/workflows/pylint.yml)
**Give Claude Code a repeatable process for reviewing PRs, applying fixes, and preparing changes for handoff.**

Install the workflows you need: review a PR with multiple agents, carry findings through fix waves and closeout,
draft commit messages and PR summaries from the diff, or start work in an isolated worktree. Add optional plugins
to track review progress, keep Git state visible, preserve context through compaction, and scope pytest runs.

[Choose a workflow](#what-you-can-do) · [Requirements](#requirements) · [Install](#install) · [Configure a project](#configure-a-project) · [Release notes](docs/RELEASES/)

## What you can do

![pr-review-banner.png](img/pr-review-banner.png)

| Your goal                 | Use                                                 | What you get                                                                                                                                                                                                                      | Guarantees                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
|---------------------------|-----------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Review a PR               | `pr-review` or `pr-team`                            | Multiple reviewers, a consolidated review, branch checks before fixes, and fix waves with recorded resolutions. `pr-review -a` adds code and findings refuters (`pr-team` takes no `-a`); an issue whose findings are all refuted closes as `REFUTED`.                | • Configured agent-use Python runtime via `hpy`.<br>• Branch checks before fixes; schema validation on review writes.<br>• `Stop` hook blocks a stop attempt while the review session has an active Phase 5 sentinel.                                                                                                                                                                                                                                                                                                                           |
| Review a branch, no PR    | `review-local`                                      | The pr-review procedure over a committed `BASE..HEAD` range: reviewers, `LOCAL_<label>_<slug>.json` verdict, fix waves. `READY TO MERGE` reads "ready to open the PR". Takes `-a`; the skill's `README.md` walks through a run.   | • `capture --range` reads git, never gh.<br>• Phase 4 checks the captured branch, clean tree and ancestry from `plan.json`.<br>• Same Phase 5 sentinel and `Stop` hook as `pr-review`.                                                                                                                                                                                                                                                                                                                                                         |
| Commit message, single    | `c-msg`                                             | One message for everything that differs from HEAD (staged, unstaged, untracked), saved as `<branch>_pending.txt`. `/harness:c-msg <change>` rewrites the saved message.                                                           | • One capture call saves the skeleton and prints a size-budgeted diff, the agent's whole input.<br>• Build checks file coverage and message format before saving the draft.<br>• A matching carried draft or a canned message is kept unless a change is asked.                                                                                                                                                                                                                                                                                 |
| Commit message, range     | `branch-commit-msg`                                 | The branch broken into ordered commits (a block per module with its tests, then Docs, Planning and artifacts), saved as `<branch>.txt`. `--base REF` drafts against another base; `--merge-msg` adds the PR merge message.        | • The script buckets, pairs and orders the blocks; the agent reviews the plan and writes messages.<br>• Build rejects a dropped or duplicated path and format defects.<br>• An existing TXT carries forward; a replaced one is kept as `.txt.bak`.                                                                                                                                                                                                                                                                                              |
| Change message            | `amend-commit-msg`                                  | Amendment of message breakdown (rewritten messages, files moved between blocks).                                                                                                                                                  | • Configured Python runtime via `hpy`.<br>• Build checks file coverage and message format before saving the draft.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Merge message, PR         | `merge-commit-msg`                                  | A merge subject and body for an open PR (with `--squash`, the squash-merge commit), saved as `PR<N>_merge.txt`, ready to paste into the merge UI or `gh pr merge`.                                                                                                    | • Capture prints the PR facts, size-capped diffs and a skeleton with subject, lineage and review lines filled; nothing is written before build.<br>• Build reads the title from `gh` again and rejects a changed subject, placeholders and filler.<br>• A guard hook denies hand edits of the saved TXT.                                                                                                                                                                                                                                        |
| Write PR Summary          | `pr-sum`                                            | A summary grounded in PR metadata and the diff. <br/>`--level 0\|1\|2\|3` sets how much it draws (0 the Summary alone, 1 prose only, 2 flows and Changed Symbols, the default, 3 more diagram types); `--gh` also writes it into the PR description                                                      | • Script captures PR metadata, commits, file lists, and counts.<br>• Build requires a title, summary, and descriptions covering the listed non-artifact files.                                                                                                                                                                                                                                                                                                                                                                                  |
| Design new work           | `spec-it`                                           | A short spec sheet (request, Goals, Avoid) under `artifacts.specs`, checked by `spec_it.py check`, with the `write-plan --spec` command to run next. | • At most one short clarification round, asked only when an open fork changes a goal, before the sheet is written.<br>• `check` validates the page and prints a `next:` line naming the write-plan command; `problem:` lines and exit 1 otherwise. |
| Plan multi-step work      | `write-plan`                                        | An `ActionPlan` JSON whose claims about the code become script-enforced validation anchors, test files planned as real files, a PIP rendered from the JSON, and `parallel2` lanes for its open items.                             | • `check` opens every cited line range, reruns every search, and rejects hard-coded commit SHAs, pytest runs of directories and values that assume a rejected option.<br>• `red` runs the planned tests in a throwaway worktree; each must fail with its planned exception.<br>• `freeze` refuses open decisions, items nothing proves and red failures; later edits are detected.<br>• `record` runs the item's tests on a throwaway worktree at the commit or the index before marking it COMPLETE, and seals each status it writes; on a plan frozen with the record scheme, `check` refuses a status without a sealed record; a plan frozen before it still accepts the old `record --sha` shapes.<br>• `verify` reruns the COMPLETE items' tests at HEAD before the merge, writing nothing.<br>• `freeze` writes its stamp to a write-once ledger under `<plans>/freezes/plan/<no>-<slug>/` as a git tree of the plan's files and tags it; `lock` seals a committed frozen plan for execution, `unlock --arm` (on the developer's OK) then `unlock` reopens it, `relink` re-points the base after a rebase, and `archive` (on the developer's explicit ask, after the PR merges) folds the plan's tags into one archive tag. Tags stay local (each command prints a `push:` line, receipt tags never in it); a PreToolUse guard denies the session's writes to Locked files and to the ledger.<br>• `record` writes a sealed receipt beside the frozen plan, and the PIP is an HTML page with a derived `live.js` sidecar; the `.gitignore` the driver writes in each plan folder keeps the sidecar out of git. |
| New skill, proven test-first | `strap-skills`                                   | A project skill under `<skills_dir>/<name>/` (the default `strap.target`) or a harness plugin skill under `plugins/harness/skills/<name>/`, with its SKILL.md, models, api and a contract test scaffolded from templates, plus judgment behaviors drawn, run and graded through scenario agents before the spec freezes.       | • `freeze` refuses until each judgment behavior has a failing baseline, a passing green and a grade that quotes the reply.<br>• Drawn scenarios are locked: a behavior's scenarios, kind and type cannot change after its first draw.<br>• A SKILL.md fix needs a retest on its new content hash before the skill can freeze.<br>• Mechanical behaviors must fail as planned before freeze.<br>• A frozen spec takes part edits and green runs only; `freeze --refreeze` restamps the hash after every gate passes again. Behaviors, scenarios, draws and `retest` stay locked until `reopen`.<br>• `reopen` opens a new round on a frozen spec for new behaviors, earlier ones gated again at the next freeze.<br>• Each freeze also writes a ledger entry and a tagged git tree of the parts under `<plans>/freezes/skill/<name>/`; `lock` (on the developer's ask, at branch end) seals the spec, after which every change refuses until `reopen`; `relink` re-points `base` after a rebase.                                                                                                                                                     |
| Docstrings by tier        | `writing-docstrings`                                | Python docstrings in one of three layouts (brief, compact, full), the tier stated per symbol before it is written, from the convention in the skill folder.                                                                     | • The session turns the request into arguments and dispatches `harness:docstring-writer`, which measures with the tier command (body lines, forks, suggested tier, current layout, format flags such as long lines against `docstrings.line_length`, single backticks, citations, label order, full-layout parameter items and underlines) and writes the docstrings.<br>• `--include-new` / `-in` adds docstrings to undocumented functions; without it they are listed, not written.<br>• `--parallel` / `-p` runs one agent per file after a tool probe.<br>• Docstrings already in layout stay. |
| Comments by convention    | `writing-comments`                                  | Section dividers that outline a Python module and brief process comments that state what the code cannot show, from the convention in the skill folder. | • A new module with more than one group of definitions gets a rule / title / rule banner per group and `# -- name ----` lines inside one, every rule and minor line exactly `comments.divider_width` wide (title lines are free length).<br>• The section command prints a module's outline and flags dividers off the convention (`width`, `style`, `banner`).<br>• Existing modules keep their comments unless the work changes that code or a section pass is asked for. |
| Generate Issue Memo       | `bubble-memo`                                       | A memo, `PR_<N>_Bubbles.md`, with an index and one short entry per bubbled issue (description, recommendation, checked references), saved in your project's reviews folder.                                                       | • Driver proves every bubbled issue has an entry and checks each reference against the working tree.<br>• The memo is a snapshot; decisions are stamped in by `bubble-stamp`, never written by the skill.                                                                                                                                                                                                                                                                                                                                       |
| Isolated task's checkout  | `d-w`                                               | A detached-HEAD worktree cut from HEAD, an integration branch, or another ref.                                                                                                                                                    | • Script resolves the base ref to a commit and creates a detached worktree.<br>• Failed integration-branch fetches stop creation; directory collisions get a fresh path.<br>• Runs the project's configured `worktree_setup`, then `worktree_baseline`, in the new worktree; failures are reported, never fatal, and `--no-setup` skips both.<br>• Warns when run from a linked worktree.                                                                                                                                                       |
| Diagnose `harness`        | `doctor`                                            | A read-only report on the interpreter `hpy` picks, the three Python modules, `git`, `gh` and `.claude/harness.json`, each marked `ok`, `warn` or `fail`, with the fix beside every failure.                                       | • Standard library only, so it runs when `pydantic`, `jsonschema` or `referencing` are missing.<br>• Installs nothing and writes nothing; the install line is for you to run, naming the interpreter `hpy` uses.                                                                                                                                                                                                                                                                                                                                |
| (Re)Attach Worktree       | `a-w`                                               | The work from a `d-w` worktree lands on the branch you name, <br/>staged and uncommitted or as its own commits (`--committed`), and the worktree is removed.                                                                      | • The target branch must be checked out; its uncommitted edits stay untouched. In a staged move, a path the move would write that is dirty in the target refuses unless an `attach.auto_resolve` or `--auto-resolve` rule settles it (a `worktree` rule overwrites it after the backup); `--committed` refuses every dirty path it writes. An untracked file in the way refuses. A backup sha is printed with an undo that matches the mode (path-scoped for staged, a branch reset for `--committed`).<br>• Staging trial-merges the worktree's changes onto the target. A conflict no rule settles, in a staged move or a `--committed` rebase, stops with exit 2: resolve it in the worktree, then rerun with `--continue` (or `--abort`). `--committed` fast-forwards, rebasing onto a moved target first. A refusal never changes the target.<br>• A receipts plan's ignored `live.js` is rebuilt in the target for each frozen plan with a page whose receipts, ledger or plan files the move lands (paths the target already held staged count too) (`live: rebuilt` lines; a failed rebuild warns and the move still exits 0).                                                                                                                                                                                                                               |
| Add a TODO note           | `add-todo`                                          | One ranked catalog item from a note typed after `--`, researched to the level `-r 0-3` asks; local-only, or backed by a new GitHub issue with `--issue`.                                                                          | • Active only when `.claude/harness.json` sets `todo.folder`.<br>• The main session only prints the dispatch row and adds the conversation's context; the `todo-editor` agent researches and drafts, and the script scores, ranks and (with `--issue`) files the issue after the spec validates.                                                                                                                                                                                                                                                  |
| Create TODO               | `sync-gh-todo`                                      | One drafted, ranked catalog item per open GitHub issue no catalog record mentions, then ranked among the existing items; no id changes.                                                                                           | • Active only when `.claude/harness.json` sets `todo.folder`.<br>• `gh` lists the issues; the script refuses an issue the catalog already records, scores and ranks the items, and `check` runs after the edit.                                                                                                                                                                                                                                                                                                                                 |
| Edit TODO items           | `todo-edit`                                         | Retire, split, update or refresh catalog items. Several `--split` or `--update` ids dispatch one `todo-editor` agent each in one message: splits draft at once and apply one at a time under the catalog lease; updates queue through the inbox and drain once. | • Active only when `.claude/harness.json` sets `todo.folder`.<br>• The script draws ids, re-ranks and rewires links; the main session only dispatches the agents and drains the inbox.                                                                                                                                                                                                                                                         |
| Working refs override     | `working`                                           | The TODO ids and issues the working-refs banner line shows for the current branch (other branches' overrides follow it, bracketed), set by hand with `/harness:working <todo-id\|#issue>...`, listed with `--list`, dropped with `--clear`.                                         | • One override per branch (a detached HEAD is keyed `(detached)`), stored in `working-refs/overrides.json` under `state_dir`; the script alone writes it.<br>• With no issue among the tokens, the issues come from the named TODO items in the catalog (`todo.folder`); a token that is neither a TODO id nor an issue number is refused and nothing is written.                                                                                                                                                                                       |
| ArcGIS toolbox help       | `arc-straps`                                        | `arc-meta` checks each tool's canonical help XML against its parameters, and the `.atbx` archive's hover text and "?" page against that XML; it applies the hover text, the page and the toolbox-level help, dry run first. `arc-help-pages` builds each tool's linked help page from a fragment and that XML, and checks the page and the tool's link targets. Paths come from `plugins.arc-straps` in `.claude/harness.json`. | • The checks and the apply writers share one generator, so a passing `check_applied` means the tool's hover text and "?" page hold what an apply writes; a reference to a key the rc lacks, or a literal description in `tool.content`, is left alone by the writer and keeps it failing.<br>• An apply writes a temp copy, validates it, then copies the original to `<archive>.bak` and swaps the copy in; a failed validation leaves the archive and any older `.bak` unchanged.<br>• Python runs through `harness-skill-api` (needs `harness` 0.56.0 or later); ArcGIS Pro is not needed. |
| Banner Config             | `banner-status`: `setup-statusline`, or `band-line` | Options: (1) ccstatusline as the project's status line (needs Node.js and npm; `setup-statusline` offers the install)<br/>(2) `band-line`: an `oStraps:` band above the prompt with the model and context window, no npm install. | • The skill writes `.claude/settings.json` `statusLine` and `.claude/ccstatusline.json` only after the user approves each edit.<br>• `band-line` reads the `git-status` snapshot; neither draws without `git-status`.<br>• With the `working-refs` mod, both show its working line: ccstatusline as an optional third line, `band-line` as a second band line.                                                                                                                                                                                                                                                                                                                           |

### Other harness skills

These load on their own triggers (or as `/harness:<name>`) and need no configuration except where a row names a key:

| Skill | Use it when |
|---|---|
| `fold-in-review` | Feedback (notes, failing CI output, a GitHub review URL) should become issues in an active `pr-review` run. |
| `check-runlogs` | The latest test-runner or script run log needs reading or debugging (needs `runlogs.dir` in `.claude/harness.json`, or `--dir`). |
| `roast-my-code` | A blunt code review is wanted; `pr-review` may also roll one for its OVERALL slot. |
| `parallel2` | Two or more subagents are about to run in parallel: disjoint worktree lanes and a tool probe first. |
| `post-forcepush` | A PR branch was rebased or force-pushed and its review JSON holds stale commit SHAs. |
| `agent-permissions` | A permission prompt was pasted and the Bash or PowerShell command should be allowlisted. |
| `baseless` | A claim that work is complete, fixed, saved or passing is about to be made: name the command that proves it, run it by file, read its output, then claim. |
| `consumer-contract-audit` | A shared container two or more public APIs read changes when entries enter or leave it. |
| `decompose-module` | A large Python module is being catalogued for a split, or its unused functions are wanted. |
| `efficient-file-reading` | A long file, or one already read, is about to be read again: search first. |
| `searching-sourcegraph` | A Sourcegraph MCP server is connected and a question needs patterns or call chains. |
| `spatialist` | A spatial processing monolith is decomposed into packages, or test failures are triaged after an API change. |
| `strap-debugging` | A bug, test failure or unexpected behavior needs a root-cause diagnosis before any fix. |
| `subagent-reporting` | A long-running subagent may be silently blocked. |
| `tdd-strapped` | A feature, fix or refactor is about to be written, or a test or mock is about to change: failing test first, test runs named by file, full-suite runs left to the developer. |
| `writing-comments` | Python `#` comments are being written, a new module holds more than one group of definitions, or a module needs section dividers: canonical dividers checked by `comment_sections.py`, process comments that give reasons. |

## Bundled Mods and Dashboard Views
| Goal                    | Where             | Mods               | Description                                                                                                                                                                                          | Notes                                                                                                                                                                                                                                                                                                                                                     |
|-------------------------|-------------------|--------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Project TODO            | Banner-Visible    | `todo-watch`       | The next TODO items and a live sync status line in a band above the prompt (kept until dismissed), a `TODO_SYNC` drift line in prompt context, and `/todo` with the top items and every finding.     | • Active only when `.claude/harness.json` sets `todo.folder`.<br>• Watched-file edits re-run the harness `todo_sync` checks; every hook fails open.<br>• Drains the TODO inbox (`todo_sync.py add --inbox`) when a `todo-editor` agent returns.                                                                                                           |
| PR Review Status        | Banner-Visible    | `agent-watcher`  | A review progress band, pending-fix context, reviewer matrix rows and a per-agent usage log (every Agent dispatch, of this marketplace's agents, built-ins or other plugins' agents, and every forked (`context: fork`) skill run), and a Stop guard for unrecorded escalated issues. | • `Stop` guard checks that escalated issues are recorded in the review.<br>• Usage rows come from engine measurements and must pass schema validation before append.                                                                                                                                                                                      |
| Branch Info             | Banner-Visible    | `git-status`       | Git state checked on each prompt, changed state added as `GIT_STATE` context, and a fallback Git status line.                                                                                        | • Prompt hooks recheck Git state and inject changed state.<br>• Git context is reinjected after clear, resume, or main-conversation compaction.<br>• The fallback line gives way to ccstatusline or `band-line`.                                                                                                                                          |
| Banner Line             | Banner-Visible    | `band-line`        | An `oStraps:` band above the prompt with git state, model and context window, plus the working-refs line as a second band line when that mod is installed. | • Depends on `git-status` (its `plugin.json` `dependencies`) and draws nothing without its snapshot.<br>• Clears `git-status`'s own status line while it draws. |
| Branch Working Refs     | Banner-Visible    | `working-refs`     | The current branch's plans (each a link to its PIP page), TODO ids and issues as one line, then every other branch's override as `[ <branch> <refs> ]`, for the ccstatusline widget (`line.json` under `state_dir`) and band-line. | • A plan shows when its `branch` is the current one or its `base_commit` is the branch's merge base with its `base_branch`, until an `archive/` tag exists.<br>• `/harness:working` overrides the refs per branch; an override's retired TODO id (the checked-out catalog) or closed issue hides; plan refs never hide; reads `git-status`'s snapshot, and every hook fails open. |
| Enforce Python Test env | Automatic         | `pytest-scope`     | Rewrites bare `pytest` to your chosen interpreter and rejects runs with no explicit test file or node ID.                                                                                            | • Rewrites recognized pytest commands only when `python` is set.<br>• Rejects broad runs when `require_test_file=true`; `/pytest-broad-ok` allows one override.                                                                                                                                                                                           |
| Post-Compaction Context | Automatic         | `session-bookmark` | Git state, recent prompts and your session notes, kept through compaction, plus an optional `/goal` hook switch.                                                                                                                           | • Hooks capture git state, the last three prompts, stored notes and `/compact` instructions.<br>• The bookmark is appended to the compacted transcript and kept in session state.<br>• The session writes each note, resolving a reference such as "the current status" into the facts it stands for; a script stores it (20 notes, 300 characters each). |
| Parallel Lane Status    | Banner-Visible    | `parallel2-lanes`  | A `parallel2` lane's `Agent` spawn starts with its brief in the prompt, the plan's model and its worktree as working directory; a band lists each run's lanes with their status and agent phase. | • Reads the run state `parallel2.py` writes; needs no config key.<br>• A call naming another model is rewritten to the plan's, with a toast; anything unreadable passes the spawn through unchanged.                                                                                                                                                                              |
| Bubble Memo Stamps      | Automatic + Toast | `bubble-stamp`     | Stamps each decision in the review JSON (`RESOLVED`, `CLOSED_NO_ACTION`, `REFUTED`) into the memo's index and entry; a toast names the ids.                                                          | • Active only in projects with `.claude/harness.json`.<br>• Runs on session start, `pr_review.py` and `review_edit.py` calls, review JSON edits and turn end; a rerun changes nothing, and every hook fails open.                                                                                                                                         |
| Turn Lap Stamps         | Automatic         | `lap-stamp`        | Times each main-conversation turn from the developer's prompt to the turn's stop and stamps the clock time and lap (a wake-up adds the time since the last prompt, and a git branch the time since its first prompt) under the reply; every turn is a row in a git-ignored `laps.jsonl`, and `/lap-times` prints them as a table. | • Active only in projects with `.claude/harness.json`.<br>• Matches a redrawn reply to its row by a text fingerprint, so older replies keep their stamps; an uncertain match draws nothing, and every hook fails open.                                                                                                                                    |

## Agent process standardization

`harness` packages the procedure as skills, scripts, agents and hooks. Set the test layout, guard suites, base
branch and output folders once in `.claude/harness.json`; every run then follows the same process.

For example, a PR review follows five phases:

```mermaid
flowchart LR
    accTitle: Agent process standardization for PR review
    accDescr: Project configuration supplies guards, branch rules, and output paths to a shared five-phase process. Capture and guards lead to reviewers, consolidated findings, branch verification, then fix waves and closeout. The review and resolutions are saved in the consuming project.
    config["Project configuration<br/>.claude/harness.json"]
    capture["1 · Capture<br/>PR facts + guards"]
    review["2 · Review<br/>Scoped reviewers"]
    findings["3 · Consolidate<br/>Findings + verdict"]
    safety["4 · Verify branch<br/>Before code changes"]
    fixes["5 · Fix + close out<br/>Waves + resolutions"]
    artifacts["Project artifacts<br/>Review + resolution record"]

    capture --> review --> findings --> safety --> fixes
    config -. "guard suites" .-> capture
    config -. "branch rules" .-> safety
    config -. "output paths" .-> artifacts
    findings --> artifacts
    fixes --> artifacts

    classDef settings fill:#eef2ff,stroke:#6366f1,color:#1e1b4b
    classDef process fill:#f0fdfa,stroke:#0f766e,color:#134e4a
    classDef gate fill:#fff7ed,stroke:#c2410c,color:#7c2d12
    classDef result fill:#eff6ff,stroke:#2563eb,color:#1e3a8a
    class config settings
    class capture,review,findings,fixes process
    class safety gate
    class artifacts result
```

Skills define the steps, scripts validate review artifacts, hooks check workflow conditions. Branch safety is
checked right before fixes, ambiguous issues go to you, and closeout records each finding's outcome. Review data
stays in your project; plugin code stays in its cache.

The companion plugins install separately. `todo-watch`, `agent-watcher`, `bubble-stamp` and `lap-stamp` act only alongside
`harness` (they read `.claude/harness.json` or run its scripts) but do not declare it; `band-line` and `working-refs` read
`git-status`'s snapshot (each lists `git-status` as a dependency), and `arc-straps` needs `harness`: it runs its Python through
`harness-skill-api` (it lists `harness` 0.56.0 or later as a dependency). The ccstatusline line from
`banner-status` replaces `git-status`'s own line only when ccstatusline is installed, and installing
`banner-status` does not install it: run `/banner-status:setup-statusline`, which offers
`npm install -g ccstatusline@~2.2.32` (Node.js and npm required), or run that command first. Until then
`git-status` draws its fallback line.

- `agent-watcher`, `bubble-stamp` and `lap-stamp` are active only in projects with `.claude/harness.json`.
- `parallel2-lanes` acts only on `Agent` calls that open with a `parallel2` dispatch row's `Brief:` line.
- `todo-watch` is active only when `.claude/harness.json` sets `todo.folder`.
- `pytest-scope` takes effect only when one of its options is set.

## Requirements

- **Claude Code** with plugin support. `pr-review -a` also needs a session that has the Workflow tool.
- **Python 3.11 or later** for every harness hook and script; review, plan, TODO and schema-hook code also
  needs `pydantic>=2.1`, `jsonschema` and `referencing` (`python -m pip install "pydantic>=2.1" jsonschema referencing`). `hpy` picks the
  interpreter (see [Python](#python)); `/harness:doctor` reports what it found.
- **git**, and **`gh`** signed in for the PR, merge-message, `--auto-title` and TODO-issue skills.
- **Node.js and npm** only for the ccstatusline status line (`banner-status`).
- ArcGIS Pro is not needed, not even for `arc-straps`.

## Install

For the review, commit, summary, and worktree workflows, install `harness`:

```sh
claude plugin marketplace add t968rs/operator-straps
claude plugin install harness@operator-straps
```

Next, run `/harness:doctor` in your repository, then create `.claude/harness.json` (see
[Configure a project](#configure-a-project)).

Add any companion plugins you want:

```sh
claude plugin install agent-watcher@operator-straps
claude plugin install git-status@operator-straps
claude plugin install banner-status@operator-straps
claude plugin install band-line@operator-straps
claude plugin install working-refs@operator-straps
claude plugin install session-bookmark@operator-straps
claude plugin install pytest-scope@operator-straps --config python=C:/path/to/env/python.exe --config require_test_file=true
claude plugin install todo-watch@operator-straps
claude plugin install bubble-stamp@operator-straps
claude plugin install parallel2-lanes@operator-straps
claude plugin install lap-stamp@operator-straps
claude plugin install arc-straps@operator-straps
```

Upgrading from 0.x: see [Upgrading from 0.7](docs/RELEASES/v1.0.0.md#upgrading-from-07).
Renamed from `pr-review-watch` (0.6.0): enable `agent-watcher@operator-straps` and drop the old key, then
`git mv` the usage log to `docs/_harness/agent_usage.jsonl` (or set `agent_usage_path`).

After configuring your project below, open Claude Code in that repository and invoke a workflow, for example:

```text
/harness:pr-review 123
/harness:c-msg
/harness:pr-sum 123
/harness:d-w HEAD
/harness:a-w my-branch --committed
/harness:a-w HEAD
/harness:bookmark keep the public API frozen until PR 60 merges
```

Replace `123` with your PR number. `pr-review` runs the full review-and-fix workflow; `/harness:pr-review 123 -a`
adds the adversarial refuters (it needs a session with the Workflow tool). `c-msg` and `pr-sum` save
drafts in the configured artifact folders. `/harness:c-msg <change>` rewrites the saved pending message; a bare
`/harness:c-msg` rerun leaves a carried or canned message as it stands.

### Versions

Releases (`vX.Y.Z` tags, notes under [`docs/RELEASES/`](docs/RELEASES/)) version the marketplace as a whole;
`metadata.version` in `.claude-plugin/marketplace.json` names the current one. Each plugin keeps its own
semantic version in its `plugin.json`, which never matches the release number (each release's notes list every plugin's version).
A plugin bumps its patch for fixes and docs and its minor for new features or config keys; below 1.0 a minor
bump can also carry a break, which the release's Breaking changes section names. `claude plugin update
<name>@operator-straps` picks up a new version.

### bookmark

`/harness:bookmark` stores notes that survive compaction. The session-bookmark mod prints them above the
`/compact` instructions, so a constraint or reminder stays visible after the summary.

```text
/harness:bookmark keep the public API frozen until PR 60 merges
/harness:bookmark --standing run the tests through pytest -c pyproject.toml
/harness:bookmark --list
/harness:bookmark --edit 2 keep the public API frozen until PR 61 merges
/harness:bookmark --remove 2
/harness:bookmark --clear
```

| Form                                         | Effect                                                              |
|----------------------------------------------|---------------------------------------------------------------------|
| `/harness:bookmark [--] <note text>`         | Store one note on the current branch (a leading `--` is optional)   |
| `/harness:bookmark --standing <text>`        | Store one note with no branch; it applies on every branch           |
| `/harness:bookmark --list`                   | Print the stored notes, numbered                                    |
| `/harness:bookmark --remove N [N ...]`       | Drop each note N of the `--list` numbering, in one call, and print the list |
| `/harness:bookmark --edit N <text> [--edit M <text> ...]` | Replace the text of note N (and of M, ...), keeping each branch, and print the list |
| `/harness:bookmark --clear`                  | Drop every stored note                                              |
| `/harness:bookmark --goal <condition>`       | Arm a session goal from the text; the mod runs `/goal <condition>` when the turn ends |
| `/harness:bookmark --goal-todo <id> <retired\|committed\|developer>` | Arm the goal of TODO item `<id>`, closed by the given closing clause |
| `/harness:bookmark --goal-clear`             | Remove an armed goal before it fires                                |
| `/session-bookmark notes`                    | Print the same numbered list through the mod, with no model turn    |

- The session that runs the command writes the stored line, so a note that points at the conversation
  (`the current status of the banner options`, `what we built`) is stored as the branch, versions, ids and
  pending checks it refers to. Text that stands alone is stored as written, apart from quoting and length.
- A note records the branch checked out when it is added (none on a detached HEAD or under `--standing`). The
  list marks a note from another branch `[<branch>; now on <current>]` and never hides it; when such a note bears
  on the note being stored or the work asked for next, the session asks the developer whether it still applies
  before acting on it or setting it aside.
- At most 20 notes; `--remove N` or `--clear` frees slots. A note over 300 characters, or a blank one, is
  refused.
- Notes live in `session-bookmark/notes.json` under `state_dir` (default `.claude/state/harness`); gitignore that
  folder like the other runtime state.
- The file is versioned (`"version": 1`). A file that is not JSON or has another version is refused, not
  overwritten; `--clear` resets it.
- `--goal <condition>` (500 characters at most) and `--goal-todo <id> <closing>` arm the session goal through
  `session-bookmark/hook.json` under `state_dir`; the switch records the arming session, so only that session
  fires it, and `--goal-clear` removes it.
- What the bookmark prints and how the mod reads the notes: `plugins/session-bookmark/README.md`, including its
  Session hook section.

### working

`/harness:working` overrides, for the current branch, the TODO ids and issues the working-refs banner line shows;
the line also shows every other branch's override, bracketed, until its TODO ids retire and its issues close.

```text
/harness:working todo-k69m #301
/harness:working --list
/harness:working --clear
```

| Form                                         | Effect                                            |
|----------------------------------------------|---------------------------------------------------|
| `/harness:working <todo-id\|#issue>...`       | Store the refs as the current branch's override   |
| `/harness:working --list`                    | Print every branch's override                     |
| `/harness:working --clear`                   | Drop the current branch's override                |

- Tokens are TODO ids (`todo-k69m`, `k69m`) or issue numbers (`#301`, `301`), split on spaces and commas. When no
  token is an issue, the issues come from the named items' `gh_issues` in the TODO catalog.
- Overrides live in `working-refs/overrides.json` under `state_dir` (default `.claude/state/harness`), keyed by
  branch name; a detached HEAD is keyed `(detached)`. Gitignore that folder like the other runtime state.

### Guidance after `--`

Every user-invocable harness skill accepts free-text guidance after a standalone `--` token, next to its own
arguments:

```text
/harness:pr-review 106 --no-fetch -- look hard at the Windows path handling in lib/
/harness:d-w main -- the work is the open-args fix; touch only plugins/harness/skills/
```

- Split rule and limits: `plugins/harness/reference/skill_arguments.md`. Text before the token is the skill's own
  arguments, text after it is guidance. Guidance never reaches a command line and never waives a skill rule, a
  harness rule or the project's CLAUDE.md.
- Skills whose whole argument is free text (`c-msg`, `check-runlogs`, `bookmark`) take a leading `--` as
  optional. `fold-in-review` looks for the token on the last line only, since pasted output holds `--` lines.
- `pr-review` forwards guidance to every reviewer and fixer prompt (under `-a`, through the Workflow's
  `args.guidance` to every reviewer and refuter prompt), `pr-team` to each reviewer prompt file,
  `roast-my-code` to the roast agent; the other skills apply it in the main session or fork.
- `tests/skills/test_skill_guidance_tail_contract.py` pins the hint, the pointer to the reference and the absence
  of `$ARGUMENTS` from fenced commands for each skill, and fails on an unclassified new skill.

### c-msg

`/harness:c-msg` drafts one commit message for the pending change: everything that differs from HEAD, staged,
unstaged and untracked. It runs as a fork of the `harness:messenger` agent.

```text
/harness:c-msg
/harness:c-msg -- name the retry limit in the subject
```

- `branch_commit_msg.py capture --pending --save --diff` saves the skeleton and prints the block's diff in one
  call; that output is the agent's whole input. A path over its budget prints as a summary (a hunk outline, a
  head with the definitions past it, or JSON key tallies).
- `message <skeleton> --block 1 --build` sets the message from stdin and writes `<branch>_pending.txt` in the
  commit_messages directory, with `Merge base:` set to HEAD. The branch ledger `<branch>.txt` is never touched,
  and files under the commit_messages directory are not part of the pending change.
- A bare rerun keeps a carried draft that still matches the diff, and a canned message, as they stand. Text after
  the command (a leading `--` is optional) is a change to the saved message.

### branch-commit-msg

`/harness:branch-commit-msg` breaks everything on the branch into Conventional Commits. The plan assumes the
developer mixed-resets the branch to its merge base and re-commits it block by block, so every path lands in
exactly one block and every block is a bisect point.

```text
/harness:branch-commit-msg
/harness:branch-commit-msg --base 3b5d53a
/harness:branch-commit-msg --fresh -- keep the hook change apart from the driver
/harness:branch-commit-msg --merge-msg
```

| Arguments                  | Writes                  | Plan                                                                                  |
|----------------------------|-------------------------|---------------------------------------------------------------------------------------|
| none                       | `<branch>.txt`          | whole branch against `base_branch` (else `origin/HEAD`); the existing TXT carries forward |
| `--fresh`                  | `<branch>.txt`          | whole branch regrouped from the rules; carried messages dropped (canned ones refill)  |
| `--base REF` or bare `REF` | `<branch>_<sha7>.txt`   | paths that differ from REF; the branch TXT is never overwritten                       |
| `--merge-msg`              | also `PR<N>_merge.txt`  | after the build, runs `merge-commit-msg` for the branch's open PR                     |

- The script groups the plan: the test registry first, one block per source module with its tests, then one
  Docs block, one Planning block and the artifacts last. The agent changes it only for an ordering dependency or
  a RESTRUCTURE review verdict, and records the reason in the skeleton's `split`.
- `diff <skeleton> --block N ...` prints every block that needs a message in one call, within per-block line and
  character budgets; `message <skeleton> --all` sets them all from one stdin text.
- `build` rejects a dropped or duplicated path and the format defects named in
  `plugins/harness/reference/commit_format.md`; a replaced TXT is kept as `.txt.bak`. Change a drafted TXT with
  `amend-commit-msg` instead of a redraft. `--no-fetch` skips fetching the base branch.

### amend-commit-msg

`/harness:amend-commit-msg` amends the breakdown `branch-commit-msg` drafted instead of redrafting it. The session
that runs it knows what changed since the draft; the forked `branch-commit-msg` agent does not.

```text
/harness:amend-commit-msg -- the review fixes landed; restate blocks 2 and 3
/harness:amend-commit-msg --base 3b5d53a -- move tests/test_x.py into the runtime block
```

- Arguments before the first standalone `--` (at the start, or spaced on both sides) are the `branch-commit-msg`
  capture arguments (`REF`, `--base REF`, `--no-fetch`) and name the TXT to amend; text after it says what to
  change. `--fresh` and `--pending` are refused.
- A missing TXT is an error (`no TXT to amend: <path>`), never a silent redraft. A `--base` amendment needs the
  `<branch>_<sha7>.txt` of that base, and the ref must resolve now to the drafted base (the sha7 in the TXT name).
  Pass that SHA or a branch name; a relative ref such as `HEAD~3` moves as commits land.
- `branch_commit_msg.py move` shifts files between blocks and carries each file's `file: what changed` bullet. An
  amendment build rejects a bullet that names a file of another block.
- Messages are set with `branch_commit_msg.py message FILE --all` (one stdin text, a `##### block N #####` line
  before each message; `--block N` sets one), not with Edit. The run prints only the receipt. `diff FILE --all`
  reads every block in one call; repeated `--block N` reads the named blocks.
- The replaced TXT is kept as `<name>.txt.bak`, one generation.

### merge-commit-msg

`/harness:merge-commit-msg <PR>` drafts the merge subject and body for an open PR, ready to paste into the
merge UI or `gh pr merge`. Squash mode (`--squash`, `-s` or a bare `squash` after the PR number) drafts the
squash-merge commit instead.

```text
/harness:merge-commit-msg 123
/harness:merge-commit-msg 123 --squash
/harness:merge-commit-msg 123 --squash --auto-title
/harness:merge-commit-msg 123 -- lead with the hook change
```

- `capture <PR>` prints the PR's facts, changed files, size-capped diffs, commits and a message skeleton, and
  writes nothing. The subject (`Merge PR #N -- <title>`, or `<title> (#N)` in squash mode), `Branch lineage:`
  and, when a review JSON exists, the review-artifact and review-fix lines come filled. Both modes need a
  capitalized PR title with no leading digit and no trailing separator, not the branch name. A capitalized
  Conventional-Commit title (`Fix(workers): pool crash`) passes but is not required; a lower-case type (`feat:`,
  `fix(x):`) is refused as not capitalized in both modes. pr-sum keeps the `Word(scope): summary` rule, so one
  title can pass one skill and fail the other. Any other title stops the run. With `--auto-title` it does not:
  the agent writes a compliant title and `retitle <PR> --title` sets it with `gh pr edit`. A usable title is
  never replaced. `pr-sum --auto-title` sets the summary's title at `build` whenever the PR title is not a
  `Word(scope): summary` subject, in either mode. `"auto_title": true` in `.claude/harness.json` turns
  `--auto-title` on for every capture of both skills; `--no-auto-title` turns it off for one run.
- The agent replaces the prose and bullet placeholders (format: `plugins/harness/skills/merge-commit-msg/message_format.md`)
  and passes the whole message to `build <PR>` on stdin.
- `build` reads the title from `gh` again and rejects a changed subject, a leftover placeholder, an indented line,
  filler words, commit SHAs and vendor names. Clean, it writes `PR<N>_merge.txt` and keeps a replaced copy as
  `.txt.bak`. A PR that is no longer open, or a `gh` failure, stops the run. Without `--squash`, `build`
  accepts either exact subject and applies that subject's mode, so a rebuild from a saved TXT needs no flag.
- To change a saved message, rerun `build` with `PR<N>_merge.txt`, changed as asked, on stdin. A rerun of
  `capture` would replace the prose.

### Canned commit messages

A change made only of generated files whose message never varies skips drafting: `capture` fills the block with a
canned message, and `build` still checks it.

```text
changed files ──► every file fits one entry's patterns? ──no──► drafted as usual
                              │yes
                              ▼
                  block message = that entry's canned message
```

| Entry (`plugins/harness/lib/harness_lib/canned_messages.py`) | Patterns                                                                                                                           | Message                                                           |
|----------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------|
| TODO sync files                              | `_IMPL_TODO.md`, `RepoToDo.json`, `ResearchImplementationCatalog.json`, `TODO_Snapshot_*.md`, `TODO_Snapshot.html`, `todo_live.js` | `Chore(todo): refresh TODO catalog, research stubs and snapshot`  |
| Review artifacts                             | `docs/PR_REVIEWS/*.json`, `docs/PR_SUMMARIES/*.md`, the two `pr_review_*.jsonl` run logs                                           | `Chore(reviews): record PR review, summary and run-log artifacts` |

- A change may use only some of an entry's files; a file outside the entry, or files from two entries, gives no
  canned message. A pattern with a `/` matches the whole path, any other the file name.
- `c-msg`, `branch-commit-msg` and `amend-commit-msg` keep a prefilled message as it stands, unless the developer
  asks for a change (`/harness:c-msg <change>`, `/harness:amend-commit-msg [--base <sha7>] -- <change>`, with the
  `--base` the draft used). `merge-commit-msg` capture applies the same lookup to the PR's changed files and
  prefills the prose; `merge-commit-msg` changes a saved message by `build` with `PR<N>_merge.txt`, changed as
  asked, on stdin.
- A saved message is final: the build receipt ends with a `Final as saved` line, and a PreToolUse hook
  (`guard_commit_txt.py`, run by the Write/Edit dispatcher `write_pretool.py` after the lock guard) denies Write and Edit on the saved `.txt` files, `PR<N>_merge.txt` included. Shell
  writes (redirects, heredocs, `sed -i`, `Set-Content`) are covered only by the standing rule.
- A project adds its own sets under `canned_messages` in `.claude/harness.json` (see the key table); they are
  tried in order before the built-in entries above, and the config load refuses a set whose message fails the
  commit-message checks. `build` folds a file a set covers that appeared or vanished since capture into the
  blocks without the coverage check, so a set should cover generated files only.
- Entries use the plugin's default file names (and, for review artifacts, folders); a project that renames them
  can name the renamed files in a project set, or drafts as usual.

### Working on this repository

This repository enables its own plugins in `.claude/settings.json` from the published marketplace
(`t968rs/operator-straps`), so sessions here run the cached copy of the pushed default branch, not the checkout.
Edits under `plugins/` take effect after merge, version bump and `claude plugin marketplace update
operator-straps`. To try them sooner, run `claude --plugin-dir plugins/<name>` or add the checkout as a local
marketplace (`claude plugin marketplace add ./`).

### Plugin options

The CLI install takes `--config KEY=VALUE`; installing from `/plugin` in a session opens a dialog for each unset
option. `pytest-scope` options (see `plugins/pytest-scope/README.md`):

| Option              | Default | Meaning                                                                      |
|---------------------|---------|------------------------------------------------------------------------------|
| `python`            | unset   | Absolute path of the interpreter bare `pytest` runs under. Unset: no rewrite |
| `require_test_file` | `false` | Deny pytest calls with no test path or a directory path                      |

`harness` options (`claude plugin configure harness`):

| Option            | Default | Meaning                                                                                                                                                |
|-------------------|---------|--------------------------------------------------------------------------------------------------------------------------------------------------------|
| `python`          | unset   | Interpreter for harness hooks only; skill commands do not receive it, so pin those with `HARNESS_PY`. Needs `jsonschema`, `referencing`, `pydantic>=2.1` |
| `bash_discipline` | `true`  | Deny Bash commands chained with `&&` or `;`                                                                                                            |
| `inject_rules`    | `true`  | Add `rules/HARNESS_RULES.md` to the session context at start                                                                                           |

### Python

Every hook and script runs through `plugins/harness/scripts/hpy`, which tries in order `HARNESS_PY` (project
settings `env`), then the `python` option (hooks only), then `python`, then `py -3`. An explicit candidate (the
first two) that exists and is executable wins unprobed, saving an interpreter start per hook; the others win when
they start. A present-but-broken `HARNESS_PY` (a venv whose base interpreter was removed, a stale shim) is
therefore not skipped: every hook fails, and `/harness:doctor` cannot run under it either, so unset it to
diagnose. It skips the Windows Store `python3` stub and does not probe for `jsonschema` / `referencing` / `pydantic`; the code
that needs them reports a missing module itself. The schema hook stands down with a one-line warning; `pr-review`
and `pr-team` check all three before any subcommand and exit 1 with a `problem:` line naming the first one
missing. Commit, summary and worktree tooling need only the standard library.

Pin an interpreter with `HARNESS_PY` under `env` in `.claude/settings.local.json` (one project, kept out of git) or
`~/.claude/settings.json` (every project). The `python` option lives in `~/.claude/settings.json` under
`pluginConfigs` > `harness@<marketplace>` > `options`; skill commands run in a shell that does not receive it, so
`hpy` falls through to `python` on PATH. Prefer `HARNESS_PY` when a skill fails on a missing module.

`/harness:doctor` checks all of this read-only: the interpreter `hpy` picked, a skipped override or an unreached
`python` option, the three modules (with a `pip install` line for that interpreter), `git`, `gh` and the project's
`.claude/harness.json`. Run it first in a repository new to the harness.

## Configure a project

Create `.claude/harness.json` in the consuming repository. Every key is optional; objects merge key by key over
`plugins/harness/config/defaults.json`, arrays and scalars replace. Schema: `plugins/harness/config/harness.schema.json`.

```json
{
  "base_branch": "dev",
  "integration_branches": ["dev", "main"],
  "exclusions": "reference/machine_generated_exclusions.json",
  "artifacts": {"reviews": "docs/PR_REVIEWS", "plans": "docs/PLANS", "summaries": "docs/PR_SUMMARIES"},
  "tests": {"roots": ["src/tests/"], "registry": "src/tests/registry.json", "registry_names": ["registry.json"]},
  "review": {
    "guard_suite": ["src/tests/guards/test_ci_workflows.py"],
    "structural_guard_prefixes": [".github/workflows/"],
    "domain_pointers": [{"prefix": "src/geo/", "pointer": "Geometry code never imports the GIS runtime at module level."}]
  },
  "commit_buckets": [
    {"bucket": "Runtime", "prefixes": ["src/pkg/"]},
    {"bucket": "Test", "prefixes": ["src/tests/"]}
  ],
  "auto_approve_python_c": true,
  "worktree_root": "~/worktrees/{repo}",
  "runlogs": {"dir": "logs/test_runs"},
  "todo": {"folder": "docs/RESEARCH/_TODO"}
}
```

TODO sync needs only `todo.folder`. Once set, the catalog is `<folder>/RepoToDo.json`, the snapshot page is
`<folder>/Snapshots/TODO_Snapshot.html`, and `<folder>/RepoToDo.schema.json` and
`<folder>/ResearchImplementationCatalog.json` are used when present (a name set explicitly must exist); stubs are
`_IMPL_TODO.md` files under `artifacts.research`. Set a key below only to depart from that layout.

Every `todo_sync.py` command, option and exit code is listed in `plugins/harness/scripts/todo_sync.md`.

`todo_sync.py render` brings the snapshot page up to date on demand, and `init`, `add --inbox` (the inbox drain)
and `lease release` render it after their catalog writes; a bare `add --spec`, `retire`, `split`, `refresh` or
`migrate-ids` leaves the page as it was until the next render. Rule T2 flags a stale page only when
`todo.top_n` or the top-N ids, ranks, statuses or titles changed; other edits (the Summary counts, scores and the other columns, the
folded prose, the remaining-items table) show after the next render with no finding. The page holds a summary
of the catalog (item count, counts by status and kind, trackers and close candidates), then the top-N table
(rank, id, item, status, kind, blast radius, LoE, score, GitHub issues), with each item's summary, proposed
change, open decision and ranking reason folded under its title, and below it every remaining item in rank
order, in a second table with the same columns, folded closed. Open it from disk in a browser: it polls the `todo_live.js` stamp beside it and reloads itself after the next render that changes it.
The title and heading open with the repository name: the name part of `todo.gh.repo`, else the name in the
`origin` remote URL, else the main checkout's folder name. The folder name is set per machine, so a project
that tracks the page and has no `origin` remote sets `todo.gh.repo` to keep clones drawing the same page.
A render that would draw the same page leaves the page and its stamp as they are, date included, so only a
change to what the page draws (the TODO catalog, the research catalog or its stub files, configuration, or page
code), or a hand-edited or missing page, rewrites it and shows in `git status`; a missing or differing
`todo_live.js` is restored on its own. Each run is recorded in `<state_dir>/todo-sync/render.json` (run date,
page date, stamp, files written; runtime state, so gitignore `state_dir`).
Dated `TODO_Snapshot_<YYYY_MMDD>.md` files from earlier releases are no longer written or read.

Item ids are stable: a random code such as `todo-k7qf` (lowercase `todo-` plus four characters, at least one digit
and one letter), drawn once and kept for the life of the item. Order lives only in `rank`, and no structural edit
changes any id.

`todo_sync.py retire ID [ID ...] [--dry-run]` removes finished items, rescores, recounts and records each removed id
in the catalog's `retired_ids` list, so the id is never drawn again. It then lists what it cannot record itself
(issues to add as close candidates, trackers to revisit, prose naming a retired or split id). That reference list
is for a person: the script never rewrites prose.
`todo_sync.py split ID --spec PATH` replaces one item with the parts in a spec file (field overrides over a copy
of the item). Every part gets a new id, the original joins `retired_ids`, and `split_ids` records the original
with its parts; `todo_sync.py refresh` rescores and re-sorts after hand edits and leaves every id as it is.
`/harness:todo-edit --retire todo-k7qf, m3x9 [--delete-retired] | --split todo-sp7t[, m3x9] | --update todo-sp7t --
<what to change> | --refresh` runs any of these through the `todo-editor` agent, which also writes the split parts,
close-candidate evidence and the prose that named a retired or split id. Several split ids dispatch one agent each
in one message: they draft their specs at once and apply one at a time under the catalog lease, each waiting up to
15 minutes in all for it, so a long batch can leave late ids unsplit for a rerun. `--update`
dispatches one agent per id; each queues its field updates with `todo_sync.py inbox put --update`, and the skill
drains them once with `todo_sync.py add --inbox`. A retirement also updates implementation status in the affected stubs and
research entries; the reply names each stub's new state, the research entries now fully resolved and the issues
that can close. With `--delete-retired`, the agent also sets an entry to `FULLY_IMPLEMENTED` and deletes its stub,
but only after checking every deliverable in it; a stub with an unproven deliverable is kept and listed.

`todo_sync.py migrate-ids [--dry-run] [--exclude PATH ...]` is the one-time switch of an old catalog from rank-tied
`TODO-NNN` ids to stable ones. A `--dry-run` goes first and lists the files it would rewrite along with the plan.
The run rewrites every live file that names an old id: the research catalog, the stubs, and each tracked or
untracked text file `git grep` finds, source code and tests included. It skips the catalog and its schema, the
history folders, and each `--exclude` path; `--exclude` is repeatable and skips a path by path component. The run
keeps the old-to-new map in `legacy_ids` and leaves history as written: plans, reviews, snapshots, commit messages,
PR summaries, the scratch folder and each `artifacts.planning_prefixes` entry keep the old ids. A rerun finishes a
partial switch through the stored map. Before migrating, update the project's own `RepoToDo.schema.json` (or the file
`todo.catalog_schema` names) from the harness `plugins/harness/schemas/catalogs/TodoCatalog.schema.json`, and update every install that
runs `todo_sync` on the project to this release: an older harness turns stable ids back into rank-tied `TODO-NNN`
ids on its next add or refresh. Until the catalog is migrated, `retire`, `split`, `refresh`, `add` and `untracked`
refuse (so `/harness:add-todo` and `/harness:sync-gh-todo` stop before any dispatch), and `check` reports one T6
finding that names `migrate-ids`, plus any duplicate-id findings.

Items carry a one-word `keyword` that `todo_sync.py inbox put` requires (so `/harness:add-todo` and
`/harness:sync-gh-todo` queue one per item) and `todo_sync.py keywords` fills in once. Before the first keyworded
item lands, refresh the project's own `RepoToDo.schema.json` (or the file `todo.catalog_schema` names) from the
harness `plugins/harness/schemas/catalogs/TodoCatalog.schema.json`: an older copy's closed item definition has no `keyword`, and `check`
reports a T1 finding for every item that carries one.

`todo_sync.py init` creates a project's first catalog: with `todo.folder` set, it makes the folder, an empty
schema-valid catalog at `todo.catalog` (default `RepoToDo.json`; default ranking tables, no items, current commit
recorded) and, when `todo.snapshots.dir` is set, the snapshot page with its `todo_live.js` stamp; it prints a
`created <path>` line for the catalog and one for the page (the stamp is not listed). It refuses to overwrite a catalog, needs a git commit and does not edit
`harness.json`.

`todo_sync.py untracked` lists the open GitHub issues no record covers (an item's `gh_issues` or `gh_issue`
source, a tracker or tracker child, a close candidate or a research entry; an issue an item only lists in
`related_gh_issues` still counts as untracked) and writes each one's text, comments and linked PR review text to
`<state_dir>/todo-sync/untracked.json`. `todo_sync.py add --spec PATH [--dry-run] [--file-issue]` inserts one
item per spec entry with a new stable id, scores it, ranks it, recounts, and refuses an issue the catalog already
records. An entry that names no issue becomes a local-only item with a `note` source (its `ref` the date added);
`--file-issue` instead files a GitHub issue for it once the whole spec validates, and records that issue.
`/harness:sync-gh-todo` runs `untracked` (running `init` first when `untracked` reports `todo.catalog` as `file not
found`, then `untracked` again) and hands the issues to the `todo-editor` agent. The agent drafts each item from
`untracked.json` (a best guess for a thin issue, flagged as needing a decision when it turns on a choice) and
queues it with `inbox put`; the skill then runs `add --inbox`, which adds the queued items in one catalog write,
then renders and checks. A `gh_issue` source needs no `_IMPL_TODO.md` stub. Every catalog write holds a lock;
the `todo-editor` agent's adds queue through the inbox (`inbox put`, drained by `add --inbox` or the `todo-watch`
mod), as do its field updates (`inbox put --update`); its retire and refresh hold a lease from `lease acquire`
to `lease release`, and a split from its dry run (`lease acquire --wait 300`) to `lease release`, so no other
write lands between their commands.

```text
/harness:sync-gh-todo

[main session]  todo_sync.py untracked        list open issues no record mentions, write untracked.json
[main session]  todo_sync.py init             only when untracked reports the catalog file not found,
                                              then untracked again
[todo-editor]   draft one item per issue      from the issue text and the text of any linked PR review
[todo-editor]   todo_sync.py suggest-keyword  guess each item's keyword
[todo-editor]   todo_sync.py inbox put        queue each item; refuses a recorded issue or an item without a keyword
[main session]  todo_sync.py add --inbox      insert, score, rank, recount, then render and check
```

Every item `inbox put` queues carries a `keyword`, the one word the working-refs line shows beside its id; an
item without one is refused with `item <n> lacks keyword`, plus the guess when `suggest-keyword` has a confident
one. `todo_sync.py keywords [--dry-run]` is the one-time keyword fill for an existing catalog: it gives each item
without a keyword its confident guess, right after the item's `title`, and leaves an item with no confident
guess without one.

`/harness:add-todo [--issue] [-r|--research 0-3] [--hook retired|committed|developer] -- <note>` turns a note typed in the prompt into one catalog
item. The main session runs `add_todo.py row`, which picks the agent's model from the research level, and
dispatches the `todo-editor` agent with the note verbatim and a `Context:` line of what the conversation already
established (files, ids, findings), so the note can stay short. The level sets how far the agent reads before it
drafts: 0 (the default) writes a reminder from the note, 1 reads the files named, 2 also traces callers, related
items and open issues, 3 also reads history and linked reviews and cites `path:line` for every claim. Without
`--issue` the item stays local (a `note` source); with it, `inbox put --file-issue` files the issue.

```text
/harness:add-todo -r 2 -- <note>

[main session]  add_todo.py row -r 2          the dispatch row: agent, model, Issue, Research, Project root
[main session]  + Note:, Context:             the note verbatim, the conversation's context
[todo-editor]   research at the given level   read, trace, cite
[todo-editor]   todo_sync.py suggest-keyword  guess the item's keyword
[todo-editor]   todo_sync.py inbox put        queue as a note (or with --file-issue); refuses an item without a keyword
[main session]  todo_sync.py add --inbox      insert, score, rank, recount, then render and check
[main session]  add_todo.py hook --todo <id> --closed-by <C>   arm the goal (only with --hook)
```

### Configuration keys

| Key                            | Default                                                                                         | Used by                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
|--------------------------------|-------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `base_branch`                  | `origin/HEAD`, else `main`                                                                      | merge bases, `d-w`, `agent-watcher`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `integration_branches`         | base branch + `main`                                                                            | `d-w` (fetch-and-cut targets)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `state_dir`                    | `.claude/state/harness`                                                                         | Phase 5 sentinels, `pr-team` runtime, `session-bookmark/notes.json`, `session-bookmark/hook.json`, `parallel2/` runs, `working-refs/` (the `/harness:working` overrides, the working-refs line files `line.txt` and `line.json`, and its gh issue cache `issues.json`), `todo-sync/` (the untracked rows and the open-issue list `open_issues.json`), `lap-stamp/laps.jsonl` (the lap-stamp mod's per-turn rows) (gitignore it)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `scratch_folder`               | `docs/_scratch/`                                                                                | the TODO inbox (`<scratch_folder>/todo-inbox/`) that the `todo-editor` agent's `add`, `sync` and `update` runs write and `todo_sync.py add --inbox` drains; independent of `artifacts.scratch`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `matrix_path`                  | `docs/_harness/pr_review_invocation_test_matrix.jsonl`                                          | `agent-watcher` matrix rows for pr-review / pr-team runs (repo data) |
| `schemas_dir`                  | `.claude/agent-schemas`                                                                         | pinned project copies of the review schemas; anything missing falls back to the plugin's `schemas/` |
| `harness_version`              | `null`                                                                                          | informational, read by nothing: the plugin version a pinned `schemas_dir` copy was synced from, recorded by hand |
| `agent_usage_path`             | `docs/_harness/agent_usage.jsonl`                                                               | `agent-watcher`: one usage row per Agent dispatch of any type or forked skill (model, tokens, runtime, fixer counts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `artifacts.*`                  | `docs/PR_REVIEWS`, `docs/PLANS`, ...                                                            | review, plan, summary and commit-message output                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `artifacts.specs`              | `docs/SPECS` (also a default `artifacts.planning_prefixes` entry)                               | spec sheets `spec-it` writes as `<date>-<slug>.md`; `write-plan` takes one as `--spec`. An override of this key, or of `artifacts.planning_prefixes`, must also list the specs folder (with a trailing `/`) in `artifacts.planning_prefixes`, else `branch-commit-msg` stops treating the sheets as planning documents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `tests.*`                      | `tests/`, common test-file pattern                                                              | review bucketing, commit grouping                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `tests.planned_registry`       | `null`                                                                                          | `plan.py` (write-plan): argv that upserts a list of registry entries into a registry; `{entries}` (required) becomes a JSON file of the entries array, `{registry}` the absolute `tests.registry` path (which must be set). `red` runs it in the throwaway tree with the plan's `registry_entries.json`, `register <id> <ITEM>` in the checkout once the item copied its tests; runs without a shell, stdin closed, PATH lookup as `worktree_setup`; its 600 s timeout kills only the launched process                                                                                                                                                                                                                                                                                                                                                                                            |
| `tests.timings`                | `null`                                                                                          | fixer briefs: a JSON report whose `tests` rows carry `file` (spelled exactly as the registry entry's `file`) and `duration` (seconds), summed per file; missing or unreadable means no runtime deferral. Stock pytest JSON reports do not match                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tests.fixer_test_seconds`     | `null` (no runtime rule)                                                                        | fixer briefs: a registered test over this many summed seconds in `tests.timings` is deferred (listed, not run; `closeout` prints it). Without usable `tests.timings` the ceiling is off and `waves` prints a `deferral:` notice                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tests.defer_flags`            | `[]`                                                                                            | fixer briefs: dotted registry-entry paths (e.g. `properties.super_slow`); `true` at one defers the test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `tests.serial_flags`           | `[]`                                                                                            | `waves`: dotted registry-entry paths (e.g. `properties.licensed`); tests `true` at one never run in two fixers of a wave, so fixers reaching tests that share a flag go to different waves (or one fixer). A deferred test holds no lock                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `review.*`                     | empty                                                                                           | Phase 1 guard suites, lens catalog, reviewer-brief rule pointers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `review.tracking_paths`        | `[]`                                                                                            | `waves`: `fnmatch` globs over repo-relative POSIX paths of tracking documents (plans, trackers); `*` crosses `/`. No fixer owns them: an issue whose files are all tracking prints as a `tracking:` row for the main session (edit, then `closeout --resolved`), and a tracking path a `fix` option names never widens a fixer's file set                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `commit_buckets`               | seven rules: review artifacts, planning, `.claude/`, `.github/workflows/`, `tests/`, `src/`, `docs/` | `c-msg`, `branch-commit-msg`, `amend-commit-msg` grouping                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `canned_messages`              | `[]`                                                                                            | `c-msg`, `branch-commit-msg`, `amend-commit-msg`, `merge-commit-msg`: the project's own canned sets, `[{"patterns": [...], "message": "..."}]`, tried in order before the built-in ones. A change takes a set's message when every changed file matches one of its patterns; a pattern holding a `/` matches the whole repo-relative path, any other the file name. fnmatch `*` crosses `/`, so `docs/*.md` also matches nested files. `message` must pass the commit-message checks (`Word(scope): summary` subject with Feature/Fix/Refactor/Test/Build/Docs/Chore, no double quotes, vendor names or filler); the load refuses a set that fails them. A file a set covers that appears or vanishes between capture and build is folded into the blocks (`harness_lib.canned_fold`), so a set should cover generated files only |
| `exclusions`                   | `.claude/review_exclusions.json`                                                                | pr-review clean-tree checks and review capture skip machine-generated files. The default path is seeded on first use (see below). Name another file to keep your own list (it must exist), or `null` to filter nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `auto_approve_python_c`        | `false`                                                                                         | `approve_python_c` hook                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `auto_title`                   | `false`                                                                                         | `merge-commit-msg` and `pr-sum` `capture`: `true` acts as `--auto-title` on every run (the developer's standing consent to rename a PR whose title fails the skill's title check); `--no-auto-title` turns it off for one run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `worktree_root`                | `~/.config/harness/worktrees/{repo}`                                                            | `d-w`, `parallel2`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `worktree_setup`               | `[]`                                                                                            | `d-w`: argv arrays run in order in each new worktree, without a shell (e.g. `[["uv", "sync"]]` builds a worktree-local `.venv`; an editable install into a shared interpreter repoints its package at the worktree). A bare program is looked up on PATH (`.cmd` shims such as `npm` included on Windows), a relative path resolves against the worktree; stdin is closed; each step is killed with its process tree after 600 s; the first failure stops the list; failures are reported, never fatal; `--no-setup` skips them; `parallel2 setup` runs them only with `--with-setup`                                                                                                                                                                                                                                             |
| `worktree_baseline`            | `[]`                                                                                            | `d-w`, `parallel2 setup --with-setup`: argv arrays run after a successful `worktree_setup` to record the test state before any change; name test files, never a directory; lookup, closed stdin and the 600 s kill match `worktree_setup`; the first failure stops the list and each later command is reported `baseline [skipped]`; failures are reported, never fatal; `--no-setup` skips them                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `attach.auto_resolve`          | `[]`                                                                                            | `a-w`: rules that settle a conflicted path without stopping for resolution (an unruled conflict stops with exit 2), and in a staged move also a dirty target path the move writes (a `worktree` rule overwrites the dirty copy after the backup, a `branch` rule keeps it and drops the worktree's change; `--committed` refuses every dirty overlap); each is `{"pattern": <fnmatch glob over the repo-relative POSIX path, case-sensitive>, "in_favor_of": "worktree" or "branch"}`, and the named side's whole file wins (a deletion included); two rules naming different sides for one path refuse as ambiguous; read from the target checkout's `harness.json`, or the main checkout's when the target checkout has none, together with `--auto-resolve` flags                                                              |
| `working_refs.max_chars`       | `120`                                                                                           | `working-refs` mod: total length of the working line; other-branch segments past it fold into a trailing ` +N`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `runlogs.dir`                  | `null` (the skill then needs `--dir`)                                                           | `check-runlogs` (newest run log; subfolders at any depth, dated archives included, are searched)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `runlogs.name_pattern`         | a name ending in `<YYYY-MM-DD>[_<HHMMSS>].txt` or `.log`                                        | `check-runlogs` (named groups `date`, optional `time`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `skills_dir`                   | `.claude/skills/`                                                                               | pr-team's per-skill-package shell trigger (pr-review's trigger finds any `skills/<name>/` folder holding a `SKILL.md`); `strap-skills` project profile: the folder holding `<name>/SKILL.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `agents_dir`                   | `.claude/agents/`                                                                               | `strap-skills` project profile: where this project keeps its own agents, beside `skills_dir`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `strap.target`                 | `project`                                                                                       | `strap-skills`: `project` writes this project's skills, `harness` writes the harness plugin's skills                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `plugins`                      | `{}`                                                                                            | Settings owned by other plugins of this marketplace, one object per plugin name; harness stores each section and the owning plugin validates it (`arc-straps`: see its README)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `docstrings.line_length`       | `110`                                                                                           | `writing-docstrings` tier command: a docstring line longer than this, indentation included, gets the `long-lines` flag                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `comments.divider_width`       | `88`                                                                                            | `writing-comments` section command: a rule or minor divider line of another length, indentation included, gets a `width` flag; at least 6                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `todo.folder`                  | `null` (feature off)                                                                            | the one key that turns TODO sync on: the project-relative folder holding the catalog and its companions. Every `todo` path below is relative to it (`..` allowed; climbing above the project root fails config load)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `todo.catalog`                 | `RepoToDo.json`                                                                                 | `todo_sync.py`, its SessionStart hook, `todo-watch`, the `working-refs` mod (its `retired_ids` hide override TODO ids) (ranked TODO catalog JSON)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `todo.catalog_schema`          | `RepoToDo.schema.json` (used when present, else the harness `plugins/harness/schemas/catalogs/TodoCatalog.schema.json`) | rule T1 (validated under the schema's own draft); `null` always uses the harness copy; a name the project sets must exist (config load fails)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `todo.stub_name`               | `_IMPL_TODO.md` (`null`: S1-S4 off)                                                             | stub file name under the research root (`artifacts.research`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `todo.top_n`                   | `10`                                                                                            | `todo-watch` `/todo` table, `todo_sync.py render`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `todo.snapshots.dir`           | `Snapshots` (`null`: T2 and `render` off)                                                       | rule T2, `todo_sync.py render` (creates the folder; writes `TODO_Snapshot.html` and `todo_live.js`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `todo.snapshots.name_pattern`  | `TODO_Snapshot_<YYYY_MMDD>.md`                                                                  | legacy: read by nothing since the snapshot page; kept so configs validate (named group `date`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `todo.research.catalog`        | `ResearchImplementationCatalog.json` (used when present; absent or `null`: S rules, T3-T5 off)  | research catalog JSON; a name the project sets must exist (config load fails)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `todo.research.anchor_pattern` | `catalog_entry: <path>#<id>`                                                                    | rules S1, S4 (named group `id`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `todo.research.ignore_folders` | `[]`                                                                                            | rule S6 (the folders holding the catalog and the snapshots are excluded automatically)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `todo.plans.pairs`             | `true`                                                                                          | rules P1-P4 over `artifacts.plans`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `todo.gh.repo`                 | `null` (the repository `gh` resolves for the checkout)                                          | `todo_sync.py untracked`, `todo_sync.py add --file-issue` and `todo_sync.py inbox put --file-issue` (`add-todo --issue`); `todo_sync.py render` links issues on the snapshot page without calling `gh`: an item's `gh_issue` source url first, else `https://github.com/<repo>/issues/N` from this key; with `null`, an issue without a source url shows plain `#N`                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `todo.gh.max_age_hours`        | `24`                                                                                            | `todo-watch` `/todo` summary age suffix (no sync rule reads it yet); `working-refs` mod: the age past which an override's issue is rechecked with `gh issue view`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `todo.rules.disabled`          | `[]`                                                                                            | `todo_sync.py check` skips these rule ids                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `todo.rules.warn_counts`       | `false`                                                                                         | warn findings count toward the drift number                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `todo.inject_context`          | `true`                                                                                          | `todo-watch` per-prompt `TODO_SYNC` line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `todo.notice.style`            | `banner`                                                                                        | how `todo-watch` shows its session-start notice (top items, then sync status): `banner` (a band above the prompt, kept until Dismiss, status line live) or `toast` (one toast, leaves on a timer)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `todo.notice.toast_seconds`    | `60` (the engine's ceiling)                                                                     | how long a `todo-watch` toast stays, above 0 and at most 60; unused with `banner`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `todo.notice.items`            | `3`                                                                                             | how many top items the `todo-watch` notice lists, by rank, 1 to 10                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

`exclusions` seeding:

- `pr_review.py capture`, `pr_review.py config` (when it prints `exclusions`), `phase4_branch_safety.py` and
  `git_status_filter_excluded.py` run without a path argument seed the file with patterns for `artifacts.reviews`,
  `artifacts.summaries`, `artifacts.scratch`, `artifacts.commit_messages`, the TODO inbox
  (`<scratch_folder>/todo-inbox`), `state_dir` and the files `matrix_path` and `agent_usage_path`.
- An existing file is never overwritten; the folders the harness writes stay exempt in memory even when the file
  (seeded by an earlier version, or your own list) lacks their rows. A run with `--exclusions-fixture` takes its
  list as given.
- Folder rows cover the whole subtree (`fnmatch` `*` crosses `/`), so point `artifacts.scratch`, `artifacts.reviews`
  and `artifacts.summaries` at dedicated folders: a broad value such as `docs` hides every docs change from the
  clean-tree check and review capture.
- When `.claude/` is not writable (a read-only checkout, or a file named `.claude`) the seed is skipped and the
  first use fails with `Exclusions file not found`: create the file by hand or set `exclusions` to `null`.
- The clean-tree check runs `git status --porcelain --untracked-files=all`, so a seeded file in an untracked
  `.claude/` matches its own pattern.

`schemas_dir` (default `.claude/agent-schemas`) pins project copies of the review schemas; anything missing
there falls back to the plugin's `schemas/`.

Two layout rules hold everywhere:

- **Data goes to the project, code stays in the plugin.** No hook or script writes under the plugin directory
  (it is a versioned cache once installed); `tests/contract/test_root_separation.py` enforces it.
- **Phase 5 sentinels are per repository.** They live under the main checkout's `state_dir`, so a fixer arming
  one from a linked worktree gates the session in the main checkout, and the reverse.

## Develop

```
python -m pip install -r requirements-dev.txt
python -m pytest tests/<area>/test_<name>.py -q
python -m ruff check plugins tests
claude plugin validate --strict plugins/<name>
claude plugin test plugins/<name>
```

To run a working copy instead of the installed release, point `CLAUDE_CODE_PLUGIN_DIRS` (user settings `env`)
at the plugin folders of a checkout.

| Path                                                | Holds                                                                                                                            |
|-----------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------|
| `plugins/harness/lib/harness_lib/`                  | importable library: config, project roots, review/commit/summary engines, validation                                             |
| `plugins/harness/{scripts,hooks}/`                  | entry points; each puts `../lib` on `sys.path`                                                                                   |
| `plugins/harness/bin/`                              | shims on the Bash PATH while the plugin is enabled (`harness-skill-api`); LF endings, mode 100755                                |
| `plugins/harness/skills/`, `agents/`                | skill and agent markdown; agents dispatch as `harness:<name>`                                                                    |
| `plugins/harness/workflows/`                        | Workflow scripts (`adversarial-review.js`, the `pr-review -a` pipeline); every agent type, model and prompt comes from `args`    |
| `plugins/harness/pages/`                            | page assets inlined by renderers: `styles/` (`shared.css` theme, `plan.css`, `todo.css`) and `components/` (`theme.js` toggle, `plan.js` and `todo.js` loaders); read at render time, never written |
| `plugins/harness/{config,schemas,rules,reference}/` | defaults + config schema, review schemas, session rules, commit format                                                           |
| `plugins/arc-straps/`                               | ArcGIS Pro toolbox skills (`arc-meta`, `arc-help-pages`) and the `plugins.arc-straps` defaults and schema; Python runs through `harness-skill-api` |
| `plugins/<mod>/hooks/`                              | TypeScript mods, each with its own `*.test.ts`                                                                                   |
| `plugins/<name>/.claude-plugin/`                    | `plugin.json` manifest and `icon.png` (square 1024x1024 PNG); every local plugin in `.claude-plugin/marketplace.json` ships both |
| `tests/`                                            | pytest suite; `make_project` builds throwaway consuming projects                                                                 |
| `docs/PROVENANCE.md`                                | where every file came from                                                                                                       |

`tests/contract/` holds the guards that keep the plugins generic: no consumer literals, no writes under the
plugin root, every `hooks.json` command resolvable.

## License

MIT; see [LICENSE](LICENSE).
