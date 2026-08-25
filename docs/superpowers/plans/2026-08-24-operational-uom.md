# Operational UOM Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add safe Operational UOM input and display behavior while ERPNext keeps every stock balance in Stock UOM.

**Architecture:** `stock_additional.uom` owns one resolver for Item, Warehouse, conversion, and UOM metadata. Server and Desk adapters call this resolver, preserve explicit UOM values, and write only standard transaction quantities.

**Tech Stack:** Frappe Framework 16, ERPNext 16, Python 3.14, Desk JavaScript, Frappe Script Reports, Node built-in tests, and Frappe integration tests.

**Spec:** `docs/superpowers/specs/2026-08-24-operational-uom-design.md`

## Global Constraints

- Extend `stock_additional`. Do not create a new app.
- Never edit files under `apps/frappe` or `apps/erpnext`.
- Keep Stock UOM authoritative in Stock Ledger Entry, Bin, Serial and Batch Bundle, and `Batch.batch_qty`.
- Use Operational UOM only for input and display.
- Resolve `Item + Warehouse override`, then `Item Default UOM`, then `Stock UOM`.
- Fail before mutation when an explicit configuration or operational count is invalid.
- Keep serialized Items in Stock UOM.
- Preserve Item Barcode UOM, manual UOM, and linked-document UOM values.
- Do not default UOM in API, Data Import, or background-created documents.
- Keep standard ERPNext reports unchanged.
- Do not add a business-data migration patch.
- Run mutating tests only on `stock-fresh.localhost`.
- In each mutating `IntegrationTestCase.setUp`, call `self.addCleanup(frappe.db.rollback)` before creating data. Never call `frappe.db.commit()`.
- Run bench commands in `frappe_docker_devcontainer-frappe-1` from `/workspace/development/frappe-bench`.
- Set `PYTHONPATH=/workspace/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom` for worktree Python and hook loading.
- Load Desk files through `doctype_js` and `page_js`. Do not replace `sites/assets/stock_additional`.
- Use `frappe.utils.flt` and field precision. Do not round before validation or ledger comparison.
- Request separate approval before migrate, deploy, push, or target-site business-data changes.

---

## File and responsibility map

### Server and model files

- Modify `stock_additional/hooks.py`: register exact fixtures, Desk adapters, the scanner override, and the Item validation hook.
- Modify `stock_additional/fixtures/custom_field.json`: add `Item-custom_warehouse_uoms` without changing the existing field identity.
- Create `stock_additional/stock_additional/doctype/item_warehouse_uom/item_warehouse_uom.json`: define the Item and Warehouse override rows.
- Create `stock_additional/stock_additional/doctype/item_warehouse_uom/__init__.py`: make the child DocType importable.
- Modify `stock_additional/uom.py`: validate configuration and resolve scalar or bulk Operational UOM values.
- Create `stock_additional/quantities.py`: convert and format quantities and validate operational counts.
- Create `stock_additional/api.py`: expose permission-checked read-only resolver and count methods.
- Modify `stock_additional/exceptions.py`: add Warehouse context and the core report compatibility error.
- Modify `stock_additional/overrides/barcode_scanner.py`: preserve core scanner behavior and apply Operational UOM safely.
- Create `stock_additional/batch.py`: return Batch total and warehouse balance display data.
- Modify `stock_additional/migration/preflight.py`: validate both Item Custom Fields and all configured overrides without writes.

### Desk adapter files

- Create `stock_additional/public/js/operational_uom/core.js`: own browser-memory markers, resolver calls, warehouse selection, and standard row mutation.
- Create `stock_additional/public/js/operational_uom/transaction.js`: wrap the active form controller after core item handlers finish.
- Create `stock_additional/public/js/operational_uom/scanner.js`: add the active warehouse to scanner context and preserve barcode precedence.
- Create `stock_additional/public/js/operational_uom/point_of_sale.js`: mark explicit POS barcode UOM and reuse the POS Invoice row adapter.
- Create `stock_additional/public/js/operational_uom/batch.js`: render Batch total and warehouse Operational UOM balances.
- Create `stock_additional/public/js/operational_uom/selector.js`: show operational availability and convert selector input to Stock UOM.
- Create `stock_additional/public/js/operational_uom/stock_reconciliation.js`: add the operational count row action.

### Report files

- Create `stock_additional/stock_additional/report/__init__.py`: make the report package importable.
- Create `stock_additional/stock_additional/report/operational_stock_balance/`: own the Stock Balance adapter, filters, metadata, and tests.
- Create `stock_additional/stock_additional/report/operational_batch_balance/`: own the Available Batch Report adapter, filters, metadata, and tests.

### Test files

- Modify existing hook, fixture, preflight, Item validation, resolver, and scanner test modules.
- Create `stock_additional/tests/test_operational_quantities.py`: test conversion, display, and reconciliation rules.
- Create `stock_additional/tests/test_operational_api.py`: test permissions and response shape.
- Create `stock_additional/tests/test_batch_operational_uom.py`: test Batch totals and warehouse rows.
- Create `stock_additional/tests/test_erpnext_source_contracts.py`: pin the core JavaScript and report methods used by adapters.
- Create `stock_additional/tests/js/operational_uom.test.cjs`: test pure browser state and conversion behavior with Node.

## Worktree command contract

Define this shell helper once before Python or hook tests:

```bash
run_worktree_module() {
  docker exec frappe_docker_devcontainer-frappe-1 bash -lc "
    cd /workspace/development/frappe-bench &&
    export OP_UOM_WORKTREE=/workspace/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom &&
    PYTHONPATH=\"\$OP_UOM_WORKTREE\" bench --site stock-fresh.localhost run-tests --module '$1'
  "
}
```

For example, run `run_worktree_module stock_additional.tests.test_hooks`. The helper loads Python and hooks from the worktree.

Run client unit tests directly from the worktree:

```bash
docker exec frappe_docker_devcontainer-frappe-1 bash -lc '
  cd /workspace/development/frappe-bench &&
  node --test apps/stock_additional/.worktrees/operational-uom/stock_additional/tests/js/operational_uom.test.cjs
'
```

Frappe reads `doctype_js` and `page_js` through the imported app path. The test site therefore gets worktree Desk code without a shared asset symlink change.

---

### Task 1: Add the warehouse override model and fixture contract

**Files:**

- Create: `stock_additional/stock_additional/doctype/item_warehouse_uom/__init__.py`
- Create: `stock_additional/stock_additional/doctype/item_warehouse_uom/item_warehouse_uom.json`
- Modify: `stock_additional/fixtures/custom_field.json`
- Modify: `stock_additional/hooks.py`
- Modify: `stock_additional/tests/test_hooks.py`
- Modify: `stock_additional/tests/test_shell_contract.py`

**Interfaces:**

- Consumes: existing `Item.custom_default_uom_warehouse` and the `Stock Additional` module.
- Produces: child rows at `Item.custom_warehouse_uoms` with `warehouse: str` and `uom: str`.
- Produces: a second exact-name Custom Field fixture without registering missing Desk files.

- [ ] **Step 1: Write the failing model and fixture tests**

Add assertions that load the child DocType JSON and both fixture identities:

```python
self.assertEqual(
	hooks.fixtures,
	[
		{"dt": "Custom Field", "filters": [["name", "=", "Item-custom_default_uom_warehouse"]]},
		{"dt": "Custom Field", "filters": [["name", "=", "Item-custom_warehouse_uoms"]]},
	],
)
```

Assert the child JSON has `istable == 1`, module `Stock Additional`, and exactly two required Link fields.

