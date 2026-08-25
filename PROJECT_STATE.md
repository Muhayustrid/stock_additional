# Operational UOM Project State

**Last updated:** 2026-08-25
**Status:** Task 12 is complete in the isolated `codex/operational-uom` worktree. The implementation
commit is recorded below after commit and in the Task 12 report.
**Resume here:** No further implementation action remains. Independent review/integration is next
and still requires explicit authorization; do not push, merge, deploy, or migrate another site.

This file is the active checkpoint for `stock_additional`. Read `AGENTS.md`, then `CLAUDE.md`, then
this file before work starts. Git, installed source, executable tests, and site data override this
checkpoint.

## Current goal

Add an Operational UOM layer without changing ERPNext source or stock-ledger units.

The feature supports scanning, manual transaction input, ERPNext Point of Sale, Batch displays,
Batch selection, Stock Reconciliation, and app-owned stock balance reports.

## Worktree

- Repository: `stock_additional`
- Branch: `codex/operational-uom`
- Path: `.worktrees/operational-uom`
- Base commit for Task 12: `1c6bf8c` (`docs: checkpoint operational UOM task 11`)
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

- Extend `stock_additional`; do not create another app.
- Keep `Item.custom_default_uom_warehouse` as the global Default UOM.
- Use `Item Warehouse UOM` and `Item.custom_warehouse_uoms` for optional Warehouse overrides.
- Resolve UOM in this order: Warehouse override, Item Default UOM, Stock UOM.
- Use one server resolver and thin interface adapters.
- Keep standard ERPNext reports unchanged; add app-owned Operational Stock Balance and Operational
  Batch Balance reports.
- Keep Stock Reconciliation `qty` and selector bundle entries in Stock UOM.
- Use mixed display for positive whole-number UOM remainders.
- Add no business-data migration patch.

## Current progress

- Tasks 1–11 are complete and reviewed through `2fa7e55` (`feat: add operational batch balance
  report`). Their detailed history and rulings remain in the SDD ledger.
- Task 12 is complete. Preflight reports both exact Custom Fields, validates Warehouse override
  rows with bounded read-only queries, and keeps `staged_upgrade` safe before model sync.
- Completion-gate fixes make Operational UOM API calls explicit GETs, preserve authoritative
  physical quantities after ERPNext precision rounding, no-op for incompatible installed child
  schemas, and preserve the core Stock Balance row type.
- The pre-model patch remains assertion-only and `[post_model_sync]` remains empty. No app bridge or
  debug artifact remains in the application package.
- Full evidence, recovery files, Desk screenshots, the ten-case matrix, and limitations are in
  `.superpowers/sdd/2026-08-24-operational-uom/task-12-report.md`.

## Verification evidence

Fresh final verification on `stock-fresh.localhost` measured:

| Check | Result |
| --- | --- |
| `node --test stock_additional/tests/js/operational_uom.test.cjs` | 61/61 passed |
| Preflight module | 28/28 passed |
| Cutover patch module | 5/5 passed |
| Hooks module | 12/12 passed |
| Item validation module | 14/14 passed |
| UOM resolver module | 15/15 passed |
| Barcode scanner module | 20/20 passed |
| Operational API module | 7/7 passed |
| ERPNext source contracts | 9/9 passed |
| Operational Stock Balance report | 5/5 passed |
| Operational Batch Balance report | 4/4 passed |
| Operational quantities module | 21/22 passed; one locale-dependent assertion failed |
| Batch Operational UOM module | 0/2 passed; one locale assertion and one cache-pickling error |
| Targeted total | 140/143 passed |
| Full `stock_additional` app | 148/151 passed; the same three environmental failures |

The three non-passing cases are environmental, not softened expectations: Setup Wizard set the
dedicated Indonesian site's number format to `#.###,##`, while existing assertions use English
separators; one read-only Batch test also triggers Frappe Language-cache pickling with a local
patched class. The final preflight is GREEN: both fields are synced and owned once by this app,
there is one effective scanner provider with a core-matching signature, and invalid configured UOM
rows number zero.

