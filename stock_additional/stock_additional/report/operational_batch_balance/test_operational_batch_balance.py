import json
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

import erpnext

from stock_additional.exceptions import OperationalUOMCompatibilityError
from stock_additional.uom import ResolvedOperationalUOM

OPERATIONAL_FIELDS = ["operational_uom", "operational_qty", "operational_display"]
CORE_FIELDS = {"item_code", "warehouse", "batch_no", "expiry_date", "balance_qty"}


def _adapter():
	from . import operational_batch_balance

	return operational_batch_balance


def _columns(*, missing=None):
	return [
		{"fieldname": fieldname, "label": label}
		for fieldname, label in (
			("item_code", "Item"),
			("warehouse", "Warehouse"),
			("batch_no", "Batch"),
			("expiry_date", "Expiry Date"),
			("balance_qty", "Balance Qty"),
			("batch_value", "Batch Value"),
		)
		if fieldname != missing
	]


def _row(item_code="ITEM-1", warehouse="Warehouse - C", *, batch_no="BATCH-1", balance=25):
	return {
		"item_code": item_code,
		"warehouse": warehouse,
		"batch_no": batch_no,
		"expiry_date": "2026-12-31",
		"balance_qty": balance,
		"batch_value": 125.25,
	}


def _resolution(item_code, warehouse, *, uom="Pack", factor=12):
	return ResolvedOperationalUOM(
		item_code=item_code,
		warehouse=warehouse,
		uom=uom,
		stock_uom="Pcs",
		conversion_factor=factor,
		source="warehouse",
		must_be_whole_number=True,
	)


def _filters_source(text):
	start = text.index("\tfilters: [")
	end = text.index("\n\t],", start) + len("\n\t],")
	return text[start:end]


class TestOperationalBatchBalance(TestCase):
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
		self.assertEqual(rows[0]["operational_qty"], 25 / 12)
		self.assertEqual(rows[0]["operational_display"], "2 Pack + 1 Pcs (25 Pcs)")

	def test_resolves_distinct_item_warehouse_pairs_in_one_bulk_call(self):
		adapter = _adapter()
		core_rows = [
			_row("ITEM-1", "Warehouse - C", batch_no="BATCH-1", balance=12),
			_row("ITEM-2", "Warehouse - D", batch_no="BATCH-2", balance=5),
		] * 50
		resolutions = {
			("ITEM-1", "Warehouse - C"): _resolution("ITEM-1", "Warehouse - C"),
			("ITEM-2", "Warehouse - D"): _resolution("ITEM-2", "Warehouse - D", uom="Box", factor=5),
		}

		with (
			patch.object(adapter, "core_execute", return_value=(_columns(), core_rows)),
			patch.object(
				adapter,
				"resolve_operational_uoms",
				return_value=resolutions,
			) as resolve_bulk,
			patch("stock_additional.quantities.frappe.get_precision", return_value=3),
		):
			_columns_result, rows = adapter.execute({})

		resolve_bulk.assert_called_once_with([("ITEM-1", "Warehouse - C"), ("ITEM-2", "Warehouse - D")])
		self.assertEqual(len(rows), 100)

	def test_missing_consumed_field_fails_before_conversion(self):
		adapter = _adapter()
		for missing in ("batch_no", "balance_qty"):
			with self.subTest(missing=missing):
				with (
					patch.object(adapter, "core_execute", return_value=(_columns(missing=missing), [_row()])),
					patch.object(adapter, "resolve_operational_uoms") as resolve_bulk,
					patch.object(adapter, "to_operational_qty") as convert,
				):
					with self.assertRaises(OperationalUOMCompatibilityError) as context:
						adapter.execute({})

				self.assertEqual(context.exception.report_name, "Available Batch Report")
				self.assertEqual(context.exception.missing_fields, {missing})
				resolve_bulk.assert_not_called()
				convert.assert_not_called()

	def test_report_metadata_and_filters_match_installed_available_batch_report(self):
		report_dir = Path(__file__).parent
		metadata = json.loads((report_dir / "operational_batch_balance.json").read_text())
		self.assertEqual(metadata["module"], "Stock Additional")
		self.assertEqual(metadata["report_type"], "Script Report")
		self.assertEqual(metadata["ref_doctype"], "Stock Ledger Entry")
		self.assertEqual(metadata["add_total_row"], 1)
		self.assertEqual({role["role"] for role in metadata["roles"]}, {"Stock User", "Accounts Manager"})

		javascript = (report_dir / "operational_batch_balance.js").read_text()
		self.assertIn('frappe.query_reports["Operational Batch Balance"]', javascript)
		core_javascript = (
			Path(erpnext.__file__).parent / "stock/report/available_batch_report/available_batch_report.js"
		).read_text()
		self.assertEqual(_filters_source(javascript), _filters_source(core_javascript))