- [ ] **Step 2: Run the hook test and verify RED**

Run module `stock_additional.tests.test_hooks` with the worktree command contract.

Expected: FAIL because `Item-custom_warehouse_uoms` and the child DocType do not exist.

- [ ] **Step 3: Add the child DocType and Custom Field fixture**

Create this child DocType definition:

```json
{
 "doctype": "DocType",
 "editable_grid": 1,
 "field_order": ["warehouse", "uom"],
 "fields": [
  {
   "fieldname": "warehouse",
   "fieldtype": "Link",
   "in_list_view": 1,
   "label": "Warehouse",
   "options": "Warehouse",
   "reqd": 1
  },
  {
   "fieldname": "uom",
   "fieldtype": "Link",
   "in_list_view": 1,
   "label": "Operational UOM",
   "options": "UOM",
   "reqd": 1
  }
 ],
 "istable": 1,
 "module": "Stock Additional",
 "name": "Item Warehouse UOM",
 "permissions": []
}
```

Append this exact fixture object without changing the existing object:

```json
{
 "dt": "Item",
 "fieldname": "custom_warehouse_uoms",
 "fieldtype": "Table",
 "insert_after": "custom_default_uom_warehouse",
 "label": "Warehouse UOM Overrides",
 "module": "Stock Additional",
 "name": "Item-custom_warehouse_uoms",
 "options": "Item Warehouse UOM"
}
```

- [ ] **Step 4: Register only the new fixture**

Append a second exact-name `Custom Field` entry to `hooks.fixtures`. Keep all other hooks unchanged.

- [ ] **Step 5: Run tests and verify GREEN**

Run modules `stock_additional.tests.test_hooks` and `stock_additional.tests.test_shell_contract` separately.

Expected: PASS. The commit contains no reference to a Desk file that does not exist.

- [ ] **Step 6: Back up and migrate the dedicated test site after explicit approval**

This is the first schema change. Run it only after the user authorizes `stock-fresh.localhost` migration:

```bash
docker exec frappe_docker_devcontainer-frappe-1 bash -lc '
  cd /workspace/development/frappe-bench &&
  export OP_UOM_WORKTREE=/workspace/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost backup --with-files &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost migrate
'
```

Expected: the backup completes, model sync creates `Item Warehouse UOM`, and fixture sync creates `Item-custom_warehouse_uoms`.

- [ ] **Step 7: Verify the synced metadata**

```bash
docker exec frappe_docker_devcontainer-frappe-1 bash -lc '
  cd /workspace/development/frappe-bench &&
  export OP_UOM_WORKTREE=/workspace/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost execute frappe.client.get_value --kwargs "{\"doctype\":\"Custom Field\",\"filters\":\"Item-custom_warehouse_uoms\",\"fieldname\":[\"fieldtype\",\"options\"]}"
'
```

Expected: `fieldtype` is `Table` and `options` is `Item Warehouse UOM`.

- [ ] **Step 8: Commit**

```bash
git add stock_additional/hooks.py stock_additional/fixtures/custom_field.json stock_additional/stock_additional/doctype/item_warehouse_uom stock_additional/tests/test_hooks.py stock_additional/tests/test_shell_contract.py
git commit -m "feat: add warehouse operational UOM model"
```

### Task 2: Replace the global-only resolver with the central Operational UOM resolver

**Files:**

- Modify: `stock_additional/uom.py`
- Modify: `stock_additional/exceptions.py`
- Modify: `stock_additional/tests/test_uom_resolver.py`
- Modify: `stock_additional/tests/test_item_validation.py`
- Modify: `stock_additional/tests/fixtures.py`

**Interfaces:**

- Produces: `ResolvedOperationalUOM` with `item_code`, `warehouse`, `uom`, `stock_uom`, `conversion_factor`, `source`, and `must_be_whole_number`.
- Produces: `resolve_operational_uom(item_code: str, warehouse: str | None = None) -> ResolvedOperationalUOM`.
- Produces: `resolve_operational_uoms(pairs: Iterable[tuple[str, str | None]]) -> dict[tuple[str, str | None], ResolvedOperationalUOM]`.
- Produces: `validate_item_operational_uoms(item, method=None) -> None`.
- Produces: `OperationalUOMCompatibilityError(report_name: str, missing_fields: set[str])` for Tasks 10 and 11.

- [ ] **Step 1: Write failing scalar and in-memory validation tests**

Cover warehouse precedence, global fallback, Stock UOM fallback, serialized Stock UOM, equality without a conversion row, invalid factors, duplicate warehouses, and missing override UOM.

Use this expected value shape:

```python
ResolvedOperationalUOM(
	item_code="ITEM-1",
	warehouse="Stores - C",
	uom="Pack",
	stock_uom="Pcs",
	conversion_factor=12.0,
	source="warehouse",
	must_be_whole_number=True,
)
```

Assert `InvalidCustomUOMError.warehouse == "Stores - C"` for an invalid override.

- [ ] **Step 2: Run resolver and Item validation tests and verify RED**

Run modules `stock_additional.tests.test_uom_resolver` and `stock_additional.tests.test_item_validation`.

Expected: FAIL because the new type, functions, override validation, and Warehouse error context do not exist.

- [ ] **Step 3: Implement the scalar resolver and validation**

Use this public type and resolution order:

```python
from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class ResolvedOperationalUOM:
	item_code: str
	warehouse: str | None
	uom: str
	stock_uom: str
	conversion_factor: float
	source: Literal["warehouse", "item", "stock"]
	must_be_whole_number: bool


def resolve_operational_uom(
	item_code: str,
	warehouse: str | None = None,
) -> ResolvedOperationalUOM:
	item = frappe.get_doc("Item", item_code)
	return _resolve_item_operational_uom(item, warehouse)
```

`_resolve_item_operational_uom` must validate all explicit configuration first. It must then return Stock UOM for serialized Items.

For other Items, select the matching `custom_warehouse_uoms` row, then `custom_default_uom_warehouse`, then `stock_uom`. Use factor `1.0` for Stock UOM equality.

Fetch `UOM.must_be_whole_number` for the selected UOM. Do not use `frappe.get_cached_doc("Item", ...)` in the scalar path.

Extend `InvalidCustomUOMError` with optional `warehouse`. Include the Warehouse in its message for an override failure.

Add `OperationalUOMCompatibilityError` as a `frappe.ValidationError`. Sort missing field names in its message.

Change the hook target to `stock_additional.uom.validate_item_operational_uoms` and update exact hook tests.

- [ ] **Step 4: Implement the bulk resolver in four bounded data queries**

Normalize and deduplicate input pairs. Fetch these sets once:

```python
item_rows = frappe.get_all(
	"Item",
	filters={"name": ["in", item_codes]},
	fields=["name", "stock_uom", "has_serial_no", "custom_default_uom_warehouse"],
)
override_rows = frappe.get_all(
	"Item Warehouse UOM",
	filters={"parent": ["in", item_codes], "parenttype": "Item"},
	fields=["parent", "warehouse", "uom"],
)
conversion_rows = frappe.get_all(
	"UOM Conversion Detail",
	filters={"parent": ["in", item_codes], "parenttype": "Item"},
	fields=["parent", "uom", "conversion_factor"],
)
uom_rows = frappe.get_all(
	"UOM",
	filters={"name": ["in", uom_names]},
	fields=["name", "must_be_whole_number"],
)
```

Use the same pure validation and selection helper as the scalar resolver. Raise on any invalid explicit value.

- [ ] **Step 5: Add fresh-state, scalar-equality, and bounded-query tests**

