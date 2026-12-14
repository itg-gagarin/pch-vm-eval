# How we build an app with Claude: 8 steps

Copy this starter kit into every new app repository. Each step has an owner, a document, and a gate: don't move on until the gate is met.

## Every session: start and end with the handoff
- **Start:** open Claude Code in the app's folder. `HANDOFF.md` loads automatically, and Claude tells you where the last session stopped and what it proposes next. Say yes, or redirect it.
- **End:** type `/handoff`. Claude writes `HANDOFF.md`, updates the plan, commits and pushes. The next session, or the next person, continues from there.

## Step 0. Set up once per app (the builder)
- Use your own GitHub, Vercel and Neon accounts, registered with your ITG email, with two-step login on.
- Create a **private repository in your own GitHub account** from this starter kit, and add the DX lead as a collaborator. (Vercel's free plan can't deploy private repositories that belong to a GitHub organisation.)
- Import the repository into Vercel, create a Neon project, and put the database connection string in Vercel's environment variables. Never put it in a file.
- Fill in the "This app" section of `CLAUDE.md`.

## Step 1. Brief (app owner, about 30 minutes) → `docs/BRIEF.md`
Prompt in Claude: *"Interview me to fill in BRIEF.md. Ask one question at a time."* Choose the app's level (1, 2 or 3).
**Gate:** your manager agrees the app is worth building.

## Step 2. Spec (owner + Claude) → `docs/SPEC.md`
Prompt in Claude Code: *"Read BRIEF.md and SPEC.md. List every gap or question before we build."* Answer each question in the spec, including the Data section.
**Gate:** no open questions. Every rule has a "done when" check, and every screen says who can see and edit it.

## Step 3. Plan (Claude Code) → `docs/PLAN.md`
Prompt: *"Read CLAUDE.md and SPEC.md. Write PLAN.md as small slices, with screens, tables and risks. Don't write code yet."*
**Gate:** the owner approves the plan.

## Step 4. Build one slice (Claude Code) → code, tests, `README.md`
Prompt: *"Build slice 1 from PLAN.md on a new branch. Add a test for every rule. Open a pull request and give me the Vercel preview link."*
**Gate:** the automatic tests pass and the preview link works.

## Step 5. Test (owner + 1–2 users) → `docs/TEST.md`
Use the preview link with made-up data. Tick each check, with your name and the date. If something fails, describe what you did, what you expected and what happened, and give that to Claude Code.
**Gate:** every check for this slice is ticked.

## Step 6. Review (reviewer)
Prompt in a new Claude Code session: *"Review this pull request against CLAUDE.md and SPEC.md. List anything that breaks a rule."* The named reviewer then approves the pull request.
**Gate:** the pull request is approved by the named reviewer.

## Step 7. Release (the builder) → `CHANGELOG.md`
Merge the pull request, and Vercel publishes it. The builder sets the production secrets in Vercel, never Claude. Claude drafts the `CHANGELOG.md` entry in plain words and the owner approves it. Then tell the users.

## Step 8. Improve (everyone)
Feedback becomes the next small slice. Go back to step 2 and update the spec first, then plan, build, test, review and release.

## Never
- Never paste passwords, customer data or employee data into Claude. Use made-up examples.
- Never let Claude Code connect to production.
- Never write to SAP.
