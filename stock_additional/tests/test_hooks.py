import importlib
import inspect
import json
from pathlib import Path

import frappe
from frappe.tests import IntegrationTestCase

SCANNER_METHOD = "erpnext.stock.utils.scan_barcode"
STOCK_SCANNER = "stock_additional.overrides.barcode_scanner.custom_scan_barcode"
TRANSACTION_DOCTYPES = [
	"Quotation",
	"Sales Order",
	"Delivery Note",
	"Sales Invoice",
	"POS Invoice",
	"Supplier Quotation",
	"Purchase Order",
	"Purchase Receipt",
	"Purchase Invoice",
	"Material Request",
	"Stock Entry",
	"Pick List",
	"Subcontracting Order",
	"Subcontracting Receipt",
]
TRANSACTION_ASSETS = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/transaction.js",
	"public/js/operational_uom/scanner.js",
	"public/js/operational_uom/selector.js",
]
POS_ASSETS = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/point_of_sale.js",
]
BATCH_ASSETS = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/batch.js",
]
STOCK_RECONCILIATION_ASSETS = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/scanner.js",
	"public/js/operational_uom/selector.js",
	"public/js/operational_uom/stock_reconciliation.js",
]


class TestStockHooks(IntegrationTestCase):
	def test_target_hooks_have_exact_shape(self):
		hooks = importlib.import_module("stock_additional.hooks")
		self.assertFalse(hasattr(hooks, "add_to_apps_screen"))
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
			{"Item": {"validate": "stock_additional.uom.validate_item_operational_uoms"}},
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

		self.assertEqual(
			{
				key: definition[key]
				for key in (
					"doctype",
					"name",
					"module",
					"istable",
					"editable_grid",
					"field_order",
					"permissions",
				)
			},
			{
				"doctype": "DocType",
				"name": "Item Warehouse UOM",
				"module": "Stock Additional",
				"istable": 1,
				"editable_grid": 1,
				"field_order": ["warehouse", "uom"],
				"permissions": [],
			},
		)
		self.assertEqual(
			[
				{
					key: field[key]
					for key in ("fieldname", "fieldtype", "label", "options", "reqd", "in_list_view")
				}
				for field in definition["fields"]
			],
			[
				{
					"fieldname": "warehouse",
					"fieldtype": "Link",
					"label": "Warehouse",
					"options": "Warehouse",
					"reqd": 1,
					"in_list_view": 1,
				},
				{
					"fieldname": "uom",
					"fieldtype": "Link",
					"label": "Operational UOM",
					"options": "UOM",
					"reqd": 1,
					"in_list_view": 1,
				},
			],
		)

	def test_item_warehouse_uom_controller_module_imports(self):
		from frappe.model.document import Document

		controller = importlib.import_module(
			"stock_additional.stock_additional.doctype.item_warehouse_uom.item_warehouse_uom"
		)
		self.assertTrue(hasattr(controller, "ItemWarehouseUOM"))
		self.assertTrue(issubclass(controller.ItemWarehouseUOM, Document))

	def test_exact_warehouse_uom_fixture_definition(self):
		fixture_path = Path(__file__).parents[1] / "fixtures" / "custom_field.json"
		records = json.loads(fixture_path.read_text())
		self.assertEqual(
			[record for record in records if record.get("name") == "Item-custom_warehouse_uoms"],
			[
				{
					"doctype": "Custom Field",
					"dt": "Item",
					"fieldname": "custom_warehouse_uoms",
					"fieldtype": "Table",
					"insert_after": "custom_default_uom_warehouse",
					"label": "Warehouse UOM Overrides",
					"module": "Stock Additional",
					"name": "Item-custom_warehouse_uoms",
					"options": "Item Warehouse UOM",
				}
			],
		)

	def test_exactly_one_scanner_provider(self):
		providers = frappe.get_hooks("override_whitelisted_methods").get(
			SCANNER_METHOD,
			[],
		)
		self.assertEqual(providers, [STOCK_SCANNER])
		self.assertEqual(frappe.override_whitelisted_method(SCANNER_METHOD), STOCK_SCANNER)

	def test_transaction_assets_have_exact_doctype_shape(self):
		hooks = importlib.import_module("stock_additional.hooks")
		self.assertEqual(hooks.TRANSACTION_DOCTYPES, TRANSACTION_DOCTYPES)
		self.assertEqual(hooks.TRANSACTION_ASSETS, TRANSACTION_ASSETS)
		self.assertEqual(
			set(hooks.doctype_js),
			set(TRANSACTION_DOCTYPES) | {"Batch", "Stock Reconciliation"},
		)
		for doctype in TRANSACTION_DOCTYPES:
			self.assertEqual(
				hooks.doctype_js[doctype],
				[
					"public/js/operational_uom/core.js",
					"public/js/operational_uom/transaction.js",
					"public/js/operational_uom/scanner.js",
					"public/js/operational_uom/selector.js",
				],
			)
		self.assertEqual(
			hooks.doctype_js["Batch"],
			[
				"public/js/operational_uom/core.js",
				"public/js/operational_uom/batch.js",
			],
		)
		self.assertEqual(
			hooks.doctype_js["Stock Reconciliation"],
			[
				"public/js/operational_uom/core.js",
				"public/js/operational_uom/scanner.js",
				"public/js/operational_uom/selector.js",
				"public/js/operational_uom/stock_reconciliation.js",
			],
		)
		self.assertEqual(
			hooks.page_js,
			{
				"point-of-sale": [
					"public/js/operational_uom/core.js",
					"public/js/operational_uom/point_of_sale.js",
				]
			},
		)
		for asset in TRANSACTION_ASSETS:
			self.assertTrue((Path(__file__).parents[1] / asset).is_file(), asset)

	def test_transaction_assets_do_not_register_later_adapters(self):
		hooks = importlib.import_module("stock_additional.hooks")
		self.assertNotIn("transaction.js", hooks.doctype_js["Stock Reconciliation"])

	def test_stock_reconciliation_assets_have_exact_shape(self):
		hooks = importlib.import_module("stock_additional.hooks")
		self.assertEqual(hooks.doctype_js["Stock Reconciliation"], STOCK_RECONCILIATION_ASSETS)
		for asset in STOCK_RECONCILIATION_ASSETS:
			self.assertTrue((Path(__file__).parents[1] / asset).is_file(), asset)

	def test_batch_assets_have_exact_shape(self):
		hooks = importlib.import_module("stock_additional.hooks")
		self.assertEqual(hooks.doctype_js["Batch"], BATCH_ASSETS)
		for asset in BATCH_ASSETS:
			self.assertTrue((Path(__file__).parents[1] / asset).is_file(), asset)

	def test_point_of_sale_page_assets_have_exact_shape(self):
		hooks = importlib.import_module("stock_additional.hooks")
		self.assertEqual(hooks.page_js, {"point-of-sale": POS_ASSETS})
		for asset in POS_ASSETS:
			self.assertTrue((Path(__file__).parents[1] / asset).is_file(), asset)
