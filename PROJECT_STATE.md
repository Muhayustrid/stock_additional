# Operational UOM Project State

**Last updated:** 2026-08-25
**Status:** Task 1 of 12 is complete and independently reviewed. The dedicated test site has the new child DocType and Item table field.
**Resume here:** Continue the canonical SDD loop with Task 2 from base commit `d8ddc4a`.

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

- Task 1 complete: `e7ce724` adds `Item Warehouse UOM`, the exact
  `Item-custom_warehouse_uoms` fixture, and the second exact fixture hook.
- Fix round 1 complete: `d8ddc4a` strengthens the exact model, fixture, and controller import
  contracts. Independent scoped re-review passed both findings with no new breakage.
- Installed Frappe required two minimal additions omitted by the plan snippet: the conventional
  child controller module and `"doctype": "Custom Field"` on the new fixture record.
- The plan-specific SDD ledger records the complete task/interface conflict table and all autonomous
  rulings at `.superpowers/sdd/2026-08-24-operational-uom/progress.md`.
- Tasks 2–12 remain and must continue serially with a fresh implementer and independent review per
  task.

## Verification evidence

Baseline on `stock-fresh.localhost` at base commit `6260e18`:

- `bench --site stock-fresh.localhost run-tests --app stock_additional`
- 35 integration tests passed.
- 22 unspecified-category tests passed.
- Zero failures.

The baseline ran inside `frappe_docker_devcontainer-frappe-1` from
`/workspace/development/frappe-bench`.

Task 1 verification on `stock-fresh.localhost`:

- RED: `stock_additional.tests.test_hooks` ran 5 tests with two expected failures for the missing
  child model and fixture.
- GREEN: `stock_additional.tests.test_hooks` passed 7 tests; shell contracts passed 1 integration
  and 7 unspecified-category tests.
- Controlled mutation checks proved the exact model, fixture, and controller import assertions fail
  on three representative regressions.
- Ruff check and format check passed for the changed Python files.
- Backup with files completed before migration at prefix
  `/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260824_232351-stock-fresh_localhost`.
- Migration completed after adding the two installed-framework requirements. Read-only metadata
  verification returned `fieldtype=Table`, `options=Item Warehouse UOM`, `istable=1`, and module
  `Stock Additional`.

## Open problems and decisions

- The legacy hook text in `AGENTS.md` still describes one fixture; the approved Operational UOM
  spec and execution prompt require exactly two. The SDD ledger records this disagreement and the
  ruling used for this branch.
- Task 12 must keep `staged_upgrade` cold-schema safe: it may check the new on-disk fixture contract,
  but only `final` may require/query the newly synced field and child table.
- Task 4 must normalize absent/non-object scanner context and mark explicit Item Barcode UOM before
  standard row handlers can apply defaults. Tasks 3/5 and 10/11 carry additional parity and installed
  core-contract rulings in the ledger.
- Backup and migration authorization applies only to `stock-fresh.localhost`. Production/operator
  migrate, deploy, push, merge, publish, and business-data changes remain unauthorized.

## Next actions

1. Generate the Task 2 brief from base `d8ddc4a` and dispatch a fresh implementer.
2. Implement the scalar resolver and Item validation through strict RED-GREEN-REFACTOR.
3. Add the four-query bulk resolver, fresh-state tests, and scalar/bulk equality tests.
4. Run the Task 2 focused modules, commit, package the full task range, and dispatch an independent
   spec-and-quality reviewer.

## Checkpoint maintenance

- Update this file after meaningful progress, a decision, a verification result, a blocker, or a
  handoff.
- Replace obsolete current-state text. Do not append an unlimited activity log.
- When this file grows, summarize completed work. Keep decisions, evidence, open problems, recovery
  facts, and the next action.
- Never use this file alone as proof that work is complete.
