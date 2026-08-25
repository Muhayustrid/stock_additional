from erpnext.stock.report.available_batch_report.available_batch_report import execute as core_execute

from stock_additional.exceptions import OperationalUOMCompatibilityError
from stock_additional.quantities import format_operational_qty, to_operational_qty
from stock_additional.uom import resolve_operational_uoms

CORE_FIELDS = {"item_code", "warehouse", "batch_no", "expiry_date", "balance_qty"}
OPERATIONAL_FIELDS = ["operational_uom", "operational_qty", "operational_display"]


def _column_fieldnames(columns) -> set[str]:
	return {column.get("fieldname") for column in columns if isinstance(column, dict)}


def _missing_row_fields(rows) -> set[str]:
	missing = set()
	for row in rows:
		if not isinstance(row, dict):
			return set(CORE_FIELDS)
		missing.update(CORE_FIELDS - row.keys())
	return missing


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
			"label": "Operational Qty",
			"fieldname": "operational_qty",
			"fieldtype": "Float",
			"width": 120,
		},
		{
			"label": "Operational Display",
			"fieldname": "operational_display",
			"fieldtype": "Data",
			"width": 180,
		},
	]


def execute(filters=None):
	core_columns, core_rows = core_execute(filters)
	rows = [dict(row) for row in core_rows]
	missing_fields = (CORE_FIELDS - _column_fieldnames(core_columns)) | _missing_row_fields(rows)
	if missing_fields:
		raise OperationalUOMCompatibilityError("Available Batch Report", missing_fields)

	pairs = list(dict.fromkeys((row["item_code"], row["warehouse"]) for row in rows))
	resolutions = resolve_operational_uoms(pairs) if pairs else {}

	for row in rows:
		resolved = resolutions[(row["item_code"], row["warehouse"])]
		row.update(
			{
				"operational_uom": resolved.uom,
				"operational_qty": to_operational_qty(row["balance_qty"], resolved),
				"operational_display": format_operational_qty(row["balance_qty"], resolved),
			}
		)

	return [*core_columns, *_operational_columns()], rows