Create valid database Items, then corrupt the override or conversion row with direct test-only database writes. Assert the next scalar call raises.

Warm Item, child, conversion, and UOM metadata. Use `self.assertQueryCount(4)` around a bulk call with at least ten distinct pairs.

Assert every bulk result equals the corresponding scalar result.

- [ ] **Step 6: Run tests and verify GREEN**

Run the two modules from Step 2.

Expected: PASS, including fresh direct-edit detection and four-query bulk resolution.

- [ ] **Step 7: Commit**

```bash
git add stock_additional/uom.py stock_additional/exceptions.py stock_additional/hooks.py stock_additional/tests/test_uom_resolver.py stock_additional/tests/test_item_validation.py stock_additional/tests/test_hooks.py stock_additional/tests/fixtures.py
git commit -m "feat: resolve operational UOM by warehouse"
```

### Task 3: Add quantity conversion, display, and permission-checked APIs

**Files:**

- Create: `stock_additional/quantities.py`
- Create: `stock_additional/api.py`
- Create: `stock_additional/tests/test_operational_quantities.py`
- Create: `stock_additional/tests/test_operational_api.py`

**Interfaces:**

- Consumes: `ResolvedOperationalUOM` and `resolve_operational_uom` from Task 2.
- Produces: `to_stock_qty(operational_qty: float, resolved: ResolvedOperationalUOM) -> float`.
- Produces: `to_operational_qty(stock_qty: float, resolved: ResolvedOperationalUOM) -> float`.
- Produces: `format_operational_qty(stock_qty: float, resolved: ResolvedOperationalUOM) -> str`.
- Produces: `calculate_count_stock_qty(resolved, operational_qty=None, full_units=None, loose_stock_qty=None) -> float`.
- Produces: `_get_permission_checked_resolution(item_code: str, warehouse: str | None) -> ResolvedOperationalUOM`.
- Produces: whitelisted GET methods `get_operational_uom` and `get_operational_count`.

- [ ] **Step 1: Write failing quantity tests**

Assert these exact cases:

```python
self.assertEqual(to_stock_qty(2, pack), 24)
self.assertEqual(to_operational_qty(25, pack), 25 / 12)
self.assertEqual(format_operational_qty(25, pack), "2 Pack + 1 Pcs (25 Pcs)")
self.assertEqual(format_operational_qty(-25, pack), "-2.083 Pack (-25 Pcs)")
self.assertEqual(format_operational_qty(2500, kilogram), "2.500 Kg (2,500 Gram)")
self.assertEqual(calculate_count_stock_qty(pack, full_units=2, loose_stock_qty=1), 25)
```

Also assert failures for fractional Full Units, negative loose quantity, loose quantity equal to the factor, and whole-number operational input.

- [ ] **Step 2: Run the quantity test and verify RED**

Run module `stock_additional.tests.test_operational_quantities`.

Expected: FAIL because `stock_additional.quantities` does not exist.

- [ ] **Step 3: Implement conversion, display, and count validation**

Use direct multiplication and division for conversions. Use Frappe precision only while formatting.

For positive whole-number UOM balances, compute `full_units = floor(stock_qty / factor)` and `loose = stock_qty - full_units * factor`. Use mixed display only when `loose > 0`.

For zero, fractions-allowed UOM, and negative balances, use decimal Operational Qty plus Stock Qty.

Raise `frappe.ValidationError` for invalid count values before returning a Stock Qty. Reserve `InvalidCustomUOMError` for Item configuration.

- [ ] **Step 4: Write failing API permission tests**

Patch `frappe.get_doc` and assert both documents receive read checks:

```python
item.check_permission.assert_called_once_with("read")
warehouse.check_permission.assert_called_once_with("read")
```

Assert the resolver response is `dataclasses.asdict(resolved)`. Assert the count method returns `stock_qty` and `display`.

- [ ] **Step 5: Implement the read-only API methods**

Use these exact signatures:

```python
@frappe.whitelist(methods=["GET"])
def get_operational_uom(item_code: str, warehouse: str | None = None) -> dict:
	return asdict(_get_permission_checked_resolution(item_code, warehouse))


@frappe.whitelist(methods=["GET"])
def get_operational_count(
	item_code: str,
	warehouse: str | None = None,
	operational_qty: float | None = None,
	full_units: float | None = None,
	loose_stock_qty: float | None = None,
) -> dict:
	resolved = _get_permission_checked_resolution(item_code, warehouse)
	stock_qty = calculate_count_stock_qty(
		resolved,
		operational_qty=operational_qty,
		full_units=full_units,
		loose_stock_qty=loose_stock_qty,
	)
	return {"stock_qty": stock_qty, "display": format_operational_qty(stock_qty, resolved)}
```

The private helper checks `Item.read`, checks `Warehouse.read` when present, then calls `resolve_operational_uom`.

- [ ] **Step 6: Run tests and verify GREEN**

Run modules `stock_additional.tests.test_operational_quantities` and `stock_additional.tests.test_operational_api`.

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add stock_additional/quantities.py stock_additional/api.py stock_additional/tests/test_operational_quantities.py stock_additional/tests/test_operational_api.py
git commit -m "feat: add operational quantity services"
```

### Task 4: Make batch scanning warehouse-aware without changing the core result

**Files:**

- Modify: `stock_additional/overrides/barcode_scanner.py`
- Create: `stock_additional/public/js/operational_uom/core.js`
- Create: `stock_additional/public/js/operational_uom/scanner.js`
- Modify: `stock_additional/hooks.py`
- Modify: `stock_additional/tests/test_hooks.py`
- Modify: `stock_additional/tests/test_barcode_scanner.py`
- Create: `stock_additional/tests/test_erpnext_source_contracts.py`
- Create: `stock_additional/tests/js/operational_uom.test.cjs`

**Interfaces:**

- Consumes: `resolve_operational_uom(item_code, warehouse)` from Task 2.
- Consumes: ERPNext `BarcodeScanner.scan_api_call`, `update_table`, and `set_barcode_uom`.
- Produces: scanner context keys `operational_warehouse` and `operational_doctype`.
- Preserves: installed core scanner signature `(search_value: str, ctx: dict | str | None = None)`.

- [ ] **Step 1: Extend failing scanner tests**

Add unit cases for parent warehouse, active row warehouse, last scanned warehouse, serialized results, Item Barcode UOM precedence, Batch operational enrichment, Stock UOM pass-through, and failure without core result mutation.

Add a Stock Reconciliation case. It must return the core result unchanged because reconciliation `qty` stays in Stock UOM.

Use this core-result case for barcode precedence:

```python
core_result = {
	"item_code": "ITEM-1",
	"barcode": "ITEM-BARCODE",
	"uom": "Box",
	"conversion_factor": 24,
}
self.assertIs(custom_scan_barcode("ITEM-BARCODE", {"operational_warehouse": "Stores - C"}), core_result)
resolver.assert_not_called()
```

Add a source-contract assertion for these exact core methods:

```python
source = Path(erpnext.__file__).parent / "public/js/utils/barcode_scanner.js"
text = source.read_text()
self.assertIn("scan_api_call(input, callback)", text)
self.assertIn("update_table(data)", text)
self.assertIn("set_barcode_uom(row, uom)", text)
```

- [ ] **Step 2: Run scanner tests and verify RED**

Run modules `stock_additional.tests.test_barcode_scanner` and `stock_additional.tests.test_erpnext_source_contracts`.

Expected: scanner cases FAIL because the server ignores Warehouse and serialized or barcode precedence.

- [ ] **Step 3: Implement the server scanner adapter**

Keep the core call first. Normalize a string `ctx` with `frappe.parse_json`.

Apply this order after the core result returns:

```python
if not data or not data.get("item_code"):
	return data
