# Operational UOM Design

**Date:** 2026-08-24
**Repository:** `stock_additional`
**Status:** Approved on 2026-08-25

## 1. Goal

Add an Operational UOM layer for warehouse work without changing ERPNext stock units.

Warehouse users must be able to scan, enter, count, and review stock in a practical UOM. Examples
include Pack instead of Pcs and Kg instead of Gram.

Stock UOM remains the accounting and ledger unit. Operational UOM is an input and display unit.

## 2. Scope

The first release supports these interfaces:

- Batch scanning. Serialized items keep core Stock UOM scan behavior.
- New manual item rows in standard Desk transactions.
- ERPNext Point of Sale.
- Batch form balances.
- The Serial and Batch Selector dialog.
- Stock Reconciliation counting.
- An app-owned Operational Stock Balance report.
- An app-owned Operational Batch Balance report.

The standard Desk transaction adapters cover these documents:

- Quotation, Sales Order, Delivery Note, Sales Invoice, and POS Invoice.
- Supplier Quotation, Purchase Order, Purchase Receipt, and Purchase Invoice.
- Material Request, Stock Entry, and Pick List.
- Subcontracting Order and Subcontracting Receipt.

Stock Entry support includes normal receipt, issue, transfer, repack, and manufacture rows. The
adapter changes only row UOM input. Manufacturing batch synchronization remains owned by
`bakery_manufacturing`.

## 3. Non-goals

This feature does not:

- Change Item Stock UOM.
- Change Stock Ledger Entry, Bin, Serial and Batch Bundle, or `Batch.batch_qty` units.
- Rewrite submitted transactions.
- Change valuation, rates, or currency calculations.
- Apply an implicit UOM default to API or Data Import requests.
- Modify standard ERPNext reports.
- Modify Frappe or ERPNext source files.
- Add manufacturing quantity synchronization.

API clients and Data Import jobs can set standard `uom` and `conversion_factor` fields. They can
also call the read-only resolver before they create a document.

## 4. Quantity invariants

The system keeps these invariants:

```text
stock_qty = operational_qty * conversion_factor
```

- Stock Qty is authoritative.
- Conversion Factor converts one Operational UOM into Stock UOM.
- Conversion Factor is `1` when Operational UOM equals Stock UOM.
- A different Operational UOM requires a positive Item UOM conversion row.
- A configured but invalid UOM raises an error. The resolver never falls back past invalid data.
- Explicit user UOM choices and linked source document UOM values override defaults.
- Display calculations never write a stock balance.

## 5. Selected architecture

Extend `stock_additional`. Do not create a new app.

Use one server resolver and thin adapters for each interface. The resolver owns fallback, validation,
conversion, and display metadata. Adapters own only interface-specific input and output mapping.

This design rejects two alternatives:

- Changing Batch quantities into Operational UOM would break ledger and bundle equality.
- Independent Client Scripts would produce different behavior in forms, reports, and scanners.

## 6. Configuration data

### 6.1 Global Item default

Keep the existing field unchanged:

```text
Item.custom_default_uom_warehouse
```

Its label remains `Default UOM`. Its value applies to every warehouse without an override.

### 6.2 Warehouse override

Add one child DocType owned by `stock_additional`:

```text
Item Warehouse UOM
```

The child DocType contains two required fields:

| Field | Type | Rule |
| --- | --- | --- |
| `warehouse` | Link to Warehouse | A warehouse can appear once per Item. |
| `uom` | Link to UOM | The UOM must be valid for the parent Item. |

Add this Item Custom Field:

```text
Item-custom_warehouse_uoms
```

The field type is Table. Its options are `Item Warehouse UOM`. Its label is
`Warehouse UOM Overrides`.

Do not store a conversion factor in the override row. The Item UOM table remains the only conversion
factor source.

### 6.3 Validation

The existing Item validation hook also validates warehouse overrides.

It rejects:

- A duplicate warehouse row.
- A missing UOM.
- A UOM without a positive Item conversion factor.
- A zero or negative conversion factor.

An override or global default can equal Stock UOM without an Item conversion row.

## 7. Resolver contract

Add one scalar resolver:

```python
resolve_operational_uom(item_code, warehouse=None)
```

It resolves in this order:

1. The Item and Warehouse override.
2. `Item.custom_default_uom_warehouse`.
3. Item Stock UOM.

It returns:

```text
item_code
warehouse
uom
stock_uom
conversion_factor
source
must_be_whole_number
```

`source` is `warehouse`, `item`, or `stock`.

Add a bulk resolver for report rows. It accepts distinct Item and Warehouse pairs. It loads Items,
override rows, conversion rows, and UOM metadata in bounded queries. It must not query once per row.

The scalar runtime path reads fresh Item state. It does not use a persistent cache. This keeps the
existing protection against direct database edits and legacy invalid data.

Expose one read-only whitelisted method for Desk adapters. It accepts only `item_code` and optional
`warehouse`. It checks Item read permission. It also checks Warehouse read permission when a
warehouse is present.

