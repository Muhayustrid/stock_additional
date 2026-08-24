from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

import frappe
from frappe.utils import flt

from stock_additional.exceptions import InvalidCustomUOMError


@dataclass(frozen=True)
class ResolvedOperationalUOM:
	item_code: str
	warehouse: str | None
	uom: str
	stock_uom: str
	conversion_factor: float
	source: Literal["warehouse", "item", "stock"]
	must_be_whole_number: bool


@dataclass(frozen=True)
class ResolvedCustomUOM:
	uom: str
	conversion_factor: float


def _item_code(item) -> str:
	return item.get("name") or item.get("item_code")


def _item_uom_names(item) -> set[str]:
	names = {item.get("stock_uom")} if item.get("stock_uom") else set()
	if item.get("custom_default_uom_warehouse"):
		names.add(item.custom_default_uom_warehouse)
	for row in item.get("custom_warehouse_uoms", []) or []:
		if row.get("uom"):
			names.add(row.get("uom"))
	return names


def _load_uom_metadata(item) -> dict[str, bool]:
	names = _item_uom_names(item)
	if not names:
		return {}
	rows = frappe.get_all(
		"UOM",
		filters={"name": ["in", sorted(names)]},
		fields=["name", "must_be_whole_number"],
	)
	return {row.get("name"): bool(row.get("must_be_whole_number")) for row in rows}


def _conversion_factors(item) -> dict[str, float]:
	factors = {}
	for row in item.get("uoms", []) or []:
		uom = row.get("uom")
		if uom:
			factors[uom] = flt(row.get("conversion_factor"))
	return factors


def _invalid_uom(item, uom, reason, warehouse=None):
	raise InvalidCustomUOMError(_item_code(item), uom, reason, warehouse=warehouse)


def _validate_explicit_uom(item, uom, factors, uom_metadata=None, warehouse=None):
	if not uom:
		return
	if uom_metadata is not None and uom not in uom_metadata:
		_invalid_uom(item, uom, "missing_uom", warehouse)
	if uom == item.get("stock_uom"):
		return

	factor = factors.get(uom)
	if factor is None:
		_invalid_uom(item, uom, "missing", warehouse)
	if factor <= 0:
		_invalid_uom(item, uom, "non_positive", warehouse)


def _validate_item_configuration(item, uom_metadata=None) -> dict[str, float]:
	factors = _conversion_factors(item)
	_validate_explicit_uom(item, item.get("custom_default_uom_warehouse"), factors, uom_metadata)

	seen_warehouses = set()
	for row in item.get("custom_warehouse_uoms", []) or []:
		warehouse = row.get("warehouse")
		uom = row.get("uom")
		if not warehouse:
			_invalid_uom(item, uom, "missing_warehouse")
		if warehouse in seen_warehouses:
			_invalid_uom(item, uom, "duplicate_warehouse", warehouse)
		seen_warehouses.add(warehouse)
		if not uom:
			_invalid_uom(item, uom, "missing", warehouse)
		_validate_explicit_uom(item, uom, factors, uom_metadata, warehouse)

	return factors


def _uom_whole_number(item, uom, warehouse=None, uom_metadata=None) -> bool:
	if uom_metadata is not None:
		if uom not in uom_metadata:
			_invalid_uom(item, uom, "missing_uom", warehouse)
		return bool(uom_metadata.get(uom, False))
	return bool(frappe.db.get_value("UOM", uom, "must_be_whole_number"))


def _resolve_item_operational_uom(item, warehouse=None, uom_metadata=None) -> ResolvedOperationalUOM:
	factors = _validate_item_configuration(item, uom_metadata)
	stock_uom = item.get("stock_uom")
	item_code = _item_code(item)

	if item.get("has_serial_no"):
		return ResolvedOperationalUOM(
			item_code=item_code,
			warehouse=warehouse,
			uom=stock_uom,
			stock_uom=stock_uom,
			conversion_factor=1.0,
			source="stock",
			must_be_whole_number=_uom_whole_number(item, stock_uom, uom_metadata=uom_metadata),
		)

	override = next(
		(row for row in item.get("custom_warehouse_uoms", []) or [] if row.get("warehouse") == warehouse),
		None,
	)
	if override is not None:
		uom = override.get("uom")
		source = "warehouse"
	elif item.get("custom_default_uom_warehouse"):
		uom = item.get("custom_default_uom_warehouse")
		source = "item"
	else:
		uom = stock_uom
		source = "stock"

	return ResolvedOperationalUOM(
		item_code=item_code,
		warehouse=warehouse,
		uom=uom,
		stock_uom=stock_uom,
		conversion_factor=1.0 if uom == stock_uom else factors[uom],
		source=source,
		must_be_whole_number=_uom_whole_number(item, uom, warehouse, uom_metadata),
	)


def resolve_operational_uom(item_code: str, warehouse: str | None = None) -> ResolvedOperationalUOM:
	item = frappe.get_doc("Item", item_code)
	return _resolve_item_operational_uom(item, warehouse, _load_uom_metadata(item))


def resolve_operational_uoms(
	pairs: Iterable[tuple[str, str | None]],
) -> dict[tuple[str, str | None], ResolvedOperationalUOM]:
	unique_pairs = list(dict.fromkeys(pairs))
	if not unique_pairs:
		return {}

	item_codes = list(dict.fromkeys(item_code for item_code, _warehouse in unique_pairs))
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

	item_by_code = {row.get("name"): frappe._dict(row) for row in item_rows}
	overrides_by_item = {}
	for row in override_rows:
		overrides_by_item.setdefault(row.get("parent"), []).append(frappe._dict(row))
	conversions_by_item = {}
	uom_names = set()
	for item in item_by_code.values():
		if item.get("stock_uom"):
			uom_names.add(item.stock_uom)
		if item.get("custom_default_uom_warehouse"):
			uom_names.add(item.custom_default_uom_warehouse)
	for row in override_rows:
		if row.get("uom"):
			uom_names.add(row.get("uom"))
	for row in conversion_rows:
		conversions_by_item.setdefault(row.get("parent"), []).append(frappe._dict(row))
		if row.get("uom"):
			uom_names.add(row.get("uom"))

	uom_rows = frappe.get_all(
		"UOM",
		filters={"name": ["in", sorted(uom_names)]},
		fields=["name", "must_be_whole_number"],
	)
	uom_metadata = {row.get("name"): bool(row.get("must_be_whole_number")) for row in uom_rows}

	resolved = {}
	for pair in unique_pairs:
		item_code, warehouse = pair
		item = item_by_code[item_code]
		item.uoms = conversions_by_item.get(item_code, [])
		item.custom_warehouse_uoms = overrides_by_item.get(item_code, [])
		resolved[pair] = _resolve_item_operational_uom(item, warehouse, uom_metadata)
	return resolved


def validate_item_operational_uoms(item, method=None) -> None:
	_validate_item_configuration(item, _load_uom_metadata(item))


def resolve_custom_uom(item) -> ResolvedCustomUOM | None:
	resolved = _resolve_item_operational_uom(item, uom_metadata=_load_uom_metadata(item))
	if resolved.uom == resolved.stock_uom:
		return None
	return ResolvedCustomUOM(resolved.uom, resolved.conversion_factor)


def resolve_item_custom_uom(item_code: str) -> ResolvedCustomUOM | None:
	resolved = resolve_operational_uom(item_code)
	if resolved.uom == resolved.stock_uom:
		return None
	return ResolvedCustomUOM(resolved.uom, resolved.conversion_factor)


def validate_item_custom_uom(item, method=None) -> None:
	validate_item_operational_uoms(item, method)
