# Operational UOM Project State

**Last updated:** 2026-08-25
**Status:** Tasks 1–11 of 12 are complete and independently reviewed. Both app-owned Operational UOM balance reports preserve core values and use bounded bulk enrichment.
**Resume here:** Continue the canonical SDD loop with Task 12 after the Task 11 checkpoint commit.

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
- Task 2 complete: `a79baa2` adds scalar/bulk Operational UOM resolution, Item validation, error
  contracts, and the exact validation hook target.
- Task 2 fix round 1 complete: `42c2a1b` rejects missing UOM masters across scalar, bulk, and Item
  validation paths. Independent scoped re-review passed with no new breakage.
- Task 3 complete: `0943af3` adds quantity conversion/display/count helpers and permission-checked
  GET APIs. Fix `1832a19` honors field precision, preserves raw remainder decisions, and rejects
  missing or incompatible count inputs. Independent scoped re-review passed.
- Task 4 complete: `2dc7f69` adds the warehouse-aware server/client scanner adapter and exact Task 4
  hooks. Fix `4a4dbca` isolates overlapping scan metadata and strengthens wrapper/selection tests.
  Independent scoped re-review passed.
- Task 5 complete: `8b234e2` adds standard transaction defaults and controller wrappers. Fixes
  `7ee198c` and `7a5cce7` close barcode/batch lifecycle races, stale resolver writes, scanner-order
  assumptions, and rejection cleanup. Scoped re-review passed.
- Task 6 complete: `fd1624a` adds POS integration; fixes through `a175325` adapt the installed
  `on_cart_update`/selector lifecycle, install the internal form adapter, and make scanner/POS
  explicit intent ownership invocation- and row-safe. Round-5 scoped review passed cleanly.
- Task 7 complete: `cbc5e32` adds the Batch endpoint/dashboard; `b06553b` fixes GET dispatch,
  refresh races, and installed row-shape contracts. Scoped review passed.
- Task 8 complete: `7bf191c` adds Operational UOM selector input and availability display;
  `7858aa2` closes resolver, quantity, dialog-update, rejected-row, and stale auto-fetch races.
  Scoped re-review passed all five findings with no new breakage.
- Task 9 complete: `0048a9a` adds the Stock Reconciliation operational-count dialog;
  `163c3ef` removes duplicate qty dispatch, guards Item/Warehouse races, and escapes UOM labels.
  Scoped re-review passed all three findings with no new breakage.
- Task 10 complete: `2982bfc` adds Operational Stock Balance; `6cca443` strips forbidden core
  alternate-UOM flags without mutating caller filters. Scoped re-review passed.
- Task 11 complete: `2fa7e55` adds Operational Batch Balance with exact core compatibility,
  metadata/filter parity, preserved core rows, and one bounded bulk resolver call. Review passed
  without findings.
- Installed Frappe required two minimal additions omitted by the plan snippet: the conventional
  child controller module and `"doctype": "Custom Field"` on the new fixture record.
- The plan-specific SDD ledger records the complete task/interface conflict table and all autonomous
  rulings at `.superpowers/sdd/2026-08-24-operational-uom/progress.md`.
- Task 12 remains and must use a fresh implementer, independent review, and the complete sequential
  migration/regression/Desk acceptance gate.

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

Task 2 verification on `stock-fresh.localhost`:

- Initial RED runs failed on the missing resolver type, validation target, bulk resolver, and
  compatibility exception before production implementation.
- GREEN resolver suite passed 4 integration and 11 unspecified-category tests; Item validation
  passed 4 integration and 10 unspecified-category tests.
- Hook, shell-contract, and barcode regression modules passed.
- Ten distinct Item/Warehouse pairs plus duplicates pass inside `assertQueryCount(4)` and match
  scalar results exactly.
- Direct database corruption tests prove scalar reads fresh state and missing UOM masters fail
  closed for global defaults and unselected overrides.
- Ruff check/format on Task 2 files, `git diff --check`, and `git show --check` passed. The full-repo
  format check still reports the pre-existing Operational UOM plan Markdown, which Task 2 did not
  modify.

Task 3 verification on `stock-fresh.localhost`:

- Quantity and API modules failed RED on their missing modules, then passed 22 and 6 tests after the
  implementation and review fix.
- Full `stock_additional` passed 43 integration and 61 unspecified-category tests.
- Six literal display vectors pass at Frappe precision 3; a separate regression proves precision 2
  renders `2.50` rather than forcing three decimals.
- Tests cover zero/negative/non-finite factors, sub-precision positive remainder, missing and
  incompatible count modes, exact permission checks, and API response shapes.
- Scoped Ruff check/format, `git diff --check`, and `git show --check` passed.

Task 4 verification on `stock-fresh.localhost`:

- Scanner passed 7 integration and 13 unspecified-category tests; hooks passed 9 and installed
  source contracts passed 1.
- Node adapter suite passed 4/4, including overlapping barcode/batch completions, pre-handler
  explicit marking, original-context preservation, and warehouse fallbacks across multiple rows.
- Relevant four `roti_ropi_pos` barcode contracts passed. Eight unrelated selling/POS contracts in
  that full module remain pre-existing RED and are not caused by Task 4 files.
- Targeted Ruff, JS syntax checks, and `git diff --check` passed.

Task 5 verification:

- Node adapter suite passed 23/23; hooks passed 9, source contracts passed 3, and scanner regression
  passed 20.
- Tests cover all linked-source fields, selling/buying/stock warehouse rules, six display vectors,
  physical stock preservation, early barcode intent, batch automatic state, reverse async resolver
  completion, item changes, scanner rejection cleanup, and installed scanner call ordering.
- Relevant barcode cross-app contracts pass; the same eight unrelated selling/POS source-contract
  failures remain outside this task.
