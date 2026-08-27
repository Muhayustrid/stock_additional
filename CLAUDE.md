# CLAUDE.md

Claude Code entry point for `stock_additional`. This file points at the canonical rules; it does not
restate them.

## Read first

1. `AGENTS.md` in this repository — canonical rules for this app: ownership, the fail-closed barcode
   contract, hook shape, migration and preflight invariants, testing. It overrides skills.
2. This `CLAUDE.md` file — repository entry point and navigation rules.
3. `PROJECT_STATE.md` — active goal, progress, evidence, open problems, and next action. Read it
   before touching code. Verify it against Git and executable tests. Correct it when evidence
   conflicts with the checkpoint.

Read `../roti_ropi_pos/PROJECT_STATE.md` only when a task needs cross-app extraction history.

Installed Frappe and ERPNext source, plus executable tests, are authoritative on framework behaviour.

## Navigation

`.codegraph/` exists, so start with `codegraph_explore` — one call returns verbatim line-numbered
source plus callers, callees, and blast radius. Then read the exact files you will change. Fall back
to Grep/Glob/direct reads when the index is stale or incomplete, or when you need detail it does not
carry. Do not scan the repository broadly.

## Repository safety

This app is implementation-clean. Preserve unrelated user changes and untracked work; never revert,
stage, or clean anything you did not create. Commit, push, migrate, and deploy each need explicit
approval per `AGENTS.md`, and an approval never generalizes to another task or site.

The app owns its `Stock Additional` Workspace and Workspace Sidebar. Create and update both through
app JSON import only; never save them from application code or edit ERPNext's `Stock` navigation.

## Subagents

Give a subagent a narrow task brief plus the relevant slice of the checkpoint. Never paste accumulated
session history, and never make it rediscover the repository. Reserve the most capable model for
reviewer roles.

## Verification

No completion claim without fresh command output and a review of the intended diff. Run targeted
modules before broad suites, inside the devcontainer from the bench root, against the site the
checkpoint names. Never run two suites concurrently against one site.

## Progress updates

Update `PROJECT_STATE.md` after meaningful progress, a decision, a verification result, a blocker,
or a handoff. Replace obsolete status. Compress old progress when the file grows. Keep decisions,
evidence, open problems, and the next action.