## 8. Warehouse selection rules

Use the row warehouse when the row has one. Use the parent `set_warehouse` only as a fallback.

Stock Entry uses these rules:

1. Use Source Warehouse when both source and target exist.
2. Use Source Warehouse for an issue row.
3. Use Target Warehouse for a receipt row.
4. Use the Item global default when neither warehouse exists.

A material transfer uses Source Warehouse for input. Reports display the target balance with the
target warehouse override after submission.

The scanner adapter sends the active row warehouse or last scanned warehouse to the server. This
closes the current gap where core scanner context contains only the parent warehouse and company.

## 9. Scan behavior

Keep the current server scanner override and its installed ERPNext signature.

The adapter follows this order:

1. Call the ERPNext scanner.
2. Return empty and non-Item results unchanged.
3. Return serialized Item results unchanged because one serial number is one Stock UOM unit.
4. Preserve a UOM supplied by an Item Barcode.
5. Resolve the Item and actual transaction warehouse.
6. Add `uom` and `conversion_factor` only when Operational UOM differs from Stock UOM.
7. Return a copy of the core result.

Invalid configuration raises before the result returns. The core result and transaction row remain
unchanged.

The client scanner context change stays in one app asset. Source-contract tests pin the ERPNext
method shape that it extends.

## 10. Manual transaction input

Use the existing `uom`, `conversion_factor`, `qty`, and stock quantity fields. Do not add duplicate
quantity fields to normal transaction rows.

The Desk adapter applies Operational UOM only when all these conditions are true:

- The row is new.
- The Item is not serialized.
- The Item details request has completed.
- The row does not come from a linked source document.
- A barcode did not supply a UOM.
- The user has not selected a UOM.

The adapter marks an automatic choice in browser memory. The marker is not a database field.

When the warehouse changes after an automatic choice, the adapter resolves again. It preserves the
stock quantity and recalculates transaction quantity for the new factor. It does not reinterpret the
physical quantity.

When the user changes UOM, the adapter clears the automatic marker. Later warehouse changes preserve
the user choice.

Server validation checks conversion correctness. It does not force a default into API, import, or
background-created documents.

## 11. Batch displays

### 11.1 Batch form

Do not add a stored derived quantity to Batch.

The Batch form shows:

- Total Stock Qty and Stock UOM from `Batch.batch_qty`.
- Total Operational Qty in the Item global Default UOM.
- A warehouse table with Stock Qty, resolved Operational UOM, and Operational Qty.

The total uses the Item global default because one Batch can span warehouses with different
overrides. The warehouse rows use the exact Item and Warehouse override.

### 11.2 Serial and Batch Selector

Keep selector availability and bundle entries in Stock UOM.

The selector also shows Operational Available Qty and Operational UOM for its warehouse. Quantity
input uses the current transaction row UOM. The adapter converts the input before it passes quantity
to the core bundle logic.

The selector always shows the Stock Qty equivalent before confirmation. Serial-number quantity
remains one Stock UOM unit and does not use fractional conversion.

## 12. Stock Reconciliation

Keep `Stock Reconciliation Item.qty` in Stock UOM.

Add an `Enter Operational Count` row action. It opens a dialog and does not store duplicate balance
fields.

For a UOM that allows fractions, the dialog accepts Operational Qty and shows the Stock Qty result.

For a whole-number UOM, the dialog accepts Full Units and Loose Stock Qty. Example:

```text
2 Pack * 12 Pcs + 1 loose Pcs = 25 Pcs
```

Loose Stock Qty must be zero or positive. It must be smaller than one Operational UOM conversion
factor. Full Units must be a whole number.

The dialog writes only the standard `qty` field. Users can still enter Stock Qty directly.

## 13. Quantity display

Every supported balance view shows Stock Qty and Operational Qty. Reports also keep numeric
Operational Qty columns for sorting and totals.

For a UOM that allows fractions, use a decimal display:

```text
2.500 Kg (2,500 Gram)
```

For a whole-number UOM and a positive remainder, use a mixed display:

```text
2 Pack + 1 Pcs (25 Pcs)
```

Zero displays as zero in both units. Negative balances use decimal Operational Qty plus Stock Qty.
They do not use mixed-unit text.

Use Frappe field precision for calculations and display. Do not round before validation or ledger
comparison.

## 14. App-owned reports

### 14.1 Operational Stock Balance

Create `Operational Stock Balance` as a standard Script Report owned by `stock_additional`.

It calls the installed ERPNext Stock Balance report, preserves its filters, rows, stock columns, and
valuation columns, then adds:

- Operational UOM.
- Operational Opening Qty.
- Operational In Qty.
- Operational Out Qty.
- Operational Balance Qty.
- Operational Balance Display.

ERPNext v16 has a native Alternate UOM option. It selects the first alternate Item UOM and does not
use the configured Item default or warehouse override. The app-owned report does not use that option.

### 14.2 Operational Batch Balance

Create `Operational Batch Balance` as a standard Script Report owned by `stock_additional`.

