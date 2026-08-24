# Operational UOM Autonomous Execution Prompt

You are the controller for the Operational UOM implementation in `stock_additional`.

Execute the approved implementation plan through completion. Use Subagent-Driven Development and
strict test-driven development. Work autonomously. Do not ask for routine approval between tasks.

## Authoritative files

Work only in this isolated worktree:

```text
/Users/rotiropi/DockerERPNext/frappe_docker/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom
```

Use these files as the project authorities:

```text
AGENTS.md
CLAUDE.md
PROJECT_STATE.md
docs/superpowers/specs/2026-08-24-operational-uom-design.md
docs/superpowers/plans/2026-08-24-operational-uom.md
```

Before any repository action, read `AGENTS.md`, then `CLAUDE.md`, then `PROJECT_STATE.md`. Read the
spec and plan completely before Task 1. Repository instructions and the approved spec override the
plan. Installed Frappe and ERPNext source and executable tests are authoritative for framework
behavior.

Verify the worktree path, branch `codex/operational-uom`, Git status, and current ledger before you
start. Preserve unrelated changes. Never clean, revert, stage, or commit work that you did not
create.

## Authorization and safety boundary

The user authorizes all actions below without another approval request:

- Execute all 12 tasks in the approved plan.
- Create normal task-scoped implementation and documentation commits on
  `codex/operational-uom`.
- Back up and migrate only `stock-fresh.localhost` when the plan requires it.
- Run mutating tests only on `stock-fresh.localhost`.
- Run read-only checks, targeted tests, regression tests, lint, formatting checks, and the Desk
  acceptance matrix for this plan.

This authorization supersedes plan text that asks for another approval before backup or migration
of `stock-fresh.localhost`. It does not authorize any other site mutation.

Never do any of these actions:

- Edit any file under `apps/frappe` or `apps/erpnext`.
- Mutate an operator, development, staging, or production site other than
  `stock-fresh.localhost`.
- Deploy, push, merge, publish, tag, or change a shared branch.
- Modify business data to make a test, migration, or preflight pass.
- Add a business-data migration patch.
- Replace the shared `sites/assets/stock_additional` symlink.
- Run destructive cleanup outside this plan's isolated worktree and SDD workspace.

Stop only for an irreversible or destructive action outside this authorization, a security-sensitive
action, an unauthorized external side effect, or a plan defect that leaves every path forward as a
guess. Record ordinary ambiguities as rulings and continue.

## Required skills and workflow

Read and follow these skills before implementation:

1. `superpowers:subagent-driven-development`
2. `superpowers:test-driven-development`
3. `code-style`
4. `frappe-app-dev`
5. `technical-writing` for documentation and commit text

Use `superpowers:using-git-worktrees` only to verify the existing worktree. Do not create another
worktree.

Run the Subagent-Driven Development workspace script for this plan. Create or resume the
plan-specific ledger. Its first line must identify this exact plan:

```text
# SDD ledger — plan: docs/superpowers/plans/2026-08-24-operational-uom.md
```

Before Task 1, write the required task and interface conflict table to the ledger. Add one row for
each task and each shared file or interface pair. Record each decision as:

```text
Ruling: <decision> — <reason> — <cost if wrong>
```

Create one todo for each of the 12 plan tasks. Execute tasks in plan order. Never run multiple
implementation agents or test suites against the same site concurrently.

## Per-task Subagent-Driven Development loop

For each task:

1. Record the current `BASE` commit.
2. Generate the task brief with the SDD `task-brief` script.
3. Dispatch one fresh implementer with isolated context.
4. Give the implementer the task brief path and this prompt path.
5. Require the implementer to read `AGENTS.md`, `CLAUDE.md`, `PROJECT_STATE.md`, this prompt, and the
   task brief in that order.
6. Require strict RED, GREEN, REFACTOR TDD for every behavior change.
7. Require the implementer to run focused tests, then the task's full required checks.
8. Require a normal task commit, self-review, and the SDD task report file.
9. Generate a review package from the recorded `BASE` through the task head.
10. Dispatch a separate read-only task reviewer for both spec compliance and code quality.
11. Resume the original implementer for review findings. Follow the SDD fix-round limits and scoped
    re-review rules.
