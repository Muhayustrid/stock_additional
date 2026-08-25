import json
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

from stock_additional.exceptions import OperationalUOMCompatibilityError
from stock_additional.uom import ResolvedOperationalUOM

OPERATIONAL_FIELDS = [
	"operational_uom",
	"operational_opening_qty",
	"operational_in_qty",
	"operational_out_qty",
	"operational_balance_qty",
	"operational_balance_display",
]


def _adapter():
	from . import operational_stock_balance

	return operational_stock_balance


def _columns(*, include_warehouse=True):
	columns = [
		{"fieldname": "item_code", "label": "Item"},
	]
	if include_warehouse:
		columns.append({"fieldname": "warehouse", "label": "Warehouse"})
	columns.extend(
		[
			{"fieldname": "stock_uom", "label": "Stock UOM"},
			{"fieldname": "opening_qty", "label": "Opening Qty"},
			{"fieldname": "in_qty", "label": "In Qty"},
			{"fieldname": "out_qty", "label": "Out Qty"},
			{"fieldname": "bal_qty", "label": "Balance Qty"},
			{"fieldname": "bal_val", "label": "Balance Value"},
		]
	)
	return columns


def _row(item_code="ITEM-1", warehouse="Warehouse - C", *, opening=20, in_qty=10, out_qty=5, balance=25):
	return {
		"item_code": item_code,
		"warehouse": warehouse,
		"stock_uom": "Pcs",
		"opening_qty": opening,
		"in_qty": in_qty,
		"out_qty": out_qty,
		"bal_qty": balance,
		"bal_val": 125.25,
		"valuation_rate": 5.01,
	}


def _resolution(item_code, warehouse, *, uom="Pack", factor=10):
	return ResolvedOperationalUOM(
		item_code=item_code,
		warehouse=warehouse,
		uom=uom,
		stock_uom="Pcs",
		conversion_factor=factor,
		source="warehouse",
		must_be_whole_number=True,
	)


