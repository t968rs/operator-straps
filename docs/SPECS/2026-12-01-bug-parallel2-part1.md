# BUG-parallel2-part1

Date: 2026-12-01

## Request

parallel2 refuses to set up a wave of read-only lanes (review or research) when the checkout sits on a
detached HEAD, such as a d-w worktree, even though such a wave cuts no worktree and stages nothing; the lanes
then get dispatched by hand without their briefs. Make read-only waves run from a detached HEAD, with no
--target needed. In the same pass, tidy the parallel2 skill: drop its REQUIRED pointer to a parallel-dispatch
skill that no longer exists, fold an independence check into its own text, give lane briefs a context section
and a statement of what the lane reports back, and close the run by handing the test suite to the developer.

## Goals

- On a detached HEAD, setup of a wave holding only read-only lanes prints the wave's dispatch rows and writes its briefs instead of refusing.
- On a detached HEAD, plan accepts a plan whose lanes are all read-only without --target, and names the run after the commit.
- Later parallel2 commands on the same detached commit find that run without --target.
- The parallel2 README says the checked-out-target requirement applies to waves holding an implement lane.
- The parallel2 skill's refusal table has a row for the target-not-checked-out refusal and its fix.
- The parallel2 skill's refusal table has a row for the detached-HEAD refusal and its fix.
- The parallel2 skill no longer requires another skill to decide whether work splits before parallel2 runs.
- The parallel2 skill's guidance on keeping work inline tells the session to investigate related failures together before splitting them.
- The parallel2 skill's guidance on keeping work inline sends lanes that share state or an invariant to different waves.
- A lane brief carries the background the plan gives that lane under its own heading.
- A lane brief states what the lane must report when it returns.
- After the last lane of a run stages, the skill tells the session to hand the full test suite run to the developer.
- The parallel2 README no longer points at the removed parallel-dispatch skill.

## Avoid

- A wave holding an implement lane never sets up from a checkout where its target branch is not checked out.
- A lane never stages into a checkout where its target branch is not checked out.
- A plan holding an implement lane is never accepted on a detached HEAD without --target.
- Runs on a checked-out branch never change their target name, state file or output.
- The lanes band never loses a run whose target is named after a commit.
