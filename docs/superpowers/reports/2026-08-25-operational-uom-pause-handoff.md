# Operational UOM Pause Handoff — SUPERSEDED 2026-08-26

**Date:** 2026-08-25 (paused) → **2026-08-26: resumed and completed strict matrix 10/10 PASS (318/318)**
**State:** Paused by user request → **Resumed 2026-08-26, all 10 strict Desk cases PASS, gate green except honest ERPNext duplicate blocker (see PROJECT_STATE.md). This handoff is retained for audit; PROJECT_STATE.md is now canonical.**
**Worktree:** `/Users/rotiropi/DockerERPNext/frappe_docker/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom`
**Branch:** `codex/operational-uom`
**HEAD:** `d996802` (`test: gate operational UOM rollout`)

This is the durable handoff for the paused Operational UOM implementation. It supplements
`PROJECT_STATE.md`; Git, executable tests, installed Frappe/ERPNext source, and site data remain
authoritative.

## What was completed

- Tasks 1–11 are complete and reviewed.
- Task 12 reached fix round 1 after the whole-branch review found save-time quantity drift,
  fail-open preflight phases, incomplete regression evidence, and a non-strict Desk matrix.
- The Task 12 fix currently in the working tree:
  - accepts only exact preflight phases `staged_upgrade` and `final`;
  - verifies `assert_clean()` receives the requested phase;
  - covers negative conversion factors;
  - adds a real transaction persistence regression;
  - fails closed when an automatically derived Operational Qty cannot be represented at the
    configured field precision;
  - makes Operational UOM GET APIs explicit;
  - keeps adapters inactive on installed child schemas that lack the required UOM and authoritative
    physical-quantity fields;
  - adds scanner representability preflight before core row mutation;
  - waits for the native asynchronous `set_batch_no` update instead of resolving early and hiding
    its failure;
  - restores only invocation-owned scanner fields after delayed ERPNext callbacks settle.
- A dedicated acceptance fixture was created only on `stock-fresh.localhost`:
  - Item `OP-UOM-D1G-ACCEPT-BATCH`;
  - Batch `OP-UOM-D1G-ACCEPT-BATCH-001`;
  - Stock UOM `Nos`;
  - global `Box = 5`, `Finished Goods - SFC` override `Set = 4`, and `Stores - SFC` override
    `Pair = 2`.
- Strict Desk Case 1 now passes all `45/45` assertions across parent Warehouse, selected row
  Warehouse, and last-scanned Warehouse. The scanner/resolver responses, final batch, UOM,
  conversion factor, Operational Qty, and physical Stock Qty are all asserted.

Durable Case 1 evidence:

```text
.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence-d1g-d/task-12-results.json
.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence-d1g-d/bridge-calls.json
.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence-d1g-d/case_1-parent.png
.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence-d1g-d/case_1-selected_row.png
.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence-d1g-d/case_1-last_scanned.png
.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence-d1g-d/case_1-PASS-events.json
```

## What is healthy

The latest recorded broad evidence before the final Case 1 scanner adjustment was:

- targeted Python modules: `147/147` passed;
- full `stock_additional`: `155/155` passed;
- Node Operational UOM: `64/64` passed at Stage D1g-A;
- ERPNext source contracts: `9/9` passed;
- scoped cross-app barcode ownership/provider contracts: `4/4` passed;
- Ruff check, Ruff format check, JavaScript syntax checks, and `git diff --check`: passed;
- final preflight: green with both exact fields, one scanner provider, matching signature, and zero
  invalid configured UOM rows.

The current JavaScript test file contains 65 test definitions after the latest D1g-D regression.
That complete Node suite and all broad suites have **not** been rerun after the latest scanner edit,
so the earlier counts must not be presented as verification of the paused working tree.

## Problems and limitations

1. **Task 12 is not complete.** Cases 2–10 are `PENDING`. The strict harness currently implements
   and dispatches only `run_case_1()`.
2. **The latest Task 12 fix is uncommitted.** The branch remains at `d996802`; the working tree is
   intentionally dirty and must not be cleaned or reset.
3. **Fresh completion verification is missing.** Targeted Python, the 65-test Node suite, the full
   app suite, lint, preflight, and cross-app gates must be rerun after Cases 2–10 and the final code
   settle.
4. **Four requested ERPNext modules are safety-blocked during discovery.** Their import-time
   bootstrap tries to insert duplicate `Standard Buying`, writes master/settings data, and commits.
   Each module executed zero tests. `--skip-test-records` also executes zero tests. Do not hide this
   with a custom collision bypass, do not edit ERPNext, and do not rewrite site data.
