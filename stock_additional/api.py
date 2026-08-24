from dataclasses import asdict

import frappe

from stock_additional.quantities import calculate_count_stock_qty, format_operational_qty
from stock_additional.uom import ResolvedOperationalUOM, resolve_operational_uom


def _get_permission_checked_resolution(item_code: str, warehouse: str | None) -> ResolvedOperationalUOM:
	item = frappe.get_doc("Item", item_code)
	item.check_permission("read")
	if warehouse:
		warehouse_doc = frappe.get_doc("Warehouse", warehouse)
		warehouse_doc.check_permission("read")
	return resolve_operational_uom(item_code, warehouse)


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
