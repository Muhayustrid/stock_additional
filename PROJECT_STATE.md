# Operational UOM Project State

**Last updated:** 2026-08-25
**Status:** Design, implementation plan, and autonomous execution prompt are complete. Implementation has not started.
**Resume here:** Execute the canonical prompt with Subagent-Driven Development and start Task 1.

This file is the active checkpoint for `stock_additional`. Read `AGENTS.md`, then `CLAUDE.md`, then
this file before work starts. Git, installed source, executable tests, and site data override this
checkpoint.

## Current goal

Add an Operational UOM layer without changing ERPNext source or stock-ledger units.

The feature must support scanning, manual transaction input, ERPNext Point of Sale, Batch displays,
Batch selection, Stock Reconciliation, and app-owned stock balance reports.

## Worktree

- Repository: `stock_additional`
- Branch: `codex/operational-uom`
- Path: `.worktrees/operational-uom`
- Base commit: `6260e18` (`chore: ignore local worktrees`)
- Approved design commit: `a53b862` (`docs: approve operational UOM design`)
- Test site: `stock-fresh.localhost`

## Fixed invariants

- Stock UOM remains the only unit stored in Stock Ledger Entry, Serial and Batch Bundle, Bin, and
  `Batch.batch_qty`.
- Operational UOM is an input and display unit. It never becomes a second stock balance.
- A positive Item UOM conversion factor is mandatory when Operational UOM differs from Stock UOM.
- Invalid configuration fails before a scan or transaction row changes.
- Explicit user choices, Item Barcode UOM, and linked-document UOM values take precedence.
- Serialized Items remain in Stock UOM.
- ERPNext and Frappe source files remain unchanged.

## Accepted decisions

- Extend `stock_additional`. Do not create another app.
- Keep `Item.custom_default_uom_warehouse` as the global Default UOM.
- Add `Item Warehouse UOM` and `Item.custom_warehouse_uoms` for optional Warehouse overrides.
- Resolve UOM in this order: Warehouse override, Item Default UOM, Stock UOM.
- Use one server resolver and thin interface adapters.
- Keep standard ERPNext reports unchanged.
- Add Operational Stock Balance and Operational Batch Balance as app-owned reports.
- Keep Stock Reconciliation `qty` and selector bundle entries in Stock UOM.
- Use mixed display for positive whole-number UOM remainders.
- Add no business-data migration patch.

## Current progress

- Traced installed ERPNext scanner, transaction controller, Point of Sale, Batch, selector, Stock
  Reconciliation, Stock Balance, and Available Batch Report paths.
- Confirmed Frappe runs new-style handlers before the parent controller and waits for server calls.
- Selected per-form controller wrappers through `doctype_js` instead of core edits or independent
  Client Scripts.
- Confirmed worktree Python loads with `PYTHONPATH` inside the devcontainer.
- Confirmed `doctype_js` and `page_js` load from the imported worktree package. Shared asset symlinks
  do not need changes.
- Wrote and self-reviewed `docs/superpowers/plans/2026-08-24-operational-uom.md`.
- Split implementation into 12 test-first tasks with exact files, interfaces, commands, expected
  RED and GREEN results, and commit boundaries.
- Added explicit safety rules for Stock Reconciliation scans, fixture ordering, fresh resolver
  reads, bounded report queries, permissions, backups, and rollback evidence.
- The user authorized the implementation-plan commit on 2026-08-25.
- The user selected Subagent-Driven Development and authorized autonomous execution on 2026-08-25.
- The user authorized backup and migration of `stock-fresh.localhost` without another approval.
- Added the canonical execution prompt at
  `docs/superpowers/prompts/2026-08-25-operational-uom-execution.md`.

## Verification evidence

Baseline on `stock-fresh.localhost` at base commit `6260e18`:

- `bench --site stock-fresh.localhost run-tests --app stock_additional`
- 35 integration tests passed.
- 22 unspecified-category tests passed.
- Zero failures.

The baseline ran inside `frappe_docker_devcontainer-frappe-1` from
`/workspace/development/frappe-bench`.

Plan verification on 2026-08-25:

- Checked all 20 design sections against implementation tasks.
- Checked the plan for prohibited placeholders.
- Checked interface, function, field, report, and file-name consistency.
- Ran staged `git diff --check` with no whitespace errors.
- No implementation or mutating test ran during the documentation-only planning step.

## Open problems and decisions

- Implementation has not started.
- Use Subagent-Driven Development with strict RED-GREEN-REFACTOR TDD.
- Backup and migration authorization applies only to `stock-fresh.localhost`.
- Production or operator-site migrate, deploy, push, merge, and business-data changes remain
  unauthorized.

## Next actions

1. Read `docs/superpowers/prompts/2026-08-25-operational-uom-execution.md`.
2. Initialize the plan-specific SDD workspace and ledger.
3. Run the mandatory preflight conflict table.
4. Start Task 1 with a fresh implementer.

## Checkpoint maintenance

- Update this file after meaningful progress, a decision, a verification result, a blocker, or a
  handoff.
- Replace obsolete current-state text. Do not append an unlimited activity log.
- When this file grows, summarize completed work. Keep decisions, evidence, open problems, recovery
  facts, and the next action.
- Never use this file alone as proof that work is complete.
