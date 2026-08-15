import frappe
from erpnext.stock.utils import scan_barcode as original_scan_barcode

from stock_additional.uom import resolve_item_custom_uom


@frappe.whitelist()
def custom_scan_barcode(search_value: str, ctx: dict | str | None = None):
	data = original_scan_barcode(search_value, ctx)
	if not data or not data.get("batch_no") or not data.get("item_code"):
		return data

	resolved = resolve_item_custom_uom(data["item_code"])
	if not resolved:
		return data

	enriched = dict(data)
	enriched["uom"] = resolved.uom
	enriched["conversion_factor"] = resolved.conversion_factor
	return enriched
