import importlib
import unittest
from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase


class TestStockAdditionalShell(unittest.TestCase):
	def test_metadata_and_dependency(self):
		hooks = importlib.import_module("stock_additional.hooks")

		self.assertEqual(hooks.app_title, "Stock Additional")
		self.assertEqual(
			hooks.app_description,
			"ERPNext extensions for stock scanning and inventory workflows",
		)
		self.assertEqual(hooks.app_publisher, "ITJURI")
		self.assertEqual(hooks.app_email, "ropierpnext@gmail.com")
		self.assertEqual(hooks.app_license.lower(), "mit")
		self.assertEqual(hooks.required_apps, ["erpnext"])

	def test_target_registers_moved_runtime_ownership(self):
		hooks = importlib.import_module("stock_additional.hooks")

		self.assertEqual(
			hooks.override_whitelisted_methods,
			{
				"erpnext.stock.utils.scan_barcode": (
					"stock_additional.overrides.barcode_scanner.custom_scan_barcode"
				)
			},
		)
		self.assertEqual(
			hooks.doc_events,
			{"Item": {"validate": "stock_additional.uom.validate_item_operational_uoms"}},
		)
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

	@patch("stock_additional.install._target_scanner_exists", return_value=False)
	@patch("stock_additional.install._bakery_registers_scanner", return_value=True)
	def test_shell_install_allows_bakery_scanner(self, _registers, _target_exists):
		from stock_additional.install import before_install

		before_install()

	@patch("stock_additional.install._target_scanner_exists", return_value=True)
	@patch("stock_additional.install._bakery_registers_scanner", return_value=True)
	def test_direct_target_install_rejects_bakery_scanner(self, _registers, _target_exists):
		from stock_additional.install import before_install

		with self.assertRaises(frappe.ValidationError):
			before_install()

	def test_target_contains_scanner_module(self):
		app_root = Path(__file__).parents[1]
		self.assertTrue((app_root / "overrides" / "barcode_scanner.py").exists())

	def test_patches_file_has_both_migration_sections(self):
		patches = (Path(__file__).parents[1] / "patches.txt").read_text()
		self.assertEqual(
			patches,
			"[pre_model_sync]\n"
			"stock_additional.patches.v1_0.assert_stock_cutover_ready\n"
			"\n"
			"[post_model_sync]\n",
		)

	@patch("stock_additional.install._target_scanner_exists", return_value=True)
	@patch("stock_additional.install._bakery_registers_scanner", return_value=False)
	def test_fresh_target_install_without_legacy_provider_passes(self, _registers, _target_exists):
		from stock_additional.install import before_install

		before_install()


class TestInstalledStockAdditionalShell(IntegrationTestCase):
	def test_module_exists_and_target_is_a_registered_provider(self):
		self.assertTrue(frappe.db.exists("Module Def", "Stock Additional"))
		providers = frappe.get_hooks("override_whitelisted_methods").get(
			"erpnext.stock.utils.scan_barcode",
			[],
		)
		self.assertIn(
			"stock_additional.overrides.barcode_scanner.custom_scan_barcode",
			providers,
		)
