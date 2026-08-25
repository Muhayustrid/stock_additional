import inspect
import json
from pathlib import Path
from typing import Literal

import frappe
from frappe.utils import flt

CORE_SCANNER_METHOD = "erpnext.stock.utils.scan_barcode"
STOCK_SCANNER = "stock_additional.overrides.barcode_scanner.custom_scan_barcode"
DEFAULT_CUSTOM_FIELD_NAME = "Item-custom_default_uom_warehouse"
WAREHOUSE_CUSTOM_FIELD_NAME = "Item-custom_warehouse_uoms"
CUSTOM_FIELD_CONTRACTS = {
	DEFAULT_CUSTOM_FIELD_NAME: {
		"dt": "Item",
		"fieldname": "custom_default_uom_warehouse",
		"fieldtype": "Link",
		"options": "UOM",
		"insert_after": "stock_uom",
		"module": None,
	},
	WAREHOUSE_CUSTOM_FIELD_NAME: {
		"dt": "Item",
		"fieldname": "custom_warehouse_uoms",
		"fieldtype": "Table",
		"options": "Item Warehouse UOM",
		"insert_after": "custom_default_uom_warehouse",
		"module": "Stock Additional",
	},
}

UNSUPPORTED_PATHS = [
	"bakery_manufacturing.overrides.barcode_scanner.custom_scan_barcode",
	"bakery_manufacturing.overrides.barcode_scanner.resolve_batch_uom",
]
VALID_PHASES = ("staged_upgrade", "final")


def collect_invalid_custom_uom_items(*, include_warehouse_overrides: bool = True) -> list[dict]:
	global_items = frappe.db.get_all(
		"Item",
		filters={"custom_default_uom_warehouse": ["is", "set"]},
		fields=["name", "stock_uom", "custom_default_uom_warehouse"],
	)
	item_by_code = {item.name: item for item in global_items}
	override_rows = []
	if include_warehouse_overrides:
		override_rows = frappe.db.get_all(
			"Item Warehouse UOM",
			filters={"parenttype": "Item"},
			fields=["parent", "warehouse", "uom"],
		)
		override_item_codes = sorted({row.parent for row in override_rows} - set(item_by_code))
		if override_item_codes:
			override_items = frappe.db.get_all(
				"Item",
				filters={"name": ["in", override_item_codes]},
				fields=["name", "stock_uom"],
			)
			item_by_code.update({item.name: item for item in override_items})

	configured_rows = [
		{
			"item_code": item.name,
			"warehouse": None,
			"uom": item.custom_default_uom_warehouse,
			"stock_uom": item.stock_uom,
		}
		for item in global_items
		if item.custom_default_uom_warehouse
	]
	configured_rows.extend(
		{
			"item_code": row.parent,
			"warehouse": row.warehouse,
			"uom": row.uom,
			"stock_uom": item_by_code.get(row.parent, {}).get("stock_uom"),
		}
		for row in override_rows
	)

	if not configured_rows:
		return []

	item_names = sorted({row["item_code"] for row in configured_rows})
	uom_rows = frappe.db.get_all(
		"UOM Conversion Detail",
		filters={"parent": ["in", item_names], "parenttype": "Item"},
		fields=["parent", "uom", "conversion_factor"],
	)

	uom_map = {(row.parent, row.uom): flt(row.conversion_factor) for row in uom_rows}

	invalid = []
	seen_warehouses = set()
	reported_duplicates = set()
	for row in configured_rows:
		item_code = row["item_code"]
		warehouse = row["warehouse"]
		uom = row["uom"]
		factor = uom_map.get((item_code, uom))

		if warehouse is not None:
			warehouse_key = (item_code, warehouse)
			if warehouse_key in seen_warehouses and warehouse_key not in reported_duplicates:
				invalid.append(
					{
						"item_code": item_code,
						"warehouse": warehouse,
						"uom": uom,
						"conversion_factor": 0.0 if factor is None else factor,
						"reason": "duplicate_warehouse",
					}
				)
				reported_duplicates.add(warehouse_key)
			seen_warehouses.add(warehouse_key)

		if not warehouse and warehouse is not None:
			invalid.append(
				{
					"item_code": item_code,
					"warehouse": warehouse,
					"uom": uom,
					"conversion_factor": 0.0,
					"reason": "missing_warehouse",
				}
			)
		if uom == row["stock_uom"]:
			continue
		if factor is None or not uom:
			invalid.append(
				{
					"item_code": item_code,
					"warehouse": warehouse,
					"uom": uom,
					"conversion_factor": 0.0,
					"reason": "missing",
				}
			)
		elif factor <= 0:
			invalid.append(
				{
					"item_code": item_code,
					"warehouse": warehouse,
					"uom": uom,
					"conversion_factor": factor,
					"reason": "non_positive",
				}
			)

	invalid.sort(
		key=lambda row: (
			row["item_code"],
			row["warehouse"] or "",
			row["uom"] or "",
			row["reason"],
		)
	)
	return invalid