if data.get("has_serial_no"):
	return data
if data.get("barcode") and data.get("uom"):
	return data
if ctx.get("operational_doctype") == "Stock Reconciliation":
	return data

warehouse = ctx.get("operational_warehouse") or data.get("default_warehouse")
resolved = resolve_operational_uom(data["item_code"], warehouse)
if resolved.uom == resolved.stock_uom:
	return data

enriched = dict(data)
enriched["uom"] = resolved.uom
enriched["conversion_factor"] = resolved.conversion_factor
return enriched
```

Do not add any other response key.

- [ ] **Step 4: Write the failing Node scanner-context test**

Load `core.js` and `scanner.js` with `node:vm`. Stub a form with one open grid row.

Assert this precedence:

```javascript
assert.equal(contextWarehouse(frm, scanner), "Last Scanned - C");
frm.doc.last_scanned_warehouse = null;
assert.equal(contextWarehouse(frm, scanner), "Row Warehouse - C");
delete openRow.warehouse;
assert.equal(contextWarehouse(frm, scanner), "Parent Warehouse - C");
```

- [ ] **Step 5: Implement the idempotent scanner prototype wrapper**

Create the `stock_additional.operational_uom` namespace in `core.js`. Add `automaticRows`, `explicitRows`, `applyingRows`, `pendingExplicitItemCodes`, `markAutomatic(row)`, and `markExplicit(row)`.

Expose `stock_additional.operational_uom.install_scanner_adapter(frm)` in `scanner.js`.

Patch the shared prototype once with a `Symbol` marker. Wrap `scan_api_call` and pass all existing context plus `operational_warehouse` and `operational_doctype`.

Track the current scan data around `update_table`. When `set_barcode_uom` receives a UOM from `barcode`, mark the row as explicit. When it receives a UOM from `batch_no`, mark the row as automatic.

Use this Warehouse order:

1. `frm.doc.last_scanned_warehouse`.
2. The open or selected child row field returned by `scanner.get_warehouse_field()`.
3. `frm.doc.set_warehouse`.

- [ ] **Step 6: Register existing scanner files on supported transaction forms**

Define `TRANSACTION_DOCTYPES` in `hooks.py` with the 14 parent DocTypes from the approved design.

Map each entry to this exact list:

```python
TRANSACTION_ASSETS = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/scanner.js",
]
```

Assert every mapped file exists. Do not register Batch, Stock Reconciliation, Point of Sale, transaction, or selector adapters in this task.

- [ ] **Step 7: Run server and Node tests and verify GREEN**

Run the two Python modules and the Node command from the worktree contract.

Expected: PASS. The core signature reflection test must also pass.

- [ ] **Step 8: Commit**

```bash
git add stock_additional/overrides/barcode_scanner.py stock_additional/public/js/operational_uom/core.js stock_additional/public/js/operational_uom/scanner.js stock_additional/hooks.py stock_additional/tests/test_hooks.py stock_additional/tests/test_barcode_scanner.py stock_additional/tests/test_erpnext_source_contracts.py stock_additional/tests/js/operational_uom.test.cjs
git commit -m "feat: resolve scanned batches by warehouse"
```

### Task 5: Apply Operational UOM to new Desk transaction rows

**Files:**

- Modify: `stock_additional/public/js/operational_uom/core.js`
- Create: `stock_additional/public/js/operational_uom/transaction.js`
- Modify: `stock_additional/hooks.py`
- Modify: `stock_additional/tests/test_hooks.py`
- Modify: `stock_additional/tests/js/operational_uom.test.cjs`
- Modify: `stock_additional/tests/test_erpnext_source_contracts.py`

**Interfaces:**

- Consumes: `stock_additional.api.get_operational_uom`.
- Produces: `install_transaction_adapter(frm)`, `apply_default(frm, row)`, `handle_warehouse_change(frm, row)`, and `mark_explicit(row)`.
- Produces: `formatOperationalQty(stockQty, resolved)` with the same zero, decimal, mixed, and negative rules as Python.
- Stores: automatic and explicit markers in `Map` or `WeakMap`. It adds no document field.

- [ ] **Step 1: Write failing pure client tests**

Test these decisions with plain row objects:

```javascript
assert.equal(shouldApply({ __islocal: true, item_code: "ITEM-1" }), true);
assert.equal(shouldApply({ __islocal: true, item_code: "ITEM-1", so_detail: "SOI-1" }), false);
assert.equal(shouldApply({ __islocal: true, item_code: "ITEM-1", has_serial_no: 1 }), false);
assert.equal(shouldApply({ __islocal: false, item_code: "ITEM-1" }), false);
```

Assert all source fields are recognized:

```javascript
const SOURCE_FIELDS = [
	"prevdoc_docname", "quotation_item", "supplier_quotation_item",
	"material_request_item", "sales_order_item", "so_detail", "si_detail",
	"dn_detail", "purchase_order_item", "purchase_receipt_item",
	"purchase_invoice_item", "po_detail", "pr_detail", "scio_detail",
	"ste_detail", "sco_rm_detail", "reference_name",
	"subcontracting_order_item", "request_for_quotation_item", "delivery_note_item",
];
```

Test Stock Entry Warehouse selection as `s_warehouse || t_warehouse`. Test other rows as `warehouse || set_warehouse`.

Test a warehouse change from Pack factor `12` to Box factor `24` preserves `stock_qty = 48` and changes `qty` from `4` to `2`.

Assert `formatOperationalQty` matches the six Python display cases from Task 3.

- [ ] **Step 2: Run Node tests and verify RED**

Run the Node command from the worktree contract.

Expected: FAIL because `core.js` and `transaction.js` do not exist.

- [ ] **Step 3: Implement the shared browser state and resolver call**

Extend the namespace from Task 4:

```javascript
frappe.provide("stock_additional.operational_uom");

Object.assign(stock_additional.operational_uom, {
	SOURCE_FIELDS,
	shouldApply,
	rowWarehouse,
	applyDefault,
	handleWarehouseChange,
});
```

Key browser state by `row.name`. Never assign marker properties to `row`.

Call the API with `frappe.xcall("stock_additional.api.get_operational_uom", { item_code, warehouse })`.

Apply values with one `frappe.model.set_value` call. Set `uom`, `conversion_factor`, and `qty` only. Let the standard controller recalculate rates and stock fields.

Implement `formatOperationalQty` in this file. Use `frappe.format` for Float values and `frappe.utils.escape_html` when a caller renders its returned text.

- [ ] **Step 4: Wrap the active form controller after standard handlers**

`doctype_js` executes after the standard DocType file. Call `install_transaction_adapter(cur_frm)` once per form.

Wrap or add these `frm.cscript` methods: `item_code`, `warehouse`, `s_warehouse`, `t_warehouse`, and `uom`.

Each wrapper must call the original with the same `this` and arguments. Then await both its returned Promise and `frappe.after_server_call()`.

For `item_code`, apply the default only when `shouldApply(row)` remains true after standard item details finish.

If `pendingExplicitItemCodes` contains `row.item_code`, call `markExplicit(row)` and preserve the current UOM.

For a Warehouse change, re-resolve only rows in `automaticRows`. Preserve `stock_qty`, or `transfer_qty` for `Stock Entry Detail`, before setting the new factor and quantity.

For `uom`, clear the automatic marker unless the row is in `applyingRows`.

- [ ] **Step 5: Add the transaction adapter to every supported hook entry**

Change every `TRANSACTION_DOCTYPES` value to this exact order:

```python
TRANSACTION_ASSETS = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/transaction.js",
	"public/js/operational_uom/scanner.js",
]
```

Assert all files exist before the hook test passes.

- [ ] **Step 6: Pin the Frappe and ERPNext method order used by the wrapper**

Add source-contract assertions for:

```text
frappe/public/js/frappe/form/script_manager.js
  handlers.new_style before handlers.old_style
  frappe.run_serially(tasks)