Additional regression gates:

- `roti_ropi_pos.tests.test_source_contracts`: 35/43 passed; all four barcode ownership/provider
  contracts passed. The eight failures are unrelated Mobile POS/selling metadata contracts absent
  from the dedicated site.
- The four requested ERPNext modules failed during discovery on duplicate `Standard Buying` Price
  List bootstrap (`1062`); no ERPNext test executed and no test was changed.
- Ruff check passed. Ruff format check reports only the pre-existing unformatted
  `docs/superpowers/plans/2026-08-24-operational-uom.md`; 47 files are formatted.
- JavaScript syntax checks and `git diff --check` passed.

## Backup, migration, and site state

The authorized site was backed up with files before migration. Recovery files are under:

```text
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-database.sql.gz
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-files.tar
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-private-files.tar
/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-site_config_backup.json
```

`PYTHONPATH=<worktree> bench --site stock-fresh.localhost migrate` completed after the backup.
Read-only checks found `Item-custom_default_uom_warehouse` as a `Link` to `UOM`,
`Item-custom_warehouse_uoms` as a `Table` with options `Item Warehouse UOM`, one owner for each,
four configured Warehouse override rows, and zero invalid configured UOM rows. Setup Wizard is
complete on the dedicated site with country Indonesia, language English, company `Stock Fresh Co`,
and number format `#.###,##`.

## Desk acceptance matrix

Evidence is under `.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence/`.

| Case | Result |
| --- | --- |
| 1. Batch scanner Warehouse precedence | PASS |
| 2. Selling, buying, Stock Entry, Pick List, subcontracting workflow | PASS with installed-version gap |
| 3. POS click, Batch scan, Item Barcode | PASS |
| 4. Automatic row Warehouse change | PASS |
| 5. Manual UOM then Warehouse change | PASS |
| 6. Batch display | PASS |
| 7. Serial/Batch selector | PASS |
| 8. Stock Reconciliation counts | PASS |
| 9. Operational Stock Balance | PASS |
| 10. Operational Batch Balance | PASS |

The POS evidence confirmed Pair/factor 2 for click and Batch scan, with stock quantities preserved;
the Item Barcode selected Box/factor 12 explicitly. Selector bundle entries and Reconciliation
writes remained in Stock UOM. The dedicated Subcontracting Order/Receipt child schemas on this
ERPNext version lack `uom`, `conversion_factor`, and authoritative physical-quantity fields, so
their adapters safely no-op; the acceptance used a subcontracted Purchase Order as the compatible
representative workflow.

## Limitations and next action

- Browser acceptance injected the exact worktree JavaScript in registered hook order because the
  shared running assets pointed at the main checkout and worktree URLs returned 404. The temporary
  bridge was removed from the app; no symlink replacement, restart, deploy, or asset publish was
  performed.
- The locale/cache failures, absent Mobile POS/selling app contracts, ERPNext duplicate bootstrap,
  and Subcontracting child-schema gap are recorded limitations. No business data was rewritten to
  hide them, and no tests were weakened or skipped.
- Historical deferred coverage minors (Stock Reconciliation scanner context and exact report filter
  metadata parsing) remain review notes in the SDD ledger; they do not block this rollout gate.
- Task 12 implementation commit: `<TASK12_COMMIT>` (`test: gate operational UOM rollout`).
- Next action is independent review/integration of this branch with explicit authorization. Push,
  merge, deploy, production migration, and operator-site changes remain unauthorized.

## Checkpoint maintenance

- Update this file after meaningful progress, a decision, a verification result, a blocker, or a
  handoff.
- Replace obsolete current-state text. Do not append an unlimited activity log.
- Keep decisions, evidence, recovery facts, limitations, and the next action current.
- Never use this file alone as proof that work is complete.