5. **The full `roti_ropi_pos.tests.test_source_contracts` module has eight unrelated failures**
   because Mobile POS/selling apps are absent from the dedicated site. Only the exact barcode scope
   is currently green at `4/4`.
6. **Desk acceptance uses an ignored worktree bridge and exact worktree JavaScript injection.** The
   running server and shared assets point to the main checkout, which lacks the worktree DocType
   package/assets. The bridge executes real installed methods under the worktree `PYTHONPATH` and
   records every allowlisted request; it must never fabricate responses, call an Operational UOM
   helper directly as acceptance, swallow exceptions, or use a report overlay.
7. **Installed-version subcontracting gap:** dedicated Subcontracting Order/Receipt child schemas
   lack `uom`, `conversion_factor`, and an authoritative physical-quantity field. Those adapters
   safely no-op. A subcontracted Purchase Order is the compatible representative workflow; this is
   a recorded version gap, not proof that the dedicated schemas support Operational UOM.

## Current working tree

The following application files are modified and uncommitted:

```text
PROJECT_STATE.md
docs/superpowers/plans/2026-08-24-operational-uom.md
stock_additional/migration/preflight.py
stock_additional/public/js/operational_uom/scanner.js
stock_additional/public/js/operational_uom/transaction.js
stock_additional/tests/fixtures.py
stock_additional/tests/js/operational_uom.test.cjs
stock_additional/tests/test_batch_operational_uom.py
stock_additional/tests/test_operational_quantities.py
stock_additional/tests/test_preflight.py
stock_additional/tests/test_operational_transaction_persistence.py (untracked)
```

This handoff file and the `AGENTS.md` reference are additional documentation changes requested at
pause time.

## Next objective

Resume Task 12 fix round 1 from the strict Desk matrix, without repeating setup or Case 1
investigation.

1. Read `AGENTS.md`, `CLAUDE.md`, `PROJECT_STATE.md`, the execution prompt, and this handoff in that
   order.
2. Verify the worktree, branch, dirty files, and the D1g-D `45/45` Case 1 evidence.
3. Keep one implementation subagent. Add the smallest strict real-Desk implementations for Cases
   2–10:
   - Case 2: selling, buying, Stock Entry, Pick List, and compatible subcontracting form/controller
     flows;
   - Case 3: POS click, Batch scan, and explicit Item Barcode;
   - Case 4: automatic row Warehouse change preserves physical Stock Qty;
   - Case 5: manual UOM survives Warehouse change;
   - Case 6: Batch total and Warehouse Operational UOM display;
   - Case 7: selector Stock Qty equals bundle total;
   - Case 8: fractional and whole-plus-loose Stock Reconciliation input writes standard `qty`;
   - Case 9: Operational Stock Balance preserves core columns and valuation values;
   - Case 10: Operational Batch Balance preserves identifiers and Stock Qty.
4. Run each case through its real UI/controller path and persist exact assertions, screenshots,
   browser events, and bridge calls. Do not count the historical helper matrix as strict evidence.
5. Run the full completion gate sequentially: targeted Python, 65-test Node suite, full app,
   scoped cross-app gate, named ERPNext attempts with honest blocker reporting, Ruff, format,
   JavaScript syntax, `git diff --check`, and final preflight.
6. Update the Task 12 report, `PROJECT_STATE.md`, and SDD ledger; commit the fix.
7. Generate the `d996802..HEAD` review package and run a separate scoped Task 12 re-review.
8. After Task 12 is resolved, run the final whole-branch review from merge-base
   `6260e1824819a2f8d8f4e51832cdadb6f5ab841f`, then verification-before-completion and
   finishing-a-development-branch. Do not push, merge, deploy, or publish.

## Safety boundary

- Do not rerun the D1g fixture setup unless verified site evidence proves it is missing.
- Mutate only `stock-fresh.localhost` and only within the authorized test/acceptance scope.
- Do not touch operator, staging, or production sites.
- Do not edit Frappe or ERPNext source.
- Do not change the shared asset symlink.
- Do not clean, reset, revert, or discard the dirty worktree.
- Do not push, merge, deploy, publish, or change a shared branch.

## Recovery evidence

The authorized pre-migration backup remains:

```text
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-database.sql.gz
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-files.tar
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-private-files.tar
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-site_config_backup.json
```

At pause time there were no running subagents, Playwright processes, or Bench test processes.