erpnext/public/js/controllers/transaction.js
  item_code(doc, cdt, cdn)
  process_item_selection(doc, cdt, cdn)
  uom(doc, cdt, cdn)
  conversion_factor(doc, cdt, cdn, dont_fetch_price_list_rate)
```

Also pin `Stock Entry.item_code`, `Pick List Item.item_code`, and Stock Entry `s_warehouse || t_warehouse` source methods.

- [ ] **Step 7: Run Node and source-contract tests and verify GREEN**

Run the Node test and module `stock_additional.tests.test_erpnext_source_contracts`.

Expected: PASS for all source fields, Warehouse rules, marker transitions, and stock preservation.

- [ ] **Step 8: Commit**

```bash
git add stock_additional/public/js/operational_uom/core.js stock_additional/public/js/operational_uom/transaction.js stock_additional/hooks.py stock_additional/tests/test_hooks.py stock_additional/tests/js/operational_uom.test.cjs stock_additional/tests/test_erpnext_source_contracts.py
git commit -m "feat: default operational UOM on Desk rows"
```

### Task 6: Reuse the row adapter in ERPNext Point of Sale

**Files:**

- Create: `stock_additional/public/js/operational_uom/point_of_sale.js`
- Modify: `stock_additional/hooks.py`
- Modify: `stock_additional/tests/test_hooks.py`
- Modify: `stock_additional/tests/js/operational_uom.test.cjs`
- Modify: `stock_additional/tests/test_erpnext_source_contracts.py`

**Interfaces:**

- Consumes: `erpnext.PointOfSale.Controller.prototype.add_item` after `point-of-sale.bundle.js` loads.
- Consumes: the POS Invoice `item_code` adapter from Task 5.
- Produces: a `pendingExplicitItemCodes` marker during POS row creation.

- [ ] **Step 1: Write failing POS marker tests**

Assert that an Item Barcode is explicit only when the core POS item carries both `barcode` and `conversion_factor`.

```javascript
assert.equal(isExplicitPOSBarcode({ barcode: "B-1", conversion_factor: 12 }), true);
assert.equal(isExplicitPOSBarcode({ batch_no: "LOT-1", uom: "Pcs" }), false);
assert.equal(isExplicitPOSBarcode({ barcode: "B-2", uom: "Pcs" }), false);
```

Assert the pending marker is removed in a `finally` block after `add_item` resolves or rejects.

- [ ] **Step 2: Run Node tests and verify RED**

Run the Node test command.

Expected: FAIL because the POS adapter does not exist.

- [ ] **Step 3: Implement the page adapter**

Wrap `frappe.pages["point-of-sale"].on_page_load`. Call the original first.

Call `frappe.require("point-of-sale.bundle.js")`, then patch `erpnext.PointOfSale.Controller.prototype.add_item` once.

Before the original call, add `args.item.item_code` to `pendingExplicitItemCodes` when `args.item.barcode && args.item.conversion_factor`. Remove it in `finally`.

The POS Invoice row adapter converts this pending marker into a persistent browser-memory explicit marker for the created row.

Batch scans and manual item clicks have no explicit marker. Their `item_code` event uses the Operational UOM resolver before POS triggers the row `qty` event.

- [ ] **Step 4: Register the Point of Sale page file**

Add this exact hook after the file exists:

```python
page_js = {
	"point-of-sale": [
		"public/js/operational_uom/core.js",
		"public/js/operational_uom/point_of_sale.js",
	],
}
```

- [ ] **Step 5: Pin the POS source contract**

Assert the current core files still contain:

```text
point_of_sale.js: frappe.require("point-of-sale.bundle.js"
pos_controller.js: async add_item(
pos_controller.js: await this.trigger_new_item_events(item_row)
pos_controller.js: await this.frm.script_manager.trigger("item_code"
```

- [ ] **Step 6: Run tests and verify GREEN**

Run the Node test and source-contract module.

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add stock_additional/public/js/operational_uom/point_of_sale.js stock_additional/hooks.py stock_additional/tests/test_hooks.py stock_additional/tests/js/operational_uom.test.cjs stock_additional/tests/test_erpnext_source_contracts.py
git commit -m "feat: apply operational UOM in POS"
```

### Task 7: Show Operational UOM balances on the Batch form

**Files:**

- Create: `stock_additional/batch.py`
- Create: `stock_additional/public/js/operational_uom/batch.js`
- Modify: `stock_additional/hooks.py`
- Modify: `stock_additional/tests/test_hooks.py`
- Create: `stock_additional/tests/test_batch_operational_uom.py`
- Modify: `stock_additional/tests/test_erpnext_source_contracts.py`

**Interfaces:**

- Consumes: ERPNext `get_batch_qty` for warehouse Stock Qty.
- Consumes: scalar and bulk resolvers from Task 2 and display formatting from Task 3.
- Produces: `get_operational_batch_balance(batch_no: str) -> dict`.

- [ ] **Step 1: Write failing Batch data tests**

Create one Batch across two Warehouses. Configure one Warehouse override.

Assert this response shape:

```python
{
	"item_code": item.name,
	"total": {
		"stock_qty": 25.0,
		"stock_uom": "Pcs",
		"operational_qty": 25 / 12,
		"operational_uom": "Pack",
		"display": "2 Pack + 1 Pcs (25 Pcs)",
	},
	"warehouses": [
		{
			"warehouse": warehouse_a,
			"stock_qty": 24.0,
			"stock_uom": "Pcs",
			"operational_qty": 2.0,
			"operational_uom": "Pack",
			"display": "2 Pack (24 Pcs)",
		},
	],
}
```

Assert total resolution passes `warehouse=None`. Assert each warehouse row uses its Warehouse override. Assert `Batch.check_permission("read")` runs.

- [ ] **Step 2: Run the Batch test and verify RED**

Run module `stock_additional.tests.test_batch_operational_uom`.

Expected: FAIL because `stock_additional.batch` does not exist.

- [ ] **Step 3: Implement the Batch endpoint**

Use this signature:

```python
@frappe.whitelist(methods=["GET"])
def get_operational_batch_balance(batch_no: str) -> dict:
	batch = frappe.get_doc("Batch", batch_no)
	batch.check_permission("read")
	warehouse_rows = (
		get_batch_qty(
			batch_no=batch.name,
			item_code=batch.item,
			consider_negative_batches=True,
			ignore_reserved_stock=True,
		)
		or []
	)
```

Use `batch.batch_qty` for total Stock Qty. Resolve total with `warehouse=None`. Resolve distinct warehouse pairs in one bulk call.

- [ ] **Step 4: Implement the Batch Desk section**

Register a `Batch.refresh` handler. Skip new Batch documents.

Call `stock_additional.batch.get_operational_batch_balance`. Add one dashboard section named `Operational Stock Levels`.

Render the total first. Render one row per Warehouse with escaped Warehouse and UOM text. Show separate Stock Qty and Operational Qty labels. Do not replace core Move or Split buttons.

- [ ] **Step 5: Register the Batch form files**

Add this exact entry after both files exist:

```python
doctype_js["Batch"] = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/batch.js",
]
```

- [ ] **Step 6: Pin and run the Batch contract**

Pin core `Batch.make_dashboard` and `get_batch_qty`. Run the Batch test and source-contract module.

Expected: PASS. The Batch endpoint performs no write.

- [ ] **Step 7: Commit**

```bash
git add stock_additional/batch.py stock_additional/public/js/operational_uom/batch.js stock_additional/hooks.py stock_additional/tests/test_hooks.py stock_additional/tests/test_batch_operational_uom.py stock_additional/tests/test_erpnext_source_contracts.py
git commit -m "feat: show operational Batch balances"
```

### Task 8: Add Operational UOM input and availability to the Serial and Batch Selector

**Files:**

- Create: `stock_additional/public/js/operational_uom/selector.js`
- Modify: `stock_additional/hooks.py`
- Modify: `stock_additional/tests/test_hooks.py`
- Modify: `stock_additional/tests/js/operational_uom.test.cjs`
- Modify: `stock_additional/tests/test_erpnext_source_contracts.py`

**Interfaces:**

- Consumes: `erpnext.SerialBatchPackageSelector`, the transaction row UOM factor, and the Warehouse resolver result.
- Produces: visible `operational_qty`, `operational_uom`, and `stock_qty_equivalent` controls.
- Preserves: every selector entry `qty` and every bundle API argument in Stock UOM.

- [ ] **Step 1: Write failing selector conversion tests**

Test a row with `uom="Pack"`, `stock_uom="Pcs"`, and `conversion_factor=12`.

Assert operational input `2.5` sets the hidden core `qty` control to `30`. Assert a core available batch quantity `25` displays `2 Pack + 1 Pcs (25 Pcs)`.

Add a distinct Warehouse override `uom="Box"` and `conversion_factor=24`. Assert Stock Qty `48` displays `2 Box (48 Pcs)`, while input `2 Pack` still submits Stock Qty `24`.

Assert a serialized row uses factor `1` and hides operational controls.

- [ ] **Step 2: Run Node tests and verify RED**

Run the Node test command.

Expected: FAIL because the selector adapter does not exist.

- [ ] **Step 3: Add selector controls without copying core bundle logic**

Patch `erpnext.SerialBatchPackageSelector.prototype` once.

Use the transaction row `uom` and `conversion_factor` only for quantity input. Resolve `item_code` and the selector Warehouse through `stock_additional.api.get_operational_uom` for availability display.

Wrap `get_filter_fields` and add these fields before the core `qty` field:

```javascript
{
	fieldtype: "Float",
	fieldname: "operational_qty",
	label: __("Qty to Fetch ({0})", [this.item.uom]),
	onchange: () => {
		const stockQty = flt(this.dialog.get_value("operational_qty")) * this.operationalFactor;
		this.dialog.set_value("qty", stockQty);
	},
},
{
	fieldtype: "Data",
	fieldname: "stock_qty_equivalent",
	label: __("Stock Qty Equivalent"),
	read_only: 1,
},
```

Keep the core `qty` field in the dialog. Set it hidden when the row UOM differs from Stock UOM.

Wrap `make` and initialize Operational Qty from the core Stock Qty. Wrap `get_auto_data`, `get_batch_qty`, `set_data`, and Warehouse onchange only to refresh the operational display after their original calls finish.

Never convert `entries[].qty`. The core `add_serial_batch_ledgers` call must receive Stock Qty entries unchanged.

- [ ] **Step 4: Add operational availability columns**

Wrap `get_dialog_table_fields`. For batch-only rows, append read-only `operational_available_qty` and `operational_uom` fields.

After core data loads, calculate these fields from each `entries[].qty` and the Warehouse resolver result. Use `formatOperationalQty` from `core.js`.

When the selector Warehouse changes, resolve the new Warehouse before refreshing availability. Do not change the transaction row UOM.

Always update `stock_qty_equivalent` before the primary action can run.

- [ ] **Step 5: Register the selector after the scanner**

Append `public/js/operational_uom/selector.js` to every supported transaction hook entry. The final order is `core.js`, `transaction.js`, `scanner.js`, then `selector.js`.

- [ ] **Step 6: Pin selector core methods and verify GREEN**

Pin these current methods in `erpnext/public/js/utils/serial_no_batch_selector.js`:

```text
get_filter_fields()
get_dialog_table_fields()
get_auto_data()
update_bundle_entries()
add_serial_batch_ledgers
```

Run the Node and source-contract tests.

Expected: PASS. Source-contract failure blocks an ERPNext upgrade until the adapter is reviewed.

- [ ] **Step 7: Commit**

```bash
git add stock_additional/public/js/operational_uom/selector.js stock_additional/hooks.py stock_additional/tests/test_hooks.py stock_additional/tests/js/operational_uom.test.cjs stock_additional/tests/test_erpnext_source_contracts.py
git commit -m "feat: adapt serial batch selector quantities"
```

### Task 9: Add an operational counting dialog to Stock Reconciliation

**Files:**

- Create: `stock_additional/public/js/operational_uom/stock_reconciliation.js`
- Modify: `stock_additional/hooks.py`
- Modify: `stock_additional/tests/test_hooks.py`
- Modify: `stock_additional/tests/js/operational_uom.test.cjs`
- Modify: `stock_additional/tests/test_operational_api.py`
- Modify: `stock_additional/tests/test_erpnext_source_contracts.py`

**Interfaces:**

- Consumes: `stock_additional.api.get_operational_uom` and `get_operational_count`.
- Produces: grid-row action `Enter Operational Count`.
- Writes: only `Stock Reconciliation Item.qty` in Stock UOM.

- [ ] **Step 1: Write failing dialog-shape and mutation tests**

For a fractional UOM, assert the dialog has `operational_qty` and read-only `stock_qty`.

For a whole UOM, assert the dialog has `full_units`, `loose_stock_qty`, and read-only `stock_qty`.

Stub `get_operational_count` to reject. Assert `frappe.model.set_value` is not called.

Stub it to return `{stock_qty: 25, display: "2 Pack + 1 Pcs (25 Pcs)"}`. Assert exactly one call writes `{qty: 25}`.

- [ ] **Step 2: Run client and API tests and verify RED**

Run the Node test and module `stock_additional.tests.test_operational_api`.

Expected: the client tests FAIL because the row action does not exist.

- [ ] **Step 3: Implement the row action**

Install on `Stock Reconciliation.refresh`. Add one custom button to each editable grid row through the grid-row render hook. Use the label `Enter Operational Count`.

Resolve the row Item and Warehouse before opening the dialog. Return early for an empty Item.

For `must_be_whole_number == 0`, show Operational Qty and a live Stock Qty preview.

For `must_be_whole_number == 1`, show Full Units and Loose Stock Qty. Use the resolver conversion factor in the field description.

On primary action, call `get_operational_count`. Set the standard `qty` only after a successful server response. Then trigger the standard `qty` handler.

- [ ] **Step 4: Register Stock Reconciliation without the transaction default adapter**

Use this exact order:

```python
doctype_js["Stock Reconciliation"] = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/scanner.js",
	"public/js/operational_uom/selector.js",
	"public/js/operational_uom/stock_reconciliation.js",
]
```

The scanner sends `operational_doctype="Stock Reconciliation"`. The server then preserves core Stock UOM scan behavior.

- [ ] **Step 5: Pin Stock Reconciliation source behavior**

Pin these methods and fields:

```text
Stock Reconciliation Item.qty
frm.events.set_amount_quantity
frm.events.set_valuation_rate_and_qty
erpnext.utils.pick_serial_and_batch_bundle
```

The adapter must not add a Custom Field to `Stock Reconciliation Item`.

- [ ] **Step 6: Run tests and verify GREEN**

Run the Node test, API module, and source-contract module.

Expected: PASS. Invalid loose or whole-unit input leaves the row unchanged.

- [ ] **Step 7: Commit**

```bash
git add stock_additional/public/js/operational_uom/stock_reconciliation.js stock_additional/hooks.py stock_additional/tests/test_hooks.py stock_additional/tests/js/operational_uom.test.cjs stock_additional/tests/test_operational_api.py stock_additional/tests/test_erpnext_source_contracts.py
git commit -m "feat: count reconciliation stock in operational UOM"
```

### Task 10: Add the Operational Stock Balance report

**Files:**

- Create: `stock_additional/stock_additional/report/__init__.py`
- Create: `stock_additional/stock_additional/report/operational_stock_balance/__init__.py`
- Create: `stock_additional/stock_additional/report/operational_stock_balance/operational_stock_balance.py`
- Create: `stock_additional/stock_additional/report/operational_stock_balance/operational_stock_balance.js`
- Create: `stock_additional/stock_additional/report/operational_stock_balance/operational_stock_balance.json`
- Create: `stock_additional/stock_additional/report/operational_stock_balance/test_operational_stock_balance.py`

**Interfaces:**

- Consumes: `erpnext.stock.report.stock_balance.stock_balance.execute(filters)`.
- Consumes: `resolve_operational_uoms` and quantity helpers.
- Produces: Script Report `Operational Stock Balance` with `Stock Ledger Entry` as reference DocType.

- [ ] **Step 1: Write failing report adapter tests**

Patch core `execute` to return one row and valuation columns. Assert every core column and value remains equal.

Assert the adapter adds these exact fields:

```python
OPERATIONAL_FIELDS = [
	"operational_uom",
	"operational_opening_qty",
	"operational_in_qty",
	"operational_out_qty",
	"operational_balance_qty",
	"operational_balance_display",
]
```

Delete `warehouse` from the fake core columns. Assert `OperationalUOMCompatibilityError` names the missing field.

Return 100 rows. Assert the adapter calls `resolve_operational_uoms` once.

- [ ] **Step 2: Run the report test and verify RED**

Run module `stock_additional.stock_additional.report.operational_stock_balance.test_operational_stock_balance`.

Expected: FAIL because the report package does not exist.

- [ ] **Step 3: Implement compatibility checking and row enrichment**

Use these exact required fields:

```python
CORE_FIELDS = {
	"item_code",
	"warehouse",
	"stock_uom",
	"opening_qty",
	"in_qty",
	"out_qty",
	"bal_qty",
}
```

Call core `execute` first. Extract column field names. Raise `OperationalUOMCompatibilityError("Stock Balance", missing_fields)` before conversion when a field is absent.

Resolve distinct Item and Warehouse pairs once. Copy each core row before adding fields. Divide the four stock quantities by the conversion factor. Format only the balance display.

Do not pass or enable `show_alt_uom_balance`. Do not remove any valuation column or row value returned by core.

- [ ] **Step 4: Add exact report metadata and filters**

Use module `Stock Additional`, report type `Script Report`, reference DocType `Stock Ledger Entry`, `add_total_row: 1`, and roles `Stock User` and `Accounts Manager`.

Define these filters with the same types and defaults as Stock Balance:

```text
company, from_date, to_date, item_group, item_code, warehouse,
warehouse_type, valuation_field_type, show_variant_attributes,
show_stock_ageing_data, ignore_closing_balance,
include_zero_stock_items, show_dimension_wise_stock
```

Do not expose `include_uom` or `show_alt_uom_balance` in this report.

- [ ] **Step 5: Run tests and verify GREEN**

Run the report module.

Expected: PASS for core equality, operational values, one bulk call, and compatibility failure.

- [ ] **Step 6: Commit**

```bash
git add stock_additional/stock_additional/report/__init__.py stock_additional/stock_additional/report/operational_stock_balance
git commit -m "feat: add operational stock balance report"
```

### Task 11: Add the Operational Batch Balance report

**Files:**

- Create: `stock_additional/stock_additional/report/operational_batch_balance/__init__.py`
- Create: `stock_additional/stock_additional/report/operational_batch_balance/operational_batch_balance.py`
- Create: `stock_additional/stock_additional/report/operational_batch_balance/operational_batch_balance.js`
- Create: `stock_additional/stock_additional/report/operational_batch_balance/operational_batch_balance.json`
- Create: `stock_additional/stock_additional/report/operational_batch_balance/test_operational_batch_balance.py`

**Interfaces:**

- Consumes: `erpnext.stock.report.available_batch_report.available_batch_report.execute(filters)`.
- Consumes: `resolve_operational_uoms` and quantity helpers.
- Produces: Script Report `Operational Batch Balance` with `Stock Ledger Entry` as reference DocType.

- [ ] **Step 1: Write failing report adapter tests**

Patch the core report to return Item, Warehouse, Batch, expiry, and `balance_qty`.

Assert these core values remain unchanged. Assert these new values:

```python
self.assertEqual(row.operational_uom, "Pack")
self.assertEqual(row.operational_qty, 25 / 12)
self.assertEqual(row.operational_display, "2 Pack + 1 Pcs (25 Pcs)")
```

Assert missing `batch_no` or `balance_qty` raises `OperationalUOMCompatibilityError` before conversion.

- [ ] **Step 2: Run the report test and verify RED**

Run module `stock_additional.stock_additional.report.operational_batch_balance.test_operational_batch_balance`.

Expected: FAIL because the report does not exist.

- [ ] **Step 3: Implement the Available Batch Report adapter**

Require these exact core fields:

```python
CORE_FIELDS = {"item_code", "warehouse", "batch_no", "expiry_date", "balance_qty"}
```

Call core `execute` first. Preserve all core columns and copied row values. Resolve all Item and Warehouse pairs once.

Append `operational_uom`, numeric `operational_qty`, and `operational_display` columns.

- [ ] **Step 4: Add exact report metadata and filters**

Use module `Stock Additional`, report type `Script Report`, reference DocType `Stock Ledger Entry`, `add_total_row: 1`, and roles `Stock User` and `Accounts Manager`.

Define these filters with the same types and defaults as Available Batch Report:

```text
company, to_date, item_code, warehouse, warehouse_type,
batch_no, include_expired_batches, show_item_name
```

- [ ] **Step 5: Run tests and verify GREEN**

Run the report module.

Expected: PASS for core equality, Warehouse-specific resolution, one bulk call, and compatibility failure.

- [ ] **Step 6: Commit**

```bash
git add stock_additional/stock_additional/report/operational_batch_balance
git commit -m "feat: add operational batch balance report"
```

### Task 12: Extend preflight, migrate the test site, and run the regression gate

**Files:**

- Modify: `stock_additional/migration/preflight.py`
- Modify: `stock_additional/tests/test_preflight.py`
- Modify: `stock_additional/tests/test_stock_cutover_patch.py`
- Modify: `stock_additional/tests/test_hooks.py`
- Modify: `PROJECT_STATE.md`

**Interfaces:**

- Consumes: both exact Item Custom Field fixture contracts and all configured Operational UOM rows.
- Preserves: read-only `preflight.run()` and `preflight.check()`.
- Preserves: one assertion-only pre-model patch and an empty post-model section.

- [ ] **Step 1: Write failing preflight tests**

Replace the single field report with keyed field reports:

```python
"custom_fields": {
	"Item-custom_default_uom_warehouse": clean_field_report,
	"Item-custom_warehouse_uoms": clean_table_field_report,
}
```

Assert failure for a missing new field, a wrong `options` value, duplicate fixture ownership, duplicate Warehouse rows, missing conversion, and non-positive conversion.

Keep the existing tests for the old field, scanner provider, effective override, signature, legacy references, and read-only behavior.

Assert this final hook shape:

```python
self.assertEqual(
	set(hooks.doctype_js),
	set(TRANSACTION_DOCTYPES) | {"Batch", "Stock Reconciliation"},
)
for doctype in TRANSACTION_DOCTYPES:
	self.assertEqual(
		hooks.doctype_js[doctype],
		[
			"public/js/operational_uom/core.js",
			"public/js/operational_uom/transaction.js",
			"public/js/operational_uom/scanner.js",
			"public/js/operational_uom/selector.js",
		],
	)
self.assertEqual(
	hooks.doctype_js["Batch"],
	[
		"public/js/operational_uom/core.js",
		"public/js/operational_uom/batch.js",
	],
)
self.assertEqual(
	hooks.doctype_js["Stock Reconciliation"],
	[
		"public/js/operational_uom/core.js",
		"public/js/operational_uom/scanner.js",
		"public/js/operational_uom/selector.js",
		"public/js/operational_uom/stock_reconciliation.js",
	],
)
self.assertEqual(
	hooks.page_js,
	{
		"point-of-sale": [
			"public/js/operational_uom/core.js",
			"public/js/operational_uom/point_of_sale.js",
		],
	},
)
```

- [ ] **Step 2: Run preflight tests and verify RED**

Run modules `stock_additional.tests.test_preflight` and `stock_additional.tests.test_stock_cutover_patch`.

Expected: FAIL because preflight knows only one field and global configuration.

- [ ] **Step 3: Extend the read-only preflight**

Use exact-name constants for both fields. Make `_collect_fixture_owners(field_name)` accept the requested field identity.

Read override rows and conversion rows in bounded queries. Report invalid entries with `item_code`, `warehouse`, `uom`, `conversion_factor`, and `reason`.

Do not call `set_value`, `save`, `insert`, `delete`, `commit`, or any document mutation.

Keep `patches.txt` unchanged.

- [ ] **Step 4: Run targeted tests and verify GREEN**

Run these modules separately:

```text
stock_additional.tests.test_preflight
stock_additional.tests.test_stock_cutover_patch
stock_additional.tests.test_hooks
stock_additional.tests.test_item_validation
stock_additional.tests.test_uom_resolver
stock_additional.tests.test_barcode_scanner
stock_additional.tests.test_operational_quantities
stock_additional.tests.test_operational_api
stock_additional.tests.test_batch_operational_uom
stock_additional.tests.test_erpnext_source_contracts
```

Run both report test modules and the Node test.

Expected: every targeted test passes.

- [ ] **Step 5: Back up and migrate the dedicated test site after explicit migrate approval**

Run only after the user authorizes this site mutation:

```bash
docker exec frappe_docker_devcontainer-frappe-1 bash -lc '
  cd /workspace/development/frappe-bench &&
  export OP_UOM_WORKTREE=/workspace/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost backup --with-files &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost migrate
'
```

Expected: backup completes, model sync creates `Item Warehouse UOM`, fixtures sync both fields, and migrate finishes without a data patch.

- [ ] **Step 6: Run the full app and cross-app regression gate**

Run sequentially, never concurrently:

```bash
docker exec frappe_docker_devcontainer-frappe-1 bash -lc '
  cd /workspace/development/frappe-bench &&
  export OP_UOM_WORKTREE=/workspace/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost run-tests --app stock_additional &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost run-tests --module roti_ropi_pos.tests.test_source_contracts
'
```

Run the relevant ERPNext modules:

```bash
docker exec frappe_docker_devcontainer-frappe-1 bash -lc '
  cd /workspace/development/frappe-bench &&
  export OP_UOM_WORKTREE=/workspace/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost run-tests --module erpnext.stock.doctype.batch.test_batch &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost run-tests --module erpnext.stock.doctype.serial_and_batch_bundle.test_serial_and_batch_bundle &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost run-tests --module erpnext.stock.doctype.stock_reconciliation.test_stock_reconciliation &&
  PYTHONPATH="$OP_UOM_WORKTREE" bench --site stock-fresh.localhost run-tests --module erpnext.stock.report.stock_balance.test_stock_balance
'
```

Run lint from the worktree app root:

```bash
docker exec frappe_docker_devcontainer-frappe-1 bash -lc '
  cd /workspace/development/frappe-bench/apps/stock_additional/.worktrees/operational-uom &&
  /home/frappe/.local/bin/uvx ruff check . &&
  /home/frappe/.local/bin/uvx ruff format --check .
'
```

Expected: zero failures and zero lint errors.

- [ ] **Step 7: Run the Desk acceptance matrix**

Use `stock-fresh.localhost`. Record each result in `PROJECT_STATE.md`.

1. Scan a Batch with parent Warehouse, row Warehouse, and last scanned Warehouse.
2. Add and edit rows in one selling, buying, Stock Entry, Pick List, and subcontracting document.
3. Add a POS item by click, Batch scan, and Item Barcode with explicit UOM.
4. Change an automatic row Warehouse and confirm Stock Qty does not change.
5. Change UOM manually, then change Warehouse and confirm the manual UOM remains.
6. Open a Batch and verify total and Warehouse Operational UOM values.
7. Use the selector and confirm its Stock Qty equivalent equals the submitted bundle total.
8. Enter a fractional count and a whole-unit plus loose count in Stock Reconciliation.
9. Compare Operational Stock Balance core columns and valuation values with Stock Balance.
10. Compare Operational Batch Balance identifiers and Stock Qty with Available Batch Report.

Expected: every interface follows the approved design. Standard ERPNext reports remain unchanged.

- [ ] **Step 8: Update the project checkpoint and commit**

Replace obsolete status in `PROJECT_STATE.md`. Record commit hashes, exact test counts, migration evidence, acceptance results, unresolved risks, and the next action.

Review `git diff --check`, `git status --short`, and the staged diff before commit.

```bash
git add stock_additional/migration/preflight.py stock_additional/tests/test_preflight.py stock_additional/tests/test_stock_cutover_patch.py stock_additional/tests/test_hooks.py PROJECT_STATE.md
git commit -m "test: gate operational UOM rollout"
```

## Final self-review checklist

- [ ] Every design section from Goal through Rollout maps to at least one task above.
- [ ] No task changes Stock UOM storage or core ERPNext files.
- [ ] Every invalid explicit configuration raises before adapter mutation.
- [ ] Scalar resolution reads fresh Item state.
- [ ] Bulk resolution uses four bounded queries and one call per report.
- [ ] Serialized Items remain in Stock UOM in scans, rows, selector, and reconciliation.
- [ ] Item Barcode, manual, and linked-document UOM values take precedence.
- [ ] Stock Entry uses Source Warehouse before Target Warehouse.
- [ ] Batch total uses the Item global default and Warehouse rows use overrides.
- [ ] Selector entries and bundle quantities remain in Stock UOM.
- [ ] Stock Reconciliation writes only the standard `qty` field.
- [ ] Both app reports copy core values and fail on missing consumed fields.
- [ ] Both Custom Fields retain exact fixture identities.
- [ ] `patches.txt` still has one pre-model assertion patch and an empty post-model section.
- [ ] Worktree tests load Python and Desk hooks without changing the shared asset symlink.
- [ ] All function, field, report, and file names match across tasks.
