"""PR title check shared by merge-commit-msg and pr-sum, and the ``gh pr edit`` call of ``--auto-title``.

A title heads a commit subject when it is one non-empty line of ASCII that is not just the branch name with
its hyphens or underscores turned into spaces (the default ``gh`` derives from a branch; it loses version
dots). The conventional rule (pr-sum) adds the ``Word(scope): summary`` shape: a word of letters, an
optional scope, a colon and a non-empty summary (the type is not checked against a type list). The headline
rule (merge-commit-msg, both modes) adds three checks instead: the first letter is upper-case, the title
does not start with a digit, and it does not end in one of ``HEADLINE_SEPARATORS``, which marks an
unfinished title; a capitalized ``Word(scope): summary`` title with no trailing separator passes it but is
not required, and a lower-case type (``feat:``, ``fix(x):``) is refused as not capitalized. pr-sum keeps the
conventional rule alone, so a title pr-sum accepts can still fail the headline rule. ``change_pr_title``
applies the conventional rule unless its caller passes ``conventional=False``; ``headline=True`` adds the
headline rule on top of whichever of the two is on.
"""
from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import List, Optional

from harness_lib.commit_txt import subject_parts

_SLUG_SPLIT = re.compile(r"[-_/\s]+")
CONVENTIONAL = ("is not a Word(scope): summary subject (Conventional-Commit shape: a word, an optional "
                "scope, a colon and a non-empty summary)")
HEADLINE_SEPARATORS = "-_:/.,;"


class TitleError(RuntimeError):
    """A new PR title was refused, or ``gh pr edit`` could not set it."""


def _tokens(text: str) -> List[str]:
    return [t for t in _SLUG_SPLIT.split(text.casefold()) if t]


def headline_defect(title: str) -> Optional[str]:
    """The headline rule's defect of a non-empty ``title``: a leading digit, a first letter that is not
    upper-case, or a trailing separator; None when it has none."""
    text = title.strip()
    if text[:1].isdigit():
        return "starts with a digit"
    first = next((c for c in text if c.isalpha()), "")
    if not first:
        return "holds no letter"
    if not first.isupper():
        return "is not capitalized (its first letter is not upper-case)"
    if text[-1] in HEADLINE_SEPARATORS:
        return f"ends in the separator {text[-1]!r}, which marks an unfinished title"
    return None


def title_defect(title: str, head: str, conventional: bool = False,
                 headline: bool = False) -> Optional[str]:
    """Why ``title`` cannot head a commit subject, as a predicate phrase; None when it can.

    The empty, one-line, ASCII and branch-name checks always run first; ``headline`` adds
    ``headline_defect`` and ``conventional`` the ``Word(scope): summary`` shape.
    """
    if not title.strip():
        return "is empty"
    if "\n" in title or "\r" in title:
        return "spans more than one line"
    if not title.isascii():
        found = "".join(sorted({c for c in title if not c.isascii()}))
        return f"holds non-ASCII characters {found!r}"
    if _SLUG_SPLIT.search(head) and _tokens(title) == _tokens(head):
        return "reads as the branch name"
    shaped = headline_defect(title) if headline else None
    if shaped:
        return shaped
    if conventional:
        kind, _, summary = subject_parts(title)
        if kind is None or not summary:
            return CONVENTIONAL
    return None


def title_problem(pr: int, title: str, head: str, conventional: bool = False,
                  offer_auto_title: bool = True, headline: bool = False) -> Optional[str]:
    """``title_defect`` as a problem line naming PR ``pr``, the defect and the ways out; None when
    there is none.

    ``offer_auto_title`` False drops the ``--auto-title`` way out, for a command that does not take the flag.
    """
    defect = title_defect(title, head, conventional, headline)
    if defect is None:
        return None
    fix = f"retitle it with gh pr edit {pr} --title"
    if offer_auto_title:
        fix += ", or rerun with --auto-title"
    return f"PR #{pr} title {title!r} {defect}; {fix}"


def change_pr_title(pr_no: int, new_title: str, repo: Path, head: str, conventional: bool = True,
                    headline: bool = False) -> None:
    """Set PR ``pr_no``'s title to ``new_title`` with ``gh pr edit``, run in ``repo``.

    Raises ``TitleError`` before any call when ``new_title`` fails a rule that is on (the conventional
    one unless ``conventional=False``, plus the headline one when ``headline``; ``head`` is the PR's
    branch name, for the branch-name rule), and when ``gh`` is missing or fails.
    """
    defect = title_defect(new_title, head, conventional, headline)
    if defect is not None:
        raise TitleError(f"new title {new_title!r} {defect}")
    try:
        done = subprocess.run(["gh", "pr", "edit", str(pr_no), "--title", new_title], cwd=repo,
                              capture_output=True, text=True, encoding="utf-8", errors="replace")
    except FileNotFoundError as exc:
        raise TitleError("gh is not installed or not on PATH") from exc
    if done.returncode != 0:
        detail = done.stderr.strip() or done.stdout.strip()
        raise TitleError(f"gh pr edit {pr_no} failed: {detail}")