- Marker keys for removed/saved rows remain a deferred minor in the SDD ledger for final review.

Task 6 verification:

- Node suite passed 36/36; hooks passed 10, source contracts passed 4, and scanner tests passed 20.
- Tests cover installed POS internal-form timing, exact selector association, ambiguous/stale
  fail-closed behavior, same-item and same-barcode overlap, mixed rejection/success, unknown receiver
  fail-closed behavior, and cleanup.
- Installed scanner source contracts pin all receiver calls used by invocation correlation.
- Four relevant cross-app barcode contracts pass; unrelated POS/auth/custom-field contracts remain
  RED on the test site and are tracked for the final regression gate.

Task 7 verification:

- Batch endpoint tests passed 2/2; Node passed 38/38; hooks 11, source contracts 5, resolver 15, and
  quantity 22 all passed.
- Tests prove permission-first/read-only behavior, two non-empty warehouse rows, negative inclusion,
  zero omission, exact bulk pairs, GET dispatch, reversed-refresh stale suppression, and escaping.
- Two-form WeakMap isolation remains a deferred test-coverage minor in the SDD ledger.

Task 8 verification:

- Initial RED failed 3 selector tests on the missing adapter; initial GREEN passed Node 41/41,
  hooks 11, source contracts 6, and scanner 20, plus syntax, ESLint, Ruff, and diff checks.
- Fix-round RED passed 41 and failed the expected 6 new regressions; GREEN passed Node 47/47,
  JavaScript syntax, ESLint, Ruff, diff checks, and the mounted-bench hook module.
- Tests now prove resolver errors and malformed responses block submission, operational quantities
  must be positive, deferred dialog updates finish before confirmation, rejected rows use
  `rejected_qty`, and reverse callback completion cannot replace current-Warehouse entries.
- The fix-round container checkout exposed only the base app rather than this worktree, so its
  missing source-contract module and Item Warehouse UOM controller were recorded as environment
  mismatches. Task 12 must rerun the full worktree suite using the required `PYTHONPATH` contract.

Task 9 verification:

- Initial RED passed 47 and failed 4 expected missing-adapter tests; GREEN passed Node 51/51,
  hooks 12, Operational API 7, and ERPNext source contracts 7, plus Ruff, syntax, and diff checks.
- Fix-round RED passed 51 and failed 4 expected duplicate-trigger, Item/Warehouse-race, and raw-HTML
  regressions; GREEN passed Node 55/55 plus focused ESLint, Prettier, syntax, and diff checks.
- Tests prove API failure leaves the row unchanged, a successful count writes Stock UOM `qty`
  once through native Frappe dispatch, stale dialog responses cannot mutate a changed row, and UOM
  names are escaped in HTML-rendered descriptions.
- Live Desk smoke remains part of Task 12's acceptance matrix.

Task 10 verification:

- Initial RED failed 4 missing report/package tests and 1 installed-core contract; GREEN passed
  report 4, source contracts 8, quantity helpers 22, and resolver 15, plus Ruff and JS syntax.
- Fix-round RED passed 4 and failed the expected forbidden-filter regression; GREEN passed report
  5/5 plus scoped Ruff and diff checks.
- Tests prove all core columns/row values remain equal, compatibility fails on a missing consumed
  field, 100 rows use one bulk resolver call, and direct callers cannot activate core alternate-UOM
  flags or have their filter object mutated.
- Report migration and live Desk comparison remain in Task 12.

Task 11 verification:

- RED failed 4 missing report/package tests and 1 installed-core source contract.
- GREEN passed report 4/4, source contracts 9/9, quantity helpers 22/22, and resolver 15/15,
  plus Ruff, format, JS syntax, and diff checks.
- Tests prove core row preservation, Warehouse-specific resolution, one deduplicated bulk call,
  compatibility failure before conversion, exact metadata/filter parity, and installed-core import,
  return-shape, and five-field compatibility.
- Report migration and live Desk comparison remain in Task 12.

## Open problems and decisions

- The legacy hook text in `AGENTS.md` still describes one fixture; the approved Operational UOM
  spec and execution prompt require exactly two. The SDD ledger records this disagreement and the
  ruling used for this branch.
- Task 12 must keep `staged_upgrade` cold-schema safe: it may check the new on-disk fixture contract,
  but only `final` may require/query the newly synced field and child table.
- Task 4 must normalize absent/non-object scanner context and mark explicit Item Barcode UOM before
  standard row handlers can apply defaults. Tasks 3/5 and 10/11 carry additional parity and installed
  core-contract rulings in the ledger.
- Task 9's browser suite does not yet pin the scanner context/result specifically for Stock
  Reconciliation; the final review must triage this deferred minor.
- Task 10's JS metadata test checks filter-name substrings rather than parsing exact types/defaults;
  the final review must triage this deferred minor.
- Backup and migration authorization applies only to `stock-fresh.localhost`. Production/operator
  migrate, deploy, push, merge, publish, and business-data changes remain unauthorized.

## Next actions

1. Commit this durable Task 11 checkpoint and generate the Task 12 brief.
2. Extend preflight with cold-schema-safe staged checks and final synced-schema/data checks using TDD.
3. Back up and migrate only `stock-fresh.localhost`, then run every sequential targeted/full/cross-app regression and Ruff gate.
4. Complete the ten-case Desk acceptance matrix, commit Task 12, package, and independently review it.

## Checkpoint maintenance

- Update this file after meaningful progress, a decision, a verification result, a blocker, or a
  handoff.
- Replace obsolete current-state text. Do not append an unlimited activity log.
- When this file grows, summarize completed work. Keep decisions, evidence, open problems, recovery
  facts, and the next action.
- Never use this file alone as proof that work is complete.
