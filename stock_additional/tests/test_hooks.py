import importlib
import inspect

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
