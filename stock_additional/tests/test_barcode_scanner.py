import unittest
from unittest.mock import Mock, call, patch

import frappe
from frappe.tests import IntegrationTestCase

from stock_additional.overrides.barcode_scanner import custom_scan_barcode
from stock_additional.tests import fixtures

# This class fully mocks the resolver and the core scanner, so nothing here
# reaches the database — these names are arbitrary labels, not records.
STUB_CUSTOM_UOM = "Carton"


def resolved_uom(uom=STUB_CUSTOM_UOM, stock_uom="Pcs", conversion_factor=1000.0):
	return type(
		"Resolved",
		(),
		{
			"uom": uom,
			"stock_uom": stock_uom,
			"conversion_factor": conversion_factor,
		},
	)()


class TestCustomScanBarcode(unittest.TestCase):
	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_delegates_to_core_first(self, core_scan, resolve):
		parent = Mock()
		parent.attach_mock(core_scan, "core_scan")
		parent.attach_mock(resolve, "resolve")

		core_scan.return_value = {"item_code": "ITEM-1", "batch_no": "BATCH-1"}
		resolve.return_value = resolved_uom()

		result = custom_scan_barcode("BATCH-1", {"company": "Company"})

		self.assertEqual(
			parent.mock_calls,
			[
				call.core_scan("BATCH-1", {"company": "Company"}),
				call.resolve("ITEM-1", None),
			],
		)
		self.assertEqual(result["uom"], STUB_CUSTOM_UOM)

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_item_barcode_without_uom_uses_operational_uom(self, core_scan, resolve):
		core_result = {"item_code": "ITEM-1", "barcode": "CODE", "uom": None}
		core_scan.return_value = core_result
		resolve.return_value = resolved_uom()

		result = custom_scan_barcode("CODE")

		resolve.assert_called_once_with("ITEM-1", None)
		self.assertEqual(result["uom"], STUB_CUSTOM_UOM)
		self.assertEqual(result["conversion_factor"], 1000.0)
		self.assertIsNot(result, core_result)
		self.assertIsNone(core_result["uom"])

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_batch_result_missing_item_code_bypasses_resolver(self, core_scan, resolve):
		core_result = {"batch_no": "BATCH-1", "warehouse": "Stores - C"}
		core_scan.return_value = core_result

		result = custom_scan_barcode("BATCH-1")

		resolve.assert_not_called()
		self.assertIs(result, core_result)
		self.assertEqual(core_result, {"batch_no": "BATCH-1", "warehouse": "Stores - C"})

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_valid_batch_enriches_a_copy(self, core_scan, resolve):
		core_result = {
			"item_code": "ITEM-1",
			"batch_no": "BATCH-1",
			"default_warehouse": "Stores - C",
			"extra_meta": "preserved",
		}
		core_scan.return_value = core_result
		resolve.return_value = resolved_uom()

		result = custom_scan_barcode("BATCH-1", {"operational_warehouse": "Stores - C"})

		resolve.assert_called_once_with("ITEM-1", "Stores - C")

		self.assertEqual(
			result,
			{
				"item_code": "ITEM-1",
				"batch_no": "BATCH-1",
				"default_warehouse": "Stores - C",
				"extra_meta": "preserved",
				"uom": STUB_CUSTOM_UOM,
				"conversion_factor": 1000.0,
			},
		)
		self.assertNotIn("uom", core_result)
		self.assertNotIn("conversion_factor", core_result)
		self.assertIsNot(result, core_result)

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_rejection_does_not_mutate_core_result(self, core_scan, resolve):
		core_result = {"item_code": "ITEM-1", "batch_no": "BATCH-1"}
		snapshot = dict(core_result)
		core_scan.return_value = core_result
		resolve.side_effect = frappe.ValidationError("invalid conversion")

		with self.assertRaises(frappe.ValidationError):
			custom_scan_barcode("BATCH-1")

		self.assertEqual(core_result, snapshot)

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_non_mapping_core_results_pass_through(self, core_scan, resolve):
		for core_result in (None, [], "not a mapping", 42):
			with self.subTest(core_result=core_result):
				core_scan.return_value = core_result
				self.assertIs(custom_scan_barcode("SCAN"), core_result)

		resolve.assert_not_called()

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_none_and_json_non_object_contexts_do_not_crash(self, core_scan, resolve):
		core_scan.return_value = {"item_code": "ITEM-1", "batch_no": "BATCH-1"}
		resolve.return_value = resolved_uom()

		for ctx in (None, "[]", '"text"', "42", "null"):
			with self.subTest(ctx=ctx):
				result = custom_scan_barcode("BATCH-1", ctx)
				self.assertEqual(result["uom"], STUB_CUSTOM_UOM)

		self.assertEqual(resolve.call_count, 5)
		self.assertEqual([entry.args for entry in resolve.call_args_list], [("ITEM-1", None)] * 5)

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_json_context_preserves_operational_warehouse(self, core_scan, resolve):
		core_scan.return_value = {"item_code": "ITEM-1", "batch_no": "BATCH-1"}
		resolve.return_value = resolved_uom()

		result = custom_scan_barcode(
			"BATCH-1",
			'{"operational_warehouse": "Stores - C", "company": "Company"}',
		)

		self.assertEqual(result["uom"], STUB_CUSTOM_UOM)
		resolve.assert_called_once_with("ITEM-1", "Stores - C")

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_operational_warehouse_precedes_core_default_warehouse(self, core_scan, resolve):
		core_scan.return_value = {
			"item_code": "ITEM-1",
			"batch_no": "BATCH-1",
			"default_warehouse": "Parent - C",
		}
		resolve.return_value = resolved_uom()

		custom_scan_barcode("BATCH-1", {"operational_warehouse": "Row - C"})

		resolve.assert_called_once_with("ITEM-1", "Row - C")

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_serialized_result_is_untouched(self, core_scan, resolve):
		core_result = {
			"item_code": "ITEM-1",
			"serial_no": "SERIAL-1",
			"has_serial_no": 1,
		}
		core_scan.return_value = core_result

		self.assertIs(custom_scan_barcode("SERIAL-1", {"operational_warehouse": "Stores - C"}), core_result)
		resolve.assert_not_called()

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_item_barcode_uom_is_untouched(self, core_scan, resolve):
		core_result = {
			"item_code": "ITEM-1",
			"barcode": "ITEM-BARCODE",
			"uom": "Box",
			"conversion_factor": 24,
		}
		core_scan.return_value = core_result

		self.assertIs(
			custom_scan_barcode("ITEM-BARCODE", {"operational_warehouse": "Stores - C"}),
			core_result,
		)
		resolve.assert_not_called()

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_stock_uom_resolution_is_untouched(self, core_scan, resolve):
		core_result = {"item_code": "ITEM-1", "batch_no": "BATCH-1"}
		core_scan.return_value = core_result
		resolve.return_value = resolved_uom(uom="Pcs", stock_uom="Pcs", conversion_factor=1.0)

		self.assertIs(custom_scan_barcode("BATCH-1", {"operational_warehouse": "Stores - C"}), core_result)
		resolve.assert_called_once_with("ITEM-1", "Stores - C")

	@patch("stock_additional.overrides.barcode_scanner.resolve_operational_uom")
	@patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
	def test_stock_reconciliation_result_is_untouched(self, core_scan, resolve):
		core_result = {"item_code": "ITEM-1", "batch_no": "BATCH-1"}
		core_scan.return_value = core_result

		self.assertIs(
			custom_scan_barcode(
				"BATCH-1",
				{
					"operational_warehouse": "Stores - C",
					"operational_doctype": "Stock Reconciliation",
				},
			),
			core_result,
		)
		resolve.assert_not_called()


