import frappe
from erpnext.stock.doctype.batch.batch import get_batch_qty
from frappe.utils import flt

from stock_additional.quantities import format_operational_qty, to_operational_qty
from stock_additional.uom import resolve_operational_uom, resolve_operational_uoms


def _balance(stock_qty, resolved):
	return {
		"stock_qty": stock_qty,
		"stock_uom": resolved.stock_uom,
		"operational_qty": to_operational_qty(stock_qty, resolved),
		"operational_uom": resolved.uom,
		"display": format_operational_qty(stock_qty, resolved),
	}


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

	total_resolution = resolve_operational_uom(batch.item, None)
	total_stock_qty = flt(batch.batch_qty)
	pairs = list(
		dict.fromkeys(
			(batch.item, row.get("warehouse"))
			for row in warehouse_rows
			if row.get("warehouse") and flt(row.get("qty")) != 0
		)
	)
	resolutions = resolve_operational_uoms(pairs) if pairs else {}

	warehouses = []
	for row in warehouse_rows:
		warehouse = row.get("warehouse")
		stock_qty = flt(row.get("qty"))
		if not warehouse or stock_qty == 0:
			continue
		warehouses.append(
			{
				"warehouse": warehouse,
				**_balance(stock_qty, resolutions[(batch.item, warehouse)]),
			}
		)

	return {
		"item_code": batch.item,
		"total": _balance(total_stock_qty, total_resolution),
		"warehouses": warehouses,
	}
