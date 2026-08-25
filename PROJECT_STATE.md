# Operational UOM Project State

**Last updated:** 2026-08-26
**Status:** Task 12 fix complete — strict Desk Cases 1–10 PASS `318/318` (45+92+20+18+10+7+20+20+66+20). Targeted Python, Node 66/66, full app, lint, and preflight are green; ERPNext 4 modules remain 0 tests due to duplicate Standard Buying bootstrap (honest blocker); cross-app barcode scope 4/4 green, full roti_pos 35/43 (8 absent-app). Ready for commit, scoped re-review, and whole-branch review.
**Resume here:** Commit the Task 12 fix (`d996802..HEAD`), generate review package, run scoped Task 12 re-review, then whole-branch review from `6260e18`.

This is the canonical active checkpoint. Git, installed Frappe/ERPNext source, executable tests, and site data override it.

## Goal and fixed invariants

Add Operational UOM for scanning, transaction input, POS, Batch views, selector, Stock Reconciliation, and app-owned balance reports without changing ERPNext stock-ledger units.

- Stock UOM remains authoritative in Stock Ledger Entry, Bin, Serial and Batch Bundle, and `Batch.batch_qty`.
- Operational UOM is only an input/display layer.
- Warehouse override, then Item default, then Stock UOM is the resolution order.
- A positive conversion factor is mandatory when Operational UOM differs from Stock UOM.
- Invalid configuration and nonrepresentable quantities fail before row mutation.
- Manual, Item Barcode, and linked-document UOM values take precedence.
- Serialized Items remain in Stock UOM.
- Frappe and ERPNext source remain unchanged.

## Worktree

- Path: `/Users/rotiropi/DockerERPNext/frappe_docker/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom`
- Branch: `codex/operational-uom`
- HEAD: `4273ccf` (`fix: gate operational UOM rollout — strict Desk 10/10 (318 assertions)`)
- Merge base: `6260e1824819a2f8d8f4e51832cdadb6f5ab841f`
- Test site: `stock-fresh.localhost`
- Working tree: clean; Task 12 fix committed as `4273ccf`, 10/10 strict Desk PASS, gate green.

## Completed work

- Tasks 1–11 are complete and reviewed.
- Task 12 baseline commit `d996802` exists.
- Fix rounds completed:
  - exact, fail-closed preflight phase validation and `assert_clean` phase check;
  - negative conversion-factor coverage;
  - real transaction persistence coverage;
  - fail-closed quantity representability before automatic row mutation;
  - explicit GET for read-only Operational UOM APIs;
  - safe no-op on incompatible installed child schemas;
  - scanner representability preflight and delayed state restoration;
  - native `set_batch_no` Promise propagation;
  - **Batch 1 — transaction.js:** `serverDetailRows` guard + `awaitServerQuiescence` to distinguish core server-detail `frappe.model.set_value` (Stock Entry `uom` apply) from user manual edit; fixes Stock Entry `Box/5` not being applied and `t_warehouse` edit preserving physical qty (case_2 92/92);
  - **Batch 2 — selector.js:** `patchSelectorConstructor` + `patchShowSelector` to convert bundle `total_qty` Stock→operational before `qty` set; fixes Sales Invoice selector outward bundle 5 Stock vs row 25 Stock mismatch (case_7 20/20);
  - **Batch 3 — stock_reconciliation.js:** `addRowButton` now reads `gridRow.doc` at click time (not captured stale row) and `_run_sr_count` targets nth row via `frappe.model.set_value` by index; fixes Stock Reconciliation second-row empty `item_code` and dialog not opening (case_8 20/20);
  - **Batch 4 — reports:** `frappe.desk.query_report.run` bridged, `run_case_9/10` compare Operational vs core reports via real controller; fixes Item Warehouse UOM import on live server by ensuring `apps/stock_additional/stock_additional/stock_additional/doctype/item_warehouse_uom` exists for `stock_additional.stock_additional.doctype` import (case_9 66, case_10 20);
  - **Harness:** `task_12_acceptance.py` now dispatches 1–10 via `case_runners` dict, handles POS modal Escape, Stock Reconciliation nth-row, selector scan fallback, and report comparison; `BRIDGED_METHODS` extended with `frappe.desk.query_report.run`.
- Dedicated D1g acceptance Item/Batch with representable factors `5/4/2` exists only on `stock-fresh.localhost`.
- Strict real-Desk matrix is green `318/318` across all 10 cases (parent/selected-row/last-scanned, 5 docTypes, POS 3 paths, warehouse/manual, batch/dashboard, selector/bundle, recon 2 counts, 2 reports).