class TestBatchScanIntegration(IntegrationTestCase):
	def setUp(self):
		super().setUp()
		self.addCleanup(frappe.db.rollback)
		self._scan_values = []
		self.stock_uom = fixtures.base_uom()
		self.custom_uom = fixtures.custom_uom()

		self.item_code = f"TEST-SCAN-ITEM-{frappe.generate_hash(length=10)}"
		self.item = frappe.get_doc(
			{
				"doctype": "Item",
				"item_code": self.item_code,
				"item_name": self.item_code,
				"item_group": fixtures.item_group(),
				"stock_uom": self.stock_uom,
				"has_batch_no": 1,
				"create_new_batch": 1,
				"custom_default_uom_warehouse": self.custom_uom,
				"uoms": [
					{"uom": self.stock_uom, "conversion_factor": 1.0},
					{"uom": self.custom_uom, "conversion_factor": 1000.0},
				],
			}
		)
		self.item.insert(ignore_permissions=True)

		self.batch = frappe.get_doc(
			{
				"doctype": "Batch",
				"batch_id": f"TEST-SCAN-BATCH-{frappe.generate_hash(length=10)}",
				"item": self.item_code,
			}
		)
		self.batch.insert(ignore_permissions=True)
		self._remember_scan_value(self.batch.name)

	def tearDown(self):
		for value in self._scan_values:
			frappe.cache().delete_value(f"erpnext:barcode_scan:{value}")
		super().tearDown()

	def test_batch_scan_uses_custom_uom_factor(self):
		data = custom_scan_barcode(self.batch.name)
		self.assertEqual(data["batch_no"], self.batch.name)
		self.assertEqual(data["item_code"], self.item_code)
		self.assertEqual(data["uom"], self.custom_uom)
		self.assertEqual(data["conversion_factor"], 1000.0)

	def test_empty_custom_uom_passes_core_result_through(self):
		self._set_item_custom_uom(None)

		data = custom_scan_barcode(self.batch.name)

		self.assertEqual(data["batch_no"], self.batch.name)
		self.assertEqual(data["item_code"], self.item_code)
		self.assertNotIn("uom", data)
		self.assertNotIn("conversion_factor", data)

	def test_stock_uom_passes_core_result_through(self):
		self._set_item_custom_uom(self.stock_uom)

		data = custom_scan_barcode(self.batch.name)

		self.assertEqual(data["batch_no"], self.batch.name)
		self.assertNotIn("uom", data)
		self.assertNotIn("conversion_factor", data)

	def test_non_batch_scan_uses_operational_uom_when_barcode_has_no_uom(self):
		barcode = f"TEST-SCAN-BARCODE-{frappe.generate_hash(length=10)}"
		self._remember_scan_value(barcode)
		frappe.get_doc(
			{
				"doctype": "Item Barcode",
				"parent": self.item_code,
				"parenttype": "Item",
				"parentfield": "barcodes",
				"barcode": barcode,
			}
		).insert(ignore_permissions=True)

		data = custom_scan_barcode(barcode)

		self.assertEqual(data["barcode"], barcode)
		self.assertEqual(data["item_code"], self.item_code)
		self.assertEqual(data["uom"], self.custom_uom)
		self.assertEqual(data["conversion_factor"], 1000.0)

	def test_missing_conversion_factor_raises_before_returning(self):
		frappe.db.delete(
			"UOM Conversion Detail",
			{"parent": self.item_code, "parenttype": "Item", "uom": self.custom_uom},
		)

		with self.assertRaises(frappe.ValidationError):
			custom_scan_barcode(self.batch.name)

	def test_zero_conversion_factor_raises_before_returning(self):
		self._set_conversion_factor(0)

		with self.assertRaises(frappe.ValidationError):
			custom_scan_barcode(self.batch.name)

	def test_negative_conversion_factor_raises_before_returning(self):
		self._set_conversion_factor(-1)

		with self.assertRaises(frappe.ValidationError):
			custom_scan_barcode(self.batch.name)

	def _remember_scan_value(self, value):
		self._scan_values.append(value)
		frappe.cache().delete_value(f"erpnext:barcode_scan:{value}")

	def _set_item_custom_uom(self, value):
		frappe.db.set_value(
			"Item",
			self.item_code,
			"custom_default_uom_warehouse",
			value,
			update_modified=False,
		)
		frappe.cache().delete_value(f"erpnext:barcode_scan:{self.batch.name}")

	def _set_conversion_factor(self, value):
		row_name = frappe.db.get_value(
			"UOM Conversion Detail",
			{"parent": self.item_code, "parenttype": "Item", "uom": self.custom_uom},
			"name",
		)
		frappe.db.set_value(
			"UOM Conversion Detail", row_name, "conversion_factor", value, update_modified=False
		)
		frappe.cache().delete_value(f"erpnext:barcode_scan:{self.batch.name}")
