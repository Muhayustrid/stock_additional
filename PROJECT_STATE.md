# Operational UOM Project State

**Last updated:** 2026-08-25
**Status:** Design specification approved. Implementation planning is next.
**Resume here:** Commit the approved design documents. Then write the implementation plan.

This file is the active checkpoint for `stock_additional`. Read `AGENTS.md`, then `CLAUDE.md`, then
this file before work starts. Git, installed source, executable tests, and site data override this
checkpoint.

## Current goal

Add an Operational UOM layer without changing ERPNext source or stock-ledger units.

The feature must support scanning, manual transaction input, Batch displays, Batch selection,
Stock Reconciliation, and stock balance reports.

## Worktree

- Repository: `stock_additional`
- Branch: `codex/operational-uom`
- Path: `.worktrees/operational-uom`
- Base commit: `6260e18` (`chore: ignore local worktrees`)
- Test site: `stock-fresh.localhost`

## Fixed invariants

- Stock UOM remains the only unit stored in Stock Ledger Entry, Serial and Batch Bundle, Bin, and
  `Batch.batch_qty`.
- Operational UOM is an input and display unit. It never becomes a second stock balance.
- A positive Item UOM conversion factor is mandatory when Operational UOM differs from Stock UOM.
- Invalid configuration fails before a scan or transaction row changes.
- Explicit user choices and UOM values from linked source documents take precedence over defaults.
- ERPNext and Frappe source files remain unchanged.

## Accepted decisions

- Extend `stock_additional`. Do not create another app.
- Keep `Item.custom_default_uom_warehouse` as the global Default UOM.
- Allow an optional Item and Warehouse override.
- Resolve UOM in this order: Warehouse override, Item Default UOM, Stock UOM.
- Use one server resolver and thin adapters for each supported interface.
- Show both Operational Qty and Stock Qty where the user reviews a stock balance.
- Add app-owned Operational Stock Balance and Operational Batch Balance reports.
- Keep standard ERPNext reports unchanged.
- Use mixed display for positive whole-number UOM remainders, such as `2 Pack + 1 Pcs (25 Pcs)`.

## Current progress

- Traced ERPNext Batch, Serial and Batch Bundle, Stock Ledger Entry, barcode, and UOM flows.
- Confirmed that ERPNext stores Batch and ledger quantities in Stock UOM.
- Confirmed that the existing scanner override already enriches Batch scans with the Item Default
  UOM and conversion factor.
- Confirmed that scanner context currently includes the parent warehouse and company, but not every
  row-level warehouse case.
- Selected the central resolver and adapter architecture.
- Created the isolated worktree and branch.
- Added the local checkpoint read and update contract to `AGENTS.md` and `CLAUDE.md`.
- Wrote the Operational UOM design specification for user review.
- Self-reviewed the specification and fixed serialized Item handling. Serialized scans and manual
  rows remain in Stock UOM because one serial number represents one stock unit.
- User approved the design specification and authorized its commit on 2026-08-25.

## Verification evidence

Baseline on `stock-fresh.localhost` at base commit `6260e18`:

- `bench --site stock-fresh.localhost run-tests --app stock_additional`
- 35 integration tests passed.
- 22 unspecified-category tests passed.
- Zero failures.

The command ran inside devcontainer `frappe_docker_devcontainer-frappe-1` from
`/workspace/development/frappe-bench`.

## Open problems and decisions

- The implementation plan must define how bench tests load Python and assets from the nested
  worktree.
- The implementation plan must split the broad UI surface into reviewable, test-first tasks.

## Next actions

1. Commit the approved design specification and checkpoint contract.
2. Use the Superpowers writing-plans workflow.
3. Write `docs/superpowers/plans/2026-08-24-operational-uom.md`.

## Checkpoint maintenance

- Update this file after meaningful progress, a decision, a verification result, a blocker, or a
  handoff.
- Replace obsolete current-state text. Do not append an unlimited activity log.
- When this file grows, summarize completed work. Keep active decisions, measured evidence, open
  problems, recovery facts, and the next action.
- Never use this file alone as proof that work is complete.
