import frappe
from erpnext.stock.report.stock_balance.stock_balance import execute as core_execute

from stock_additional.exceptions import OperationalUOMCompatibilityError
from stock_additional.quantities import format_operational_qty, to_operational_qty
from stock_additional.uom import resolve_operational_uoms

CORE_FIELDS = {
	"item_code",
	"warehouse",
	"stock_uom",
	"opening_qty",
	"in_qty",
	"out_qty",
	"bal_qty",
}
OPERATIONAL_FIELDS = [
	"operational_uom",
	"operational_opening_qty",
	"operational_in_qty",
	"operational_out_qty",
	"operational_balance_qty",
	"operational_balance_display",
]


def _column_fieldnames(columns) -> set[str]:
	return {column.get("fieldname") for column in columns if isinstance(column, dict)}


def _operational_columns() -> list[dict]:
	return [
		{
			"label": "Operational UOM",
			"fieldname": "operational_uom",
			"fieldtype": "Link",
			"options": "UOM",
			"width": 90,
		},
		{
			"label": "Opening Qty (Operational)",
			"fieldname": "operational_opening_qty",
			"fieldtype": "Float",
			"width": 120,
		},
		{
			"label": "In Qty (Operational)",
			"fieldname": "operational_in_qty",
			"fieldtype": "Float",
			"width": 110,
		},
		{
			"label": "Out Qty (Operational)",
			"fieldname": "operational_out_qty",
			"fieldtype": "Float",
			"width": 110,
		},
		{
			"label": "Balance Qty (Operational)",
			"fieldname": "operational_balance_qty",
			"fieldtype": "Float",
			"width": 120,
		},
		{
			"label": "Balance (Operational)",
			"fieldname": "operational_balance_display",
			"fieldtype": "Data",
			"width": 180,
		},
	]


def execute(filters=None):
	core_filters = frappe._dict(filters or {})
	core_filters.pop("show_alt_uom_balance", None)
	core_filters.pop("include_uom", None)
	core_columns, core_rows = core_execute(core_filters)
	missing_fields = CORE_FIELDS - _column_fieldnames(core_columns)
	if missing_fields:
		raise OperationalUOMCompatibilityError("Stock Balance", missing_fields)

	rows = [dict(row) for row in core_rows]
	pairs = list(dict.fromkeys((row["item_code"], row["warehouse"]) for row in rows))
	resolutions = resolve_operational_uoms(pairs) if pairs else {}

	for row in rows:
		resolved = resolutions[(row["item_code"], row["warehouse"])]
		row.update(
			{
				"operational_uom": resolved.uom,
				"operational_opening_qty": to_operational_qty(row["opening_qty"], resolved),
				"operational_in_qty": to_operational_qty(row["in_qty"], resolved),
				"operational_out_qty": to_operational_qty(row["out_qty"], resolved),
				"operational_balance_qty": to_operational_qty(row["bal_qty"], resolved),
				"operational_balance_display": format_operational_qty(row["bal_qty"], resolved),
			}
		)

	return [*core_columns, *_operational_columns()], rows