def collect_custom_field_contract(
	field_name: str = DEFAULT_CUSTOM_FIELD_NAME, *, require_database: bool = True
) -> dict:
	expected = {"name": field_name, **CUSTOM_FIELD_CONTRACTS[field_name]}
	fixture_content = json.loads(
		Path(frappe.get_app_path("stock_additional", "fixtures", "custom_field.json")).read_text()
	)
	fixture_matches = [row for row in fixture_content if row.get("name") == field_name]
	fixture_mismatches = {}
	if len(fixture_matches) != 1:
		fixture_mismatches["count"] = [len(fixture_matches), 1]
	else:
		fixture = fixture_matches[0]
		fixture_mismatches = {
			key: [fixture.get(key), expected_value]
			for key, expected_value in expected.items()
			if fixture.get(key) != expected_value
		}

	db_field = None
	mismatches = {}
	if require_database:
		db_field = frappe.db.get_value(
			"Custom Field",
			field_name,
			list(expected),
			as_dict=True,
		)
		if db_field:
			mismatches = {
				key: [db_field.get(key), expected_value]
				for key, expected_value in expected.items()
				if db_field.get(key) != expected_value
			}
		else:
			mismatches = {"name": [None, field_name]}

	fixture_owners = _collect_fixture_owners(field_name)
	database_exists = bool(db_field) if require_database else None
	ok = (
		not fixture_mismatches
		and fixture_owners == ["stock_additional"]
		and (not require_database or (database_exists and not mismatches))
	)

	return {
		"ok": ok,
		"name": field_name,
		"database_checked": require_database,
		"database_exists": database_exists,
		"mismatches": mismatches,
		"fixture_mismatches": fixture_mismatches,
		"fixture_owners": fixture_owners,
	}


def _normalize_filter(condition) -> tuple | None:
	"""Return ``(field, operator, value)`` for Frappe's legal simple-filter shapes.

	``frappe/database/query.py`` accepts ``[field, value]``, ``[field, operator,
	value]``, and the doctype-qualified ``[doctype, field, operator, value]``.
	Returns ``None`` for anything else so the caller can fail closed rather than
	silently treat an unreadable declaration as absent.
	"""
	if isinstance(condition, (list, tuple)):
		if len(condition) == 4:
			return condition[1], condition[2], condition[3]
		if len(condition) == 3:
			return condition[0], condition[1], condition[2]
		if len(condition) == 2:
			return condition[0], "=", condition[1]
	return None


def _filter_conditions(filters) -> list | None:
	"""Flatten a fixture's ``filters`` into a list of conditions, or ``None``.

	``None`` means the shape was not recognized; the caller fails closed.
	"""
	if isinstance(filters, dict):
		conditions = []
		for field, value in filters.items():
			if isinstance(value, (list, tuple)) and len(value) == 2:
				conditions.append((field, value[0], value[1]))
			else:
				conditions.append((field, "=", value))
		return conditions
	if isinstance(filters, (list, tuple)):
		return list(filters)
	return None


def _selects_target_field(filters, target_field_name: str) -> bool:
	"""Whether a fixture's filters can select the field this cutover owns.

	Unrecognized shapes return ``True``: an ownership gate must not report clean
	because it could not parse a declaration.
	"""
	conditions = _filter_conditions(filters)
	if conditions is None:
		return True
	target_fieldname = target_field_name.split("-", 1)[-1]
	for condition in conditions:
		parsed = _normalize_filter(condition)
		if parsed is None:
			return True
		field, operator, value = parsed
		if not isinstance(operator, str):
			return True
		if field not in {"name", "fieldname"} or operator.lower() not in {"=", "in"}:
			continue
		values = value if operator.lower() == "in" and isinstance(value, (list, tuple, set)) else [value]
		if (field == "name" and target_field_name in values) or (
			field == "fieldname" and target_fieldname in values
		):
			return True
	return False


def _collect_fixture_owners(field_name: str) -> list[str]:
	owners = set()
	for app in frappe.get_installed_apps():
		try:
			hooks = frappe.get_hooks(app_name=app)
		except Exception:
			# Hooks unreadable: claim ownership rather than report a clean gate.
			owners.add(app)
			continue
		for fixture in hooks.get("fixtures", []) or []:
			if fixture == "Custom Field":
				owners.add(app)
				continue
			if not isinstance(fixture, dict) or fixture.get("dt") != "Custom Field":
				continue
			filters = fixture.get("filters") or fixture.get("or_filters")
			if not filters:
				owners.add(app)
				continue
			if _selects_target_field(filters, field_name):
				owners.add(app)
	return sorted(owners)


def collect_scanner_providers() -> list[dict]:
	providers = []
	for app in frappe.get_installed_apps():
		try:
			hooks = frappe.get_hooks(app_name=app)
			overrides = hooks.get("override_whitelisted_methods", {}) or {}
			if CORE_SCANNER_METHOD in overrides:
				paths = overrides[CORE_SCANNER_METHOD]
				if isinstance(paths, str):
					paths = [paths]
				for path in paths:
					providers.append({"app": app, "path": path})
		except Exception:
			pass
	providers.sort(key=lambda p: (p["app"], p["path"]))
	return providers


