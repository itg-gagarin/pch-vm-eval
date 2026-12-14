---
description: Write HANDOFF.md so the next session can continue exactly where this one stopped. Run it at the end of every session.
allowed-tools: Read, Write, Edit, Bash(git status *), Bash(git log *), Bash(git diff *), Bash(git branch *)
---

Write the session handoff now. Follow these steps in order.

1. **Collect the facts.** Don't rely on memory alone:
   - run `git status`, `git branch --show-current` and `git log --oneline -15`
   - read `docs/PLAN.md` (which slice we're on) and `docs/TEST.md` (which checks pass or fail)
   - note any pull request or Vercel preview link opened this session
2. **Overwrite `HANDOFF.md`** in the project root with the template below, filled in. Keep it under 80 lines. Write in plain English for a reader who doesn't read code.
3. **Update the other documents if needed:**
   - mark the slice status in `docs/PLAN.md`
   - log any decision made this session in `docs/DECISIONS.md`
   - add any answered question to `docs/SPEC.md`
4. **Never write secrets** (passwords, keys, connection strings) or real personal data into `HANDOFF.md`.
5. **Commit `HANDOFF.md`** on the current branch (never on `main`) with the message `handoff: <date>`. If other files have uncommitted changes, list them under "Uncommitted work" and ask the user whether to commit them too. Then push the branch, so whoever opens the next session gets it.
6. **Finish** by telling the user, in three lines or fewer, what the next session will do first.

$ARGUMENTS

Template for `HANDOFF.md`:

```markdown
# Handoff: [app name]
Written: [date and time] · Branch: [branch] · Step: [1–8, from HOW-WE-WORK.md] · Slice: [number and name]

## Where we are
[2–3 sentences: what works now, and what the user can try on the preview link.]

## Done this session
- [change, in user terms]

## Not finished
- [what's half done, and how far it got]

## Next steps (in order)
1. [the first thing the next session should do]
2. ...

## Decisions made
- [decision, and why] (also in docs/DECISIONS.md)

## Open questions for the owner
- [question]

## Watch out
- [failing tests, known bugs, limits close to being hit]

## Uncommitted work
- [files, or "none"]

## Links
- Preview: [link] · Pull request: [link]
```
