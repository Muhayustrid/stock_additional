import importlib
import inspect
import json
from pathlib import Path

import frappe
from frappe.tests import IntegrationTestCase

SCANNER_METHOD = "erpnext.stock.utils.scan_barcode"
STOCK_SCANNER = "stock_additional.overrides.barcode_scanner.custom_scan_barcode"


class TestStockHooks(IntegrationTestCase):
	def test_target_hooks_have_exact_shape(self):
		hooks = importlib.import_module("stock_additional.hooks")
		self.assertEqual(hooks.required_apps, ["erpnext"])
		self.assertEqual(
			hooks.before_install,
			"stock_additional.install.before_install",
		)
		self.assertEqual(
			hooks.override_whitelisted_methods,
			{SCANNER_METHOD: STOCK_SCANNER},
		)
		self.assertEqual(
			hooks.doc_events,
			{"Item": {"validate": "stock_additional.uom.validate_item_custom_uom"}},
		)

	def test_scanner_signature_matches_core(self):
		from erpnext.stock.utils import scan_barcode

		from stock_additional.overrides.barcode_scanner import custom_scan_barcode

		self.assertEqual(
			tuple(inspect.signature(custom_scan_barcode).parameters.items()),
			tuple(inspect.signature(scan_barcode).parameters.items()),
		)

	def test_exact_item_fixture_identity(self):
		hooks = importlib.import_module("stock_additional.hooks")
		self.assertEqual(
			hooks.fixtures,
			[
				{
					"dt": "Custom Field",
					"filters": [["name", "=", "Item-custom_default_uom_warehouse"]],
				},
				{
					"dt": "Custom Field",
					"filters": [["name", "=", "Item-custom_warehouse_uoms"]],
				},
			],
		)

	def test_item_warehouse_uom_child_definition(self):
		definition_path = (
			Path(__file__).parents[1]
			/ "stock_additional"
			/ "doctype"
			/ "item_warehouse_uom"
			/ "item_warehouse_uom.json"
		)
		self.assertTrue(definition_path.is_file())
		definition = json.loads(definition_path.read_text())

		self.assertEqual(definition["istable"], 1)
		self.assertEqual(definition["module"], "Stock Additional")
		self.assertEqual(
			[
				(field["fieldname"], field["fieldtype"], field["options"], field["reqd"])
				for field in definition["fields"]
			],
			[("warehouse", "Link", "Warehouse", 1), ("uom", "Link", "UOM", 1)],
		)

	def test_item_warehouse_uom_controller_module_imports(self):
		controller_path = (
			Path(__file__).parents[1]
			/ "stock_additional"
			/ "doctype"
			/ "item_warehouse_uom"
			/ "item_warehouse_uom.py"
		)
		self.assertTrue(controller_path.is_file())

	def test_custom_field_fixture_records_have_doctype(self):
		fixture_path = Path(__file__).parents[1] / "fixtures" / "custom_field.json"
		records = json.loads(fixture_path.read_text())
		self.assertEqual([record.get("doctype") for record in records], ["Custom Field", "Custom Field"])

	def test_exactly_one_scanner_provider(self):
		providers = frappe.get_hooks("override_whitelisted_methods").get(
			SCANNER_METHOD,
			[],
		)
		self.assertEqual(providers, [STOCK_SCANNER])
		self.assertEqual(frappe.override_whitelisted_method(SCANNER_METHOD), STOCK_SCANNER)
