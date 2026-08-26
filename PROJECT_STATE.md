# Operational UOM Project State

**Last updated:** 2026-08-26
**Status:** COMPLETE — Operational UOM merged to `main` as `e671b32` (fix `4273ccf` + checkpoint `e671b32`). Strict Desk 10/10 `318/318`, gate green, reviews PASS. No further implementation; next is maintenance or next feature.
**Resume here:** No active task. For next work, create a new branch from `main` and follow `AGENTS.md` + `CLAUDE.md` + this file.

This is the canonical checkpoint. Git, installed source, executable tests, and site data override it.

## Goal and fixed invariants

Operational UOM for scanning, transaction, POS, Batch, selector, Stock Reconciliation, and reports without changing ERPNext stock-ledger units.

- Stock UOM authoritative in Stock Ledger, Bin, Bundle, `Batch.batch_qty`.
- Warehouse override → Item default → Stock UOM resolution.
- Positive factor required when differs; invalid fails before mutation.
- Manual/Barcode/linked UOM precedence; serialized stays Stock UOM.
- No Frappe/ERPNext source edits.

## Worktree

- Previous: `.worktrees/operational-uom` `codex/operational-uom` `e671b32` — **deleted after fast-forward merge to `main`**
- Current: `main` at `e671b32` (`fix: gate operational UOM rollout — strict Desk 10/10` + `docs: checkpoint`)
- Merge-base: `6260e18`
- Test site: `stock-fresh.localhost` (D1g fixture `OP-UOM-D1G-ACCEPT-BATCH` Box 5/4/2)

## Completed work

- Tasks 1–11 complete and reviewed.
- Task 12: `d996802` baseline → `4273ccf` fix (10/10 strict Desk, 3 JS root-cause fixes, report bridge, harness) → `e671b32` checkpoint → **merged to `main` via fast-forward `6260e18..e671b32`, pushed to `origin/main`**.
- Evidence: `.superpowers/sdd/2026-08-24-operational-uom/task-12-desk-evidence-d1g-d/` (318 assertions, 202 bridge calls, 37 PNGs + events), `review-d996802..e671b32.diff` (15 files), `review-6260e18..e671b32.diff` (51 files).
- Gate: targeted 11 modules PASS, full 79/79, Node 66/66, `test_erpnext_source_contracts` 9/9, barcode scope 4/4, `ruff`/`format`/`diff`/`syntax` PASS, `preflight` final/staged green, ERPNext 4 modules 0 tests (Duplicate `Standard Buying` honest blocker), `roti_ropi_pos` full 35/43 (8 absent-app).

## Verification evidence

`e671b32` on `main` (fresh):

| Check | Result |
| --- | --- |
| Node | 66/66 |
| Python targeted/full | 11 modules PASS / 79/79 |
| Ruff/format/diff/syntax | PASS |
| Preflight final/staged | green |
| Desk strict | 10/10 318/318 |

Reviews: scoped `d996802..e671b32` PASS (1 MEDIUM AGENTS.md fixtures 1→2, fixed), whole-branch `6260e18..e671b32` PASS (no CRITICAL/HIGH).

## Open problems

- ERPNext 4 modules remain 0 tests due to `Standard Buying` duplicate (honest blocker).
- `roti_ropi_pos` full 8 absent-app (dedicated site).
- Subcontracting Order/Receipt adapters no-op (version gap, PO representative).

## Next actions

- No active next action. For next feature, branch from `main` and follow `AGENTS.md`.
- Keep `stock-fresh.localhost` backup `20260825_065927` for recovery if D1g fixture needed.

## Safety and recovery

- Backup: `/workspace/development/frappe-bench/sites/stock-fresh.localhost/private/backups/20260825_065927-stock-fresh_localhost-database.sql.gz` (and files/private-files/site_config).
- Do not mutate operator/staging/prod; do not edit `apps/frappe`/`erpnext`; do not change asset symlink.

At `e671b32` no Playwright/Bench test processes running; worktree and branch deleted.