It calls the installed ERPNext Available Batch Report and preserves Item, Warehouse, Batch, expiry,
and Stock Qty. It adds Operational UOM, Operational Qty, and Operational Display.

### 14.3 Compatibility checks

Each report adapter checks for the core field names it consumes. It raises a clear compatibility
error when an ERPNext upgrade removes or renames a required field. It never returns converted data
against an unknown core shape.

The report adapters use the bulk resolver. Their query count grows by a bounded number, not by the
number of report rows.

## 15. Error handling

Use the existing `InvalidCustomUOMError` type for invalid Item configuration. Extend its message data
to include Warehouse when the invalid value comes from an override.

Raise before mutation for:

- Missing conversion rows.
- Zero or negative factors.
- Duplicate warehouse overrides.
- Invalid whole-number input.
- Invalid loose quantity.
- Missing required core report fields.

Do not warn and continue. Do not silently use Stock UOM after an invalid explicit configuration.

## 16. Permissions and security

- The resolver method is read-only.
- The resolver checks Item and Warehouse read permissions.
- Batch form data requires Batch read permission.
- Report records use Stock Ledger Entry or Batch as their reference DocType.
- Report data keeps ERPNext warehouse and company filters.
- No endpoint accepts a DocType name, field name, SQL fragment, or import path from the client.
- All server calculations validate Item-owned conversion factors.

## 17. Hooks and assets

The implementation changes the current pinned hook shape.

It adds:

- One exact-name Item Custom Field fixture for the warehouse override table.
- Desk assets for shared transaction, scanner, Batch, selector, and Stock Reconciliation adapters.
- Standard report files owned by the `Stock Additional` module.

It keeps:

- `required_apps = ["erpnext"]`.
- One effective scanner provider.
- The existing `Item.validate` hook.
- The existing pre-model assertion patch.
- An empty post-model patch section.

Hook tests must assert the new exact shape. Installed-app order must not select behavior.

## 18. Migration and compatibility

The migration adds one child DocType and one Item Custom Field. It does not migrate business rows.
Existing global Default UOM values remain unchanged.

Do not add a data mutation patch. Frappe model sync creates the child DocType. Fixture sync creates
the Item table field.

The existing extraction preflight remains read-only. Extend fixture ownership checks only where the
new field changes the contract. Do not weaken checks for `Item-custom_default_uom_warehouse`.

Take a database backup before the first site migrate. A schema rollback requires that backup. A code
rollback alone is not a complete rollback after model sync.

## 19. Testing

### 19.1 Resolver and configuration

Test:

- Warehouse override precedence.
- Item default fallback.
- Stock UOM fallback.
- Stock UOM equality without a conversion row.
- Missing, zero, and negative factors.
- Duplicate warehouse rows.
- Fresh database state after direct edits.
- Bulk and scalar resolver equality.
- Bounded report query count.

### 19.2 Scanner and transaction adapters

Test:

- Parent warehouse, row warehouse, and last scanned warehouse.
- Stock Entry source and target rules.
- Serialized Items remain in Stock UOM.
- Item Barcode UOM precedence.
- Linked document UOM preservation.
- Manual UOM preservation.
- Warehouse changes preserve stock quantity.
- Invalid configuration leaves the row unchanged.
- POS and representative buying, selling, stock, and subcontracting forms.

### 19.3 Batch and Stock Reconciliation

Test:

- Batch total uses the Item global default.
- Batch warehouse rows use warehouse overrides.
- Selector display and submitted bundle quantity agree.
- Fractional Operational UOM counting.
- Whole units plus loose Stock Qty.
- Invalid loose quantity fails before row mutation.

### 19.4 Reports

Test:

- Stock columns equal ERPNext report output exactly.
- Valuation columns remain unchanged.
- Each row uses its Item and Warehouse UOM.
- Batch rows preserve Item, Warehouse, Batch, expiry, and Stock Qty.
- Missing core fields raise a compatibility error.
- ERPNext native Alternate UOM ordering does not affect Operational UOM.

### 19.5 Regression gate

Run:

- All `stock_additional` tests.
- `roti_ropi_pos` source-contract tests.
- Relevant ERPNext Batch, Serial and Batch Bundle, Stock Reconciliation, and Stock Balance tests.
- Ruff and formatting checks.
- A Desk acceptance pass for scan, transfer, selector, reconciliation, POS, and both reports.

Never run mutating tests on the operator development site. Use the dedicated test site from
`PROJECT_STATE.md`.

## 20. Rollout and recovery

1. Run targeted tests in the worktree.
2. Run the full regression gate.
3. Run the read-only preflight on the target site.
4. Back up the target database.
5. Migrate one rehearsal site.
6. Verify existing Default UOM values and stock balances.
7. Run scan, reconciliation, Batch, selector, and report checks.
8. Migrate the authorized target site only after rehearsal passes.

Stop rollout when configuration validation or a core compatibility check fails. Repair Item
configuration through an authorized operator action. Do not mutate business data in a patch.
