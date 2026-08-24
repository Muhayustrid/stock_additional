from collections.abc import Mapping

import frappe
from erpnext.stock.utils import scan_barcode as original_scan_barcode

from stock_additional.uom import resolve_operational_uom


@frappe.whitelist()
def custom_scan_barcode(search_value: str, ctx: dict | str | None = None):
	data = original_scan_barcode(search_value, ctx)

	if isinstance(ctx, str):
		try:
			ctx = frappe.parse_json(ctx)
		except TypeError, ValueError:
			ctx = {}
	if not isinstance(ctx, Mapping):
		ctx = {}

	if not isinstance(data, Mapping):
		return data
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