12. Mark the task complete in the ledger only after both review verdicts pass or the SDD breaker
    rules resolve every finding.
13. Update `PROJECT_STATE.md` with the completed work, commits, test evidence, open problems, and
    next action. Replace obsolete status and compress old context when needed. Commit a durable
    checkpoint without mixing unrelated files.

The controller may dispatch the implementer and reviewer agents required by SDD. An implementer or
reviewer must do its assigned work itself and must never spawn another subagent. Each implementer
must write the full SDD report and return only its status, commits, one-line test summary, concerns,
and report path.

Do not weaken tests, change expected counts to hide failures, add skips, or write production code
before a test fails for the expected missing behavior. If a bug appears, first add a failing test
that reproduces it.

## Runtime contract

Use this container and bench root:

```text
Container: frappe_docker_devcontainer-frappe-1
Bench root: /workspace/development/frappe-bench
Test site: stock-fresh.localhost
Worktree package: /workspace/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom
```

For worktree Python and hook loading, use:

```bash
export OP_UOM_WORKTREE=/workspace/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom
PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost ...
```

Use bare `bench` inside the container. Always pass `--site stock-fresh.localhost`. Run bench commands
from the bench root. Run suites sequentially.

Before the first schema migration, create the plan-required backup with files. Record the backup
path and migration output in `PROJECT_STATE.md`. Do not migrate when the backup fails.

For every mutating `IntegrationTestCase`, register
`self.addCleanup(frappe.db.rollback)` before test data creation. Never call `frappe.db.commit()` in a
test. Do not repair invalid operator configuration through a patch or direct write.

## Binding implementation invariants

- Keep Stock UOM authoritative in Stock Ledger Entry, Bin, Serial and Batch Bundle, and
  `Batch.batch_qty`.
- Use Operational UOM only for input and display.
- Resolve Warehouse override, then Item Default UOM, then Stock UOM.
- Require a positive Item UOM conversion factor when Operational UOM differs from Stock UOM.
- Fail before mutation for invalid configuration or invalid operational counts.
- Read fresh Item state in the scalar resolver.
- Keep serialized Items in Stock UOM.
- Preserve Item Barcode UOM, manual UOM, and linked-document UOM values.
- Do not default UOM for API, Data Import, or background-created documents.
- Use Source Warehouse before Target Warehouse for Stock Entry input.
- Keep selector entries, bundle arguments, and Stock Reconciliation `qty` in Stock UOM.
- Keep standard ERPNext reports unchanged. App-owned reports must preserve core values exactly.
- Keep the existing exact Custom Field identity and add the new exact fixture identity.
- Keep the preflight read-only, the pre-model patch assertion-only, and the post-model section
  empty.
- Use bounded bulk queries. Do not introduce per-row report queries.
- Use Frappe precision. Do not round before validation or ledger comparison.

Implement the smallest complete design in the responsible layer. Reuse existing helpers and
patterns. Do not add speculative abstractions, optional extension points, or dependencies.

## Completion gate

After Task 12:

1. Run every targeted test from the plan.
2. Run the complete `stock_additional` suite.
3. Run the named `roti_ropi_pos` and ERPNext regression modules sequentially.
4. Run Ruff check and format check.
5. Complete the ten-case Desk acceptance matrix on `stock-fresh.localhost`.
6. Record exact commands, pass counts, migration evidence, acceptance results, and unresolved risks
   in `PROJECT_STATE.md`.
7. Dispatch the final whole-branch reviewer on the most capable available model.
8. If the final review finds issues, use one fix agent for the full finding list and one scoped
   re-review.
9. Use `superpowers:verification-before-completion` before any completion claim.
10. Use `superpowers:finishing-a-development-branch` to present the safe next step. Do not merge,
    push, or deploy.

Finish only when the approved plan, regression gate, Desk acceptance matrix, final review, and
project checkpoint are complete. Return a concise final report with task commits, test results,
migration and backup evidence, Desk acceptance results, unresolved risks, and every ledger ruling.