class TestOperationalStockBalance(TestCase):
	def test_enriches_copied_rows_without_changing_core_columns_or_values(self):
		adapter = _adapter()
		core_columns = _columns()
		core_rows = [_row()]
		original_columns = [column.copy() for column in core_columns]
		original_rows = [row.copy() for row in core_rows]
		resolution = _resolution("ITEM-1", "Warehouse - C")
		events = []

		def core_execute(filters):
			events.append("core")
			return core_columns, core_rows

		def resolve(pairs):
			events.append("resolve")
			self.assertEqual(pairs, [("ITEM-1", "Warehouse - C")])
			return {("ITEM-1", "Warehouse - C"): resolution}

		with (
			patch.object(adapter, "core_execute", side_effect=core_execute),
			patch.object(adapter, "resolve_operational_uoms", side_effect=resolve),
			patch("stock_additional.quantities.frappe.get_precision", return_value=3),
		):
			columns, rows = adapter.execute({"company": "_Test Company"})

		self.assertEqual(events, ["core", "resolve"])
		self.assertEqual(core_columns, original_columns)
		self.assertEqual(core_rows, original_rows)
		self.assertEqual(columns[: len(original_columns)], original_columns)
		self.assertEqual(
			[column["fieldname"] for column in columns[len(original_columns) :]], OPERATIONAL_FIELDS
		)
		self.assertEqual({key: rows[0][key] for key in original_rows[0]}, original_rows[0])
		self.assertEqual({key for key in rows[0] if key not in original_rows[0]}, set(OPERATIONAL_FIELDS))
		self.assertEqual(rows[0]["operational_uom"], "Pack")
		self.assertEqual(rows[0]["operational_opening_qty"], 2)
		self.assertEqual(rows[0]["operational_in_qty"], 1)
		self.assertEqual(rows[0]["operational_out_qty"], 0.5)
		self.assertEqual(rows[0]["operational_balance_qty"], 2.5)
		self.assertEqual(rows[0]["operational_balance_display"], "2 Pack + 5 Pcs (25 Pcs)")

	def test_resolves_distinct_item_warehouse_pairs_in_one_bulk_call(self):
		adapter = _adapter()
		core_columns = _columns()
		core_rows = [
			_row("ITEM-1", "Warehouse - C", opening=0, in_qty=10, out_qty=0, balance=10),
			_row("ITEM-2", "Warehouse - D", opening=10, in_qty=0, out_qty=5, balance=5),
		] * 50
		resolutions = {
			("ITEM-1", "Warehouse - C"): _resolution("ITEM-1", "Warehouse - C"),
			("ITEM-2", "Warehouse - D"): _resolution("ITEM-2", "Warehouse - D", uom="Box", factor=5),
		}

		with (
			patch.object(adapter, "core_execute", return_value=(core_columns, core_rows)),
			patch.object(
				adapter,
				"resolve_operational_uoms",
				return_value=resolutions,
			) as resolve_bulk,
			patch("stock_additional.quantities.frappe.get_precision", return_value=3),
		):
			_operational_columns, rows = adapter.execute({})

		resolve_bulk.assert_called_once_with([("ITEM-1", "Warehouse - C"), ("ITEM-2", "Warehouse - D")])
		self.assertEqual(len(rows), 100)

	def test_strips_forbidden_core_flags_without_mutating_caller_filters_or_filter_shape(self):
		adapter = _adapter()
		caller_filters = {
			"company": "_Test Company",
			"from_date": "2026-01-01",
			"item_code": ["ITEM-1"],
			"warehouse": ["Warehouse - C"],
			"show_alt_uom_balance": 1,
			"include_uom": "Pack",
		}
		original_filters = caller_filters.copy()
		received_filters = []

		def core_execute(filters):
			received_filters.append(filters)
			return _columns(), []

		with patch.object(adapter, "core_execute", side_effect=core_execute):
			adapter.execute(caller_filters)

		self.assertEqual(received_filters[0].company, "_Test Company")
		self.assertEqual(
			received_filters,
			[
				{
					"company": "_Test Company",
					"from_date": "2026-01-01",
					"item_code": ["ITEM-1"],
					"warehouse": ["Warehouse - C"],
				}
			],
		)
		self.assertEqual(caller_filters, original_filters)

	def test_raises_named_compatibility_error_before_resolving(self):
		adapter = _adapter()
		with (
			patch.object(
				adapter,
				"core_execute",
				return_value=(
					[column for column in _columns() if column["fieldname"] != "warehouse"],
					[_row()],
				),
			),
			patch.object(adapter, "resolve_operational_uoms") as resolve_bulk,
		):
			with self.assertRaises(OperationalUOMCompatibilityError) as context:
				adapter.execute({})

		self.assertEqual(context.exception.report_name, "Stock Balance")
		self.assertEqual(context.exception.missing_fields, {"warehouse"})
		self.assertIn("warehouse", str(context.exception))
		resolve_bulk.assert_not_called()

	def test_report_metadata_and_filters_are_app_owned_and_core_aligned(self):
		report_dir = Path(__file__).parent
		metadata = json.loads((report_dir / "operational_stock_balance.json").read_text())
		self.assertEqual(metadata["module"], "Stock Additional")
		self.assertEqual(metadata["report_type"], "Script Report")
		self.assertEqual(metadata["ref_doctype"], "Stock Ledger Entry")
		self.assertEqual(metadata["add_total_row"], 1)
		self.assertEqual({role["role"] for role in metadata["roles"]}, {"Stock User", "Accounts Manager"})

		javascript = (report_dir / "operational_stock_balance.js").read_text()
		self.assertIn('frappe.query_reports["Operational Stock Balance"]', javascript)
		for fieldname in (
			"company",
			"from_date",
			"to_date",
			"item_group",
			"item_code",
			"warehouse",
			"warehouse_type",
			"valuation_field_type",
			"show_variant_attributes",
			"show_stock_ageing_data",
			"ignore_closing_balance",
			"include_zero_stock_items",
			"show_dimension_wise_stock",
		):
			self.assertIn(f'fieldname: "{fieldname}"', javascript)
		self.assertNotIn('fieldname: "include_uom"', javascript)
		self.assertNotIn('fieldname: "show_alt_uom_balance"', javascript)
