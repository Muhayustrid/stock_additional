# CLAUDE.md

Claude Code entry point for `stock_additional`. This file points at the canonical rules; it does not
restate them.

## Read first

1. `AGENTS.md` in this repository — canonical rules for this app: ownership, the fail-closed barcode
   contract, hook shape, migration and preflight invariants, testing. It overrides skills.
2. `../roti_ropi_pos/PROJECT_STATE.md` — current cross-app extraction state. Read it when resuming
   project work, before touching code. Verify it against `git status` and executable tests; when it
   conflicts with verified evidence, correct the file.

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

## Subagents

Give a subagent a narrow task brief plus the relevant slice of the checkpoint. Never paste accumulated
session history, and never make it rediscover the repository. Reserve the most capable model for
reviewer roles.

## Verification

No completion claim without fresh command output and a review of the intended diff. Run targeted
modules before broad suites, inside the devcontainer from the bench root, against the site the
checkpoint names. Never run two suites concurrently against one site.
