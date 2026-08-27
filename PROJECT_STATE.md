# Stock Additional Project State

**Last updated:** 2026-08-27
**Status:** Workspace implemented and verified on `development.localhost`.
**Resume here:** Review the feature diff. Commit or push only with separate authorization.

This is the canonical checkpoint. Git, installed source, executable tests, and site data override it.

## Goal and fixed invariants

Expose Operational UOM configuration and reports through an app-owned `Stock Additional` Workspace.

- Stock UOM remains authoritative in ERPNext stock records.
- Workspace links target Item, Operational Stock Balance, and Operational Batch Balance.
- Standard Workspace and Workspace Sidebar records come only from app JSON import.
- ERPNext's `Stock` navigation remains untouched.

## Current work

- Branch: `feat/stock-additional-workspace` from `main` at `d91107c`.
- Workspace, Workspace Sidebar, and Desktop Icon imported on `development.localhost`.
- Desktop Icon links to the `Stock Additional` Workspace Sidebar and appears in the Desk boot icon payload.
- Navigation tests pass 6/6; hook tests pass 12/12; full app suite previously passed 80 integration plus 79 unspecified-category tests.
- Live Desk and all three Workspace destinations return HTTP 200.
- Updated repository policy for app-owned navigation.

## Completed foundation

Operational UOM implementation remains complete on `main`: Python 79/79, Node 66/66, strict Desk 318/318, preflight green. Full evidence remains in `.superpowers/sdd/2026-08-24-operational-uom/` and commit `e671b32`.

## Open problems

- Existing unrelated `stock_additional/install.py` edit and `.codegraph/` output remain untouched.

## Next actions

1. Review the feature diff.
2. Commit or push only after separate authorization.

## Safety and recovery

- Backup: `development.localhost` at `20260827_164152` with database, config, public files, and private files.
- Do not mutate operator business data.
- Do not edit `apps/frappe` or `apps/erpnext`.