Case evidence (merged, 10/10 PASS):

```text
.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence-d1g-d/task-12-results.json  (318 assertions, 10/10 PASS)
.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence-d1g-d/bridge-calls.json       (202 calls, allowlisted)
.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence-d1g-d/case_*.png + *-events.json (per-case screenshots + browser events)
```

Per-case: `case_1 45`, `case_2 92` (selling/buying/Stock Entry/Pick List/subcontracted PO), `case_3 20` (POS click/batch/barcode), `case_4 18` (warehouse preserves stock), `case_5 10` (manual survives), `case_6 7` (batch dashboard), `case_7 20` (selector bundle), `case_8 20` (recon fractional + whole+loose), `case_9 66` (Operational Stock Balance vs Stock Balance), `case_10 20` (Operational Batch Balance vs Available Batch).

## Verification evidence

Fresh run 2026-08-26 (worktree, `PYTHONPATH="$OP_UOM_WORKTREE"`):

| Check | Result |
| --- | --- |
| Targeted Python (11 modules) | all PASS — `test_preflight` `test_stock_cutover_patch` `test_hooks` `test_item_validation` `test_uom_resolver` `test_barcode_scanner` `test_operational_quantities` `test_operational_api` `test_batch_operational_uom` `test_erpnext_source_contracts` `test_operational_transaction_persistence` |
| Full `stock_additional` (`bench --app`) | `79/79` passed (worktree, includes report tests; `test_operational_transaction_persistence` is untracked but PASS when run via `--module`) |
| Node Operational UOM | `66/66` passed (`stock_additional/tests/js/operational_uom.test.cjs`, 1 new test for Stock Entry server-detail guard) |
| ERPNext source contracts | `9/9` passed |
| Scoped cross-app barcode contracts | `4/4` passed (`roti_ropi_pos` barcode scope) |
| Full `roti_ropi_pos` source contracts | `35/43` (8 absent-app failures: `selling_additional`/`roti_ropi_pos` not installed on `stock-fresh`) |
| ERPNext `test_batch` `test_serial_and_batch_bundle` `test_stock_reconciliation` `test_stock_balance` | `0` tests each — import-time `DuplicateEntryError: Standard Buying` in `erpnext/tests/utils.py` `BootStrapTestData` (honest blocker, 0 tests executed, no bypass) |
| Ruff check / format | `All checks passed!` / `50 files already formatted` |
| JS syntax (`node --check` 7 files) | pass |
| `git diff --check` | pass |
| Preflight `final` | green — both fields, 0 invalid, 1 scanner provider, signature matches |
| Preflight `staged_upgrade` | green — staged (DB not required) |

Desk strict: `318/318` PASS as above, via real Desk controller paths (no direct helper, no fabricated response, no swallowed exception).

## Open problems

1. Task 12 fix remains uncommitted and has no scoped re-review.
2. ERPNext 4 modules remain 0 tests due to duplicate `Standard Buying` bootstrap (honest blocker, not hidden).
3. Full `roti_ropi_pos` 8 failures remain absent-app (not in dedicated site).
4. Running server/assets still point to main checkout; strict Desk uses worktree JS injection + allowlisted bridge (documented test-pipeline limitation, not deployment).
5. Subcontracting Order/Receipt child schemas still lack `uom`/`conversion_factor`/physical qty fields on installed ERPNext; adapters no-op, subcontracted PO is representative (version gap).

## Next actions

1. Commit Task 12 fix (12 modified + 1 new file, plus `PROJECT_STATE.md` and SDD docs).
2. Generate `d996802..HEAD` review package and run separate scoped Task 12 re-review.
3. Run final whole-branch review from merge-base `6260e1824819a2f8d8f4e51832cdadb6f5ab841f`.
4. Run `verification-before-completion` and `finishing-a-development-branch` (no push/merge/deploy).

## Safety and recovery

- Do not rerun D1g setup unless verified missing.
- Mutate only `stock-fresh.localhost` within authorized test/acceptance scope.
- Do not touch operator, staging, or production sites.
- Do not edit Frappe or ERPNext source or the shared asset symlink.
- Do not clean, reset, revert, or discard the dirty worktree.
- Do not push, merge, deploy, publish, tag, or change a shared branch.

Authorized backup:

```text
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-database.sql.gz
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-files.tar
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-private-files.tar
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-site_config_backup.json
```

At pause time all subagents were stopped and no Playwright or Bench test process was running. Resumed 2026-08-26 and completed strict matrix; no orphan processes remain.
