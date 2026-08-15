import inspect
import json
from pathlib import Path
from typing import Literal

import frappe
from frappe.utils import flt

CORE_SCANNER_METHOD = "erpnext.stock.utils.scan_barcode"
STOCK_SCANNER = "stock_additional.overrides.barcode_scanner.custom_scan_barcode"
CUSTOM_FIELD_NAME = "Item-custom_default_uom_warehouse"

UNSUPPORTED_PATHS = [
	"bakery_manufacturing.overrides.barcode_scanner.custom_scan_barcode",
	"bakery_manufacturing.overrides.barcode_scanner.resolve_batch_uom",
]


def collect_invalid_custom_uom_items() -> list[dict]:
	items = frappe.db.get_all(
		"Item",
		filters={"custom_default_uom_warehouse": ["is", "set"]},
		fields=["name", "stock_uom", "custom_default_uom_warehouse"],
	)

	items = [
		item
		for item in items
		if item.custom_default_uom_warehouse and item.custom_default_uom_warehouse != item.stock_uom
	]

	if not items:
		return []

	item_names = [item.name for item in items]
	uom_rows = frappe.db.get_all(
		"UOM Conversion Detail",
		filters={"parent": ["in", item_names], "parenttype": "Item"},
		fields=["parent", "uom", "conversion_factor"],
	)

	uom_map = {}
	for row in uom_rows:
		uom_map[(row.parent, row.uom)] = flt(row.conversion_factor)

	invalid = []
	for item in items:
		custom_uom = item.custom_default_uom_warehouse
		key = (item.name, custom_uom)
		if key not in uom_map:
			invalid.append(
				{
					"item_code": item.name,
					"stock_uom": item.stock_uom,
					"custom_uom": custom_uom,
					"conversion_factor": 0.0,
					"reason": "missing",
				}
			)
		else:
			factor = uom_map[key]
			if factor <= 0:
				invalid.append(
					{
						"item_code": item.name,
						"stock_uom": item.stock_uom,
						"custom_uom": custom_uom,
						"conversion_factor": factor,
						"reason": "non_positive",
					}
				)

	invalid.sort(key=lambda r: r["item_code"])
	return invalid


def collect_custom_field_contract() -> dict:
	db_field = frappe.db.get_value(
		"Custom Field",
		CUSTOM_FIELD_NAME,
		["name", "dt", "fieldname", "fieldtype", "options", "insert_after", "module"],
		as_dict=True,
	)

	if not db_field:
		return {
			"ok": False,
			"name": CUSTOM_FIELD_NAME,
			"database_exists": False,
			"mismatches": {"name": [None, CUSTOM_FIELD_NAME]},
			"fixture_owners": _collect_fixture_owners(),
		}

	fixture_content = json.loads(
		Path(frappe.get_app_path("stock_additional", "fixtures", "custom_field.json")).read_text()
	)
	expected = fixture_content[0]

	keys_to_check = ["dt", "fieldname", "fieldtype", "options", "insert_after", "module"]
	mismatches = {}
	for key in keys_to_check:
		actual_val = db_field.get(key)
		expected_val = expected.get(key)
		if actual_val != expected_val:
			mismatches[key] = [actual_val, expected_val]

	fixture_owners = _collect_fixture_owners()
	ok = (len(mismatches) == 0) and (fixture_owners == ["stock_additional"])

	return {
		"ok": ok,
		"name": CUSTOM_FIELD_NAME,
		"database_exists": True,
		"mismatches": mismatches,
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


def _selects_target_field(filters, target_fieldname: str) -> bool:
	"""Whether a fixture's filters can select the field this cutover owns.

	Unrecognized shapes return ``True``: an ownership gate must not report clean
	because it could not parse a declaration.
	"""
	conditions = _filter_conditions(filters)
	if conditions is None:
		return True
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
		if (field == "name" and CUSTOM_FIELD_NAME in values) or (
			field == "fieldname" and target_fieldname in values
		):
			return True
	return False


def _collect_fixture_owners() -> list[str]:
	owners = set()
	target_fieldname = CUSTOM_FIELD_NAME.split("-", 1)[-1]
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
			if _selects_target_field(filters, target_fieldname):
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
	invalid_items = collect_invalid_custom_uom_items()
	custom_field = collect_custom_field_contract()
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
		"custom_field": custom_field,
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

	if not report.get("custom_uom_items", {}).get("ok"):
		invalid = report.get("custom_uom_items", {}).get("invalid", [])
		failures.append(f"Invalid custom UOM Items found ({len(invalid)}): {invalid}")

	cf = report.get("custom_field", {})
	if not cf.get("ok"):
		failures.append(
			f"Custom Field contract failed: database_exists={cf.get('database_exists')}, "
			f"mismatches={cf.get('mismatches')}, fixture_owners={cf.get('fixture_owners')}"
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