def collect_legacy_references() -> list[dict]:
	references = []
	for path in UNSUPPORTED_PATHS:
		for script_type in ["Server Script", "Client Script", "Scheduled Job Type"]:
			if frappe.db.exists("DocType", script_type):
				content_field = "script" if script_type in ["Server Script", "Client Script"] else "method"
				rows = frappe.db.get_all(
					script_type,
					filters={content_field: ["like", f"%{path}%"]},
					fields=["name"],
				)
				for r in rows:
					references.append(
						{
							"kind": script_type,
							"name": r["name"] if isinstance(r, dict) else r.name,
							"field": content_field,
							"path": path,
						}
					)

	references.sort(key=lambda r: (r["kind"], r["name"], r["path"]))
	return references


def _check_signature_match() -> bool:
	try:
		from erpnext.stock.utils import scan_barcode as core_fn

		from stock_additional.overrides.barcode_scanner import custom_scan_barcode as stock_fn

		return tuple(inspect.signature(stock_fn).parameters.items()) == tuple(
			inspect.signature(core_fn).parameters.items()
		)
	except Exception:
		return False


def run(phase: Literal["staged_upgrade", "final"] = "final") -> dict:
	if phase not in VALID_PHASES:
		raise frappe.ValidationError(f"Unknown stock preflight phase: {phase}")

	is_final = phase == "final"
	invalid_items = collect_invalid_custom_uom_items(include_warehouse_overrides=is_final)
	custom_fields = {
		DEFAULT_CUSTOM_FIELD_NAME: collect_custom_field_contract(DEFAULT_CUSTOM_FIELD_NAME),
		WAREHOUSE_CUSTOM_FIELD_NAME: collect_custom_field_contract(
			WAREHOUSE_CUSTOM_FIELD_NAME, require_database=is_final
		),
	}
	providers = collect_scanner_providers()
	legacy_refs = collect_legacy_references()

	effective = ""
	try:
		effective = frappe.get_hooks("override_whitelisted_methods", {}).get(CORE_SCANNER_METHOD, "")
		if isinstance(effective, list):
			effective = effective[-1] if effective else ""
	except Exception:
		pass

	signature_ok = _check_signature_match()

	scanner_ok = (
		len(providers) == 1
		and providers[0]["app"] == "stock_additional"
		and providers[0]["path"] == STOCK_SCANNER
		and effective == STOCK_SCANNER
		and signature_ok
	)

	return {
		"phase": phase,
		"custom_uom_items": {
			"ok": len(invalid_items) == 0,
			"invalid": invalid_items,
		},
		"custom_fields": custom_fields,
		"scanner_hook": {
			"ok": scanner_ok,
			"method": CORE_SCANNER_METHOD,
			"providers": providers,
			"effective": effective,
			"expected": STOCK_SCANNER,
			"signature_matches_core": signature_ok,
		},
		"legacy_references": {
			"ok": len(legacy_refs) == 0,
			"references": legacy_refs,
		},
	}


def assert_clean(report: dict, phase: str = "final") -> None:
	failures = []
	if phase not in VALID_PHASES:
		failures.append(f"Unknown stock preflight phase: {phase}")
	elif report.get("phase") != phase:
		failures.append(
			f"Preflight report phase mismatch: report={report.get('phase')!r}, expected={phase!r}"
		)

	if not report.get("custom_uom_items", {}).get("ok"):
		invalid = report.get("custom_uom_items", {}).get("invalid", [])
		failures.append(f"Invalid custom UOM Items found ({len(invalid)}): {invalid}")

	custom_fields = report.get("custom_fields", {})
	for field_name in CUSTOM_FIELD_CONTRACTS:
		field = custom_fields.get(field_name, {})
		if not field.get("ok"):
			failures.append(
				f"Custom Field contract failed for {field_name}: "
				f"database_checked={field.get('database_checked')}, "
				f"database_exists={field.get('database_exists')}, "
				f"mismatches={field.get('mismatches')}, "
				f"fixture_mismatches={field.get('fixture_mismatches')}, "
				f"fixture_owners={field.get('fixture_owners')}"
			)

	sh = report.get("scanner_hook", {})
	if not sh.get("ok"):
		failures.append(
			f"Scanner hook contract failed: providers={sh.get('providers')}, "
			f"effective={sh.get('effective')}, signature_matches_core={sh.get('signature_matches_core')}"
		)

	lr = report.get("legacy_references", {})
	if not lr.get("ok"):
		failures.append(
			f"Unsupported legacy references found ({len(lr.get('references', []))}): {lr.get('references')}"
		)

	if failures:
		raise frappe.ValidationError(
			f"Stock preflight assertion failed for phase '{phase}':\n" + "\n".join(failures)
		)


def check(phase: Literal["staged_upgrade", "final"] = "final") -> dict:
	report = run(phase=phase)
	assert_clean(report, phase=phase)
	return report
